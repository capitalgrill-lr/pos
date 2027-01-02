// Owner insights: how this week or month compares with the one before, what sells and what does not,
// the busiest hours and days, who sells most, what to reorder — as a screen, a PDF and a WhatsApp summary.
import * as S from '../store.js';
import * as M from '../model.js';
import { esc, usd, lrd, money, dayKey, toast } from '../util.js';
import { A, acts, render } from '../ui.js';
import { sendMenu } from '../send.js';
import * as K from '../pdfkit.js';
import { saveBlob } from '../print.js';
import { unitCostUsd, lowStock, onHand } from './stock.js';
import { priceHistory } from './purchases.js';

const addD = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const range = (a, n) => [...Array(n)].map((_, i) => addD(a, i));
const fmtD = d => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function periods(kind) {
  const t = M.today();
  if (kind === 'month') {
    const first = t.slice(0, 8) + '01', n = Number(t.slice(8, 10));
    const pm = new Date(first + 'T12:00:00'); pm.setMonth(pm.getMonth() - 1); const pf = pm.toISOString().slice(0, 10);
    const pDays = new Date(pm.getFullYear(), pm.getMonth() + 1, 0).getDate();
    return { cur: range(first, n), prev: range(pf, Math.min(n, pDays)), label: 'This month so far', plabel: 'same days last month' };
  }
  if (kind === 'lastweek') return { cur: range(addD(t, -13), 7), prev: range(addD(t, -20), 7), label: 'The 7 days before last', plabel: 'the week before' };
  return { cur: range(addD(t, -6), 7), prev: range(addD(t, -13), 7), label: 'Last 7 days', plabel: 'the 7 days before' };
}

export function stats(D) {
  const st = M.settings(), set = new Set(D), inP = t => t && set.has(dayKey(t, st.dayEnd));
  const paid = S.all('orders', o => o.status === 'paid' && inP(o.closed_at));
  const ids = new Set(paid.map(o => o.id)), rateOf = new Map(paid.map(o => [o.id, Number(o.rate) || M.rate()]));
  const lines = S.all('order_items', l => ids.has(l.order_id) && !l.void);
  const usdOf = l => Number(l.qty) * Number(l.price) / (l.currency === 'LRD' ? rateOf.get(l.order_id) : 1);
  const sales = paid.reduce((a, o) => a + Number(o.total_usd || 0), 0);
  const items = {};
  for (const l of lines) {
    if (!l.item_id) continue;
    const k = l.item_id, mi = S.get('menu_items', k), c = mi ? unitCostUsd(mi) : null;
    items[k] = items[k] || { name: l.name, area: l.area, qty: 0, usd: 0, cost: 0, costKnown: c != null };
    items[k].qty += Number(l.qty); items[k].usd += usdOf(l); if (c != null) items[k].cost += c * Number(l.qty);
  }
  const hours = Array(24).fill(0), hourN = Array(24).fill(0), wd = Array(7).fill(0);
  for (const o of paid) { const h = new Date(o.opened_at || o.closed_at).getHours(); hours[h] += Number(o.total_usd || 0); hourN[h]++; wd[new Date(dayKey(o.closed_at, st.dayEnd) + 'T12:00:00').getDay()] += Number(o.total_usd || 0); }
  const bySrv = {}; for (const o of paid) { const k = o.server_name || 'No server'; bySrv[k] = bySrv[k] || { usd: 0, n: 0 }; bySrv[k].usd += Number(o.total_usd || 0); bySrv[k].n++; }
  const ch = { pos: { n: 0, usd: 0 }, qr: { n: 0, usd: 0 }, online: { n: 0, usd: 0 } };
  for (const o of paid) { const k = ch[o.channel] ? o.channel : 'pos'; ch[k].n++; ch[k].usd += Number(o.total_usd || 0); }
  const exp = S.all('expenses', e => set.has(e.day)).reduce((a, e) => a + (e.currency === 'LRD' ? Number(e.amount) / M.rate() : Number(e.amount)), 0);
  const shifts = S.all('shifts', s => s.closed_at && M.shiftCounts(s) && inP(s.closed_at)).map(s => ({ name: s.staff_name, d: (Number(s.counted_usd) - Number(s.expected_usd)) + (Number(s.counted_lrd) - Number(s.expected_lrd)) / M.rate() }));
  const short = {}; for (const x of shifts) short[x.name] = (short[x.name] || 0) + x.d;
  const voids = S.all('orders', o => o.status === 'void' && inP(o.closed_at)).length;
  const guests = paid.reduce((a, o) => a + (Number(o.guests) || 0), 0);
  const known = Object.values(items).filter(i => i.costKnown), kSales = known.reduce((a, i) => a + i.usd, 0), kCost = known.reduce((a, i) => a + i.cost, 0);
  return { paid, sales, bills: paid.length, avg: paid.length ? sales / paid.length : 0, items, hours, hourN, wd, bySrv, ch, exp, short, voids, guests, foodPct: kSales ? kCost / kSales * 100 : null, days: D.length };
}
const change = (a, b) => b ? (a - b) / b * 100 : a ? 100 : 0;
const arrow = (a, b, good = 1) => { const c = change(a, b); if (Math.abs(c) < 0.5) return '<span class="mut small">same</span>'; const up = c > 0; return `<span class="${up === (good > 0) ? 'up' : 'down'} small">${up ? '▲' : '▼'} ${Math.abs(c).toFixed(0)}%</span>`; };

export function reorderList() {
  return lowStock().map(s => {
    const have = onHand(s.id), want = Math.max(Number(s.reorder_level) * 2 - have, Number(s.reorder_level));
    const last = priceHistory(s.id)[0], sup = s.supplier_id && S.get('suppliers', s.supplier_id);
    return { s, have, want: Math.ceil(want), last, sup };
  });
}

let kind = 'week';
export function vInsights() {
  const p = periods(kind), a = stats(p.cur), b = stats(p.prev);
  const all = Object.entries(a.items).map(([id, x]) => ({ id, ...x }));
  const best = [...all].sort((x, y) => y.usd - x.usd).slice(0, 8);
  const sold = new Set(all.map(x => x.id));
  const slow = [...S.all('menu_items', m => m.active !== false && m.area !== 'Rooms' && !sold.has(m.id)).map(m => ({ name: m.name, qty: 0, usd: 0 })), ...[...all].sort((x, y) => x.qty - y.qty)].slice(0, 8);
  const profit = all.filter(x => x.costKnown).map(x => ({ ...x, profit: x.usd - x.cost })).sort((x, y) => y.profit - x.profit).slice(0, 6);
  const maxH = Math.max(1, ...a.hours), busy = a.hours.indexOf(Math.max(...a.hours)), bestDay = a.wd.indexOf(Math.max(...a.wd));
  const ro = reorderList(), srv = Object.entries(a.bySrv).sort((x, y) => y[1].usd - x[1].usd);
  const tile = (l, v, pv, f = usd, good = 1) => `<div class="card"><small class="mut">${l}</small><div class="big num">${f(v)}</div>${arrow(v, pv, good)} <span class="mut small">vs ${f(pv)}</span></div>`;
  return `<div class="chips" style="margin-bottom:10px">${[['week', 'Last 7 days'], ['lastweek', 'Week before'], ['month', 'This month']].map(([k, l]) => `<button class="chip${kind === k ? ' on' : ''}" data-act="in_k" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="row" style="margin-bottom:12px"><button class="btn" data-act="in_pdf">📄 Report PDF</button><button class="btn go" data-act="in_send">💬 Send to owner</button></div>
    <p class="mut small" style="margin-top:0">${p.label}: ${fmtD(p.cur[0])} – ${fmtD(p.cur[p.cur.length - 1])}, compared with ${p.plabel}.</p>
    <div class="cards3" style="margin-bottom:14px">${tile('Sales', a.sales, b.sales)}${tile('Bills', a.bills, b.bills, v => String(v))}${tile('Average bill', a.avg, b.avg)}${tile('Expenses', a.exp, b.exp, usd, -1)}
      ${a.foodPct != null ? `<div class="card"><small class="mut">Food cost (items with recipes)</small><div class="big num" style="color:${a.foodPct > 40 ? 'var(--flame-d)' : 'var(--pay-d)'}">${a.foodPct.toFixed(0)}%</div><span class="mut small">aim for 30–35%</span></div>` : ''}
      <div class="card"><small class="mut">Online & QR orders</small><div class="big num">${a.ch.qr.n + a.ch.online.n}</div><span class="mut small">${usd(a.ch.qr.usd + a.ch.online.usd)} · was ${b.ch.qr.n + b.ch.online.n}</span></div></div>
    <div class="cols2">
      <div class="card"><h2>Best sellers</h2><table><tbody>${best.map((x, i) => `<tr><td>${i + 1}. ${esc(x.name)}</td><td class="n">${x.qty}×</td><td class="n"><b>${usd(x.usd)}</b></td></tr>`).join('') || '<tr><td class="mut">No sales yet</td></tr>'}</tbody></table></div>
      <div class="card"><h2>Slow movers</h2><p class="mut small" style="margin-top:-6px">Think about a special, a better photo, or taking them off the menu.</p><table><tbody>${slow.map(x => `<tr><td>${esc(x.name)}</td><td class="n">${x.qty ? x.qty + '×' : '<span class="tag red">none sold</span>'}</td></tr>`).join('')}</tbody></table></div>
      ${profit.length ? `<div class="card"><h2>Most profit</h2><table><tbody>${profit.map(x => `<tr><td>${esc(x.name)}</td><td class="n">${x.qty}×</td><td class="n"><b>${usd(x.profit)}</b><br><span class="mut small">${(x.cost / x.usd * 100).toFixed(0)}% cost</span></td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="card"><h2>Busiest hours</h2><div class="heat">${a.hours.map((v, h) => `<i style="height:${(v / maxH * 100).toFixed(0)}%" title="${h}:00 · ${usd(v)} · ${a.hourN[h]} bill(s)"></i>`).join('')}</div><div class="heat-l">${a.hours.map((_, h) => `<span>${h % 3 ? '' : h}</span>`).join('')}</div>
        <p class="small" style="margin:10px 0 0">${a.sales ? `Busiest: <b>${busy}:00–${busy + 1}:00</b> · best day <b>${WD[bestDay]}</b>. Put your strongest staff on then; use quiet hours for happy hour.` : 'No sales yet.'}</p></div>
      <div class="card"><h2>Staff</h2><table><tbody>${srv.map(([n, v]) => `<tr><td>${esc(n)}</td><td class="n">${v.n} bill(s)</td><td class="n"><b>${usd(v.usd)}</b></td></tr>`).join('') || '<tr><td class="mut">—</td></tr>'}</tbody></table>
        ${Object.keys(a.short).length ? `<h3 style="margin-top:12px">Till counts</h3><p class="small">${Object.entries(a.short).map(([n, d]) => `${esc(n)}: <span class="tag ${Math.abs(d) < 0.01 ? 'green' : d > 0 ? 'gold' : 'red'}">${Math.abs(d) < 0.01 ? 'correct' : (d > 0 ? 'over ' : 'short ') + usd(Math.abs(d))}</span>`).join(' ')}</p>` : ''}
        ${a.voids ? `<p class="small" style="margin:8px 0 0">Cancelled sales: <b>${a.voids}</b> (was ${b.voids})</p>` : ''}</div>
      ${menuEng(all)}
      <div class="card"><h2>Reorder list</h2>${ro.length ? `<table><tbody>${ro.map(r => `<tr><td><b>${esc(r.s.name)}</b><br><span class="mut small">have ${Math.round(r.have * 100) / 100} ${esc(r.s.unit)}${r.last ? ' · last paid ' + money(r.last.cost, r.s.cost_currency || 'USD') : ''}</span></td><td class="n">buy ~${r.want} ${esc(r.s.unit)}</td></tr>`).join('')}</tbody></table>` : '<p class="mut small">Nothing is running low.</p>'}</div>
    </div>`;
}
acts.in_k = el => { kind = el.dataset.v; render(); };

function summaryText() {
  const p = periods(kind), a = stats(p.cur), b = stats(p.prev), c = change(a.sales, b.sales);
  const best = Object.values(a.items).sort((x, y) => y.usd - x.usd).slice(0, 3).map(x => x.name).join(', ');
  const busy = a.hours.indexOf(Math.max(...a.hours)), ro = reorderList();
  const short = Object.entries(a.short).filter(([, d]) => d < -0.009);
  return `*${M.bizName()}* — ${p.label.toLowerCase()} (${fmtD(p.cur[0])}–${fmtD(p.cur[p.cur.length - 1])})\n\n` +
    `💰 Sales: *${usd(a.sales)}* (${c >= 0 ? '▲' : '▼'} ${Math.abs(c).toFixed(0)}% vs ${p.plabel})\n🧾 ${a.bills} bills · average ${usd(a.avg)}\n💸 Expenses: ${usd(a.exp)}\n` +
    (a.ch.qr.n + a.ch.online.n ? `📱 Online & QR orders: ${a.ch.qr.n + a.ch.online.n} (${usd(a.ch.qr.usd + a.ch.online.usd)})\n` : '') +
    (best ? `🏆 Best sellers: ${best}\n` : '') + (a.sales ? `⏰ Busiest hour: ${busy}:00\n` : '') +
    (short.length ? `⚠️ Till short: ${short.map(([n, d]) => n + ' ' + usd(-d)).join(', ')}\n` : '') +
    (ro.length ? `📦 Reorder: ${ro.slice(0, 6).map(r => r.s.name).join(', ')}${ro.length > 6 ? '…' : ''}\n` : '') + `\nFull report attached as PDF.`;
}
acts.in_send = () => sendMenu({ title: 'Business report · ' + periods(kind).label, phone: M.settings().owner_wa, phoneLabel: "Owner's WhatsApp number", message: summaryText(), makePdf: insightsPdf });
acts.in_pdf = () => insightsPdf();
export async function insightsPdf() {
  const p = periods(kind), a = stats(p.cur), b = stats(p.prev);
  const P = await K.newDoc('cg', 'Business report', [['Period', fmtD(p.cur[0]) + ' – ' + fmtD(p.cur[p.cur.length - 1])], ['Compared with', p.plabel], ['Rate', 'L$' + M.rate() + ' = $1']], { subtitle: p.label });
  const pc = (x, y) => { const c = change(x, y); return (c >= 0 ? '+' : '') + c.toFixed(0) + '% vs ' + p.plabel; };
  K.tiles(P, [{ label: 'Sales', value: usd(a.sales), sub: pc(a.sales, b.sales), tone: a.sales >= b.sales ? 'good' : 'bad' }, { label: 'Bills', value: String(a.bills), sub: 'was ' + b.bills }, { label: 'Average bill', value: usd(a.avg), sub: 'was ' + usd(b.avg) }, { label: 'Expenses', value: usd(a.exp), sub: 'was ' + usd(b.exp) }]);
  const all = Object.values(a.items);
  K.heading(P, 'Best sellers'); K.table(P, [{ h: 'Item', w: 90 }, { h: 'Sold', w: 20, a: 'right' }, { h: 'Sales', w: 30, a: 'right' }, { h: 'Profit', w: 30, a: 'right' }],
    all.sort((x, y) => y.usd - x.usd).slice(0, 12).map(x => [x.name, x.qty, usd(x.usd), x.costKnown ? usd(x.usd - x.cost) : '—']));
  const sold = new Set(Object.keys(a.items)), none = S.all('menu_items', m => m.active !== false && m.area !== 'Rooms' && !sold.has(m.id)).map(m => m.name);
  if (none.length) { K.heading(P, 'Not sold at all'); K.muted(P, P.splitTextToSize(none.slice(0, 40).join(', '), 175)[0] + (none.length > 12 ? ' …' : '')); }
  K.heading(P, 'Sales by hour'); K.bars(P, a.hours.map((v, h) => [h + ':00', v, usd(v)]).filter(r => r[1] > 0));
  K.heading(P, 'Sales by day of week'); K.bars(P, a.wd.map((v, i) => [WD[i], v, usd(v)]).filter(r => r[1] > 0));
  const srv = Object.entries(a.bySrv).sort((x, y) => y[1].usd - x[1].usd);
  if (srv.length) { K.heading(P, 'Staff'); K.table(P, [{ h: 'Server', w: 90 }, { h: 'Bills', w: 25, a: 'right' }, { h: 'Sales', w: 35, a: 'right' }], srv.map(([n, v]) => [n, v.n, usd(v.usd)])); }
  if (Object.keys(a.short).length) { K.heading(P, 'Till counts'); K.table(P, [{ h: 'Cashier', w: 90 }, { h: 'Over / short', w: 50, a: 'right' }], Object.entries(a.short).map(([n, d]) => [n, Math.abs(d) < 0.01 ? 'correct' : (d > 0 ? 'over ' : 'short ') + usd(Math.abs(d))])); }
  const ro = reorderList();
  if (ro.length) { K.heading(P, 'Reorder list'); K.table(P, [{ h: 'Item', w: 70 }, { h: 'Have', w: 25, a: 'right' }, { h: 'Buy about', w: 30, a: 'right' }, { h: 'Last price', w: 30, a: 'right' }], ro.map(r => [r.s.name, Math.round(r.have * 100) / 100 + ' ' + r.s.unit, r.want + ' ' + r.s.unit, r.last ? money(r.last.cost, r.s.cost_currency || 'USD') : '—'])); }
  K.finish(P);
  await saveBlob(P.output('blob'), 'Business report ' + p.cur[0] + '.pdf', 'application/pdf');
}

// Menu engineering: which dishes to push, re-price, promote or drop (needs item costs for profit).
function menuEng(all) {
  const k = all.filter(x => x.costKnown && x.qty > 0).map(x => ({ ...x, m: (x.usd - x.cost) / x.qty }));
  if (k.length < 3) return `<div class="card"><h2>Menu engineering</h2><p class="mut small" style="margin:0">Add the cost of items (Stock → link items or recipes) to see which dishes make the most money. Needs at least 3 items with costs sold in this period.</p></div>`;
  const avgQ = k.reduce((a, x) => a + x.qty, 0) / k.length, avgM = k.reduce((a, x) => a + x.m, 0) / k.length;
  const G = [['⭐ Stars', 'Popular and profitable: keep them, put them first.', x => x.qty >= avgQ && x.m >= avgM],
    ['🐴 Workhorses', 'Popular but little profit: raise the price a little or make them cheaper to prepare.', x => x.qty >= avgQ && x.m < avgM],
    ['❓ Puzzles', 'Good profit but not selling: promote them, better photo, staff suggest them.', x => x.qty < avgQ && x.m >= avgM],
    ['🐶 Dogs', 'Low sales and low profit: change or take off the menu.', x => x.qty < avgQ && x.m < avgM]];
  return `<div class="card"><h2>Menu engineering</h2>${G.map(([t, d, f]) => { const L = k.filter(f).sort((a, b) => b.qty - a.qty); return L.length ? `<h3 style="margin:10px 0 2px">${t}</h3><p class="mut small" style="margin:0 0 4px">${d}</p><p class="small" style="margin:0">${L.map(x => `${esc(x.name)} <span class="mut">(${x.qty}× · ${usd(x.m)} profit each)</span>`).join(', ')}</p>` : ''; }).join('')}</div>`;
}

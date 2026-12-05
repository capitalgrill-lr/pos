// Owner dashboard: how the business is doing, who is at work, who came late, and everything that happened.
// Works on the owner's phone and updates live as sales happen on the tills.
import * as S from '../store.js';
import * as M from '../model.js';
import { esc, usd, lrd, money, tm, dtm, dayKey, toast } from '../util.js';
import { A, acts, inputs, render } from '../ui.js';
import { dayMoney } from './money.js';
import { docTotals } from './docs.js';
import { loadPdf, logoData, saveBlob, plainPdf } from '../print.js';
import { sendMenu } from '../send.js';
import * as K from '../pdfkit.js';
import { eventMoney } from './events.js';
import { vInsights } from './insights.js';
import { backupReminder } from './backup.js';
import { checklistCard } from './checklist.js';

// Bailey Caters at a glance: events in the period, their income and profit, and what is coming up.
function bcCard(D) {
  const set = new Set(D), t = M.today(), wk = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const ev = S.all('events', e => e.status !== 'Cancelled' && set.has(e.date)), mm = ev.map(eventMoney);
  const next = S.all('events', e => e.date >= t && e.date <= wk && !['Cancelled', 'Done'].includes(e.status)).sort((a, b) => a.date.localeCompare(b.date));
  return `<div class="card" style="border-color:#e2cf94"><small class="mut">Bailey Caters</small><div class="big num">${usd(mm.reduce((a, m) => a + m.income, 0))}</div>
    <span class="mut small">${ev.length} event(s) · profit ${usd(mm.reduce((a, m) => a + m.profit, 0))}${next.length ? '<br>Next: ' + esc(next[0].name) + ' on ' + esc(next[0].date) + (next.length > 1 ? ' (+' + (next.length - 1) + ' this week)' : '') : ''}</span></div>`;
}

let period = 'today', tab = 'overview', who = '';
const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'], ['month', 'This month']];
const shift = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

function days() {
  const t = M.today();
  if (period === 'today') return [t];
  if (period === 'yesterday') return [shift(t, -1)];
  if (period === 'week') return [...Array(7)].map((_, i) => shift(t, i - 6));
  const out = []; for (let d = t.slice(0, 8) + '01'; d <= t; d = shift(d, 1)) out.push(d); return out;
}

// Minutes late for one attendance record (10 minutes grace).
export function lateMins(a) {
  const st = S.get('staff', a.staff_id); if (!st || !st.shift_start) return 0;
  const [h, m] = st.shift_start.split(':').map(Number), i = new Date(a.clock_in), due = new Date(i); due.setHours(h, m, 0, 0);
  const late = Math.round((i - due) / 60000);
  return late > 10 && late < 12 * 60 ? late : 0;
}

export function summary(D) {
  const st = M.settings(), set = new Set(D), inP = t => t && set.has(dayKey(t, st.dayEnd));
  const paid = S.all('orders', o => o.status === 'paid' && inP(o.closed_at));
  const voided = S.all('orders', o => o.status === 'void' && inP(o.closed_at));
  const ids = new Set(paid.map(o => o.id));
  const lines = S.all('order_items', l => ids.has(l.order_id) && !l.void);
  const rateOf = new Map(paid.map(o => [o.id, Number(o.rate) || M.rate()]));
  const usdOf = l => (Number(l.qty) * Number(l.price)) / (l.currency === 'LRD' ? rateOf.get(l.order_id) : 1);
  const sales = paid.reduce((a, o) => a + Number(o.total_usd || 0), 0);
  const area = {}; for (const l of lines) area[l.area || 'Other'] = (area[l.area || 'Other'] || 0) + usdOf(l);
  const items = {}; for (const l of lines) { const k = l.name; items[k] = items[k] || { qty: 0, usd: 0 }; items[k].qty += Number(l.qty); items[k].usd += usdOf(l); }
  const top = Object.entries(items).sort((a, b) => b[1].usd - a[1].usd).slice(0, 10);
  const byStaff = {}; for (const p of S.all('payments', p => !p.void && !p.old && M.isMoney(p) && inP(p.received_at))) { const k = p.received_by || '—'; byStaff[k] = (byStaff[k] || 0) + M.payUsd(p); }
  const bySrv = {}; for (const o of paid) { const k = o.server_name || '—'; bySrv[k] = (bySrv[k] || 0) + Number(o.total_usd || 0); }
  const hours = Array(24).fill(0); for (const o of paid) hours[new Date(o.closed_at).getHours()] += Number(o.total_usd || 0);
  const perDay = D.map(d => [d, paid.filter(o => dayKey(o.closed_at, st.dayEnd) === d).reduce((a, o) => a + Number(o.total_usd || 0), 0)]);
  const money = D.map(dayMoney);
  const sumK = k => money.reduce((a, m) => a + m[k], 0);
  const methods = {}; for (const m of money) for (const [k, v] of Object.entries(m.by)) { methods[k] = methods[k] || { USD: 0, LRD: 0 }; methods[k].USD += v.USD; methods[k].LRD += v.LRD; }
  const att = S.all('attendance', a => inP(a.clock_in)).sort((a, b) => a.clock_in.localeCompare(b.clock_in));
  const log = S.all('activity_log', l => inP(l.at)).sort((a, b) => b.at.localeCompare(a.at));
  return { paid, voided, sales, area, top, byStaff, bySrv, hours, perDay, money, methods, att, log,
    inU: sumK('inU'), inL: sumK('inL'), expU: sumK('expU'), expL: sumK('expL'),
    voidItems: log.filter(l => l.action === 'Voided an item').length, discounts: log.filter(l => /discount/i.test(l.action)).length };
}

const bars = (rows, fmt) => { const max = Math.max(1, ...rows.map(r => r[1])); return `<div class="bars">${rows.map(([k, v]) => `<div class="bar"><span class="bl">${esc(k)}</span><span class="bt"><i style="width:${(v / max * 100).toFixed(1)}%"></i></span><b class="num">${fmt(v)}</b></div>`).join('')}</div>`; };

export function vDash() {
  if (tab === 'insights') return `<div class="page-h"><div><h1>Dashboard</h1><span class="mut small">${esc(M.bizName())} · insights & trends</span></div></div>${tabChips()}${vInsights()}`;
  const D = days(), s = summary(D), r = M.rate();
  const open = S.all('orders', o => o.status === 'open'), openU = open.reduce((a, o) => a + Number(o.total_usd || 0), 0);
  const owed = S.all('documents', d => d.type === 'invoice' && d.status !== 'Cancelled').reduce((a, d) => { const t = docTotals(d); return a + (d.currency === 'LRD' ? t.balance / r : t.balance); }, 0);
  const atWork = S.all('attendance', a => !a.clock_out).sort((a, b) => a.clock_in.localeCompare(b.clock_in));
  const rooms = S.all('rooms', x => x.active !== false), inRooms = S.all('stays', x => !x.checked_out_at);
  const head = `<div class="page-h"><div><h1>Dashboard</h1><span class="mut small">${esc(M.bizName())} · L$${r} = $1 · updates live</span></div><button class="btn" data-act="db_pdf">Report PDF</button></div>
    <div class="chips" style="margin-bottom:10px">${PERIODS.map(([k, l]) => `<button class="chip${period === k ? ' on' : ''}" data-act="db_p" data-v="${k}">${l}</button>`).join('')}</div>
    ${tabChips()}${backupReminder()}${checklistCard()}`;
  const closed = S.all('cash_counts', c => c.closed_at && D.includes(c.day)).sort((a, b) => b.day.localeCompare(a.day));
  const head2 = head + closed.map(c => `<div class="info" style="display:flex;justify-content:space-between;align-items:center;gap:10px"><span>✓ Day <b>${esc(c.day)}</b> closed by ${esc(c.closed_by || '')} at ${tm(c.closed_at)}${c.counted_usd != null ? ` · counted ${usd(c.counted_usd)} + ${lrd(c.counted_lrd || 0)}` : ''}${c.note ? ' · ' + esc(c.note) : ''}</span><button class="btn sm" data-act="db_dayrep" data-v="${c.day}">Report</button></div>`).join('');
  if (tab === 'staff') return head2 + staffTab(s, atWork);
  if (tab === 'activity') return head2 + activityTab(s);
  return head2 + `<div class="cards3">
      <div class="card"><small class="mut">Sales</small><div class="big num">${usd(s.sales)}</div><span class="mut small">${lrd(s.sales * r)} · ${s.paid.length} bills · avg ${usd(s.paid.length ? s.sales / s.paid.length : 0)}</span></div>
      <div class="card"><small class="mut">Money received</small><div class="big num">${usd(s.inU)}</div><span class="mut small">+ ${lrd(s.inL)}</span></div>
      <div class="card"><small class="mut">Expenses</small><div class="big num">${usd(s.expU)}</div><span class="mut small">+ ${lrd(s.expL)}</span></div>
      <div class="card"><small class="mut">Open bills now</small><div class="big num">${usd(openU)}</div><span class="mut small">${open.length} not paid yet</span></div>
      <div class="card"><small class="mut">Owed on invoices</small><div class="big num">${usd(owed)}</div><span class="mut small">catering & accounts</span></div>
      ${bcCard(D)}
      <div class="card"><small class="mut">Now</small><div class="big num">${atWork.length} at work</div><span class="mut small">${inRooms.length}/${rooms.length} rooms taken${s.voided.length ? ' · ' + s.voided.length + ' voided sale(s)' : ''}</span></div></div>
    <div class="grid2" style="gap:14px;margin-top:14px;align-items:start">
      <div class="card"><h2>Sales by area</h2>${bars(Object.entries(s.area).sort((a, b) => b[1] - a[1]), usd)}</div>
      <div class="card"><h2>${D.length > 1 ? 'Sales by day' : 'Sales by hour'}</h2>${D.length > 1 ? bars(s.perDay.map(([d, v]) => [d.slice(5), v]), usd) : bars(s.hours.map((v, h) => [String(h).padStart(2, '0') + ':00', v]).filter(x => x[1] > 0), usd)}</div>
      <div class="card"><h2>How customers paid</h2><table><tbody>${Object.entries(s.methods).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.USD ? usd(v.USD) : ''}</td><td class="n">${v.LRD ? lrd(v.LRD) : ''}</td></tr>`).join('') || '<tr><td class="mut">Nothing yet</td></tr>'}</tbody></table></div>
      <div class="card"><h2>Best sellers</h2><table><tbody>${s.top.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n mut">${v.qty}×</td><td class="n">${usd(v.usd)}</td></tr>`).join('') || '<tr><td class="mut">Nothing yet</td></tr>'}</tbody></table></div>
      <div class="card"><h2>Money taken by</h2>${bars(Object.entries(s.byStaff).sort((a, b) => b[1] - a[1]), usd)}</div>
      <div class="card"><h2>Sales by server</h2>${bars(Object.entries(s.bySrv).sort((a, b) => b[1] - a[1]), usd)}</div>
    </div>
    ${s.voidItems || s.voided.length || s.discounts ? `<div class="warnbox" style="margin-top:14px">Watch: ${s.voided.length} voided sale(s), ${s.voidItems} item(s) removed after sending, ${s.discounts} discount(s). See Activity for who approved them.</div>` : ''}`;
}

function staffTab(s, atWork) {
  const hrs = a => ((new Date(a.clock_out || Date.now()) - new Date(a.clock_in)) / 3600000);
  const tot = {}; for (const a of s.att) { const k = a.staff_name; tot[k] = tot[k] || { h: 0, days: 0, late: 0 }; tot[k].h += hrs(a); tot[k].days++; if (lateMins(a)) tot[k].late++; }
  return `<div class="card" style="margin-bottom:14px"><h2>At work now</h2><div class="list" style="margin-top:8px">${atWork.map(a => { const st = S.get('staff', a.staff_id), l = lateMins(a); return `<div class="li"><div class="grow"><b>${esc(a.staff_name)}</b> <span class="tag">${esc(M.ROLES[st && st.role] || '')}</span>${l ? ` <span class="tag red">${l} min late</span>` : ''}<br><span class="mut small">In at ${tm(a.clock_in)} · ${hrs(a).toFixed(1)} h so far</span></div></div>`; }).join('') || '<p class="mut small">Nobody is clocked in.</p>'}</div></div>
    <div class="card" style="margin-bottom:14px"><h2>Hours worked</h2><table><thead><tr><th>Staff</th><th class="n">Days</th><th class="n">Hours</th><th class="n">Late</th></tr></thead><tbody>${Object.entries(tot).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.days}</td><td class="n">${v.h.toFixed(1)}</td><td class="n">${v.late ? `<span class="tag red">${v.late}</span>` : '0'}</td></tr>`).join('') || '<tr><td class="mut">No attendance yet</td></tr>'}</tbody></table></div>
    <div class="card"><h2>Clock-in record</h2><table><thead><tr><th>Staff</th><th>In</th><th>Out</th><th class="n">Hours</th></tr></thead><tbody>${s.att.slice().reverse().map(a => { const l = lateMins(a); return `<tr><td>${esc(a.staff_name)}${l ? ` <span class="tag red">${l}m late</span>` : ''}</td><td>${dtm(a.clock_in)}</td><td>${a.clock_out ? tm(a.clock_out) : '<span class="tag green">at work</span>'}</td><td class="n">${hrs(a).toFixed(1)}</td></tr>`; }).join('')}</tbody></table>
    <p class="mut small">Set each person's shift start time in Settings → Staff to see who comes late (10 minutes grace).</p></div>`;
}

function activityTab(s) {
  const names = [...new Set(s.log.map(l => l.staff_name).filter(Boolean))].sort();
  const L = s.log.filter(l => !who || l.staff_name === who).slice(0, 300);
  return `<select data-in="db_who" style="margin-bottom:12px;max-width:320px"><option value="">Everyone</option>${names.map(n => `<option ${who === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
    <div class="card"><table><tbody>${L.map(l => `<tr><td class="mut small" style="white-space:nowrap">${tm(l.at)}</td><td><b>${esc(l.staff_name || '')}</b> ${esc(l.action)}${l.detail ? `<br><span class="mut small">${esc(l.detail)}</span>` : ''}</td></tr>`).join('') || '<tr><td class="mut">Nothing recorded yet.</td></tr>'}</tbody></table></div>
    <p class="mut small">Everything staff do is recorded here and cannot be changed or deleted.</p>`;
}

acts.db_dayrep = el => sendReport([el.dataset.v]);
acts.db_p = el => { period = el.dataset.v; render(); };
const tabChips = () => `<div class="chips" style="margin-bottom:14px">${[['overview', 'Overview'], ['insights', 'Insights & trends'], ['staff', 'Staff & attendance'], ['activity', 'Activity']].map(([k, l]) => `<button class="chip${tab === k ? ' on' : ''}" data-act="db_t" data-v="${k}">${l}</button>`).join('')}</div>`;
acts.db_t = el => { tab = el.dataset.v; render(); };
inputs.db_who = el => { who = el.value; render(); };

// ---------- end-of-day / period report as PDF ----------
acts.db_pdf = () => sendReport(days());
// Send the report: WhatsApp summary to the owner, or the full PDF.
export function sendReport(D) {
  const s = summary(D), r = M.rate(), c = D.length === 1 && S.all('cash_counts', x => x.day === D[0])[0];
  const msg = [`*${M.bizName()} report* ${D[0]}${D.length > 1 ? ' to ' + D[D.length - 1] : ''}`, '',
    `Sales: *${usd(s.sales)}* (${s.paid.length} bills)`, `Received: ${usd(s.inU)} + ${lrd(s.inL)}`, `Expenses: ${usd(s.expU)} + ${lrd(s.expL)}`,
    ...Object.entries(s.methods).map(([k, v]) => `  ${k}: ${[v.USD ? usd(v.USD) : '', v.LRD ? lrd(v.LRD) : ''].filter(Boolean).join(' + ')}`),
    c && c.counted_usd != null ? `Cash counted: ${usd(c.counted_usd)} + ${lrd(c.counted_lrd || 0)} by ${c.counted_by || ''}` : '',
    c && c.closed_at ? `Day closed by ${c.closed_by} at ${tm(c.closed_at)}${c.note ? ' — ' + c.note : ''}` : '',
    s.voided.length ? `Voided sales: ${s.voided.length}` : ''].filter(Boolean).join('\n');
  sendMenu({ title: 'Report ' + D[0] + (D.length > 1 ? ' to ' + D[D.length - 1] : ''), phone: M.settings().owner_wa, phoneLabel: "Owner's WhatsApp number", message: msg, makePdf: () => reportPdf(D) });
}
export async function reportPdf(D) {
  const s = summary(D), r = M.rate(), st = M.settings(), one = D.length === 1;
  const fmtDay = d => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const counts = s.money.map(m => m.count).filter(Boolean), closed = counts.filter(c => c.closed_at);
  const period = one ? fmtDay(D[0]) : fmtDay(D[0]) + ' – ' + fmtDay(D[D.length - 1]);
  const P = await K.newDoc('cg', one ? 'Daily business report' : 'Business report', [
    ['Period', one ? D[0] : D[0] + ' to ' + D[D.length - 1]], ['Business day ends', st.dayEnd + ':00 next morning'], ['Exchange rate', 'L$' + r + ' = US$1'],
    ['Status', one ? (closed.length ? 'Closed by ' + closed[0].closed_by + ' ' + tm(closed[0].closed_at) : 'Not closed yet') : closed.length + ' of ' + D.length + ' days closed'],
    ['Printed', dtm(Date.now()) + (A.user ? ' · ' + A.user.name : '')]], { subtitle: period });
  // ----- money at a glance -----
  const exp = s.money.reduce((a, m) => ({ u: a.u + m.expectU, l: a.l + m.expectL }), { u: 0, l: 0 });
  const cnt = counts.filter(c => c.counted_usd != null);
  const diffU = cnt.length ? cnt.reduce((a, c) => a + Number(c.counted_usd || 0), 0) - s.money.filter(m => m.count && m.count.counted_usd != null).reduce((a, m) => a + m.expectU, 0) : null;
  const diffL = cnt.length ? cnt.reduce((a, c) => a + Number(c.counted_lrd || 0), 0) - s.money.filter(m => m.count && m.count.counted_usd != null).reduce((a, m) => a + m.expectL, 0) : null;
  const ok = diffU != null && Math.abs(diffU) < 0.01 && Math.abs(diffL) < 1;
  const ptsU = S.all('payments', p => !p.void && p.method === 'Loyalty points' && D.includes(dayKey(p.received_at, st.dayEnd))).reduce((a, p) => a + Number(p.amount), 0);
  const openB = S.all('orders', o => o.status === 'open'), ev = S.all('events', e => e.status !== 'Cancelled' && D.includes(e.date)).map(eventMoney);
  K.tiles(P, [
    { label: 'Sales', value: usd(s.sales), sub: `${s.paid.length} bill(s) · avg ${usd(s.paid.length ? s.sales / s.paid.length : 0)}` },
    { label: 'Money received', value: usd(s.inU), sub: '+ ' + lrd(s.inL) + ' (after change)' },
    { label: 'Expenses', value: usd(s.expU), sub: '+ ' + lrd(s.expL) },
    { label: 'Cash drawer', value: diffU == null ? 'Not counted' : ok ? 'Correct' : (diffU < -0.005 || diffL < -0.5 ? 'Short' : 'Over'), tone: diffU == null ? undefined : ok ? 'good' : 'bad',
      sub: diffU == null ? `should hold ${usd(exp.u)} + ${lrd(exp.l)}` : ok ? 'counted = expected' : `${usd(diffU)} / ${lrd(diffL)}` },
    { label: 'Open bills now', value: usd(openB.reduce((a, o) => a + Number(o.total_usd || 0), 0)), sub: openB.length + ' not paid yet' },
    { label: 'Voids', value: String(s.voided.length + s.voidItems), sub: `${s.voided.length} sale(s) · ${s.voidItems} item(s)`, tone: s.voided.length + s.voidItems ? 'bad' : undefined },
    { label: 'Loyalty points used', value: usd(ptsU), sub: 'paid with points, not cash' },
    { label: 'Bailey Caters', value: usd(ev.reduce((a, m) => a + m.income, 0)), sub: `${ev.length} event(s) · profit ${usd(ev.reduce((a, m) => a + m.profit, 0))}` }]);
  // ----- how customers paid -----
  K.heading(P, 'How customers paid', 'after change given back');
  const meth = Object.entries(s.methods);
  if (meth.length) K.table(P, [{ h: 'Method', w: 70 }, { h: 'US$', w: 40, a: 'right' }, { h: 'L$', w: 40, a: 'right' }, { h: 'Value in US$', w: 40, a: 'right' }],
    meth.map(([k, v]) => [k, v.USD ? usd(v.USD) : '—', v.LRD ? lrd(v.LRD) : '—', usd(v.USD + v.LRD / r)]), { total: ['Total', usd(s.inU), lrd(s.inL), usd(s.inU + s.inL / r)] });
  else K.muted(P, 'No payments received.');
  // ----- sales by area -----
  K.heading(P, 'Sales by area');
  const areas = Object.entries(s.area).sort((a, b) => b[1] - a[1]);
  if (areas.length) K.bars(P, areas.map(([k, v]) => [k, v, usd(v)])); else K.muted(P, 'No sales.');
  if (!one && s.perDay.some(x => x[1] > 0)) { K.heading(P, 'Sales by day'); K.bars(P, s.perDay.map(([d, v]) => [fmtDay(d), v, usd(v)])); }
  // ----- cash drawer -----
  K.heading(P, 'Cash drawer', one ? '' : 'per business day');
  K.table(P, [{ h: one ? '' : 'Day', w: one ? 60 : 34 }, ...(one ? [] : []), { h: 'Float', w: 30, a: 'right' }, { h: 'Cash in', w: 30, a: 'right' }, { h: 'Expenses', w: 30, a: 'right' }, { h: 'Should be', w: 32, a: 'right' }, { h: 'Counted', w: 32, a: 'right' }, { h: 'Difference', w: 32, a: 'right' }],
    s.money.flatMap((m, i) => {
      const c = m.count || {}, has = c.counted_usd != null, label = one ? '' : D[i].slice(5) + ' ';
      const dU = has ? c.counted_usd - m.expectU : null, dL = has ? (c.counted_lrd || 0) - m.expectL : null;
      return [[label + 'US$', usd(c.float_usd || 0), usd(m.cashU), usd(m.expU), usd(m.expectU), has ? usd(c.counted_usd) : '—', has ? (Math.abs(dU) < 0.01 ? 'OK' : usd(dU)) : '—'],
              [label + 'L$', lrd(c.float_lrd || 0), lrd(m.cashL), lrd(m.expL), lrd(m.expectL), has ? lrd(c.counted_lrd || 0) : '—', has ? (Math.abs(dL) < 1 ? 'OK' : lrd(dL)) : '—']];
    }).filter((row, i) => one || s.money[Math.floor(i / 2)].pays.length || s.money[Math.floor(i / 2)].count || s.money[Math.floor(i / 2)].exp.length));
  for (const c of closed) if (c.note) K.muted(P, `Note from ${c.closed_by} (${c.day}): ${c.note}`);
  // ----- expenses -----
  const exps = s.money.flatMap(m => m.exp).sort((a, b) => a.created_at.localeCompare(b.created_at));
  K.heading(P, 'Expenses', exps.length ? exps.length + ' item(s)' : '');
  if (exps.length) K.table(P, [{ h: one ? 'Time' : 'Day', w: 22 }, { h: 'What for', w: 70 }, { h: 'Taken by', w: 34 }, { h: 'Given by', w: 34 }, { h: 'Amount', w: 30, a: 'right' }],
    exps.map(e => [one ? tm(e.created_at) : e.day.slice(5), e.description, e.taken_by || '', e.given_by || '', money(e.amount, e.currency)]),
    { total: ['', 'Total', '', '', [s.expU ? usd(s.expU) : '', s.expL ? lrd(s.expL) : ''].filter(Boolean).join(' + ') || '—'] });
  else K.muted(P, 'No expenses.');
  // ----- items and people -----
  K.heading(P, 'Best sellers');
  if (s.top.length) K.table(P, [{ h: '#', w: 10, a: 'center' }, { h: 'Item', w: 110 }, { h: 'Qty', w: 25, a: 'right' }, { h: 'Sales', w: 35, a: 'right' }], s.top.map(([k, v], i) => [i + 1, k, v.qty, usd(v.usd)]));
  else K.muted(P, 'No sales.');
  const staffRows = [...new Set([...Object.keys(s.byStaff), ...Object.keys(s.bySrv)])].map(n => [n === '—' ? '(no server named)' : n, s.byStaff[n] ? usd(s.byStaff[n]) : '—', s.bySrv[n] ? usd(s.bySrv[n]) : '—']);
  K.heading(P, 'Staff: money taken and sales served');
  if (staffRows.length) K.table(P, [{ h: 'Staff', w: 90 }, { h: 'Money taken', w: 45, a: 'right' }, { h: 'Sales served', w: 45, a: 'right' }], staffRows); else K.muted(P, 'Nothing yet.');
  K.heading(P, 'Attendance');
  if (s.att.length) K.table(P, [{ h: 'Name', w: 60 }, { h: 'Clocked in', w: 40 }, { h: 'Clocked out', w: 30 }, { h: 'Hours', w: 20, a: 'right' }, { h: 'Late', w: 30, a: 'right' }],
    s.att.map(a => { const l = lateMins(a); return [a.staff_name, dtm(a.clock_in), a.clock_out ? tm(a.clock_out) : 'still in', ((new Date(a.clock_out || Date.now()) - new Date(a.clock_in)) / 3600000).toFixed(1), l ? l + ' min' : '—']; }),
    { colors: s.att.map(a => lateMins(a) ? [null, null, null, null, [176, 40, 20]] : null) });
  else K.muted(P, 'Nobody clocked in.');
  const flagged = s.log.filter(l => /Void|Cancel|discount|Removed|Moved a bill|Reopened/i.test(l.action)).reverse();
  K.heading(P, 'Voids, cancellations and discounts');
  if (flagged.length) K.table(P, [{ h: 'Time', w: 24 }, { h: 'Who', w: 36 }, { h: 'What', w: 120 }], flagged.map(l => [one ? tm(l.at) : dtm(l.at), l.staff_name || '', l.action + (l.detail ? ': ' + l.detail : '')]),
    { colors: flagged.map(() => [null, null, [150, 40, 20]]) });
  else K.muted(P, 'None. ✓'.replace('✓', ''));
  K.signatures(P, ['Prepared by (cashier)', 'Checked by (manager)', 'Owner']);
  K.finish(P, M.bizName() + ' · business report · ' + period);
  await saveBlob(P.output('blob'), `Capital Grill report ${D[0]}${D.length > 1 ? ' to ' + D[D.length - 1] : ''}.pdf`, 'application/pdf');
}

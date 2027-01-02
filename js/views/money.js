// Money for the day: what came in (by method and currency), expenses paid from the drawer,
// and the end-of-day cash count compared with what should be there.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, nowIso, toast, tm, dayKey, stableId } from '../util.js';
import { A, acts, render, openModal, closeModal, mhead, approve, ask } from '../ui.js';
import { sendReport } from './dash.js';
import { vShifts, vAccounts, shiftBanner, shiftId } from './shifts.js';
import { deviceCopy } from './backup.js';
import { stockForOrder, stockNeed, stockTaken } from './stock.js';
import { depositList } from './deposits.js';

let day = null;
const shift = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

export function dayMoney(d) {
  const st = M.settings();
  const pays = S.all('payments', p => !p.void && !p.old && M.isMoney(p) && dayKey(p.received_at, st.dayEnd) === d);
  const exp = S.all('expenses', e => e.day === d);
  const by = {};
  for (const p of pays) { const k = p.method; by[k] = by[k] || { USD: 0, LRD: 0, n: 0 }; by[k][p.currency] += Number(p.amount); if (Number(p.amount) > 0) by[k].n++; }
  const sum = (L, cur) => L.filter(x => x.currency === cur).reduce((a, x) => a + Number(x.amount), 0);
  const cash = pays.filter(p => p.method === 'Cash');
  const count = S.all('cash_counts', c => c.day === d)[0] || null;
  const r = { pays, exp, by, inU: sum(pays, 'USD'), inL: sum(pays, 'LRD'), cashU: sum(cash, 'USD'), cashL: sum(cash, 'LRD'), expU: sum(exp, 'USD'), expL: sum(exp, 'LRD'), count };
  r.expectU = (Number(count && count.float_usd) || 0) + r.cashU - r.expU;
  r.expectL = (Number(count && count.float_lrd) || 0) + r.cashL - r.expL;
  return r;
}

export const goTab = t => { mtab = t; };
let mtab = 'day';
acts.mo_tab = el => { mtab = el.dataset.v; render(); };
export function vMoney() {
  const tabs = `<div class="chips" style="margin-bottom:14px">${[['day', 'Day & cash count'], ['shifts', 'Cashier shifts'], ['accounts', 'Customer accounts']].map(([k, l]) => `<button class="chip${mtab === k ? ' on' : ''}" data-act="mo_tab" data-v="${k}">${l}</button>`).join('')}</div>`;
  if (mtab === 'shifts') return `<div class="page-h"><h1>Money</h1></div>${tabs}${vShifts()}`;
  if (mtab === 'accounts') return `<div class="page-h"><h1>Money</h1></div>${tabs}${vAccounts()}`;
  return vDay(tabs);
}
function vDay(tabs) {
  const today = M.today(); day = day || today;
  const m = dayMoney(day), c = m.count, mgr = M.isMgr(A.user), closed = !!(c && c.closed_at), till = ['owner', 'manager', 'cashier'].includes(A.user.role);
  const edit = !closed && till;   // read-only for supervisors who only check
  const diff = (got, want, cur) => { const d = Number(got) - want; const t = Math.abs(d) < (cur === 'LRD' ? 1 : 0.01) ? 'Correct' : (d > 0 ? 'Over by ' : 'Short by ') + money(Math.abs(d), cur); return `<span class="tag ${t === 'Correct' ? 'green' : d > 0 ? 'gold' : 'red'}">${t}</span>`; };
  return `<div class="page-h"><div><h1>Money</h1><span class="mut small">Business day ${esc(day)}${day === today ? ' (today)' : ''} · ends ${M.settings().dayEnd}:00 next morning</span></div>
    <div class="row" style="flex:none"><button class="btn" data-act="mo_day" data-v="-1">‹ Day before</button>${day !== today ? '<button class="btn" data-act="mo_day" data-v="1">Next day ›</button>' : ''}${till && !closed ? '<button class="btn pri" data-act="dc_close">Close the day</button>' : ''}</div></div>${tabs}${shiftBanner()}
    ${closed ? `<div class="info" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><span>🔒 This day was <b>closed</b> by ${esc(c.closed_by || '')} at ${tm(c.closed_at)}. Expenses and the cash count are locked.${c.note ? '<br>Note: ' + esc(c.note) : ''}</span><span class="row" style="flex:none"><button class="btn sm" data-act="dc_rep">Report PDF</button>${mgr ? '<button class="btn sm ghost" data-act="dc_reopen">Reopen</button>' : ''}</span></div>` : ''}
    ${mgr ? checkCard(day) : ''}
    <div class="cards3">
      <div class="card"><small class="mut">Received US$</small><div class="big num">${usd(m.inU)}</div></div>
      <div class="card"><small class="mut">Received L$</small><div class="big num">${lrd(m.inL)}</div></div>
      <div class="card"><small class="mut">Expenses</small><div class="big num">${usd(m.expU)}${m.expL ? ' + ' + lrd(m.expL) : ''}</div></div></div>
    <div class="card" style="margin:14px 0"><h2>How it was paid</h2><table><thead><tr><th>Method</th><th class="n">US$</th><th class="n">L$</th><th class="n">Payments</th></tr></thead><tbody>
      ${Object.entries(m.by).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.USD ? usd(v.USD) : '—'}</td><td class="n">${v.LRD ? lrd(v.LRD) : '—'}</td><td class="n">${v.n}</td></tr>`).join('') || '<tr><td colspan="4" class="mut">Nothing received yet.</td></tr>'}
      <tr><td><b>Total</b></td><td class="n"><b>${usd(m.inU)}</b></td><td class="n"><b>${lrd(m.inL)}</b></td><td class="n">${m.pays.filter(p => Number(p.amount) > 0).length}</td></tr></tbody></table><p class="mut small" style="margin:8px 0 0">Amounts are after change given back. Example: a customer paid US$20 and got L$1,400 change → +$20.00 and −L$1,400.</p></div>
    ${till ? depositList() : ''}
    <div class="card" style="margin-bottom:14px"><div class="page-h" style="margin:0 0 8px"><h2>Expenses</h2>${edit ? '<button class="btn pri" data-act="ex_new">+ Expense</button>' : ''}</div>
      <div class="list">${m.exp.sort((a, b) => b.created_at.localeCompare(a.created_at)).map(e => `<div class="li"><div class="grow"><b>${esc(e.description)}</b><br><span class="mut small">${tm(e.created_at)} · taken by ${esc(e.taken_by || '—')} · given by ${esc(e.given_by || '—')}</span></div><b class="num">${money(e.amount, e.currency)}</b>${mgr && !closed ? `<button class="btn sm ghost" data-act="ex_del" data-id="${e.id}" aria-label="Remove">✕</button>` : ''}</div>`).join('') || '<p class="mut small">No expenses.</p>'}</div></div>
    <div class="card"><h2>Cash count</h2><p class="mut small">Count the cash in the drawer at closing. “Float” is the change money that was in the drawer at the start.</p>
      <table><tbody>
      <tr><td>Float at start</td><td class="n">${usd(c ? c.float_usd || 0 : 0)}</td><td class="n">${lrd(c ? c.float_lrd || 0 : 0)}</td></tr>
      <tr><td>+ Cash taken in (after change given)</td><td class="n">${usd(m.cashU)}</td><td class="n">${lrd(m.cashL)}</td></tr>
      <tr><td>− Expenses</td><td class="n">${usd(m.expU)}</td><td class="n">${lrd(m.expL)}</td></tr>
      <tr><td><b>Should be in the drawer</b></td><td class="n"><b>${usd(m.expectU)}</b></td><td class="n"><b>${lrd(m.expectL)}</b></td></tr>
      ${c && c.counted_usd != null ? `<tr><td><b>Counted</b> by ${esc(c.counted_by || '')}</td><td class="n"><b>${usd(c.counted_usd)}</b><br>${diff(c.counted_usd, m.expectU, 'USD')}</td><td class="n"><b>${lrd(c.counted_lrd)}</b><br>${diff(c.counted_lrd, m.expectL, 'LRD')}</td></tr>` : ''}
      </tbody></table>
      ${edit ? `<div class="grid2" style="margin-top:12px">
        <label class="f">Float US$<input id="cc-fu" type="number" inputmode="decimal" value="${c ? c.float_usd ?? '' : ''}"></label><label class="f">Float L$<input id="cc-fl" type="number" inputmode="decimal" value="${c ? c.float_lrd ?? '' : ''}"></label>
        <label class="f">Counted US$<input id="cc-u" type="number" inputmode="decimal" value="${c ? c.counted_usd ?? '' : ''}"></label><label class="f">Counted L$<input id="cc-l" type="number" inputmode="decimal" value="${c ? c.counted_lrd ?? '' : ''}"></label></div>
        <button class="btn go block" data-act="cc_save">Save cash count</button>` : ''}</div>`;
}
acts.mo_day = el => { day = shift(day, Number(el.dataset.v)); if (day > M.today()) day = M.today(); render(); };

acts.ex_new = () => {
  const staff = M.activeStaff();
  openModal(`${mhead('Expense from the drawer')}
    <label class="f">What for<input id="ex-d" placeholder="Charcoal, gas, ice, transport…" autofocus></label>
    <div class="grid2"><label class="f">Amount<input id="ex-a" type="number" inputmode="decimal"></label>
    <label class="f">Currency<select id="ex-c"><option value="LRD">L$</option><option value="USD">US$</option></select></label></div>
    <label class="f">Who took the money<input id="ex-t" list="ex-staff" placeholder="Name"><datalist id="ex-staff">${staff.map(s => `<option value="${esc(s.name)}">`).join('')}</datalist></label>
    <button class="btn pri block lg" data-act="ex_save">Save expense</button>`);
};
acts.ex_save = () => {
  if (isClosed(day || M.today())) return toast('This day is closed. Ask a manager to reopen it.');
  const d = $('#ex-d').value.trim(), a = parseFloat($('#ex-a').value), c = $('#ex-c').value, t = $('#ex-t').value.trim();
  if (!d) return toast('Write what the money was for');
  if (!(a > 0)) return toast('Enter the amount');
  if (!t) return toast('Write who took the money');
  S.save('expenses', { day: day || M.today(), description: d, amount: a, currency: c, taken_by: t, given_by: A.user.name, shift_id: shiftId() });
  M.log('Paid an expense', `${d} · ${money(a, c)} · taken by ${t}`);
  closeModal(); toast('Expense saved'); render();
};
acts.ex_del = async el => {
  const e = S.get('expenses', el.dataset.id);
  const ok = await approve(`Remove expense “${e.description}” (${money(e.amount, e.currency)})`, true); if (!ok) return;
  S.remove('expenses', e); M.log('Removed an expense', `${e.description} · ${money(e.amount, e.currency)} · ${ok.reason}`); render();
};
const isClosed = d => !!(S.all('cash_counts', x => x.day === d && x.closed_at)[0]);
acts.cc_save = () => {
  if (isClosed(day)) return toast('This day is closed');
  const n = id => { const v = $(id).value; return v === '' ? null : Number(v); };
  const c = countRow(day);

  Object.assign(c, { float_usd: n('#cc-fu'), float_lrd: n('#cc-fl'), counted_usd: n('#cc-u'), counted_lrd: n('#cc-l'), counted_by: A.user.name });
  S.save('cash_counts', c);
  M.log('Saved the cash count', `${day} · counted ${usd(c.counted_usd || 0)} + ${lrd(c.counted_lrd || 0)}`);
  toast('Cash count saved'); render();
};

function countRow(d) {
  const id = stableId(((S.meta.business || {}).id || '') + ':cash:' + d);
  const c = S.all('cash_counts', x => x.day === d)[0] || S.raw('cash_counts', id) || { id, day: d };
  c.deleted = false; return c;
}

// ---------- end of day ----------
acts.dc_close = () => {
  const m = dayMoney(day), c = m.count || {}, open = S.all('orders', o => o.status === 'open');
  const openU = open.reduce((a, o) => a + Number(o.total_usd || 0), 0);
  const kOpen = S.all('kitchen_tickets', k => k.status !== 'served').length, atWork = S.all('attendance', a => !a.clock_out);
  const v = x => x == null ? '' : x;
  openModal(`${mhead('Close the day · ' + esc(day))}
    ${open.length ? `<div class="warnbox">${open.length} bill(s) still open (${usd(openU)}). They stay open and move to tomorrow. Take payment first if the customers are leaving.</div>` : '<div class="info">All bills are paid. ✓</div>'}
    ${kOpen ? `<div class="warnbox">${kOpen} kitchen/bar order(s) not marked served.</div>` : ''}
    ${atWork.length ? `<div class="info">Still clocked in: ${atWork.map(a => esc(a.staff_name)).join(', ')}. They can clock out from the login screen.</div>` : ''}
    <table style="margin-bottom:12px"><tbody><tr><td>Received today</td><td class="n">${usd(m.inU)}</td><td class="n">${lrd(m.inL)}</td></tr>
    <tr><td>Cash that should be in the drawer</td><td class="n"><b>${usd(m.expectU)}</b></td><td class="n"><b>${lrd(m.expectL)}</b></td></tr></tbody></table>
    <h3>Count the cash</h3><div class="grid2">
    <label class="f">Float at start US$<input id="dc-fu" type="number" inputmode="decimal" value="${v(c.float_usd)}"></label><label class="f">Float at start L$<input id="dc-fl" type="number" inputmode="decimal" value="${v(c.float_lrd)}"></label>
    <label class="f">Counted US$<input id="dc-u" type="number" inputmode="decimal" value="${v(c.counted_usd)}" autofocus></label><label class="f">Counted L$<input id="dc-l" type="number" inputmode="decimal" value="${v(c.counted_lrd)}"></label></div>
    <label class="f">Note for the owner (optional)<input id="dc-note" placeholder="Anything she should know about today"></label>
    <button class="btn pri block lg" data-act="dc_go">Close the day and make the report</button>
    <p class="mut small">After closing, expenses and the cash count for ${esc(day)} are locked. Then you can send the report to the owner by WhatsApp or save it as PDF. The owner also sees it on her dashboard.</p>`, { wide: true });
};
acts.dc_go = async () => {
  const n = id => { const x = $(id).value; return x === '' ? null : Number(x); };
  if (n('#dc-u') == null || n('#dc-l') == null) return toast('Count the cash first (enter 0 if none)');
  const m0 = dayMoney(day), c = countRow(day);
  Object.assign(c, { float_usd: n('#dc-fu'), float_lrd: n('#dc-fl'), counted_usd: n('#dc-u'), counted_lrd: n('#dc-l'), counted_by: A.user.name, closed_at: nowIso(), closed_by: A.user.name, note: $('#dc-note').value.trim() || null });
  S.save('cash_counts', c);
  const m = dayMoney(day), dU = c.counted_usd - m.expectU, dL = c.counted_lrd - m.expectL;
  M.log('Closed the day', `${day} · counted ${usd(c.counted_usd)} + ${lrd(c.counted_lrd)} · ${Math.abs(dU) < 0.01 && Math.abs(dL) < 1 ? 'drawer correct' : 'difference ' + usd(dU) + ' / ' + lrd(dL)}`);
  closeModal(); render(); toast('Day closed');
  deviceCopy('day closed');
  sendReport([day]);
};
acts.dc_rep = () => sendReport([day]);
acts.dc_reopen = async () => {
  const ok = await approve('Reopen ' + day + ' so expenses and the cash count can be changed', true); if (!ok) return;
  const c = countRow(day); c.closed_at = null; c.closed_by = null; S.save('cash_counts', c);
  M.log('Reopened a closed day', day + ' · ' + ok.reason + ' · by ' + ok.by); render();
};

// ---------- Money check: finds bills paid twice, stock taken twice, and money with no paid bill ----------
export function moneyCheck(d) {
  const st = M.settings(), out = [];
  const pays = S.all('payments', p => p.order_id && !p.void && !p.old && p.received_at && dayKey(p.received_at, st.dayEnd) === d);
  const byOrder = {};
  for (const p of pays) (byOrder[p.order_id] = byOrder[p.order_id] || []).push(p);
  for (const [oid, L] of Object.entries(byOrder)) {
    const o = S.get('orders', oid) || S.raw('orders', oid);
    if (!o || o.deleted || o.status !== 'paid') {
      const u = L.reduce((a, p) => a + (p.currency === 'LRD' ? Number(p.amount) / (Number(p.rate) || M.rate()) : Number(p.amount)), 0);
      out.push({ kind: 'nobill', order: o, pays: L, text: `Money with no paid bill: ${L.map(p => p.method + ' ' + money(p.amount, p.currency)).join(' + ')} (receipt ${esc(L[0].receipt_no || '?')}${o ? ', bill is ' + (o.deleted ? 'deleted' : o.status) : ''}) · ≈ ${usd(u)}` });
      continue;
    }
    const groups = {}; for (const p of L) (groups[p.received_at] = groups[p.received_at] || []).push(p);
    const times = Object.keys(groups).sort();
    if (times.length > 1) out.push({ kind: 'twice', order: o, extra: times.slice(1).flatMap(t => groups[t]),
      text: `Bill ${esc(o.number)} (${esc(o.table_label || '')}, ${usd(o.total_usd)}) was paid ${times.length} times: ${times.map(t => tm(t) + ' ' + groups[t].filter(p => p.amount > 0).map(p => p.method + ' ' + money(p.amount, p.currency)).join(' + ')).join(' · ')}` });
  }
  // stock taken more than the bill needs
  const seen = new Set(out.map(x => x.order && x.order.id));
  for (const o of S.all('orders', o => o.status === 'paid' && o.closed_at && dayKey(o.closed_at, st.dayEnd) === d)) {
    if (seen.has(o.id)) continue;
    const need = stockNeed(o), had = stockTaken(o);
    const extra = Object.keys(had).filter(id => (had[id] || 0) - (need[id] || 0) > 0.0001);
    if (extra.length) out.push({ kind: 'stock', order: o, text: `Bill ${esc(o.number)} took stock twice: ${extra.map(id => { const s = S.get('stock_items', id); return (s ? esc(s.name) : 'item') + ' ' + Math.round((had[id] - (need[id] || 0)) * 100) / 100 + ' extra'; }).join(', ')}` });
  }
  return out;
}
function checkCard(d) {
  const P = moneyCheck(d);
  if (!P.length) return `<div class="info" style="margin-bottom:14px">✓ Money check: no bill paid twice, no stock taken twice, no money without a bill.</div>`;
  return `<div class="card" style="margin-bottom:14px;border-color:#f0b4a8"><h2>⚠️ Money check found ${P.length} problem(s)</h2>
    <p class="mut small" style="margin-top:0">Fixing cancels the extra payment (it was counted twice; no money moves) and puts the extra stock back. Every fix is recorded on Owner's watch.</p>
    <div class="list">${P.map((x, i) => `<div class="li" style="flex-wrap:wrap"><div class="grow small">${x.text}</div>${x.kind === 'nobill' ? '' : `<button class="btn sm pri" data-act="mc_fix" data-i="${i}">Fix</button>`}</div>`).join('')}</div>
    ${P.filter(x => x.kind !== 'nobill').length > 1 ? '<button class="btn go block" style="margin-top:10px" data-act="mc_fixall">Fix all</button>' : ''}</div>`;
}
async function fixOne(x, by) {
  if (x.kind === 'twice') for (const p of x.extra) { p.void = true; p.void_reason = 'Counted twice (same bill paid again) · fixed by ' + by; S.save('payments', p); }
  stockForOrder(x.order, -1);   // brings the stock back to exactly what the bill used
  M.log('Fixed a money check problem', x.text.replace(/<[^>]+>/g, '') + ' · approved by ' + by);
}
acts.mc_fix = async el => {
  const x = moneyCheck(day)[Number(el.dataset.i)]; if (!x) return render();
  const ok = await approve('Fix: ' + x.text.replace(/<[^>]+>/g, '')); if (!ok) return;
  await fixOne(x, ok.by); closeModal(); toast('Fixed'); render();
};
acts.mc_fixall = async () => {
  const L = moneyCheck(day).filter(x => x.kind !== 'nobill'); if (!L.length) return;
  const ok = await approve(`Fix ${L.length} problem(s) found by the money check`); if (!ok) return;
  for (const x of L) await fixOne(x, ok.by);
  closeModal(); toast(L.length + ' fixed'); render();
};

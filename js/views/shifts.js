// Stopping money leaks at the till:
//  • Cashier shifts: each cashier starts with a counted float and ends by counting the drawer. Every cash
//    payment, change and expense in between is tied to the shift, so a shortage has a name on it.
//  • Customer accounts: trusted customers can eat now and pay later ("On account"). Charges and payments
//    are kept per customer, with a statement to send by WhatsApp at month end.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, nowIso, toast, tm, dtm, dayKey } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, approve, ask } from '../ui.js';
import { sendMenu } from '../send.js';
import * as Y from '../sync.js';
import * as K from '../pdfkit.js';
import { saveBlob } from '../print.js';

// ---------------- shifts ----------------
export const myShift = (u = A.user) => u ? S.all('shifts', s => s.staff_id === u.id && !s.closed_at)[0] || null : null;
export const shiftId = () => { const s = myShift(); return s ? s.id : null; };
export function shiftMoney(sh) {
  const pays = S.all('payments', p => p.shift_id === sh.id && !p.void && p.method === 'Cash');
  const exp = S.all('expenses', e => e.shift_id === sh.id);
  const sum = (L, c) => L.filter(x => x.currency === c).reduce((a, x) => a + Number(x.amount), 0);
  const allPays = S.all('payments', p => p.shift_id === sh.id && !p.void && M.isMoney(p));
  const other = {}; for (const p of allPays) if (p.method !== 'Cash') { other[p.method] = other[p.method] || { USD: 0, LRD: 0 }; other[p.method][p.currency] += Number(p.amount); }
  const r = { cashU: sum(pays, 'USD'), cashL: sum(pays, 'LRD'), expU: sum(exp, 'USD'), expL: sum(exp, 'LRD'), other, sales: new Set(allPays.map(p => p.order_id).filter(Boolean)).size };
  r.expU_ = (Number(sh.float_usd) || 0) + r.cashU - r.expU;
  r.expL_ = (Number(sh.float_lrd) || 0) + r.cashL - r.expL;
  return r;
}
const diffTag = (got, want, cur) => {
  if (got == null) return '';
  const d = Number(got) - want, ok = Math.abs(d) < (cur === 'LRD' ? 1 : 0.01);
  return `<span class="tag ${ok ? 'green' : d > 0 ? 'gold' : 'red'}">${ok ? 'Correct' : (d > 0 ? 'Over ' : 'Short ') + money(Math.abs(d), cur)}</span>`;
};
// Before taking money: cashiers and managers must have a shift open (the owner may skip).
let afterShift = null;
export const shiftRequired = () => M.settings().require_shift !== false;
// A shift from an earlier business day that was never ended.
export const oldShift = (u = A.user) => { const s = myShift(u); return s && dayKey(s.opened_at, M.settings().dayEnd) < M.today() ? s : null; };
export function shiftGate(next) {
  const u = A.user; if (!u || !['owner', 'manager', 'cashier'].includes(u.role)) return false;
  const old = oldShift(u);
  if (old) {   // don't let yesterday's drawer and today's money mix
    openModal(`${mhead('End yesterday\'s shift first')}<p style="margin-top:0">Your cash shift from <b>${esc(dayKey(old.opened_at, M.settings().dayEnd))}</b> (started ${dtm(old.opened_at)}) was never ended.</p>
      <p>Count the drawer and end it now, then start today's shift. This keeps yesterday's money and today's money apart.</p>
      <button class="btn pri block lg" data-act="sh_close" data-id="${old.id}">End that shift & count now</button>`);
    return true;
  }
  if (!shiftRequired() || myShift()) return false;
  afterShift = next; acts.sh_open(); return true;
}
export function shiftBanner() {
  const u = A.user; if (!u || !['owner', 'manager', 'cashier'].includes(u.role)) return '';
  const s = myShift();
  if (s && oldShift(u)) return `<div class="warnbox" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><span>⚠️ <b>${esc(u.name)}</b>, your shift from ${esc(dayKey(s.opened_at, M.settings().dayEnd))} is still open. End it and count the drawer before taking today's money.</span><button class="btn sm pri" data-act="sh_close" data-id="${s.id}">End old shift</button></div>`;
  return s ? '' : `<div class="info" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><span>💵 <b>${esc(u.name)}</b>, start your cash shift: count the float in the drawer so your cash is checked at the end.</span><button class="btn sm go" data-act="sh_open">Start my shift</button></div>`;
}

export function vShifts() {
  const mgr = M.isMgr(A.user), mine = myShift();
  const list = S.all('shifts', s => mgr || s.staff_id === A.user.id).sort((a, b) => b.opened_at.localeCompare(a.opened_at)).slice(0, 60);
  const month = new Date().toISOString().slice(0, 7);
  const short = {}; for (const s of S.all('shifts', s => s.closed_at && M.shiftCounts(s) && s.opened_at.slice(0, 7) === month)) {
    const d = (Number(s.counted_usd) - Number(s.expected_usd)) + (Number(s.counted_lrd) - Number(s.expected_lrd)) / M.rate();
    short[s.staff_name] = (short[s.staff_name] || 0) + d;
  }
  return `${shiftBanner()}
    ${mine ? (() => { const m = shiftMoney(mine); return `<div class="card" style="margin-bottom:14px;border-color:#bfe5d3"><div class="page-h" style="margin:0 0 8px"><div><h2>Your shift</h2><span class="mut small">Started ${dtm(mine.opened_at)} · ${m.sales} sale(s)</span></div><button class="btn pri" data-act="sh_close" data-id="${mine.id}">End shift & count</button></div>
      <table><tbody><tr><td>Float at start</td><td class="n">${usd(mine.float_usd || 0)}</td><td class="n">${lrd(mine.float_lrd || 0)}</td></tr>
      <tr><td>+ Cash taken (after change)</td><td class="n">${usd(m.cashU)}</td><td class="n">${lrd(m.cashL)}</td></tr>
      <tr><td>− Expenses you paid out</td><td class="n">${usd(m.expU)}</td><td class="n">${lrd(m.expL)}</td></tr>
      <tr><td><b>Should be in your drawer</b></td><td class="n"><b>${usd(m.expU_)}</b></td><td class="n"><b>${lrd(m.expL_)}</b></td></tr></tbody></table>
      ${Object.keys(m.other).length ? `<p class="mut small" style="margin:8px 0 0">Also taken (not in the drawer): ${Object.entries(m.other).map(([k, v]) => esc(k) + ' ' + [v.USD ? usd(v.USD) : '', v.LRD ? lrd(v.LRD) : ''].filter(Boolean).join(' + ')).join(' · ')}</p>` : ''}</div>`; })() : ''}
    ${mgr && Object.keys(short).length ? `<div class="card" style="margin-bottom:14px"><h2>This month: over / short by cashier</h2><table><tbody>${Object.entries(short).sort((a, b) => a[1] - b[1]).map(([n, d]) => `<tr><td>${esc(n)}</td><td class="n"><span class="tag ${Math.abs(d) < 0.01 ? 'green' : d > 0 ? 'gold' : 'red'}">${Math.abs(d) < 0.01 ? 'Correct' : (d > 0 ? 'Over ' : 'Short ') + usd(Math.abs(d))}</span></td></tr>`).join('')}</tbody></table></div>` : ''}
    ${(S.meta.account || {}).role === 'owner' ? `<label class="tgl card" style="padding:12px 14px;margin-bottom:14px"><input type="checkbox" data-in="sh_req" ${shiftRequired() ? 'checked' : ''}><span><b>Cashiers and managers must start a shift before taking payments</b><br><span class="mut small">Recommended. Every cash payment is then counted under someone's name.</span></span></label>` : ''}
    <div class="card"><h2>Shifts</h2><div class="list">${list.map(s => `<div class="li" style="flex-wrap:wrap"><div class="grow"><b>${esc(s.staff_name)}</b> ${s.closed_at ? '' : '<span class="tag green">open now</span>'}<br>
      <span class="mut small">${dtm(s.opened_at)}${s.closed_at ? ' → ' + tm(s.closed_at) : ''} · float ${usd(s.float_usd || 0)} + ${lrd(s.float_lrd || 0)}${s.handed_to ? ' · handed to ' + esc(s.handed_to) : ''}${s.note ? ' · ' + esc(s.note) : ''}</span></div>
      ${s.closed_at ? `<div style="text-align:right;flex:none"><span class="num small">${usd(s.counted_usd)} / ${lrd(s.counted_lrd)}</span><br>${M.shiftCounts(s) ? diffTag(s.counted_usd, Number(s.expected_usd), 'USD') + ' ' + diffTag(s.counted_lrd, Number(s.expected_lrd), 'LRD') + (M.ownerOK(A.user) || (mgr && s.staff_id !== A.user.id) ? `<br><button class="btn sm ghost" style="margin-top:4px" data-act="sh_nocount" data-id="${s.id}">Don't count this result</button>` : '') : '<span class="tag">Not counted</span>'}</div>` : mgr && s.staff_id !== A.user.id ? `<button class="btn sm" data-act="sh_close" data-id="${s.id}">Close it</button>` : ''}</div>`).join('') || '<p class="mut small">No shifts yet.</p>'}</div></div>`;
}
acts.sh_open = el => {
  if (el) afterShift = null;
  if (myShift()) return toast('Your shift is already open');
  const gate = !!afterShift, owner = A.user.role === 'owner';
  const last = S.all('shifts', s => s.closed_at).sort((a, b) => b.closed_at.localeCompare(a.closed_at))[0];
  openModal(`${mhead('Start my shift')}${gate ? '<div class="warnbox">Start your cash shift before taking payments, so the money you take is counted under your name.</div>' : ''}<p class="mut" style="margin-top:0">Count the money in the drawer before you start. ${last ? `The last shift (${esc(last.staff_name)}) left ${usd(last.counted_usd)} + ${lrd(last.counted_lrd)}.` : ''}</p>
    <div class="grid2"><label class="f">Float US$<input id="sh-fu" type="number" inputmode="decimal" value="${last && last.handed_to ? last.counted_usd : ''}" autofocus></label><label class="f">Float L$<input id="sh-fl" type="number" inputmode="decimal" value="${last && last.handed_to ? last.counted_lrd : ''}"></label></div>
    <button class="btn go block lg" data-act="sh_opengo">Start shift</button>${gate && owner ? '<button class="btn ghost block" style="margin-top:8px" data-act="sh_skip">Skip for now (owner)</button>' : ''}`, { onClose: () => { afterShift = null; } });
};
acts.sh_skip = () => { const f = afterShift; afterShift = null; closeModal(); if (f) f(true); };
inputs.sh_req = async el => {
  try { await Y.saveBusinessSettings({ ...M.settings(), require_shift: el.checked }); M.log('Changed the shift rule', el.checked ? 'shift required' : 'shift optional'); toast('Saved'); }
  catch (e) { el.checked = !el.checked; toast(navigator.onLine ? e.message : 'Connect to the internet to save'); }
};
acts.sh_opengo = () => {
  const fu = $('#sh-fu').value, fl = $('#sh-fl').value;
  if (fu === '' || fl === '') return toast('Count the float (enter 0 if none)');
  const u = A.user;
  S.save('shifts', { staff_id: u.id, staff_name: u.name, opened_at: nowIso(), float_usd: Number(fu), float_lrd: Number(fl) });
  M.log('Started a cash shift', `float ${usd(fu)} + ${lrd(fl)}`);
  const f = afterShift; afterShift = null; closeModal(); toast('Shift started'); render(); if (f) f();
};
acts.sh_close = el => {
  const s = S.get('shifts', el.dataset.id); if (!s) return;
  const m = shiftMoney(s), staff = M.activeStaff().filter(x => ['owner', 'manager', 'cashier'].includes(x.role) && x.id !== s.staff_id);
  openModal(`${mhead('End shift · ' + esc(s.staff_name))}
    <p class="mut" style="margin-top:0">Count the drawer <b>without looking</b> at the expected amount, then save.</p>
    <div class="grid2"><label class="f">Counted US$<input id="sc-u" type="number" inputmode="decimal" autofocus></label><label class="f">Counted L$<input id="sc-l" type="number" inputmode="decimal"></label></div>
    <label class="f">Handing the drawer to (optional)<select id="sc-to"><option value="">— nobody, closing</option>${staff.map(x => `<option>${esc(x.name)}</option>`).join('')}</select></label>
    <label class="f">Note (optional)<input id="sc-note"></label>
    <button class="btn pri block lg" data-act="sh_closego" data-id="${s.id}">Save the count</button>`);
};
acts.sh_closego = el => {
  const s = S.get('shifts', el.dataset.id), u = $('#sc-u').value, l = $('#sc-l').value;
  if (u === '' || l === '') return toast('Enter both counts (0 if none)');
  const m = shiftMoney(s);
  Object.assign(s, { counted_usd: Number(u), counted_lrd: Number(l), expected_usd: Math.round(m.expU_ * 100) / 100, expected_lrd: Math.round(m.expL_), closed_at: nowIso(), handed_to: $('#sc-to').value || null, note: $('#sc-note').value.trim() || null });
  S.save('shifts', s);
  const dU = s.counted_usd - s.expected_usd, dL = s.counted_lrd - s.expected_lrd, ok = Math.abs(dU) < 0.01 && Math.abs(dL) < 1;
  M.log('Ended a cash shift', `${s.staff_name} · counted ${usd(s.counted_usd)} + ${lrd(s.counted_lrd)} · ${ok ? 'correct' : 'difference ' + usd(dU) + ' / ' + lrd(dL)}`);
  openModal(`${mhead('Shift closed')}<table><tbody><tr><th></th><th class="n">US$</th><th class="n">L$</th></tr>
    <tr><td>Should be</td><td class="n">${usd(s.expected_usd)}</td><td class="n">${lrd(s.expected_lrd)}</td></tr>
    <tr><td>Counted</td><td class="n">${usd(s.counted_usd)}</td><td class="n">${lrd(s.counted_lrd)}</td></tr>
    <tr><td><b>Result</b></td><td class="n">${diffTag(s.counted_usd, s.expected_usd, 'USD')}</td><td class="n">${diffTag(s.counted_lrd, s.expected_lrd, 'LRD')}</td></tr></tbody></table>
    ${ok ? '<div class="info" style="margin-top:12px">✓ The drawer is correct. Well done!</div>' : '<div class="warnbox" style="margin-top:12px">The difference is recorded under ' + esc(s.staff_name) + '\'s name and shows on the owner\'s dashboard.</div>'}
    <button class="btn pri block" data-act="mclose">Done</button>`);
  render();
};

// ---------------- customer accounts (pay later) ----------------
export function accountOf(c) {
  const all = S.all('payments', p => !p.void && (p.method === 'Account' ? (p.customer_id ? p.customer_id === c.id : p.order_id && orderCust(p.order_id) === c.id) : p.customer_id === c.id && !p.order_id));
  let bal = 0; const rows = [];
  for (const p of all.sort((a, b) => a.received_at.localeCompare(b.received_at))) {
    const u = M.payUsd(p), charge = p.method === 'Account';
    bal += charge ? u : -u;
    rows.push({ at: p.received_at, ref: charge ? 'Bill ' + (p.receipt_no || '') : 'Payment · ' + p.method + (p.ref && p.ref !== 'Account payment' ? ' ' + p.ref : ''), charge: charge ? u : 0, paid: charge ? 0 : u, bal, cur: p.currency, amt: p.amount });
  }
  return { bal: Math.round(bal * 100) / 100, rows };
}
const orderCust = id => (S.get('orders', id) || S.raw('orders', id) || {}).customer_id;
export function canCharge(c, amountUsd) {
  const lim = Number(c.credit_limit) || 0, b = accountOf(c).bal;
  return { lim, bal: b, ok: lim > 0 && b + amountUsd <= lim + 0.005 };
}

export function vAccounts() {
  const cs = S.all('customers').map(c => [c, accountOf(c)]).filter(([c, a]) => Math.abs(a.bal) > 0.004 || Number(c.credit_limit) > 0).sort((a, b) => b[1].bal - a[1].bal);
  const total = cs.reduce((a, [, x]) => a + Math.max(0, x.bal), 0);
  return `<div class="cards3" style="margin-bottom:14px"><div class="card"><small class="mut">Customers owe (on account)</small><div class="big num">${usd(total)}</div><span class="mut small">${cs.filter(x => x[1].bal > 0.004).length} customer(s)</span></div></div>
    <div class="info">To let a customer eat now and pay later: Customers → the customer → set a <b>credit limit</b>. Then at payment, link the customer and choose <b>On account</b>.</div>
    <div class="list">${cs.map(([c, a]) => `<div class="li" style="flex-wrap:wrap"><div class="grow"><b>${esc(c.name)}</b>${c.org ? ' <span class="mut small">' + esc(c.org) + '</span>' : ''}<br><span class="mut small">${esc(c.phone || 'no phone')} · limit ${Number(c.credit_limit) ? usd(c.credit_limit) : 'none'}${a.rows.length ? ' · last ' + dtm(a.rows[a.rows.length - 1].at) : ''}</span></div>
      <b class="num" style="font-size:18px;${a.bal > 0.004 ? 'color:var(--flame-d)' : ''}">${usd(a.bal)}</b>
      <div class="row" style="flex:none;gap:6px"><button class="btn sm go" data-act="ac_pay" data-id="${c.id}">Record payment</button><button class="btn sm" data-act="ac_stmt" data-id="${c.id}">Statement</button></div></div>`).join('') || '<p class="empty">No customer accounts yet.</p>'}</div>`;
}
acts.ac_pay = el => {
  if (!el._skip && shiftGate(skip => { el._skip = skip; acts.ac_pay(el); })) return;
  el._skip = false;
  const c = S.get('customers', el.dataset.id), a = accountOf(c);
  openModal(`${mhead('Payment from ' + esc(c.name))}<div class="due"><div><small>Owes</small><strong class="num">${usd(a.bal)}</strong></div><div style="text-align:right"><small>In L$</small><b class="num">${lrd(a.bal * M.rate())}</b></div></div>
    <div class="grid2"><label class="f">Paid by<select id="ap-m">${['Cash', 'Orange Money', 'MTN MoMo', 'Bank transfer', 'Card'].map(m => `<option>${m}</option>`).join('')}</select></label>
    <label class="f">Currency<select id="ap-c"><option value="USD">US$</option><option value="LRD">L$</option></select></label>
    <label class="f">Amount<input id="ap-a" type="number" inputmode="decimal" value="${a.bal > 0 ? a.bal : ''}" autofocus></label><label class="f">Transaction ID / note<input id="ap-r"></label></div>
    <button class="btn go block lg" data-act="ac_paygo" data-id="${c.id}">Save payment</button>`);
};
acts.ac_paygo = el => {
  const c = S.get('customers', el.dataset.id), a = parseFloat($('#ap-a').value), m = $('#ap-m').value, cur = $('#ap-c').value, ref = $('#ap-r').value.trim();
  if (!(a > 0)) return toast('Enter the amount');
  if (m !== 'Cash' && m !== 'Card' && ref.length < 3) return toast('Enter the transaction ID');
  const p = S.save('payments', { order_id: null, customer_id: c.id, method: m, currency: cur, amount: a, ref: ref || 'Account payment', rate: M.rate(), received_by: A.user.name, received_at: nowIso(), receipt_no: M.nextNumber('AC'), shift_id: shiftId() });
  M.log('Customer paid their account', `${c.name} · ${m} ${money(a, cur)}`);
  closeModal(); toast('Payment saved. New balance ' + usd(accountOf(c).bal)); render();
};
acts.ac_stmt = el => {
  const c = S.get('customers', el.dataset.id), a = accountOf(c), name = M.bizName(), st = M.settings();
  const msg = `Hello ${c.name}, this is your account statement from *${name}*.\n\n` + a.rows.slice(-12).map(r => `${new Date(r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · ${r.ref} · ${r.charge ? '+' + usd(r.charge) : '−' + usd(r.paid)}`).join('\n') +
    `\n\n*Balance due: ${usd(a.bal)}* (${lrd(a.bal * M.rate())})\n\nPay by Orange Money ${st.om} or MTN MoMo ${st.momo}. Thank you for your business! 🙏`;
  sendMenu({ title: 'Statement · ' + c.name, phone: c.phone, message: msg, makePdf: () => statementPdf(c) });
};
export async function statementPdf(c) {
  const a = accountOf(c), today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const P = await K.newDoc('cg', 'Statement of account', [['Customer', c.name], ['Date', today], ['Balance due', usd(a.bal)]], { subtitle: [c.org, c.phone, c.address].filter(Boolean).join(' · ') });
  K.table(P, [{ h: 'Date', w: 26 }, { h: 'Details', w: 70 }, { h: 'Charges', w: 28, a: 'right' }, { h: 'Payments', w: 28, a: 'right' }, { h: 'Balance', w: 28, a: 'right' }],
    a.rows.map(r => [new Date(r.at).toLocaleDateString('en-GB'), r.ref + (r.cur === 'LRD' ? ' (' + lrd(r.amt) + ')' : ''), r.charge ? usd(r.charge) : '', r.paid ? usd(r.paid) : '', usd(r.bal)]),
    { total: ['', 'Balance due', '', '', usd(a.bal)] });
  K.muted(P, 'Amounts in US$. L$ payments are converted at the rate on the day they were paid.');
  K.finish(P);
  await saveBlob(P.output('blob'), 'Statement ' + c.name + '.pdf', 'application/pdf');
}

// A shift left open for days mixes many days of money, so its over/short is meaningless.
// A manager can mark it "not counted": it then stays in the list but is left out of over/short totals and pay.
acts.sh_nocount = async el => {
  const s = S.get('shifts', el.dataset.id); if (!s) return;
  const ok = await approve(`Don't count the over/short of ${s.staff_name}'s shift from ${dtm(s.opened_at)}`, true); if (!ok) return;
  s.note = `[Not counted: ${ok.reason} · ${ok.by}]` + (s.note ? ' ' + s.note : ''); S.save('shifts', s);
  M.log('Shift result not counted', `${s.staff_name} · ${dtm(s.opened_at)} → ${dtm(s.closed_at)} · ${ok.reason} · approved by ${ok.by}`);
  closeModal(); toast('That shift result is no longer counted'); render();
};

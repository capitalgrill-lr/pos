// Taking payment: cash in US$ or L$, Orange Money, MTN MoMo, card, bank — or several together.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, nowIso, toast } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, approve } from '../ui.js';
import { printText, receiptPdf } from '../print.js';
import { sendMenu } from '../send.js';
import { receiptA4 } from '../pdfkit.js';
import { redeem, unredeem } from './club.js';
import { stockForOrder } from './stock.js';
import { openDeposits, depParts } from './deposits.js';
import { addPoints, custDatalist, fromLabel } from './customers.js';
import { shiftId, canCharge, shiftGate } from './shifts.js';

const METHODS = [
  { k: 'cash_usd', label: 'Cash US$', method: 'Cash', cur: 'USD' },
  { k: 'cash_lrd', label: 'Cash L$', method: 'Cash', cur: 'LRD' },
  { k: 'om', label: 'Orange Money', method: 'Orange Money' },
  { k: 'momo', label: 'MTN MoMo', method: 'MTN MoMo' },
  { k: 'card', label: 'Card', method: 'Card' },
  { k: 'bank', label: 'Bank', method: 'Bank transfer' },
  { k: 'account', label: 'On account', method: 'Account', cur: 'USD' },
];
let P = null;   // { orderId, m, cur, list: [...] }

function state() {
  const o = S.get('orders', P.orderId), lines = M.orderLines(o.id), t = M.totals(o, lines);
  const paid = P.list.reduce((a, p) => a + (p.currency === 'LRD' ? p.amount / t.rate : p.amount), 0);
  const rem = t.exact - paid;
  const done = rem < 0.005 || rem * t.rate < 0.5;
  return { o, lines, t, rem: Math.max(0, rem), done };
}
const method = () => METHODS.find(x => x.k === P.m);
const curOf = () => method().cur || P.cur;
const dueIn = (s, cur) => cur === 'LRD' ? Math.round(s.rem * s.t.rate) : Math.round(s.rem * 100) / 100;

export function openPay(orderId, skipGate) {
  if (!skipGate && shiftGate(skip => openPay(orderId, skip))) return;
  const o = S.get('orders', orderId); if (!o) return toast('Bill not found');
  if (o.status !== 'open') { toast(o.status === 'paid' ? 'This bill is already paid' : 'This bill is closed'); return o.status === 'paid' ? showReceipt(o.id) : null; }
  if (paidBefore(o.id)) { toast('Money was already taken for this bill (maybe on another till). Check Bills before taking more.'); return showReceipt(o.id); }
  const t = M.totals(o, M.orderLines(o.id));
  P = { orderId, m: t.onlyLrd ? 'cash_lrd' : 'cash_usd', cur: t.onlyLrd ? 'LRD' : 'USD', list: [] };
  draw();
}
function draw() {
  const s = state(), m = method(), cur = curOf(), due = dueIn(s, cur), st = M.settings();
  const cash = m.method === 'Cash', needRef = ['Orange Money', 'MTN MoMo', 'Bank transfer'].includes(m.method);
  const quick = cash ? [due, ...(cur === 'LRD' ? [500, 1000, 2000, 5000, 10000] : [5, 10, 20, 50, 100])].filter((v, i, a) => i === 0 || (v > due && a.indexOf(v) === i)).slice(0, 5) : [due];
  openModal(`${mhead('Payment · ' + esc(s.o.table_label || s.o.number))}
    <div class="due"><div><small>${s.done ? 'Fully paid' : P.list.length ? 'Still to pay' : 'Amount due'}</small><strong class="num">${cur === 'LRD' ? lrd(s.rem * s.t.rate) : usd(s.rem)}</strong>${P.list.length && !s.done ? `<small style="display:block;opacity:.8">= ${cur === 'LRD' ? usd(s.rem) : lrd(s.rem * s.t.rate)}</small>` : ''}</div>
      <div style="text-align:right"><small>Bill total</small><b class="num">${usd(s.t.usd)}</b><br><span class="num small" style="opacity:.8">${lrd(s.t.lrd)} · L$${s.t.rate}/$1</span></div></div>
    ${P.chg ? "" : custBox(s)}
    ${!P.chg && !s.done && openDeposits().filter(d => !P.list.some(x => x.depId === d.id)).length ? `<button class="btn block" style="margin-bottom:10px" data-act="py_dep">🧾 Customer paid a deposit? Use it (${openDeposits().filter(d => !P.list.some(x => x.depId === d.id)).length} waiting)</button>` : ''}
    ${P.chg || s.done ? '' : `<div class="row" style="margin-bottom:10px"><input id="py-code" placeholder="🎁 Reward code (e.g. 9CCMV6)" style="text-transform:uppercase" data-enter="py_code"><button class="btn sm" style="flex:none" data-act="py_code">Use code</button></div>`}
    ${P.list.length ? `<table style="margin-bottom:12px"><tbody>${P.list.map((p, i) => `<tr><td>${p.amount < 0 ? (p.ref === 'Sent back' ? 'Sent back by ' + esc(p.method) : 'Change given') : esc(p.method) + (p.method === 'Cash' ? ' ' + (p.currency === 'LRD' ? 'L$' : 'US$') : '') + (p.ref ? ' · ' + esc(p.ref) : '')}</td><td class="n">${p.amount < 0 ? '−' + money(-p.amount, p.currency) : money(p.amount, p.currency)}</td><td class="n"><button class="btn sm ghost" data-act="py_rm" data-i="${i}">Remove</button></td></tr>`).join('')}</tbody></table>` : ''}
    ${P.chg ? changeBox(s) : s.done ? `<button class="btn go block lg" data-act="py_finish">Complete sale</button>` : `
    ${P.list.length ? '<div class="info" style="font-weight:700">✓ Part paid. Now tap how they pay the rest:</div>' : ''}
    <div class="methods">${METHODS.map(x => `<button class="${P.m === x.k ? 'on' : ''}" data-act="py_m" data-v="${x.k}">${x.label}</button>`).join('')}</div>
    ${m.cur ? '' : `<div class="chips" style="margin-bottom:10px"><button class="chip${cur === 'LRD' ? ' on' : ''}" data-act="py_cur" data-v="LRD">Paid in L$</button><button class="chip${cur === 'USD' ? ' on' : ''}" data-act="py_cur" data-v="USD">Paid in US$</button></div>`}
    ${m.method === 'Orange Money' ? `<div class="info">Merchant code <b>${esc(st.om)}</b> · guest dials <b>*144*253#</b> (L$) or <b>*144*164#</b> (US$), or scans the QR.</div>` : ''}
    ${m.method === 'Account' ? `<div class="info">The customer pays later. It is added to their account (Money → Customer accounts).</div>` : ''}
    ${m.method === 'MTN MoMo' ? `<div class="info">Merchant number <b>${esc(st.momo)}</b> · guest dials <b>*156*3#</b> or scans the MoMoPay QR.</div>` : ''}
    <label class="f">${cash ? 'Cash received' : 'Amount received'} (${cur === 'LRD' ? 'L$' : 'US$'})<input id="py-amt" type="number" inputmode="decimal" min="0" step="${cur === 'LRD' ? 1 : 0.01}" autofocus data-enter="py_add"></label>
    <div class="chips" style="margin:-4px 0 8px">${quick.map((v, i) => `<button class="chip" data-act="py_q" data-v="${v}">${i === 0 ? (P.list.length ? 'All the rest ' : 'Exact ') : ''}${money(v, cur)}</button>`).join('')}</div>
    ${P.list.length ? '' : `<button class="btn block halfb" data-act="py_q" data-v="${cur === 'LRD' ? Math.ceil(due / 2) : Math.ceil(due * 50) / 100}">½ Pay half now (${money(cur === 'LRD' ? Math.ceil(due / 2) : Math.ceil(due * 50) / 100, cur)}) · the rest another way</button>`}
    ${needRef ? '<label class="f">Transaction ID (from the payment SMS)<input id="py-ref" autocomplete="off" data-enter="py_add"></label>' : m.method === 'Card' ? '<label class="f">Card slip number (optional)<input id="py-ref" autocomplete="off"></label>' : ''}
    <p id="py-msg" style="color:var(--warn);font-weight:700;min-height:20px;margin:0 0 6px"></p>
    <button class="btn go block lg" data-act="py_add">Take ${m.label}</button>`}`, { wide: false });
}
acts.py_m = el => { P.m = el.dataset.v; draw(); };
acts.py_cur = el => { P.cur = el.dataset.v; draw(); };
acts.py_q = el => { $('#py-amt').value = el.dataset.v; acts.py_add(); };
acts.py_part = el => { const s = state(), cur = curOf(), due = dueIn(s, cur), n = Number(el.dataset.v); $('#py-amt').value = cur === 'LRD' ? Math.ceil(due / n) : Math.ceil(due / n * 100) / 100; $('#py-amt').focus(); };
acts.py_rm = el => {
  const i = Number(el.dataset.i), p = P.list[i];
  if (p.tendered != null || p.amount < 0) P.list = P.list.filter(x => x.tendered == null && !(x.amount < 0));   // the cash and its change go together
  else P.list.splice(i, 1);
  draw();
};
acts.py_add = () => {
  const s = state(), m = method(), cur = curOf(), due = dueIn(s, cur);
  const a = parseFloat($('#py-amt').value), ref = ($('#py-ref') || {}).value?.trim() || '';
  const msg = t => { $('#py-msg').textContent = t; };
  if (isNaN(a) || a <= 0) return msg('Enter the amount received');
  if (['Orange Money', 'MTN MoMo', 'Bank transfer'].includes(m.method) && ref.length < 3) return msg('Enter the transaction ID');
  if (m.method === 'Account') {
    const c = s.o.customer_id && S.get('customers', s.o.customer_id);
    if (!c) return msg('Link the customer first (box above)');
    const k = canCharge(c, a);
    if (!k.lim) return msg(c.name + ' has no credit limit. Set one in Customers first.');
    if (!k.ok) return msg(`Over the limit: owes ${usd(k.bal)} of ${usd(k.lim)}.`);
    if (a > due + 1e-9) return msg('That is more than the bill.');
  }
  if (a > due + 1e-9) {
    // Paid more than the bill (cash, or a mobile money / card / bank payment): ask how the extra is handled.
    const chgUsd = (cur === 'LRD' ? a / s.t.rate : a) - s.rem;
    P.chg = { cur, a, chgUsd, method: m.method, label: m.label, ref, mode: cur === 'LRD' ? 'LRD' : 'USD', usdPart: Math.floor(chgUsd) };
    return draw();
  }
  P.list.push({ method: m.method, currency: cur, amount: a, ref });
  if (state().done) finish(); else draw();
};
// ---------- change: in US$, in L$, or some of each ----------
const r2 = v => Math.round(v * 100) / 100;
function changeParts() {
  const c = P.chg, r = state().t.rate;
  if (c.mode === 'USD') return { u: r2(c.chgUsd), l: 0 };
  if (c.mode === 'LRD') return { u: 0, l: Math.round(c.chgUsd * r) };
  const u = Math.min(Math.max(0, r2(Number(c.usdPart) || 0)), r2(c.chgUsd));
  return { u, l: Math.round((c.chgUsd - u) * r) };
}
function changeBox(s) {
  const c = P.chg, p = changeParts(), r = s.t.rate, cash = c.method === 'Cash';
  const modes = [['USD', 'Cash US$'], ['LRD', 'Cash L$'], ['BOTH', 'Cash, some of each'], ...(cash ? [] : [['SAME', 'Send back by ' + c.label]]), ['TIP', 'Keep as tip']];
  const give = c.mode === 'TIP' ? 'Nothing · ' + usd(c.chgUsd) + ' tip' : c.mode === 'SAME' ? money(c.cur === 'LRD' ? Math.round(c.chgUsd * r) : r2(c.chgUsd), c.cur) + ' by ' + c.label : [p.u ? usd(p.u) : '', p.l ? lrd(p.l) : ''].filter(Boolean).join(' + ') || '—';
  return `<div class="info" style="font-size:15px">Customer paid <b>${money(c.a, c.cur)}</b>${cash ? '' : ' by <b>' + esc(c.label) + '</b>'} · still to pay ${c.cur === 'LRD' ? lrd(s.rem * r) : usd(s.rem)}<br>Extra: <b>${usd(c.chgUsd)}</b> = <b>${lrd(c.chgUsd * r)}</b></div>
    <p style="font-weight:800;margin:12px 0 8px">How is the extra given back?</p>
    <div class="methods">${modes.map(([k, l]) => `<button class="${c.mode === k ? 'on' : ''}" data-act="py_chm" data-v="${k}">${l}</button>`).join('')}</div>
    ${c.mode === 'BOTH' ? `<label class="f">US$ part of the change<input id="py-cu" type="number" inputmode="decimal" min="0" step="1" value="${c.usdPart}" data-in="py_cu"></label>` : ''}
    ${c.mode === 'SAME' ? `<div class="info">Send ${money(c.cur === 'LRD' ? Math.round(c.chgUsd * r) : r2(c.chgUsd), c.cur)} back to the customer's ${esc(c.label)} from the business line, then tap the button.</div>` : ''}
    <div class="due" style="background:var(--pay)"><div><small>${c.mode === 'TIP' ? 'Tip' : 'Give the customer'}</small><strong class="num" id="py-give">${give}</strong></div></div>
    <div class="row"><button class="btn" data-act="py_chback">Back</button><button class="btn go lg" data-act="py_chok">${c.mode === 'TIP' ? 'Keep as tip ✓' : c.mode === 'SAME' ? 'Sent back ✓' : 'Change given ✓'}</button></div>`;
}
acts.py_chm = el => { P.chg.mode = el.dataset.v; draw(); };
inputs.py_cu = el => { P.chg.usdPart = Number(el.value) || 0; const p = changeParts(), g = $('#py-give'); if (g) g.textContent = [p.u ? usd(p.u) : '', p.l ? lrd(p.l) : ''].filter(Boolean).join(' + ') || '—'; };
acts.py_chback = () => { P.chg = null; draw(); };
acts.py_chok = () => {
  const c = P.chg, p = changeParts(), r = state().t.rate;
  if (c.mode === 'TIP') {
    P.list.push({ method: c.method, currency: c.cur, amount: c.a, tendered: c.a, ref: [c.ref, 'includes tip ' + usd(c.chgUsd)].filter(Boolean).join(' · ') });
  } else if (c.mode === 'SAME') {
    const back = c.cur === 'LRD' ? Math.round(c.chgUsd * r) : r2(c.chgUsd);
    P.list.push({ method: c.method, currency: c.cur, amount: c.a, tendered: c.a, ref: c.ref });
    P.list.push({ method: c.method, currency: c.cur, amount: -back, ref: 'Sent back', change: back });
  } else {
    P.list.push({ method: c.method, currency: c.cur, amount: c.a, tendered: c.a, ref: c.ref || '' });
    if (p.u) P.list.push({ method: 'Cash', currency: 'USD', amount: -p.u, ref: 'Change given', change: p.u });
    if (p.l) P.list.push({ method: 'Cash', currency: 'LRD', amount: -p.l, ref: 'Change given', change: p.l });
  }
  P.chg = null;
  if (state().done) finish(); else draw();
};
acts.py_finish = () => finish();

// The customer's phone, if we know it (linked customer or room guest).
export function phoneFor(o) {
  const c = o.customer_id && S.get('customers', o.customer_id); if (c && c.phone) return c.phone;
  const st = S.all('stays', x => x.order_id === o.id && x.phone)[0]; return st ? st.phone : '';
}
// ---------- Rewards Club codes ----------
acts.py_code = () => {
  const code = ($('#py-code') || {}).value || ''; if (!code.trim()) return toast('Type the reward code');
  const o = S.get('orders', P.orderId), err = redeem(code, o);
  if (err) return toast(err);
  toast('🎁 Reward applied'); draw();
};
// ---------- loyalty points ----------
function custBox(s) {
  const val = Number(M.settings().pts) || 0, c = s.o.customer_id && S.get('customers', s.o.customer_id);
  if (!val) return '';
  if (!c) return s.done ? '' : `<div class="row" style="margin-bottom:10px"><input id="py-cust" list="py-custs" placeholder="Customer name or phone (earns points)">${custDatalist('py-custs')}<button class="btn sm" style="flex:none" data-act="py_link">Link</button></div>`;
  const used = P.list.some(p => p.method === 'Loyalty points'), pts = Number(c.points) || 0;
  return `<div class="info" style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span>⭐ <b>${esc(c.name)}</b> has <b>${pts}</b> points${pts >= 100 ? ` (worth ${usd(Math.floor(pts / 100) * val)})` : ''}</span>
    ${!used && !s.done && pts >= 100 ? '<button class="btn sm go" data-act="py_pts">Use points</button>' : ''}</div>`;
}
acts.py_link = () => {
  const c = fromLabel(($('#py-cust') || {}).value); if (!c) return toast('Type the customer name or phone');
  const o = S.get('orders', P.orderId); o.customer_id = c.id; S.save('orders', o); draw();
};
acts.py_pts = () => {
  const s = state(), c = S.get('customers', s.o.customer_id), val = Number(M.settings().pts) || 0;
  const blocks = Math.min(Math.floor((Number(c.points) || 0) / 100), Math.ceil(s.rem / val - 1e-9));
  if (blocks < 1) return;
  const amount = Math.round(Math.min(blocks * val, s.rem) * 100) / 100;
  P.list.push({ method: 'Loyalty points', currency: 'USD', amount, ref: blocks * 100 + ' points' }); draw();
};

// Money already recorded for this bill (e.g. paid on another till, or a double tap).
const paidBefore = id => S.all('payments', p => p.order_id === id && !p.void && Number(p.amount) > 0).length > 0;
function finish() {
  if (!P || P.finishing) return;
  const s = state(), o = s.o, now = nowIso();
  if (!s.done) return;
  const fresh = S.get('orders', o.id);
  if (!fresh || fresh.status !== 'open' || paidBefore(o.id)) { P = null; closeModal(); toast('This bill was already paid. It was NOT charged again.'); render(); return; }
  P.finishing = true;
  for (const p of P.list) S.save('payments', { order_id: o.id, method: p.method, currency: p.currency, amount: p.amount, tendered: p.tendered, change: p.change, ref: p.ref || null, rate: s.t.rate, received_by: A.user.name, received_at: now, receipt_no: o.number, shift_id: shiftId(), customer_id: p.method === 'Account' ? o.customer_id : null });
  for (const x of P.list) if (x.depId) { const d = S.get('payments', x.depId); if (d) { d.ref = (d.ref || '') + ' · used on ' + o.number; S.save('payments', d); } }
  o.status = 'paid'; o.closed_at = now; o.rate = s.t.rate; o.total_usd = s.t.usd; o.total_lrd = s.t.lrd;
  S.save('orders', o);
  stockForOrder(o, -1); addPoints(o, 1);
  M.log('Took payment', `${o.number} · ${o.table_label || ''} · ${P.list.map(p => (p.amount < 0 ? 'change ' + money(-p.amount, p.currency) : p.method + ' ' + money(p.amount, p.currency))).join(' + ')}`);
  P = null; A.view = 'tables'; A.orderId = null; render();
  showReceipt(o.id, true);
}

// Receipt for a paid bill (also used to reprint later).
export function showReceipt(orderId, fresh = false) {
  const o = S.get('orders', orderId) || S.raw('orders', orderId); if (!o) return;
  const pays = S.all('payments', p => p.order_id === o.id);
  const txt = M.receiptText(o, M.orderLines(o.id), pays.filter(p => !p.void), { cashier: (pays[0] || {}).received_by });
  const change = pays.filter(p => !p.void && (p.amount < 0 || (p.change && p.amount > 0)));
  openModal(`${mhead(fresh ? 'Paid ✓' : 'Receipt ' + esc(o.number))}
    ${change.length ? `<div class="due" style="background:var(--pay)"><div><small>Give change</small><strong class="num">${change.map(p => money(p.amount < 0 ? -p.amount : p.change, p.currency)).join(' + ')}</strong></div></div>` : ''}
    <pre class="rcpt">${esc(txt)}</pre>
    <div class="row" style="margin-top:12px;flex-wrap:wrap"><button class="btn" data-act="rc_print">🖨 Print</button><button class="btn go" data-act="rc_send">💬 WhatsApp / PDF</button></div>
    ${!fresh && o.status === 'paid' && ['owner', 'manager', 'cashier'].includes(A.user.role) ? '<button class="btn danger block" style="margin-top:10px" data-act="rc_void">Void this sale</button>' : ''}
    <button class="btn pri block" style="margin-top:10px" data-act="mclose">Done</button>`);
  acts.rc_print = () => printText(txt);
  acts.rc_send = () => sendMenu({ title: 'Receipt ' + o.number, phone: phoneFor(o), print: () => printText(txt),
    message: `*${M.bizName()}* — receipt ${o.number}\n\`\`\`\n${txt}\n\`\`\``, makePdf: () => receiptA4(S.get('orders', o.id)), makePdfSlip: () => receiptPdf(txt, 'Receipt ' + o.number + '.pdf') });
  acts.rc_void = async () => {
    const ok = await approve(`Void sale ${o.number} (${usd(o.total_usd)}). The money must be given back.`, true); if (!ok) return;
    o.status = 'void'; o.void_reason = ok.reason; o.void_by = ok.by; S.save('orders', o);
    stockForOrder(o, 1); addPoints(o, -1); unredeem(o);
    for (const p of pays) if (!p.void) { p.void = true; p.void_reason = ok.reason; S.save('payments', p); }
    M.log('Voided a sale', `${o.number} · ${usd(o.total_usd)} · ${ok.reason} · approved by ${ok.by}`);
    closeModal(); toast('Sale ' + o.number + ' voided'); render();
  };
}

// ---------- use a deposit ----------
acts.py_dep = () => {
  const L = openDeposits().filter(d => !P.list.some(x => x.depId === d.id));
  openModal(`${mhead('Use a deposit')}<input id="pd-q" type="search" placeholder="Search name or phone" data-in="py_depq" style="margin-bottom:8px" autofocus>
    <div class="list" id="pd-list">${depRows(L)}</div><button class="btn block" style="margin-top:10px" data-act="py_depback">Back to payment</button>`);
};
const depRows = L => L.map(d => { const x = depParts(d); return `<button class="li" data-act="py_depuse" data-id="${d.id}"><div class="grow"><b>${esc(x.name)}</b> · ${money(d.amount, d.currency)}<br><span class="mut small">${esc(x.what !== '-' ? x.what : '')} · ${new Date(d.received_at).toLocaleDateString()} · ${esc(d.receipt_no || '')}</span></div><span class="mut">Use ›</span></button>`; }).join('') || '<p class="mut small">No deposit found.</p>';
inputs.py_depq = el => { const q = el.value.toLowerCase(); $('#pd-list').innerHTML = depRows(openDeposits().filter(d => !P.list.some(x => x.depId === d.id) && (d.ref || '').toLowerCase().includes(q))); };
acts.py_depback = () => draw();
acts.py_depuse = el => {
  const d = S.get('payments', el.dataset.id); if (!d) return draw();
  const s = state(), due = d.currency === 'LRD' ? Math.round(s.rem * s.t.rate) : Math.round(s.rem * 100) / 100, a = Number(d.amount);
  P.list.push({ method: 'Deposit', currency: d.currency, amount: a, ref: 'Deposit ' + (d.receipt_no || ''), depId: d.id });
  if (a > due + (d.currency === 'LRD' ? 0.5 : 0.005)) { const extra = Math.round((a - due) * 100) / 100; P.list.push({ method: 'Cash', currency: d.currency, amount: -extra, ref: 'Change given', change: extra }); toast('The deposit is more than the bill: give back ' + money(extra, d.currency) + ' from the drawer'); }
  if (state().done) finish(); else draw();
};

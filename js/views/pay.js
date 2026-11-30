// Taking payment: cash in US$ or L$, Orange Money, MTN MoMo, card, bank — or several together.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, nowIso, toast } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, approve } from '../ui.js';
import { printText, receiptPdf, shareText } from '../print.js';
import { stockForOrder } from './stock.js';
import { addPoints, custDatalist, fromLabel } from './customers.js';

const METHODS = [
  { k: 'cash_usd', label: 'Cash US$', method: 'Cash', cur: 'USD' },
  { k: 'cash_lrd', label: 'Cash L$', method: 'Cash', cur: 'LRD' },
  { k: 'om', label: 'Orange Money', method: 'Orange Money' },
  { k: 'momo', label: 'MTN MoMo', method: 'MTN MoMo' },
  { k: 'card', label: 'Card', method: 'Card' },
  { k: 'bank', label: 'Bank', method: 'Bank transfer' },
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

export function openPay(orderId) {
  const o = S.get('orders', orderId), t = M.totals(o, M.orderLines(o.id));
  P = { orderId, m: t.onlyLrd ? 'cash_lrd' : 'cash_usd', cur: t.onlyLrd ? 'LRD' : 'USD', list: [] };
  draw();
}
function draw() {
  const s = state(), m = method(), cur = curOf(), due = dueIn(s, cur), st = M.settings();
  const cash = m.method === 'Cash', needRef = ['Orange Money', 'MTN MoMo', 'Bank transfer'].includes(m.method);
  const quick = cash ? [due, ...(cur === 'LRD' ? [500, 1000, 2000, 5000, 10000] : [5, 10, 20, 50, 100])].filter((v, i, a) => i === 0 || (v > due && a.indexOf(v) === i)).slice(0, 5) : [due];
  openModal(`${mhead('Payment · ' + esc(s.o.table_label || s.o.number))}
    <div class="due"><div><small>${s.done ? 'Fully paid' : P.list.length ? 'Still to pay' : 'Amount due'}</small><strong class="num">${cur === 'LRD' ? lrd(s.rem * s.t.rate) : usd(s.rem)}</strong></div>
      <div style="text-align:right"><small>Bill total</small><b class="num">${usd(s.t.usd)}</b><br><span class="num small" style="opacity:.8">${lrd(s.t.lrd)} · L$${s.t.rate}/$1</span></div></div>
    ${custBox(s)}
    ${P.list.length ? `<table style="margin-bottom:12px"><tbody>${P.list.map((p, i) => `<tr><td>${esc(p.method)}${p.ref ? ' · ' + esc(p.ref) : ''}${p.change ? `<br><span class="small mut">given ${money(p.tendered, p.currency)} · change ${money(p.change, p.currency)}</span>` : ''}</td><td class="n">${money(p.amount, p.currency)}</td><td class="n"><button class="btn sm ghost" data-act="py_rm" data-i="${i}">Remove</button></td></tr>`).join('')}</tbody></table>` : ''}
    ${s.done ? `<button class="btn go block lg" data-act="py_finish">Complete sale</button>` : `
    <div class="methods">${METHODS.map(x => `<button class="${P.m === x.k ? 'on' : ''}" data-act="py_m" data-v="${x.k}">${x.label}</button>`).join('')}</div>
    ${m.cur ? '' : `<div class="chips" style="margin-bottom:10px"><button class="chip${cur === 'LRD' ? ' on' : ''}" data-act="py_cur" data-v="LRD">Paid in L$</button><button class="chip${cur === 'USD' ? ' on' : ''}" data-act="py_cur" data-v="USD">Paid in US$</button></div>`}
    ${m.method === 'Orange Money' ? `<div class="info">Merchant code <b>${esc(st.om)}</b> · guest dials <b>*144*253#</b> (L$) or <b>*144*164#</b> (US$), or scans the QR.</div>` : ''}
    ${m.method === 'MTN MoMo' ? `<div class="info">Merchant number <b>${esc(st.momo)}</b> · guest dials <b>*156*3#</b> or scans the MoMoPay QR.</div>` : ''}
    <label class="f">${cash ? 'Cash received' : 'Amount received'} (${cur === 'LRD' ? 'L$' : 'US$'})<input id="py-amt" type="number" inputmode="decimal" min="0" step="${cur === 'LRD' ? 1 : 0.01}" autofocus data-enter="py_add"></label>
    <div class="chips" style="margin:-4px 0 12px">${quick.map((v, i) => `<button class="chip" data-act="py_q" data-v="${v}">${i === 0 ? 'Exact ' : ''}${money(v, cur)}</button>`).join('')}</div>
    ${needRef ? '<label class="f">Transaction ID (from the payment SMS)<input id="py-ref" autocomplete="off" data-enter="py_add"></label>' : m.method === 'Card' ? '<label class="f">Card slip number (optional)<input id="py-ref" autocomplete="off"></label>' : ''}
    <p id="py-msg" style="color:var(--warn);font-weight:700;min-height:20px;margin:0 0 6px"></p>
    <button class="btn go block lg" data-act="py_add">Take ${m.label}</button>`}`, { wide: false });
}
acts.py_m = el => { P.m = el.dataset.v; draw(); };
acts.py_cur = el => { P.cur = el.dataset.v; draw(); };
acts.py_q = el => { $('#py-amt').value = el.dataset.v; acts.py_add(); };
acts.py_rm = el => { P.list.splice(Number(el.dataset.i), 1); draw(); };
acts.py_add = () => {
  const s = state(), m = method(), cur = curOf(), due = dueIn(s, cur);
  const a = parseFloat($('#py-amt').value), ref = ($('#py-ref') || {}).value?.trim() || '';
  const msg = t => { $('#py-msg').textContent = t; };
  if (isNaN(a) || a <= 0) return msg('Enter the amount received');
  if (['Orange Money', 'MTN MoMo', 'Bank transfer'].includes(m.method) && ref.length < 3) return msg('Enter the transaction ID');
  let amount = a, tendered = null, change = null;
  if (a > due + 1e-9) {
    if (m.method !== 'Cash') return msg('That is more than the bill. Check the amount.');
    amount = due; tendered = a; change = cur === 'LRD' ? Math.round(a - due) : Math.round((a - due) * 100) / 100;
  }
  P.list.push({ method: m.method, currency: cur, amount, tendered, change, ref });
  if (state().done) finish(); else draw();
};
acts.py_finish = () => finish();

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

function finish() {
  const s = state(), o = s.o, now = nowIso();
  if (!s.done) return;
  for (const p of P.list) S.save('payments', { order_id: o.id, method: p.method, currency: p.currency, amount: p.amount, tendered: p.tendered, change: p.change, ref: p.ref || null, rate: s.t.rate, received_by: A.user.name, received_at: now, receipt_no: o.number });
  o.status = 'paid'; o.closed_at = now; o.rate = s.t.rate; o.total_usd = s.t.usd; o.total_lrd = s.t.lrd;
  S.save('orders', o);
  stockForOrder(o, -1); addPoints(o, 1);
  M.log('Took payment', `${o.number} · ${o.table_label || ''} · ${P.list.map(p => p.method + ' ' + money(p.amount, p.currency)).join(' + ')}`);
  P = null; A.view = 'tables'; A.orderId = null; render();
  showReceipt(o.id, true);
}

// Receipt for a paid bill (also used to reprint later).
export function showReceipt(orderId, fresh = false) {
  const o = S.get('orders', orderId) || S.raw('orders', orderId); if (!o) return;
  const pays = S.all('payments', p => p.order_id === o.id);
  const txt = M.receiptText(o, M.orderLines(o.id), pays.filter(p => !p.void), { cashier: (pays[0] || {}).received_by });
  const change = pays.filter(p => p.change && !p.void);
  openModal(`${mhead(fresh ? 'Paid ✓' : 'Receipt ' + esc(o.number))}
    ${change.length ? `<div class="due" style="background:var(--pay)"><div><small>Give change</small><strong class="num">${change.map(p => money(p.change, p.currency)).join(' + ')}</strong></div></div>` : ''}
    <pre class="rcpt">${esc(txt)}</pre>
    <div class="row" style="margin-top:12px;flex-wrap:wrap"><button class="btn" data-act="rc_print">Print</button><button class="btn" data-act="rc_pdf">PDF</button><button class="btn" data-act="rc_share">Share</button></div>
    ${!fresh && o.status === 'paid' && ['owner', 'manager', 'cashier'].includes(A.user.role) ? '<button class="btn danger block" style="margin-top:10px" data-act="rc_void">Void this sale</button>' : ''}
    <button class="btn pri block" style="margin-top:10px" data-act="mclose">Done</button>`);
  acts.rc_print = () => printText(txt);
  acts.rc_pdf = () => receiptPdf(txt, 'Receipt ' + o.number + '.pdf').catch(e => toast(e.message));
  acts.rc_share = () => shareText(txt, 'Receipt ' + o.number);
  acts.rc_void = async () => {
    const ok = await approve(`Void sale ${o.number} (${usd(o.total_usd)}). The money must be given back.`, true); if (!ok) return;
    o.status = 'void'; o.void_reason = ok.reason; o.void_by = ok.by; S.save('orders', o);
    stockForOrder(o, 1); addPoints(o, -1);
    for (const p of pays) if (!p.void) { p.void = true; p.void_reason = ok.reason; S.save('payments', p); }
    M.log('Voided a sale', `${o.number} · ${usd(o.total_usd)} · ${ok.reason} · approved by ${ok.by}`);
    closeModal(); toast('Sale ' + o.number + ' voided'); render();
  };
}

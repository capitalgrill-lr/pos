// Deposits (advance payments): money taken before the visit — a table booking, a room or an event.
// It counts as money on the day it is taken (and in that cashier's drawer). When the customer's bill
// is paid, the deposit is used on it and comes off the amount to pay (it is not counted as money again).
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, money, nowIso, toast } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead } from '../ui.js';
import { printText } from '../print.js';
import { shiftId, shiftGate } from './shifts.js';

const WAYS = [['Cash', 'USD', 'Cash US$'], ['Cash', 'LRD', 'Cash L$'], ['Orange Money', '', 'Orange Money'], ['MTN MoMo', '', 'MTN MoMo'], ['Bank transfer', '', 'Bank'], ['Card', '', 'Card']];
export const isDeposit = p => /^Deposit · /.test(p.ref || '') && !p.order_id && !p.void;
export const depositUsed = p => / · used on /.test(p.ref || '');
export const openDeposits = () => S.all('payments', p => isDeposit(p) && !depositUsed(p)).sort((a, b) => b.received_at.localeCompare(a.received_at));
export const depParts = p => { const [, name, phone, what] = (p.ref || '').split(' · '); return { name: name || '', phone: phone || '', what: what || '' }; };

export function depositForm(pre = {}, skip) {
  if (!skip && shiftGate(s => depositForm(pre, s))) return;
  openModal(`${mhead('Take a deposit')}
    <p class="mut" style="margin-top:0">For a table booking, a room or an event. It comes off their bill when they pay.</p>
    <div class="grid2"><label class="f">Customer name<input id="dp-n" value="${esc(pre.name || '')}" autofocus></label><label class="f">Phone<input id="dp-p" type="tel" value="${esc(pre.phone || '')}"></label></div>
    <label class="f">For<input id="dp-w" value="${esc(pre.what || '')}" placeholder="e.g. New Year table for 6, Room 3 on Friday, Birthday event"></label>
    <div class="methods" style="margin-bottom:10px">${WAYS.map(([m, c, l], i) => `<button class="${i === 0 ? 'on' : ''}" data-act="dp_way" data-i="${i}">${l}</button>`).join('')}</div>
    <div class="grid2"><label class="f">Amount<input id="dp-a" type="number" inputmode="decimal"></label><label class="f" id="dp-curl" style="display:none">Currency<select id="dp-c"><option value="USD">US$</option><option value="LRD">L$</option></select></label></div>
    <label class="f" id="dp-refl" style="display:none">Transaction ID<input id="dp-r"></label>
    <input type="hidden" id="dp-i" value="0">
    <button class="btn go block lg" data-act="dp_save">Save deposit & print receipt</button>`);
}
acts.dp_way = el => {
  document.querySelectorAll('[data-act=dp_way]').forEach(b => b.classList.toggle('on', b === el));
  const w = WAYS[Number(el.dataset.i)]; $('#dp-i').value = el.dataset.i;
  $('#dp-curl').style.display = w[1] ? 'none' : ''; $('#dp-refl').style.display = w[0] === 'Cash' ? 'none' : '';
};
acts.dp_save = () => {
  const w = WAYS[Number($('#dp-i').value)], name = $('#dp-n').value.trim(), phone = $('#dp-p').value.trim(), what = $('#dp-w').value.trim().replace(/ · /g, ', ');
  const a = parseFloat($('#dp-a').value), cur = w[1] || $('#dp-c').value, txn = ($('#dp-r') || {}).value?.trim() || '';
  if (!name) return toast('Type the customer\'s name');
  if (!(a > 0)) return toast('Enter the amount');
  if (w[0] !== 'Cash' && txn.length < 3) return toast('Enter the transaction ID');
  const no = 'DEP-' + ((S.meta.device || {}).code || 'X') + String(Date.now()).slice(-6);
  const c = phone && S.all('customers', x => x.phone && x.phone.replace(/\D/g, '').slice(-8) === phone.replace(/\D/g, '').slice(-8))[0];
  const p = S.save('payments', { order_id: null, document_id: null, method: w[0], currency: cur, amount: a, ref: ['Deposit', name.replace(/ · /g, ' '), phone || '-', what || '-'].join(' · ') + (txn ? ' · ID ' + txn : ''),
    rate: M.rate(), received_by: A.user.name, received_at: nowIso(), receipt_no: no, shift_id: shiftId(), customer_id: c ? c.id : null });
  M.log('Took a deposit', `${name} · ${money(a, cur)} ${w[2]} · ${what || ''} · ${no}`);
  closeModal(); toast('Deposit saved'); render(); printDeposit(p);
};
export function printDeposit(p) {
  const d = depParts(p), W = 32, line = '-'.repeat(W), c = x => ' '.repeat(Math.max(0, Math.floor((W - x.length) / 2))) + x;
  printText([c(M.bizName().toUpperCase()), c('DEPOSIT RECEIPT'), c(p.receipt_no), line, 'Name: ' + d.name, d.phone !== '-' ? 'Phone: ' + d.phone : '', d.what !== '-' ? 'For: ' + d.what : '',
    'Paid: ' + money(p.amount, p.currency) + ' ' + p.method, new Date(p.received_at).toLocaleString(), 'Received by: ' + (p.received_by || ''), line, c('Keep this receipt. It comes off'), c('your bill when you pay.'), '', c(M.POWERED)].filter(x => x !== '').join('\n'));
}
export function depositList() {
  const L = openDeposits();
  return `<div class="card" style="margin-bottom:14px"><div class="page-h" style="margin:0 0 8px"><h2>Deposits not used yet</h2><button class="btn pri" data-act="dp_new">+ Deposit</button></div>
    <div class="list">${L.map(p => { const d = depParts(p); return `<div class="li"><div class="grow"><b>${esc(d.name)}</b> · ${money(p.amount, p.currency)}<br><span class="mut small">${esc(d.what !== '-' ? d.what : '')} · ${new Date(p.received_at).toLocaleDateString()} · ${esc(p.receipt_no || '')}</span></div><button class="btn sm ghost" data-act="dp_print" data-id="${p.id}">🖨</button></div>`; }).join('') || '<p class="mut small">None.</p>'}</div></div>`;
}
acts.dp_new = () => depositForm();
acts.dp_print = el => { const p = S.get('payments', el.dataset.id); if (p) printDeposit(p); };

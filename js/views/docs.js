// Catering and accounts: quotations, proforma invoices, invoices, payments on invoices,
// old invoices brought forward, and bills moved to an invoice (customer pays later).
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, nowIso, toast, uuid } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, ask, approve } from '../ui.js';
import { loadPdf, logoData, saveBlob, plainPdf } from '../print.js';
import { findOrCreate } from './customers.js';
import { sendMenu } from '../send.js';
import * as K from '../pdfkit.js';

const TYPES = { quote: 'Quotation', proforma: 'Proforma invoice', invoice: 'Invoice' };
const PREFIX = { quote: 'Q', proforma: 'PF', invoice: 'INV' };
const prefixFor = (brandKey, type) => (brandKey === 'bailey' ? 'BC' : '') + PREFIX[type];
const brandOf = d => M.brand(d.brand === 'bailey' ? 'bailey' : 'cg');
const brandTag = d => d.brand === 'bailey' ? '<span class="tag gold">Bailey Caters</span>' : '<span class="tag">Capital Grill</span>';
const todayIso = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => new Date(new Date(d).getTime() + n * 86400000).toISOString().slice(0, 10);
const r2 = v => Math.round(v * 100) / 100;
const fmt = (v, cur) => cur === 'LRD' ? lrd(v) : usd(v);

export function docTotals(d) {
  const sub = (d.lines || []).reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.price) || 0), 0);
  const disc = sub * (Number(d.discount_pct) || 0) / 100;
  const svc = (sub - disc) * (Number(d.service_pct) || 0) / 100;
  const tax = (sub - disc + svc) * (Number(d.tax_pct) || 0) / 100;
  const total = d.currency === 'LRD' ? Math.round(sub - disc + svc + tax) : r2(sub - disc + svc + tax);
  const deposit = total * (Number(d.deposit_pct) || 0) / 100;
  const pays = d.id ? S.all('payments', p => p.document_id === d.id && !p.void) : [];
  const paid = pays.reduce((a, p) => a + (p.currency === d.currency ? Number(p.amount) : p.currency === 'LRD' ? Number(p.amount) / Number(p.rate) : Number(p.amount) * Number(p.rate)), 0);
  const balance = Math.max(0, d.currency === 'LRD' ? Math.round(total - paid) : r2(total - paid));
  return { sub, disc, svc, tax, total, deposit, paid, balance, pays };
}
const statusOf = d => {
  if (d.status === 'Cancelled' || d.type !== 'invoice') return d.status;
  const t = docTotals(d); return t.paid <= 0.004 ? (d.status === 'Draft' ? 'Draft' : 'Unpaid') : t.balance <= 0.004 ? 'Paid' : 'Part paid';
};
const tagFor = s => ({ Paid: 'green', 'Part paid': 'gold', Unpaid: 'red', Accepted: 'green', Sent: 'blue', Cancelled: 'red', Converted: '' }[s] || '');

// ---------------- list ----------------
let q = '';
function tabsHtml() {
  const all = S.all('documents'), ev = S.all('events', e => e.status !== 'Cancelled' && e.status !== 'Done').length;
  return `<div class="bc-head"><img src="img/bailey.jpg" alt="Bailey Caters"><div><h1 style="margin:0">Bailey Caters</h1><span class="mut small">Catering & events · part of ${esc(M.bizName())}</span></div></div>
    <div class="chips" style="margin-bottom:12px">${[['events', 'Events (' + ev + ')'], ['quote', 'Quotations'], ['proforma', 'Proformas'], ['invoice', 'Invoices'], ['team', 'Event staff']].map(([k, l]) => `<button class="chip${tab === k ? ' on' : ''}" data-act="dc_tab" data-v="${k}">${l}</button>`).join('')}</div>`;
}
export let tab = 'events';
export const setTab = v => { tab = v; };
export function vDocs(extra) {
  if (extra && (tab === 'events' || tab === 'team')) return extra(tab, tabsHtml());
  const all = S.all('documents').sort((a, b) => (b.doc_date + b.created_at).localeCompare(a.doc_date + a.created_at));
  const list = all.filter(d => d.type === tab && (!q || (d.number + ' ' + (d.customer.name || '') + ' ' + (d.customer.org || '') + ' ' + (d.event.name || '')).toLowerCase().includes(q.toLowerCase())));
  const owed = all.filter(d => d.type === 'invoice' && d.status !== 'Cancelled').map(d => [d.currency, docTotals(d).balance]);
  const owedU = owed.filter(x => x[0] === 'USD').reduce((a, x) => a + x[1], 0), owedL = owed.filter(x => x[0] === 'LRD').reduce((a, x) => a + x[1], 0);
  return `${tabsHtml()}<div class="page-h"><div><h2 style="margin:0">${TYPES[tab]}s</h2><span class="mut small">Customers owe ${usd(owedU)}${owedL ? ' + ' + lrd(owedL) : ''} on invoices (both businesses)</span></div>
    <div class="row" style="flex:none"><button class="btn" data-act="dc_old">+ Old invoice</button><button class="btn pri" data-act="dc_new" data-v="${tab}">+ New ${TYPES[tab].toLowerCase()}</button></div></div>
    <input id="dc-q" placeholder="Search by number, customer or event" value="${esc(q)}" data-in="dc_q" style="margin-bottom:12px">
    <div class="list">${list.length ? list.map(d => { const t = docTotals(d), s = statusOf(d); return `<button class="li" data-act="dc_open" data-id="${d.id}">
      <div class="grow"><b>${esc(d.customer.name || d.customer.org || 'No name')}</b>${d.customer.org && d.customer.name ? ' <span class="mut small">' + esc(d.customer.org) + '</span>' : ''} <span class="tag ${tagFor(s)}">${esc(s)}</span> ${brandTag(d)}${d.old ? ' <span class="tag">old</span>' : ''}<br>
      <span class="mut small">${esc(d.number)} · ${esc(d.doc_date)}${d.event.name ? ' · ' + esc(d.event.name) : ''}${d.event.date ? ' on ' + esc(d.event.date) : ''}</span></div>
      <div style="text-align:right"><b class="num">${fmt(t.total, d.currency)}</b>${d.type === 'invoice' && t.paid > 0 && t.balance > 0 ? `<br><span class="small" style="color:var(--flame-d)">owes ${fmt(t.balance, d.currency)}</span>` : ''}</div></button>`; }).join('') : `<p class="empty">No ${TYPES[tab].toLowerCase()}s yet.</p>`}</div>`;
}
acts.dc_tab = el => { tab = el.dataset.v; render(); };
acts.dc_brand = el => { D.brand = el.dataset.v; D.terms = termsFor(D.type, D.brand); edit(); };
inputs.dc_q = el => { q = el.value; render(); };

// ---------------- editor ----------------
let D = null;   // document being edited (a copy)
const blank = (type, brandKey = 'bailey') => ({
  id: null, type, brand: brandKey, number: '', doc_date: todayIso(), valid_until: type === 'quote' ? addDays(todayIso(), 14) : null, due_date: type === 'invoice' ? addDays(todayIso(), 14) : null,
  currency: 'USD', customer: {}, event: {}, lines: [{ desc: '', qty: 1, price: 0 }], discount_pct: 0, service_pct: 0, tax_pct: Number(M.settings().tax) || 0,
  deposit_pct: type === 'proforma' ? 50 : 0, notes: '', terms: termsFor(type, brandKey), status: 'Draft',
});
function termsFor(type, brandKey) {
  const b = M.brand(brandKey);
  return type === 'quote' ? (b.terms_quote || 'Prices valid until the date above. A deposit confirms the booking.') : type === 'proforma' ? (b.terms_proforma || 'Please pay the deposit to confirm the booking. The balance is due on the day of the event.') : 'Please pay by the due date.';
}
export function newDoc(type, preset = {}) { D = { ...blank(type, preset.brand || 'bailey'), ...preset }; edit(); }
acts.dc_new = el => newDoc(el.dataset.v);
acts.dc_open = el => view(el.dataset.id);

function edit() {
  const c = D.customer, e = D.event, t = docTotals(D);
  openModal(`${mhead((D.id ? 'Edit ' : 'New ') + TYPES[D.type].toLowerCase() + (D.number ? ' ' + esc(D.number) : ''))}
    ${D.id ? `<p style="margin-top:0">${brandTag(D)}</p>` : `<div class="chips" style="margin-bottom:6px"><span class="mut small" style="align-self:center">Issued by:</span>${[['bailey', 'Bailey Caters'], ['cg', 'Capital Grill']].map(([k, l]) => `<button class="chip${(D.brand || 'cg') === k ? ' on' : ''}" data-act="dc_brand" data-v="${k}">${l}</button>`).join('')}</div>`}
    <h3>Customer</h3><div class="grid2">
    <label class="f">Name<input data-in="dc_f" data-k="customer.name" value="${esc(c.name || '')}" autofocus></label>
    <label class="f">Company / organisation<input data-in="dc_f" data-k="customer.org" value="${esc(c.org || '')}"></label>
    <label class="f">Phone<input type="tel" data-in="dc_f" data-k="customer.phone" value="${esc(c.phone || '')}"></label>
    <label class="f">Email<input type="email" data-in="dc_f" data-k="customer.email" value="${esc(c.email || '')}"></label>
    <label class="f">Address<input data-in="dc_f" data-k="customer.address" value="${esc(c.address || '')}"></label></div>
    <h3>Event (for catering)</h3><div class="grid2">
    <label class="f">Event<input data-in="dc_f" data-k="event.name" value="${esc(e.name || '')}" placeholder="Wedding, workshop, birthday…"></label>
    <label class="f">Event date<input type="date" data-in="dc_f" data-k="event.date" value="${esc(e.date || '')}"></label>
    <label class="f">Place<input data-in="dc_f" data-k="event.place" value="${esc(e.place || '')}"></label>
    <label class="f">Number of guests<input type="number" data-in="dc_f" data-k="event.guests" value="${esc(e.guests || '')}"></label></div>
    <h3>Items</h3>
    <div class="chips" style="margin-bottom:10px"><button class="chip${D.currency === 'USD' ? ' on' : ''}" data-act="dc_cur" data-v="USD">Prices in US$</button><button class="chip${D.currency === 'LRD' ? ' on' : ''}" data-act="dc_cur" data-v="LRD">Prices in L$</button></div>
    <div id="dc-lines">${linesHtml()}</div>
    <div class="row" style="margin:8px 0 14px;flex-wrap:wrap"><button class="btn sm" data-act="dc_line">+ Add line</button><button class="btn sm" data-act="dc_menu">+ From the menu</button></div>
    <div class="grid2">
    <label class="f">Discount %<input type="number" data-in="dc_f" data-k="discount_pct" value="${D.discount_pct}"></label>
    <label class="f">Service charge %<input type="number" data-in="dc_f" data-k="service_pct" value="${D.service_pct}"></label>
    <label class="f">Tax %<input type="number" data-in="dc_f" data-k="tax_pct" value="${D.tax_pct}"></label>
    ${D.type !== 'invoice' ? `<label class="f">Deposit to confirm %<input type="number" data-in="dc_f" data-k="deposit_pct" value="${D.deposit_pct}"></label>` : ''}
    <label class="f">Date<input type="date" data-in="dc_f" data-k="doc_date" value="${esc(D.doc_date)}"></label>
    ${D.type === 'quote' ? `<label class="f">Valid until<input type="date" data-in="dc_f" data-k="valid_until" value="${esc(D.valid_until || '')}"></label>` : `<label class="f">Payment due<input type="date" data-in="dc_f" data-k="due_date" value="${esc(D.due_date || '')}"></label>`}
    </div>
    <label class="f">Notes (menu details, setup, etc.)<textarea rows="2" data-in="dc_f" data-k="notes">${esc(D.notes || '')}</textarea></label>
    <label class="f">Terms<textarea rows="2" data-in="dc_f" data-k="terms">${esc(D.terms || '')}</textarea></label>
    <div class="due" id="dc-tot">${totHtml(t)}</div>
    <button class="btn pri block lg" data-act="dc_save">Save</button>`, { wide: true });
}
const linesHtml = () => D.lines.map((l, i) => `<div class="row" style="margin-bottom:8px;gap:6px">
  <input style="flex:3" placeholder="Description (e.g. Jollof rice buffet per person)" value="${esc(l.desc)}" data-in="dc_l" data-i="${i}" data-k="desc">
  <input style="flex:.8;min-width:56px" type="number" inputmode="decimal" placeholder="Qty" value="${l.qty}" data-in="dc_l" data-i="${i}" data-k="qty">
  <input style="flex:1.2;min-width:76px" type="number" inputmode="decimal" placeholder="Price" value="${l.price}" data-in="dc_l" data-i="${i}" data-k="price">
  <button class="btn sm ghost" style="flex:none" data-act="dc_rmline" data-i="${i}" aria-label="Remove line">✕</button></div>`).join('');
const totHtml = t => `<div><small>Total</small><strong class="num">${fmt(t.total, D.currency)}</strong></div><div style="text-align:right;font-size:13px">Subtotal ${fmt(t.sub, D.currency)}${t.disc ? '<br>Discount −' + fmt(t.disc, D.currency) : ''}${t.svc ? '<br>Service ' + fmt(t.svc, D.currency) : ''}${t.tax ? '<br>Tax ' + fmt(t.tax, D.currency) : ''}${t.deposit && D.type !== 'invoice' ? '<br>Deposit ' + fmt(t.deposit, D.currency) : ''}</div>`;
const retotal = () => { const n = $('#dc-tot'); if (n) n.innerHTML = totHtml(docTotals(D)); };
inputs.dc_f = el => {
  const [a, b] = el.dataset.k.split('.');
  const v = el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
  if (b) D[a] = { ...D[a], [b]: v }; else D[a] = v;
  retotal();
};
inputs.dc_l = el => { const l = D.lines[Number(el.dataset.i)]; l[el.dataset.k] = el.dataset.k === 'desc' ? el.value : Number(el.value) || 0; retotal(); };
acts.dc_cur = el => { D.currency = el.dataset.v; edit(); };
acts.dc_line = () => { D.lines.push({ desc: '', qty: 1, price: 0 }); edit(); };
acts.dc_rmline = el => { D.lines.splice(Number(el.dataset.i), 1); if (!D.lines.length) D.lines.push({ desc: '', qty: 1, price: 0 }); edit(); };
acts.dc_menu = () => {
  const items = S.all('menu_items', m => m.active !== false && m.area !== 'Rooms').sort((a, b) => a.name.localeCompare(b.name));
  const keepD = D;
  openModal(`${mhead('Add from the menu')}<div class="list" style="max-height:60vh;overflow:auto">${items.map(m => `<button class="li" data-act="dc_menuadd" data-id="${m.id}"><div class="grow">${esc(m.name)}</div><b class="num">${money(m.price, m.currency)}</b></button>`).join('')}</div>
    <button class="btn block" style="margin-top:10px" data-act="dc_back">Back</button>`, { wide: true });
  acts.dc_back = () => { D = keepD; edit(); };
};
acts.dc_menuadd = el => {
  const m = S.get('menu_items', el.dataset.id), r = M.rate();
  const price = m.currency === D.currency ? m.price : D.currency === 'USD' ? r2(m.price / r) : Math.round(m.price * r);
  D.lines = D.lines.filter(l => l.desc || l.price);
  D.lines.push({ desc: m.name, qty: Number(D.event.guests) || 1, price }); edit();
};
acts.dc_save = () => {
  D.lines = D.lines.filter(l => (l.desc || '').trim() || Number(l.price));
  if (!D.customer.name && !D.customer.org) { toast('Enter the customer name'); return; }
  if (!D.lines.length) { D.lines.push({ desc: '', qty: 1, price: 0 }); toast('Add at least one item'); return; }
  const isNew = !D.id;
  if (isNew) D.number = M.nextNumber(prefixFor(D.brand, D.type));
  { const c = findOrCreate(D.customer); D.customer_id = c ? c.id : null; }
  for (const k of ['discount_pct', 'service_pct', 'tax_pct', 'deposit_pct']) D[k] = Number(D[k]) || 0;
  const row = S.save('documents', isNew ? { ...D, id: undefined } : Object.assign(S.get('documents', D.id), D));
  M.log(isNew ? 'Created a ' + TYPES[D.type].toLowerCase() : 'Changed a ' + TYPES[D.type].toLowerCase(), row.number + ' · ' + (row.customer.name || row.customer.org) + ' · ' + fmt(docTotals(row).total, row.currency));
  D = null; render(); view(row.id);
};

// ---------------- view one document ----------------
function view(id) {
  const d = S.get('documents', id); if (!d) return;
  const t = docTotals(d), s = statusOf(d), mgr = M.isMgr(A.user);
  openModal(`${mhead(TYPES[d.type] + ' ' + esc(d.number))}
    <p style="margin-top:0">${brandTag(d)} <span class="tag ${tagFor(s)}">${esc(s)}</span>${d.event && d.event.ref ? ' <span class="tag blue">linked to an event</span>' : ''}${d.from_number ? ' <span class="mut small">from ' + esc(d.from_number) + '</span>' : ''}</p>
    <div class="info"><b>${esc(d.customer.name || '')}</b>${d.customer.org ? ' · ' + esc(d.customer.org) : ''}${d.customer.phone ? '<br>' + esc(d.customer.phone) : ''}${d.event.name ? `<br>${esc(d.event.name)}${d.event.date ? ' · ' + esc(d.event.date) : ''}${d.event.guests ? ' · ' + esc(d.event.guests) + ' guests' : ''}` : ''}</div>
    <table><tbody>${d.lines.map(l => `<tr><td>${esc(l.qty)} × ${esc(l.desc)}</td><td class="n">${fmt(l.qty * l.price, d.currency)}</td></tr>`).join('')}
    <tr><td><b>Total</b></td><td class="n"><b>${fmt(t.total, d.currency)}</b></td></tr>
    ${d.type !== 'invoice' && t.deposit ? `<tr><td>Deposit ${d.deposit_pct}%</td><td class="n">${fmt(t.deposit, d.currency)}</td></tr>` : ''}
    ${t.pays.map(p => `<tr><td class="mut">Paid ${esc(p.received_at.slice(0, 10))} · ${esc(p.method)}${p.ref ? ' · ' + esc(p.ref) : ''}</td><td class="n mut">−${money(p.amount, p.currency)}</td></tr>`).join('')}
    ${t.pays.length ? `<tr><td><b>Balance</b></td><td class="n"><b>${fmt(t.balance, d.currency)}</b></td></tr>` : ''}</tbody></table>
    <div class="grid2" style="gap:10px;margin-top:14px">
      <button class="btn go" data-act="dc_pdf" data-id="${d.id}">💬 WhatsApp / PDF / Print</button>
      ${d.status !== 'Cancelled' ? `<button class="btn" data-act="dc_edit" data-id="${d.id}">Edit</button>` : ''}
      ${d.type === 'quote' && d.status !== 'Cancelled' ? `<button class="btn" data-act="dc_conv" data-id="${d.id}" data-v="proforma">Make proforma</button>` : ''}
      ${d.type !== 'invoice' && d.status !== 'Cancelled' ? `<button class="btn go" data-act="dc_conv" data-id="${d.id}" data-v="invoice">Make invoice</button>` : ''}
      ${d.type === 'invoice' && t.balance > 0 && d.status !== 'Cancelled' && A.user.role !== 'server' ? `<button class="btn go" data-act="dc_pay" data-id="${d.id}">Record payment</button>` : ''}
      ${d.type !== 'invoice' && d.status === 'Draft' ? `<button class="btn" data-act="dc_mark" data-id="${d.id}" data-v="Sent">Mark as sent</button>` : ''}
      ${d.type !== 'invoice' && ['Draft', 'Sent'].includes(d.status) ? `<button class="btn" data-act="dc_mark" data-id="${d.id}" data-v="Accepted">Customer accepted</button>` : ''}
      ${d.status !== 'Cancelled' && (mgr || !t.paid) ? `<button class="btn danger" data-act="dc_cancel" data-id="${d.id}">Cancel</button>` : ''}
    </div>`, { wide: true });
}
acts.dc_edit = el => { D = JSON.parse(JSON.stringify(S.get('documents', el.dataset.id))); edit(); };
acts.dc_mark = el => { const d = S.get('documents', el.dataset.id); d.status = el.dataset.v; S.save('documents', d); M.log('Marked ' + d.number + ' as ' + d.status.toLowerCase()); view(d.id); };
acts.dc_cancel = async el => {
  const d = S.get('documents', el.dataset.id);
  const ok = await approve(`Cancel ${TYPES[d.type].toLowerCase()} ${d.number}`, true); if (!ok) return;
  d.status = 'Cancelled'; d.notes = ((d.notes || '') + '\nCancelled: ' + ok.reason).trim(); S.save('documents', d);
  if (d.from_order_id) { const o = S.get('orders', d.from_order_id); if (o && o.status === 'invoiced') { o.status = 'open'; o.closed_at = null; S.save('orders', o); } }
  M.log('Cancelled a ' + TYPES[d.type].toLowerCase(), d.number + ' · ' + ok.reason + ' · by ' + ok.by); render(); view(d.id);
};
acts.dc_conv = el => {
  const d = S.get('documents', el.dataset.id), type = el.dataset.v;
  const n = S.save('documents', { ...JSON.parse(JSON.stringify(d)), id: undefined, created_at: undefined, created_by: undefined, device: undefined, type, number: M.nextNumber(prefixFor(d.brand, type)), doc_date: todayIso(), status: type === 'invoice' ? 'Unpaid' : 'Draft', from_number: d.number,
    due_date: type === 'invoice' ? (d.event.date || addDays(todayIso(), 14)) : null, valid_until: null, deposit_pct: type === 'invoice' ? 0 : d.deposit_pct || 50,
    terms: termsFor(type, d.brand) });
  d.status = 'Converted'; S.save('documents', d);
  M.log('Made a ' + TYPES[type].toLowerCase(), n.number + ' from ' + d.number);
  tab = type; render(); view(n.id);
};

// ---------------- payments on an invoice ----------------
const PM = ['Cash', 'Orange Money', 'MTN MoMo', 'Bank transfer', 'Cheque', 'Card'];
acts.dc_pay = el => {
  const d = S.get('documents', el.dataset.id), t = docTotals(d);
  openModal(`${mhead('Payment on ' + esc(d.number))}
    <div class="due"><div><small>Balance</small><strong class="num">${fmt(t.balance, d.currency)}</strong></div><div style="text-align:right"><small>${esc(d.customer.name || d.customer.org)}</small></div></div>
    <div class="grid2"><label class="f">Method<select id="dp-m">${PM.map(m => `<option>${m}</option>`).join('')}</select></label>
    <label class="f">Currency<select id="dp-c"><option value="USD" ${d.currency === 'USD' ? 'selected' : ''}>US$</option><option value="LRD" ${d.currency === 'LRD' ? 'selected' : ''}>L$</option></select></label>
    <label class="f">Amount<input id="dp-a" type="number" inputmode="decimal" value="${t.balance}" autofocus></label>
    <label class="f">Transaction ID / cheque no.<input id="dp-r"></label></div>
    <p class="mut small">Rate today: L$${M.rate()} = $1</p>
    <button class="btn go block lg" data-act="dc_paygo" data-id="${d.id}">Save payment</button>`);
};
acts.dc_paygo = el => {
  const d = S.get('documents', el.dataset.id), a = parseFloat($('#dp-a').value), m = $('#dp-m').value, cur = $('#dp-c').value, ref = $('#dp-r').value.trim();
  if (!(a > 0)) return toast('Enter the amount');
  if (['Orange Money', 'MTN MoMo', 'Bank transfer', 'Cheque'].includes(m) && ref.length < 3) return toast('Enter the transaction ID');
  S.save('payments', { document_id: d.id, method: m, currency: cur, amount: a, ref: ref || null, rate: M.rate(), received_by: A.user.name, received_at: nowIso(), receipt_no: d.number });
  const t = docTotals(d); d.status = t.balance <= 0.004 ? 'Paid' : 'Part paid'; S.save('documents', d);
  M.log('Payment on invoice', `${d.number} · ${m} ${money(a, cur)}${ref ? ' · ' + ref : ''}`);
  toast('Payment saved'); render(); view(d.id);
};

// ---------------- old invoices (from before this system) ----------------
acts.dc_old = () => {
  openModal(`${mhead('Old invoice (before this system)')}
    <p class="mut" style="margin-top:0">For customers who already owed money before. Enter the straight amount.</p>
    <div class="grid2"><label class="f">Customer name<input id="oi-n" autofocus></label><label class="f">Company<input id="oi-o"></label>
    <label class="f">Phone<input id="oi-p" type="tel"></label><label class="f">Old invoice number (if any)<input id="oi-no"></label>
    <label class="f">Invoice date<input id="oi-d" type="date" value="${todayIso()}"></label><label class="f">What it was for<input id="oi-w" placeholder="Catering for…"></label>
    <label class="f">Currency<select id="oi-c"><option value="USD">US$</option><option value="LRD">L$</option></select></label>
    <label class="f">Total amount<input id="oi-a" type="number" inputmode="decimal"></label>
    <label class="f">Already paid before (if any)<input id="oi-paid" type="number" inputmode="decimal" value="0"></label>
    <label class="f">Business<select id="oi-b"><option value="bailey">Bailey Caters</option><option value="cg">Capital Grill</option></select></label></div>
    <button class="btn pri block lg" data-act="dc_oldgo">Save old invoice</button>`);
};
acts.dc_oldgo = () => {
  const name = $('#oi-n').value.trim(), org = $('#oi-o').value.trim(), a = parseFloat($('#oi-a').value), paid = parseFloat($('#oi-paid').value) || 0, cur = $('#oi-c').value;
  if (!name && !org) return toast('Enter the customer name');
  if (!(a > 0)) return toast('Enter the amount');
  if (paid > a) return toast('Paid is more than the total');
  const d = S.save('documents', { ...blank('invoice', $('#oi-b').value), id: undefined, number: $('#oi-no').value.trim() || M.nextNumber('OLD'), doc_date: $('#oi-d').value || todayIso(), due_date: null, currency: cur, tax_pct: 0,
    customer: { name, org, phone: $('#oi-p').value.trim() }, lines: [{ desc: $('#oi-w').value.trim() || 'Balance brought forward', qty: 1, price: a }], terms: '', status: paid >= a ? 'Paid' : 'Unpaid', old: true });
  { const cu = findOrCreate(d.customer); if (cu) { d.customer_id = cu.id; S.save('documents', d); } }
  if (paid > 0) S.save('payments', { document_id: d.id, method: 'Paid before system', currency: cur, amount: paid, rate: M.rate(), received_by: A.user.name, received_at: new Date(d.doc_date).toISOString(), receipt_no: d.number, old: true });
  M.log('Added an old invoice', d.number + ' · ' + (name || org) + ' · ' + fmt(a, cur));
  tab = 'invoice'; closeModal(); render(); view(d.id);
};

// ---------------- move an open bill to an invoice (pay later) ----------------
export function billToInvoice(order) {
  openModal(`${mhead('Put ' + esc(order.table_label || order.number) + ' on an invoice')}
    <p class="mut" style="margin-top:0">The customer takes the food now and pays later. The bill closes and an invoice is made.</p>
    <div class="grid2"><label class="f">Customer name<input id="bi-n" autofocus></label><label class="f">Company<input id="bi-o"></label>
    <label class="f">Phone<input id="bi-p" type="tel"></label><label class="f">Pay by<input id="bi-d" type="date" value="${addDays(todayIso(), 7)}"></label></div>
    <button class="btn pri block lg" data-act="bi_go" data-id="${order.id}">Make a new invoice</button>
    ${openInvoices().length ? `<div class="sep"></div><h3 style="margin:0 0 4px">Or add it to an invoice already in the system</h3>
    <p class="mut small" style="margin:0 0 8px">For a customer or company who already has an invoice running. The items go onto that invoice and the bill closes.</p>
    <input id="bi-q" type="search" placeholder="Search invoice number, name or phone" data-in="bi_q" data-id="${order.id}" autocomplete="off" style="margin-bottom:8px">
    <div class="list" id="bi-list">${invList(order.id, '')}</div>` : ''}`);
}
const openInvoices = () => S.all('documents', d => d.type === 'invoice' && !['Cancelled', 'Paid'].includes(d.status) && !(docTotals(d).total > 0 && docTotals(d).balance <= 0))
  .sort((a, b) => String(b.doc_date || '').localeCompare(String(a.doc_date || '')));
function invList(oid, q) {
  q = q.trim().toLowerCase();
  const L = openInvoices().filter(d => !q || [d.number, d.customer.name, d.customer.org, d.customer.phone, d.event && d.event.name].join(' ').toLowerCase().includes(q)).slice(0, 12);
  return L.map(d => { const t = docTotals(d); return `<button class="li" data-act="bi_link" data-id="${oid}" data-doc="${d.id}"><div class="grow"><b>${esc(d.number)}</b> · ${esc(d.customer.name || d.customer.org || '—')}<br><span class="mut small">${esc(d.doc_date || '')}${d.customer.phone ? ' · ' + esc(d.customer.phone) : ''} · balance ${fmt(t.balance, d.currency)}</span></div><span class="mut">Add ›</span></button>`; }).join('') || '<p class="mut small">No open invoice matches.</p>';
}
inputs.bi_q = el => { $('#bi-list').innerHTML = invList(el.dataset.id, el.value); };
acts.bi_link = async el => {
  const o = S.get('orders', el.dataset.id), d = S.get('documents', el.dataset.doc); if (!o || !d) return;
  const ok = await approve(`Add bill ${o.number} (${usd(o.total_usd)}) to invoice ${d.number} for ${d.customer.name || d.customer.org}`); if (!ok) return;
  const r = o.rate || M.rate(), off = 1 - (Number(o.discount_pct) || 0) / 100, lines = M.orderLines(o.id).filter(l => !l.void);
  const conv = l => { const usdP = (l.currency === 'LRD' ? l.price / r : Number(l.price)) * off; return d.currency === 'LRD' ? Math.round(usdP * r) : r2(usdP); };
  d.lines = [...(d.lines || []), ...lines.map(l => ({ desc: `${l.name} (bill ${o.number}${o.table_label ? ', ' + o.table_label : ''})`, qty: Number(l.qty), price: conv(l) }))];
  d.notes = [d.notes, 'Added bill ' + o.number + ' on ' + todayIso()].filter(Boolean).join('\n');
  S.save('documents', d);
  o.status = 'invoiced'; o.closed_at = nowIso(); o.note = [o.note, 'On invoice ' + d.number].filter(Boolean).join(' · '); if (d.customer_id) o.customer_id = d.customer_id; S.save('orders', o);
  M.log('Added a bill to an invoice', `${o.number} (${usd(o.total_usd)}) → ${d.number} · ${d.customer.name || d.customer.org || ''} · approved by ${ok.by}`);
  A.view = 'docs'; A.orderId = null; tab = 'invoice'; closeModal(); render(); view(d.id); toast('Bill added to ' + d.number);
};
acts.bi_go = async el => {
  const o = S.get('orders', el.dataset.id), name = $('#bi-n').value.trim(), org = $('#bi-o').value.trim(), phone = $('#bi-p').value.trim(), due = $('#bi-d').value;
  if (!name && !org) return toast('Enter the customer name');
  if (!phone) return toast('Enter a phone number so we can follow up');
  const ok = await approve(`Put bill ${o.number} (${usd(o.total_usd)}) on an invoice for ${name || org}`); if (!ok) return;
  const r = o.rate || M.rate(), lines = M.orderLines(o.id).filter(l => !l.void);
  const d = S.save('documents', { ...blank('invoice', 'cg'), id: undefined, number: M.nextNumber('INV'), currency: 'USD', due_date: due, customer: { name, org, phone },
    lines: lines.map(l => ({ desc: l.name, qty: Number(l.qty), price: l.currency === 'LRD' ? r2(l.price / r) : Number(l.price) })),
    discount_pct: o.discount_pct, service_pct: o.service_pct, tax_pct: o.tax_pct, status: 'Unpaid', from_number: o.number, from_order_id: o.id, notes: 'From bill ' + o.number + (o.table_label ? ' (' + o.table_label + ')' : '') });
  { const cu = findOrCreate(d.customer); if (cu) { d.customer_id = cu.id; S.save('documents', d); o.customer_id = cu.id; } }
  o.status = 'invoiced'; o.closed_at = nowIso(); o.note = [o.note, 'On invoice ' + d.number].filter(Boolean).join(' · '); S.save('orders', o);
  M.log('Moved a bill to an invoice', `${o.number} → ${d.number} · ${name || org} · approved by ${ok.by}`);
  A.view = 'docs'; A.orderId = null; tab = 'invoice'; closeModal(); render(); view(d.id);
};

// ---------------- A4 PDF ----------------
acts.dc_pdf = el => {
  const d = S.get('documents', el.dataset.id), t = docTotals(d), st = M.settings(), name = d.customer.name || d.customer.org || '';
  const b = brandOf(d);
  const msg = [`Hello ${name},`, '', `Here is your ${TYPES[d.type].toLowerCase()} *${d.number}* from *${b.name}*${d.event.name ? ' for ' + d.event.name + (d.event.date ? ' on ' + d.event.date : '') : ''}.`,
    `Total: *${fmt(t.total, d.currency)}*`, d.type !== 'invoice' && t.deposit ? `Deposit to confirm: ${fmt(t.deposit, d.currency)}` : '', t.paid > 0 ? `Paid: ${fmt(t.paid, d.currency)} · Balance: *${fmt(t.balance, d.currency)}*` : '',
    d.due_date && d.type !== 'quote' ? `Please pay by ${d.due_date}.` : '', d.valid_until && d.type === 'quote' ? `Valid until ${d.valid_until}.` : '', '',
    `Orange Money merchant ${b.om} · MTN MoMo ${b.momo}`, '', b.key === 'bailey' ? 'Bailey Caters — Great Food, Good People.' : 'Thank you!'].filter((x, i, a) => x || (a[i - 1] && i < a.length - 1)).join('\n');
  sendMenu({ title: TYPES[d.type] + ' ' + d.number, phone: d.customer.phone, message: msg, makePdf: () => docPdf(d) });
};
export async function docPdf(d) {
  const t = docTotals(d), cur = d.currency, key = d.brand === 'bailey' ? 'bailey' : 'cg', r = M.rate();
  const f = v => (cur === 'LRD' ? 'L$' + Math.round(v).toLocaleString('en-US') : '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const P = await K.newDoc(key, TYPES[d.type], [['Number', d.number], ['Date', d.doc_date], d.type === 'quote' && d.valid_until ? ['Valid until', d.valid_until] : null,
    d.type !== 'quote' && d.due_date ? ['Payment due', d.due_date] : null, d.from_number ? ['Reference', d.from_number] : null].filter(Boolean));
  const lk = P.lk;
  // client and event, side by side
  const cl = [d.customer.name, d.customer.org, d.customer.address, d.customer.phone, d.customer.email].filter(Boolean);
  const ev = [d.event.name, d.event.date && 'Date: ' + d.event.date + (d.event.time ? ', ' + d.event.time : ''), d.event.place && 'Venue: ' + d.event.place, d.event.guests && 'Guests: ' + d.event.guests].filter(Boolean);
  const boxH = 9 + Math.max(cl.length, ev.length, 1) * 4.8;
  P.setFillColor(...lk.soft); P.setDrawColor(...lk.line); P.roundedRect(K.L, P.y, ev.length ? 88 : K.R - K.L, boxH, 2, 2, 'FD');
  if (ev.length) P.roundedRect(K.L + 92, P.y, K.R - K.L - 92, boxH, 2, 2, 'FD');
  P.setFont('helvetica', 'bold'); P.setFontSize(7.8); P.setTextColor(...lk.accent); P.text(d.type === 'quote' ? 'PREPARED FOR' : 'BILL TO', K.L + 4, P.y + 5); if (ev.length) P.text('EVENT', K.L + 96, P.y + 5);
  P.setFontSize(10); P.setTextColor(...lk.ink); P.text(cl[0] || '', K.L + 4, P.y + 10); P.setFont('helvetica', 'normal'); P.setFontSize(9); P.text(cl.slice(1), K.L + 4, P.y + 14.8);
  if (ev.length) { P.setFont('helvetica', 'bold'); P.setFontSize(10); P.text(ev[0], K.L + 96, P.y + 10); P.setFont('helvetica', 'normal'); P.setFontSize(9); P.text(ev.slice(1), K.L + 96, P.y + 14.8); }
  P.y += boxH + 8;
  K.table(P, [{ h: 'Description', w: 98 }, { h: 'Qty', w: 18, a: 'right' }, { h: 'Unit price', w: 32, a: 'right' }, { h: 'Amount', w: 32, a: 'right' }],
    d.lines.map(l => [l.desc || '', l.qty, f(l.price), f(l.qty * l.price)]));
  // totals block
  const rows = [['Subtotal', f(t.sub)], t.disc ? ['Discount ' + d.discount_pct + '%', '-' + f(t.disc)] : null, t.svc ? ['Service ' + d.service_pct + '%', f(t.svc)] : null, t.tax ? ['Tax ' + d.tax_pct + '%', f(t.tax)] : null].filter(Boolean);
  K.need(P, 30 + rows.length * 6);
  const bx = 112;
  rows.forEach(([k, v]) => { P.setFont('helvetica', 'normal'); P.setFontSize(9.5); P.setTextColor(90); P.text(k, bx + 3, P.y); P.setTextColor(...lk.ink); P.text(v, K.R - 3, P.y, { align: 'right' }); P.y += 5.5; });
  P.setFillColor(...lk.band); P.roundedRect(bx, P.y - 1, K.R - bx, cur === 'USD' ? 17 : 12, 2, 2, 'F');
  P.setTextColor(...lk.accent2); P.setFont('helvetica', 'bold'); P.setFontSize(9); P.text('TOTAL', bx + 4, P.y + 5);
  P.setFontSize(15); P.setTextColor(255); P.text(f(t.total), K.R - 4, P.y + 6.5, { align: 'right' });
  if (cur === 'USD') { P.setFontSize(8.5); P.setTextColor(222, 214, 200); P.text('= L$' + Math.round(t.total * r).toLocaleString('en-US') + ' at L$' + r + '/$', K.R - 4, P.y + 12.5, { align: 'right' }); }
  P.y += cur === 'USD' ? 21 : 16;
  const extra = [d.type !== 'invoice' && t.deposit ? ['Deposit to confirm (' + d.deposit_pct + '%)', f(t.deposit)] : null, t.paid > 0 ? ['Paid so far', '-' + f(t.paid)] : null, t.paid > 0 ? ['BALANCE DUE', f(t.balance)] : null].filter(Boolean);
  extra.forEach(([k, v], i) => { const b = i === extra.length - 1 && t.paid > 0; P.setFont('helvetica', b ? 'bold' : 'normal'); P.setFontSize(b ? 11 : 9.5); P.setTextColor(...(b ? lk.accent : lk.ink)); P.text(k, bx + 3, P.y); P.text(v, K.R - 3, P.y, { align: 'right' }); P.y += 6; });
  if (extra.length) P.y += 3;
  if (t.pays.length) { K.heading(P, 'Payments received'); K.table(P, [{ h: 'Date', w: 30 }, { h: 'Method', w: 50 }, { h: 'Reference', w: 60 }, { h: 'Amount', w: 40, a: 'right' }], t.pays.map(p => [p.received_at.slice(0, 10), p.method, p.ref || '', money(p.amount, p.currency)])); }
  if (d.notes) { K.heading(P, 'Notes'); P.setFont('helvetica', 'normal'); P.setFontSize(9.5); P.setTextColor(...lk.ink); const n = P.splitTextToSize(d.notes, K.R - K.L - 6); K.need(P, n.length * 4.6); P.text(n, K.L + 4, P.y); P.y += n.length * 4.6 + 5; }
  const how = ['Cash in US$ or L$', lk.om ? `Orange Money merchant ${lk.om}  (L$ *144*253#  ·  US$ *144*164#)` : '', lk.momo ? `MTN MoMo merchant ${lk.momo}  (*156*3#)` : '', lk.bank ? 'Bank: ' + lk.bank : ''].filter(Boolean);
  K.heading(P, 'How to pay'); P.setFont('helvetica', 'normal'); P.setFontSize(9.5); P.setTextColor(...lk.ink); K.need(P, how.length * 5); P.text(how, K.L + 4, P.y); P.y += how.length * 5 + 4;
  if (d.terms) { K.heading(P, 'Terms'); P.setFont('helvetica', 'normal'); P.setFontSize(9); P.setTextColor(90); const n = P.splitTextToSize(d.terms, K.R - K.L - 6); K.need(P, n.length * 4.4); P.text(n, K.L + 4, P.y); P.y += n.length * 4.4 + 4; }
  if (d.type !== 'invoice') K.signatures(P, ['For ' + lk.name, 'Client acceptance (name, signature, date)']);
  if (d.type === 'invoice' && t.balance <= 0.004 && t.paid > 0) K.stamp(P, 'PAID', [17, 134, 90], 150, 120);
  if (d.status === 'Cancelled') K.stamp(P, 'CANCELLED', [190, 40, 20], 110, 140);
  K.finish(P, 'Thank you for choosing ' + lk.name + '.' + (lk.key === 'bailey' ? '  Great Food · Good People.' : ''));
  await saveBlob(P.output('blob'), `${TYPES[d.type]} ${d.number} ${d.customer.name || d.customer.org || ''}.pdf`.replace(/[\/\\:*?"<>|]/g, '-'), 'application/pdf');
}

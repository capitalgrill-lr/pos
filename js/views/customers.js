// Customer records: regulars, companies and catering clients — visits, spending, points, what they owe.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, money, toast, dtm } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, ask } from '../ui.js';
import { docTotals } from './docs.js';
import { accountOf } from './shifts.js';

const norm = p => String(p || '').replace(/\D/g, '').slice(-8);
export const custLabel = c => c.name + (c.phone ? ' · ' + c.phone : '') + (c.org ? ' · ' + c.org : '');

// Find a customer by phone (or exact name), or create one.
export function findOrCreate({ name, phone, org, email, address } = {}) {
  name = (name || '').trim(); phone = (phone || '').trim();
  if (!name && !org) return null;
  let c = phone ? S.all('customers', x => norm(x.phone) && norm(x.phone) === norm(phone))[0] : null;
  if (!c && name) c = S.all('customers', x => x.name.toLowerCase() === name.toLowerCase() && (!phone || !x.phone))[0];
  if (c) {
    let ch = false;
    for (const [k, v] of Object.entries({ phone, org, email, address })) if (v && !c[k]) { c[k] = v; ch = true; }
    if (ch) S.save('customers', c);
    return c;
  }
  return S.save('customers', { name: name || org, phone: phone || null, org: org || null, email: email || null, address: address || null, points: 0 });
}
export function fromLabel(text) {
  text = (text || '').trim(); if (!text) return null;
  return S.all('customers', c => custLabel(c) === text)[0] || findOrCreate({ name: text.split(' · ')[0], phone: text.split(' · ')[1] });
}
export const custDatalist = id => `<datalist id="${id}">${S.all('customers').sort((a, b) => a.name.localeCompare(b.name)).map(c => `<option value="${esc(custLabel(c))}">`).join('')}</datalist>`;

// 1 point for every US$1 spent on a paid bill linked to a customer.
// Points paid with are not earned on, and are given back if the sale is voided.
export function addPoints(order, sign) {
  if (!order.customer_id) return;
  const c = S.get('customers', order.customer_id); if (!c) return;
  const pp = S.all('payments', p => p.order_id === order.id && p.method === 'Loyalty points');
  const used = pp.reduce((a, p) => a + (parseInt(p.ref) || 0), 0), usedUsd = pp.reduce((a, p) => a + Number(p.amount), 0);
  const earn = Math.floor(Math.max(0, (Number(order.total_usd) || 0) - usedUsd));
  c.points = Math.max(0, (Number(c.points) || 0) + sign * (earn - used)); S.save('customers', c);
}

function stats(c) {
  const orders = S.all('orders', o => o.customer_id === c.id && o.status === 'paid');
  const docs = S.all('documents', d => d.status !== 'Cancelled' && (d.customer_id === c.id || (c.phone && norm(d.customer.phone) === norm(c.phone))));
  const r = M.rate();
  let owed = docs.filter(d => d.type === 'invoice').reduce((a, d) => { const t = docTotals(d); return a + (d.currency === 'LRD' ? t.balance / r : t.balance); }, 0);
  const acc = accountOf(c).bal; if (acc > 0.004) owed += acc;
  const openBills = S.all('orders', o => o.customer_id === c.id && o.status === 'open');
  return { orders, docs, owed, openBills, spent: orders.reduce((a, o) => a + Number(o.total_usd || 0), 0), last: orders.map(o => o.closed_at).sort().pop() };
}

let q = '', sortBy = 'name';
export function vCustomers() {
  const all = S.all('customers');
  const rows = all.filter(c => !q || custLabel(c).toLowerCase().includes(q.toLowerCase())).map(c => [c, stats(c)]);
  rows.sort((a, b) => sortBy === 'spent' ? b[1].spent - a[1].spent : sortBy === 'owes' ? b[1].owed - a[1].owed : a[0].name.localeCompare(b[0].name));
  const owing = rows.filter(r => r[1].owed > 0.01).length;
  return `<div class="page-h"><div><h1>Customers</h1><span class="mut small">${all.length} customers${owing ? ' · ' + owing + ' owe money' : ''}</span></div><button class="btn pri" data-act="cu_edit" data-id="">+ Customer</button></div>
    <div class="row" style="margin-bottom:10px"><input placeholder="Search name, phone or company" value="${esc(q)}" data-in="cu_q"></div>
    <div class="chips" style="margin-bottom:12px">${[['name', 'A–Z'], ['spent', 'Best customers'], ['owes', 'Who owes']].map(([k, l]) => `<button class="chip${sortBy === k ? ' on' : ''}" data-act="cu_sort" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="list">${rows.slice(0, 300).map(([c, s]) => `<button class="li" data-act="cu_open" data-id="${c.id}"><div class="grow"><b>${esc(c.name)}</b>${c.org ? ' <span class="mut small">' + esc(c.org) + '</span>' : ''}${c.blocked ? ' <span class="tag red">blocked</span>' : ''}${s.owed > 0.01 ? ` <span class="tag red">owes ${usd(s.owed)}</span>` : ''}<br>
      <span class="mut small">${esc(c.phone || 'no phone')} · ${s.orders.length} visit(s) · ${Number(c.points) || 0} points${s.last ? ' · last ' + dtm(s.last) : ''}</span></div><b class="num">${usd(s.spent)}</b></button>`).join('') || '<p class="empty">No customers yet. They are added here, from bills (More → Customer) and from catering documents.</p>'}</div>`;
}
inputs.cu_q = el => { q = el.value; render(); };
acts.cu_sort = el => { sortBy = el.dataset.v; render(); };

acts.cu_edit = el => {
  const c = el.dataset.id ? S.get('customers', el.dataset.id) : null;
  openModal(`${mhead(c ? 'Edit ' + esc(c.name) : 'New customer')}
    <div class="grid2">${[['name', 'Name'], ['phone', 'Phone'], ['org', 'Company / organisation'], ['email', 'Email'], ['address', 'Address']].map(([k, l]) => `<label class="f">${l}<input id="cu-${k}" value="${esc(c ? c[k] || '' : '')}" ${k === 'name' ? 'autofocus' : ''}></label>`).join('')}
    <label class="f">Credit limit US$ (can take on account up to)<input id="cu-credit" type="number" value="${c && c.credit_limit != null ? c.credit_limit : ''}"></label></div>
    <label class="f">Notes (likes, allergies, birthday…)<textarea id="cu-notes" rows="2">${esc(c ? c.notes || '' : '')}</textarea></label>
    <button class="btn pri block" data-act="cu_save" data-id="${c ? c.id : ''}">Save</button>`);
};
acts.cu_save = el => {
  const c = el.dataset.id ? S.get('customers', el.dataset.id) : null, g = k => $('#cu-' + k).value.trim();
  if (!g('name')) return toast('Enter the name');
  if (g('phone') && S.all('customers', x => x.id !== (c && c.id) && norm(x.phone) && norm(x.phone) === norm(g('phone'))).length) return toast('Another customer has this phone number');
  const row = S.save('customers', Object.assign(c || { points: 0 }, { name: g('name'), phone: g('phone') || null, org: g('org') || null, email: g('email') || null, address: g('address') || null, notes: g('notes') || null, credit_limit: g('credit') === '' ? null : Number(g('credit')) }));
  M.log(c ? 'Changed a customer' : 'Added a customer', row.name);
  closeModal(); render();
};
acts.cu_open = el => {
  const c = S.get('customers', el.dataset.id), s = stats(c);
  openModal(`${mhead(esc(c.name))}
    <div class="info">${[c.org, c.phone, c.email, c.address].filter(Boolean).map(esc).join('<br>') || 'No contact details'}${c.notes ? '<br><i>' + esc(c.notes) + '</i>' : ''}</div>
    <div class="cards3" style="margin-bottom:12px"><div class="card"><small class="mut">Spent</small><div class="big num">${usd(s.spent)}</div></div><div class="card"><small class="mut">Points</small><div class="big num">${Number(c.points) || 0}</div></div><div class="card"><small class="mut">Owes</small><div class="big num" style="${s.owed > 0.01 ? 'color:var(--flame-d)' : ''}">${usd(s.owed)}</div></div></div>
    ${s.docs.length ? `<h3>Quotations & invoices</h3><table><tbody>${s.docs.map(d => { const t = docTotals(d); return `<tr><td>${esc(d.number)} · ${esc(d.doc_date)}<br><span class="mut small">${esc(d.type)} · ${esc(d.status)}</span></td><td class="n">${money(t.total, d.currency)}${d.type === 'invoice' && t.balance > 0 ? `<br><span class="small" style="color:var(--flame-d)">owes ${money(t.balance, d.currency)}</span>` : ''}</td></tr>`; }).join('')}</tbody></table>` : ''}
    <h3 style="margin-top:12px">Visits</h3><table><tbody>${s.orders.sort((a, b) => b.closed_at.localeCompare(a.closed_at)).slice(0, 20).map(o => `<tr><td>${dtm(o.closed_at)}<br><span class="mut small">${esc(o.number)} · ${esc(o.table_label || '')}</span></td><td class="n">${usd(o.total_usd)}</td></tr>`).join('') || '<tr><td class="mut">No paid bills linked yet</td></tr>'}</tbody></table>
    <div class="row" style="margin-top:12px"><button class="btn" data-act="cu_edit" data-id="${c.id}">Edit details</button>${c.phone ? `<button class="btn ${c.blocked ? 'go' : 'danger'}" data-act="cu_block" data-id="${c.id}">${c.blocked ? 'Unblock online orders' : 'Block online orders'}</button>` : ''}</div>
    ${c.blocked ? '<div class="warnbox" style="margin-top:10px">This number cannot place online orders.</div>' : ''}`, { wide: true });
};
acts.cu_block = async el => {
  const c = S.get('customers', el.dataset.id), on = !c.blocked;
  if (on && !(await ask('Block ' + esc(c.name) + '?', 'Online orders from ' + esc(c.phone) + ' will be refused. They can still order in person.', 'Block', true))) return;
  c.blocked = on; S.save('customers', c); M.log(on ? 'Blocked a number from online orders' : 'Unblocked a number', c.name + ' · ' + c.phone); closeModal(); render();
};

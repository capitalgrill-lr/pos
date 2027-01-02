// Bills: everything still open, and today's paid and cancelled sales.
import * as S from '../store.js';
import * as M from '../model.js';
import { esc, usd, lrd, money, tm, ago, dayKey } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, patch } from '../ui.js';
import { $, nowIso, toast } from '../util.js';
import { openOrder } from './order.js';
import { showReceipt } from './pay.js';

let tab = 'open';
export function vOrders() {
  const st = M.settings(), today = M.today();
  const open = S.all('orders', o => o.status === 'open').sort((a, b) => a.opened_at.localeCompare(b.opened_at));
  const day = S.all('orders', o => o.status !== 'open' && o.closed_at && dayKey(o.closed_at, st.dayEnd) === today).sort((a, b) => b.closed_at.localeCompare(a.closed_at));
  const paid = day.filter(o => o.status === 'paid'), voided = day.filter(o => o.status === 'void');
  const pays = S.all('payments', p => !p.void && !p.old && M.isMoney(p) && dayKey(p.received_at, st.dayEnd) === today);
  const inU = pays.filter(p => p.currency === 'USD').reduce((a, p) => a + Number(p.amount), 0);
  const inL = pays.filter(p => p.currency === 'LRD').reduce((a, p) => a + Number(p.amount), 0);
  const methods = o => [...new Set(S.all('payments', p => p.order_id === o.id && !p.void).map(p => p.method))].join(' + ');
  const list = tab === 'open' ? open : tab === 'paid' ? paid : voided;
  const cls = o => o.status === 'paid' ? 'b-paid' : o.status === 'void' ? 'b-void' : o.status === 'invoiced' ? 'b-inv' : (Date.now() - new Date(o.opened_at)) > 2 * 36e5 ? 'b-late' : 'b-open';
  return `<div class="page-h"><div><h1>Bills</h1><span class="tag green">Today: ${usd(inU)} + ${lrd(inL)} received</span></div><div class="row" style="flex:none;gap:8px">${A.user.role !== 'server' ? '<button class="btn" data-act="ol_old">+ Old bill</button>' : ''}</div></div>
    <div class="chips" style="margin-bottom:14px">${[['open', 'Open (' + open.length + ')'], ['paid', 'Paid today (' + paid.length + ')'], ['void', 'Cancelled today (' + voided.length + ')']].map(([k, l]) => `<button class="chip${tab === k ? ' on' : ''}" data-act="ol_tab" data-v="${k}">${l}</button>`).join('')}</div>
    <input class="search" type="search" placeholder="🔍 Find any bill: number, name, table or server (last 60 days)" value="${esc(oq)}" data-in="ol_q" autocomplete="off" style="margin-bottom:12px">
    <div id="ol-res">${oq ? searchRes(oq, cls, methods) : ''}</div>
    <div class="list" ${oq ? 'style="display:none"' : ''}>${list.length ? list.map(o => `<button class="li ${cls(o)}" data-act=""${tab === 'open' ? 'ol_open' : 'ol_rcpt'}" data-id="${o.id}">
      <div class="grow"><b>${esc(o.table_label || 'Bill')}</b> <span class="mut small">${esc(o.number)}</span><br>
      <span class="mut small">${tab === 'open' ? 'Open ' + ago(o.opened_at) : tm(o.closed_at) + (methods(o) ? ' · ' + esc(methods(o)) : '')}${o.server_name ? ' · ' + esc(o.server_name) : ''}${o.void_reason ? ' · ' + esc(o.void_reason) : ''}</span></div>
      <b class="num">${usd(o.total_usd)}</b></button>`).join('') : `<p class="empty">${tab === 'open' ? 'No open bills.' : 'Nothing yet today.'}</p>`}</div>`;
}
acts.ol_tab = el => { tab = el.dataset.v; render(); };
let oq = '';
function searchRes(q, cls, methods) {
  q = q.trim().toLowerCase(); const from = new Date(Date.now() - 60 * 864e5).toISOString();
  const L = S.all('orders', o => (o.opened_at || '') >= from && [o.number, o.table_label, o.server_name, o.customer_id && (S.get('customers', o.customer_id) || {}).name].join(' ').toLowerCase().includes(q))
    .sort((a, b) => String(b.closed_at || b.opened_at).localeCompare(String(a.closed_at || a.opened_at))).slice(0, 40);
  return `<div class="list">${L.map(o => `<button class="li ${cls(o)}" data-act="${o.status === 'open' ? 'ol_open' : 'ol_rcpt'}" data-id="${o.id}"><div class="grow"><b>${esc(o.table_label || 'Bill')}</b> <span class="mut small">${esc(o.number)}</span> <span class="tag">${o.status === 'paid' ? 'paid' : o.status === 'void' ? 'cancelled' : o.status === 'invoiced' ? 'on invoice' : 'open'}</span><br><span class="mut small">${new Date(o.closed_at || o.opened_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${methods(o) ? ' · ' + esc(methods(o)) : ''}${o.server_name ? ' · ' + esc(o.server_name) : ''}</span></div><b class="num">${usd(o.total_usd)}</b></button>`).join('') || '<p class="empty">No bill found.</p>'}</div>`;
}
inputs.ol_q = el => { oq = el.value; render(); };
acts.ol_open = el => openOrder(el.dataset.id);
acts.ol_rcpt = el => showReceipt(el.dataset.id);

// Bills from before this system: a straight amount the customer still owes.
acts.ol_old = () => openModal(`${mhead('Old bill (before this system)')}
  <p class="mut" style="margin-top:0">A customer who still owes from before. It becomes an open bill: you can add items to it and take payment as usual.</p>
  <div class="grid2"><label class="f">Customer name<input id="ob-n" autofocus></label><label class="f">What it was for (optional)<input id="ob-w" placeholder="Drinks on 12 Nov"></label>
  <label class="f">Currency<select id="ob-c"><option value="USD">US$</option><option value="LRD">L$</option></select></label><label class="f">Amount owed<input id="ob-a" type="number" inputmode="decimal"></label></div>
  <button class="btn pri block lg" data-act="ol_oldgo">Add old bill</button>`);
acts.ol_oldgo = () => {
  const n = $('#ob-n').value.trim(), a = parseFloat($('#ob-a').value), c = $('#ob-c').value;
  if (!n) return toast('Enter the customer name');
  if (!(a > 0)) return toast('Enter the amount');
  const o = S.save('orders', { number: M.nextNumber(), status: 'open', table_label: n + ' (old bill)', place: 'Restaurant', server_name: '', discount_pct: 0, service_pct: 0, tax_pct: 0, rate: M.rate(), total_usd: 0, total_lrd: 0, opened_at: nowIso(), old: true });
  S.save('order_items', { order_id: o.id, name: 'Old bill' + ($('#ob-w').value.trim() ? ' · ' + $('#ob-w').value.trim() : ''), qty: 1, price: a, currency: c, area: 'Food', station: 'none', options: [], sent_qty: 1, void: false });
  M.refreshTotals(o); M.log('Added an old bill', o.number + ' · ' + n + ' · ' + money(a, c));
  closeModal(); toast('Old bill added for ' + n); tab = 'open'; render();
};

// Bills: everything still open, and today's paid and cancelled sales.
import * as S from '../store.js';
import * as M from '../model.js';
import { esc, usd, lrd, money, tm, ago, dayKey } from '../util.js';
import { A, acts, render } from '../ui.js';
import { openOrder } from './order.js';
import { showReceipt } from './pay.js';

let tab = 'open';
export function vOrders() {
  const st = M.settings(), today = M.today();
  const open = S.all('orders', o => o.status === 'open').sort((a, b) => a.opened_at.localeCompare(b.opened_at));
  const day = S.all('orders', o => o.status !== 'open' && o.closed_at && dayKey(o.closed_at, st.dayEnd) === today).sort((a, b) => b.closed_at.localeCompare(a.closed_at));
  const paid = day.filter(o => o.status === 'paid'), voided = day.filter(o => o.status === 'void');
  const pays = S.all('payments', p => !p.void && dayKey(p.received_at, st.dayEnd) === today);
  const inU = pays.filter(p => p.currency === 'USD').reduce((a, p) => a + Number(p.amount), 0);
  const inL = pays.filter(p => p.currency === 'LRD').reduce((a, p) => a + Number(p.amount), 0);
  const methods = o => [...new Set(S.all('payments', p => p.order_id === o.id && !p.void).map(p => p.method))].join(' + ');
  const list = tab === 'open' ? open : tab === 'paid' ? paid : voided;
  return `<div class="page-h"><h1>Bills</h1><div class="row" style="flex:none;gap:8px"><span class="tag green">Today: ${usd(inU)} + ${lrd(inL)} received</span></div></div>
    <div class="chips" style="margin-bottom:14px">${[['open', 'Open (' + open.length + ')'], ['paid', 'Paid today (' + paid.length + ')'], ['void', 'Cancelled today (' + voided.length + ')']].map(([k, l]) => `<button class="chip${tab === k ? ' on' : ''}" data-act="ol_tab" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="list">${list.length ? list.map(o => `<button class="li" data-act="${tab === 'open' ? 'ol_open' : 'ol_rcpt'}" data-id="${o.id}">
      <div class="grow"><b>${esc(o.table_label || 'Bill')}</b> <span class="mut small">${esc(o.number)}</span><br>
      <span class="mut small">${tab === 'open' ? 'Open ' + ago(o.opened_at) : tm(o.closed_at) + (methods(o) ? ' · ' + esc(methods(o)) : '')}${o.server_name ? ' · ' + esc(o.server_name) : ''}${o.void_reason ? ' · ' + esc(o.void_reason) : ''}</span></div>
      <b class="num">${usd(o.total_usd)}</b></button>`).join('') : `<p class="empty">${tab === 'open' ? 'No open bills.' : 'Nothing yet today.'}</p>`}</div>`;
}
acts.ol_tab = el => { tab = el.dataset.v; render(); };
acts.ol_open = el => openOrder(el.dataset.id);
acts.ol_rcpt = el => showReceipt(el.dataset.id);

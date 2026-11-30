// Kitchen and bar screens: orders arrive live from the tills and servers' phones.
import * as S from '../store.js';
import { esc, ago, mins, nowIso, toast } from '../util.js';
import { A, acts, render } from '../ui.js';

let station = '';
export function vKitchen() {
  const mine = A.user.role === 'kitchen' ? 'kitchen' : A.user.role === 'bar' ? 'bar' : station;
  const all = S.all('kitchen_tickets', k => k.status !== 'served' && (!mine || k.station === mine));
  const col = (st, title, btn, next) => {
    const L = all.filter(k => k.status === st).sort((a, b) => a.created_at.localeCompare(b.created_at));
    return `<section class="kcol"><h3>${title}<span class="tag">${L.length}</span></h3>${L.length ? L.map(k => {
      const m = mins(k.created_at);
      return `<div class="kt${k.cancel ? ' late' : st === 'ready' ? ' rdy' : m >= 20 ? ' late' : ''}">${k.cancel ? '<div class="tag red" style="margin-bottom:6px">CANCELLED ITEM</div>' : ''}<div class="row" style="justify-content:space-between"><b style="flex:none">${esc(k.table_label || '')} · ${esc(k.number)}</b><span class="tag ${k.station === 'bar' ? 'blue' : 'gold'}" style="flex:none">${k.station === 'bar' ? 'Bar' : 'Kitchen'}</span></div>
        <div class="mut small">${esc(k.server_name || '')} · ${ago(k.created_at)}</div>
        <ul>${(k.items || []).map(i => `<li>${i.qty} × ${esc(i.name)}${i.note ? `<br><small style="color:var(--flame-d)">${esc(i.note)}</small>` : ''}</li>`).join('')}</ul>
        ${k.note ? `<div class="note">${esc(k.note)}</div>` : ''}
        ${k.cancel ? `<button class="btn block" data-act="kt_move" data-id="${k.id}" data-v="served">Seen ✓</button>` : `<button class="btn ${st === 'ready' ? '' : 'go'} block" data-act="kt_move" data-id="${k.id}" data-v="${next}">${btn}</button>`}</div>`;
    }).join('') : '<p class="empty">Nothing here</p>'}</section>`;
  };
  return `<div class="page-h"><h1>${mine === 'bar' ? 'Bar orders' : mine === 'kitchen' ? 'Kitchen orders' : 'Kitchen & bar'}</h1>
    ${A.user.role === 'kitchen' || A.user.role === 'bar' ? '' : `<div class="chips">${[['', 'All'], ['kitchen', 'Kitchen'], ['bar', 'Bar']].map(([v, l]) => `<button class="chip${station === v ? ' on' : ''}" data-act="kt_st" data-v="${v}">${l}</button>`).join('')}</div>`}</div>
    <div class="kcols">${col('new', 'New', 'Start preparing', 'cooking')}${col('cooking', 'Preparing', 'Ready ✓', 'ready')}${col('ready', 'Ready to serve', 'Served', 'served')}</div>
    <p class="mut small">Orders waiting 20 minutes or more turn red.</p>`;
}
acts.kt_st = el => { station = el.dataset.v; render(); };
acts.kt_move = el => {
  const k = S.get('kitchen_tickets', el.dataset.id); if (!k) return;
  k.status = el.dataset.v; k.times = { ...(k.times || {}), [k.status]: nowIso() };
  S.save('kitchen_tickets', k);
  if (k.status === 'ready') toast(k.table_label + ' is ready');
  render();
};

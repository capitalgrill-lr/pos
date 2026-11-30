// The floor: every table with its open bill, plus walk-in and room bills.
import * as S from '../store.js';
import * as M from '../model.js';
import { esc, usd, lrd, ago, mins } from '../util.js';
import { A, acts, render, openModal, closeModal, mhead } from '../ui.js';
import { openOrder } from './order.js';

const openOrders = () => S.all('orders', o => o.status === 'open');

export function vTables() {
  const ai = a => { const i = M.PLACES.indexOf(a); return i < 0 ? 99 : i; };
  const tables = S.all('floor_tables').sort((a, b) => ai(a.area) - ai(b.area) || (a.area + a.name).localeCompare(b.area + b.name, undefined, { numeric: true }));
  const open = openOrders();
  const byTable = new Map(open.filter(o => o.table_id).map(o => [o.table_id, o]));
  const places = ['All', ...new Set(tables.map(t => t.area))];
  const shown = A.place === 'All' ? tables : tables.filter(t => t.area === A.place);
  const areas = [...new Set(shown.map(t => t.area))];
  const loose = open.filter(o => !o.table_id || !tables.some(t => t.id === o.table_id));
  const card = (o, label, sub, id) => {
    if (!o) return `<button class="tbl" data-act="tb_open" data-id="${id}"><b>${esc(label)}</b><span class="meta">${esc(sub)} · free</span></button>`;
    const late = mins(o.opened_at) > 120;
    return `<button class="tbl busy${late ? ' late' : ''}" data-act="tb_order" data-id="${o.id}"><b>${esc(label)}</b>
      <span><span class="amt num">${usd(o.total_usd)}</span><br><span class="meta">${esc(o.server_name || '—')} · ${ago(o.opened_at)}</span></span></button>`;
  };
  const busyN = open.length, owed = open.reduce((a, o) => a + Number(o.total_usd || 0), 0);
  return `<div class="page-h"><div><h1>Tables</h1><span class="mut small">${busyN} open bill${busyN === 1 ? '' : 's'} · ${usd(owed)} on the floor</span></div>
    <div class="row" style="flex:none"><button class="btn" data-act="tb_walkin">+ Walk-in / takeaway</button></div></div>
    <div class="chips">${places.map(p => `<button class="chip${A.place === p ? ' on' : ''}" data-act="tb_place" data-v="${esc(p)}">${esc(p)}</button>`).join('')}</div>
    ${loose.length ? `<div class="area-h"><h3>Walk-in, takeaway and other bills</h3><span class="tag">${loose.length}</span></div><div class="tgrid">${loose.map(o => card(o, o.table_label || o.number)).join('')}</div>` : ''}
    ${areas.map(a => `<div class="area-h"><h3>${esc(a)}</h3><span class="tag">${shown.filter(t => t.area === a && byTable.has(t.id)).length} busy</span></div>
      <div class="tgrid">${shown.filter(t => t.area === a).map(t => card(byTable.get(t.id), t.name, t.seats + ' seats', t.id)).join('')}</div>`).join('')}
    ${!tables.length ? '<p class="empty">No tables yet. Add them in Settings → Tables.</p>' : ''}`;
}

acts.tb_place = el => { A.place = el.dataset.v; render(); };
acts.tb_order = el => openOrder(el.dataset.id);
acts.tb_open = el => { const t = S.get('floor_tables', el.dataset.id); if (t) openOrder(null, { table_id: t.id, table_label: t.name, place: t.area }); };
acts.tb_walkin = () => {
  openModal(`${mhead('New walk-in or takeaway')}
    <label class="f">Name on the bill<input id="wk-name" placeholder="Mr. Kollie, Takeaway 3, Room 2…" autofocus data-enter="tb_walkgo"></label>
    <label class="f">Where<select id="wk-place">${M.PLACES.map(p => `<option>${p}</option>`).join('')}</select></label>
    <button class="btn pri block" data-act="tb_walkgo">Start order</button>`);
};
acts.tb_walkgo = () => {
  const n = document.getElementById('wk-name').value.trim() || 'Walk-in', p = document.getElementById('wk-place').value;
  closeModal(); openOrder(null, { table_id: null, table_label: n, place: p });
};

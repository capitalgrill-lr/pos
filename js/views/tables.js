// The floor: every table with its open bill, plus walk-in and room bills.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, ago, mins, tm, dtm, toast } from '../util.js';
import { A, acts, render, openModal, closeModal, mhead } from '../ui.js';
import { openOrder } from './order.js';
import './deposits.js';
import { showReceipt } from './pay.js';
import { myShift } from './shifts.js';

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
  const upcoming = bookings(), soon = new Map(upcoming.filter(r => r.table_id && new Date(r.at) - Date.now() < 3 * 3600000).map(r => [r.table_id, r]));
  const todayN = upcoming.filter(r => new Date(r.at).toDateString() === new Date().toDateString()).length;
  const card = (o, label, sub, id) => {
    const bk = id && soon.get(id);
    if (!o) return `<button class="tbl${bk ? ' rsv' : ''}" data-act="tb_open" data-id="${id}"><b>${esc(label)}</b><span class="meta">${bk ? 'Booked ' + tm(bk.at) + ' · ' + esc(bk.name) : esc(sub) + ' · free'}</span></button>`;
    const late = mins(o.opened_at) > 120;
    return `<button class="tbl busy${late ? ' late' : ''}" data-act="tb_order" data-id="${o.id}"><b>${esc(label)}</b>
      <span><span class="amt num">${usd(o.total_usd)}</span><br><span class="meta">${o.server_name ? esc(o.server_name.split(' ')[0]) + ' · ' : ''}${ago(o.opened_at)}</span></span></button>`;
  };
  const busyN = open.length, owed = open.reduce((a, o) => a + Number(o.total_usd || 0), 0);
  return `<div class="page-h"><div><h1>Tables</h1><span class="mut small">${busyN} open bill${busyN === 1 ? '' : 's'} · ${usd(owed)} on the floor</span></div>
    <div class="row" style="flex:none;flex-wrap:wrap"><button class="btn" data-act="rv_list">Bookings${todayN ? ' (' + todayN + ' today)' : ''}</button><button class="btn" data-act="tb_mode">${mapMode ? 'List view' : 'Floor map'}</button><button class="btn" data-act="tb_walkin">+ Walk-in / takeaway</button>${['owner', 'manager', 'cashier'].includes(A.user.role) ? '<button class="btn" data-act="dp_new">+ Deposit</button>' : ''}${['owner', 'manager', 'cashier'].includes(A.user.role) && lastPaid() ? '<button class="btn" data-act="tb_last">🖨 Last receipt</button>' : ''}${M.isMgr(A.user) ? '<button class="btn" data-act="tq_print">🖨 Print table numbers</button>' : ''}</div></div>
    ${lateReminder()}
    <div class="chips">${places.map(p => `<button class="chip${A.place === p ? ' on' : ''}" data-act="tb_place" data-v="${esc(p)}">${esc(p)}</button>`).join('')}</div>
    ${loose.length ? `<div class="area-h"><h3>Walk-in, takeaway and other bills</h3><span class="tag">${loose.length}</span></div><div class="tgrid">${loose.map(o => card(o, o.table_label || o.number)).join('')}</div>` : ''}
    ${areas.map(a => `<div class="area-h"><h3>${esc(a)}</h3><span class="tag">${shown.filter(t => t.area === a && byTable.has(t.id)).length} busy</span>${mapMode && M.isMgr(A.user) ? `<button class="btn sm ${arranging ? 'go' : 'ghost'}" data-act="tb_arrange">${arranging ? 'Done arranging' : 'Arrange tables'}</button>` : ''}</div>
      ${mapMode ? floorMap(shown.filter(t => t.area === a), t => card(byTable.get(t.id), t.name, t.seats + ' seats', t.id)) : `<div class="tgrid">${shown.filter(t => t.area === a).map(t => card(byTable.get(t.id), t.name, t.seats + ' seats', t.id)).join('')}</div>`}`).join('')}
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


// ---------- floor map ----------
let mapMode = (() => { try { return localStorage.getItem('cgpos-map') === '1'; } catch (e) { return false; } })(), arranging = false;
acts.tb_mode = () => { mapMode = !mapMode; arranging = false; try { localStorage.setItem('cgpos-map', mapMode ? '1' : '0'); } catch (e) {} render(); };
acts.tb_arrange = () => { arranging = !arranging; if (!arranging) toast('Table positions saved'); render(); };
function floorMap(list, cardFn) {
  const placed = list.some(t => Number(t.y) > 0);
  const pos = list.map((t, i) => placed ? { x: Number(t.x), y: Number(t.y) } : { x: 3 + (i % 5) * 19.4, y: 4 + Math.floor(i / 5) * 30 });
  const rows = Math.max(1, ...pos.map(p => p.y + 26));
  return `<div class="fwrap"><div class="fmap${arranging ? ' arr' : ''}" style="height:${Math.max(260, rows * 4.2 + 30)}px">${list.map((t, i) => `<div class="mt${t.shape === 'round' ? ' round' : ''}" data-tid="${t.id}" style="left:${pos[i].x}%;top:${pos[i].y * 4.2}px">${cardFn(t)}</div>`).join('')}</div></div>`;
}
// Dragging tables while arranging (managers only).
let drag = null;
addEventListener('pointerdown', e => {
  if (!arranging) return;
  const el = e.target.closest('.fmap.arr .mt'); if (!el) return;
  e.preventDefault(); e.stopPropagation();
  const box = el.parentElement.getBoundingClientRect(), r = el.getBoundingClientRect();
  drag = { el, box, dx: e.clientX - r.left, dy: e.clientY - r.top };
  el.setPointerCapture(e.pointerId); el.classList.add('drag');
}, true);
addEventListener('pointermove', e => {
  if (!drag) return;
  const { el, box, dx, dy } = drag;
  const x = Math.min(Math.max(0, (e.clientX - box.left - dx) / box.width * 100), 100 - el.offsetWidth / box.width * 100);
  const y = Math.max(0, e.clientY - box.top - dy);
  el.style.left = x + '%'; el.style.top = y + 'px'; drag.x = x; drag.y = y;
});
addEventListener('pointerup', () => {
  if (!drag) return;
  const { el } = drag; el.classList.remove('drag');
  if (drag.x != null) {
    // save every table of this map, so the automatic layout becomes the saved one
    for (const n of el.parentElement.querySelectorAll('.mt')) {
      const t = S.get('floor_tables', n.dataset.tid); if (!t) continue;
      t.x = Math.round(parseFloat(n.style.left) * 10) / 10; t.y = Math.max(0.5, Math.round(parseFloat(n.style.top) / 4.2 * 10) / 10);
      S.save('floor_tables', t);
    }
  }
  drag = null;
});
addEventListener('click', e => { if (arranging && e.target.closest('.fmap.arr .mt')) { e.preventDefault(); e.stopPropagation(); } }, true);

// ---------- bookings (reservations) ----------
const bookings = () => S.all('reservations', r => r.status === 'booked' && r.kind !== 'room' && new Date(r.at) > Date.now() - 2 * 3600000).sort((a, b) => a.at.localeCompare(b.at));
acts.rv_list = () => {
  const L = bookings();
  openModal(`${mhead('Bookings')}<button class="btn pri block" style="margin-bottom:12px" data-act="rv_edit" data-id="">+ New booking</button>
    <div class="list">${L.map(r => { const t = r.table_id && S.get('floor_tables', r.table_id); return `<div class="li" style="flex-wrap:wrap"><div class="grow"><b>${esc(r.name)}</b> · ${r.guests || '?'} people${t ? ' · ' + esc(t.name) : ''}<br><span class="mut small">${dtm(r.at)}${r.phone ? ' · ' + esc(r.phone) : ''}${r.notes ? ' · ' + esc(r.notes) : ''}</span></div>
      <div class="row" style="flex:none;gap:6px"><button class="btn sm go" data-act="rv_arr" data-id="${r.id}">Arrived</button><button class="btn sm" data-act="rv_edit" data-id="${r.id}">Edit</button><button class="btn sm ghost" data-act="rv_st" data-id="${r.id}" data-v="no_show">No-show</button><button class="btn sm ghost" data-act="rv_st" data-id="${r.id}" data-v="cancelled">Cancel</button></div></div>`; }).join('') || '<p class="empty">No upcoming bookings.</p>'}</div>`, { wide: true });
};
acts.rv_edit = el => {
  const r = el.dataset.id ? S.get('reservations', el.dataset.id) : null;
  const tables = S.all('floor_tables').sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const loc = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
  const def = new Date(); def.setHours(19, 0, 0, 0); if (def < new Date()) def.setDate(def.getDate() + 1);
  openModal(`${mhead(r ? 'Edit booking' : 'New booking')}
    <div class="grid2"><label class="f">Name<input id="rv-n" value="${esc(r ? r.name : '')}" autofocus></label><label class="f">Phone<input id="rv-p" type="tel" value="${esc(r ? r.phone || '' : '')}"></label>
    <label class="f">Date and time<input id="rv-at" type="datetime-local" value="${loc(r ? r.at : def)}"></label><label class="f">People<input id="rv-g" type="number" min="1" value="${r ? r.guests || '' : 2}"></label>
    <label class="f">Table<select id="rv-t"><option value="">Any table</option>${tables.map(t => `<option value="${t.id}" ${r && r.table_id === t.id ? 'selected' : ''}>${esc(t.name)} (${esc(t.area)}, ${t.seats})</option>`).join('')}</select></label>
    <label class="f">Notes<input id="rv-no" value="${esc(r ? r.notes || '' : '')}" placeholder="Birthday, VIP, deposit paid…"></label></div>
    <button class="btn pri block" data-act="rv_save" data-id="${r ? r.id : ''}">Save booking</button>`);
};
acts.rv_save = el => {
  const r = el.dataset.id ? S.get('reservations', el.dataset.id) : null, n = $('#rv-n').value.trim(), at = $('#rv-at').value;
  if (!n) return toast('Enter the name'); if (!at) return toast('Pick the date and time');
  const row = S.save('reservations', Object.assign(r || { status: 'booked' }, { name: n, phone: $('#rv-p').value.trim() || null, at: new Date(at).toISOString(), guests: parseInt($('#rv-g').value) || null, table_id: $('#rv-t').value || null, notes: $('#rv-no').value.trim() || null }));
  M.log(r ? 'Changed a booking' : 'Took a booking', `${n} · ${dtm(row.at)} · ${row.guests || '?'} people`);
  toast('Booking saved'); render(); acts.rv_list();
};
acts.rv_st = el => { const r = S.get('reservations', el.dataset.id); r.status = el.dataset.v; S.save('reservations', r); M.log(r.status === 'no_show' ? 'Marked a booking no-show' : 'Cancelled a booking', r.name); render(); acts.rv_list(); };
acts.rv_arr = el => {
  const r = S.get('reservations', el.dataset.id); r.status = 'arrived'; S.save('reservations', r);
  const t = r.table_id && S.get('floor_tables', r.table_id);
  closeModal();
  if (t && !S.all('orders', o => o.status === 'open' && o.table_id === t.id).length) openOrder(null, { table_id: t.id, table_label: t.name, place: t.area });
  else { toast(r.name + ' arrived'); render(); }
};

const lastPaid = () => { const me = (S.meta.device || {}).code; const L = S.all('orders', o => o.status === 'paid' && o.closed_at).sort((a, b) => b.closed_at.localeCompare(a.closed_at)); return L.find(o => o.device === me) || L[0] || null; };
acts.tb_last = () => { const o = lastPaid(); if (o) showReceipt(o.id); };
// Late at night: remind the cashier to end the shift and count the drawer before going home.
export function lateReminder() {
  const u = A.user, h = new Date().getHours(), end = Number(M.settings().dayEnd) || 5;
  if (!u || !['owner', 'manager', 'cashier'].includes(u.role) || !(h >= 23 || h < end) || !myShift()) return '';
  const open = S.all('orders', o => o.status === 'open').length;
  return `<div class="warnbox" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px"><span>🌙 It's late, ${esc(u.name.split(' ')[0])}. Before you go home: ${open ? `close the <b>${open} open bill(s)</b>, ` : ''}end your shift and count the drawer.</span><button class="btn sm pri" data-act="tb_endshift">End my shift</button></div>`;
}
acts.tb_endshift = () => { const s = myShift(); if (s) acts.sh_close({ dataset: { id: s.id } }); };

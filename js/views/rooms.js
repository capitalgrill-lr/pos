// Guesthouse: rooms, check-in (hourly or daily, priced in L$ from the menu), extend, check-out.
// Each stay opens a bill, so room service food and drinks go on the same bill.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, lrd, money, nowIso, toast, tm, dtm, mins } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, ask } from '../ui.js';
import { openOrder } from './order.js';
import { openPay } from './pay.js';
import { readPhoto } from './idcard.js';

export const ROOM_TYPES = { Fan: 'Fan room', AC: 'AC room', Suite: 'AC suite' };
const MODES = { hour: 'hourly', day: 'daily' };

// Price comes from the Rooms menu ("Fan room · daily" etc.) so the owner changes it in Settings → Menu.
export function roomItem(type, mode) {
  const want = (ROOM_TYPES[type] || type).toLowerCase(), m = MODES[mode];
  return S.all('menu_items', i => i.area === 'Rooms' && i.name.toLowerCase().startsWith(want) && i.name.toLowerCase().includes(m))[0] || null;
}
const activeStay = roomId => S.all('stays', s => s.room_id === roomId && !s.checked_out_at)[0] || null;
const dueAt = (from, mode, qty) => new Date(new Date(from).getTime() + qty * (mode === 'hour' ? 3600000 : 86400000)).toISOString();

export function vRooms() {
  const rooms = S.all('rooms', r => r.active !== false).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const stays = rooms.map(r => activeStay(r.id)).filter(Boolean);
  const card = r => {
    const s = activeStay(r.id);
    const ph = (r.photos || [])[0];
    if (!s) return `<button class="tbl${ph ? ' rphoto' : ''}" data-act="rm_in" data-id="${r.id}" ${ph ? `style="background-image:linear-gradient(rgba(0,0,0,.05),rgba(0,0,0,.65)),url(${ph})"` : ''}><b>${esc(r.name)}</b><span class="meta">${esc(ROOM_TYPES[r.type] || r.type)} · free${(r.photos || []).length > 1 ? ' · 📷 ' + r.photos.length : ''}</span></button>`;
    const over = new Date(s.check_out_due) < new Date(), o = s.order_id && S.get('orders', s.order_id);
    return `<button class="tbl busy${over ? ' late' : ''}" data-act="rm_stay" data-id="${s.id}"><b>${esc(r.name)}</b>
      <span><span class="amt">${esc(s.guest_name)}</span><br><span class="meta">${over ? 'OVERDUE · ' : 'until '}${new Date(s.check_out_due).toDateString() === new Date().toDateString() ? tm(s.check_out_due) : dtm(s.check_out_due)}${o && o.status === 'paid' ? ' · paid' : ''}</span></span></button>`;
  };
  return `<div class="page-h"><div><h1>Rooms</h1><span class="mut small">${stays.length} of ${rooms.length} occupied${stays.filter(s => new Date(s.check_out_due) < new Date()).length ? ' · ' + stays.filter(s => new Date(s.check_out_due) < new Date()).length + ' overdue' : ''}</span></div>
    ${M.isMgr(A.user) ? '<button class="btn" data-act="rm_edit" data-id="">+ Add room</button>' : ''}</div>
    ${roomBookings()}
    ${rooms.length ? Object.keys(ROOM_TYPES).filter(t => rooms.some(r => r.type === t)).map(t => `<div class="area-h"><h3>${ROOM_TYPES[t]}s</h3><span class="mut small">${['hour', 'day'].map(m => { const i = roomItem(t, m); return i ? money(i.price, i.currency) + ' ' + (m === 'hour' ? '/hour' : '/day') : ''; }).filter(Boolean).join(' · ')}</span></div>
      <div class="tgrid">${rooms.filter(r => r.type === t).map(card).join('')}</div>`).join('')
      : `<p class="empty">No rooms yet.${M.isMgr(A.user) ? ' Tap “+ Add room” to add your guesthouse rooms.' : ' Ask a manager to add them.'}</p>`}
    ${M.isMgr(A.user) && rooms.length ? '<p class="mut small" style="margin-top:16px">Room prices come from Settings → Menu → Rooms. To rename a free room, tap it and choose “edit room”.</p>' : ''}`;
}

// ----- add / rename rooms (managers) -----
let rPhotos = [];
const MAXP = 6;
acts.rm_edit = el => {
  const r = el.dataset.id ? S.get('rooms', el.dataset.id) : null;
  rPhotos = [...((r && r.photos) || [])];
  openModal(`${mhead(r ? 'Edit ' + esc(r.name) : 'Add room')}
    <div class="grid2"><label class="f">Room name or number<input id="rm-name" value="${esc(r ? r.name : '')}" placeholder="Room 1" autofocus></label>
    <label class="f">Type<select id="rm-type">${Object.entries(ROOM_TYPES).map(([k, l]) => `<option value="${k}" ${(r ? r.type : 'AC') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <label class="f">What the room has (optional)<input id="rm-desc" value="${esc(r ? r.description || '' : '')}" placeholder="Queen bed, AC, flat-screen TV, hot shower, Wi-Fi"></label>
    <label class="f">Photos (up to ${MAXP}) · the first one is the cover</label><div id="rm-ph" class="rgal">${phStrip()}</div>
    <div class="row"><button class="btn pri" data-act="rm_save" data-id="${r ? r.id : ''}">Save</button>${r ? `<button class="btn danger" data-act="rm_del" data-id="${r.id}">Remove room</button>` : ''}</div>`, { wide: true });
};
const phStrip = () => rPhotos.map((p, i) => `<div class="rth" style="background-image:url(${p})">${i ? `<button class="rcov" data-act="rm_phcover" data-i="${i}" title="Make cover">★</button>` : '<span class="rcov on">Cover</span>'}<button class="pdel" data-act="rm_phdel" data-i="${i}" aria-label="Remove photo">✕</button></div>`).join('') +
  (rPhotos.length < MAXP ? `<label class="rth radd"><input type="file" accept="image/*" multiple data-in="rm_ph" style="display:none"><span>📷<br>Add photo</span></label>` : '');
inputs.rm_ph = async (el, ev) => {
  if (ev && ev.type !== 'change') return;
  const files = [...el.files].slice(0, MAXP - rPhotos.length);
  for (const f of files) { try { rPhotos.push(await readPhoto(f, 800, 600, 0.7)); } catch (e) { toast(e.message); } }
  $('#rm-ph').innerHTML = phStrip();
};
acts.rm_phdel = el => { rPhotos.splice(Number(el.dataset.i), 1); $('#rm-ph').innerHTML = phStrip(); };
acts.rm_phcover = el => { const [p] = rPhotos.splice(Number(el.dataset.i), 1); rPhotos.unshift(p); $('#rm-ph').innerHTML = phStrip(); };
acts.rm_save = el => {
  const r = el.dataset.id ? S.get('rooms', el.dataset.id) : null, name = $('#rm-name').value.trim();
  if (!name) return toast('Enter the room name');
  const had = r ? (r.photos || []).length : 0;
  S.save('rooms', Object.assign(r || { active: true }, { name, type: $('#rm-type').value, description: $('#rm-desc').value.trim() || null, photos: rPhotos }));
  if (rPhotos.length !== had) M.log('Changed room photos', name + ' · ' + rPhotos.length + ' photo(s)');
  closeModal(); render();
};
// Full-screen photos to show a guest before check-in.
acts.rm_gallery = el => {
  const r = S.get('rooms', el.dataset.id), i = Number(el.dataset.i || 0), P = r.photos || [];
  openModal(`${mhead(esc(r.name) + ' · ' + esc(ROOM_TYPES[r.type] || r.type))}
    <div class="rbig" style="background-image:url(${P[i]})">${P.length > 1 ? `<button class="rnav l" data-act="rm_gallery" data-id="${r.id}" data-i="${(i - 1 + P.length) % P.length}">‹</button><button class="rnav r" data-act="rm_gallery" data-id="${r.id}" data-i="${(i + 1) % P.length}">›</button><span class="rcount">${i + 1} / ${P.length}</span>` : ''}</div>
    ${r.description ? `<p style="margin:10px 0 0">${esc(r.description)}</p>` : ''}
    <div class="row" style="margin-top:12px">${activeStay(r.id) ? '' : `<button class="btn go block" data-act="rm_in" data-id="${r.id}">Check in to this room</button>`}</div>`, { wide: true });
};
acts.rm_del = async el => {
  const r = S.get('rooms', el.dataset.id);
  if (activeStay(r.id)) return toast('A guest is in this room');
  if (!(await ask('Remove ' + esc(r.name) + '?', 'Past stays are kept in the records.', 'Remove', true))) return;
  r.active = false; S.save('rooms', r); render();
};

// ----- check in -----
let ci = null;
acts.rm_in = el => { ci = { roomId: el.dataset.id, mode: 'day', qty: 1, ...(pendingBk ? { name: pendingBk.name, phone: pendingBk.phone, qty: pendingBk.nights || 1, bk: pendingBk.id } : {}) }; pendingBk = null; drawIn(); };

// ---------- room bookings (from the "Our rooms" page or confirmed by staff) ----------
let pendingBk = null;
const upcoming = () => S.all('reservations', r => r.kind === 'room' && r.status === 'booked' && new Date(r.at).getTime() > Date.now() - 36 * 3600000).sort((a, b) => a.at.localeCompare(b.at));
function roomBookings() {
  const L = upcoming(); if (!L.length) return '';
  return `<div class="card" style="margin-bottom:14px"><h2>Room bookings</h2><div class="list">${L.map(r => `<div class="li" style="flex-wrap:wrap"><div class="grow"><b>${esc(r.name)}</b> <span class="tag gold">${esc(ROOM_TYPES[r.room_type] || r.room_type || '')}</span><br>
    <span class="mut small">Arriving ${dtm(r.at)} · ${r.nights || 1} night(s) · ${r.guests || 1} guest(s)${r.phone ? ' · ' + esc(r.phone) : ''}${r.notes ? ' · ' + esc(r.notes) : ''}</span></div>
    <div class="row" style="flex:none;gap:6px"><button class="btn sm ghost" data-act="rb_cancel" data-id="${r.id}">Cancel</button><button class="btn sm go" data-act="rb_in" data-id="${r.id}">Check in</button></div></div>`).join('')}</div></div>`;
}
acts.rb_in = el => {
  const r = S.get('reservations', el.dataset.id), free = S.all('rooms', x => x.active !== false && !activeStay(x.id)).sort((a, b) => (a.type === r.room_type ? 0 : 1) - (b.type === r.room_type ? 0 : 1) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!free.length) return toast('No free room right now');
  openModal(`${mhead('Check in ' + esc(r.name))}<p class="mut" style="margin-top:0">Booked: ${esc(ROOM_TYPES[r.room_type] || r.room_type || '')} · ${r.nights || 1} night(s). Choose the room:</p>
    <div class="tgrid">${free.map(x => `<button class="tbl" data-act="rb_pick" data-id="${x.id}" data-r="${r.id}"><b>${esc(x.name)}</b><span class="meta">${esc(ROOM_TYPES[x.type] || x.type)}${x.type === r.room_type ? ' ✓' : ''}</span></button>`).join('')}</div>`, { wide: true });
};
acts.rb_pick = el => { pendingBk = S.get('reservations', el.dataset.r); acts.rm_in(el); };
acts.rb_cancel = async el => {
  const r = S.get('reservations', el.dataset.id);
  if (!(await ask('Cancel this booking?', esc(r.name) + ' · ' + dtm(r.at), 'Cancel booking', true))) return;
  r.status = 'cancelled'; S.save('reservations', r); M.log('Cancelled a room booking', r.name); render();
};
function drawIn() {
  const r = S.get('rooms', ci.roomId), it = roomItem(r.type, ci.mode);
  const total = it ? it.price * ci.qty : 0;
  openModal(`${mhead('Check in · ' + esc(r.name))}
    ${(r.photos || []).length ? `<div class="rstrip">${r.photos.map((p, i) => `<button class="rth" style="background-image:url(${p})" data-act="rm_gallery" data-id="${r.id}" data-i="${i}" aria-label="Show photo ${i + 1}"></button>`).join('')}</div>` : ''}
    <p class="mut" style="margin-top:0">${esc(ROOM_TYPES[r.type] || r.type)}${r.description ? ' · ' + esc(r.description) : ''}${M.isMgr(A.user) ? ` · <a href="#" data-act="rm_edit" data-id="${r.id}">${(r.photos || []).length ? 'edit room' : 'edit room / add photos'}</a>` : ''}</p>
    <div class="grid2"><label class="f">Guest name<input id="ci-name" value="${esc(ci.name || '')}" autofocus></label>
    <label class="f">Phone<input id="ci-phone" type="tel" value="${esc(ci.phone || '')}"></label></div>
    <div class="chips" style="margin-bottom:12px">${Object.entries(MODES).map(([k, l]) => `<button class="chip${ci.mode === k ? ' on' : ''}" data-act="ci_mode" data-v="${k}">${l === 'hourly' ? 'By the hour' : 'By the day'}</button>`).join('')}</div>
    <label class="f">How many ${ci.mode === 'hour' ? 'hours' : 'days (nights)'}<div class="row" style="margin-top:5px"><button class="btn" data-act="ci_q" data-v="-1" style="flex:none">−</button><input id="ci-qty" type="number" min="1" value="${ci.qty}" style="text-align:center" data-in="ci_qty"><button class="btn" data-act="ci_q" data-v="1" style="flex:none">+</button></div></label>
    ${it ? `<div class="due"><div><small>Room charge</small><strong class="num">${money(total, it.currency)}</strong></div><div style="text-align:right"><small>Check-out</small><b>${dtm(dueAt(new Date(), ci.mode, ci.qty))}</b></div></div>`
      : `<div class="warnbox">No price found. Add a menu item called “${esc(ROOM_TYPES[r.type])} · ${MODES[ci.mode]}” in Settings → Menu → Rooms.</div>`}
    <button class="btn go block lg" data-act="ci_go" ${it ? '' : 'disabled'}>Check in</button>`);
}
const keep = () => { ci.name = ($('#ci-name') || {}).value || ci.name; ci.phone = ($('#ci-phone') || {}).value || ci.phone; };
acts.ci_mode = el => { keep(); ci.mode = el.dataset.v; drawIn(); };
acts.ci_q = el => { keep(); ci.qty = Math.max(1, ci.qty + Number(el.dataset.v)); drawIn(); };
inputs.ci_qty = (e, ev) => { ci.qty = Math.max(1, parseInt(e.value) || 1); if (ev.type === 'change') { keep(); drawIn(); } };
acts.ci_go = () => {
  keep();
  const r = S.get('rooms', ci.roomId), it = roomItem(r.type, ci.mode), name = (ci.name || '').trim();
  if (!name) return toast('Enter the guest name');
  if (activeStay(r.id)) return toast('This room is already taken');
  const st = M.settings(), now = nowIso();
  const o = S.save('orders', { number: M.nextNumber(), status: 'open', table_id: null, table_label: r.name + ' · ' + name, place: 'Guesthouse',
    server_id: null, server_name: '', guests: null, discount_pct: 0, service_pct: 0, tax_pct: Number(st.tax) || 0, rate: M.rate(), total_usd: 0, total_lrd: 0, opened_at: now });
  S.save('order_items', { order_id: o.id, item_id: it.id, name: `${it.name} · ${r.name}`, qty: ci.qty, price: it.price, currency: it.currency, area: 'Rooms', station: 'none', options: [], sent_qty: ci.qty, void: false });
  M.refreshTotals(o);
  const s = S.save('stays', { room_id: r.id, guest_name: name, phone: (ci.phone || '').trim() || null, mode: ci.mode, qty: ci.qty, check_in: now, check_out_due: dueAt(now, ci.mode, ci.qty), order_id: o.id });
  if (ci.bk) { const bk = S.get('reservations', ci.bk); if (bk) { bk.status = 'arrived'; S.save('reservations', bk); } }
  M.log('Checked in a guest', `${r.name} · ${name} · ${ci.qty} ${ci.mode === 'hour' ? 'hour(s)' : 'day(s)'}`);
  closeModal(); toast(name + ' checked in to ' + r.name);
  ci = null; stayWin(s.id);
};

// ----- an occupied room -----
acts.rm_stay = el => stayWin(el.dataset.id);
function stayWin(id) {
  const s = S.get('stays', id); if (!s) return render();
  const r = S.get('rooms', s.room_id), o = s.order_id && S.get('orders', s.order_id);
  const over = new Date(s.check_out_due) < new Date();
  const paid = o && o.status === 'paid';
  openModal(`${mhead(esc(r.name) + ' · ' + esc(s.guest_name))}
    <div class="info">In since <b>${dtm(s.check_in)}</b> · ${s.qty} ${s.mode === 'hour' ? 'hour(s)' : 'day(s)'}<br>Check-out <b>${dtm(s.check_out_due)}</b>${over ? ` <span class="tag red">overdue ${Math.floor(mins(s.check_out_due) / 60)}h ${mins(s.check_out_due) % 60}m</span>` : ''}${s.phone ? '<br>Phone ' + esc(s.phone) : ''}</div>
    ${o ? `<p>Bill <b>${esc(o.number)}</b>: <b class="num">${lrd(o.total_lrd)}</b> <span class="mut">(${money(o.total_usd, 'USD')})</span> ${paid ? '<span class="tag green">paid</span>' : '<span class="tag gold">not paid</span>'}</p>` : ''}
    <div class="grid2" style="gap:10px">
      <button class="btn" data-act="st_ext" data-id="${s.id}">Extend stay</button>
      ${o && !paid ? `<button class="btn" data-act="st_bill" data-id="${s.id}">Add food & drinks</button>` : '<span></span>'}
      ${o && !paid && A.user.role !== 'server' ? `<button class="btn go" data-act="st_pay" data-id="${s.id}">Take payment</button>` : '<span></span>'}
      <button class="btn pri" data-act="st_out" data-id="${s.id}">Check out</button></div>`);
}
acts.st_ext = el => {
  const s = S.get('stays', el.dataset.id);
  openModal(`${mhead('Extend stay')}<label class="f">Add how many ${s.mode === 'hour' ? 'hours' : 'days'}<input id="ex-n" type="number" min="1" value="1" autofocus data-enter="st_extgo" data-id="${s.id}"></label>
    <button class="btn go block" data-act="st_extgo" data-id="${s.id}">Extend</button>`);
};
acts.st_extgo = el => {
  const s = S.get('stays', el.dataset.id), n = parseInt($('#ex-n').value) || 0; if (n < 1) return;
  const r = S.get('rooms', s.room_id), it = roomItem(r.type, s.mode);
  let o = s.order_id && S.get('orders', s.order_id);
  if (!o || o.status !== 'open') {   // first bill already paid: the extension goes on a new bill
    o = S.save('orders', { number: M.nextNumber(), status: 'open', table_label: r.name + ' · ' + s.guest_name, place: 'Guesthouse', server_name: '', discount_pct: 0, service_pct: 0, tax_pct: Number(M.settings().tax) || 0, rate: M.rate(), total_usd: 0, total_lrd: 0, opened_at: nowIso() });
    s.order_id = o.id;
  }
  if (it) S.save('order_items', { order_id: o.id, item_id: it.id, name: `${it.name} · ${r.name} (extra)`, qty: n, price: it.price, currency: it.currency, area: 'Rooms', station: 'none', options: [], sent_qty: n, void: false });
  M.refreshTotals(o);
  s.qty = Number(s.qty) + n; s.check_out_due = dueAt(s.check_out_due, s.mode, n); S.save('stays', s);
  M.log('Extended a stay', `${r.name} · ${s.guest_name} · +${n} ${s.mode === 'hour' ? 'hour(s)' : 'day(s)'}`);
  toast('Extended to ' + dtm(s.check_out_due)); stayWin(s.id);
};
acts.st_bill = el => { const s = S.get('stays', el.dataset.id); closeModal(); openOrder(s.order_id); };
acts.st_pay = el => { const s = S.get('stays', el.dataset.id); openPay(s.order_id); };
acts.st_out = async el => {
  const s = S.get('stays', el.dataset.id), r = S.get('rooms', s.room_id), o = s.order_id && S.get('orders', s.order_id);
  if (o && o.status === 'open' && M.orderLines(o.id).some(l => !l.void)) {
    if (A.user.role === 'server') return toast('The bill is not paid yet. Call the cashier.');
    if (!(await ask('Bill not paid', `${esc(s.guest_name)} still owes ${lrd(o.total_lrd)}. Take payment first?`, 'Take payment'))) return;
    return openPay(o.id);
  }
  s.checked_out_at = nowIso(); S.save('stays', s);
  M.log('Checked out a guest', `${r.name} · ${s.guest_name}`);
  closeModal(); toast(s.guest_name + ' checked out. ' + r.name + ' is free.'); render();
};

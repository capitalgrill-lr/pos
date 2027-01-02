// Settings for owners and managers: business, exchange rate, staff, tables, menu, this device.
import * as S from '../store.js';
import * as M from '../model.js';
import { faceList, faceOff, faceOn, faceName, faceAvailable } from '../face.js';
import { startCscreen } from './cscreen.js';
import { startFaceSetup } from './login.js';
import { SEASONS } from '../season.js';
import * as Y from '../sync.js';
import { $, esc, money, toast, dtm } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, ask, approve } from '../ui.js';
import { importPanel } from './importer.js';
import { recipeCost } from './stock.js';
import { backupCard, downloadBackup } from './backup.js';
import { ensureStaffNo, readPhoto, showCard, cardPdf } from './idcard.js';

export const goTab = t => { tab = t; };
let tab = 'business';
const TABS = [['business', 'Business'], ['staff', 'Staff'], ['tables', 'Tables'], ['menu', 'Menu'], ['bailey', 'Bailey Caters'], ['device', 'Device & sync'], ['import', 'Old data']];

export function vSettings() {
  return `<div class="page-h"><h1>Settings</h1></div>
    <div class="chips" style="margin-bottom:16px">${TABS.map(([k, l]) => `<button class="chip${tab === k ? ' on' : ''}" data-act="st_tab" data-v="${k}">${l}</button>`).join('')}</div>
    ${({ business, staff, tables, menu, device, import: importPanel, bailey })[tab]()}`;
}
acts.st_tab = el => { tab = el.dataset.v; render(); };

// ---------- business ----------
function business() {
  const s = M.settings(), owner = (S.meta.account || {}).role === 'owner';
  return `<div class="card" style="max-width:720px;margin-bottom:16px"><h2>Exchange rate</h2><p class="mut small">Set today's rate every morning. Every sale keeps the rate it was made at.</p>
    <div class="row"><label class="f" style="margin:0">L$ for US$1<input id="st-rate" type="number" inputmode="decimal" min="1" step="0.01" value="${M.rate()}"></label><button class="btn go" data-act="st_rate" style="flex:none;align-self:flex-end">Save rate</button></div></div>
    <div class="card" style="max-width:720px"><h2>Business details</h2>${owner ? '' : '<div class="info" style="margin-top:10px">Only the owner login can change these. Sign this device in with the owner login, or change them from the owner\'s phone.</div>'}
    <div class="grid2" style="margin-top:12px">
    ${[['name', 'Business name', M.bizName()], ['address', 'Address', s.address], ['phone', 'Phone', s.phone], ['email', 'Email', s.email], ['tin', 'TIN (tax number)', s.tin], ['om', 'Orange Money merchant code', s.om], ['momo', 'MTN MoMo merchant number', s.momo], ['bank', 'Bank details for invoices', s.bank], ['service', 'Service charge %', s.service], ['tax', 'Tax %', s.tax], ['dayEnd', 'Business day ends at (hour, 5 = 5 AM)', s.dayEnd], ['footer', 'Receipt footer', s.footer], ['pts', 'Loyalty: US$ value of 100 points (0 = off)', s.pts], ['owner_wa', "Owner's WhatsApp number (for daily reports)", s.owner_wa]]
      .map(([k, l, v]) => `<label class="f">${l}<input id="bs-${k}" value="${esc(v ?? '')}" ${owner ? '' : 'disabled'}></label>`).join('')}</div>
    <label class="f" style="max-width:340px">Festive look (greetings, colours, receipt line)<select id="bs-season" ${owner ? '' : 'disabled'}>${[['auto', 'Automatic by date (Christmas, New Year, 26 July…)'], ['off', 'Off'], ...Object.entries(SEASONS).map(([k, v]) => [k, 'Always ' + v.name + ' ' + v.emoji])].map(([k, l]) => `<option value="${k}" ${(s.season || 'auto') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${owner ? '<button class="btn pri" data-act="st_biz">Save business details</button>' : ''}</div>
    ${M.isMgr(A.user) ? backupCard() : ''}
    ${owner && S.meta.ckHidden ? '<button class="btn" style="margin-top:16px" data-act="ck_show">Show the setup checklist</button>' : ''}`;
}
acts.st_rate = () => { const v = parseFloat($('#st-rate').value); if (!(v > 0)) return toast('Enter a valid rate'); M.setRate(v); M.log('Changed the exchange rate', 'L$' + v + ' = $1'); toast('Rate saved: L$' + v + ' = $1'); render(); };
acts.st_biz = async () => {
  const g = k => $('#bs-' + k).value.trim();
  const s = { ...M.settings(), address: g('address'), phone: g('phone'), email: g('email'), tin: g('tin'), om: g('om'), momo: g('momo'), bank: g('bank'), service: parseFloat(g('service')) || 0, tax: parseFloat(g('tax')) || 0, dayEnd: Math.min(12, Math.max(0, parseInt(g('dayEnd')) || 0)), footer: g('footer'), pts: Math.max(0, parseFloat(g('pts')) || 0), owner_wa: g('owner_wa'), season: $('#bs-season').value };
  try { await Y.saveBusinessSettings(s); M.log('Changed business settings'); toast('Saved'); render(); }
  catch (e) { toast(navigator.onLine ? e.message : 'Connect to the internet to save business details'); }
};

// ---------- Bailey Caters (catering & events business under Capital Grill) ----------
function bailey() {
  const b = M.brand('bailey'), raw = { ...M.BAILEY, ...(M.settings().bailey || {}) }, owner = (S.meta.account || {}).role === 'owner';
  return `<div class="card" style="max-width:760px"><div class="bc-head" style="margin-bottom:6px"><img src="img/bailey.jpg" alt=""><div><h2 style="margin:0">${esc(b.name)}</h2><span class="mut small">${esc(b.tagline)} · shown on its quotations, proformas, invoices, event sheets and staff ID cards</span></div></div>
    ${owner ? '' : '<div class="info">Only the owner login can change these.</div>'}
    <p class="mut small">Leave a box empty to use Capital Grill's details for it.</p>
    <div class="grid2">${[['name', 'Business name'], ['tagline', 'Slogan'], ['phone', 'Phone'], ['email', 'Email'], ['address', 'Address'], ['tin', 'TIN (tax number)'], ['om', 'Orange Money merchant code'], ['momo', 'MTN MoMo merchant number'], ['bank', 'Bank details']]
      .map(([k, l]) => `<label class="f">${l}<input id="bc-${k}" value="${esc(raw[k] || '')}" placeholder="${esc(k === 'name' || k === 'tagline' ? '' : (M.settings()[k] || ''))}" ${owner ? '' : 'disabled'}></label>`).join('')}</div>
    <label class="f">Terms on quotations<textarea id="bc-terms_quote" rows="2" ${owner ? '' : 'disabled'}>${esc(raw.terms_quote || '')}</textarea></label>
    <label class="f">Terms on proforma invoices<textarea id="bc-terms_proforma" rows="2" ${owner ? '' : 'disabled'}>${esc(raw.terms_proforma || '')}</textarea></label>
    ${owner ? '<button class="btn pri" data-act="st_bailey">Save Bailey Caters details</button>' : ''}</div>`;
}
acts.st_bailey = async () => {
  const b = {}; for (const k of ['name', 'tagline', 'phone', 'email', 'address', 'tin', 'om', 'momo', 'bank', 'terms_quote', 'terms_proforma']) b[k] = $('#bc-' + k).value.trim();
  if (!b.name) b.name = 'Bailey Caters';
  try { await Y.saveBusinessSettings({ ...M.settings(), bailey: b }); M.log('Changed Bailey Caters details'); toast('Saved'); render(); }
  catch (e) { toast(navigator.onLine ? e.message : 'Connect to the internet to save these details'); }
};

// ---------- staff ----------
function staff() {
  const list = S.all('staff').sort((a, b) => a.name.localeCompare(b.name));
  return `<div class="page-h"><h2>Staff</h2><div class="row" style="flex:none"><button class="btn" data-act="sf_cards">Print all ID cards</button><button class="btn pri" data-act="sf_edit" data-id="">+ Add staff</button></div></div>
    ${M.hasOwner() ? '' : `<div class="info" style="margin-bottom:12px">👑 <b>No owner is set yet.</b> Tap the owner's name, set <b>Role</b> to <b>Owner</b> and save. The owner then gets owner-only things: profit and insights, Owner's watch (every cancel, discount and approval), payroll and pay rates, backups, and deciding who is a manager.</div>`}
    <div class="list">${list.map(s => `<button class="li" data-act="sf_edit" data-id="${s.id}">${s.photo ? `<img src="${s.photo}" alt="" style="width:40px;height:50px;object-fit:cover;border-radius:8px;flex:none">` : ''}<div class="grow"><b>${esc(s.name)}</b> <span class="mut small">${esc(s.staff_no || '')}</span> <span class="tag">${M.ROLES[s.role]}</span>${s.unit === 'Bailey Caters' ? ' <span class="tag gold">Bailey Caters</span>' : ''}${!s.pin_hash ? ' <span class="tag">no login</span>' : ''}${s.active === false ? ' <span class="tag red">off</span>' : ''}${M.openShift(s.id) ? ' <span class="tag green">at work</span>' : ''}<br><span class="mut small">${s.shift_start ? 'Shift ' + esc(s.shift_start) : 'No shift time'}${s.phone ? ' · ' + esc(s.phone) : ''}</span></div><span class="mut">Edit ›</span></button>`).join('')}</div>
    <p class="mut small" style="margin-top:14px"><b>Owner:</b> everything, plus profit, Owner's watch, payroll, backups and managing managers. <b>Manager:</b> runs the day: approves cancels and discounts, menu, tables, stock, reports. <b>Cashier:</b> sell, payments, bills. <b>Server:</b> take orders and send them; cannot take payment. <b>Kitchen / Bar:</b> only their order screen.</p>`;
}
let newPhoto;
acts.sf_edit = el => {
  const s = el.dataset.id ? S.get('staff', el.dataset.id) : null, meOwner = A.user.role === 'owner';
  newPhoto = undefined;
  const presetUnit = el.dataset.unit || (s ? s.unit || 'Capital Grill' : 'Capital Grill'), presetRole = el.dataset.role || (s ? s.role : 'server');
  // cashiers (on the Bailey Caters page) can only add event staff
  const own = M.ownerOK(A.user);
  if (s && M.isMgr(s) && M.hasOwner() && !meOwner && s.id !== A.user.id) return toast('Only the owner can change ' + (s.role === 'owner' ? 'the owner' : 'a manager'));
  const roles = Object.entries(M.ROLES).filter(([k]) => (k !== 'owner' || own || (s && s.role === 'owner')) && (k !== 'manager' || own || (s && s.role === 'manager')) && (M.isMgr(A.user) || M.isEventRole(k)));
  openModal(`${mhead(s ? 'Edit ' + esc(s.name) + (s.staff_no ? ' · ' + esc(s.staff_no) : '') : 'Add staff')}
    <div class="row" style="align-items:center;margin-bottom:12px"><div id="sf-ph" style="flex:none;width:72px;height:90px;border-radius:10px;background:var(--line) center/cover;${s && s.photo ? `background-image:url(${s.photo})` : ''}"></div>
      <div><label class="btn sm" style="display:inline-flex">${s && s.photo ? 'Change photo' : 'Add photo'}<input type="file" accept="image/*" capture="user" data-in="sf_photo" style="display:none"></label>
      <p class="mut small" style="margin:6px 0 0">${s && s.staff_no ? 'ID number ' + esc(s.staff_no) : 'An ID number is given when you save.'}</p></div></div>
    <div class="grid2"><label class="f">Full name (as on the ID card)<input id="sf-name" value="${esc(s ? s.name : '')}" autofocus></label>
    <label class="f">Role<select id="sf-role">${roles.map(([k, l]) => `<option value="${k}" ${presetRole === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="f">Works for<select id="sf-unit">${M.UNITS.map(u => `<option ${presetUnit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
    <label class="f">${s ? (s.pin_hash ? 'New PIN (leave empty to keep)' : 'PIN (only if they will use the tills)') : 'PIN (4 to 6 numbers · not needed for event staff)'}<input id="sf-pin" type="password" inputmode="numeric" maxlength="6"></label>
    <label class="f">Skills / jobs they can do<input id="sf-skills" value="${esc(s ? s.skills || '' : '')}" placeholder="Waiter, cook, usher, decorator…"></label>
    ${own ? `<label class="chk" style="margin:4px 0 12px"><input type="checkbox" id="sf-audit" ${s && s.can_audit ? 'checked' : ''}> <span><b>Can check the money</b> (read-only): Checks, Money and Bills pages, mobile money checklist. For a supervisor or accountant. Cannot take payments or change anything.</span></label>` : ''}
    <div class="row" style="${own ? '' : 'display:none'}"><label class="f" style="margin:0">Pay rate (US$)<input id="sf-rate" type="number" inputmode="decimal" value="${s && s.pay_rate != null ? s.pay_rate : ''}"></label>
      <label class="f" style="margin:0">Per<select id="sf-per">${['event', 'day', 'hour', 'month'].map(u => `<option ${(s ? s.pay_unit : (M.isEventRole(presetRole) ? 'event' : 'month')) === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label></div>
    <label class="f">Shift starts (to see who is late)<input id="sf-shift" type="time" value="${esc(s ? s.shift_start || '' : '')}"></label>
    <label class="f">Phone<input id="sf-phone" type="tel" value="${esc(s ? s.phone || '' : '')}"></label>
    <label class="f">Status<select id="sf-active"><option value="1">Working here</option><option value="0" ${s && s.active === false ? 'selected' : ''}>Left / switched off</option></select></label></div>
    <div class="row"><button class="btn pri" data-act="sf_save" data-id="${s ? s.id : ''}">Save</button>${s ? `<button class="btn" data-act="sf_card" data-id="${s.id}">ID card</button>` : ''}</div>`);
};
inputs.sf_photo = async el => {
  const f = el.files && el.files[0]; if (!f) return;
  try { newPhoto = await readPhoto(f); const b = $('#sf-ph'); if (b) b.style.backgroundImage = `url(${newPhoto})`; } catch (e) { toast(e.message); }
};
acts.sf_card = el => showCard(el.dataset.id);
acts.sf_cards = () => { const L = S.all('staff', x => x.active !== false).sort((a, b) => (a.staff_no || '').localeCompare(b.staff_no || '')); if (!L.length) return toast('No staff yet'); cardPdf(L, 'a4').catch(e => toast(e.message)); };
acts.sf_save = async el => {
  const s = el.dataset.id ? S.get('staff', el.dataset.id) : null;
  const name = $('#sf-name').value.trim(), role = $('#sf-role').value, pin = $('#sf-pin').value.trim(), active = $('#sf-active').value === '1';
  if (!name) return toast('Enter the name');
  const needPin = !s && !M.isEventRole(role) || (s && !s.pin_hash && !M.isEventRole(role));
  if ((needPin || pin) && !/^\d{4,6}$/.test(pin)) return toast('The PIN must be 4 to 6 numbers' + (needPin ? ' (this role signs in to the tills)' : ''));
  if (role === 'event' && pin) return toast('Event staff do not sign in. Leave the PIN empty, or make them Event supervisor.');
  if (s && s.role === 'owner' && A.user.role !== 'owner' && M.hasOwner()) return toast('Only the owner can change the owner');
  if (['owner', 'manager'].includes(role) && !M.ownerOK(A.user) && !(s && s.role === role)) return toast('Only the owner can make someone ' + M.ROLES[role]);
  const mgrs = S.all('staff', x => M.isMgr(x) && x.active !== false && (!s || x.id !== s.id));
  if (s && M.isMgr(s) && (!['owner', 'manager'].includes(role) || !active) && !mgrs.length) return toast('Keep at least one owner or manager');
  if (pin) for (const x of S.all('staff')) if ((!s || x.id !== s.id) && await M.checkPin(x, pin)) return toast('Choose a different PIN');
  const rate = $('#sf-rate').value;
  const row = Object.assign(s || {}, { name, role, active, shift_start: $('#sf-shift').value || null, phone: $('#sf-phone').value.trim() || null,
    unit: $('#sf-unit').value, skills: $('#sf-skills').value.trim() || null, pay_rate: rate === '' ? null : Number(rate), pay_unit: $('#sf-per').value }, pin ? await M.makePin(pin) : {}, newPhoto ? { photo: newPhoto } : {});
  ensureStaffNo(row);
  { const au = $('#sf-audit'); if (au && (au.checked || (s && s.can_audit))) { if (!!(s && s.can_audit) !== au.checked) M.log(au.checked ? 'Allowed money checks' : 'Stopped money checks', name); row.can_audit = au.checked; } }
  S.save('staff', row); M.log(s ? 'Changed staff details' : 'Added staff', name + ' (' + M.ROLES[role] + ') · ' + row.staff_no);
  render();
  if (s) { closeModal(); toast('Saved ' + name); } else { toast(name + ' added · ID ' + row.staff_no); showCard(row.id); }
};

// ---------- tables ----------
function tables() {
  const list = S.all('floor_tables').sort((a, b) => (a.area + a.name).localeCompare(b.area + b.name, undefined, { numeric: true }));
  const areas = [...new Set([...M.PLACES, ...list.map(t => t.area)])];
  return `<div class="page-h"><h2>Tables</h2><div class="row" style="flex:none;gap:8px"><button class="btn" data-act="tq_print" ${list.length ? '' : 'disabled'}>🖨 Print table numbers</button><button class="btn pri" data-act="tt_edit" data-id="">+ Add table</button></div></div>
    ${areas.filter(a => list.some(t => t.area === a)).map(a => `<div class="area-h"><h3>${esc(a)}</h3></div><div class="tgrid">${list.filter(t => t.area === a).map(t => `<button class="tbl" data-act="tt_edit" data-id="${t.id}"><b>${esc(t.name)}</b><span class="meta">${t.seats} seats · edit</span></button>`).join('')}</div>`).join('')}`;
}
acts.tt_edit = el => {
  const t = el.dataset.id ? S.get('floor_tables', el.dataset.id) : null;
  openModal(`${mhead(t ? 'Edit ' + esc(t.name) : 'Add table')}
    <div class="grid2"><label class="f">Table name<input id="tt-name" value="${esc(t ? t.name : '')}" placeholder="T9, VIP 1, Pool side…" autofocus></label>
    <label class="f">Area<select id="tt-area">${M.PLACES.map(p => `<option ${(t ? t.area : 'Restaurant') === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
    <label class="f">Seats<input id="tt-seats" type="number" min="1" value="${t ? t.seats : 4}"></label>
    <label class="f">Shape on the floor map<select id="tt-shape"><option value="square">Square</option><option value="round" ${t && t.shape === 'round' ? 'selected' : ''}>Round</option></select></label></div>
    <div class="row"><button class="btn pri" data-act="tt_save" data-id="${t ? t.id : ''}">Save</button>${t ? `<button class="btn danger" data-act="tt_del" data-id="${t.id}">Remove</button>` : ''}</div>`);
};
acts.tt_save = el => {
  const t = el.dataset.id ? S.get('floor_tables', el.dataset.id) : null, name = $('#tt-name').value.trim();
  if (!name) return toast('Enter the table name');
  S.save('floor_tables', Object.assign(t || { x: 0, y: 0, w: 10, h: 10, shape: 'square' }, { name, area: $('#tt-area').value, seats: parseInt($('#tt-seats').value) || 4, shape: $('#tt-shape').value }));
  closeModal(); render();
};
acts.tt_del = async el => {
  const t = S.get('floor_tables', el.dataset.id);
  if (S.all('orders', o => o.status === 'open' && o.table_id === t.id).length) return toast('This table has an open bill');
  if (!(await ask('Remove ' + esc(t.name) + '?', 'The table will be removed from the floor.', 'Remove', true))) return;
  S.remove('floor_tables', t); render();
};

// ---------- menu ----------
let mArea = 'Food';
let photoMode = false;
acts.mn_photos = () => { photoMode = !photoMode; render(); };
// Quick photo mode: every item as a big tile; tap a tile to take or choose its picture.
function photoGrid(items, cats) {
  const done = items.filter(m => m.image).length;
  return `<div class="info">Tap a box to take a photo with the camera or choose one from the gallery. It saves at once and shows on the online / QR menu. ${done} of ${items.length} ${esc(mArea.toLowerCase())} items have a photo.</div>
    ${[...cats, { id: null, name: 'Other' }].map(c => { const L = items.filter(m => c.id ? m.category_id === c.id : !cats.some(x => x.id === m.category_id)); return L.length ? `<div class="area-h"><h3>${esc(c.name)}</h3></div>
      <div class="pgrid">${L.map(m => `<label class="ptile" style="${m.image ? `background-image:url(${m.image})` : ''}"><input type="file" accept="image/*" data-in="mn_pic" data-id="${m.id}" style="display:none">
        ${m.image ? '' : '<span class="pcam">📷</span>'}<span class="pname">${esc(m.name)}</span>${m.image ? `<button class="pdel" data-act="mn_picdel" data-id="${m.id}" aria-label="Remove photo">✕</button>` : ''}</label>`).join('')}</div>` : ''; }).join('')}`;
}
inputs.mn_pic = async (el, ev) => {
  if (ev && ev.type !== 'change') return;
  const f = el.files[0], m = S.get('menu_items', el.dataset.id); if (!f || !m) return;
  try { m.image = await readPhoto(f, 320, 320, 0.7); S.save('menu_items', m); M.log('Added a menu photo', m.name); toast('Photo saved · ' + m.name); render(); } catch (e) { toast(e.message); }
};
acts.mn_picdel = async (el, ev) => {
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
  const m = S.get('menu_items', el.dataset.id);
  if (!(await ask('Remove the photo?', esc(m.name), 'Remove', true))) return;
  m.image = null; S.save('menu_items', m); render();
};
function menu() {
  const cats = S.all('categories', c => c.area === mArea).sort((a, b) => (a.sort || 0) - (b.sort || 0));
  const items = S.all('menu_items', m => m.area === mArea).sort((a, b) => (a.sort || 0) - (b.sort || 0));
  return `<div class="page-h"><div class="chips">${M.AREAS.map(a => `<button class="chip${mArea === a ? ' on' : ''}" data-act="mn_area" data-v="${a}">${a}</button>`).join('')}</div>
    <div class="row" style="flex:none"><button class="btn${photoMode ? ' go' : ''}" data-act="mn_photos">${photoMode ? '✓ Done' : '📷 Add photos'}</button><button class="btn" data-act="hh_open">🍹 Happy hour</button><button class="btn" data-act="mn_cat" data-id="">+ Category</button><button class="btn pri" data-act="mn_edit" data-id="">+ Item</button></div></div>
    ${photoMode ? photoGrid(items, cats) : cats.map(c => `<div class="area-h"><h3>${esc(c.name)}</h3><button class="btn sm ghost" data-act="mn_cat" data-id="${c.id}">Rename</button></div>
      <div class="list">${items.filter(m => m.category_id === c.id).map(m => `<button class="li" data-act="mn_edit" data-id="${m.id}">${m.image ? `<span class="mph sm" style="background-image:url(${m.image})"></span>` : ''}<div class="grow"><b>${esc(m.name)}</b>${m.active === false ? ' <span class="tag red">hidden</span>' : ''}<br><span class="mut small">${m.station === 'bar' ? 'Goes to the bar' : m.station === 'kitchen' ? 'Goes to the kitchen' : 'Not sent'}${m.special ? ' · special ' + money(m.special.price, m.currency) + ' ' + esc(m.special.from) + '–' + esc(m.special.to) : ''}${m.cost != null && Number(m.price) ? ' · food cost ' + Math.round(m.cost / m.price * 100) + '%' : ''}${m.online === false ? ' · not online' : ''}</span></div><b class="num">${money(m.price, m.currency)}</b></button>`).join('') || '<p class="mut small">No items</p>'}</div>`).join('')}
    ${!photoMode && items.filter(m => !cats.some(c => c.id === m.category_id)).length ? `<div class="area-h"><h3>Other</h3></div><div class="list">${items.filter(m => !cats.some(c => c.id === m.category_id)).map(m => `<button class="li" data-act="mn_edit" data-id="${m.id}"><div class="grow"><b>${esc(m.name)}</b></div><b class="num">${money(m.price, m.currency)}</b></button>`).join('')}</div>` : ''}`;
}
acts.mn_area = el => { mArea = el.dataset.v; render(); };
acts.mn_cat = el => {
  const c = el.dataset.id ? S.get('categories', el.dataset.id) : null;
  openModal(`${mhead(c ? 'Rename category' : 'New category')}<label class="f">Name<input id="mc-name" value="${esc(c ? c.name : '')}" autofocus data-enter="mn_catsave" data-id="${c ? c.id : ''}"></label><button class="btn pri block" data-act="mn_catsave" data-id="${c ? c.id : ''}">Save</button>`);
};
acts.mn_catsave = el => {
  const c = el.dataset.id ? S.get('categories', el.dataset.id) : null, name = $('#mc-name').value.trim(); if (!name) return;
  S.save('categories', Object.assign(c || { area: mArea, sort: S.all('categories').length }, { name })); closeModal(); render();
};
acts.mn_edit = el => {
  const m = el.dataset.id ? S.get('menu_items', el.dataset.id) : null;
  const cats = S.all('categories').sort((a, b) => (a.area + a.sort).localeCompare(b.area + b.sort));
  const sp = (m && m.special) || {}, days = sp.days || [];
  mPhoto = m ? m.image || null : null;
  openModal(`${mhead(m ? 'Edit item' : 'New item')}
    <div class="row" style="align-items:flex-start;gap:14px"><div style="flex:none;text-align:center"><div id="mi-ph" class="mph" style="${mPhoto ? `background-image:url(${mPhoto})` : ''}">${mPhoto ? '' : '📷'}</div>
      <label class="btn sm" style="margin-top:6px">Photo<input type="file" accept="image/*" data-in="mi_photo" style="display:none"></label>${mPhoto ? '<button class="btn sm ghost" data-act="mi_nophoto">Remove</button>' : ''}</div>
    <div class="grow" style="flex:1"><label class="f">Name<input id="mi-name" value="${esc(m ? m.name : '')}" autofocus></label>
    <label class="f">Short description (shown on the online menu)<input id="mi-desc" value="${esc(m ? m.description || '' : '')}" placeholder="Grilled half chicken with fries and coleslaw"></label></div></div>
    <div class="grid2"><label class="f">Category<select id="mi-cat">${cats.map(c => `<option value="${c.id}" ${(m ? m.category_id : '') === c.id ? 'selected' : ''}>${esc(c.area)} · ${esc(c.name)}</option>`).join('')}</select></label>
    <label class="f">Price<input id="mi-price" type="number" inputmode="decimal" min="0" step="0.01" value="${m ? m.price : ''}" data-in="mi_cost"></label>
    <label class="f">Currency<select id="mi-cur" data-in="mi_cost"><option value="USD">US$</option><option value="LRD" ${m && m.currency === 'LRD' ? 'selected' : ''}>L$</option></select></label>
    <label class="f">Send to<select id="mi-st">${(() => { const st = m ? m.station : mArea === 'Drinks' ? 'bar' : mArea === 'Rooms' ? 'none' : 'kitchen'; return [['kitchen', 'Kitchen (food)'], ['bar', 'Bar (drinks)'], ['none', 'Nowhere (rooms, services)']].map(([v, l]) => `<option value="${v}" ${st === v ? 'selected' : ''}>${l}</option>`).join(''); })()}</select></label>
    <label class="f">Show on the menu<select id="mi-act"><option value="1">Yes</option><option value="0" ${m && m.active === false ? 'selected' : ''}>No, hide it</option></select></label>
    <label class="f">On the online / QR menu<select id="mi-on"><option value="1">Yes</option><option value="0" ${m && m.online === false ? 'selected' : ''}>No</option></select></label></div>
    <details class="card" style="padding:10px 14px;margin-bottom:12px" ${sp.price != null && sp.price !== '' ? 'open' : ''}><summary><b>Special price / happy hour</b> <span class="mut small">e.g. drinks $2 from 4 to 7 PM</span></summary>
      <div class="grid2" style="margin-top:10px"><label class="f">Special price<input id="sp-price" type="number" inputmode="decimal" value="${sp.price ?? ''}" placeholder="Empty = no special"></label>
      <label class="f">From<input id="sp-from" type="time" value="${esc(sp.from || '16:00')}"></label><label class="f">To<input id="sp-to" type="time" value="${esc(sp.to || '19:00')}"></label></div>
      <div class="chips" style="flex-wrap:wrap">${M.DAYS.map((d, i) => `<label class="chip${!days.length || days.includes(i) ? ' on' : ''}"><input type="checkbox" class="sp-day" value="${i}" ${!days.length || days.includes(i) ? 'checked' : ''} style="display:none" data-in="sp_day">${d}</label>`).join('')}</div></details>
    <details class="card" style="padding:10px 14px;margin-bottom:12px" ${m && (m.recipe || []).length ? 'open' : ''}><summary><b>Recipe & food cost</b> <span class="mut small">ingredients taken out of stock for each one sold</span></summary>
      <div id="mi-rec" style="margin-top:10px">${((m && m.recipe) || []).map(recRow).join('')}</div>
      <button class="btn sm" data-act="mi_recadd">+ Ingredient</button>
      <p class="mut small" id="mi-costline" style="margin:10px 0 0"></p></details>
    <button class="btn pri block" data-act="mn_save" data-id="${m ? m.id : ''}">Save</button>`, { wide: true });
  costLine();
};
let mPhoto = null;
const stockList = () => S.all('stock_items', s => s.active !== false).sort((a, b) => a.name.localeCompare(b.name));
const recRow = r => `<div class="row rec" style="margin-bottom:8px"><select class="rec-i" data-in="mi_cost"><option value="">Choose…</option>${stockList().map(s => `<option value="${s.id}" ${r.stock_item_id === s.id ? 'selected' : ''}>${esc(s.name)} (${esc(s.unit)})</option>`).join('')}</select>
  <input class="rec-q" type="number" inputmode="decimal" step="any" value="${r.qty ?? ''}" placeholder="How much" style="flex:none;width:110px" data-in="mi_cost"><button class="btn sm ghost" style="flex:none" data-act="mi_recrm">✕</button></div>`;
acts.mi_recadd = () => { if (!stockList().length) return toast('Add stock items first (Stock → + Stock item)'); $('#mi-rec').insertAdjacentHTML('beforeend', recRow({})); };
acts.mi_recrm = el => { el.closest('.rec').remove(); costLine(); };
inputs.mi_cost = () => costLine();
inputs.sp_day = el => el.parentElement.classList.toggle('on', el.checked);
const readRecipe = () => [...document.querySelectorAll('#mi-rec .rec')].map(r => ({ stock_item_id: r.querySelector('.rec-i').value, qty: parseFloat(r.querySelector('.rec-q').value) })).filter(r => r.stock_item_id && r.qty > 0);
function costLine() {
  const el = $('#mi-costline'); if (!el) return;
  const rec = readRecipe(), cur = $('#mi-cur').value, price = parseFloat($('#mi-price').value) || 0;
  if (!rec.length) { el.textContent = 'No ingredients yet. Add them to see the food cost and profit per plate.'; return; }
  const c = recipeCost(rec, cur), pct = price ? c.cost / price * 100 : 0;
  el.innerHTML = `Cost per plate <b>${money(c.cost, cur)}</b> · profit <b>${money(price - c.cost, cur)}</b> · food cost <b style="color:${pct > 40 ? 'var(--flame-d)' : 'var(--pay)'}">${pct.toFixed(0)}%</b>${c.known ? '' : ' · <span style="color:var(--flame-d)">some ingredients have no cost yet</span>'}`;
}
inputs.mi_photo = async el => {
  const f = el.files[0]; if (!f) return;
  try { mPhoto = await readPhoto(f, 320, 320, 0.7); const ph = $('#mi-ph'); ph.style.backgroundImage = `url(${mPhoto})`; ph.textContent = ''; } catch (e) { toast(e.message); }
};
acts.mi_nophoto = () => { mPhoto = null; const ph = $('#mi-ph'); ph.style.backgroundImage = ''; ph.textContent = '📷'; };
acts.mn_save = el => {
  const m = el.dataset.id ? S.get('menu_items', el.dataset.id) : null, name = $('#mi-name').value.trim(), price = parseFloat($('#mi-price').value);
  if (!name || isNaN(price) || price < 0) return toast('Enter the name and price');
  const cat = S.get('categories', $('#mi-cat').value), cur = $('#mi-cur').value;
  const spp = $('#sp-price').value, days = [...document.querySelectorAll('.sp-day')].filter(x => x.checked).map(x => Number(x.value));
  const special = spp === '' ? null : { price: Number(spp), from: $('#sp-from').value || '00:00', to: $('#sp-to').value || '23:59', days: days.length === 7 ? [] : days };
  const recipe = readRecipe(), cost = recipe.length ? Math.round(recipeCost(recipe, cur).cost * 100) / 100 : null;
  const old = m ? money(m.price, m.currency) : '';
  const row = S.save('menu_items', Object.assign(m || { sort: S.all('menu_items').length, options: [] }, { name, price, currency: cur, category_id: cat ? cat.id : null, area: cat ? cat.area : mArea, station: $('#mi-st').value, active: $('#mi-act').value === '1',
    online: $('#mi-on').value === '1', description: $('#mi-desc').value.trim() || null, image: mPhoto, special, recipe, cost }));
  M.log(m ? 'Changed a menu item' : 'Added a menu item', name + ' · ' + (old && old !== money(row.price, row.currency) ? old + ' → ' : '') + money(row.price, row.currency) + (special ? ' · special ' + money(special.price, cur) + ' ' + special.from + '–' + special.to : ''));
  closeModal(); render();
};

// ---------- device & sync ----------
function device() {
  const d = S.meta.device || {}, acc = S.meta.account || {}, st = Y.status, errs = S.meta.syncErrors || [];
  const fl = faceList().map(id => S.get('staff', id)).filter(Boolean);
  const faceCard = `<div class="card" style="max-width:720px;margin-bottom:16px"><h2>Face / fingerprint unlock</h2>
    <p class="mut small">Staff can open the app with ${faceName()} on this device instead of typing their PIN. It is offered after someone logs in with their PIN. Only faces or fingers saved in this device's own settings can be used.</p>
    ${fl.length ? `<div class="list">${fl.map(x => `<div class="li"><div class="grow"><b>${esc(x.name)}</b></div>${x.id === A.user.id || M.isMgr(A.user) ? `<button class="btn sm" data-act="fc_off" data-id="${x.id}">Turn off</button>` : ''}</div>`).join('')}</div>` : '<p class="mut small">Nobody uses it on this device yet.</p>'}
    ${faceOn(A.user.id) ? '' : `<button class="btn" data-act="fc_on" style="margin-top:10px">Turn on for me (${esc(A.user.name)})</button>`}</div>`;
  const csCard = `<div class="card" style="max-width:720px;margin-bottom:16px"><h2>📺 Customer screen</h2><p class="mut small">Turn this device (an old phone or tablet facing the customer) into a screen that shows the bill as the cashier adds items, the total in US$ and L$, and your Orange Money / MoMo numbers. It follows one till. To stop it, tap ⋯ in the corner and enter a manager PIN.</p>
    <div class="row"><select id="cs-dev">${S.all('devices').filter(x => x.id !== d.id).map(x => `<option value="${esc(x.code)}">${esc(x.name)} (${esc(x.code)})</option>`).join('') || '<option value="">No other device yet</option>'}</select><button class="btn go" style="flex:none" data-act="cs_start">Start</button></div></div>`;
  const demoCard = `<div class="card" style="max-width:720px;margin-bottom:16px"><h2>🎓 Training demo</h2><p class="mut small">A copy of the app full of fake numbers for teaching staff. It never touches the real business and keeps its own data on this device.</p><a class="btn go" href="demo.html" target="_blank" rel="noopener">Open the training demo</a></div>`;
  return demoCard + faceCard + csCard + `<div class="card" style="max-width:720px;margin-bottom:16px"><h2>This device</h2>
    <p><b>${esc(d.name)}</b> · code <b>${esc(d.code)}</b> (receipt numbers start with ${esc(d.code)}-)<br><span class="mut small">Signed in as ${esc(acc.email || '')} (${acc.role === 'owner' ? 'owner login' : 'staff devices login'})</span></p>
    <p class="mut small">${st.online ? 'Online' : 'Offline'} · ${S.pendingCount()} change(s) waiting to upload · last sync ${st.last ? dtm(st.last) : 'not yet'}</p>
    ${st.error ? `<div class="warnbox">${esc(st.error)}</div>` : ''}
    ${S.meta.dbUpdate ? `<div class="warnbox"><b>Database update needed.</b> This version needs a small update to the database. Nothing is lost: the records wait on this device. Open Supabase → SQL Editor and run the newest update file in the <b>supabase</b> folder on GitHub, then tap Sync now.<br><span class="small">${esc(S.meta.dbUpdate.msg || '')}</span></div>` : ''}
    <div class="row"><button class="btn" data-act="dv_sync">Sync now</button><button class="btn danger" data-act="dv_signout">Sign this device out</button></div></div>
    ${acc.role === 'owner' ? `<div class="card" style="max-width:720px;margin-bottom:16px"><h2>Staff devices login</h2>
      <p class="mut small">Staff phones and tablets sign in with a separate login, so the owner's password stays private. Create it first in Supabase → Authentication → Add user, then allow it here.</p>
      <div class="row"><label class="f" style="margin:0">Login email<input id="dv-email" type="email" value="info.capitalgrilloffice+devices@gmail.com"></label></div>
      <div class="row" style="margin-top:10px"><button class="btn go" data-act="dv_allow">Allow this login</button><button class="btn danger" data-act="dv_block">Block this login</button></div></div>` : ''}
    <div class="card" style="max-width:720px"><h2>Devices</h2>${M.ownerOK(A.user) ? '<p class="mut small" style="margin:0">The owner can remove a lost, stolen or old device. It signs itself out and its data is cleared the next time it goes online. Sales it already uploaded stay safe.</p>' : ''}
    <div class="list" style="margin-top:10px">${S.all('devices').sort((a, b) => String(b.last_seen || '').localeCompare(String(a.last_seen || ''))).map(x => `<div class="li"><div class="grow"><b>${esc(x.name)}</b> <span class="tag">${esc(x.code)}</span>${x.id === d.id ? ' <span class="tag green">this device</span>' : ''}<br><span class="mut small">${x.last_seen ? 'Last online ' + dtm(x.last_seen) : 'Not seen yet'}</span></div>${M.ownerOK(A.user) && x.id !== d.id ? `<button class="btn sm danger" data-act="dv_remove" data-id="${x.id}">Remove</button>` : ''}</div>`).join('')}</div>
    ${errs.length ? `<h3 style="margin-top:14px">Upload problems</h3><p class="mut small">${errs.slice(-5).map(e => esc(dtm(e.at) + ' · ' + e.table + ' · ' + e.msg)).join('<br>')}</p>` : ''}</div>`;
}
acts.dv_sync = async () => { await Y.run(); toast(Y.status.error ? 'Sync problem: ' + Y.status.error : 'Up to date'); render(); };
acts.dv_allow = async () => { try { await Y.rpc('add_device_account', { device_email: $('#dv-email').value.trim() }); toast('Allowed. Staff devices can now sign in with it.'); } catch (e) { toast(e.message); } };
acts.dv_block = async () => { if (!(await ask('Block this login?', 'Every device signed in with it stops syncing straight away.', 'Block', true))) return; try { await Y.rpc('remove_device_account', { device_email: $('#dv-email').value.trim() }); toast('Blocked'); } catch (e) { toast(e.message); } };
acts.dv_remove = async el => {
  const x = S.get('devices', el.dataset.id); if (!x || !M.ownerOK(A.user)) return;
  const ok = await approve(`Remove the device "${x.name}" (${x.code}). It will be signed out and cleared the next time it is online.`, true); if (!ok) return;
  S.remove('devices', x);
  M.log('Removed a device', `${x.name} (${x.code}) · ${ok.reason} · by ${ok.by}`);
  closeModal(); toast(x.name + ' removed'); render();
};
acts.dv_signout = async () => {
  if (S.pendingCount()) return toast('Some changes have not uploaded yet. Connect to the internet and sync first.');
  if (!(await ask('Sign this device out?', 'The data is removed from this device (it stays safe online). You will need the login email and password to use it again.', 'Sign out', true))) return;
  await Y.signOut(); await S.wipe(); try { localStorage.removeItem('cgpos-user'); } catch (e) {}
  location.reload();
};

// ---------- backup ----------
acts.st_backup = async () => { await downloadBackup(); render(); };

acts.fc_off = el => { faceOff(el.dataset.id); M.log('Turned off face / fingerprint unlock', (S.get('staff', el.dataset.id) || {}).name || ''); toast('Turned off'); render(); };
acts.fc_on = async () => { if (!(await faceAvailable())) return toast('This device has no Face ID, fingerprint or Windows Hello set up'); startFaceSetup(); setTimeout(render, 1500); };

acts.cs_start = async () => { const c = $('#cs-dev').value; if (!c) return toast('Set up the till first'); if (!(await ask('Start the customer screen?', 'This device will only show the bill of that till until a manager stops it.', 'Start'))) return; A.user = null; try { localStorage.removeItem('cgpos-user'); } catch (e) {} startCscreen(c); };

// ---------- happy hour for many items at once ----------
acts.hh_open = () => {
  const cats = S.all('categories').sort((a, b) => (a.sort || 0) - (b.sort || 0)), WDN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const on = S.all('menu_items', m => m.special && m.special.price != null);
  openModal(`${mhead('🍹 Happy hour')}
    <p class="mut" style="margin-top:0">Make items cheaper at set hours. The till uses the special price by itself during those hours, and the normal price the rest of the time. Staff cannot give it at the wrong time.</p>
    <label class="f">Which items<select id="hh-cat"><option value="area:Drinks">All drinks</option><option value="area:Food">All food</option>${cats.map(c => `<option value="cat:${c.id}">${esc(c.name)} (${esc(c.area)})</option>`).join('')}</select></label>
    <div class="grid2"><label class="f">Discount %<input id="hh-pct" type="number" inputmode="numeric" value="20" min="1" max="90"></label><span></span>
    <label class="f">From<input id="hh-from" type="time" value="17:00"></label><label class="f">To<input id="hh-to" type="time" value="19:00"></label></div>
    <p class="mut small" style="margin:0 0 6px">Days (none ticked = every day)</p>
    <div class="chips" style="flex-wrap:wrap;margin-bottom:12px">${WDN.map((d, i) => `<label class="chip"><input type="checkbox" class="hh-d" value="${i}" ${i >= 1 && i <= 5 ? 'checked' : ''}> ${d}</label>`).join('')}</div>
    <button class="btn pri block lg" data-act="hh_save">Start happy hour</button>
    ${on.length ? `<div class="sep"></div><p class="small"><b>${on.length} item(s)</b> have a special now.</p><button class="btn danger block" data-act="hh_clear">Stop all happy hour prices</button>` : ''}`);
};
acts.hh_save = async () => {
  const [k, id] = $('#hh-cat').value.split(':'), pct = Math.min(90, Math.max(1, Number($('#hh-pct').value) || 0));
  const from = $('#hh-from').value || '17:00', to = $('#hh-to').value || '19:00', days = [...document.querySelectorAll('.hh-d')].filter(i => i.checked).map(i => Number(i.value));
  const L = S.all('menu_items', m => m.active !== false && (k === 'area' ? m.area === id : m.category_id === id));
  if (!L.length) return toast('No items there');
  const ok = await approve(`Happy hour: ${pct}% off ${L.length} item(s), ${from}–${to}`); if (!ok) return;
  for (const m of L) { const p = Number(m.price) * (1 - pct / 100); m.special = { price: m.currency === 'LRD' ? Math.round(p / 5) * 5 : Math.round(p * 4) / 4, from, to, days: days.length === 7 ? [] : days }; S.save('menu_items', m); }
  M.log('Set happy hour', `${pct}% off ${L.length} item(s) ${from}–${to} · approved by ${ok.by}`);
  closeModal(); toast('Happy hour set for ' + L.length + ' item(s)'); render();
};
acts.hh_clear = async () => {
  const L = S.all('menu_items', m => m.special); const ok = await approve(`Stop happy hour on ${L.length} item(s)`); if (!ok) return;
  for (const m of L) { m.special = null; S.save('menu_items', m); }
  M.log('Stopped happy hour', L.length + ' item(s) · approved by ' + ok.by); closeModal(); toast('Happy hour stopped'); render();
};

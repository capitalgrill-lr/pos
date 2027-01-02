// Sold-out counts ("item counters"): the kitchen or bar says how many portions of a dish are left today.
// Each sale counts down; at 0 the item shows "Sold out" on the till and cannot be added.
// Stored as stock moves (ref "portions:<menu item id>") on one hidden stock item, so nothing new is needed in the database.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, nowIso, toast, dayKey } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead } from '../ui.js';

function holder() {
  let h = S.all('stock_items', s => s.unit === 'portions today')[0] || S.rawAll('stock_items').find(s => s.unit === 'portions today' && !s.deleted);
  if (!h) h = S.save('stock_items', { name: 'Daily portions (kitchen counts)', unit: 'portions today', reorder_level: 0, active: false });
  return h;
}
// { menuItemId: portions left } for items counted today.
export function portionsMap() {
  const st = M.settings(), today = M.today(), last = {};
  for (const m of S.all('stock_moves', m => /^portions(-off)?:/.test(m.ref || '') && m.at && dayKey(m.at, st.dayEnd) === today)) {
    const id = m.ref.split(':')[1]; if (!last[id] || m.at > last[id].at) last[id] = m;
  }
  const out = {}, ids = Object.keys(last).filter(id => last[id].ref.startsWith('portions:'));
  if (!ids.length) return out;
  const used = {};
  for (const l of S.all('order_items', l => !l.void && ids.includes(l.item_id) && l.created_at >= last[l.item_id].at)) {
    const o = S.get('orders', l.order_id); if (!o || o.status === 'void') continue;
    used[l.item_id] = (used[l.item_id] || 0) + Number(l.qty);
  }
  for (const id of ids) out[id] = Math.max(0, Number(last[id].qty) - (used[id] || 0));
  return out;
}

let area = 'Food';
acts.pt_open = el => { area = (el && el.dataset.v) || area; draw(); };
acts.pt_area = el => { area = el.dataset.v; draw(); };
function draw() {
  const left = portionsMap();
  const items = S.all('menu_items', m => m.active !== false && m.area === area).sort((a, b) => a.name.localeCompare(b.name));
  openModal(`${mhead("Today's portions")}
    <p class="mut" style="margin-top:0">Type how many of each item you can still make today. The till counts down and shows <b>Sold out</b> at 0. Leave empty for items you don't count. It starts fresh every day.</p>
    <div class="chips" style="margin-bottom:10px">${[...new Set(S.all('menu_items').map(m => m.area))].map(a => `<button class="chip${a === area ? ' on' : ''}" data-act="pt_area" data-v="${esc(a)}">${esc(a)}</button>`).join('')}</div>
    <div class="list">${items.map(m => `<div class="li"><div class="grow"><b>${esc(m.name)}</b>${m.id in left ? `<br><span class="small ${left[m.id] ? '' : 'red-t'}">${left[m.id] ? left[m.id] + ' left now' : 'Sold out'}</span>` : ''}</div>
      <input class="pt-n" data-id="${m.id}" type="number" inputmode="numeric" min="0" placeholder="—" value="${m.id in left ? left[m.id] : ''}" style="width:80px;text-align:center"></div>`).join('') || '<p class="mut">No items.</p>'}</div>
    <button class="btn pri block lg" style="margin-top:12px" data-act="pt_save">Save counts</button>`, { wide: true });
}
acts.pt_save = () => {
  const left = portionsMap(), h = holder(), now = nowIso(); let n = 0;
  for (const i of document.querySelectorAll('.pt-n')) {
    const id = i.dataset.id, v = i.value.trim();
    if (v === '' && id in left) { S.save('stock_moves', { stock_item_id: h.id, kind: 'adjust', qty: 0, ref: 'portions-off:' + id, by_name: A.user.name, at: now }); n++; }
    else if (v !== '' && Number(v) !== left[id]) { S.save('stock_moves', { stock_item_id: h.id, kind: 'count', qty: Math.max(0, Math.floor(Number(v))), ref: 'portions:' + id, by_name: A.user.name, at: now }); n++; }
  }
  if (n) M.log("Set today's portions", n + ' item(s)');
  closeModal(); toast(n ? 'Counts saved' : 'Nothing changed'); render();
};

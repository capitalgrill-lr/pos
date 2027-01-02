// Stock: what is in the store, deliveries, waste, stock counts, and low-stock warnings.
// Menu items can be linked to a stock item, so every paid sale takes it out of stock automatically.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, money, nowIso, toast, dtm } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, approve } from '../ui.js';
import * as P from './purchases.js';

const SIGN = { purchase: 1, return: 1, sale: -1, waste: -1, adjust: 1, count: 1 };
const KIND = { purchase: 'Delivery', return: 'Returned (sale voided)', sale: 'Sold', waste: 'Used / spoiled', adjust: 'Correction', count: 'Stock count' };

export function onHand(itemId) {
  return S.all('stock_moves', m => m.stock_item_id === itemId).reduce((a, m) => a + SIGN[m.kind] * Number(m.qty), 0);
}
const fmtQ = n => (Math.round(n * 100) / 100).toLocaleString('en-US');

// Cost of one portion, in the item's currency.
export function recipeCost(recipe, cur) {
  const r = M.rate(); let usdCost = 0, known = true;
  for (const x of recipe || []) { const s = S.get('stock_items', x.stock_item_id); if (!s || s.cost == null) { known = false; continue; } usdCost += x.qty * Number(s.cost) / (s.cost_currency === 'LRD' ? r : 1); }
  return { cost: cur === 'LRD' ? usdCost * r : usdCost, known };
}
// What one sale of a menu item takes out of stock: its recipe, or the one linked stock item.
export function usesOf(mi) {
  if (mi.recipe && mi.recipe.length) return mi.recipe.map(r => ({ id: r.stock_item_id, qty: Number(r.qty) }));
  return mi.stock_item_id ? [{ id: mi.stock_item_id, qty: Number(mi.stock_per_sale) || 1 }] : [];
}
// Cost of one sale in US$ (recipe or linked stock item), or null when not known.
export function unitCostUsd(mi) {
  const r = M.rate(); let c = 0, any = false;
  for (const u of usesOf(mi)) { const s = S.get('stock_items', u.id); if (!s || s.cost == null) continue; any = true; c += u.qty * Number(s.cost) / (s.cost_currency === 'LRD' ? r : 1); }
  return any ? c : null;
}
// Called when a bill is paid (sign -1) or a paid sale is voided (sign +1).
// What a bill should take out of stock, per stock item.
export function stockNeed(order) {
  const tot = {};
  for (const l of M.orderLines(order.id).filter(l => !l.void && l.item_id)) { const mi = S.get('menu_items', l.item_id); if (!mi) continue; for (const u of usesOf(mi)) tot[u.id] = (tot[u.id] || 0) + Number(l.qty) * u.qty; }
  return tot;
}
// What has actually been taken out for this bill so far (sales minus returns).
export function stockTaken(order) {
  const t = {};
  for (const m of S.all('stock_moves', m => m.ref === order.number && (m.kind === 'sale' || m.kind === 'return'))) t[m.stock_item_id] = (t[m.stock_item_id] || 0) + (m.kind === 'sale' ? 1 : -1) * Number(m.qty);
  return t;
}
// Sale: bring this bill's stock to exactly what it should be (never takes it twice).
// Void (sign +1): put back whatever was taken.
export function stockForOrder(order, sign) {
  const need = sign < 0 ? stockNeed(order) : {}, had = stockTaken(order);
  for (const id of new Set([...Object.keys(need), ...Object.keys(had)])) {
    const d = Math.round(((need[id] || 0) - (had[id] || 0)) * 1000) / 1000; if (!d) continue;
    S.save('stock_moves', { stock_item_id: id, kind: d > 0 ? 'sale' : 'return', qty: Math.abs(d), ref: order.number, by_name: S.ctx.actor || '', at: nowIso() });
  }
}
export const lowStock = () => S.all('stock_items', s => s.active !== false && Number(s.reorder_level) > 0 && onHand(s.id) <= Number(s.reorder_level));

let q = '', onlyLow = false, stab = 'stock';
acts.sk_tab = el => { stab = el.dataset.v; render(); };
export function vStock() {
  const mgr = M.isMgr(A.user);
  if (!mgr) stab = 'stock';
  const tabs = mgr ? `<div class="chips" style="margin-bottom:14px">${[['stock', 'Stock'], ['purchases', 'Purchases'], ['suppliers', 'Suppliers'], ['food', 'Food cost']].map(([k, l]) => `<button class="chip${stab === k ? ' on' : ''}" data-act="sk_tab" data-v="${k}">${l}</button>`).join('')}</div>` : '';
  if (stab !== 'stock') return `<div class="page-h"><h1>Stock</h1></div>${tabs}${({ purchases: P.vPurchases, suppliers: P.vSuppliers, food: P.vFoodCost })[stab]()}`;
  return stockList(tabs);
}
function stockList(tabs) {
  const items = S.all('stock_items', s => s.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const low = new Set(lowStock().map(s => s.id));
  const list = items.filter(s => (!q || s.name.toLowerCase().includes(q.toLowerCase())) && (!onlyLow || low.has(s.id)));
  const mgr = M.isMgr(A.user);
  const value = items.reduce((a, s) => a + Math.max(0, onHand(s.id)) * (Number(s.cost) || 0) / (s.cost_currency === 'LRD' ? M.rate() : 1), 0);
  return `<div class="page-h"><div><h1>Stock</h1><span class="mut small">${items.length} items · ${low.size ? `<b style="color:var(--flame-d)">${low.size} running low</b>` : 'nothing running low'}${value ? ' · stock value about ' + money(value, 'USD') : ''}</span></div>
    ${mgr ? '<button class="btn pri" data-act="sk_edit" data-id="">+ Stock item</button>' : ''}</div>${tabs}
    <div class="row" style="margin-bottom:12px"><input placeholder="Search stock" value="${esc(q)}" data-in="sk_q"><button class="chip${onlyLow ? ' on' : ''}" style="flex:none" data-act="sk_low">Running low</button></div>
    <div class="list">${list.map(s => { const n = onHand(s.id), isLow = low.has(s.id); return `<button class="li" data-act="sk_open" data-id="${s.id}">
      <div class="grow"><b>${esc(s.name)}</b>${isLow ? ' <span class="tag red">low</span>' : ''}<br><span class="mut small">${s.reorder_level ? 'Reorder at ' + fmtQ(s.reorder_level) + ' · ' : ''}${S.all('menu_items', m => m.stock_item_id === s.id || (m.recipe || []).some(r => r.stock_item_id === s.id)).map(m => esc(m.name)).join(', ') || 'not linked to the menu'}</span></div>
      <b class="num" style="font-size:18px${n < 0 ? ';color:var(--flame-d)' : ''}">${fmtQ(n)} <small class="mut">${esc(s.unit)}</small></b></button>`; }).join('') || `<p class="empty">${items.length ? 'Nothing matches.' : 'No stock items yet. Add drinks, gas, rice, chicken… and link them to the menu so sales take them out of stock.'}</p>`}</div>`;
}
inputs.sk_q = el => { q = el.value; render(); };
acts.sk_low = () => { onlyLow = !onlyLow; render(); };

acts.sk_edit = el => {
  const s = el.dataset.id ? S.get('stock_items', el.dataset.id) : null;
  const menu = S.all('menu_items', m => m.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  const linked = new Set(s ? S.all('menu_items', m => m.stock_item_id === s.id).map(m => m.id) : []);
  openModal(`${mhead(s ? 'Edit ' + esc(s.name) : 'New stock item')}
    <div class="grid2"><label class="f">Name<input id="sk-n" value="${esc(s ? s.name : '')}" placeholder="Heineken bottle, Cooking gas, Rice 25kg…" autofocus></label>
    <label class="f">Counted in<input id="sk-u" value="${esc(s ? s.unit : 'bottle')}" list="sk-units"><datalist id="sk-units">${['bottle', 'can', 'piece', 'carton', 'crate', 'kg', 'bag', 'litre', 'gallon', 'plate', 'cylinder'].map(u => `<option value="${u}">`).join('')}</datalist></label>
    <label class="f">Warn me when it gets down to<input id="sk-r" type="number" inputmode="decimal" value="${s ? s.reorder_level : ''}"></label>
    <label class="f">Cost per ${esc(s ? s.unit : 'unit')}<div class="row" style="margin-top:5px"><input id="sk-c" type="number" inputmode="decimal" value="${s && s.cost != null ? s.cost : ''}"><select id="sk-cc" style="flex:none;width:90px"><option value="LRD">L$</option><option value="USD" ${s && s.cost_currency === 'USD' ? 'selected' : ''}>US$</option></select></div></label></div>
    <label class="f">Sold through these menu items (each sale takes 1 out of stock)<select id="sk-m" multiple size="6" style="height:auto">${menu.map(m => `<option value="${m.id}" ${linked.has(m.id) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
    <p class="mut small" style="margin-top:-6px">Hold Ctrl (or long-press on phones) to pick more than one.</p>
    ${s ? '' : '<label class="f">How many do you have now<input id="sk-start" type="number" inputmode="decimal" value="0"></label>'}
    <div class="row"><button class="btn pri" data-act="sk_save" data-id="${s ? s.id : ''}">Save</button>${s ? `<button class="btn danger" data-act="sk_del" data-id="${s.id}">Remove</button>` : ''}</div>`, { wide: true });
};
acts.sk_save = el => {
  const s = el.dataset.id ? S.get('stock_items', el.dataset.id) : null, name = $('#sk-n').value.trim();
  if (!name) return toast('Enter the name');
  const c = $('#sk-c').value;
  const row = S.save('stock_items', Object.assign(s || { active: true }, { name, unit: $('#sk-u').value.trim() || 'piece', reorder_level: Number($('#sk-r').value) || 0, cost: c === '' ? null : Number(c), cost_currency: $('#sk-cc').value }));
  const pick = new Set([...$('#sk-m').selectedOptions].map(o => o.value));
  for (const m of S.all('menu_items')) {
    if (pick.has(m.id) && m.stock_item_id !== row.id) { m.stock_item_id = row.id; m.stock_per_sale = 1; S.save('menu_items', m); }
    else if (!pick.has(m.id) && m.stock_item_id === row.id) { m.stock_item_id = null; S.save('menu_items', m); }
  }
  const start = s ? 0 : Number(($('#sk-start') || {}).value) || 0;
  if (start) S.save('stock_moves', { stock_item_id: row.id, kind: 'count', qty: start, ref: 'Opening stock', by_name: A.user.name, at: nowIso() });
  M.log(s ? 'Changed a stock item' : 'Added a stock item', name);
  closeModal(); render();
};
acts.sk_del = async el => {
  const s = S.get('stock_items', el.dataset.id);
  const ok = await approve('Remove stock item ' + s.name, false); if (!ok) return;
  s.active = false; S.save('stock_items', s);
  for (const m of S.all('menu_items', m => m.stock_item_id === s.id)) { m.stock_item_id = null; S.save('menu_items', m); }
  closeModal(); render();
};

acts.sk_open = el => {
  const s = S.get('stock_items', el.dataset.id), n = onHand(s.id);
  const moves = S.all('stock_moves', m => m.stock_item_id === s.id).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40);
  openModal(`${mhead(esc(s.name))}
    <div class="due"><div><small>In stock now</small><strong class="num">${fmtQ(n)} ${esc(s.unit)}</strong></div>${s.reorder_level ? `<div style="text-align:right"><small>Reorder at</small><b>${fmtQ(s.reorder_level)}</b></div>` : ''}</div>
    <div class="grid2" style="gap:10px;margin-bottom:14px">
      <button class="btn go" data-act="sk_mv" data-id="${s.id}" data-v="purchase">+ Delivery received</button>
      <button class="btn" data-act="sk_mv" data-id="${s.id}" data-v="waste">− Used / spoiled</button>
      <button class="btn" data-act="sk_mv" data-id="${s.id}" data-v="count">Count it</button>
      ${M.isMgr(A.user) ? `<button class="btn" data-act="sk_edit" data-id="${s.id}">Edit</button>` : ''}</div>
    ${(() => { const h = P.priceHistory(s.id); return h.length ? `<h3>Price paid</h3><p class="small" style="margin:4px 0 12px">${h.map(m => `<span class="tag" style="margin:2px">${new Date(m.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · ${money(m.cost, s.cost_currency || 'USD')}</span>`).join('')}</p>` : ''; })()}
    <h3>History</h3><table><tbody>${moves.map(m => `<tr><td class="small">${dtm(m.at)}<br><span class="mut">${esc(KIND[m.kind])}${m.ref ? ' · ' + esc(m.ref) : ''}${m.by_name ? ' · ' + esc(m.by_name) : ''}</span></td><td class="n"><b>${SIGN[m.kind] * m.qty > 0 ? '+' : ''}${fmtQ(SIGN[m.kind] * m.qty)}</b></td></tr>`).join('') || '<tr><td class="mut">Nothing yet</td></tr>'}</tbody></table>`, { wide: true });
};
acts.sk_mv = el => {
  const s = S.get('stock_items', el.dataset.id), k = el.dataset.v;
  const title = { purchase: 'Delivery received', waste: 'Used or spoiled', count: 'Count ' + s.name }[k];
  openModal(`${mhead(esc(title))}
    <label class="f">${k === 'count' ? `How many ${esc(s.unit)} are there now` : `How many ${esc(s.unit)}`}<input id="mv-q" type="number" inputmode="decimal" autofocus></label>
    ${k === 'purchase' ? `<div class="grid2"><label class="f">Supplier / note<input id="mv-r" placeholder="Supplier name, invoice no."></label><label class="f">Cost per ${esc(s.unit)} (optional)<input id="mv-c" type="number" inputmode="decimal" value="${s.cost ?? ''}"></label></div>` : `<label class="f">Note${k === 'waste' ? ' (what happened)' : ''}<input id="mv-r"></label>`}
    <button class="btn pri block lg" data-act="sk_mvgo" data-id="${s.id}" data-v="${k}">Save</button>`);
};
acts.sk_mvgo = el => {
  const s = S.get('stock_items', el.dataset.id), k = el.dataset.v, v = parseFloat($('#mv-q').value), ref = ($('#mv-r') || {}).value?.trim() || '';
  if (isNaN(v) || v < 0 || (k !== 'count' && v === 0)) return toast('Enter the number');
  if (k === 'waste' && !ref) return toast('Write what happened');
  const qty = k === 'count' ? v - onHand(s.id) : v;
  if (k === 'count' && Math.abs(qty) < 1e-9) { toast('Correct, nothing to change'); return acts.sk_open({ dataset: { id: s.id } }); }
  const cost = k === 'purchase' && $('#mv-c').value !== '' ? Number($('#mv-c').value) : null;
  S.save('stock_moves', { stock_item_id: s.id, kind: k, qty, cost, ref: k === 'count' ? (ref || 'Counted ' + v) : ref, by_name: A.user.name, at: nowIso() });
  if (cost != null && cost !== Number(s.cost)) { s.cost = cost; S.save('stock_items', s); }
  M.log({ purchase: 'Received stock', waste: 'Wrote off stock', count: 'Counted stock' }[k], `${s.name} · ${k === 'count' ? 'counted ' + v + ' (' + (qty > 0 ? '+' : '') + fmtQ(qty) + ')' : fmtQ(v) + ' ' + s.unit}${ref ? ' · ' + ref : ''}`);
  toast('Saved'); render(); acts.sk_open({ dataset: { id: s.id } });
};

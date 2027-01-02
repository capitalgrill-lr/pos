// Buying: suppliers, purchase orders, deliveries into stock, what we owe each supplier, and price history.
// Also the food-cost list: what each plate costs to make (from its recipe) against what it sells for.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, nowIso, toast, dtm, dayKey } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, approve, ask } from '../ui.js';
import { sendMenu } from '../send.js';
import * as K from '../pdfkit.js';
import { saveBlob } from '../print.js';
import { unitCostUsd, onHand } from './stock.js';
import { shiftId } from './shifts.js';

const today = () => new Date().toISOString().slice(0, 10);
const paidOf = p => (p.payments || []).reduce((a, x) => a + Number(x.amount), 0);
const owedOf = p => p.status === 'received' ? Math.max(0, Number(p.total) - paidOf(p)) : 0;
const items = () => S.all('stock_items', s => s.active !== false).sort((a, b) => a.name.localeCompare(b.name));
const fmtQ = n => (Math.round(n * 1000) / 1000).toLocaleString('en-US');
const owedUsd = p => owedOf(p) / (p.currency === 'LRD' ? M.rate() : 1);

// ---------------- purchases ----------------
let pFilter = 'open';
export function vPurchases() {
  const all = S.all('purchases', p => p.status !== 'cancelled').sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.created_at.localeCompare(a.created_at));
  const list = all.filter(p => pFilter === 'all' ? true : pFilter === 'open' ? p.status === 'ordered' : pFilter === 'owe' ? owedOf(p) > 0.004 : true);
  const owe = all.reduce((a, p) => a + owedUsd(p), 0), late = all.filter(p => owedOf(p) > 0.004 && p.due_date && p.due_date < today());
  return `<div class="row" style="margin-bottom:12px;flex-wrap:wrap"><button class="btn pri" style="flex:none" data-act="pu_new">+ Purchase order</button><button class="btn go" style="flex:none" data-act="pu_suggest">✨ Suggested orders from stock</button></div>
    <div class="chips" style="margin-bottom:12px">${[['open', 'Waiting for delivery'], ['owe', 'Not fully paid'], ['all', 'All']].map(([k, l]) => `<button class="chip${pFilter === k ? ' on' : ''}" data-act="pu_f" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="cards3" style="margin-bottom:12px"><div class="card"><small class="mut">We owe suppliers</small><div class="big num">${usd(owe)}</div><span class="mut small">${late.length ? `<b style="color:var(--flame-d)">${late.length} overdue</b>` : 'nothing overdue'}</span></div>
      <div class="card"><small class="mut">Waiting for delivery</small><div class="big num">${all.filter(p => p.status === 'ordered').length}</div></div></div>
    <div class="list">${list.map(p => `<button class="li" data-act="pu_open" data-id="${p.id}"><div class="grow"><b>${esc(p.number)} · ${esc(p.supplier_name || 'No supplier')}</b> ${p.status === 'ordered' ? '<span class="tag gold">ordered</span>' : owedOf(p) > 0.004 ? `<span class="tag red">owe ${money(owedOf(p), p.currency)}</span>` : '<span class="tag green">paid</span>'}<br>
      <span class="mut small">${esc(p.date || '')} · ${(p.lines || []).length} item(s)${p.due_date && owedOf(p) > 0.004 ? ' · due ' + esc(p.due_date) : ''}</span></div><b class="num">${money(p.total, p.currency)}</b></button>`).join('') || '<p class="empty">No purchases here. Make a purchase order when you buy from a supplier, then receive it into stock.</p>'}</div>`;
}
acts.pu_f = el => { pFilter = el.dataset.v; render(); };

const lineRow = l => `<div class="row pl" style="margin-bottom:8px;flex-wrap:wrap"><select class="pl-i" data-in="pu_calc" style="flex:2 1 180px"><option value="">Choose item…</option>${items().map(s => `<option value="${s.id}" ${l.stock_item_id === s.id ? 'selected' : ''}>${esc(s.name)} (${esc(s.unit)})</option>`).join('')}</select>
  <input class="pl-q" type="number" inputmode="decimal" step="any" placeholder="Qty" value="${l.qty ?? ''}" data-in="pu_calc" style="flex:1 1 70px"><input class="pl-c" type="number" inputmode="decimal" step="any" placeholder="Cost each" value="${l.cost ?? ''}" data-in="pu_calc" style="flex:1 1 90px"><button class="btn sm ghost" style="flex:none" data-act="pu_rm">✕</button></div>`;
acts.pu_new = el => editPurchase(null);
function editPurchase(p) {
  const sups = S.all('suppliers').sort((a, b) => a.name.localeCompare(b.name));
  if (!items().length) return toast('Add stock items first');
  openModal(`${mhead(p ? 'Edit ' + esc(p.number) : 'New purchase order')}
    <div class="grid2"><label class="f">Supplier<select id="pu-s"><option value="">—</option>${sups.map(s => `<option value="${s.id}" ${p && p.supplier_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    <label class="f">Date<input id="pu-d" type="date" value="${esc(p ? p.date : today())}"></label>
    <label class="f">Currency<select id="pu-c" data-in="pu_calc"><option value="USD">US$</option><option value="LRD" ${p && p.currency === 'LRD' ? 'selected' : ''}>L$</option></select></label>
    <label class="f">Pay by (if credit)<input id="pu-due" type="date" value="${esc(p ? p.due_date || '' : '')}"></label></div>
    <h3 style="margin-bottom:8px">Items</h3><div id="pu-lines">${((p && p.lines) || [{}]).map(lineRow).join('')}</div>
    <button class="btn sm" data-act="pu_add">+ Item</button>
    <div class="tot big" style="display:flex;justify-content:space-between;margin:12px 0;font-weight:800;font-size:18px"><span>Total</span><span id="pu-tot">—</span></div>
    <label class="f">Notes<input id="pu-n" value="${esc(p ? p.notes || '' : '')}"></label>
    <div class="row"><button class="btn pri" data-act="pu_save" data-id="${p ? p.id : ''}">Save order</button>${sups.length ? '' : '<button class="btn" data-act="su_edit" data-id="">+ Supplier</button>'}</div>`, { wide: true });
  acts.pu_calc();
}
acts.pu_add = () => $('#pu-lines').insertAdjacentHTML('beforeend', lineRow({}));
acts.pu_rm = el => { el.closest('.pl').remove(); acts.pu_calc(); };
const readLines = () => [...document.querySelectorAll('#pu-lines .pl')].map(r => { const s = S.get('stock_items', r.querySelector('.pl-i').value); return s ? { stock_item_id: s.id, name: s.name, unit: s.unit, qty: parseFloat(r.querySelector('.pl-q').value) || 0, cost: parseFloat(r.querySelector('.pl-c').value) || 0 } : null; }).filter(l => l && l.qty > 0);
acts.pu_calc = inputs.pu_calc = () => { const t = $('#pu-tot'); if (t) t.textContent = money(readLines().reduce((a, l) => a + l.qty * l.cost, 0), $('#pu-c').value); };
inputs.pu_calc = el => {
  if (el.classList.contains('pl-i')) { const s = S.get('stock_items', el.value), c = el.closest('.pl').querySelector('.pl-c'); if (s && s.cost != null && !c.value) c.value = s.cost; }
  acts.pu_calc();
};
acts.pu_save = el => {
  const p = el.dataset.id ? S.get('purchases', el.dataset.id) : null, lines = readLines();
  if (!lines.length) return toast('Add at least one item with a quantity');
  const sup = S.get('suppliers', $('#pu-s').value);
  const row = S.save('purchases', Object.assign(p || { number: M.nextNumber('PO'), status: 'ordered', payments: [] }, { supplier_id: sup ? sup.id : null, supplier_name: sup ? sup.name : '', date: $('#pu-d').value || today(), currency: $('#pu-c').value,
    lines, total: Math.round(lines.reduce((a, l) => a + l.qty * l.cost, 0) * 100) / 100, due_date: $('#pu-due').value || null, notes: $('#pu-n').value.trim() || null }));
  M.log(p ? 'Changed a purchase order' : 'Made a purchase order', `${row.number} · ${row.supplier_name} · ${money(row.total, row.currency)}`);
  closeModal(); render(); openPurchase(row.id);
};
acts.pu_open = el => openPurchase(el.dataset.id);
function openPurchase(id) {
  const p = S.get('purchases', id), sup = p.supplier_id && S.get('suppliers', p.supplier_id), owed = owedOf(p);
  openModal(`${mhead(esc(p.number) + ' · ' + esc(p.supplier_name || 'No supplier'))}
    <div class="due"><div><small>${p.status === 'ordered' ? 'Ordered' : owed > 0.004 ? 'Still to pay' : 'Paid in full'}</small><strong class="num">${money(p.status === 'ordered' ? p.total : owed, p.currency)}</strong></div><div style="text-align:right"><small>Total</small><b class="num">${money(p.total, p.currency)}</b><br><span class="small" style="opacity:.8">${esc(p.date || '')}${p.received_at ? ' · received ' + dtm(p.received_at) : ''}</span></div></div>
    <table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Each</th><th class="n">Total</th></tr></thead><tbody>${(p.lines || []).map(l => `<tr><td>${esc(l.name)}</td><td class="n">${fmtQ(l.qty)} ${esc(l.unit || '')}</td><td class="n">${money(l.cost, p.currency)}</td><td class="n">${money(l.qty * l.cost, p.currency)}</td></tr>`).join('')}</tbody></table>
    ${(p.payments || []).length ? `<h3 style="margin-top:12px">Payments</h3><table><tbody>${p.payments.map(x => `<tr><td>${esc(x.date)} · ${esc(x.method)}${x.ref ? ' · ' + esc(x.ref) : ''} · ${esc(x.by || '')}</td><td class="n">${money(x.amount, p.currency)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${p.notes ? `<p class="mut small">${esc(p.notes)}</p>` : ''}
    ${p.status === 'received' ? `<p class="small" style="margin:8px 0">Received ${p.received_at ? dtm(p.received_at) : ''}${p.received_by ? ' by ' + esc(p.received_by) : ''}.${(p.lines || []).filter(l => l.ordered_qty != null && Number(l.ordered_qty) !== Number(l.qty)).map(l => ` <b>${esc(l.name)}</b>: ordered ${fmtQ(l.ordered_qty)}, came ${fmtQ(l.qty)}.`).join('')}</p>` : ''}
    ${p.receipt_photo ? `<button class="rphoto" data-act="pu_photo" data-id="${p.id}"><img src="${p.receipt_photo}" alt="Supplier receipt"><span>📷 Supplier's receipt · tap to enlarge</span></button>` : p.status === 'received' ? `<label class="btn block" style="margin-top:8px">📷 Add the receipt photo<input type="file" accept="image/*" capture="environment" hidden data-in="pu_addphoto" data-id="${p.id}"></label>` : ''}
    <div class="grid2" style="gap:10px;margin-top:14px">
      ${p.status === 'ordered' ? `<button class="btn go" data-act="pu_recv" data-id="${p.id}">✓ Received into stock</button><button class="btn" data-act="pu_edit" data-id="${p.id}">Edit</button>` : ''}
      ${p.status === 'received' && owed > 0.004 ? `<button class="btn go" data-act="pu_pay" data-id="${p.id}">Pay supplier</button>` : ''}
      <button class="btn" data-act="pu_send" data-id="${p.id}">💬 Send / PDF</button>
      ${p.status === 'ordered' ? `<button class="btn danger" data-act="pu_cancel" data-id="${p.id}">Cancel order</button>` : ''}</div>`, { wide: true });
}
acts.pu_edit = el => editPurchase(S.get('purchases', el.dataset.id));
acts.pu_cancel = async el => {
  const p = S.get('purchases', el.dataset.id);
  if (!(await ask('Cancel ' + esc(p.number) + '?', 'The order is kept in the records as cancelled.', 'Cancel order', true))) return;
  p.status = 'cancelled'; S.save('purchases', p); M.log('Cancelled a purchase order', p.number); render();
};
acts.pu_recv = el => {
  const p = S.get('purchases', el.dataset.id);
  openModal(`${mhead('Receive ' + esc(p.number))}<p class="mut" style="margin-top:0">Check what actually came. Change a quantity or price if it is different from the order.</p>
    ${(p.lines || []).map((l, i) => `<div class="row" style="margin-bottom:8px"><span style="flex:2"><b>${esc(l.name)}</b><br><span class="mut small">ordered ${fmtQ(l.qty)} ${esc(l.unit || '')}</span></span><input class="rv-q" data-i="${i}" type="number" step="any" value="${l.qty}"><input class="rv-c" data-i="${i}" type="number" step="any" value="${l.cost}"></div>`).join('')}
    <label class="f">Supplier's invoice / delivery note number (optional)<input id="rv-ref"></label>
    <label class="f">📷 Photo of the supplier's receipt or delivery note<input id="rv-photo" type="file" accept="image/*" capture="environment"></label>
    <p class="mut small" style="margin-top:-6px">Take a clear photo. It is kept with this delivery so the owner can check it later.</p>
    <button class="btn go block lg" data-act="pu_recvgo" data-id="${p.id}">Add to stock</button>`, { wide: true });
};
acts.pu_recvgo = async el => {
  const p = S.get('purchases', el.dataset.id), ref = $('#rv-ref').value.trim(), now = nowIso();
  const f = $('#rv-photo') && $('#rv-photo').files[0];
  if (f) { try { p.receipt_photo = await shrinkPhoto(f); } catch (e) { return toast(e.message); } }
  else if (!(await ask('No receipt photo?', 'It is best to add a photo of the supplier\'s receipt. Continue without it?', 'Continue'))) return;
  p.lines = (p.lines || []).map(l => ({ ...l, ordered_qty: l.ordered_qty ?? l.qty }));
  const qs = [...document.querySelectorAll('.rv-q')], cs = [...document.querySelectorAll('.rv-c')];
  p.lines = p.lines.map((l, i) => ({ ...l, qty: parseFloat(qs[i].value) || 0, cost: parseFloat(cs[i].value) || 0 })).filter(l => l.qty > 0);
  for (const l of p.lines) {
    const s = S.get('stock_items', l.stock_item_id); if (!s) continue;
    const costIn = p.currency === (s.cost_currency || 'USD') ? l.cost : p.currency === 'LRD' ? l.cost / M.rate() : l.cost * M.rate();
    S.save('stock_moves', { stock_item_id: s.id, kind: 'purchase', qty: l.qty, cost: Math.round(costIn * 100) / 100, ref: p.number + ' · ' + (p.supplier_name || '') + (ref ? ' · ' + ref : ''), by_name: A.user.name, at: now });
    if (Math.abs(costIn - Number(s.cost || 0)) > 0.001) { s.cost = Math.round(costIn * 100) / 100; S.save('stock_items', s); }
  }
  Object.assign(p, { status: 'received', received_at: now, received_by: A.user.name, total: Math.round(p.lines.reduce((a, l) => a + l.qty * l.cost, 0) * 100) / 100, notes: [p.notes, ref && 'Invoice ' + ref].filter(Boolean).join(' · ') || null });
  S.save('purchases', p); M.log('Received a delivery', `${p.number} · ${p.supplier_name} · ${money(p.total, p.currency)}`);
  closeModal(); render(); toast('Added to stock'); openPurchase(p.id);
};
acts.pu_pay = el => {
  const p = S.get('purchases', el.dataset.id);
  openModal(`${mhead('Pay ' + esc(p.supplier_name || 'supplier'))}<div class="grid2"><label class="f">Amount (${p.currency === 'LRD' ? 'L$' : 'US$'})<input id="pp-a" type="number" inputmode="decimal" value="${owedOf(p)}" autofocus></label>
    <label class="f">Paid by<select id="pp-m">${['Cash from the drawer', 'Cash from the office / safe', 'Orange Money', 'MTN MoMo', 'Bank transfer', 'Cheque'].map(m => `<option>${m}</option>`).join('')}</select></label>
    <label class="f">Reference (optional)<input id="pp-r"></label></div>
    <button class="btn go block lg" data-act="pu_paygo" data-id="${p.id}">Save payment</button>
    <p class="mut small">“Cash from the drawer” is also written as an expense today, so the cash count stays right.</p>`);
};
acts.pu_paygo = el => {
  const p = S.get('purchases', el.dataset.id), a = parseFloat($('#pp-a').value), m = $('#pp-m').value;
  if (!(a > 0)) return toast('Enter the amount');
  p.payments = [...(p.payments || []), { date: today(), amount: a, method: m, ref: $('#pp-r').value.trim() || null, by: A.user.name, at: nowIso() }];
  S.save('purchases', p);
  if (m === 'Cash from the drawer') S.save('expenses', { day: M.today(), description: 'Supplier: ' + (p.supplier_name || '') + ' (' + p.number + ')', amount: a, currency: p.currency, taken_by: p.supplier_name || 'Supplier', given_by: A.user.name, shift_id: shiftId() });
  M.log('Paid a supplier', `${p.supplier_name} · ${p.number} · ${money(a, p.currency)} · ${m}`);
  closeModal(); render(); openPurchase(p.id);
};
acts.pu_send = el => {
  const p = S.get('purchases', el.dataset.id), sup = p.supplier_id && S.get('suppliers', p.supplier_id);
  const msg = `Hello ${p.supplier_name || ''}, purchase order *${p.number}* from *${M.bizName()}* (${p.date}):\n\n` + (p.lines || []).map(l => `• ${fmtQ(l.qty)} ${l.unit || ''} ${l.name} @ ${money(l.cost, p.currency)}`).join('\n') + `\n\n*Total: ${money(p.total, p.currency)}*\n\nPlease confirm delivery. Thank you!`;
  sendMenu({ title: 'Purchase order ' + p.number, phone: sup ? sup.phone : '', phoneLabel: "Supplier's WhatsApp number", message: msg, makePdf: () => poPdf(p) });
};
async function poPdf(p) {
  const sup = p.supplier_id && S.get('suppliers', p.supplier_id);
  const P = await K.newDoc('cg', 'Purchase order', [['Number', p.number], ['Date', p.date], ['Status', p.status]], { subtitle: 'To: ' + (p.supplier_name || '') + (sup && sup.phone ? ' · ' + sup.phone : '') });
  K.table(P, [{ h: 'Item', w: 80 }, { h: 'Qty', w: 24, a: 'right' }, { h: 'Each', w: 28, a: 'right' }, { h: 'Total', w: 30, a: 'right' }],
    (p.lines || []).map(l => [l.name, fmtQ(l.qty) + ' ' + (l.unit || ''), money(l.cost, p.currency), money(l.qty * l.cost, p.currency)]), { total: ['Total', '', '', money(p.total, p.currency)] });
  if (p.status === 'received') { K.heading(P, 'Payments'); K.table(P, [{ h: 'Date', w: 30 }, { h: 'Method', w: 80 }, { h: 'Amount', w: 40, a: 'right' }], (p.payments || []).map(x => [x.date, x.method + (x.ref ? ' · ' + x.ref : ''), money(x.amount, p.currency)]), { total: ['', 'Still to pay', money(owedOf(p), p.currency)] }); }
  K.signatures(P, ['Ordered by', 'Received by', 'Supplier']); K.finish(P);
  await saveBlob(P.output('blob'), 'Purchase order ' + p.number + '.pdf', 'application/pdf');
}

// ---------------- suppliers ----------------
export function vSuppliers() {
  const sups = S.all('suppliers').sort((a, b) => a.name.localeCompare(b.name));
  return `<div class="page-h" style="margin-bottom:10px"><span class="mut small">${sups.length} supplier(s)</span><button class="btn pri" data-act="su_edit" data-id="">+ Supplier</button></div>
    <div class="list">${sups.map(s => { const ps = S.all('purchases', p => p.supplier_id === s.id && p.status !== 'cancelled'), owe = ps.reduce((a, p) => a + owedUsd(p), 0), last = ps.map(p => p.date).sort().pop();
      return `<button class="li" data-act="su_open" data-id="${s.id}"><div class="grow"><b>${esc(s.name)}</b>${owe > 0.004 ? ` <span class="tag red">we owe ${usd(owe)}</span>` : ''}<br><span class="mut small">${esc(s.phone || 'no phone')} · ${ps.length} purchase(s)${last ? ' · last ' + esc(last) : ''}${s.notes ? ' · ' + esc(s.notes) : ''}</span></div></button>`; }).join('') || '<p class="empty">No suppliers yet.</p>'}</div>`;
}
acts.su_edit = el => {
  const s = el.dataset.id ? S.get('suppliers', el.dataset.id) : null;
  openModal(`${mhead(s ? 'Edit ' + esc(s.name) : 'New supplier')}<div class="grid2">${[['name', 'Name'], ['phone', 'Phone / WhatsApp'], ['email', 'Email'], ['notes', 'What they supply']].map(([k, l]) => `<label class="f">${l}<input id="su-${k}" value="${esc(s ? s[k] || '' : '')}" ${k === 'name' ? 'autofocus' : ''}></label>`).join('')}</div>
    <button class="btn pri block" data-act="su_save" data-id="${s ? s.id : ''}">Save</button>`);
};
acts.su_save = el => {
  const s = el.dataset.id ? S.get('suppliers', el.dataset.id) : null, g = k => $('#su-' + k).value.trim();
  if (!g('name')) return toast('Enter the name');
  S.save('suppliers', Object.assign(s || {}, { name: g('name'), phone: g('phone') || null, email: g('email') || null, notes: g('notes') || null }));
  M.log(s ? 'Changed a supplier' : 'Added a supplier', g('name')); closeModal(); render();
};
acts.su_open = el => {
  const s = S.get('suppliers', el.dataset.id), ps = S.all('purchases', p => p.supplier_id === s.id && p.status !== 'cancelled').sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  openModal(`${mhead(esc(s.name))}<div class="info">${[s.phone, s.email, s.notes].filter(Boolean).map(esc).join('<br>') || 'No details'}</div>
    <div class="list">${ps.map(p => `<button class="li" data-act="pu_open" data-id="${p.id}"><div class="grow"><b>${esc(p.number)}</b> · ${esc(p.date || '')}<br><span class="mut small">${(p.lines || []).map(l => esc(l.name)).join(', ')}</span></div><span style="text-align:right"><b class="num">${money(p.total, p.currency)}</b>${owedOf(p) > 0.004 ? `<br><span class="tag red">owe ${money(owedOf(p), p.currency)}</span>` : ''}</span></button>`).join('') || '<p class="mut small">No purchases yet.</p>'}</div>
    <div class="row" style="margin-top:12px"><button class="btn" data-act="su_edit" data-id="${s.id}">Edit</button><button class="btn pri" data-act="su_po" data-id="${s.id}">+ Purchase order</button></div>`, { wide: true });
};
acts.su_po = el => { editPurchase(null); const sel = $('#pu-s'); if (sel) sel.value = el.dataset.id; };

// Price history of one stock item (from deliveries).
export function priceHistory(itemId) {
  return S.all('stock_moves', m => m.stock_item_id === itemId && m.kind === 'purchase' && m.cost != null).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);
}

// ---------------- food cost ----------------
export function vFoodCost() {
  const rows = S.all('menu_items', m => m.active !== false && m.area !== 'Rooms').map(m => {
    const c = unitCostUsd(m), price = Number(m.price) / (m.currency === 'LRD' ? M.rate() : 1);
    return { m, c, price, pct: c != null && price ? c / price * 100 : null };
  });
  const known = rows.filter(r => r.c != null).sort((a, b) => b.pct - a.pct), unknown = rows.filter(r => r.c == null);
  const avg = known.length ? known.reduce((a, r) => a + r.pct, 0) / known.length : 0;
  return `<div class="info">Food cost % = what the ingredients cost ÷ the selling price. Restaurants aim for <b>about 30–35%</b>. Set recipes in Settings → Menu → item → Recipe; ingredient costs come from deliveries.</div>
    ${known.length ? `<div class="cards3" style="margin-bottom:12px"><div class="card"><small class="mut">Average food cost</small><div class="big num" style="color:${avg > 40 ? 'var(--flame-d)' : 'var(--pay-d)'}">${avg.toFixed(0)}%</div><span class="mut small">${known.length} item(s) with a recipe</span></div>
      <div class="card"><small class="mut">Too expensive to make (over 40%)</small><div class="big num">${known.filter(r => r.pct > 40).length}</div></div></div>
    <div class="card tbl-scroll"><table><thead><tr><th>Item</th><th class="n">Costs</th><th class="n">Sells for</th><th class="n">Profit</th><th class="n">Food cost</th></tr></thead><tbody>${known.map(r => `<tr><td>${esc(r.m.name)}</td><td class="n">${usd(r.c)}</td><td class="n">${money(r.m.price, r.m.currency)}</td><td class="n">${usd(r.price - r.c)}</td><td class="n"><span class="tag ${r.pct > 40 ? 'red' : r.pct > 33 ? 'gold' : 'green'}">${r.pct.toFixed(0)}%</span></td></tr>`).join('')}</tbody></table></div>` : ''}
    ${unknown.length ? `<p class="mut small" style="margin-top:12px">No recipe or cost yet: ${unknown.slice(0, 40).map(r => esc(r.m.name)).join(', ')}${unknown.length > 40 ? '…' : ''}</p>` : ''}`;
}

// ---------- receipt photo ----------
function shrinkPhoto(file, max = 1100, q = 0.62) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { const r = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', q)); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not read that picture')); };
    img.src = url;
  });
}
acts.pu_photo = el => { const p = S.get('purchases', el.dataset.id); if (p && p.receipt_photo) openModal(`${mhead('Receipt · ' + esc(p.number))}<img src="${p.receipt_photo}" alt="Supplier receipt" style="width:100%;border-radius:12px"><button class="btn block" style="margin-top:10px" data-act="pu_open" data-id="${p.id}">Back</button>`, { wide: true }); };
inputs.pu_addphoto = async el => {
  if (el._busy) return; el._busy = 1; setTimeout(() => { el._busy = 0; }, 3000);
  const p = S.get('purchases', el.dataset.id), f = el.files && el.files[0]; if (!p || !f) return;
  try { p.receipt_photo = await shrinkPhoto(f); S.save('purchases', p); M.log('Added a supplier receipt photo', p.number); toast('Photo added'); openPurchase(p.id); } catch (e) { toast(e.message); }
};

// ---------- suggested purchase orders ----------
// For each stock item: how much sells per day (last 14 days), enough for 7 days, never below twice the reorder level.
export function suggestions() {
  const since = Date.now() - 14 * 864e5, used = {};
  for (const m of S.all('stock_moves', m => (m.kind === 'sale' || m.kind === 'return' || m.kind === 'waste') && m.at && new Date(m.at) >= since)) used[m.stock_item_id] = (used[m.stock_item_id] || 0) + (m.kind === 'return' ? -1 : 1) * Number(m.qty);
  const out = [];
  for (const s of S.all('stock_items', s => s.active !== false && s.unit !== 'portions today')) {
    const have = onHand(s.id), perDay = Math.max(0, (used[s.id] || 0) / 14), lvl = Number(s.reorder_level) || 0;
    const target = Math.max(perDay * 7, lvl * 2);
    if (!(target > 0) || !(have <= lvl || have < perDay * 3)) continue;
    const qty = Math.ceil(target - have); if (qty <= 0) continue;
    out.push({ s, have, perDay, qty });
  }
  return out;
}
acts.pu_suggest = () => {
  const L = suggestions();
  if (!L.length) return toast('Nothing to order: stock looks fine. (Set reorder levels in Stock so the app knows when to order.)');
  const bySup = {}; for (const x of L) { const k = x.s.supplier_id || ''; (bySup[k] = bySup[k] || []).push(x); }
  openModal(`${mhead('Suggested purchase orders')}
    <p class="mut" style="margin-top:0">Based on what sold in the last 14 days (enough for about a week) and your reorder levels. Change any quantity, untick what you don't want, then make the orders. You can send each one to the supplier on WhatsApp.</p>
    ${Object.entries(bySup).map(([sid, xs]) => { const sup = sid && S.get('suppliers', sid); return `<h3 style="margin:12px 0 6px">${sup ? esc(sup.name) : 'No supplier set'}</h3><div class="list">${xs.map(x => `<div class="li"><input type="checkbox" class="sg-on" data-id="${x.s.id}" checked style="width:20px;height:20px;flex:none"><div class="grow"><b>${esc(x.s.name)}</b><br><span class="mut small">have ${fmtQ(x.have)} ${esc(x.s.unit)} · sells ~${fmtQ(Math.round(x.perDay * 10) / 10)}/day${Number(x.s.reorder_level) ? ' · reorder at ' + fmtQ(x.s.reorder_level) : ''}</span></div><input class="sg-q" data-id="${x.s.id}" type="number" inputmode="decimal" step="any" value="${x.qty}" style="width:84px;text-align:center"></div>`).join('')}</div>`; }).join('')}
    <button class="btn pri block lg" style="margin-top:12px" data-act="pu_suggo">Make the purchase orders</button>`, { wide: true });
};
acts.pu_suggo = () => {
  const on = new Set([...document.querySelectorAll('.sg-on')].filter(i => i.checked).map(i => i.dataset.id));
  const q = {}; for (const i of document.querySelectorAll('.sg-q')) q[i.dataset.id] = parseFloat(i.value) || 0;
  const bySup = {}, r = M.rate();
  for (const id of on) { if (!(q[id] > 0)) continue; const s = S.get('stock_items', id); if (!s) continue; (bySup[s.supplier_id || ''] = bySup[s.supplier_id || ''] || []).push(s); }
  const made = [];
  for (const [sid, xs] of Object.entries(bySup)) {
    const sup = sid && S.get('suppliers', sid);
    const lines = xs.map(s => ({ stock_item_id: s.id, name: s.name, unit: s.unit, qty: q[s.id], cost: s.cost == null ? 0 : Math.round((s.cost_currency === 'LRD' ? Number(s.cost) / r : Number(s.cost)) * 100) / 100 }));
    const row = S.save('purchases', { number: M.nextNumber('PO'), status: 'ordered', payments: [], supplier_id: sup ? sup.id : null, supplier_name: sup ? sup.name : '', date: today(), currency: 'USD', lines, total: Math.round(lines.reduce((a, l) => a + l.qty * l.cost, 0) * 100) / 100, notes: 'Suggested from stock' });
    made.push(row);
  }
  if (!made.length) return toast('Nothing ticked');
  M.log('Made suggested purchase orders', made.map(p => p.number + ' ' + (p.supplier_name || '')).join(', '));
  closeModal(); render(); toast(made.length + ' purchase order(s) made'); openPurchase(made[0].id);
};

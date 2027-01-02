// Taking an order: menu on the left, the bill on the right (a sheet on phones).
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, nowIso, toast, ago } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, approve, ask, patch } from '../ui.js';
import { openPay, showReceipt, phoneFor } from './pay.js';
import { portionsMap } from './portions.js';
import { printText, receiptPdf } from '../print.js';
import { sendMenu } from '../send.js';
import { receiptA4 } from '../pdfkit.js';
import { billToInvoice } from './docs.js';
import { custLabel, custDatalist, fromLabel } from './customers.js';

let draft = null;   // a new bill that has no items yet

export function openOrder(id, d) {
  A.orderId = id; draft = id ? null : d; A.view = 'order'; A.sheet = false; A.q = '';
  if (!A.area) A.area = 'Food';
  render();
}
const order = () => A.orderId ? S.get('orders', A.orderId) : null;

function ensureOrder() {
  let o = order(); if (o) return o;
  const me = A.user, st = M.settings();
  o = S.save('orders', {
    number: M.nextNumber(), status: 'open', table_id: draft.table_id, table_label: draft.table_label, place: draft.place,
    server_id: me.role === 'server' ? me.id : null, server_name: me.role === 'server' ? me.name : '',
    guests: null, discount_pct: 0, service_pct: Number(st.service) || 0, tax_pct: Number(st.tax) || 0,
    rate: M.rate(), total_usd: 0, total_lrd: 0, opened_at: nowIso(),
  });
  A.orderId = o.id; draft = null;
  M.log('Opened a bill', o.number + ' · ' + (o.table_label || ''));
  return o;
}

function itemsGrid() {
  const q = A.q.trim().toLowerCase(), o = order(), lines = o ? M.orderLines(o.id) : [];
  const counts = {}; for (const l of lines) if (!l.void) counts[l.item_id] = (counts[l.item_id] || 0) + Number(l.qty);
  const list = S.all('menu_items', m => m.active !== false && (q ? m.name.toLowerCase().includes(q) : m.area === A.area && (!A.cat || m.category_id === A.cat)))
    .sort((a, b) => (a.sort || 0) - (b.sort || 0));
  if (!list.length) return '<p class="empty">No items here.</p>';
  const left = portionsMap();
  return list.map(m => `<button class="it${left[m.id] === 0 ? ' out' : ''}" data-act="it_add" data-id="${m.id}"><span>${esc(m.name)}</span>${m.id in left ? `<i class="left">${left[m.id] ? left[m.id] + ' left' : 'Sold out'}</i>` : ''}${M.specialNow(m) != null ? `<b><s class="mut small" style="font-weight:600">${money(m.price, m.currency)}</s> ${money(M.priceNow(m), m.currency)}</b><i class="hh">Special</i>` : `<b>${money(m.price, m.currency)}</b>`}${counts[m.id] ? `<i class="q">${counts[m.id]}</i>` : ''}</button>`).join('');
}

function ticketHtml() {
  const o = order(), d = draft || {};
  const label = o ? o.table_label : d.table_label, lines = o ? M.orderLines(o.id) : [];
  const t = o ? M.totals(o, lines) : null;
  const unsent = lines.filter(l => !l.void && l.station !== 'none' && Number(l.qty) > Number(l.sent_qty || 0)).length;
  const live = lines.filter(l => !l.void).length;
  return `<div class="th"><div style="flex:1"><h2>${esc(label || 'New bill')}</h2><span class="mut small">${o ? esc(o.number) + ' · ' + ago(o.opened_at) : 'Not started'}${o && o.server_name ? ' · ' + esc(o.server_name) : ''}</span></div>
    ${o ? '<button class="btn sm" data-act="od_more">More</button>' : ''}<button class="btn sm ghost mob" data-act="od_sheet" style="display:${innerWidth <= 860 ? 'inline-flex' : 'none'}">Close</button></div>
    <div class="lines">${lines.length ? lines.map(l => {
      const sent = Number(l.sent_qty || 0);
      return `<div class="ln${l.void ? ' void' : ''}"><div><div class="nm">${esc(l.name)}</div>
        <div class="sub">${money(l.price, l.currency)} each${sent && !l.void ? ` · <span class="tag green">${sent >= l.qty ? 'sent' : sent + ' sent'}</span>` : ''}${l.void ? ' · <span class="tag red">voided</span>' : ''}${l.note ? ' · ' + esc(l.note) : ''}</div></div>
        <div style="text-align:right"><b class="num">${money(M.lineTotal(l), l.currency)}</b></div>
        ${l.void ? '' : `<div class="ctl"><button data-act="ln_dec" data-id="${l.id}" aria-label="One less">−</button><button class="qn" data-act="ln_qty" data-id="${l.id}" aria-label="Type how many" title="Tap to type how many">${l.qty}</button><button data-act="ln_inc" data-id="${l.id}" aria-label="One more">+</button><button class="tx" data-act="ln_note" data-id="${l.id}">Note</button><button class="tx rm" data-act="ln_rm" data-id="${l.id}" aria-label="Remove ${esc(l.name)}">✕ Remove</button></div>`}
      </div>`;
    }).join('') : '<p class="empty">Tap items on the menu to add them.</p>'}</div>
    <div class="tf">${t ? `<div class="tot"><span>Subtotal</span><span class="num">${usd(t.sub)}</span></div>
      ${t.disc ? `<div class="tot"><span>Discount ${o.discount_pct}%</span><span class="num">−${usd(t.disc)}</span></div>` : ''}
      ${t.svc ? `<div class="tot"><span>Service ${o.service_pct}%</span><span class="num">${usd(t.svc)}</span></div>` : ''}
      ${t.tax ? `<div class="tot"><span>Tax ${o.tax_pct}%</span><span class="num">${usd(t.tax)}</span></div>` : ''}
      <div class="tot big"><span>Total</span><span class="num">${t.onlyLrd ? lrd(t.lrd) : usd(t.usd)}</span></div>
      <div class="tot"><span></span><span class="num small">${t.onlyLrd ? usd(t.usd) : lrd(t.lrd)} at L$${t.rate}</span></div>` : ''}
      <div class="acts"><button class="btn" data-act="od_send" ${unsent ? '' : 'disabled'}>Send${unsent ? ' (' + unsent + ')' : ''}</button>
      <button class="btn" data-act="od_bill" ${live ? '' : 'disabled'}>Bill</button>
      ${A.user.role === 'server' ? '<p class="mut small" style="grid-column:1/-1;margin:4px 0 0">The cashier takes payment.</p>' : `<button class="btn go lg" data-act="od_pay" ${live ? '' : 'disabled'}>Pay${t ? ' ' + (t.onlyLrd ? lrd(t.lrd) : usd(t.usd)) : ''}</button>`}</div></div>`;
}

export function vOrder() {
  const cats = S.all('categories', c => c.area === A.area).sort((a, b) => (a.sort || 0) - (b.sort || 0));
  const o = order(), lines = o ? M.orderLines(o.id).filter(l => !l.void) : [];
  const n = lines.reduce((a, l) => a + Number(l.qty), 0), t = o ? M.totals(o, M.orderLines(o.id)) : null;
  return `<div class="ord"><section class="menu">
    <div class="row" style="flex-wrap:wrap"><button class="btn sm" data-act="od_back" style="flex:none">← Tables</button>
      <div class="chips" style="flex:1">${M.AREAS.map(a => `<button class="chip${A.area === a && !A.q ? ' on' : ''}" data-act="od_area" data-v="${a}">${a}</button>`).join('')}</div></div>
    <div class="srow"><input class="search" type="search" placeholder="Search the menu" value="${esc(A.q)}" data-in="od_q" autocomplete="off"><label class="nadd" title="Type how many, then tap the item">×<input id="od-n" type="number" inputmode="numeric" min="1" placeholder="1" value="${A.nAdd > 1 ? A.nAdd : ''}" data-in="od_n" aria-label="How many to add"></label></div>
    ${A.q ? '' : `<div class="chips" style="margin-bottom:10px"><button class="chip${!A.cat ? ' on' : ''}" data-act="od_cat" data-v="">All</button>${cats.map(c => `<button class="chip${A.cat === c.id ? ' on' : ''}" data-act="od_cat" data-v="${c.id}">${esc(c.name)}</button>`).join('')}</div>`}
    <div class="items" id="od-items">${itemsGrid()}</div></section>
    <aside class="ticket${A.sheet ? ' open' : ''}" id="od-ticket">${ticketHtml()}</aside></div>
    <button class="mbar" data-act="od_sheet"><span>${n} item${n === 1 ? '' : 's'} · ${t ? (t.onlyLrd ? lrd(t.lrd) : usd(t.usd)) : '$0.00'}</span><span>View bill ›</span></button>`;
}
function refresh() {
  const g = $('#od-items'), tk = $('#od-ticket');
  if (!g || !tk) return render();
  patch(g, itemsGrid()); patch(tk, ticketHtml()); tk.classList.toggle('open', A.sheet);
  const mb = $('.mbar'); if (mb) { const o = order(); const ls = o ? M.orderLines(o.id) : []; const t = o ? M.totals(o, ls) : null; const n = ls.filter(l => !l.void).reduce((a, l) => a + Number(l.qty), 0); mb.firstElementChild.textContent = `${n} item${n === 1 ? '' : 's'} · ${t ? (t.onlyLrd ? lrd(t.lrd) : usd(t.usd)) : '$0.00'}`; }
}
export const refreshOrder = refresh;

acts.od_back = () => { A.view = 'tables'; A.orderId = null; draft = null; render(); };
acts.od_area = el => { A.area = el.dataset.v; A.cat = ''; A.q = ''; render(); };
acts.od_cat = el => { A.cat = el.dataset.v; render(); };
acts.od_sheet = () => { A.sheet = !A.sheet; refresh(); };
inputs.od_q = el => { A.q = el.value; patch($('#od-items'), itemsGrid()); };
inputs.od_n = el => { A.nAdd = Math.max(0, Math.floor(Number(el.value) || 0)); };

acts.it_add = el => {
  const m = S.get('menu_items', el.dataset.id); if (!m) return;
  { const left = portionsMap(), want = A.nAdd > 1 ? A.nAdd : 1;
    if (m.id in left && left[m.id] < want) return toast(left[m.id] ? `Only ${left[m.id]} ${m.name} left today` : `${m.name} is sold out today. The kitchen can change the count in "Today's portions".`); }
  const o = ensureOrder();
  const price = M.priceNow(m), n = A.nAdd > 1 ? A.nAdd : 1; A.nAdd = 0; const nb = $('#od-n'); if (nb) nb.value = '';
  const ex = M.orderLines(o.id).find(l => l.item_id === m.id && !l.void && !Number(l.sent_qty) && !l.note && Number(l.price) === price);
  if (ex) { ex.qty = Number(ex.qty) + n; S.save('order_items', ex); }
  else S.save('order_items', { order_id: o.id, item_id: m.id, name: m.name, qty: n, price, currency: m.currency, area: m.area, station: m.station, options: [], note: '', sent_qty: 0, void: false });
  M.refreshTotals(o); refresh(); if (n > 1) toast(n + ' × ' + m.name + ' added');
};
acts.ln_inc = el => { const l = S.get('order_items', el.dataset.id); if (!l) return; l.qty = Number(l.qty) + 1; S.save('order_items', l); M.refreshTotals(order()); refresh(); };
// Change how many of a line are on the bill. Taking off something already sent to the
// kitchen or bar needs a reason (and a manager PIN for staff); the kitchen gets a CANCEL ticket.
async function setQty(l, n) {
  n = Math.max(0, Math.floor(n)); const q = Number(l.qty), sent = Number(l.sent_qty || 0), o = order();
  if (n === q) return;
  if (n > q) { l.qty = n; S.save('order_items', l); }
  else if (n < sent) {
    const off = sent - n;
    const ok = await approve(`${n ? 'Take ' + off + ' × ' : 'Remove '}${l.name}${n ? '' : ' (' + q + ')'} that was already sent to the ${stationOf(l)}`, true); if (!ok) return;
    if (n === 0) l.void = true; else { l.qty = n; l.sent_qty = n; }
    S.save('order_items', l);
    if (l.station !== 'none') S.save('kitchen_tickets', { order_id: o.id, number: o.number, station: stationOf(l), table_label: o.table_label, server_name: A.user.name,
      items: [{ name: l.name, qty: off, note: '' }], note: 'CANCEL: do not make this · ' + ok.reason, cancel: true, status: 'new', times: { new: nowIso() } });
    M.log(n ? 'Reduced an item' : 'Cancelled an item', `${off} × ${l.name} on ${o.number} (${money(off * Number(l.price), l.currency)}) · ${ok.reason} · approved by ${ok.by}`);
  } else if (n === 0) S.remove('order_items', l);
  else { l.qty = n; S.save('order_items', l); }
  M.refreshTotals(order()); refresh();
}
acts.ln_dec = el => { const l = S.get('order_items', el.dataset.id); if (l) setQty(l, Number(l.qty) - 1); };
acts.ln_rm = async el => {
  const l = S.get('order_items', el.dataset.id); if (!l) return;
  if (!Number(l.sent_qty) && !(await ask('Remove ' + l.name + '?', `Take all ${l.qty} off this bill.`, 'Remove', true))) return;
  setQty(l, 0);
};
acts.ln_qty = el => {
  const l = S.get('order_items', el.dataset.id); if (!l) return;
  openModal(`${mhead('How many ' + esc(l.name) + '?')}
    <label class="f">Quantity<input id="lq-n" type="number" inputmode="numeric" min="0" step="1" value="${l.qty}" autofocus data-enter="ln_qtyok" data-id="${l.id}"></label>
    <div class="chips" style="flex-wrap:wrap;margin-bottom:12px">${[1, 2, 3, 4, 5, 6, 8, 10, 12, 20].map(v => `<button class="chip" data-act="ln_qtyset" data-v="${v}" data-id="${l.id}">${v}</button>`).join('')}</div>
    ${Number(l.sent_qty) ? `<p class="mut small" style="margin-top:0">${l.sent_qty} already sent to the ${stationOf(l)}. Going below that needs a reason.</p>` : ''}
    <button class="btn pri block lg" data-act="ln_qtyok" data-id="${l.id}">Save</button>`);
  setTimeout(() => { const i = $('#lq-n'); if (i) i.select(); }, 60);
};
acts.ln_qtyset = el => { $('#lq-n').value = el.dataset.v; acts.ln_qtyok(el); };
acts.ln_qtyok = el => {
  const l = S.get('order_items', el.dataset.id), v = Number($('#lq-n').value);
  if (!l) return closeModal(); if (!(v >= 0) || v > 999) return toast('Type a number');
  closeModal(); setQty(l, v);
};
acts.ln_note = el => {
  const l = S.get('order_items', el.dataset.id); if (!l) return;
  openModal(`${mhead('Note for ' + esc(l.name))}<label class="f">Note<input id="ln-note" value="${esc(l.note || '')}" placeholder="No pepper, well done, extra ice…" autofocus data-enter="ln_notesave" data-id="${l.id}"></label>
    <button class="btn pri block" data-act="ln_notesave" data-id="${l.id}">Save note</button>`);
};
acts.ln_notesave = el => {
  const l = S.get('order_items', el.dataset.id); if (!l) return;
  const note = $('#ln-note').value.trim();
  if (Number(l.sent_qty) && note !== (l.note || '')) {   // a note on items already sent: split the unsent part
    if (Number(l.qty) > Number(l.sent_qty)) { const rest = Number(l.qty) - Number(l.sent_qty); l.qty = l.sent_qty; S.save('order_items', l); S.save('order_items', { ...l, id: undefined, created_at: undefined, created_by: undefined, qty: rest, sent_qty: 0, note }); }
    else { toast('Already sent. Tell the kitchen directly.'); closeModal(); return; }
  } else { l.note = note; S.save('order_items', l); }
  closeModal(); refresh();
};

// Send new items to the kitchen and bar screens.
// Where a line is prepared: its own station, or by area when missing (drinks never go to the kitchen).
export const stationOf = l => l.station || (l.area === 'Drinks' ? 'bar' : 'kitchen');
// Send items not yet sent to the kitchen and bar screens. Returns the stations used.
export function sendLines(o, by) {
  const lines = M.orderLines(o.id).filter(l => !l.void && l.station !== 'none' && Number(l.qty) > Number(l.sent_qty || 0));
  if (!lines.length) return [];
  for (const st of ['kitchen', 'bar']) {
    const L = lines.filter(l => stationOf(l) === st);
    if (!L.length) continue;
    S.save('kitchen_tickets', { order_id: o.id, number: o.number, station: st, table_label: o.table_label, server_name: o.server_name || by,
      items: L.map(l => ({ name: l.name, qty: Number(l.qty) - Number(l.sent_qty || 0), note: l.note || '' })), note: o.channel && o.channel !== 'pos' ? (o.delivery ? 'DELIVERY' : o.channel === 'qr' ? 'Ordered from the table QR' : 'TAKEAWAY') + (o.note ? ' · ' + o.note : '') : '', status: 'new', times: { new: nowIso() } });
  }
  for (const l of lines) { l.sent_qty = Number(l.qty); S.save('order_items', l); }
  M.log('Sent to kitchen/bar', o.number + ' · ' + lines.length + ' item(s)');
  return [...new Set(lines.map(stationOf))];
}
acts.od_send = () => {
  const o = order(); if (!o) return;
  const st = sendLines(o, A.user.name); if (!st.length) return;
  toast('Sent to the ' + st.join(' and ')); refresh();
};

acts.od_bill = () => {
  const o = order(); if (!o) return;
  const txt = M.receiptText(o, M.orderLines(o.id), [], { bill: true });
  openModal(`${mhead('Bill · ' + esc(o.table_label || o.number))}<pre class="rcpt">${esc(txt)}</pre>
    <div class="row" style="margin-top:12px"><button class="btn" data-act="od_billprint">🖨 Print</button><button class="btn go" data-act="od_billshare">💬 WhatsApp / PDF</button></div>`);
  acts.od_billprint = () => printText(txt);
  acts.od_billshare = () => sendMenu({ title: 'Bill ' + o.number, phone: phoneFor(o), print: () => printText(txt),
    message: `*${M.bizName()}* — your bill (not paid yet)\n\`\`\`\n${txt}\n\`\`\``, makePdf: () => receiptA4(o, { bill: true }), makePdfSlip: () => receiptPdf(txt, 'Bill ' + o.number + '.pdf') });
};

acts.od_pay = () => { const o = order(); if (o) { A.sheet = false; openPay(o.id); } };

acts.od_more = () => {
  const o = order(); if (!o) return;
  const servers = M.activeStaff().filter(s => ['server', 'cashier', 'manager', 'owner'].includes(s.role));
  const tables = S.all('floor_tables').sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  openModal(`${mhead('Bill ' + esc(o.number))}
    <div class="grid2"><label class="f">Name on the bill<input id="om-label" value="${esc(o.table_label || '')}"></label>
    <label class="f">Server<select id="om-server"><option value="">—</option>${servers.map(s => `<option value="${s.id}" ${o.server_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    <label class="f">Guests<input id="om-guests" type="number" inputmode="numeric" min="0" value="${esc(o.guests ?? '')}"></label>
    <label class="f">Customer (for points and history)<input id="om-cust" list="om-custs" value="${esc(o.customer_id && S.get('customers', o.customer_id) ? custLabel(S.get('customers', o.customer_id)) : '')}" placeholder="Type name or phone">${custDatalist('om-custs')}</label>
    <label class="f">Move to table<select id="om-table"><option value="">Keep where it is</option>${tables.map(t => `<option value="${t.id}">${esc(t.name)} (${esc(t.area)})</option>`).join('')}</select></label></div>
    <button class="btn pri block" data-act="om_save">Save</button>
    <button class="btn block" style="margin-top:10px" data-act="tr_open">⇄ Move or join bills (put this bill on someone else)</button><div class="sep"></div>
    <div class="row"><button class="btn" data-act="om_disc">Discount${o.discount_pct ? ' (' + o.discount_pct + '%)' : ''}</button><button class="btn danger" data-act="om_void">Cancel this bill</button></div>
    ${A.user.role !== 'server' && M.orderLines(o.id).some(l => !l.void) ? '<button class="btn block" style="margin-top:10px" data-act="om_inv">Customer pays later → make invoice</button>' : ''}`);
};
acts.om_inv = () => billToInvoice(order());
acts.om_save = () => {
  const o = order(); const sid = $('#om-server').value, tid = $('#om-table').value;
  const sv = sid ? S.get('staff', sid) : null;
  o.server_id = sv ? sv.id : null; o.server_name = sv ? sv.name : '';
  o.guests = $('#om-guests').value ? Number($('#om-guests').value) : null;
  o.table_label = $('#om-label').value.trim() || o.table_label;
  { const c = fromLabel($('#om-cust').value); o.customer_id = c ? c.id : null; }
  if (tid) {
    const busy = S.all('orders', x => x.status === 'open' && x.table_id === tid && x.id !== o.id)[0];
    if (busy) { closeModal(); return joinAsk(o, busy); }
    const t = S.get('floor_tables', tid); o.table_id = t.id; o.table_label = t.name; o.place = t.area; M.log('Moved a bill', o.number + ' to ' + t.name);
  }
  S.save('orders', o); closeModal(); refresh();
};
acts.om_disc = async () => {
  const o = order();
  openModal(`${mhead('Discount')}<div class="chips" style="flex-wrap:wrap">${[0, 5, 10, 15, 20, 25, 50, 100].map(p => `<button class="chip${Number(o.discount_pct) === p ? ' on' : ''}" data-act="om_discset" data-v="${p}">${p ? p + '%' : 'None'}</button>`).join('')}</div>`);
};
acts.om_discset = async el => {
  const o = order(), p = Number(el.dataset.v);
  if (p > Number(o.discount_pct || 0)) { const ok = await approve(`Give ${p}% discount on ${o.number}`); if (!ok) return; M.log('Gave a discount', `${p}% on ${o.number} · approved by ${ok.by}`); }
  else closeModal();
  o.discount_pct = p; M.refreshTotals(o); refresh();
};
acts.om_void = async () => {
  const o = order();
  const lines = M.orderLines(o.id).filter(l => !l.void);
  if (lines.length) {
    const ok = await approve(`Cancel the whole bill ${o.number} (${usd(o.total_usd)})`, true); if (!ok) return;
    o.void_reason = ok.reason; o.void_by = ok.by; M.log('Cancelled a bill', `${o.number} · ${usd(o.total_usd)} · ${ok.reason} · by ${ok.by}`);
  } else closeModal();
  o.status = 'void'; o.closed_at = nowIso(); S.save('orders', o);
  A.view = 'tables'; A.orderId = null; render(); toast('Bill cancelled');
};
export { showReceipt };

// ---------- move or join bills ----------
// "Put this person's bill on me": all items go onto another open bill and this bill disappears.
// Or move only some items to another bill, or to a new bill for another person.
const openBills = (not) => S.all('orders', x => x.status === 'open' && x.id !== not).sort((a, b) => String(a.table_label).localeCompare(String(b.table_label), undefined, { numeric: true }));
const billBtn = (o, act, extra = '') => `<button class="li" data-act="${act}" data-to="${o.id}" ${extra}><div class="grow"><b>${esc(o.table_label || o.number)}</b>${o.table_id ? '' : ' <span class="mut small">(' + esc(o.place || 'walk-in') + ')</span>'}<br><span class="mut small">${esc(o.number)}${o.server_name ? ' · ' + esc(o.server_name) : ''}</span></div><b class="num">${usd(o.total_usd)}</b></button>`;
let trMode = 'all', trQty = {};
acts.tr_open = () => { trMode = 'all'; trQty = {}; trDraw(); };
acts.tr_mode = el => { trMode = el.dataset.v; trDraw(); };
function trDraw() {
  const o = order(); if (!o) return closeModal();
  const others = openBills(o.id), lines = M.orderLines(o.id).filter(l => !l.void);
  const tabs = `<div class="chips" style="margin-bottom:12px"><button class="chip${trMode === 'all' ? ' on' : ''}" data-act="tr_mode" data-v="all">Whole bill</button><button class="chip${trMode === 'some' ? ' on' : ''}" data-act="tr_mode" data-v="some">Only some items</button></div>`;
  let body;
  if (trMode === 'all') body = `<p class="mut" style="margin-top:0">Put all of <b>${esc(o.table_label || o.number)}</b> (${usd(o.total_usd)}) on another person's bill. Choose whose bill it goes on:</p>
    <div class="list">${others.map(x => billBtn(x, 'tr_join')).join('') || '<p class="mut small">No other open bills. To move it to an empty table, use "Move to table" instead.</p>'}</div>`;
  else body = `<p class="mut" style="margin-top:0">Choose how many of each item to move.</p>
    <div class="list">${lines.map(l => { const n = trQty[l.id] || 0; return `<div class="li"><div class="grow"><b>${esc(l.name)}</b><br><span class="mut small">${l.qty} on this bill · ${money(l.price, l.currency)} each</span></div>
      <div class="ctl trq"><button data-act="tr_q" data-id="${l.id}" data-d="-1" aria-label="One less">−</button><span class="num">${n}</span><button data-act="tr_q" data-id="${l.id}" data-d="1" aria-label="One more">+</button><button class="tx" data-act="tr_q" data-id="${l.id}" data-d="all">All</button></div></div>`; }).join('')}</div>
    <p style="font-weight:800;margin:14px 0 6px">Move them to</p>
    <label class="f" style="margin-bottom:8px">A new bill for another person<div class="row"><input id="tr-new" placeholder="Their name, e.g. Mr Kollie"><button class="btn go" data-act="tr_some" data-to="new" style="flex:none">Move</button></div></label>
    ${others.length ? `<p class="mut small" style="margin:6px 0">or onto someone's bill:</p><div class="list">${others.map(x => billBtn(x, 'tr_some')).join('')}</div>` : ''}`;
  openModal(`${mhead('Move or join bills')}${tabs}${body}`);
}
acts.tr_q = el => {
  const l = S.get('order_items', el.dataset.id); if (!l) return;
  const d = el.dataset.d; trQty[l.id] = d === 'all' ? Number(l.qty) : Math.max(0, Math.min(Number(l.qty), (trQty[l.id] || 0) + Number(d))); trDraw();
};
function joinAsk(o, to) {
  openModal(`${mhead('Join bills?')}<p style="margin-top:0"><b>${esc(to.table_label || to.number)}</b> already has an open bill (${usd(to.total_usd)}).</p>
    <p>Put all of <b>${esc(o.table_label || o.number)}</b> (${usd(o.total_usd)}) on that bill? The two become one bill.</p>
    <div class="row"><button class="btn" data-act="mclose">No</button><button class="btn go" data-act="tr_join" data-to="${to.id}">Yes, join them</button></div>`);
}
// Put a line on another bill; if that bill already has the same item at the same price, add to it.
function intoBill(l, to) {
  const same = M.orderLines(to.id).find(x => !x.void && x.id !== l.id && x.item_id === l.item_id && x.name === l.name && Number(x.price) === Number(l.price) && x.currency === l.currency && (x.note || '') === (l.note || ''));
  if (same) { same.qty = Number(same.qty) + Number(l.qty); same.sent_qty = Number(same.sent_qty || 0) + Number(l.sent_qty || 0); S.save('order_items', same); S.remove('order_items', l); }
  else { l.order_id = to.id; S.save('order_items', l); }
}
function moveLine(l, to, n, sent) {
  if (n >= Number(l.qty)) return intoBill(l, to);
  const { id, created_at, updated_at, ...rest } = l;
  intoBill(S.save('order_items', { ...rest, order_id: to.id, qty: n, sent_qty: Math.min(n, sent) }), to);
  l.qty = Number(l.qty) - n; l.sent_qty = Math.max(0, sent - Math.min(n, sent)); S.save('order_items', l);
}
function closeIfEmpty(o, why) {
  if (M.orderLines(o.id).some(l => !l.void)) { M.refreshTotals(o); return false; }
  S.remove('orders', o); return true;
}
acts.tr_join = async el => {
  const o = order(), to = S.get('orders', el.dataset.to); if (!o || !to || to.status !== 'open') return toast('That bill is no longer open');
  if (!(await ask('Join the bills?', `All of ${o.table_label || o.number} (${usd(o.total_usd)}) goes onto ${to.table_label || to.number}'s bill (${usd(to.total_usd)}).`, 'Yes, join them'))) return;
  for (const l of M.orderLines(o.id)) { if (l.void) { l.order_id = to.id; S.save('order_items', l); } else intoBill(l, to); }
  for (const t of S.all('kitchen_tickets', t => t.order_id === o.id && t.status !== 'served')) { t.order_id = to.id; t.number = to.number; t.table_label = to.table_label; S.save('kitchen_tickets', t); }
  if (!to.customer_id && o.customer_id) to.customer_id = o.customer_id;
  if (Number(o.guests) || Number(to.guests)) to.guests = (Number(to.guests) || 0) + (Number(o.guests) || 0);
  to.note = [to.note, 'Joined ' + (o.table_label || '') + ' ' + o.number].filter(Boolean).join(' · ');
  M.refreshTotals(to);
  M.log('Joined bills', `${o.number} (${o.table_label || ''}, ${usd(o.total_usd)}) put on ${to.number} (${to.table_label || ''})`);
  S.remove('orders', o);
  closeModal(); toast(`Done: now one bill on ${to.table_label || to.number}`); openOrder(to.id);
};
acts.tr_some = async el => {
  const o = order(); if (!o) return;
  const pick = M.orderLines(o.id).filter(l => !l.void && trQty[l.id] > 0); if (!pick.length) return toast('Choose at least one item to move');
  let to;
  if (el.dataset.to === 'new') {
    const name = ($('#tr-new').value || '').trim(); if (!name) { toast('Type the person\'s name'); $('#tr-new').focus(); return; }
    const st = M.settings();
    to = S.save('orders', { number: M.nextNumber(), status: 'open', table_id: null, table_label: name, place: o.place || 'Restaurant',
      server_id: o.server_id, server_name: o.server_name, guests: null, discount_pct: 0, service_pct: Number(o.service_pct) || 0, tax_pct: Number(o.tax_pct) || 0,
      rate: o.rate || M.rate(), total_usd: 0, total_lrd: 0, opened_at: nowIso() });
  } else { to = S.get('orders', el.dataset.to); if (!to || to.status !== 'open') return toast('That bill is no longer open'); }
  const cnt = pick.reduce((a, l) => a + trQty[l.id], 0);
  for (const l of pick) moveLine(l, to, trQty[l.id], Number(l.sent_qty || 0));
  M.refreshTotals(to);
  const gone = closeIfEmpty(o);
  M.log('Moved items to another bill', `${pick.map(l => trQty[l.id] + ' × ' + l.name).join(', ')} from ${o.number} (${o.table_label || ''}) to ${to.number} (${to.table_label || ''})`);
  trQty = {}; closeModal();
  toast(`${cnt} item(s) moved to ${to.table_label || to.number}`);
  if (gone) openOrder(to.id); else refresh();
};

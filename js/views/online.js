// Online orders and bookings.
// Guests scan the QR code on their table (order.html?t=…) or open the order link for takeaway and delivery,
// or book a table (book.html). Orders arrive here as "new": staff accept (they go to the kitchen) or reject,
// then mark them ready, out for delivery and delivered. Each step can send the customer a WhatsApp message.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, nowIso, toast, ago, dtm, tm } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, ask } from '../ui.js';
import * as Y from '../sync.js';
import { waNumber } from '../send.js';
import { sendLines, openOrder } from './order.js';
import { openPay } from './pay.js';
import { findOrCreate } from './customers.js';
import { qrSvg, drawQr } from './club.js';
import * as K from '../pdfkit.js';
import { saveBlob } from '../print.js';

export const ONLINE = { enabled: false, takeaway: true, delivery: false, pay_first: true, bookings: false, areas: [], hours: '', note: '', minutes: 30 };
export const online = () => ({ ...ONLINE, ...(M.settings().online || {}) });
const base = () => location.origin + location.pathname.replace(/[^/]*$/, '');
const biz = () => (S.meta.business || {}).id || '';
export const orderUrl = tableId => base() + 'order.html?b=' + biz() + (tableId ? '&t=' + tableId : '');
export const bookUrl = () => base() + 'book.html?b=' + biz();
export const roomsUrl = () => base() + 'rooms.html?b=' + biz();
const RT = { Fan: 'Fan room', AC: 'AC room', Suite: 'AC suite' };
const isRoom = r => r.kind === 'room';

const isWeb = o => o.channel && o.channel !== 'pos';
export const newOrders = () => S.all('orders', o => o.status === 'pending' && o.online_status === 'new').sort((a, b) => a.created_at.localeCompare(b.created_at));
const activeOrders = () => S.all('orders', o => isWeb(o) && ['open', 'paid'].includes(o.status) && ['accepted', 'ready', 'out'].includes(o.online_status)).sort((a, b) => a.opened_at.localeCompare(b.opened_at));
export const bookingRequests = () => S.all('reservations', r => r.status === 'requested').sort((a, b) => a.at.localeCompare(b.at));
export const onlineCount = () => newOrders().length + bookingRequests().length;
const kind = o => o.delivery ? 'Delivery' : o.channel === 'qr' ? 'Table ' + (o.table_label || '') : 'Takeaway';
const who = o => (o.contact && o.contact.name) || o.table_label || '';
const phoneOf = o => (o.contact && o.contact.phone) || '';
const first = n => String(n || '').trim().split(' ')[0] || 'there';
const totalTxt = o => `${usd(o.total_usd)} (${lrd(o.total_lrd)})`;

export function waOpen(phone, text) {
  const n = waNumber(phone);
  window.open('https://wa.me/' + n + '?text=' + encodeURIComponent(text), '_blank', 'noopener');
}
function payLines() {
  const s = M.settings();
  return `Pay by *Orange Money*: merchant code *${s.om}* (dial *144*253# for L$ or *144*164# for US$)\nor *MTN MoMo*: merchant number *${s.momo}* (dial *156*3#).\nThen reply here with the transaction ID.`;
}

export const goTab = t => { tab = t; };
let tab = 'orders';
export function vOnline() {
  const k = online(), N = newOrders(), act = activeOrders(), B = bookingRequests();
  const head = `<div class="page-h"><div><h1>Online orders</h1><span class="mut small">${k.enabled ? '<span class="tag green">Open for orders</span>' : '<span class="tag red">Closed</span>'} · table QR, takeaway${k.delivery ? ', delivery' : ''}${k.bookings ? ' and table bookings' : ''}</span></div>
    ${k.enabled ? '' : (S.meta.account || {}).role === 'owner' ? '<button class="btn pri" data-act="on_tab" data-v="setup">Turn on online ordering</button>' : ''}</div>
    <div class="chips" style="margin-bottom:14px">${[['orders', 'Orders' + (N.length ? ' (' + N.length + ' new)' : '')], ['bookings', 'Booking requests' + (B.length ? ' (' + B.length + ')' : '')], ['setup', 'Setup & QR codes']].map(([v, l]) => `<button class="chip${tab === v ? ' on' : ''}" data-act="on_tab" data-v="${v}">${l}</button>`).join('')}</div>`;
  if (tab === 'bookings') return head + bookingsPanel(B);
  if (tab === 'setup') return head + setupPanel(k);
  return head + `${N.length ? `<h3 style="margin-bottom:10px">New — waiting for you</h3><div class="ocards">${N.map(newCard).join('')}</div>` : `<p class="empty">No new orders. ${k.enabled ? 'They appear here (with a sound) the moment a guest orders.' : 'Online ordering is turned off.'}</p>`}
    ${act.length ? `<h3 style="margin:18px 0 10px">In progress</h3><div class="list">${act.map(activeRow).join('')}</div>` : ''}`;
}
acts.on_tab = el => { tab = el.dataset.v; render(); };

function itemsList(o) {
  return `<ul class="oitems">${M.orderLines(o.id).filter(l => !l.void).map(l => `<li><b>${l.qty} ×</b> ${esc(l.name)} <span class="mut">${money(M.lineTotal(l), l.currency)}</span>${l.note ? `<br><small style="color:var(--flame-d)">${esc(l.note)}</small>` : ''}</li>`).join('')}</ul>`;
}
function newCard(o) {
  const c = o.contact || {}, d = o.delivery;
  return `<div class="ocard"><div class="row" style="justify-content:space-between"><b style="flex:none;font-size:17px">${esc(kind(o))}</b><span class="tag ${d ? 'gold' : o.channel === 'qr' ? 'blue' : 'green'}" style="flex:none">${esc(o.number)} · ${ago(o.created_at)}</span></div>
    ${c.name || c.phone ? `<div class="mut small" style="margin-top:4px">${esc(c.name || '')}${c.phone ? ' · <a href="tel:' + esc(c.phone) + '">' + esc(c.phone) + '</a>' : ''}</div>` : ''}
    ${d ? `<div class="info" style="margin:8px 0 0">📍 ${esc(d.address || '')}${d.area ? ' · <b>' + esc(d.area) + '</b>' : ''}</div>` : ''}
    ${itemsList(o)}
    ${o.note ? `<div class="kt" style="padding:6px 10px;margin:0 0 8px"><div class="note" style="margin:0">${esc(o.note)}</div></div>` : ''}
    <div class="row" style="justify-content:space-between;margin-bottom:10px"><span class="mut">Total</span><b class="num" style="flex:none;font-size:18px">${totalTxt(o)}</b></div>
    <div class="row"><button class="btn danger" data-act="on_reject" data-id="${o.id}">Reject</button><button class="btn go" data-act="on_accept" data-id="${o.id}">Accept</button></div></div>`;
}
function activeRow(o) {
  const st = o.online_status, unsent = M.orderLines(o.id).some(l => !l.void && l.station !== 'none' && Number(l.qty) > Number(l.sent_qty || 0));
  const steps = o.delivery ? [['accepted', 'Accepted'], ['ready', 'Ready'], ['out', 'On the way'], ['delivered', 'Delivered']] : [['accepted', 'Accepted'], ['ready', 'Ready'], ['delivered', 'Collected']];
  const i = steps.findIndex(s => s[0] === st), next = steps[i + 1];
  return `<div class="li" style="flex-wrap:wrap"><div class="grow"><b>${esc(o.number)} · ${esc(kind(o))}</b> ${o.status === 'paid' ? '<span class="tag green">paid</span>' : '<span class="tag red">not paid</span>'}<br>
    <span class="mut small">${esc(who(o))}${phoneOf(o) ? ' · ' + esc(phoneOf(o)) : ''} · ${totalTxt(o)} · ${ago(o.opened_at)}${o.delivery && o.delivery.rider ? ' · rider ' + esc(o.delivery.rider) : ''}</span>
    <div class="steps">${steps.map((s, j) => `<span class="${j <= i ? 'on' : ''}">${s[1]}</span>`).join('')}</div></div>
    <div class="row" style="flex:none;flex-wrap:wrap;gap:6px">${unsent ? `<button class="btn sm pri" data-act="on_send" data-id="${o.id}">Send to kitchen</button>` : ''}
    ${o.status === 'open' ? `<button class="btn sm" data-act="on_pay" data-id="${o.id}">Take payment</button>` : ''}
    ${next ? `<button class="btn sm go" data-act="on_step" data-id="${o.id}" data-v="${next[0]}">${next[0] === 'out' ? 'Send out' : 'Mark ' + next[1].toLowerCase()}</button>` : ''}
    ${phoneOf(o) ? `<button class="btn sm" data-act="on_wa" data-id="${o.id}">💬</button>` : ''}<button class="btn sm ghost" data-act="on_open" data-id="${o.id}">Bill</button></div></div>`;
}

// ---------- accept / reject ----------
acts.on_accept = el => {
  const o = S.get('orders', el.dataset.id); if (!o) return;
  const k = online(), payFirst = o.delivery && k.pay_first && o.status !== 'paid';
  if (o.channel === 'qr') return accept(o, 0);
  openModal(`${mhead('Accept ' + esc(o.number))}
    <label class="f">Ready in about (minutes)<div class="chips" style="margin-top:6px">${[15, 20, 30, 45, 60, 90].map(m => `<button class="chip${m === Number(k.minutes) ? ' on' : ''}" data-act="on_min" data-v="${m}">${m} min</button>`).join('')}</div></label>
    <input type="hidden" id="on-min" value="${Number(k.minutes) || 30}">
    ${payFirst ? '<div class="info">Delivery orders are paid first: the customer gets your Orange Money and MoMo details. Take the payment when it comes in, then send the order to the kitchen.</div>' : '<div class="info">The order goes to the kitchen now.</div>'}
    <button class="btn go block lg" data-act="on_acceptgo" data-id="${o.id}">Accept${phoneOf(o) ? ' & message the customer' : ''}</button>`);
};
acts.on_min = el => { $('#on-min').value = el.dataset.v; for (const b of document.querySelectorAll('[data-act="on_min"]')) b.classList.toggle('on', b === el); };
acts.on_acceptgo = el => { const o = S.get('orders', el.dataset.id); if (o) accept(o, Number($('#on-min').value) || 30); };

function accept(o, minutes) {
  const k = online(), st = M.settings(), me = A.user.name;
  if (o.status !== 'pending') { closeModal(); return toast('Already handled'); }
  // A guest at a table that already has a bill: add the items to that bill.
  if (o.channel === 'qr' && o.table_id) {
    const bill = S.all('orders', x => x.status === 'open' && x.table_id === o.table_id)[0];
    if (bill) {
      for (const l of M.orderLines(o.id)) { l.order_id = bill.id; S.save('order_items', l); }
      Object.assign(o, { status: 'rejected', online_status: 'merged', void_reason: 'Added to bill ' + bill.number, closed_at: nowIso() }); S.save('orders', o);
      M.refreshTotals(bill); sendLines(bill, me);
      M.log('Accepted a table QR order', o.number + ' → added to bill ' + bill.number);
      closeModal(); toast('Added to the bill on ' + bill.table_label + ' and sent to the kitchen'); return render();
    }
  }
  const c = o.contact || {};
  if (c.phone && c.name) { const cu = findOrCreate({ name: c.name, phone: c.phone, address: o.delivery ? o.delivery.address : null }); if (cu) o.customer_id = cu.id; }
  Object.assign(o, { status: 'open', online_status: o.channel === 'qr' ? 'done' : 'accepted', tax_pct: Number(st.tax) || 0, service_pct: o.channel === 'qr' ? Number(st.service) || 0 : 0 });
  if (o.delivery) o.delivery = { ...o.delivery, minutes };
  S.save('orders', o); M.refreshTotals(o);
  const payFirst = o.delivery && k.pay_first;
  if (!payFirst) sendLines(o, me);
  M.log('Accepted an online order', `${o.number} · ${kind(o)} · ${usd(o.total_usd)}`);
  closeModal(); render();
  if (phoneOf(o)) {
    const lines = M.orderLines(o.id).filter(l => !l.void).map(l => `${l.qty} × ${l.name}`).join('\n');
    waOpen(phoneOf(o), `Hi ${first(c.name)}, thank you for ordering from *${M.bizName()}*! ✅\n\nOrder *${o.number}*\n${lines}\n*Total: ${totalTxt(o)}*\n\n` +
      (payFirst ? `${payLines()}\n\nWe start cooking as soon as the payment comes in. It will be ready about ${minutes} minutes after that.` :
        o.delivery ? `It will be with you in about ${minutes} minutes. Please have the money ready, or pay by Orange Money (${st.om}) / MoMo (${st.momo}).` :
          `It will be ready for pickup in about ${minutes} minutes at ${st.address || 'our place'}.`));
  } else toast('Accepted' + (o.channel === 'qr' ? ' and sent to the kitchen' : ''));
}
acts.on_reject = async el => {
  const o = S.get('orders', el.dataset.id); if (!o) return;
  openModal(`${mhead('Reject ' + esc(o.number))}<div class="chips" style="flex-wrap:wrap;margin-bottom:10px">${['Kitchen is closed', 'Item finished', 'Too busy right now', 'We do not deliver there', 'Could not reach you'].map(r => `<button class="chip" data-act="on_rr" data-v="${esc(r)}">${esc(r)}</button>`).join('')}</div>
    <label class="f">Reason<input id="on-why" autofocus></label>
    ${phoneOf(o) ? `<label class="tgl"><input type="checkbox" id="on-block"><span><b>Block this number</b><br><span class="mut small">For fake or prank orders. ${esc(phoneOf(o))} will not be able to order online again (unblock in Customers).</span></span></label>` : ''}
    <button class="btn danger block" data-act="on_rejectgo" data-id="${o.id}">Reject the order</button>`);
};
acts.on_rr = el => { $('#on-why').value = el.dataset.v; };
acts.on_rejectgo = el => {
  const o = S.get('orders', el.dataset.id), why = $('#on-why').value.trim();
  if (!why) return toast('Write the reason');
  Object.assign(o, { status: 'rejected', online_status: 'rejected', void_reason: why, void_by: A.user.name, closed_at: nowIso() }); S.save('orders', o);
  M.log('Rejected an online order', o.number + ' · ' + why);
  const block = $('#on-block') && $('#on-block').checked;
  if (block) { const c = findOrCreate({ name: who(o) || 'Blocked number', phone: phoneOf(o) }); if (c) { c.blocked = true; S.save('customers', c); M.log('Blocked a number from online orders', c.name + ' · ' + c.phone); } }
  closeModal(); render();
  if (block) return toast('Rejected and blocked');
  if (phoneOf(o)) waOpen(phoneOf(o), `Hi ${first(who(o))}, we are sorry 🙏 we cannot take your order ${o.number} right now (${why}). Please try again later or call us${M.settings().phone ? ' on ' + M.settings().phone : ''}. — ${M.bizName()}`);
};

// ---------- after accepting ----------
acts.on_send = el => { const o = S.get('orders', el.dataset.id); const st = sendLines(o, A.user.name); toast(st.length ? 'Sent to the ' + st.join(' and ') : 'Nothing to send'); render(); };
acts.on_pay = el => openPay(el.dataset.id);
acts.on_open = el => openOrder(el.dataset.id);
acts.on_wa = el => { const o = S.get('orders', el.dataset.id); waOpen(phoneOf(o), `Hi ${first(who(o))}, about your order ${o.number} from ${M.bizName()}: `); };
acts.on_step = el => {
  const o = S.get('orders', el.dataset.id), v = el.dataset.v; if (!o) return;
  if (v === 'out') {
    const staff = M.activeStaff();
    return openModal(`${mhead('Send out ' + esc(o.number))}<label class="f">Rider<input id="on-rider" list="on-riders" autofocus placeholder="Name of the rider"><datalist id="on-riders">${staff.map(s => `<option value="${esc(s.name)}">`).join('')}</datalist></label>
      <label class="f">Rider's phone (optional)<input id="on-rph" type="tel"></label><button class="btn go block" data-act="on_outgo" data-id="${o.id}">On the way${phoneOf(o) ? ' & tell the customer' : ''}</button>`);
  }
  step(o, v);
};
acts.on_outgo = el => {
  const o = S.get('orders', el.dataset.id), r = $('#on-rider').value.trim(); if (!r) return toast('Write the rider name');
  o.delivery = { ...(o.delivery || {}), rider: r, rider_phone: $('#on-rph').value.trim() || null }; closeModal(); step(o, 'out');
};
function step(o, v) {
  o.online_status = v; S.save('orders', o);
  M.log('Online order ' + ({ ready: 'ready', out: 'sent out', delivered: o.delivery ? 'delivered' : 'collected' }[v]), o.number);
  render();
  if (!phoneOf(o)) return;
  const n = first(who(o)), d = o.delivery || {};
  const msg = v === 'ready' ? (o.delivery ? null : `Hi ${n}, your order *${o.number}* is ready for pickup at ${M.bizName()}! 🍽️${o.status === 'paid' ? '' : '\nTotal: ' + totalTxt(o)}`)
    : v === 'out' ? `Hi ${n}, your order *${o.number}* is on the way! 🛵\nRider: ${d.rider}${d.rider_phone ? ' (' + d.rider_phone + ')' : ''}${o.status === 'paid' ? '' : '\nPlease have ' + totalTxt(o) + ' ready.'}`
      : `Thank you ${n}! Enjoy your meal 😊 We hope to serve you again soon. — ${M.bizName()}`;
  if (msg) waOpen(phoneOf(o), msg);
}

// ---------- booking requests from book.html ----------
function bookingsPanel(B) {
  return B.length ? `<div class="list">${B.map(r => `<div class="li" style="flex-wrap:wrap"><div class="grow">${isRoom(r) ? `<span class="tag gold">🛏 ${esc(RT[r.room_type] || r.room_type)} · ${r.nights || 1} night(s)</span> ` : '<span class="tag blue">🍽 Table</span> '}<b>${esc(r.name)}</b> · ${r.guests || '?'} guest(s)<br>
    <span class="mut small">${dtm(r.at)}${r.phone ? ' · ' + esc(r.phone) : ''}${r.notes ? ' · ' + esc(r.notes) : ''} · asked ${ago(r.created_at) === 'just now' ? 'just now' : ago(r.created_at) + ' ago'}</span></div>
    <div class="row" style="flex:none;gap:6px"><button class="btn sm danger" data-act="on_bk" data-id="${r.id}" data-v="cancelled">Decline</button><button class="btn sm go" data-act="on_bk" data-id="${r.id}" data-v="booked">Confirm</button></div></div>`).join('')}</div>`
    : `<p class="empty">No booking requests. ${online().bookings ? 'Guests book from the booking link.' : 'Online booking is off (Setup).'} Confirmed table bookings are under Tables → Bookings; room bookings under Rooms.</p>`;
}
acts.on_bk = el => {
  const r = S.get('reservations', el.dataset.id), v = el.dataset.v; r.status = v; S.save('reservations', r);
  M.log(v === 'booked' ? 'Confirmed an online booking' : 'Declined an online booking', r.name + ' · ' + dtm(r.at)); render();
  if (r.phone && isRoom(r)) return waOpen(r.phone, v === 'booked'
    ? `Hi ${first(r.name)}, your room at *${M.bizName()}* is confirmed ✅\n🛏 ${RT[r.room_type] || r.room_type}\n📅 Arriving ${dtm(r.at)}\n🌙 ${r.nights || 1} night(s)\n\nYou pay when you arrive. If your plans change, just reply to this message.`
    : `Hi ${first(r.name)}, we are sorry 🙏 we have no ${RT[r.room_type] || 'room'} free for those dates. Would another room or date work? Reply here. — ${M.bizName()}`);
  if (r.phone) waOpen(r.phone, v === 'booked'
    ? `Hi ${first(r.name)}, your table at *${M.bizName()}* is confirmed ✅\n📅 ${dtm(r.at)}\n👥 ${r.guests || ''} guest(s)\n\nSee you then! If your plans change, just reply to this message.`
    : `Hi ${first(r.name)}, we are sorry 🙏 we are fully booked for ${dtm(r.at)}. Would another time work for you? Reply here and we will find you a table. — ${M.bizName()}`);
};

// ---------- setup ----------
function setupPanel(k) {
  const owner = (S.meta.account || {}).role === 'owner', dis = owner ? '' : 'disabled', id = biz();
  const tables = S.all('floor_tables').sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const chk = (key, label, hint) => `<label class="tgl"><input type="checkbox" id="on-${key}" ${k[key] ? 'checked' : ''} ${dis}><span><b>${label}</b>${hint ? '<br><span class="mut small">' + hint + '</span>' : ''}</span></label>`;
  return `<div class="grid2" style="gap:16px;align-items:start"><div class="card"><h2>Settings</h2>${owner ? '' : '<div class="info">Only the owner login can change these.</div>'}
    ${chk('enabled', 'Online ordering is open', 'Turn off when the kitchen closes.')}
    ${chk('takeaway', 'Takeaway (pickup)', '')}
    ${chk('delivery', 'Delivery', 'Customers choose their area; the fee is added.')}
    ${chk('pay_first', 'Delivery is paid first', 'Orange Money / MoMo before the kitchen starts.')}
    ${chk('bookings', 'Table bookings online', 'Requests come here for you to confirm.')}
    ${chk('rooms', 'Room bookings on the “Our rooms” page', 'Guests see room photos and prices and send a request.')}
    <label class="f">Delivery areas and fee in US$ (one per line)<textarea id="on-areas" rows="4" placeholder="Paynesville = 3&#10;Sinkor = 5&#10;Congo Town = 4" ${dis}>${esc((k.areas || []).map(a => a.name + ' = ' + a.fee).join('\n'))}</textarea></label>
    <div class="grid2"><label class="f">Usual ready time (minutes)<input id="on-minutes" type="number" value="${esc(k.minutes)}" ${dis}></label>
    <label class="f">Opening hours (shown to guests)<input id="on-hours" value="${esc(k.hours)}" placeholder="Every day 10 AM – 11 PM" ${dis}></label></div>
    <label class="f">Note on the order page<input id="on-note" value="${esc(k.note)}" placeholder="Free delivery on orders over $30" ${dis}></label>
    ${owner ? '<button class="btn pri block" data-act="on_save">Save</button>' : ''}
    <p class="mut small" style="margin-bottom:0">Happy hour and time specials are set per item: Settings → Menu → item → Special price.</p></div>
    <div class="card"><h2>Links and QR codes</h2>${id ? `
      <h3>Takeaway & delivery</h3><div class="row" style="align-items:center;margin:8px 0 14px"><div class="qrbox">${qrSvg(orderUrl(), 110)}</div><div><a href="${esc(orderUrl())}" target="_blank" rel="noopener" class="small" style="word-break:break-all">${esc(orderUrl())}</a>
        <div class="row" style="flex-wrap:wrap;margin-top:8px;gap:6px"><button class="btn sm" data-act="on_copy" data-v="${esc(orderUrl())}">📋 Copy</button><button class="btn sm" data-act="on_poster" data-v="order">🖨 Poster</button></div></div></div>
      <h3>Table bookings</h3><div class="row" style="align-items:center;margin:8px 0 14px"><div class="qrbox">${qrSvg(bookUrl(), 110)}</div><div><a href="${esc(bookUrl())}" target="_blank" rel="noopener" class="small" style="word-break:break-all">${esc(bookUrl())}</a>
        <div class="row" style="flex-wrap:wrap;margin-top:8px;gap:6px"><button class="btn sm" data-act="on_copy" data-v="${esc(bookUrl())}">📋 Copy</button><button class="btn sm" data-act="on_poster" data-v="book">🖨 Poster</button></div></div></div>
      <h3>Our rooms (guesthouse)</h3><div class="row" style="align-items:center;margin:8px 0 14px"><div class="qrbox">${qrSvg(roomsUrl(), 110)}</div><div><a href="${esc(roomsUrl())}" target="_blank" rel="noopener" class="small" style="word-break:break-all">${esc(roomsUrl())}</a>
        <div class="row" style="flex-wrap:wrap;margin-top:8px;gap:6px"><button class="btn sm" data-act="on_copy" data-v="${esc(roomsUrl())}">📋 Copy</button><button class="btn sm" data-act="on_poster" data-v="rooms">🖨 Poster</button></div></div></div>
      <h3>Order from the table</h3><p class="mut small">One QR card per table. Guests scan it, order, and the order comes here marked with their table. Print, cut and put each card on its table.</p>
      <button class="btn go block" data-act="tq_print" ${tables.length ? '' : 'disabled'}>🖨 Print table numbers with QR codes (${tables.length})</button>
      <p class="mut small" style="margin-bottom:0">Put the links in your WhatsApp status, Facebook page and Google profile.</p>` : '<p class="mut">Sync first.</p>'}</div></div>`;
}
acts.on_copy = async el => { try { await navigator.clipboard.writeText(el.dataset.v); toast('Link copied'); } catch (e) { toast(el.dataset.v); } };
acts.on_save = async () => {
  const g = id => $('#on-' + id), areas = g('areas').value.split('\n').map(l => l.split(/=|:/)).filter(p => p[0].trim()).map(p => ({ name: p[0].trim(), fee: Math.max(0, parseFloat(p[1]) || 0) }));
  const o = { enabled: g('enabled').checked, takeaway: g('takeaway').checked, delivery: g('delivery').checked, pay_first: g('pay_first').checked, bookings: g('bookings').checked, rooms: g('rooms').checked,
    areas, minutes: Math.max(5, parseInt(g('minutes').value) || 30), hours: g('hours').value.trim(), note: g('note').value.trim() };
  if (o.delivery && !areas.length) return toast('Add at least one delivery area');
  try { await Y.saveBusinessSettings({ ...M.settings(), online: o }); M.log('Changed online ordering settings', o.enabled ? 'open' : 'closed'); toast('Saved'); render(); }
  catch (e) { toast(navigator.onLine ? e.message : 'Connect to the internet to save'); }
};

// ---------- print table numbers with their QR codes ----------
const allTables = () => S.all('floor_tables').sort((a, b) => (a.area + a.name).localeCompare(b.area + b.name, undefined, { numeric: true }));
acts.on_cards = acts.tq_print = () => {
  const list = allTables(); if (!list.length) return toast('Add your tables first (Settings → Tables)');
  const areas = [...new Set(list.map(t => t.area))];
  openModal(`${mhead('Print table numbers')}
    <p class="mut" style="margin-top:0">Each table gets its number and its own QR code. Guests scan it to see the menu${online().enabled ? ' and order' : ''}; the order arrives marked with that table.</p>
    <label class="f">Which tables</label><div class="chips" style="flex-wrap:wrap;margin:6px 0 14px">${[['', 'All (' + list.length + ')'], ...areas.map(a => [a, a + ' (' + list.filter(t => t.area === a).length + ')'])].map(([v, l], i) => `<button class="chip${i ? '' : ' on'}" data-act="tq_area" data-v="${esc(v)}">${esc(l)}</button>`).join('')}</div>
    <input type="hidden" id="tq-area" value=""><input type="hidden" id="tq-size" value="4">
    <label class="f">Size</label><div class="chips" style="flex-wrap:wrap;margin:6px 0 14px">
      <button class="chip on" data-act="tq_size" data-v="4">Table cards · 4 per page</button><button class="chip" data-act="tq_size" data-v="1">Big signs · 1 per page</button></div>
    ${online().enabled ? '' : '<div class="info">Online ordering is off, so guests can see the menu but not order yet. Turn it on in Online orders → Setup. The same printed cards keep working.</div>'}
    <button class="btn go block lg" data-act="tq_go">🖨 Print table numbers</button>`);
};
acts.tq_area = el => { $('#tq-area').value = el.dataset.v; for (const b of document.querySelectorAll('[data-act="tq_area"]')) b.classList.toggle('on', b === el); };
acts.tq_size = el => { $('#tq-size').value = el.dataset.v; for (const b of document.querySelectorAll('[data-act="tq_size"]')) b.classList.toggle('on', b === el); };
acts.tq_go = async () => {
  const area = $('#tq-area').value, per = Number($('#tq-size').value), list = allTables().filter(t => !area || t.area === area);
  closeModal(); toast('Making the PDF…');
  const P = await K.newDoc('cg', 'Table numbers', []), lk = P.lk; P.deletePage(1);
  const big = per === 1, cw = big ? 210 : 105, ch = big ? 297 : 148.5, k = big ? 2 : 1;
  list.forEach((t, i) => {
    if (i % per === 0) P.addPage();
    const x = big ? 0 : (i % 2) * cw, y = big ? 0 : Math.floor((i % 4) / 2) * ch, cx = x + cw / 2;
    // dark band with the logo
    P.setFillColor(...lk.band); P.rect(x, y, cw, 26 * k, 'F');
    if (P.logo) try { const lw = 30 * k; P.addImage(P.logo, 'JPEG', cx - lw / 2, y + 2 * k, lw, lw / lk.ratio); } catch (e) {}
    P.setFillColor(...lk.accent); P.rect(x, y + 26 * k, cw, 1.2 * k, 'F');
    // TABLE + the number, as big as fits
    P.setFont('helvetica', 'bold'); P.setFontSize(11 * k); P.setTextColor(...lk.accent);
    P.text('T A B L E', cx, y + 36 * k, { align: 'center' });
    const name = /^\d+$/.test(t.name) ? t.name : t.name.replace(/^(table|tbl|t)\s*(?=\d)/i, '');
    let fs = 64 * k; P.setFont('helvetica', 'bold'); P.setFontSize(fs);
    while (fs > 18 && P.getTextWidth(name) > cw - 16 * k) { fs -= 2; P.setFontSize(fs); }
    P.setTextColor(...lk.ink); P.text(name, cx, y + 36 * k + fs * 0.3528 * 0.82 + 3 * k, { align: 'center' });
    // QR code
    const qs = 52 * k, qy = y + 63 * k;
    drawQr(P, orderUrl(t.id), cx - qs / 2, qy, qs);
    P.setFont('helvetica', 'bold'); P.setFontSize(10 * k); P.setTextColor(...lk.accent);
    P.text('SCAN FOR THE MENU & ORDER', cx, qy + qs + 7 * k, { align: 'center' });
    P.setFont('helvetica', 'normal'); P.setFontSize(8 * k); P.setTextColor(100);
    P.text(['Open your phone camera and point it at the code.', 'We bring your order to this table.'], cx, qy + qs + 13 * k, { align: 'center' });
    P.setFontSize(7 * k); P.setTextColor(150); P.text(t.area + ' · ' + M.bizName(), cx, y + ch - 5 * k, { align: 'center' });
    if (!big) { P.setDrawColor(190); P.setLineDashPattern([2, 2], 0); P.rect(x, y, cw, ch); P.setLineDashPattern([], 0); }
  });
  M.log('Printed table numbers', list.length + ' table(s)' + (area ? ' · ' + area : ''));
  await saveBlob(P.output('blob'), 'Table numbers' + (area ? ' ' + area : '') + '.pdf', 'application/pdf');
};
acts.on_poster = async el => {
  const kind = el.dataset.v, book = kind === 'book', rooms = kind === 'rooms', url = rooms ? roomsUrl() : book ? bookUrl() : orderUrl(), k = online(), W = 210;
  const P = await K.newDoc('cg', '', []), lk = P.lk; P.y = 66;
  P.setFont('helvetica', 'bold'); P.setFontSize(11); P.setTextColor(...lk.accent); P.text(rooms ? 'GUESTHOUSE  ·  SEE OUR ROOMS' : book ? 'BOOK YOUR TABLE ONLINE' : 'ORDER ONLINE  ·  ' + [k.takeaway && 'TAKEAWAY', k.delivery && 'DELIVERY'].filter(Boolean).join(' & '), W / 2, 52, { align: 'center' });
  P.setFont('times', 'bold'); P.setFontSize(44); P.setTextColor(...lk.ink); P.text(rooms ? 'STAY WITH US' : book ? 'RESERVE A TABLE' : 'HUNGRY?', W / 2, P.y + 6, { align: 'center' });
  P.setFontSize(22); P.setTextColor(...lk.accent); P.text(rooms ? 'Photos, prices and booking on your phone' : book ? 'Birthdays · dates · family dinners · meetings' : 'Scan, order, and we get it ready', W / 2, P.y + 20, { align: 'center' });
  const qs = 92; drawQr(P, url, (W - qs) / 2, P.y + 34, qs);
  P.setFont('helvetica', 'normal'); P.setFontSize(12); P.setTextColor(80);
  P.text(['Open your phone camera and point it at the code.', rooms ? '' : k.hours ? 'Hours: ' + k.hours : '', rooms ? '' : k.note || ''].filter(Boolean), W / 2, P.y + 140, { align: 'center' });
  P.setFontSize(9); P.setTextColor(130); P.text(url, W / 2, P.y + 166, { align: 'center' });
  await saveBlob(P.output('blob'), rooms ? 'Our rooms poster.pdf' : book ? 'Book a table poster.pdf' : 'Order online poster.pdf', 'application/pdf');
};

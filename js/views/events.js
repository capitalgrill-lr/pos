// Bailey Caters: events (catering jobs) and the event staff who work them.
// Each event has its client, date, venue, menu, tasks, the staff on the job and their pay,
// other costs, and its quotations / proformas / invoices — so the owner sees the profit of every event.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, nowIso, toast, uuid, dtm } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, ask, approve } from '../ui.js';
import { docTotals, newDoc, setTab } from './docs.js';
import { findOrCreate } from './customers.js';
import { sendMenu } from '../send.js';
import { loadPdf, logoData, saveBlob, plainPdf } from '../print.js';

export const STATUSES = ['Enquiry', 'Quoted', 'Booked', 'Preparing', 'Done', 'Cancelled'];
const STAG = { Enquiry: '', Quoted: 'blue', Booked: 'gold', Preparing: 'gold', Done: 'green', Cancelled: 'red' };
export const EVENT_JOBS = ['Supervisor', 'Cook', 'Kitchen helper', 'Waiter / waitress', 'Bartender', 'Usher', 'Decorator', 'MC / DJ', 'Driver', 'Cleaner', 'Security'];
const today = () => new Date().toISOString().slice(0, 10);
const toUsd = (a, cur) => cur === 'LRD' ? Number(a || 0) / M.rate() : Number(a || 0);
const r2 = v => Math.round(v * 100) / 100;

export const isEventStaff = s => s.unit === 'Bailey Caters' || M.isEventRole(s.role);
export const eventDocs = ev => S.all('documents', d => d.event && d.event.ref === ev.id).sort((a, b) => a.created_at.localeCompare(b.created_at));

// Income, money received, costs and profit of one event (in US$).
export function eventMoney(ev) {
  const docs = eventDocs(ev).filter(d => d.status !== 'Cancelled');
  const inv = docs.filter(d => d.type === 'invoice'), quoted = docs.filter(d => d.type !== 'invoice').pop();
  const income = inv.length ? inv.reduce((a, d) => a + toUsd(docTotals(d).total, d.currency), 0) : quoted ? toUsd(docTotals(quoted).total, quoted.currency) : 0;
  const received = docs.reduce((a, d) => a + toUsd(docTotals(d).paid, d.currency), 0);
  const staffCost = (ev.staff || []).reduce((a, x) => a + toUsd(x.pay, x.cur), 0);
  const staffOwed = (ev.staff || []).filter(x => !x.paid_at).reduce((a, x) => a + toUsd(x.pay, x.cur), 0);
  const otherCost = (ev.costs || []).reduce((a, x) => a + toUsd(x.amount, x.cur), 0);
  return { income, invoiced: inv.length > 0, received, staffCost, staffOwed, otherCost, cost: staffCost + otherCost, profit: income - staffCost - otherCost };
}

// ======================= events list =======================
let show = 'upcoming', q = '';
export function vEvents(head) {
  const t = today();
  const all = S.all('events').filter(e => !q || (e.name + ' ' + (e.client?.name || '') + ' ' + (e.venue || '')).toLowerCase().includes(q.toLowerCase()));
  const list = (show === 'upcoming' ? all.filter(e => (e.date || t) >= t && !['Done', 'Cancelled'].includes(e.status)) : show === 'past' ? all.filter(e => (e.date || t) < t || ['Done', 'Cancelled'].includes(e.status)) : all)
    .sort((a, b) => show === 'upcoming' ? (a.date || '').localeCompare(b.date || '') : (b.date || '').localeCompare(a.date || ''));
  const month = t.slice(0, 7), mEv = S.all('events', e => (e.date || '').startsWith(month) && e.status !== 'Cancelled');
  const mm = mEv.map(eventMoney), prof = mm.reduce((a, m) => a + m.profit, 0), inc = mm.reduce((a, m) => a + m.income, 0);
  const owedStaff = S.all('events').reduce((a, e) => a + eventMoney(e).staffOwed, 0);
  return `${head}<div class="cards3" style="margin-bottom:14px">
      <div class="card"><small class="mut">Events this month</small><div class="big num">${mEv.length}</div><span class="mut small">${S.all('events', e => e.date >= t && ['Booked', 'Preparing'].includes(e.status)).length} booked ahead</span></div>
      <div class="card"><small class="mut">Income this month</small><div class="big num">${usd(inc)}</div><span class="mut small">profit about ${usd(prof)}</span></div>
      <div class="card"><small class="mut">Event staff not yet paid</small><div class="big num" style="${owedStaff > 0.01 ? 'color:var(--flame-d)' : ''}">${usd(owedStaff)}</div><span class="mut small">across all events</span></div></div>
    <div class="page-h"><div class="chips">${[['upcoming', 'Coming up'], ['past', 'Past'], ['all', 'All']].map(([k, l]) => `<button class="chip${show === k ? ' on' : ''}" data-act="ev_show" data-v="${k}">${l}</button>`).join('')}</div>
      <button class="btn pri" data-act="ev_edit" data-id="">+ New event</button></div>
    <input placeholder="Search event, client or venue" value="${esc(q)}" data-in="ev_q" style="margin-bottom:12px">
    <div class="list">${list.map(e => { const m = eventMoney(e), d = e.date ? new Date(e.date + 'T12:00:00') : null; return `<button class="li" data-act="ev_open" data-id="${e.id}">
      <div class="evdate">${d ? `<b>${d.getDate()}</b><small>${d.toLocaleString('en', { month: 'short' })}</small>` : '<small>no date</small>'}</div>
      <div class="grow"><b>${esc(e.name)}</b> <span class="tag ${STAG[e.status] || ''}">${esc(e.status)}</span><br>
      <span class="mut small">${esc(e.client?.name || e.client?.org || '')}${e.venue ? ' · ' + esc(e.venue) : ''}${e.guests ? ' · ' + e.guests + ' guests' : ''}${e.start_time ? ' · ' + esc(e.start_time) : ''} · ${(e.staff || []).length} staff</span></div>
      <div style="text-align:right"><b class="num">${usd(m.income)}</b><br><span class="small ${m.profit < 0 ? '' : 'mut'}" style="${m.profit < 0 ? 'color:var(--flame-d)' : ''}">profit ${usd(m.profit)}</span></div></button>`; }).join('') || `<p class="empty">${show === 'upcoming' ? 'No events coming up. Tap “+ New event” when a client books.' : 'Nothing here yet.'}</p>`}</div>`;
}
acts.ev_show = el => { show = el.dataset.v; render(); };
inputs.ev_q = el => { q = el.value; render(); };

// ======================= add / edit an event =======================
acts.ev_edit = el => {
  const e = el.dataset.id ? S.get('events', el.dataset.id) : null, c = e ? e.client || {} : {};
  openModal(`${mhead(e ? 'Edit event' : 'New event')}
    <div class="grid2"><label class="f">Event<input id="ev-name" value="${esc(e ? e.name : '')}" placeholder="Wedding reception, NGO workshop lunch…" autofocus></label>
    <label class="f">Status<select id="ev-st">${STATUSES.map(s => `<option ${(e ? e.status : 'Enquiry') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <label class="f">Date<input id="ev-date" type="date" value="${esc(e ? e.date || '' : '')}"></label>
    <div class="row"><label class="f" style="margin:0">Starts<input id="ev-t1" type="time" value="${esc(e ? e.start_time || '' : '')}"></label><label class="f" style="margin:0">Ends<input id="ev-t2" type="time" value="${esc(e ? e.end_time || '' : '')}"></label></div>
    <label class="f">Venue<input id="ev-venue" value="${esc(e ? e.venue || '' : '')}"></label>
    <label class="f">Number of guests<input id="ev-g" type="number" min="0" value="${esc(e ? e.guests ?? '' : '')}"></label></div>
    <h3>Client</h3><div class="grid2">
    <label class="f">Name<input id="ev-cn" value="${esc(c.name || '')}"></label><label class="f">Company / organisation<input id="ev-co" value="${esc(c.org || '')}"></label>
    <label class="f">Phone (WhatsApp)<input id="ev-cp" type="tel" value="${esc(c.phone || '')}"></label><label class="f">Email<input id="ev-ce" type="email" value="${esc(c.email || '')}"></label></div>
    <label class="f">Menu<textarea id="ev-menu" rows="3" placeholder="Jollof rice, fried chicken, potato greens, fruit punch…">${esc(e ? e.menu || '' : '')}</textarea></label>
    <label class="f">Notes (setup, decoration, special requests)<textarea id="ev-notes" rows="2">${esc(e ? e.notes || '' : '')}</textarea></label>
    <button class="btn pri block lg" data-act="ev_save" data-id="${e ? e.id : ''}">Save event</button>`, { wide: true });
};
acts.ev_save = el => {
  const e = el.dataset.id ? S.get('events', el.dataset.id) : null, g = id => $(id).value.trim();
  if (!g('#ev-name')) return toast('Enter the event name');
  if (!g('#ev-cn') && !g('#ev-co')) return toast('Enter the client name');
  const client = { name: g('#ev-cn'), org: g('#ev-co'), phone: g('#ev-cp'), email: g('#ev-ce') };
  const cu = findOrCreate(client);
  const row = S.save('events', Object.assign(e || { brand: 'bailey', tasks: defaultTasks(), staff: [], costs: [] }, {
    name: g('#ev-name'), status: $('#ev-st').value, date: g('#ev-date') || null, start_time: g('#ev-t1') || null, end_time: g('#ev-t2') || null,
    venue: g('#ev-venue') || null, guests: parseInt(g('#ev-g')) || null, client, customer_id: cu ? cu.id : null, menu: g('#ev-menu') || null, notes: g('#ev-notes') || null }));
  // keep the event details on its documents up to date
  for (const d of eventDocs(row)) { d.event = { ...d.event, name: row.name, date: row.date || '', place: row.venue || '', guests: row.guests || '' }; S.save('documents', d); }
  M.log(e ? 'Changed an event' : 'Added an event', `${row.name} · ${row.date || 'no date'} · ${client.name || client.org}`);
  render(); evWin(row.id);
};
const defaultTasks = () => ['Confirm menu and number of guests with the client', 'Deposit received', 'Buy ingredients and drinks', 'Book staff and transport', 'Pack equipment (chafing dishes, plates, cutlery, linen)', 'Collect balance and get feedback']
  .map(t => ({ id: uuid(), text: t, done: false }));

// ======================= one event =======================
acts.ev_open = el => evWin(el.dataset.id);
export function evWin(id) {
  const e = S.get('events', id); if (!e) return;
  const m = eventMoney(e), docs = eventDocs(e), c = e.client || {};
  const dlabel = e.date ? new Date(e.date + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : 'No date yet';
  openModal(`${mhead(esc(e.name))}
    <p style="margin-top:0"><span class="tag ${STAG[e.status] || ''}">${esc(e.status)}</span> <span class="tag gold">Bailey Caters</span></p>
    <div class="info"><b>${esc(dlabel)}</b>${e.start_time ? ' · ' + esc(e.start_time) + (e.end_time ? '–' + esc(e.end_time) : '') : ''}${e.venue ? '<br>📍 ' + esc(e.venue) : ''}${e.guests ? '<br>👥 ' + e.guests + ' guests' : ''}
      <br>Client: <b>${esc(c.name || '')}</b>${c.org ? ' · ' + esc(c.org) : ''}${c.phone ? ' · ' + esc(c.phone) : ''}</div>
    <div class="row" style="flex-wrap:wrap;margin-bottom:6px"><select data-in="ev_status" data-id="${e.id}" style="flex:1;min-width:140px">${STATUSES.map(s => `<option ${e.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <button class="btn" data-act="ev_edit" data-id="${e.id}">Edit</button><button class="btn go" data-act="ev_sheet" data-id="${e.id}">Event sheet (WhatsApp / PDF)</button></div>

    <div class="cards3" style="margin:12px 0"><div class="card"><small class="mut">${m.invoiced ? 'Invoiced' : 'Quoted'}</small><div class="big num">${usd(m.income)}</div><span class="mut small">received ${usd(m.received)}</span></div>
      <div class="card"><small class="mut">Costs</small><div class="big num">${usd(m.cost)}</div><span class="mut small">staff ${usd(m.staffCost)} · other ${usd(m.otherCost)}</span></div>
      <div class="card"><small class="mut">Profit</small><div class="big num" style="${m.profit < 0 ? 'color:var(--flame-d)' : 'color:var(--pay)'}">${usd(m.profit)}</div><span class="mut small">${m.staffOwed > 0.01 ? 'staff still owed ' + usd(m.staffOwed) : 'staff all paid'}</span></div></div>

    <h3>Quotation, proforma & invoice</h3>
    <div class="list" style="margin-bottom:8px">${docs.map(d => { const t = docTotals(d); return `<button class="li" data-act="dc_open" data-id="${d.id}"><div class="grow"><b>${esc(d.number)}</b> <span class="mut small">${esc(d.type)} · ${esc(d.status)}</span></div><b class="num">${money(t.total, d.currency)}</b></button>`; }).join('') || '<p class="mut small">None yet.</p>'}</div>
    <div class="row" style="flex-wrap:wrap;margin-bottom:14px">${[['quote', '+ Quotation'], ['proforma', '+ Proforma'], ['invoice', '+ Invoice']].map(([k, l]) => `<button class="btn sm" data-act="ev_doc" data-id="${e.id}" data-v="${k}">${l}</button>`).join('')}</div>

    <h3>Staff on this event</h3>
    <table><tbody>${(e.staff || []).map(x => `<tr><td><b>${esc(x.name)}</b><br><span class="mut small">${esc(x.job || '')}${x.phone ? ' · ' + esc(x.phone) : ''}</span></td>
      <td class="n">${money(x.pay, x.cur)}<br>${x.paid_at ? `<span class="tag green">paid ${esc(x.paid_at.slice(0, 10))}</span>` : '<span class="tag red">not paid</span>'}</td>
      <td class="n" style="white-space:nowrap">${x.paid_at ? '' : `<button class="btn sm go" data-act="ev_pay" data-id="${e.id}" data-v="${x.id}">Pay</button> `}${x.paid_at ? '' : `<button class="btn sm ghost" data-act="ev_unstaff" data-id="${e.id}" data-v="${x.id}">✕</button>`}</td></tr>`).join('') || '<tr><td class="mut">No staff added yet.</td></tr>'}</tbody></table>
    <button class="btn sm" style="margin:8px 0 14px" data-act="ev_staff" data-id="${e.id}">+ Add staff</button>

    <h3>Checklist</h3>
    <div class="list" style="margin-bottom:8px">${(e.tasks || []).map(t => `<label class="li" style="cursor:pointer"><input type="checkbox" ${t.done ? 'checked' : ''} data-in="ev_task" data-id="${e.id}" data-v="${t.id}" style="width:22px;height:22px;flex:none"><span class="grow" style="${t.done ? 'text-decoration:line-through;color:var(--mut)' : ''}">${esc(t.text)}</span></label>`).join('')}</div>
    <div class="row" style="margin-bottom:14px"><input id="ev-newtask" placeholder="Add a task" data-enter="ev_addtask" data-id="${e.id}"><button class="btn sm" style="flex:none" data-act="ev_addtask" data-id="${e.id}">Add</button></div>

    <h3>Other costs</h3>
    <table><tbody>${(e.costs || []).map(x => `<tr><td>${esc(x.desc)}<br><span class="mut small">${esc((x.at || '').slice(0, 10))}${x.drawer ? ' · from the cash drawer' : ''}</span></td><td class="n">${money(x.amount, x.cur)}</td></tr>`).join('') || '<tr><td class="mut">None yet (ingredients, transport, rentals…)</td></tr>'}</tbody></table>
    <button class="btn sm" style="margin:8px 0 14px" data-act="ev_cost" data-id="${e.id}">+ Add cost</button>
    ${e.menu ? `<h3>Menu</h3><p style="white-space:pre-wrap">${esc(e.menu)}</p>` : ''}${e.notes ? `<h3>Notes</h3><p style="white-space:pre-wrap">${esc(e.notes)}</p>` : ''}`, { wide: true });
}
inputs.ev_status = el => { const e = S.get('events', el.dataset.id); if (el.value === e.status) return; e.status = el.value; S.save('events', e); M.log('Event status', `${e.name} → ${e.status}`); render(); evWin(e.id); };
inputs.ev_task = el => { const e = S.get('events', el.dataset.id), t = (e.tasks || []).find(x => x.id === el.dataset.v); if (!t) return; t.done = el.checked; t.by = A.user.name; S.save('events', e); evWin(e.id); };
acts.ev_addtask = el => { const e = S.get('events', el.dataset.id), v = $('#ev-newtask').value.trim(); if (!v) return; e.tasks = [...(e.tasks || []), { id: uuid(), text: v, done: false }]; S.save('events', e); evWin(e.id); };
acts.ev_doc = el => {
  const e = S.get('events', el.dataset.id), type = el.dataset.v;
  const prev = eventDocs(e).filter(d => d.status !== 'Cancelled').pop();
  newDoc(type, { brand: 'bailey', customer: { ...(e.client || {}) }, customer_id: e.customer_id || null, currency: prev ? prev.currency : 'USD',
    lines: prev ? JSON.parse(JSON.stringify(prev.lines)) : [{ desc: 'Catering per person' + (e.menu ? ' (' + e.menu.split('\n')[0].slice(0, 60) + ')' : ''), qty: e.guests || 1, price: 0 }],
    event: { name: e.name, date: e.date || '', place: e.venue || '', guests: e.guests || '', time: e.start_time || '', ref: e.id }, notes: e.menu ? 'Menu: ' + e.menu : '' });
  if (e.status === 'Enquiry' && type === 'quote') { e.status = 'Quoted'; S.save('events', e); }
};

// ----- staff on an event -----
acts.ev_staff = el => {
  const e = S.get('events', el.dataset.id), on = new Set((e.staff || []).map(x => x.staff_id));
  const people = M.activeStaff().filter(s => !on.has(s.id)).sort((a, b) => (isEventStaff(b) - isEventStaff(a)) || a.name.localeCompare(b.name));
  openModal(`${mhead('Add staff to ' + esc(e.name))}
    <label class="f">Person<select id="es-p" data-in="es_pick">${people.map(s => `<option value="${s.id}">${esc(s.name)}${isEventStaff(s) ? '' : ' (' + esc(s.unit || 'Capital Grill') + ')'}${s.pay_rate ? ' · ' + money(s.pay_rate, 'USD') + (s.pay_unit ? '/' + esc(s.pay_unit) : '') : ''}</option>`).join('')}</select></label>
    <p class="mut small" style="margin-top:-6px">Not in the list? Add them in the “Event staff” tab first.</p>
    <div class="grid2"><label class="f">Job at this event<input id="es-job" list="es-jobs" placeholder="Waiter, cook, usher…"><datalist id="es-jobs">${EVENT_JOBS.map(j => `<option value="${j}">`).join('')}</datalist></label>
    <div class="row"><label class="f" style="margin:0">Pay<input id="es-pay" type="number" inputmode="decimal" value="${people[0] && people[0].pay_rate ? people[0].pay_rate : ''}"></label>
    <label class="f" style="margin:0;flex:none;width:90px">In<select id="es-cur"><option value="USD">US$</option><option value="LRD">L$</option></select></label></div></div>
    <button class="btn pri block" data-act="ev_staffgo" data-id="${e.id}" ${people.length ? '' : 'disabled'}>Add to event</button>`);
};
inputs.es_pick = el => { const s = S.get('staff', el.value); if (!s) return; $('#es-pay').value = s.pay_rate ?? ''; $('#es-job').value = s.skills ? s.skills.split(',')[0].trim() : ''; };
acts.ev_staffgo = el => {
  const e = S.get('events', el.dataset.id), s = S.get('staff', $('#es-p').value), pay = parseFloat($('#es-pay').value);
  if (!s) return toast('Pick a person');
  if (!(pay >= 0)) return toast('Enter their pay for this event (0 if none)');
  e.staff = [...(e.staff || []), { id: uuid(), staff_id: s.id, name: s.name, phone: s.phone || '', job: $('#es-job').value.trim() || (s.skills || ''), pay, cur: $('#es-cur').value }];
  S.save('events', e); M.log('Added staff to an event', `${s.name} · ${e.name} · ${money(pay, $('#es-cur').value)}`);
  evWin(e.id);
};
acts.ev_unstaff = async el => {
  const e = S.get('events', el.dataset.id), x = (e.staff || []).find(y => y.id === el.dataset.v);
  if (!(await ask('Remove ' + esc(x.name) + '?', 'They will be taken off this event.', 'Remove', true))) return evWin(e.id);
  e.staff = e.staff.filter(y => y.id !== x.id); S.save('events', e); evWin(e.id);
};
acts.ev_pay = el => {
  const e = S.get('events', el.dataset.id), x = (e.staff || []).find(y => y.id === el.dataset.v);
  openModal(`${mhead('Pay ' + esc(x.name))}
    <div class="due"><div><small>${esc(e.name)}${x.job ? ' · ' + esc(x.job) : ''}</small><strong class="num">${money(x.pay, x.cur)}</strong></div></div>
    <label class="f">Paid by<select id="ep-m"><option>Cash</option><option>Orange Money</option><option>MTN MoMo</option><option>Bank transfer</option></select></label>
    <label class="f" style="display:flex;gap:10px;align-items:center;flex-direction:row"><input type="checkbox" id="ep-d" style="width:22px;height:22px"> Cash taken from the restaurant's cash drawer today (records an expense)</label>
    <button class="btn go block lg" data-act="ev_paygo" data-id="${e.id}" data-v="${x.id}">Mark as paid</button>`);
};
acts.ev_paygo = el => {
  const e = S.get('events', el.dataset.id), x = (e.staff || []).find(y => y.id === el.dataset.v), m = $('#ep-m').value, drawer = $('#ep-d').checked;
  Object.assign(x, { paid_at: nowIso(), paid_by: A.user.name, method: m, drawer });
  S.save('events', e);
  if (drawer && m === 'Cash') S.save('expenses', { day: M.today(), description: `Bailey Caters event staff · ${x.name} · ${e.name}`, amount: Number(x.pay), currency: x.cur, taken_by: x.name, given_by: A.user.name });
  M.log('Paid event staff', `${x.name} · ${money(x.pay, x.cur)} · ${e.name} · ${m}${drawer ? ' (from drawer)' : ''}`);
  toast(x.name + ' paid'); render(); evWin(e.id);
};

// ----- other costs -----
acts.ev_cost = el => {
  const e = S.get('events', el.dataset.id);
  openModal(`${mhead('Cost for ' + esc(e.name))}
    <label class="f">What for<input id="ec-d" placeholder="Ingredients, transport, chairs rental, gas…" autofocus></label>
    <div class="grid2"><label class="f">Amount<input id="ec-a" type="number" inputmode="decimal"></label><label class="f">Currency<select id="ec-c"><option value="USD">US$</option><option value="LRD">L$</option></select></label></div>
    <label class="f" style="display:flex;gap:10px;align-items:center;flex-direction:row"><input type="checkbox" id="ec-dr" style="width:22px;height:22px"> Taken from the restaurant's cash drawer today (records an expense)</label>
    <label class="f">Who took the money (if from the drawer)<input id="ec-t"></label>
    <button class="btn pri block" data-act="ev_costgo" data-id="${e.id}">Save cost</button>`);
};
acts.ev_costgo = el => {
  const e = S.get('events', el.dataset.id), d = $('#ec-d').value.trim(), a = parseFloat($('#ec-a').value), c = $('#ec-c').value, drawer = $('#ec-dr').checked, who = $('#ec-t').value.trim();
  if (!d) return toast('Write what the cost was for'); if (!(a > 0)) return toast('Enter the amount');
  if (drawer && !who) return toast('Write who took the money');
  e.costs = [...(e.costs || []), { id: uuid(), desc: d, amount: a, cur: c, drawer, at: nowIso(), by: A.user.name }];
  S.save('events', e);
  if (drawer) S.save('expenses', { day: M.today(), description: `Bailey Caters · ${d} · ${e.name}`, amount: a, currency: c, taken_by: who, given_by: A.user.name });
  M.log('Event cost', `${e.name} · ${d} · ${money(a, c)}${drawer ? ' (from drawer)' : ''}`);
  evWin(e.id);
};

// ----- event sheet for the team (no pay amounts on it) -----
function sheetText(e) {
  const c = e.client || {};
  return [`*BAILEY CATERS — EVENT SHEET*`, `*${e.name}*`, e.date ? new Date(e.date + 'T12:00:00').toDateString() + (e.start_time ? ' · ' + e.start_time + (e.end_time ? '–' + e.end_time : '') : '') : '',
    e.venue ? 'Venue: ' + e.venue : '', e.guests ? 'Guests: ' + e.guests : '', `Client: ${c.name || c.org || ''}${c.phone ? ' (' + c.phone + ')' : ''}`, '',
    e.menu ? '*Menu*\n' + e.menu + '\n' : '', (e.staff || []).length ? '*Team*\n' + e.staff.map(x => `• ${x.name}${x.job ? ' — ' + x.job : ''}${x.phone ? ' (' + x.phone + ')' : ''}`).join('\n') + '\n' : '',
    e.notes ? '*Notes*\n' + e.notes : ''].filter(Boolean).join('\n');
}
acts.ev_sheet = el => {
  const e = S.get('events', el.dataset.id);
  sendMenu({ title: 'Event sheet · ' + e.name, phone: '', phoneLabel: 'WhatsApp number (staff member or group admin)', message: sheetText(e), makePdf: () => sheetPdf(e) });
};
async function sheetPdf(e) {
  await loadPdf();
  const b = M.brand('bailey'), P = plainPdf(new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' })), L = 16, R = 194, c = e.client || {};
  const logo = await logoData(b.logo); if (logo) try { P.addImage(logo, 'JPEG', L, 10, 43, 25); } catch (x) {}
  P.setFont('helvetica', 'bold'); P.setFontSize(18); P.setTextColor(184, 146, 42); P.text('EVENT SHEET', R, 18, { align: 'right' });
  P.setTextColor(20); P.setFontSize(15); P.text(e.name, R, 26, { align: 'right' });
  let y = 44; P.setDrawColor(184, 146, 42); P.setLineWidth(0.6); P.line(L, y - 5, R, y - 5);
  const row = (k, v) => { if (!v) return; P.setFont('helvetica', 'bold'); P.setFontSize(10); P.text(k, L, y); P.setFont('helvetica', 'normal'); const t = P.splitTextToSize(String(v), R - L - 35); P.text(t, L + 35, y); y += t.length * 5 + 2; };
  row('Date', e.date ? new Date(e.date + 'T12:00:00').toDateString() : 'Not set'); row('Time', e.start_time ? e.start_time + (e.end_time ? ' - ' + e.end_time : '') : '');
  row('Venue', e.venue); row('Guests', e.guests); row('Client', [c.name, c.org, c.phone].filter(Boolean).join(' · ')); row('Status', e.status);
  const block = (title, lines) => { if (!lines.length) return; if (y > 250) { P.addPage(); y = 20; } y += 3; P.setFillColor(17, 20, 32); P.rect(L, y - 5, R - L, 7, 'F'); P.setTextColor(255); P.setFont('helvetica', 'bold'); P.setFontSize(10); P.text(title, L + 2, y); P.setTextColor(20); P.setFont('helvetica', 'normal'); y += 7;
    for (const l of lines) { const t = P.splitTextToSize(l, R - L - 4); if (y + t.length * 5 > 285) { P.addPage(); y = 20; } P.text(t, L + 2, y); y += t.length * 5 + 1; } };
  block('MENU', (e.menu || '').split('\n').filter(Boolean));
  block('TEAM', (e.staff || []).map(x => `${x.name}${x.job ? '  -  ' + x.job : ''}${x.phone ? '   (' + x.phone + ')' : ''}`));
  block('CHECKLIST', (e.tasks || []).map(t => (t.done ? '[x] ' : '[  ] ') + t.text));
  block('NOTES', (e.notes || '').split('\n').filter(Boolean));
  P.setFontSize(8); P.setTextColor(140); P.text('Bailey Caters · Great Food · Good People · a ' + M.bizName() + ' business', 105, 290, { align: 'center' });
  await saveBlob(P.output('blob'), `Event sheet ${e.date || ''} ${e.name}.pdf`.replace(/[\/\\:*?"<>|]/g, '-'), 'application/pdf');
}

// ======================= event staff (the Bailey Caters team) =======================
export function vTeam(head) {
  const people = S.all('staff', s => isEventStaff(s)).sort((a, b) => (b.active !== false) - (a.active !== false) || a.name.localeCompare(b.name));
  const evs = S.all('events');
  const stats = s => { let n = 0, paid = 0, owed = 0; for (const e of evs) for (const x of e.staff || []) if (x.staff_id === s.id) { n++; if (x.paid_at) paid += toUsd(x.pay, x.cur); else owed += toUsd(x.pay, x.cur); } return { n, paid, owed }; };
  return `${head}<div class="page-h"><div><h2 style="margin:0">Event staff</h2><span class="mut small">People Bailey Caters calls for events. They don't sign in to the tills unless you give them a PIN.</span></div>
      <button class="btn pri" data-act="sf_edit" data-id="" data-unit="Bailey Caters" data-role="event">+ Add event staff</button></div>
    <div class="list">${people.map(s => { const st = stats(s); return `<button class="li" data-act="tm_open" data-id="${s.id}">${s.photo ? `<img src="${s.photo}" alt="" style="width:40px;height:50px;object-fit:cover;border-radius:8px;flex:none">` : ''}
      <div class="grow"><b>${esc(s.name)}</b> <span class="mut small">${esc(s.staff_no || '')}</span> <span class="tag">${esc(M.ROLES[s.role] || s.role)}</span>${s.active === false ? ' <span class="tag red">off</span>' : ''}<br>
      <span class="mut small">${esc(s.skills || 'no skills listed')}${s.phone ? ' · ' + esc(s.phone) : ''}${s.pay_rate ? ' · ' + money(s.pay_rate, 'USD') + (s.pay_unit ? ' per ' + esc(s.pay_unit) : '') : ''} · ${st.n} event(s)</span></div>
      <div style="text-align:right"><span class="small mut">paid ${usd(st.paid)}</span>${st.owed > 0.01 ? `<br><span class="small" style="color:var(--flame-d)">owed ${usd(st.owed)}</span>` : ''}</div></button>`; }).join('') || '<p class="empty">No event staff yet. Add the waiters, cooks, ushers and helpers you call for events.</p>'}</div>`;
}
acts.tm_open = el => {
  const s = S.get('staff', el.dataset.id);
  const jobs = []; for (const e of S.all('events')) for (const x of e.staff || []) if (x.staff_id === s.id) jobs.push([e, x]);
  jobs.sort((a, b) => (b[0].date || '').localeCompare(a[0].date || ''));
  openModal(`${mhead(esc(s.name))}
    <div class="info">${esc(M.ROLES[s.role] || s.role)} · ${esc(s.unit || 'Capital Grill')}${s.staff_no ? ' · ID ' + esc(s.staff_no) : ''}${s.phone ? '<br>' + esc(s.phone) : ''}${s.skills ? '<br>Can do: ' + esc(s.skills) : ''}</div>
    <h3>Events worked</h3><table><tbody>${jobs.map(([e, x]) => `<tr><td>${esc(e.date || '')} · <b>${esc(e.name)}</b><br><span class="mut small">${esc(x.job || '')}</span></td><td class="n">${money(x.pay, x.cur)}<br>${x.paid_at ? '<span class="tag green">paid</span>' : '<span class="tag red">owed</span>'}</td></tr>`).join('') || '<tr><td class="mut">No events yet</td></tr>'}</tbody></table>
    <div class="row" style="margin-top:12px;flex-wrap:wrap"><button class="btn" data-act="sf_edit" data-id="${s.id}">Edit details</button><button class="btn" data-act="sf_card" data-id="${s.id}">ID card</button></div>`, { wide: true });
};

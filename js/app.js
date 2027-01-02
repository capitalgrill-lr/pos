// Capital Grill POS: app start, the main frame (top bar + navigation) and screen routing.
import * as S from './store.js';
import * as Y from './sync.js';
import * as M from './model.js';
import { $, esc, icon, toast } from './util.js';
import { startFx } from './season.js';
import { A, acts, wire, setRender, render, modalOpen, closeModal, patch } from './ui.js';
import { needsSetup, vSetup } from './views/setup.js';
import { vLogin, shownName } from './views/login.js';
import { vTables } from './views/tables.js';
import { vOrder } from './views/order.js';
import { vOrders } from './views/orders.js';
import { vKitchen, autoPrintTick } from './views/kitchen.js';
import { autoBackupTick } from './views/backup.js';
import './views/checklist.js';
import { vSettings } from './views/settings.js';
import { vRooms } from './views/rooms.js';
import { vDocs } from './views/docs.js';
import { vMoney } from './views/money.js';
import { vDash } from './views/dash.js';
import { vStock, lowStock } from './views/stock.js';
import { vCustomers } from './views/customers.js';
import { vEvents, vTeam } from './views/events.js';
import { vClub, followUps } from './views/club.js';
import { vOnline, onlineCount, newOrders } from './views/online.js';
import { vTeam as vStaffPage } from './views/team.js';
import { vChecks, mobilePays } from './views/checks.js';
import { vCscreen, cscreenOn } from './views/cscreen.js';

const LOCK_MIN = 10;              // lock the screen after 10 minutes without use
let started = false, lastUse = Date.now();

const floor = u => !['kitchen', 'bar', 'event_lead', 'event'].includes(u.role), till = u => ['owner', 'manager', 'cashier'].includes(u.role);
const NAV = [
  ['dash', 'Dashboard', 'dash', u => M.isMgr(u)],
  ['tables', 'Tables', 'tables', floor],
  ['online', 'Online', 'online', till],
  ['orders', 'Bills', 'orders', u => floor(u) || M.canAudit(u)],
  ['rooms', 'Rooms', 'rooms', floor],
  ['kitchen', 'Kitchen', 'kitchen', u => u.role !== 'bar'],
  ['bar', 'Bar', 'bar', u => u.role !== 'kitchen'],
  ['docs', 'Bailey Caters', 'docs', u => till(u) || u.role === 'event_lead'],
  ['club', 'Rewards Club', 'gift', till],
  ['customers', 'Customers', 'customers', till],
  ['stock', 'Stock', 'stock', u => u.role !== 'server'],
  ['money', 'Money', 'money', u => till(u) || M.canAudit(u)],
  ['checks', 'Checks', 'check', u => M.canAudit(u)],
  ['team', 'Staff', 'team', u => M.isMgr(u)],
  ['settings', 'Settings', 'settings', u => M.isMgr(u)],
];
const SHORT = { docs: 'Bailey', club: 'Rewards', customers: 'Clients', settings: 'Settings' };
const allowed = (u, v) => v === 'order' ? floor(u) : (NAV.find(n => n[0] === v) || [, , , () => false])[3](u);

function syncPill() {
  const st = Y.status, n = S.pendingCount();
  const cls = !st.online ? 'off' : st.error ? 'err' : '';
  const txt = !st.online ? 'Offline' + (n ? ' · ' + n + ' waiting' : '') : st.error ? 'Sync problem' : st.syncing ? 'Syncing…' : n ? n + ' uploading' : 'Up to date';
  return `<button class="sync ${cls}" data-act="sh_sync" title="${esc(st.error || txt)}"><i></i><span>${txt}</span></button>`;
}

function shell(body) {
  const u = A.user, open = S.all('orders', o => o.status === 'open').length;
  const newK = S.all('kitchen_tickets', k => k.status === 'new' && (k.station || 'kitchen') === 'kitchen').length;
  const newB = S.all('kitchen_tickets', k => k.status === 'new' && k.station === 'bar').length;
  const overdue = S.all('stays', x => !x.checked_out_at && new Date(x.check_out_due) < new Date()).length;
  const badge = { orders: open, kitchen: newK, bar: newB, rooms: overdue, stock: M.isMgr(u) ? lowStock().length : 0, club: till(u) ? followUps().length : 0, online: till(u) ? onlineCount() : 0 , checks: M.canAudit(u) ? mobilePays(M.today()).filter(p => !p.checked_at).length : 0};
  return `<div class="shell"><header class="top"><img src="img/logo.jpg" alt=""><div class="biz">${esc(M.bizName())}<small>${esc((S.meta.device || {}).name || '')} · L$${M.rate()} = $1</small></div><div class="sp"></div>
    <div id="syncpill">${syncPill()}</div>
    <div class="who"><span class="av">${esc(shownName(u).slice(0, 1).toUpperCase())}</span><span class="nm">${esc(shownName(u))}</span></div>
    <button class="btn" data-act="sh_lock" title="Lock the screen for the next person">Lock</button>
    <button class="btn" data-act="sh_out" title="End your shift">Clock out</button></header>
    <nav class="nav">${NAV.filter(n => n[3](u)).map(([v, l, ic]) => `<a href="#" class="${A.view === v || (v === 'tables' && A.view === 'order') ? 'on' : ''}" data-act="sh_nav" data-v="${v}" title="${l}">${icon(ic)}<span class="nl">${l}</span><span class="ns">${SHORT[v] || l}</span>${badge[v] ? `<span class="bd">${badge[v]}</span>` : ''}</a>`).join('')}</nav>
    <main class="main" id="main">${body}</main></div>`;
}

function screen() {
  if (needsSetup()) return vSetup();
  if (cscreenOn()) return vCscreen();
  if (!A.user) return vLogin();
  const u = A.user;
  if (!allowed(u, A.view)) A.view = floor(u) ? 'tables' : u.role === 'event_lead' ? 'docs' : u.role === 'bar' ? 'bar' : 'kitchen';
  if (A.view === 'order' && !A.orderId && !document.querySelector('.ord')) { /* draft bill */ }
  const v = { tables: vTables, order: vOrder, orders: vOrders, kitchen: () => vKitchen('kitchen'), bar: () => vKitchen('bar'), settings: vSettings, rooms: vRooms, docs: () => vDocs((t, head) => t === 'events' ? vEvents(head) : vTeam(head)), money: vMoney, checks: vChecks, dash: vDash, stock: vStock, customers: vCustomers, club: vClub, online: vOnline, team: vStaffPage }[A.view] || vTables;
  return shell(v());
}

function draw() {
  if (S.meta.account && !started) { started = true; Y.start(); }
  const main = $('#main'), y = main ? main.scrollTop : 0, view = A.view;
  // keep what someone is typing (search boxes, notes)
  const f = document.activeElement, fid = f && f.id && $('#app').contains(f) ? f.id : null, sel = fid && f.selectionStart;
  try { const h = screen(); try { patch($('#app'), h); } catch (e) { console.error(e); $('#app').innerHTML = h; } }
  catch (e) { console.error(e); $('#app').innerHTML = `<div class="login"><h1>Something went wrong</h1><p class="sub">${esc(e.message)}</p><button class="btn pri" onclick="location.reload()">Reload</button></div>`; }
  const m2 = $('#main'); if (m2) m2.scrollTop = view === lastView ? y : 0;
  if (view !== lastView) { const nv = $('.nav'), on = $('.nav a.on'); if (nv && on && nv.scrollWidth > nv.clientWidth + 2) { const R = nv.getBoundingClientRect(), r = on.getBoundingClientRect(); if (r.left < R.left || r.right > R.right) nv.scrollLeft += r.left - R.left - (R.width - r.width) / 2; } }
  lastView = view;
  { const se = S.meta.account ? M.seasonNow() : null; document.body.dataset.season = se ? se.key : ''; if (se && !A.user) startFx(se.fx); }
  if (fid) { const n = document.getElementById(fid); if (n) { n.focus(); try { n.setSelectionRange(sel, sel); } catch (e) {} } }
}
let lastView = '';

// Data changed (here, from another device, or the sync status): redraw without
// interrupting someone who is typing.
const later = (() => { let t; return () => { clearTimeout(t); t = setTimeout(() => { if (!busyTyping()) draw(); else later(); }, 250); }; })();
const busyTyping = () => { const a = document.activeElement; return a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && !modalOpen() && $('#app').contains(a) && a.id !== 'od-q'; };
// A new online order: ring and show a banner on tills.
let knownNew = null;
function ring() {
  try { const C = new (window.AudioContext || window.webkitAudioContext)(); [0, .25, .5].forEach(d => { const o = C.createOscillator(), g = C.createGain(); o.frequency.value = 880; o.connect(g); g.connect(C.destination); g.gain.setValueAtTime(.25, C.currentTime + d); g.gain.exponentialRampToValueAtTime(.001, C.currentTime + d + .2); o.start(C.currentTime + d); o.stop(C.currentTime + d + .22); }); } catch (e) {}
}
function checkNew() {
  const ids = new Set(newOrders().map(o => o.id));
  if (knownNew && A.user && till(A.user)) { const fresh = [...ids].filter(i => !knownNew.has(i)); if (fresh.length) { ring(); toast('🛎 New online order! Open “Online orders”.'); } }
  knownNew = ids;
}
S.on(t => {
  if (t !== 'sync' && t !== 'meta') { checkNew(); if (A.user) autoPrintTick(); }
  if (t === 'sync' && A.user) autoBackupTick();
  if (t === 'sync' || t === 'meta') { const p = $('#syncpill'); if (p) p.innerHTML = syncPill(); if (t === 'sync') return; }
  if (modalOpen()) return;      // payment and edit windows refresh themselves
  later();
});

acts.sh_nav = (el, ev) => { ev && ev.preventDefault(); A.view = el.dataset.v; A.orderId = null; render(); };
acts.sh_sync = async () => { await Y.run(); toast(Y.status.error ? 'Sync problem: ' + Y.status.error : !Y.status.online ? 'Offline. Sales are saved on this device and upload when the internet is back.' : 'Up to date'); };
acts.sh_lock = () => lock();
acts.sh_out = async () => {
  const { ask } = await import('./ui.js');
  if (!(await ask('Clock out?', esc(A.user.name) + ', this ends your shift.', 'Clock out'))) return;
  M.clockOut(A.user); toast(A.user.name + ' clocked out. Goodbye!'); lock();
};
function lock() {
  if (A.user) M.log('Locked the screen');
  A.user = null; S.ctx.actor = ''; A.view = 'tables'; A.orderId = null;
  try { localStorage.removeItem('cgpos-user'); } catch (e) {}
  if (modalOpen()) closeModal();
  render();
}

// auto-lock
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { lastUse = Date.now(); try { if (A.user) localStorage.setItem('cgpos-user', JSON.stringify({ id: A.user.id, at: lastUse })); } catch (x) {} }, true);
setInterval(() => { if (A.user && !['kitchen', 'bar'].includes(A.user.role) && Date.now() - lastUse > LOCK_MIN * 60000) lock(); }, 30000);
// keep "15 min ago" and late tables fresh
setInterval(() => { if (A.user && !modalOpen() && !busyTyping()) draw(); }, 60000);

async function boot() {
  try {
    await S.load();
    wire();
    setRender(draw);
    try {
      const s = JSON.parse(localStorage.getItem('cgpos-user') || 'null');
      const st = s && S.get('staff', s.id);
      if (st && st.active !== false && Date.now() - s.at < LOCK_MIN * 60000) { A.user = st; S.ctx.actor = st.name; A.view = st.role === 'kitchen' ? 'kitchen' : st.role === 'bar' ? 'bar' : 'tables'; }
    } catch (e) {}
    draw();
  } catch (e) {
    console.error(e);
    $('#app').innerHTML = `<div class="login"><h1>Could not start</h1><p class="sub">${esc(e.message || e)}</p><p class="sub">Private browsing can block storage. Open the app in a normal browser window.</p></div>`;
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  watchForUpdates();
}
// New version published? Phones keep the app open for days, so check whenever it comes back to the screen
// (and every 30 minutes) and reload by itself when nothing is open. Everything is saved on the device first.
const swVersion = async () => { try { const t = await (await fetch('sw.js?v=' + Date.now(), { cache: 'no-store' })).text(); return (t.match(/VERSION = '([^']+)'/) || [])[1] || null; } catch (e) { return null; } };
async function checkUpdate() {
  if (!navigator.onLine || !('caches' in window)) return;
  const v = await swVersion(); if (!v) return;
  const mine = (await caches.keys()).find(k => k.startsWith('cgpos2-'));
  if (!mine || mine === v) return;
  let done = null; try { done = sessionStorage.getItem('cg-updated-to'); } catch (e) {}
  if (done === v) return;                                    // already reloaded once for this version
  if (document.querySelector('#modal .ov') || document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return; // not while someone is busy
  try { const r = await navigator.serviceWorker?.getRegistration(); await r?.update(); } catch (e) {}
  try { sessionStorage.setItem('cg-updated-to', v); } catch (e) {}
  toast('Updating to the new version…'); setTimeout(() => location.reload(), 1500);
}
function watchForUpdates() {
  checkUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
  setInterval(checkUpdate, 30 * 60000);
}
boot();

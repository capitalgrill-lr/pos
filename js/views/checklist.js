// Setup checklist for the owner: what is still missing before the new features work for real.
// Each line checks the live data, so it ticks itself when the job is done.
import * as S from '../store.js';
import * as M from '../model.js';
import { esc } from '../util.js';
import { A, acts, render } from '../ui.js';
import { online } from './online.js';
import { club } from './club.js';
import { goTab as setTab } from './settings.js';
import { goTab as onTab } from './online.js';
import { goTab as moTab } from './money.js';
import { goTab as clTab } from './club.js';

const DAY = 864e5;
function items() {
  const st = M.settings(), staff = M.activeStaff().filter(s => !M.isEventRole(s.role)), rooms = S.all('rooms', r => r.active !== false);
  const food = S.all('menu_items', m => m.active !== false && m.area !== 'Rooms'), withPhoto = food.filter(m => m.image).length;
  const logged = a => S.all('activity_log', l => l.action === a).length > 0;
  const k = online();
  const L = [
    ['Business phone and address', !!(st.phone && st.address), 'Shown on receipts and the guest pages.', 'settings', 'business'],
    ['Orange Money and MoMo numbers', !!(st.om && st.momo), 'Customers pay delivery orders and accounts with these.', 'settings', 'business'],
    ["Owner's WhatsApp number", !!st.owner_wa, 'Daily and weekly reports go here.', 'settings', 'business'],
    ['Exchange rate checked this week', S.all('rates', r => Date.now() - new Date(r.created_at || r.updated_at).getTime() < 7 * DAY).length > 0, 'Settings → Business → L$ for US$1.', 'settings', 'business'],
    ['Staff added, each with their own PIN', M.loginStaff().length >= 3, `${M.loginStaff().length} ${M.loginStaff().length === 1 ? 'person' : 'people'} can log in. Every person who takes money needs their own PIN.`, 'settings', 'staff'],
    ['Staff pay rates', staff.length > 0 && staff.every(s => Number(s.pay_rate) > 0), `${staff.filter(s => Number(s.pay_rate) > 0).length} of ${staff.length} have a pay rate (needed for payroll).`, 'settings', 'staff'],
    ['Staff shift start times', staff.length > 0 && staff.every(s => s.shift_start), 'Needed to see who comes late.', 'settings', 'staff'],
    ['Food and drink photos', food.length > 0 && withPhoto >= food.length * 0.6, `${withPhoto} of ${food.length} items have a photo. Settings → Menu → 📷 Add photos.`, 'settings', 'menu'],
    ...(rooms.length ? [['Room photos and descriptions', rooms.every(r => (r.photos || []).length), `${rooms.filter(r => (r.photos || []).length).length} of ${rooms.length} rooms have photos.`, 'rooms', null]] : []),
    ['Table numbers with QR codes printed', logged('Printed table numbers'), 'Tables → 🖨 Print table numbers. Put one card on each table.', 'tables', null],
    ['Online ordering turned on', !!k.enabled, 'Guests order from the table QR, takeaway' + (k.delivery ? ' and delivery.' : '.'), 'online', 'setup'],
    ...(k.delivery ? [['Delivery areas and fees', (k.areas || []).length > 0, 'Each area with its fee.', 'online', 'setup']] : []),
    ...(rooms.length ? [['Room bookings page turned on', !!k.rooms, 'Share the “Our rooms” link on WhatsApp and Facebook.', 'online', 'setup']] : []),
    ['Rewards Club turned on', !!club().enabled, 'Customers join by scanning, get a welcome gift and come back.', 'club', 'setup'],
    ['Cashier shifts required', st.require_shift !== false, 'Every cash payment is counted under someone’s name.', 'money', 'shifts'],
    ['Auto-print set on the kitchen / bar device', !!S.meta.ckPrint, 'On the device next to the printer: Kitchen (or Bar) → Auto-print. Tick here when done.', null, null, 'ckPrint'],
    ['Backup saved off this device', Date.now() - (S.meta.lastBackup || 0) < 7 * DAY, 'Save one every week (phone, email or flash drive).', 'settings', 'business'],
    ['Staff walk-through done', !!S.meta.ckTrained, 'Show each person their part (see the staff guide). Tick here when done.', null, null, 'ckTrained'],
  ];
  return L.map(([title, done, hint, view, sub, manual]) => ({ title, done, hint, view, sub, manual }));
}
export function checklistCard() {
  const u = A.user; if (!u || u.role !== 'owner' && (S.meta.account || {}).role !== 'owner' || S.meta.ckHidden) return '';
  const L = items(), done = L.filter(x => x.done).length;
  if (done === L.length) return '';
  const pct = Math.round(done / L.length * 100), todo = L.map((x, i) => ({ ...x, n: i + 1 })).filter(x => !x.done);
  const show = open ? L.map((x, i) => ({ ...x, n: i + 1 })) : todo.slice(0, 3);
  return `<div class="card ckcard" style="margin-bottom:12px"><div class="page-h" style="margin:0 0 8px"><div><h2 style="margin:0">Setup checklist · ${done} of ${L.length} done</h2>
      <div class="ckbar"><i style="width:${pct}%"></i></div></div><button class="btn sm ghost" data-act="ck_hide">Hide</button></div>
    <div class="list">${show.map(x => `<div class="li ck${x.done ? ' ok' : ''}"><span class="ckmark">${x.done ? '✓' : x.n}</span><div class="grow"><b>${esc(x.title)}</b><br><span class="mut small">${esc(x.hint)}</span></div>
      ${x.done ? '' : x.manual ? `<button class="btn sm" data-act="ck_tick" data-v="${x.manual}">Done ✓</button>` : `<button class="btn sm go" data-act="ck_go" data-v="${x.view}" data-t="${x.sub || ''}">Go ›</button>`}</div>`).join('')}</div>
    <button class="btn ghost block" style="margin-top:8px" data-act="ck_open">${open ? 'Show less' : `See all ${L.length} steps (${todo.length} to do)`}</button></div>`;
}
let open = false;
acts.ck_open = () => { open = !open; render(); };
acts.ck_go = el => {
  const v = el.dataset.v, t = el.dataset.t;
  if (t) ({ settings: setTab, online: onTab, money: moTab, club: clTab })[v]?.(t);
  A.view = v; A.orderId = null; render(); scrollTo(0, 0);
};
acts.ck_tick = async el => { await S.setMeta(el.dataset.v, Date.now()); render(); };
acts.ck_hide = async () => { await S.setMeta('ckHidden', true); render(); };
acts.ck_show = async () => { await S.setMeta('ckHidden', false); A.view = 'dash'; render(); };

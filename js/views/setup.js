// First-time setup of a device: sign in with the business login, name the device,
// and (the very first time) create the owner's staff profile.
import * as S from '../store.js';
import * as Y from '../sync.js';
import * as M from '../model.js';
import { SEED } from '../seed.js';
import { $, esc, toast, uuid } from '../util.js';
import { A, acts, render } from '../ui.js';

let step = 'signin', busy = '', err = '', email = '';

export function needsSetup() {
  if (!S.meta.device) return true;
  return !S.all('staff').length;
}

export function vSetup() {
  if (S.meta.device && !S.all('staff').length) step = 'owner';
  const wrap = inner => `<div class="login"><img src="img/logo.jpg" alt="Capital Grill"><h1>Capital Grill POS</h1>${inner}</div>`;
  if (busy) return wrap(`<p class="sub">${esc(busy)}</p>`);
  const e = err ? `<div class="warnbox">${esc(err)}</div>` : '';
  if (step === 'signin') return wrap(`<p class="sub">Set up this device</p><div class="panel">
    <h2 style="margin-bottom:6px">Sign in</h2>
    <p class="mut small" style="margin-top:0">Use the Capital Grill owner login, or the staff devices login. This is done once on each phone, tablet or computer.</p>${e}
    ${(() => { let m = ''; try { m = localStorage.getItem('cgpos-removed') || ''; } catch (e) {} return m ? `<div class="warnbox" style="margin-bottom:12px">${esc(m)}</div>` : ''; })()}
    <label class="f">Email<input id="su-email" type="email" autocomplete="username" value="${esc(email)}" autofocus></label>
    <label class="f">Password<input id="su-pw" type="password" autocomplete="current-password" data-enter="su_signin"></label>
    <button class="btn pri block lg" data-act="su_signin">Sign in</button></div>`);
  if (step === 'device') return wrap(`<p class="sub">Almost done</p><div class="panel">
    <h2 style="margin-bottom:6px">Name this device</h2>
    <p class="mut small" style="margin-top:0">So you know which device took each sale.</p>${e}
    <label class="f">Device name<input id="su-dev" placeholder="Front till, Bar tablet, Owner phone…" autofocus data-enter="su_device"></label>
    <button class="btn pri block lg" data-act="su_device">Continue</button></div>`);
  if (step === 'owner') return wrap(`<p class="sub">Create the owner profile</p><div class="panel">
    <h2 style="margin-bottom:6px">Owner</h2>
    <p class="mut small" style="margin-top:0">The owner uses this name and PIN to open the app on any device. Staff are added later in Settings.</p>${e}
    <label class="f">Owner name<input id="su-name" autofocus></label>
    <label class="f">PIN (4 to 6 numbers)<input id="su-pin" type="password" inputmode="numeric" maxlength="6"></label>
    <label class="f">Type the PIN again<input id="su-pin2" type="password" inputmode="numeric" maxlength="6" data-enter="su_owner"></label>
    <button class="btn pri block lg" data-act="su_owner">Create owner profile</button></div>`);
  return wrap('');
}

acts.su_signin = async () => {
  email = $('#su-email').value.trim(); const pw = $('#su-pw').value; try { localStorage.removeItem('cgpos-removed'); } catch (e) {}
  if (!email || !pw) { err = 'Enter the email and password.'; return render(); }
  if (!navigator.onLine) { err = 'This first sign-in needs internet.'; return render(); }
  err = ''; busy = 'Signing in…'; render();
  try {
    await Y.signIn(email, pw);
    let role = await Y.rpc('my_role');
    let fresh = false;
    if (!role) {
      busy = 'Creating the business…'; render();
      try { await Y.rpc('setup_business', { business_name: 'Capital Grill' }); fresh = true; role = 'owner'; }
      catch (e) { await Y.signOut(); throw new Error('This login is not linked to Capital Grill yet. Sign in once with the owner login, then add this login in Settings → Device.'); }
    }
    await S.setMeta('account', { email, role });
    busy = 'Downloading the business data…'; render();
    await Y.firstPull(t => { busy = 'Downloading ' + t.replace('_', ' ') + '…'; render(); });
    if (role === 'owner' && !S.all('menu_items').length) seed();
    busy = ''; step = 'device'; render();
  } catch (e) { busy = ''; err = e.message || String(e); render(); }
};

function seed() {
  const catIds = SEED.categories.map(c => S.save('categories', { name: c.name, area: c.area, sort: c.sort }).id);
  for (const it of SEED.items) S.save('menu_items', { name: it.name, category_id: catIds[it.cat], area: it.area, station: it.station, price: it.price, currency: it.currency, sort: it.sort, active: true, options: [] });
  SEED.tables.forEach((t, i) => S.save('floor_tables', { name: t.name, area: t.area, seats: t.seats, x: i, y: 0, w: 10, h: 10, shape: 'square' }));
  M.setRate(M.DEFAULTS.rate);
  Y.saveBusinessSettings({ ...M.DEFAULTS }).catch(() => {});
}

acts.su_device = async () => {
  const name = $('#su-dev').value.trim();
  if (!name) { err = 'Give this device a name.'; return render(); }
  const used = new Set(S.rawAll('devices').map(d => d.code));   // never reuse a removed device's code (receipt numbers)
  let code = 'A'; for (const c of 'ABCDEFGHJKLMNPQRSTUVWXYZ') if (!used.has(c)) { code = c; break; }
  const d = S.save('devices', { id: uuid(), name, code, last_seen: new Date().toISOString() });
  await S.setMeta('device', { id: d.id, name, code });
  err = ''; step = S.all('staff').length ? 'done' : 'owner';
  if (step === 'done') { toast('Device ready'); A.user = null; }
  render();
};

acts.su_owner = async () => {
  const n = $('#su-name').value.trim(), p = $('#su-pin').value.trim(), p2 = $('#su-pin2').value.trim();
  if (!n) { err = 'Enter the owner name.'; return render(); }
  if (!/^\d{4,6}$/.test(p)) { err = 'The PIN must be 4 to 6 numbers.'; return render(); }
  if (p !== p2) { err = 'The two PINs are not the same.'; return render(); }
  const st = S.save('staff', { name: n, role: 'owner', active: true, staff_no: 'CG-0001', ...(await M.makePin(p)) });
  err = ''; step = 'done'; A.user = st; S.ctx.actor = st.name; M.clockIn(st); M.log('Logged in');
  toast('Welcome, ' + n); render();
};

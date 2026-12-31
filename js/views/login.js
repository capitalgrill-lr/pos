// Staff choose their name and type their PIN. Logging in also clocks them in.
import * as S from '../store.js';
import * as M from '../model.js';
import { nyCountdown } from '../season.js';
import { faceAvailable, faceOn, faceCheck, faceEnrol, faceName } from '../face.js';
import * as Y from '../sync.js';
import { $, esc, toast, tm, icon } from '../util.js';
import { A, acts, render, openModal, closeModal, mhead } from '../ui.js';

let pick = null, pin = '', msg = '', tries = 0, lockUntil = 0, mode = '', seq = 0;

// A person's name for screens: never show an email address as a name.
export const shownName = s => !s ? '' : /@/.test(s.name || '') ? (M.ROLES[s.role] || 'Staff') : s.name;
const initials = s => shownName(s).split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
const HUES = [12, 28, 160, 200, 260, 330, 45, 100];
const hue = id => HUES[[...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];
const avatar = (s, big) => s.photo ? `<img class="av-img${big ? ' big' : ''}" src="${s.photo}" alt="">` : `<span class="av-ini${big ? ' big' : ''}" style="--h:${hue(s.id)}">${esc(initials(s))}</span>`;
const greet = () => { const se = M.seasonNow(); if (se) return se.greet + ' ' + se.emoji; const h = new Date().getHours(); return (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + ' 👋'; };
const clock = () => { const d = new Date(); return { t: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), d: d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) }; };
setInterval(() => { const el = document.getElementById('lg-clock'); if (el) { const c = clock(); el.querySelector('b').textContent = c.t; el.querySelector('small').textContent = c.d; } const cd = document.getElementById('lg-cd'); if (cd) cd.textContent = nyCountdown(); }, 15000);

function brandPanel() {
  const c = clock(), dev = (S.meta.device || {}).name || '';
  const se = M.seasonNow();
  return `<aside class="lg-brand">${se && se.fx ? '<canvas class="fx" aria-hidden="true"></canvas>' : ''}
    <img class="lg-logo" src="img/logo-hd.jpg" alt="${esc(M.bizName())}">
    <div class="lg-name">${esc(M.bizName().toUpperCase())}</div>
    <div class="lg-tag">Restaurant · Bar · Lodge</div>
    <div class="lg-clock" id="lg-clock"><b>${c.t}</b><small>${c.d}</small></div>
    ${(() => { const se = M.seasonNow(); if (!se) return ''; const cd = se.key === 'newyear' ? nyCountdown() : ''; return `<div class="lg-season">${se.emoji} ${esc(se.greet)}${cd ? `<small id="lg-cd">${cd}</small>` : ''}</div>`; })()}
    <div class="lg-foot"><span class="lg-dev">${icon('settings')} ${esc(dev)}</span>
      <span class="lg-bc"><img src="img/bailey-hd.jpg" alt=""> Bailey Caters · catering & events</span></div>
  </aside>`;
}

export function vLogin() {
  const staff = M.loginStaff().sort((a, b) => (!!M.openShift(b.id) - !!M.openShift(a.id)) || shownName(a).localeCompare(shownName(b)));
  if (!pick) return `<div class="lg">${brandPanel()}<main class="lg-main"><div class="lg-card">
    <p class="lg-hi">${greet()}</p><h1>Who is working?</h1><p class="lg-sub">Tap your name, or scan your staff ID card.</p>
    <div class="lg-scan">${icon('id')}<input id="lg-id" placeholder="Scan or type ID number, e.g. CG-0002" autocomplete="off" data-enter="lg_idgo">
      ${'BarcodeDetector' in window ? '<button class="lg-camb" data-act="lg_cam" title="Scan with camera" aria-label="Scan ID card with camera">📷</button>' : ''}<button class="lg-go" data-act="lg_idgo">Go</button></div>
    <div class="lg-grid">${staff.map(s => `<button class="lg-person" data-act="lg_pick" data-id="${s.id}">${avatar(s)}
      <span class="lg-pn">${esc(shownName(s))}</span><span class="lg-role">${esc(M.ROLES[s.role] || s.role)}</span>${M.openShift(s.id) ? '<span class="lg-on">● at work</span>' : ''}</button>`).join('') || '<p class="lg-sub">No staff yet.</p>'}</div>
  </div></main></div>`;
  const s = S.get('staff', pick);
  return `<div class="lg">${brandPanel()}<main class="lg-main"><div class="lg-card lg-pin">
    ${avatar(s, true)}<h1>Hello, ${esc(shownName(s))}</h1><p class="lg-sub">${esc(M.ROLES[s.role] || '')}${s.staff_no ? ' · ' + esc(s.staff_no) : ''}${M.openShift(s.id) ? ' · <span class="lg-on">at work</span>' : ''}</p>
    <div class="pinbox">${[0, 1, 2, 3, 4, 5].slice(0, Math.max(4, pin.length)).map(i => `<i class="${i < pin.length ? 'f' : ''}"></i>`).join('')}</div>
    <p class="lg-msg">${esc(msg) || (mode === 'out' ? 'Enter your PIN to clock out' : 'Enter your PIN')}</p>
    ${faceOn(pick) ? `<button class="btn lg-face" data-act="lg_face">🙂 Unlock with ${faceName().split(' / ')[0]}</button>` : ''}
    <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-act="lg_key" data-k="${n}">${n}</button>`).join('')}
      <button data-act="lg_key" data-k="del" aria-label="Delete" class="k-del">⌫</button><button data-act="lg_key" data-k="0">0</button><button data-act="lg_go" class="k-go" aria-label="Enter">➜</button></div>
    <div class="lg-links"><button data-act="lg_back">‹ Back</button><button data-act="lg_forgot">Forgot PIN?</button>${M.openShift(pick) ? '<button data-act="lg_out">Clock out & leave</button>' : ''}</div>
  </div></main></div>`;
}

acts.lg_pick = el => { pick = el.dataset.id; pin = ''; msg = ''; mode = ''; render(); if (faceOn(pick)) acts.lg_face(); };
acts.lg_face = async () => {
  const id = pick; if (!id || !faceOn(id)) return;
  if (Date.now() < lockUntil) return;
  const ok = await faceCheck(id);
  if (pick !== id) return;
  if (ok) { const s = S.get('staff', id); if (s && s.active !== false) return mode === 'out' ? clockOutNow(s) : loginAs(s, 'face'); }
  msg = 'Use your PIN'; render();
};
// ---------- forgotten PIN: confirm with the owner's email and password, then set a new PIN ----------
acts.lg_forgot = () => {
  const s = S.get('staff', pick); if (!s) return;
  openModal(`${mhead('New PIN for ' + esc(s.name))}
    <p class="mut" style="margin-top:0">To protect the business, a forgotten PIN can only be reset with the <b>owner login</b> (the email and password used to set up the app). Needs internet.${s.role !== 'owner' ? ' A manager can also change PINs in Settings → Staff.' : ''}</p>
    <label class="f">Owner email<input id="fp-e" type="email" autocomplete="username" value="${esc((S.meta.account || {}).role === 'owner' ? S.meta.account.email || '' : '')}"></label>
    <label class="f">Owner password<input id="fp-p" type="password" autocomplete="current-password"></label>
    <div class="grid2"><label class="f">New PIN (4 to 6 numbers)<input id="fp-n" type="password" inputmode="numeric" maxlength="6"></label>
    <label class="f">New PIN again<input id="fp-n2" type="password" inputmode="numeric" maxlength="6" data-enter="lg_forgotgo"></label></div>
    <p id="fp-msg" class="small" style="color:var(--flame-d);min-height:1.2em"></p>
    <button class="btn pri block lg" data-act="lg_forgotgo">Set new PIN</button>`);
};
acts.lg_forgotgo = async () => {
  const s = S.get('staff', pick), say = t => { const m = $('#fp-msg'); if (m) m.textContent = t; };
  const e = $('#fp-e').value.trim(), p = $('#fp-p').value, n = $('#fp-n').value.trim(), n2 = $('#fp-n2').value.trim();
  if (!e || !p) return say('Enter the owner email and password');
  if (!/^\d{4,6}$/.test(n)) return say('The new PIN must be 4 to 6 numbers');
  if (n !== n2) return say('The two PINs are not the same');
  for (const x of S.all('staff')) if (x.id !== s.id && await M.checkPin(x, n)) return say('Choose a different PIN');
  if (!navigator.onLine) return say('No internet. Connect and try again.');
  say('Checking…');
  try { await Y.verifyOwner(e, p); } catch (err) { return say(err.message); }
  Object.assign(s, await M.makePin(n)); S.ctx.actor = s.name; S.save('staff', s);
  M.log('Reset a forgotten PIN', s.name + ' · confirmed with the owner login');
  tries = 0; lockUntil = 0; closeModal(); toast('New PIN set for ' + s.name + '. Enter it now.'); pin = ''; msg = ''; render();
};
acts.lg_back = () => { pick = null; pin = ''; msg = ''; mode = ''; render(); };
acts.lg_key = async el => {
  const k = el.dataset.k;
  if (k === 'del') pin = pin.slice(0, -1); else if (pin.length < 6) pin += k;
  msg = ''; render();
  // Open as soon as the right PIN is typed: no need to press the arrow.
  if (k === 'del' || pin.length < 4 || Date.now() < lockUntil) return;
  const my = ++seq, s = S.get('staff', pick), p = pin;
  if (s && await M.checkPin(s, p)) { if (my === seq && pin === p) { tries = 0; return mode === 'out' ? clockOutNow(s) : loginAs(s, 'pin'); } return; }
  if (my === seq && pin === p && p.length === 6) acts.lg_go();   // 6 numbers and still wrong
};
async function verify() {
  if (Date.now() < lockUntil) { msg = 'Too many wrong PINs. Wait a minute.'; render(); return null; }
  const s = S.get('staff', pick);
  if (!s || !(await M.checkPin(s, pin))) {
    tries++; if (tries >= 5) { lockUntil = Date.now() + 60000; tries = 0; }
    msg = 'Wrong PIN'; pin = ''; render(); return null;
  }
  tries = 0; return s;
}
acts.lg_go = async () => {
  const s = await verify(); if (!s) return;
  if (mode === 'out') return clockOutNow(s);
  loginAs(s, 'pin');
};
function loginAs(s, how) {
  pick = null; pin = ''; mode = ''; A.user = s; S.ctx.actor = s.name;
  if (/@/.test(s.name || '')) setTimeout(() => askName(s), 300);
  const isNew = !M.openShift(s.id);
  M.clockIn(s); M.log('Logged in');
  try { localStorage.setItem('cgpos-user', JSON.stringify({ id: s.id, at: Date.now() })); } catch (e) {}
  A.view = s.role === 'kitchen' ? 'kitchen' : s.role === 'bar' ? 'bar' : s.role === 'owner' ? 'dash' : s.role === 'event_lead' ? 'docs' : 'tables';
  toast('Welcome, ' + shownName(s) + (isNew ? ' · clocked in at ' + tm(Date.now()) : ''));
  render();
  if (how === 'pin') offerFace(s);
}
// After a PIN login, offer Face ID / fingerprint once per person on this device.
async function offerFace(s) {
  if (faceOn(s.id) || !(await faceAvailable())) return;
  const k = 'cg-face-asked-' + s.id; try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch (e) { return; }
  setTimeout(() => {
    if (document.querySelector('#modal .ov')) return;
    openModal(`${mhead('Unlock faster next time?')}<p style="margin-top:0">Use <b>${faceName()}</b> instead of typing your PIN on <b>this device</b>. Only faces or fingers saved in this phone or tablet can open it.</p>
      <p class="mut small">Best on your own phone. On a shared till, only the people saved in that device's settings can use it. You can still use your PIN any time.</p>
      <div class="row"><button class="btn" data-act="mclose">Not now</button><button class="btn go" data-act="lg_faceon">Turn on</button></div>`);
  }, 900);
}
acts.lg_faceon = async () => {
  const s = A.user; if (!s) return closeModal();
  try { await faceEnrol(s); M.log('Turned on face / fingerprint unlock', (S.meta.device || {}).name || ''); closeModal(); toast(faceName() + ' is on for ' + shownName(s) + ' on this device'); }
  catch (e) { closeModal(); toast('Could not turn it on: ' + (e.name === 'NotAllowedError' ? 'cancelled' : e.message)); }
};
export const startFaceSetup = () => { const s = A.user; if (s) acts.lg_faceon(); };
function clockOutNow(s) { M.clockOut(s); toast(shownName(s) + ' clocked out. Goodbye!'); pick = null; pin = ''; mode = ''; render(); }
acts.lg_out = async () => {
  if (pin.length < 4) { mode = 'out'; msg = 'Enter your PIN to clock out'; render(); if (faceOn(pick)) acts.lg_face(); return; }
  const s = await verify(); if (!s) return; clockOutNow(s);
};
// ---------- ID card: barcode scanner, phone camera, or typing the number ----------
function byCard(code) {
  const m = /CG-?\d{1,6}/i.exec(String(code || '').replace(/\s/g, '')); if (!m) return null;
  const no = m[0].toUpperCase().replace(/^CG-?/, 'CG-');
  return S.all('staff', x => x.active !== false && (x.staff_no || '').toUpperCase() === no)[0] || null;
}
function cardLogin(code) {
  const s = byCard(code);
  if (!s) { toast('No staff with that ID card'); return; }
  pick = s.id; pin = ''; msg = ''; render();
}
acts.lg_idgo = () => cardLogin(($('#lg-id') || {}).value);
let stream = null, timer = null;
const stopCam = () => { clearInterval(timer); timer = null; if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; };
acts.lg_cam = async () => {
  openModal(`${mhead('Scan your ID card')}<video id="lg-v" playsinline muted style="width:100%;border-radius:12px;background:#000;max-height:60vh"></video><p class="mut small">Hold the barcode on the front of the card in front of the camera.</p>`, { onClose: stopCam });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const v = $('#lg-v'); v.srcObject = stream; await v.play();
    const det = new window.BarcodeDetector({ formats: ['code_39'] });
    timer = setInterval(async () => {
      try { const r = await det.detect(v); const hit = r.find(x => byCard(x.rawValue)); if (hit) { const code = hit.rawValue; closeModal(); cardLogin(code); } } catch (e) {}
    }, 250);
  } catch (e) { closeModal(); toast('Camera not available. Type the ID number instead.'); }
};

// Physical keyboard and USB/Bluetooth barcode scanners (they type the code fast, then Enter).
let buf = '', lastKey = 0;
addEventListener('keydown', e => {
  if (A.user || document.querySelector('#modal .ov') || !document.querySelector('.lg .lg-grid, .lg .keypad')) return;
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName) && e.target.id !== 'lg-id') return;
  const now = Date.now();
  if (e.key.length === 1) { if (now - lastKey > 120) buf = ''; buf += e.key; lastKey = now; }
  if (e.key === 'Enter' && /CG-?\d+$/i.test(buf)) { e.preventDefault(); const code = buf; buf = ''; if (e.target && e.target.id === 'lg-id') e.target.value = ''; cardLogin(code); return; }
  if (e.target && e.target.id === 'lg-id') return;
  if (!pick) return;
  if (/^[a-z-]$/i.test(e.key) || (/^[a-z]/i.test(buf) && now - lastKey < 120 && e.key !== 'Enter')) return;   // a card being scanned
  if (/^\d$/.test(e.key)) acts.lg_key({ dataset: { k: e.key } });
  else if (e.key === 'Backspace') acts.lg_key({ dataset: { k: 'del' } });
  else if (e.key === 'Enter') acts.lg_go();
});

// The profile name is an email (set up that way by mistake): ask for the real name once.
function askName(s) {
  openModal(`${mhead('What is your name?')}<p class="mut" style="margin-top:0">Your profile shows an email address instead of your name. Your name appears on receipts, reports and the activity record.</p>
    <label class="f">Full name<input id="an-n" autofocus placeholder="e.g. Hawa Kamara" data-enter="lg_namego"></label><button class="btn pri block lg" data-act="lg_namego" data-id="${s.id}">Save my name</button>`);
}
acts.lg_namego = () => {
  const n = ($('#an-n') || {}).value?.trim(); if (!n || /@/.test(n)) return toast('Type your name (not an email)');
  const s = S.get('staff', A.user.id); s.name = n; S.save('staff', s); A.user = s; S.ctx.actor = n; M.log('Changed own name', n); closeModal(); toast('Thank you, ' + n); render();
};

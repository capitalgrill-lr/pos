// Staff choose their name and type their PIN. Logging in also clocks them in.
import * as S from '../store.js';
import * as M from '../model.js';
import * as Y from '../sync.js';
import { $, esc, toast, tm } from '../util.js';
import { A, acts, render, openModal, closeModal, mhead } from '../ui.js';

let pick = null, pin = '', msg = '', tries = 0, lockUntil = 0;

export function vLogin() {
  const staff = M.loginStaff();
  if (!pick) return `<div class="login"><img src="img/logo.jpg" alt="Capital Grill"><h1>Who is working?</h1>
    <p class="sub">${esc(M.bizName())} · ${esc((S.meta.device || {}).name || '')}</p>
    <div class="scanbar"><input id="lg-id" placeholder="Scan or type your ID number (CG-0001)" autocomplete="off" data-enter="lg_idgo">${'BarcodeDetector' in window ? '<button class="btn" data-act="lg_cam">📷 Scan card</button>' : ''}<button class="btn" data-act="lg_idgo">Go</button></div>
    <div class="staffgrid">${staff.map(s => `<button data-act="lg_pick" data-id="${s.id}">${esc(s.name)}<small>${M.ROLES[s.role] || s.role}</small>${M.openShift(s.id) ? '<span class="dot">● at work</span>' : ''}</button>`).join('')}</div></div>`;
  const s = S.get('staff', pick);
  return `<div class="login">${s && s.photo ? `<img src="${s.photo}" alt="" style="width:96px;height:120px;object-fit:cover;border-radius:14px;border:3px solid var(--flame)">` : '<img src="img/logo.jpg" alt="Capital Grill">'}<h1>Hello, ${esc(s ? s.name : '')}</h1><p class="sub">${s && s.staff_no ? esc(s.staff_no) + ' · ' : ''}Enter your PIN</p>
    <div class="panel"><div class="pinbox">${[0, 1, 2, 3, 4, 5].slice(0, Math.max(4, pin.length)).map(i => `<i class="${i < pin.length ? 'f' : ''}"></i>`).join('')}</div>
    <p style="color:var(--warn);font-weight:700;text-align:center;min-height:20px;margin:-8px 0 8px">${esc(msg)}</p>
    <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-act="lg_key" data-k="${n}">${n}</button>`).join('')}
    <button data-act="lg_key" data-k="del" aria-label="Delete">⌫</button><button data-act="lg_key" data-k="0">0</button><button data-act="lg_go" style="background:var(--pay);color:#fff;border-color:var(--pay);font-size:18px">Enter</button></div>
    <div class="row" style="margin-top:12px"><button class="btn ghost" data-act="lg_back">Back</button><button class="btn ghost" data-act="lg_forgot">Forgot PIN?</button>${M.openShift(pick) ? '<button class="btn" data-act="lg_out">Clock out & leave</button>' : ''}</div></div></div>`;
}

acts.lg_pick = el => { pick = el.dataset.id; pin = ''; msg = ''; render(); };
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
acts.lg_back = () => { pick = null; pin = ''; msg = ''; render(); };
acts.lg_key = el => {
  const k = el.dataset.k;
  if (k === 'del') pin = pin.slice(0, -1); else if (pin.length < 6) pin += k;
  msg = ''; render();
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
  pick = null; pin = ''; A.user = s; S.ctx.actor = s.name;
  const isNew = !M.openShift(s.id);
  M.clockIn(s); M.log('Logged in');
  try { localStorage.setItem('cgpos-user', JSON.stringify({ id: s.id, at: Date.now() })); } catch (e) {}
  A.view = s.role === 'kitchen' || s.role === 'bar' ? 'kitchen' : s.role === 'owner' ? 'dash' : s.role === 'event_lead' ? 'docs' : 'tables';
  toast('Welcome, ' + s.name + (isNew ? ' · clocked in at ' + tm(Date.now()) : ''));
  render();
};
acts.lg_out = async () => {
  const s = await verify(); if (!s) return;
  M.clockOut(s); toast(s.name + ' clocked out. Goodbye!'); pick = null; pin = ''; render();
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
  if (A.user || document.querySelector('#modal .ov') || !document.querySelector('.login .staffgrid, .login .keypad')) return;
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

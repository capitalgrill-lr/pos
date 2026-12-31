// Shared app state, modal dialogs and the click/typing router.
import { $, esc } from './util.js';
import * as M from './model.js';

export const A = { view: 'tables', user: null, orderId: null, sheet: false, area: 'Food', cat: '', q: '', place: 'All' };
export const acts = {};      // data-act="name"  -> click handler (el, event)
export const inputs = {};    // data-in="name"   -> input/change handler (el, event)
let renderFn = () => {};
export const setRender = f => { renderFn = f; };
export const render = () => renderFn();

let modalOnClose = null;
export function openModal(html, { wide = false, onClose = null } = {}) {
  modalOnClose = onClose;
  const full = `<div class="ov" data-act="ovclose"><div class="box${wide ? ' wide' : ''}" role="dialog" aria-modal="true">${html}</div></div>`;
  const h2 = $('#modal .mh h2'), m = /<h2>([\s\S]*?)<\/h2>/.exec(html);
  // Same window redrawn (e.g. the payment screen after each tap): update in place so it doesn't flash.
  if (h2 && m && h2.innerHTML === m[1]) { try { patch($('#modal'), full); return; } catch (e) {} }
  $('#modal').innerHTML = full;
  const f = $('#modal [autofocus]'); if (f) setTimeout(() => f.focus(), 30);
}
export function closeModal() {
  $('#modal').innerHTML = '';
  const f = modalOnClose; modalOnClose = null; if (f) f();
}
export const modalOpen = () => !!$('#modal .ov');
acts.ovclose = (el, ev) => { if (ev.target === el && !el.querySelector('[data-sticky]')) closeModal(); };
acts.mclose = () => closeModal();

export const mhead = (title, close = true) => `<div class="mh"><h2>${title}</h2>${close ? '<button class="btn sm ghost" data-act="mclose">Close</button>' : ''}</div>`;

// Simple yes/no question.
export function ask(title, text, okLabel = 'Yes', danger = false) {
  return new Promise(res => {
    acts._askyes = () => { res(true); closeModal(); };
    openModal(`${mhead(title)}<p>${text}</p><div class="row" style="margin-top:16px"><button class="btn" data-act="mclose">Cancel</button><button class="btn ${danger ? 'pri' : 'go'}" data-act="_askyes">${okLabel}</button></div>`, { onClose: () => res(false) });
  });
}

// Manager approval: needed for voids, discounts and other sensitive actions
// when the person logged in is not an owner or manager. Resolves { by, reason } or null.
export function approve(what, needReason = false) {
  const me = A.user;
  if (M.isMgr(me) && !needReason) return Promise.resolve({ by: me.name, reason: '' });
  return new Promise(res => {
    let done = false;
    acts._apok = async () => {
      const reason = ($('#ap-why') || {}).value?.trim() || '';
      if (needReason && !reason) { $('#ap-msg').textContent = 'Please write the reason.'; return; }
      let by = me.name;
      if (!M.isMgr(me)) {
        const mgr = await M.findManagerByPin(($('#ap-pin') || {}).value || '');
        if (!mgr) { $('#ap-msg').textContent = 'That is not a manager or owner PIN.'; $('#ap-pin').value = ''; return; }
        by = mgr.name;
      }
      done = true; closeModal(); res({ by, reason });
    };
    openModal(`${mhead(M.isMgr(me) ? 'Reason' : 'Manager approval')}
      <p class="mut" style="margin-top:0">${esc(what)}</p>
      ${needReason ? '<label class="f">Reason<input id="ap-why" autocomplete="off" autofocus></label>' : ''}
      ${M.isMgr(me) ? '' : `<label class="f">Owner or manager PIN<input id="ap-pin" type="password" inputmode="numeric" autocomplete="off" ${needReason ? '' : 'autofocus'}></label>`}
      <p id="ap-msg" style="color:var(--warn);font-weight:700;min-height:20px;margin:0 0 8px"></p>
      <button class="btn go block" data-act="_apok">Approve</button>`, { onClose: () => { if (!done) res(null); } });
  });
}

// Route clicks and typing to the handlers registered by each screen.
export function wire() {
  const click = ev => {
    const el = ev.target.closest('[data-act]'); if (!el || el.disabled) return;
    const f = acts[el.dataset.act]; if (f) f(el, ev);
  };
  const typing = ev => {
    const el = ev.target.closest('[data-in]'); if (!el) return;
    const f = inputs[el.dataset.in]; if (f) f(el, ev);
  };
  for (const root of [$('#app'), $('#modal')]) {
    root.addEventListener('click', click);
    root.addEventListener('input', typing);
    root.addEventListener('change', typing);
    root.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter') return;
      const el = ev.target.closest('[data-enter]'); if (!el) return;
      ev.preventDefault(); const f = acts[el.dataset.enter]; if (f) f(el, ev);
    });
  }
}

// Update the page in place instead of rebuilding it, so pictures don't flash,
// the screen doesn't jump and scroll positions stay where they are.
export function patch(root, html) {
  const t = document.createElement('template'); t.innerHTML = html;
  kids(root, t.content);
}
function kids(a, b) {
  const nb = [...b.childNodes], na = [...a.childNodes];
  nb.forEach((n, i) => { const o = na[i]; if (!o) a.appendChild(n); else same(o, n); });
  for (let i = nb.length; i < na.length; i++) na[i].remove();
}
function same(a, b) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName || (a.nodeType === 1 && (a.id || '') !== (b.id || ''))) { a.replaceWith(b); return; }
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  if (a.nodeName === 'CANVAS') return;   // keep drawings (and their size) as they are
  for (const at of [...a.attributes]) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
  for (const at of [...b.attributes]) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
  const tag = a.nodeName;
  if (tag === 'TEXTAREA') { if (a.value !== b.value) a.value = b.value; return; }
  kids(a, b);
  if (tag === 'INPUT') {
    if (a.type === 'checkbox' || a.type === 'radio') a.checked = b.checked;
    else if (a.type !== 'file' && a.value !== b.value) a.value = b.value;
  } else if (tag === 'SELECT') { if (a.value !== b.value) a.value = b.value; }
}

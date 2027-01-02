// Kitchen and bar screens: orders arrive live from the tills and servers' phones.
import * as S from '../store.js';
import { esc, ago, mins, nowIso, toast } from '../util.js';
import { A, acts, render } from '../ui.js';
import { printText } from '../print.js';
import './portions.js';

// ---------- printed tickets ----------
// Each kitchen or bar device can print tickets on its own receipt printer, by hand or automatically.
const apKey = st => 'cg-autoprint-' + st;
export const autoPrint = st => { try { return localStorage.getItem(apKey(st)) === '1'; } catch (e) { return false; } };
const printedSet = () => { try { return new Set(JSON.parse(localStorage.getItem('cg-printed') || '[]')); } catch (e) { return new Set(); } };
const markPrinted = ids => { const p = printedSet(); ids.forEach(i => p.add(i)); try { localStorage.setItem('cg-printed', JSON.stringify([...p].slice(-600))); } catch (e) {} };
export function ticketText(k) {
  const t = new Date(k.created_at || Date.now()), line = '-'.repeat(24);
  return `${k.cancel ? '*** CANCELLED ***\n' : ''}${k.station === 'bar' ? 'BAR' : 'KITCHEN'}  ${k.number || ''}\n${(k.table_label || '').toUpperCase()}\n${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}  ${k.server_name || ''}\n${line}\n` +
    (k.items || []).map(i => `${i.qty} x ${i.name}${i.note ? '\n   > ' + i.note : ''}`).join('\n') + (k.note ? `\n${line}\n${k.note}` : '') + `\n${line}\n\n`;
}
let queue = [], busy = false;
function runQueue() {
  if (busy || !queue.length) return;
  busy = true; const k = queue.shift();
  printText(ticketText(k), false, true);
  setTimeout(() => { busy = false; runQueue(); }, 2500);
}
// Called whenever data changes: prints new tickets for the stations this device prints for.
export function autoPrintTick() {
  const sts = ['kitchen', 'bar'].filter(autoPrint); if (!sts.length) return;
  const done = printedSet(), since = Date.now() - 30 * 60000;
  const fresh = S.all('kitchen_tickets', k => sts.includes(k.station || 'kitchen') && k.status === 'new' && !done.has(k.id) && new Date(k.created_at).getTime() > since)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (!fresh.length) return;
  markPrinted(fresh.map(k => k.id)); queue.push(...fresh); runQueue();
}
acts.kt_auto = el => {
  const st = el.dataset.v, on = !autoPrint(st);
  try { localStorage.setItem(apKey(st), on ? '1' : '0'); } catch (e) {}
  if (on) markPrinted(S.all('kitchen_tickets', k => (k.station || 'kitchen') === st).map(k => k.id)); // only print what comes in from now on
  toast(on ? 'New ' + st + ' tickets will print on this device' : 'Auto-print is off'); render();
};
acts.kt_print = el => { const k = S.get('kitchen_tickets', el.dataset.id); if (k) { markPrinted([k.id]); printText(ticketText(k), false, true); } };

// Two separate screens: Kitchen shows only food, Bar shows only drinks.
export function vKitchen(mine = 'kitchen') {
  const all = S.all('kitchen_tickets', k => k.status !== 'served' && (k.station || 'kitchen') === mine);
  const col = (st, title, btn, next) => {
    const L = all.filter(k => k.status === st).sort((a, b) => a.created_at.localeCompare(b.created_at));
    return `<section class="kcol"><h3>${title}<span class="tag">${L.length}</span></h3>${L.length ? L.map(k => {
      const m = mins(k.created_at);
      return `<div class="kt${k.cancel ? ' late' : st === 'ready' ? ' rdy' : m >= 20 ? ' late' : ''}">${k.cancel ? '<div class="tag red" style="margin-bottom:6px">CANCELLED ITEM</div>' : ''}<div class="row" style="justify-content:space-between"><b style="flex:none">${esc(k.table_label || '')} · ${esc(k.number)}</b><span class="row" style="flex:none;gap:6px"><button class="btn sm ghost" data-act="kt_print" data-id="${k.id}" aria-label="Print ticket">🖨</button></span></div>
        <div class="mut small">${esc(k.server_name || '')} · ${ago(k.created_at)}</div>
        <ul>${(k.items || []).map(i => `<li>${i.qty} × ${esc(i.name)}${i.note ? `<br><small style="color:var(--flame-d)">${esc(i.note)}</small>` : ''}</li>`).join('')}</ul>
        ${k.note ? `<div class="note">${esc(k.note)}</div>` : ''}
        ${k.cancel ? `<button class="btn block" data-act="kt_move" data-id="${k.id}" data-v="served">Seen ✓</button>` : `<button class="btn ${st === 'ready' ? '' : 'go'} block" data-act="kt_move" data-id="${k.id}" data-v="${next}">${btn}</button>`}</div>`;
    }).join('') : '<p class="empty">Nothing here</p>'}</section>`;
  };
  return `<div class="page-h"><div><h1>${mine === 'bar' ? 'Bar orders' : 'Kitchen orders'}</h1><span class="mut small">${mine === 'bar' ? 'Drinks only. Food goes to the Kitchen screen.' : 'Food only. Drinks go to the Bar screen.'}</span></div>
    <div class="row" style="flex:none"><button class="btn" data-act="pt_open" data-v="${mine === 'bar' ? 'Drinks' : 'Food'}">🍽 Today's portions</button><button class="btn${autoPrint(mine) ? ' go' : ''}" data-act="kt_auto" data-v="${mine}">${autoPrint(mine) ? '🖨 Auto-print: ON' : '🖨 Auto-print: off'}</button></div></div>
    ${autoPrint(mine) ? '<p class="mut small" style="margin-top:-6px">New tickets print on this device\'s printer as they arrive. Keep this screen open.</p>' : ''}
    <div class="kcols">${col('new', 'New', 'Start preparing', 'cooking')}${col('cooking', 'Preparing', 'Ready ✓', 'ready')}${col('ready', 'Ready to serve', 'Served', 'served')}</div>
    <p class="mut small">Orders waiting 20 minutes or more turn red.</p>`;
}
acts.kt_move = el => {
  const k = S.get('kitchen_tickets', el.dataset.id); if (!k) return;
  k.status = el.dataset.v; k.times = { ...(k.times || {}), [k.status]: nowIso() };
  S.save('kitchen_tickets', k);
  if (k.status === 'ready') toast(k.table_label + ' is ready');
  render();
};

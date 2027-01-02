// Checks: a read-only place to check the money every day.
// For the owner, managers and anyone the owner allows (e.g. a supervisor who does not work the till):
//  · Day summary: sales vs money received vs cash counted, per cashier, and the money check.
//  · Mobile money: tick each Orange Money / MoMo / bank / card payment after seeing it in the account.
//  · Live: what is happening right now (owner and managers).
import * as S from '../store.js';
import * as M from '../model.js';
import { esc, usd, lrd, money, nowIso, toast, tm, dayKey } from '../util.js';
import { A, acts, render, closeModal, approve } from '../ui.js';
import { dayMoney, moneyCheck } from './money.js';

let day = null, tab = 'summary';
const shiftD = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
export const MOBILE = ['Orange Money', 'MTN MoMo', 'Bank transfer', 'Card'];
const toUsd = p => p.currency === 'LRD' ? Number(p.amount) / (Number(p.rate) || M.rate()) : Number(p.amount);

export function mobilePays(d) {
  const st = M.settings();
  return S.all('payments', p => !p.void && MOBILE.includes(p.method) && Number(p.amount) > 0 && p.received_at && dayKey(p.received_at, st.dayEnd) === d)
    .sort((a, b) => a.received_at.localeCompare(b.received_at));
}
// Mobile money payments from earlier days that nobody has ticked yet.
export function uncheckedBefore(d = M.today()) {
  const st = M.settings(), from = shiftD(d, -14);
  return S.all('payments', p => !p.void && !p.checked_at && MOBILE.includes(p.method) && Number(p.amount) > 0 && p.received_at && (k => k < d && k >= from)(dayKey(p.received_at, st.dayEnd)));
}

export function vChecks() {
  const today = M.today(); day = day || today;
  const own = M.isMgr(A.user);
  const tabs = [['summary', 'Day summary'], ['mobile', 'Mobile money'], ...(own ? [['live', 'Live now']] : [])];
  if (!tabs.find(t => t[0] === tab)) tab = 'summary';
  const mp = mobilePays(day), todo = mp.filter(p => !p.checked_at).length;
  return `<div class="page-h"><div><h1>Checks</h1><span class="mut small">${tab === 'live' ? 'Updates by itself' : 'Business day ' + esc(day) + (day === today ? ' (today)' : '')}</span></div>
    ${tab === 'live' ? '' : `<div class="row" style="flex:none"><button class="btn" data-act="ck2_day" data-v="-1">‹ Day before</button>${day !== today ? '<button class="btn" data-act="ck2_day" data-v="1">Next day ›</button>' : ''}</div>`}</div>
    <div class="chips" style="margin-bottom:14px">${tabs.map(([k, l]) => `<button class="chip${tab === k ? ' on' : ''}" data-act="ck2_tab" data-v="${k}">${l}${k === 'mobile' && todo ? ` <span class="badge">${todo}</span>` : ''}</button>`).join('')}</div>
    ${!M.isMgr(A.user) && A.user.role !== 'cashier' ? '<p class="mut small" style="margin-top:-6px">You can look at everything here. Only managers and the owner can change or fix things.</p>' : ''}
    ${tab === 'mobile' ? vMobile(mp) : tab === 'live' ? vLive() : vSummary()}`;
}
acts.ck2_tab = el => { tab = el.dataset.v; render(); };
acts.ck2_day = el => { day = shiftD(day, Number(el.dataset.v)); if (day > M.today()) day = M.today(); render(); };

function vSummary() {
  const st = M.settings(), m = dayMoney(day), r = M.rate();
  const sales = S.all('orders', o => o.status === 'paid' && o.closed_at && dayKey(o.closed_at, st.dayEnd) === day);
  const salesU = sales.reduce((a, o) => a + Number(o.total_usd || 0), 0);
  const inU = m.inU + m.inL / r;
  const c = m.count, counted = c && c.counted_usd != null;
  const drawerD = counted ? (Number(c.counted_usd) - m.expectU) + (Number(c.counted_lrd) - m.expectL) / r : null;
  const probs = moneyCheck(day);
  const byStaff = {};
  for (const p of m.pays) { const k = p.received_by || '—'; byStaff[k] = byStaff[k] || { u: 0, n: 0, mob: 0 }; byStaff[k].u += toUsd(p); if (Number(p.amount) > 0) byStaff[k].n++; if (MOBILE.includes(p.method) && Number(p.amount) > 0) byStaff[k].mob += toUsd(p); }
  const shifts = S.all('shifts', s => s.closed_at && dayKey(s.closed_at, st.dayEnd) === day);
  const tag = (d, txt) => `<span class="tag ${Math.abs(d) < 0.05 ? 'green' : d > 0 ? 'gold' : 'red'}">${txt || (Math.abs(d) < 0.05 ? 'OK' : (d > 0 ? 'Over ' : 'Short ') + usd(Math.abs(d)))}</span>`;
  const gap = inU - salesU;
  const mp = mobilePays(day), todo = mp.filter(p => !p.checked_at);
  return `<div class="tiles">
      <div class="tile"><small>Sales (bills paid)</small><b class="num">${usd(salesU)}</b><span>${sales.length} bill(s)</span></div>
      <div class="tile ${Math.abs(gap) < 0.5 ? 'good' : 'bad'}"><small>Money received</small><b class="num">${usd(inU)}</b><span>${Math.abs(gap) < 0.5 ? 'matches sales' : (gap > 0 ? usd(gap) + ' more than sales' : usd(-gap) + ' less than sales')}</span></div>
      <div class="tile ${drawerD == null ? '' : Math.abs(drawerD) < 0.05 ? 'good' : 'bad'}"><small>Cash drawer</small><b class="num">${drawerD == null ? 'Not counted' : Math.abs(drawerD) < 0.05 ? 'Correct' : (drawerD > 0 ? 'Over ' : 'Short ') + usd(Math.abs(drawerD))}</b><span>${counted ? 'counted by ' + esc(c.counted_by || '') : 'count it in Money'}</span></div>
      <div class="tile ${todo.length ? 'bad' : mp.length ? 'good' : ''}"><small>Mobile money checked</small><b class="num">${mp.length - todo.length} / ${mp.length}</b><span>${todo.length ? todo.length + ' not seen yet' : mp.length ? 'all seen ✓' : 'none today'}</span></div></div>
    ${Math.abs(gap) >= 0.5 ? `<div class="info" style="margin:12px 0">Money received and sales are different. Common reasons: a bill paid twice (see the money check below), a deposit or customer account payment (money with no sale that day), a tip kept on mobile money, or a bill opened one day and paid the next.</div>` : ''}
    <div class="card" style="margin:14px 0"><h2>Money check</h2>${probs.length ? `<div class="list">${probs.map(x => `<div class="li small">⚠️ ${x.text}</div>`).join('')}</div>${M.isMgr(A.user) ? '<p class="mut small">A manager can fix these in Money → Day & cash count.</p>' : ''}` : '<p class="mut small" style="margin:0">✓ No bill paid twice, no stock taken twice, no money without a bill.</p>'}</div>
    <div class="card" style="margin-bottom:14px"><h2>Cash drawer</h2><table><thead><tr><th></th><th class="n">US$</th><th class="n">L$</th></tr></thead><tbody>
      <tr><td>Should be in the drawer</td><td class="n">${usd(m.expectU)}</td><td class="n">${lrd(m.expectL)}</td></tr>
      <tr><td>Counted</td><td class="n">${counted ? usd(c.counted_usd) : '—'}</td><td class="n">${counted ? lrd(c.counted_lrd) : '—'}</td></tr></tbody></table></div>
    <div class="card" style="margin-bottom:14px"><h2>Per cashier</h2><table><thead><tr><th>Cashier</th><th class="n">Payments</th><th class="n">Money taken</th><th class="n">of it mobile</th></tr></thead><tbody>
      ${Object.entries(byStaff).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.n}</td><td class="n">${usd(v.u)}</td><td class="n">${v.mob ? usd(v.mob) : '—'}</td></tr>`).join('') || '<tr><td colspan="4" class="mut">No payments.</td></tr>'}</tbody></table>
      ${shifts.length ? `<h3 style="margin:14px 0 6px">Shifts ended this day</h3><div class="list">${shifts.map(s => { const d = (Number(s.counted_usd) - Number(s.expected_usd)) + (Number(s.counted_lrd) - Number(s.expected_lrd)) / r; return `<div class="li"><div class="grow"><b>${esc(s.staff_name)}</b><br><span class="mut small">${tm(s.opened_at)} → ${tm(s.closed_at)}</span></div>${M.shiftCounts(s) ? tag(d) : '<span class="tag">Not counted</span>'}</div>`; }).join('')}</div>` : ''}</div>`;
}

function vMobile(L) {
  const can = M.canAudit(A.user), old = uncheckedBefore(day === M.today() ? M.today() : shiftD(day, 1)).filter(p => dayKey(p.received_at, M.settings().dayEnd) !== day);
  return `<p class="mut" style="margin-top:0">Open the business Orange Money / MoMo phone (or the bank app). For each payment below, find the same <b>transaction ID and amount</b> there, then tap <b>Seen ✓</b>. If you cannot find one, do not tick it: it stays red and the owner sees it.</p>
    ${old.length ? `<div class="warnbox" style="margin-bottom:12px">⚠️ ${old.length} mobile money payment(s) from earlier days have not been checked. Use “‹ Day before” to find them.</div>` : ''}
    <div class="list">${L.map(p => `<div class="li mm ${p.checked_at ? 'ok' : ''}"><div class="grow"><b>${esc(p.method)}</b> · <b class="num">${money(p.amount, p.currency)}</b><br>
      <span class="small">ID: <b>${esc(p.ref || '— none —')}</b></span><br><span class="mut small">${tm(p.received_at)} · receipt ${esc(p.receipt_no || '')} · taken by ${esc(p.received_by || '')}</span>
      ${p.checked_at ? `<br><span class="small" style="color:var(--pay)">✓ Seen by ${esc(p.checked_by)} at ${tm(p.checked_at)}</span>` : ''}</div>
      ${can ? (p.checked_at ? `<button class="btn sm ghost" data-act="mm_undo" data-id="${p.id}">Undo</button>` : `<button class="btn sm go" data-act="mm_seen" data-id="${p.id}">Seen ✓</button>`) : ''}</div>`).join('') || '<p class="mut">No mobile money, bank or card payments this day.</p>'}</div>`;
}
acts.mm_seen = el => {
  const p = S.get('payments', el.dataset.id); if (!p) return;
  p.checked_by = A.user.name; p.checked_at = nowIso(); S.save('payments', p);
  M.log('Checked a mobile money payment', `${p.method} ${money(p.amount, p.currency)} · ID ${p.ref || '—'} · receipt ${p.receipt_no || ''}`);
  render();
};
acts.mm_undo = async el => {
  const p = S.get('payments', el.dataset.id); if (!p) return;
  if (p.checked_by !== A.user.name && !M.isMgr(A.user)) return toast('Only ' + p.checked_by + ' or a manager can undo this');
  p.checked_by = null; p.checked_at = null; S.save('payments', p);
  M.log('Unticked a mobile money payment', `${p.method} ${money(p.amount, p.currency)} · ID ${p.ref || '—'}`);
  render();
};

// Live view for the owner and managers: right now, updated as devices sync.
function vLive() {
  const st = M.settings(), today = M.today(), m = dayMoney(today), r = M.rate();
  const sales = S.all('orders', o => o.status === 'paid' && o.closed_at && dayKey(o.closed_at, st.dayEnd) === today);
  const open = S.all('orders', o => o.status === 'open').sort((a, b) => String(a.opened_at).localeCompare(String(b.opened_at)));
  const last = S.all('payments', p => !p.void && p.received_at && Number(p.amount) > 0).sort((a, b) => b.received_at.localeCompare(a.received_at)).slice(0, 10);
  const mins = o => Math.round((Date.now() - new Date(o.opened_at)) / 6e4);
  return `<div class="tiles">
      <div class="tile good"><small>Sales so far</small><b class="num">${usd(sales.reduce((a, o) => a + Number(o.total_usd || 0), 0))}</b><span>${sales.length} bill(s) paid</span></div>
      <div class="tile"><small>Open bills now</small><b class="num">${usd(open.reduce((a, o) => a + Number(o.total_usd || 0), 0))}</b><span>${open.length} on the floor</span></div>
      <div class="tile"><small>Cash that should be in the drawer</small><b class="num">${usd(m.expectU)}</b><span>+ ${lrd(m.expectL)}</span></div>
      <div class="tile"><small>Money received</small><b class="num">${usd(m.inU + m.inL / r)}</b><span>all methods</span></div></div>
    <div class="cols2" style="margin-top:14px">
      <div class="card"><h2>Open bills</h2><div class="list">${open.map(o => `<div class="li ${mins(o) > 120 ? 'late' : ''}"><div class="grow"><b>${esc(o.table_label || o.number)}</b><br><span class="mut small">${esc(o.number)} · ${mins(o) < 60 ? mins(o) + ' min' : Math.floor(mins(o) / 60) + 'h ' + (mins(o) % 60) + 'm'}${o.server_name ? ' · ' + esc(o.server_name) : ''}</span></div><b class="num">${usd(o.total_usd)}</b></div>`).join('') || '<p class="mut small">No open bills.</p>'}</div></div>
      <div class="card"><h2>Last payments</h2><div class="list">${last.map(p => `<div class="li"><div class="grow"><b>${esc(p.method)}</b> ${money(p.amount, p.currency)}<br><span class="mut small">${tm(p.received_at)} · ${esc(p.receipt_no || '')} · ${esc(p.received_by || '')}</span></div></div>`).join('') || '<p class="mut small">None yet.</p>'}</div></div></div>`;
}

// Owner dashboard: how the business is doing, who is at work, who came late, and everything that happened.
// Works on the owner's phone and updates live as sales happen on the tills.
import * as S from '../store.js';
import * as M from '../model.js';
import { esc, usd, lrd, money, tm, dtm, dayKey, toast } from '../util.js';
import { A, acts, inputs, render } from '../ui.js';
import { dayMoney } from './money.js';
import { docTotals } from './docs.js';
import { loadPdf, logoData, saveBlob, plainPdf } from '../print.js';
import { sendMenu } from '../send.js';
import { eventMoney } from './events.js';

// Bailey Caters at a glance: events in the period, their income and profit, and what is coming up.
function bcCard(D) {
  const set = new Set(D), t = M.today(), wk = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const ev = S.all('events', e => e.status !== 'Cancelled' && set.has(e.date)), mm = ev.map(eventMoney);
  const next = S.all('events', e => e.date >= t && e.date <= wk && !['Cancelled', 'Done'].includes(e.status)).sort((a, b) => a.date.localeCompare(b.date));
  return `<div class="card" style="border-color:#e2cf94"><small class="mut">Bailey Caters</small><div class="big num">${usd(mm.reduce((a, m) => a + m.income, 0))}</div>
    <span class="mut small">${ev.length} event(s) · profit ${usd(mm.reduce((a, m) => a + m.profit, 0))}${next.length ? '<br>Next: ' + esc(next[0].name) + ' on ' + esc(next[0].date) + (next.length > 1 ? ' (+' + (next.length - 1) + ' this week)' : '') : ''}</span></div>`;
}

let period = 'today', tab = 'overview', who = '';
const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'], ['month', 'This month']];
const shift = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

function days() {
  const t = M.today();
  if (period === 'today') return [t];
  if (period === 'yesterday') return [shift(t, -1)];
  if (period === 'week') return [...Array(7)].map((_, i) => shift(t, i - 6));
  const out = []; for (let d = t.slice(0, 8) + '01'; d <= t; d = shift(d, 1)) out.push(d); return out;
}

// Minutes late for one attendance record (10 minutes grace).
export function lateMins(a) {
  const st = S.get('staff', a.staff_id); if (!st || !st.shift_start) return 0;
  const [h, m] = st.shift_start.split(':').map(Number), i = new Date(a.clock_in), due = new Date(i); due.setHours(h, m, 0, 0);
  const late = Math.round((i - due) / 60000);
  return late > 10 && late < 12 * 60 ? late : 0;
}

export function summary(D) {
  const st = M.settings(), set = new Set(D), inP = t => t && set.has(dayKey(t, st.dayEnd));
  const paid = S.all('orders', o => o.status === 'paid' && inP(o.closed_at));
  const voided = S.all('orders', o => o.status === 'void' && inP(o.closed_at));
  const ids = new Set(paid.map(o => o.id));
  const lines = S.all('order_items', l => ids.has(l.order_id) && !l.void);
  const rateOf = new Map(paid.map(o => [o.id, Number(o.rate) || M.rate()]));
  const usdOf = l => (Number(l.qty) * Number(l.price)) / (l.currency === 'LRD' ? rateOf.get(l.order_id) : 1);
  const sales = paid.reduce((a, o) => a + Number(o.total_usd || 0), 0);
  const area = {}; for (const l of lines) area[l.area || 'Other'] = (area[l.area || 'Other'] || 0) + usdOf(l);
  const items = {}; for (const l of lines) { const k = l.name; items[k] = items[k] || { qty: 0, usd: 0 }; items[k].qty += Number(l.qty); items[k].usd += usdOf(l); }
  const top = Object.entries(items).sort((a, b) => b[1].usd - a[1].usd).slice(0, 10);
  const byStaff = {}; for (const p of S.all('payments', p => !p.void && !p.old && M.isMoney(p) && inP(p.received_at))) { const k = p.received_by || '—'; byStaff[k] = (byStaff[k] || 0) + M.payUsd(p); }
  const bySrv = {}; for (const o of paid) { const k = o.server_name || '—'; bySrv[k] = (bySrv[k] || 0) + Number(o.total_usd || 0); }
  const hours = Array(24).fill(0); for (const o of paid) hours[new Date(o.closed_at).getHours()] += Number(o.total_usd || 0);
  const perDay = D.map(d => [d, paid.filter(o => dayKey(o.closed_at, st.dayEnd) === d).reduce((a, o) => a + Number(o.total_usd || 0), 0)]);
  const money = D.map(dayMoney);
  const sumK = k => money.reduce((a, m) => a + m[k], 0);
  const methods = {}; for (const m of money) for (const [k, v] of Object.entries(m.by)) { methods[k] = methods[k] || { USD: 0, LRD: 0 }; methods[k].USD += v.USD; methods[k].LRD += v.LRD; }
  const att = S.all('attendance', a => inP(a.clock_in)).sort((a, b) => a.clock_in.localeCompare(b.clock_in));
  const log = S.all('activity_log', l => inP(l.at)).sort((a, b) => b.at.localeCompare(a.at));
  return { paid, voided, sales, area, top, byStaff, bySrv, hours, perDay, money, methods, att, log,
    inU: sumK('inU'), inL: sumK('inL'), expU: sumK('expU'), expL: sumK('expL'),
    voidItems: log.filter(l => l.action === 'Voided an item').length, discounts: log.filter(l => /discount/i.test(l.action)).length };
}

const bars = (rows, fmt) => { const max = Math.max(1, ...rows.map(r => r[1])); return `<div class="bars">${rows.map(([k, v]) => `<div class="bar"><span class="bl">${esc(k)}</span><span class="bt"><i style="width:${(v / max * 100).toFixed(1)}%"></i></span><b class="num">${fmt(v)}</b></div>`).join('')}</div>`; };

export function vDash() {
  const D = days(), s = summary(D), r = M.rate();
  const open = S.all('orders', o => o.status === 'open'), openU = open.reduce((a, o) => a + Number(o.total_usd || 0), 0);
  const owed = S.all('documents', d => d.type === 'invoice' && d.status !== 'Cancelled').reduce((a, d) => { const t = docTotals(d); return a + (d.currency === 'LRD' ? t.balance / r : t.balance); }, 0);
  const atWork = S.all('attendance', a => !a.clock_out).sort((a, b) => a.clock_in.localeCompare(b.clock_in));
  const rooms = S.all('rooms', x => x.active !== false), inRooms = S.all('stays', x => !x.checked_out_at);
  const head = `<div class="page-h"><div><h1>Dashboard</h1><span class="mut small">${esc(M.bizName())} · L$${r} = $1 · updates live</span></div><button class="btn" data-act="db_pdf">Report PDF</button></div>
    <div class="chips" style="margin-bottom:10px">${PERIODS.map(([k, l]) => `<button class="chip${period === k ? ' on' : ''}" data-act="db_p" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="chips" style="margin-bottom:14px">${[['overview', 'Overview'], ['staff', 'Staff & attendance'], ['activity', 'Activity']].map(([k, l]) => `<button class="chip${tab === k ? ' on' : ''}" data-act="db_t" data-v="${k}">${l}</button>`).join('')}</div>`;
  const closed = S.all('cash_counts', c => c.closed_at && D.includes(c.day)).sort((a, b) => b.day.localeCompare(a.day));
  const head2 = head + closed.map(c => `<div class="info" style="display:flex;justify-content:space-between;align-items:center;gap:10px"><span>✓ Day <b>${esc(c.day)}</b> closed by ${esc(c.closed_by || '')} at ${tm(c.closed_at)}${c.counted_usd != null ? ` · counted ${usd(c.counted_usd)} + ${lrd(c.counted_lrd || 0)}` : ''}${c.note ? ' · ' + esc(c.note) : ''}</span><button class="btn sm" data-act="db_dayrep" data-v="${c.day}">Report</button></div>`).join('');
  if (tab === 'staff') return head2 + staffTab(s, atWork);
  if (tab === 'activity') return head2 + activityTab(s);
  return head2 + `<div class="cards3">
      <div class="card"><small class="mut">Sales</small><div class="big num">${usd(s.sales)}</div><span class="mut small">${lrd(s.sales * r)} · ${s.paid.length} bills · avg ${usd(s.paid.length ? s.sales / s.paid.length : 0)}</span></div>
      <div class="card"><small class="mut">Money received</small><div class="big num">${usd(s.inU)}</div><span class="mut small">+ ${lrd(s.inL)}</span></div>
      <div class="card"><small class="mut">Expenses</small><div class="big num">${usd(s.expU)}</div><span class="mut small">+ ${lrd(s.expL)}</span></div>
      <div class="card"><small class="mut">Open bills now</small><div class="big num">${usd(openU)}</div><span class="mut small">${open.length} not paid yet</span></div>
      <div class="card"><small class="mut">Owed on invoices</small><div class="big num">${usd(owed)}</div><span class="mut small">catering & accounts</span></div>
      ${bcCard(D)}
      <div class="card"><small class="mut">Now</small><div class="big num">${atWork.length} at work</div><span class="mut small">${inRooms.length}/${rooms.length} rooms taken${s.voided.length ? ' · ' + s.voided.length + ' voided sale(s)' : ''}</span></div></div>
    <div class="grid2" style="gap:14px;margin-top:14px;align-items:start">
      <div class="card"><h2>Sales by area</h2>${bars(Object.entries(s.area).sort((a, b) => b[1] - a[1]), usd)}</div>
      <div class="card"><h2>${D.length > 1 ? 'Sales by day' : 'Sales by hour'}</h2>${D.length > 1 ? bars(s.perDay.map(([d, v]) => [d.slice(5), v]), usd) : bars(s.hours.map((v, h) => [String(h).padStart(2, '0') + ':00', v]).filter(x => x[1] > 0), usd)}</div>
      <div class="card"><h2>How customers paid</h2><table><tbody>${Object.entries(s.methods).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.USD ? usd(v.USD) : ''}</td><td class="n">${v.LRD ? lrd(v.LRD) : ''}</td></tr>`).join('') || '<tr><td class="mut">Nothing yet</td></tr>'}</tbody></table></div>
      <div class="card"><h2>Best sellers</h2><table><tbody>${s.top.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n mut">${v.qty}×</td><td class="n">${usd(v.usd)}</td></tr>`).join('') || '<tr><td class="mut">Nothing yet</td></tr>'}</tbody></table></div>
      <div class="card"><h2>Money taken by</h2>${bars(Object.entries(s.byStaff).sort((a, b) => b[1] - a[1]), usd)}</div>
      <div class="card"><h2>Sales by server</h2>${bars(Object.entries(s.bySrv).sort((a, b) => b[1] - a[1]), usd)}</div>
    </div>
    ${s.voidItems || s.voided.length || s.discounts ? `<div class="warnbox" style="margin-top:14px">Watch: ${s.voided.length} voided sale(s), ${s.voidItems} item(s) removed after sending, ${s.discounts} discount(s). See Activity for who approved them.</div>` : ''}`;
}

function staffTab(s, atWork) {
  const hrs = a => ((new Date(a.clock_out || Date.now()) - new Date(a.clock_in)) / 3600000);
  const tot = {}; for (const a of s.att) { const k = a.staff_name; tot[k] = tot[k] || { h: 0, days: 0, late: 0 }; tot[k].h += hrs(a); tot[k].days++; if (lateMins(a)) tot[k].late++; }
  return `<div class="card" style="margin-bottom:14px"><h2>At work now</h2><div class="list" style="margin-top:8px">${atWork.map(a => { const st = S.get('staff', a.staff_id), l = lateMins(a); return `<div class="li"><div class="grow"><b>${esc(a.staff_name)}</b> <span class="tag">${esc(M.ROLES[st && st.role] || '')}</span>${l ? ` <span class="tag red">${l} min late</span>` : ''}<br><span class="mut small">In at ${tm(a.clock_in)} · ${hrs(a).toFixed(1)} h so far</span></div></div>`; }).join('') || '<p class="mut small">Nobody is clocked in.</p>'}</div></div>
    <div class="card" style="margin-bottom:14px"><h2>Hours worked</h2><table><thead><tr><th>Staff</th><th class="n">Days</th><th class="n">Hours</th><th class="n">Late</th></tr></thead><tbody>${Object.entries(tot).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.days}</td><td class="n">${v.h.toFixed(1)}</td><td class="n">${v.late ? `<span class="tag red">${v.late}</span>` : '0'}</td></tr>`).join('') || '<tr><td class="mut">No attendance yet</td></tr>'}</tbody></table></div>
    <div class="card"><h2>Clock-in record</h2><table><thead><tr><th>Staff</th><th>In</th><th>Out</th><th class="n">Hours</th></tr></thead><tbody>${s.att.slice().reverse().map(a => { const l = lateMins(a); return `<tr><td>${esc(a.staff_name)}${l ? ` <span class="tag red">${l}m late</span>` : ''}</td><td>${dtm(a.clock_in)}</td><td>${a.clock_out ? tm(a.clock_out) : '<span class="tag green">at work</span>'}</td><td class="n">${hrs(a).toFixed(1)}</td></tr>`; }).join('')}</tbody></table>
    <p class="mut small">Set each person's shift start time in Settings → Staff to see who comes late (10 minutes grace).</p></div>`;
}

function activityTab(s) {
  const names = [...new Set(s.log.map(l => l.staff_name).filter(Boolean))].sort();
  const L = s.log.filter(l => !who || l.staff_name === who).slice(0, 300);
  return `<select data-in="db_who" style="margin-bottom:12px;max-width:320px"><option value="">Everyone</option>${names.map(n => `<option ${who === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
    <div class="card"><table><tbody>${L.map(l => `<tr><td class="mut small" style="white-space:nowrap">${tm(l.at)}</td><td><b>${esc(l.staff_name || '')}</b> ${esc(l.action)}${l.detail ? `<br><span class="mut small">${esc(l.detail)}</span>` : ''}</td></tr>`).join('') || '<tr><td class="mut">Nothing recorded yet.</td></tr>'}</tbody></table></div>
    <p class="mut small">Everything staff do is recorded here and cannot be changed or deleted.</p>`;
}

acts.db_dayrep = el => sendReport([el.dataset.v]);
acts.db_p = el => { period = el.dataset.v; render(); };
acts.db_t = el => { tab = el.dataset.v; render(); };
inputs.db_who = el => { who = el.value; render(); };

// ---------- end-of-day / period report as PDF ----------
acts.db_pdf = () => sendReport(days());
// Send the report: WhatsApp summary to the owner, or the full PDF.
export function sendReport(D) {
  const s = summary(D), r = M.rate(), c = D.length === 1 && S.all('cash_counts', x => x.day === D[0])[0];
  const msg = [`*${M.bizName()} report* ${D[0]}${D.length > 1 ? ' to ' + D[D.length - 1] : ''}`, '',
    `Sales: *${usd(s.sales)}* (${s.paid.length} bills)`, `Received: ${usd(s.inU)} + ${lrd(s.inL)}`, `Expenses: ${usd(s.expU)} + ${lrd(s.expL)}`,
    ...Object.entries(s.methods).map(([k, v]) => `  ${k}: ${[v.USD ? usd(v.USD) : '', v.LRD ? lrd(v.LRD) : ''].filter(Boolean).join(' + ')}`),
    c && c.counted_usd != null ? `Cash counted: ${usd(c.counted_usd)} + ${lrd(c.counted_lrd || 0)} by ${c.counted_by || ''}` : '',
    c && c.closed_at ? `Day closed by ${c.closed_by} at ${tm(c.closed_at)}${c.note ? ' — ' + c.note : ''}` : '',
    s.voided.length ? `Voided sales: ${s.voided.length}` : ''].filter(Boolean).join('\n');
  sendMenu({ title: 'Report ' + D[0] + (D.length > 1 ? ' to ' + D[D.length - 1] : ''), phone: M.settings().owner_wa, phoneLabel: "Owner's WhatsApp number", message: msg, makePdf: () => reportPdf(D) });
}
export async function reportPdf(D) {
  {
    await loadPdf();
    const s = summary(D), r = M.rate(), P = plainPdf(new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' })), L = 16, R = 194;
    let y = 16;
    const logo = await logoData(); if (logo) try { P.addImage(logo, 'JPEG', L, 10, 28, 20.5); } catch (e) {}
    P.setFont('helvetica', 'bold'); P.setFontSize(16); P.text(M.bizName() + ' — Business report', 50, 18);
    P.setFont('helvetica', 'normal'); P.setFontSize(10); P.setTextColor(90);
    P.text(`${D[0]}${D.length > 1 ? ' to ' + D[D.length - 1] : ''} · business day ends ${M.settings().dayEnd}:00 · rate L$${r} = $1`, 50, 24);
    P.text('Printed ' + dtm(Date.now()) + (A.user ? ' by ' + A.user.name : ''), 50, 29); P.setTextColor(20);
    y = 40;
    const h = t => { if (y > 265) { P.addPage(); y = 18; } P.setFont('helvetica', 'bold'); P.setFontSize(12); P.text(t, L, y); y += 6; P.setFont('helvetica', 'normal'); P.setFontSize(10); };
    const row = (a, b, c) => { if (y > 282) { P.addPage(); y = 18; } P.text(String(a).slice(0, 70), L + 2, y); if (b != null) P.text(String(b), 150, y, { align: 'right' }); if (c != null) P.text(String(c), R, y, { align: 'right' }); y += 5.2; };
    h('Summary');
    row('Sales (paid bills)', usd(s.sales), lrd(s.sales * r)); row('Number of bills', s.paid.length); row('Money received', usd(s.inU), lrd(s.inL));
    { const st0 = M.settings(), ptsU = S.all('payments', p => !p.void && p.method === 'Loyalty points' && D.includes(dayKey(p.received_at, st0.dayEnd))).reduce((a, p) => a + Number(p.amount), 0); if (ptsU) row('Paid with loyalty points', usd(ptsU)); }
    row('Expenses', usd(s.expU), lrd(s.expL)); row('Voided sales', s.voided.length, usd(s.voided.reduce((a, o) => a + Number(o.total_usd || 0), 0)));
    y += 3; h('Received by method'); for (const [k, v] of Object.entries(s.methods)) row(k, v.USD ? usd(v.USD) : '', v.LRD ? lrd(v.LRD) : '');
    y += 3; h('Sales by area'); for (const [k, v] of Object.entries(s.area)) row(k, usd(v));
    y += 3; h('Cash count'); for (const m of s.money) { const c = m.count; row(m.pays.length || c ? (s.money.length > 1 ? 'Day ' : '') + (s.money.length > 1 ? D[s.money.indexOf(m)] : 'Should be in drawer') : '—', usd(m.expectU), lrd(m.expectL)); if (c && c.counted_usd != null) row('  Counted by ' + (c.counted_by || ''), usd(c.counted_usd), lrd(c.counted_lrd)); if (c && c.closed_at) row('  Day closed by ' + (c.closed_by || '') + ' at ' + tm(c.closed_at) + (c.note ? ' - ' + c.note : '')); }
    y += 3; h('Expenses'); for (const m of s.money) for (const e of m.exp) row(`${e.day} ${e.description} (taken by ${e.taken_by || '-'})`, '', money(e.amount, e.currency));
    y += 3; h('Best sellers'); for (const [k, v] of s.top) row(k, v.qty + 'x', usd(v.usd));
    y += 3; h('Money taken by'); for (const [k, v] of Object.entries(s.byStaff)) row(k, usd(v));
    y += 3; h('Attendance'); for (const a of s.att) { const l = lateMins(a); row(`${a.staff_name}${l ? ' (late ' + l + ' min)' : ''}`, dtm(a.clock_in), a.clock_out ? tm(a.clock_out) : 'still in'); }
    const flagged = s.log.filter(l => /Void|Cancel|discount|Removed|Moved a bill/i.test(l.action));
    if (flagged.length) { y += 3; h('Voids, cancellations and discounts'); for (const l of flagged) row(`${tm(l.at)} ${l.staff_name}: ${l.action} ${l.detail || ''}`); }
    await saveBlob(P.output('blob'), `Capital Grill report ${D[0]}${D.length > 1 ? ' to ' + D[D.length - 1] : ''}.pdf`, 'application/pdf');
  }
}

// Running the staff: monthly payroll (from clock-ins, pay rates, advances, bonuses, deductions and
// lateness) with payslips by WhatsApp, money given to staff during the month, and the weekly rota.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, nowIso, toast, dtm, dayKey, tm } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, approve, ask } from '../ui.js';
import * as Y from '../sync.js';
import { sendMenu, waNumber } from '../send.js';
import * as K from '../pdfkit.js';
import { saveBlob } from '../print.js';
import { lateMins } from './dash.js';
import { shiftId } from './shifts.js';

const pad = n => String(n).padStart(2, '0');
const thisMonth = () => new Date().toISOString().slice(0, 7);
const monthName = p => new Date(p + '-15T12:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const shiftMonth = (p, n) => { const d = new Date(p + '-15T12:00:00'); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 7); };
const toUsd = (a, cur) => cur === 'LRD' ? Number(a) / M.rate() : Number(a);
export const PAYROLL = { late_fee: 0, grace: 10 };
const pset = () => ({ ...PAYROLL, ...(M.settings().payroll || {}) });
const payable = () => M.activeStaff().filter(s => s.pay_rate != null && Number(s.pay_rate) > 0 && s.pay_unit !== 'event');

let tab = 'payroll', period = thisMonth(), week = null;
export function vTeam() {
  const own = M.ownerOK(A.user); if (!own) tab = 'rota';
  return `<div class="page-h"><div><h1>Staff</h1><span class="mut small">Pay, advances and the weekly rota</span></div></div>
    <div class="chips" style="margin-bottom:14px">${[['payroll', 'Payroll'], ['money', 'Advances & deductions'], ['rota', 'Rota']].filter(([k]) => own || k === 'rota').map(([k, l]) => `<button class="chip${tab === k ? ' on' : ''}" data-act="tm_tab" data-v="${k}">${l}</button>`).join('')}</div>
    ${own ? '' : '<p class="mut small">Pay, advances and deductions are seen by the owner only.</p>'}${tab === 'rota' ? vRota() : tab === 'money' ? vMoneyTab() : vPayroll()}`;
}
acts.tm_tab = el => { tab = el.dataset.v; render(); };

// ---------------- payroll ----------------
export function calcPay(s, p) {
  const att = S.all('attendance', a => a.staff_id === s.id && a.clock_in.slice(0, 7) === p);
  const days = new Set(att.map(a => dayKey(a.clock_in, M.settings().dayEnd))).size;
  const hours = att.filter(a => a.clock_out).reduce((x, a) => x + (new Date(a.clock_out) - new Date(a.clock_in)) / 3600000, 0);
  const lates = att.map(lateMins).filter(m => m > 0), lateMin = lates.reduce((a, b) => a + b, 0);
  const rate = Number(s.pay_rate) || 0;
  const base = s.pay_unit === 'month' ? rate : s.pay_unit === 'day' ? rate * days : s.pay_unit === 'hour' ? rate * hours : 0;
  const sm = S.all('staff_money', x => x.staff_id === s.id && x.period === p);
  const sum = k => sm.filter(x => x.kind === k).reduce((a, x) => a + toUsd(x.amount, x.currency), 0);
  const late = lates.length * (Number(pset().late_fee) || 0);
  const r = { days, hours: Math.round(hours * 10) / 10, lateTimes: lates.length, lateMin, base: Math.round(base * 100) / 100, bonus: sum('bonus'), advances: sum('advance'), deductions: sum('deduction'), late, items: sm };
  r.net = Math.round((r.base + r.bonus - r.advances - r.deductions - r.late) * 100) / 100;
  return r;
}
const slip = (s, p) => S.all('payroll', x => x.staff_id === s.id && x.period === p)[0] || null;
function vPayroll() {
  const owner = (S.meta.account || {}).role === 'owner', ps = pset(), staff = payable();
  const rows = staff.map(s => [s, calcPay(s, period), slip(s, period)]);
  const tot = rows.reduce((a, [, c, sl]) => a + (sl && sl.status === 'paid' ? Number(sl.net) : c.net), 0), paid = rows.filter(r => r[2] && r[2].status === 'paid').length;
  const missing = M.activeStaff().filter(s => !(Number(s.pay_rate) > 0) && s.pay_unit !== 'event' && !M.isEventRole(s.role));
  return `<div class="row" style="margin-bottom:12px;flex-wrap:wrap"><button class="btn" style="flex:none" data-act="tm_m" data-v="-1">‹</button><b style="flex:none;font-size:18px">${monthName(period)}</b><button class="btn" style="flex:none" data-act="tm_m" data-v="1" ${period >= thisMonth() ? 'disabled' : ''}>›</button><span></span>
      <button class="btn" style="flex:none" data-act="tm_pdf">🖨 Payroll sheet</button></div>
    <div class="cards3" style="margin-bottom:12px"><div class="card"><small class="mut">Total to pay</small><div class="big num">${usd(tot)}</div><span class="mut small">${lrd(tot * M.rate())} · ${staff.length} staff</span></div>
      <div class="card"><small class="mut">Paid</small><div class="big num">${paid} / ${staff.length}</div></div></div>
    ${missing.length ? `<div class="info">No pay rate yet for: ${missing.map(s => esc(s.name)).join(', ')}. Set it in Settings → Staff (rate per month, day or hour).</div>` : ''}
    <div class="list only-phone">${rows.map(([s, c, sl]) => `<div class="li" style="flex-wrap:wrap"><div class="grow"><b>${esc(s.name)}</b>${sl && sl.status === 'paid' ? ' <span class="tag green">paid</span>' : ''}<br>
      <span class="mut small">${usd(s.pay_rate)} / ${esc(s.pay_unit)} · ${c.days} day(s) · ${c.hours} h${c.lateTimes ? ' · late ' + c.lateTimes + '×' : ''}${c.bonus ? ' · +' + usd(c.bonus) + ' bonus' : ''}${c.advances ? ' · −' + usd(c.advances) + ' advances' : ''}${c.deductions + c.late ? ' · −' + usd(c.deductions + c.late) + ' deductions' : ''}</span></div>
      <b class="num" style="flex:none;font-size:18px">${usd(sl && sl.status === 'paid' ? sl.net : c.net)}</b>
      ${sl && sl.status === 'paid' ? `<button class="btn sm ghost" style="flex:none" data-act="tm_slip" data-id="${s.id}">Payslip</button>` : `<button class="btn sm go" style="flex:none" data-act="tm_pay" data-id="${s.id}">Pay</button>`}</div>`).join('') || '<p class="empty">No staff with a pay rate yet.</p>'}</div>
    <div class="card tbl-scroll only-wide"><table><thead><tr><th>Staff</th><th class="n">Days</th><th class="n">Hours</th><th class="n">Late</th><th class="n">Pay</th><th class="n">+ Bonus</th><th class="n">− Advances</th><th class="n">− Deductions</th><th class="n">Net</th><th></th></tr></thead><tbody>
      ${rows.map(([s, c, sl]) => `<tr><td><b>${esc(s.name)}</b><br><span class="mut small">${usd(s.pay_rate)} / ${esc(s.pay_unit)}</span></td><td class="n">${c.days}</td><td class="n">${c.hours}</td><td class="n">${c.lateTimes ? c.lateTimes + '×' + (c.late ? '<br><span class="small" style="color:var(--flame-d)">−' + usd(c.late) + '</span>' : '') : '—'}</td>
        <td class="n">${usd(c.base)}</td><td class="n">${c.bonus ? usd(c.bonus) : '—'}</td><td class="n">${c.advances ? usd(c.advances) : '—'}</td><td class="n">${c.deductions ? usd(c.deductions) : '—'}</td>
        <td class="n"><b>${usd(sl && sl.status === 'paid' ? sl.net : c.net)}</b></td><td class="n">${sl && sl.status === 'paid' ? `<span class="tag green">paid</span><br><button class="btn sm ghost" data-act="tm_slip" data-id="${s.id}">Payslip</button>` : `<button class="btn sm go" data-act="tm_pay" data-id="${s.id}">Pay</button>`}</td></tr>`).join('') || '<tr><td colspan="10" class="mut">No staff with a pay rate yet.</td></tr>'}</tbody></table></div>
    <div class="card" style="margin-top:14px;max-width:560px"><h2>Lateness rule</h2><p class="mut small">Shift start times are set per person in Settings → Staff. Coming more than ${ps.grace} minutes after it counts as late.</p>
      <div class="row"><label class="f" style="margin:0">Deduct per late arrival (US$, 0 = none)<input id="tm-late" type="number" inputmode="decimal" value="${esc(ps.late_fee)}" ${owner ? '' : 'disabled'}></label>${owner ? '<button class="btn" style="flex:none;align-self:flex-end" data-act="tm_rule">Save</button>' : ''}</div></div>`;
}
acts.tm_m = el => { period = shiftMonth(period, Number(el.dataset.v)); render(); };
acts.tm_rule = async () => {
  try { await Y.saveBusinessSettings({ ...M.settings(), payroll: { ...pset(), late_fee: Math.max(0, parseFloat($('#tm-late').value) || 0) } }); toast('Saved'); render(); }
  catch (e) { toast(navigator.onLine ? e.message : 'Connect to the internet to save'); }
};
acts.tm_pay = el => {
  const s = S.get('staff', el.dataset.id), c = calcPay(s, period);
  openModal(`${mhead('Pay ' + esc(s.name) + ' · ' + monthName(period))}
    <table><tbody><tr><td>${s.pay_unit === 'month' ? 'Monthly pay' : s.pay_unit === 'day' ? c.days + ' day(s) × ' + usd(s.pay_rate) : c.hours + ' hour(s) × ' + usd(s.pay_rate)}</td><td class="n">${usd(c.base)}</td></tr>
    ${c.bonus ? `<tr><td>+ Bonus</td><td class="n">${usd(c.bonus)}</td></tr>` : ''}${c.advances ? `<tr><td>− Advances already given</td><td class="n">−${usd(c.advances)}</td></tr>` : ''}
    ${c.deductions ? `<tr><td>− Deductions</td><td class="n">−${usd(c.deductions)}</td></tr>` : ''}${c.late ? `<tr><td>− Late ${c.lateTimes} time(s)</td><td class="n">−${usd(c.late)}</td></tr>` : ''}
    <tr><td><b>Net pay</b></td><td class="n"><b>${usd(c.net)}</b><br><span class="mut small">${lrd(c.net * M.rate())}</span></td></tr></tbody></table>
    <div class="grid2" style="margin-top:12px"><label class="f">Paid by<select id="tp-m">${['Cash from the office / safe', 'Cash from the drawer', 'Orange Money', 'MTN MoMo', 'Bank transfer'].map(m => `<option>${m}</option>`).join('')}</select></label>
    <label class="f">Paid in<select id="tp-c"><option value="USD">US$ ${usd(c.net)}</option><option value="LRD">L$ ${lrd(c.net * M.rate())}</option></select></label></div>
    <label class="f">Note (optional)<input id="tp-n"></label>
    <button class="btn go block lg" data-act="tm_paygo" data-id="${s.id}" ${c.net <= 0 ? 'disabled' : ''}>Mark as paid & make payslip</button>`);
};
acts.tm_paygo = el => {
  const s = S.get('staff', el.dataset.id), c = calcPay(s, period), m = $('#tp-m').value, cur = $('#tp-c').value;
  const row = S.save('payroll', Object.assign(slip(s, period) || { period, staff_id: s.id }, { staff_name: s.name, days: c.days, hours: c.hours, late_mins: c.lateMin, base: c.base, bonus: c.bonus, advances: c.advances, deductions: c.deductions + c.late, net: c.net, currency: cur, status: 'paid', paid_at: nowIso(), method: m, note: $('#tp-n').value.trim() || null }));
  if (m === 'Cash from the drawer') S.save('expenses', { day: M.today(), description: 'Salary ' + monthName(period) + ': ' + s.name, amount: cur === 'LRD' ? Math.round(c.net * M.rate()) : c.net, currency: cur, taken_by: s.name, given_by: A.user.name, shift_id: shiftId() });
  M.log('Paid salary', `${s.name} · ${monthName(period)} · ${usd(c.net)} · ${m}`);
  closeModal(); render(); sendSlip(s, row);
};
acts.tm_slip = el => { const s = S.get('staff', el.dataset.id); sendSlip(s, slip(s, period)); };
function sendSlip(s, sl) {
  const p = sl.period, msg = `*${M.bizName()}* — payslip for ${monthName(p)}\n\n${s.name}\nDays worked: ${sl.days} · hours: ${sl.hours}\nPay: ${usd(sl.base)}` + (Number(sl.bonus) ? `\nBonus: +${usd(sl.bonus)}` : '') + (Number(sl.advances) ? `\nAdvances: −${usd(sl.advances)}` : '') + (Number(sl.deductions) ? `\nDeductions: −${usd(sl.deductions)}` : '') +
    `\n*Net paid: ${sl.currency === 'LRD' ? lrd(sl.net * M.rate()) : usd(sl.net)}* (${sl.method})\n\nThank you for your work! 🙏`;
  sendMenu({ title: 'Payslip · ' + s.name, phone: s.phone, phoneLabel: "Staff member's WhatsApp number", message: msg, makePdf: () => slipPdf(s, sl) });
}
async function slipPdf(s, sl) {
  const unit = s.unit === 'Bailey Caters' ? 'bailey' : 'cg';
  const P = await K.newDoc(unit, 'Payslip', [['Month', monthName(sl.period)], ['Staff no.', s.staff_no || ''], ['Paid', sl.paid_at ? new Date(sl.paid_at).toLocaleDateString('en-GB') : '']], { subtitle: s.name + ' · ' + (M.ROLES[s.role] || '') });
  K.tiles(P, [{ label: 'Days worked', value: String(sl.days) }, { label: 'Hours', value: String(sl.hours) }, { label: 'Net pay', value: usd(sl.net), tone: 'good', sub: lrd(sl.net * M.rate()) }], 3);
  const items = S.all('staff_money', x => x.staff_id === s.id && x.period === sl.period);
  K.table(P, [{ h: 'Item', w: 120 }, { h: 'Amount', w: 40, a: 'right' }], [
    ['Pay (' + usd(s.pay_rate) + ' per ' + s.pay_unit + ')', usd(sl.base)],
    ...items.map(x => [{ advance: 'Advance', bonus: 'Bonus', deduction: 'Deduction' }[x.kind] + ' · ' + x.day + (x.reason ? ' · ' + x.reason : ''), (x.kind === 'bonus' ? '+' : '−') + money(x.amount, x.currency)]),
    ...(Number(sl.deductions) > items.filter(x => x.kind === 'deduction').reduce((a, x) => a + toUsd(x.amount, x.currency), 0) + 0.004 ? [['Lateness', '−' + usd(Number(sl.deductions) - items.filter(x => x.kind === 'deduction').reduce((a, x) => a + toUsd(x.amount, x.currency), 0))]] : [])],
    { total: ['Net paid · ' + (sl.method || ''), sl.currency === 'LRD' ? lrd(sl.net * M.rate()) : usd(sl.net)] });
  K.signatures(P, ['Paid by', 'Received by ' + s.name]); K.finish(P);
  await saveBlob(P.output('blob'), 'Payslip ' + s.name + ' ' + sl.period + '.pdf', 'application/pdf');
}
acts.tm_pdf = async () => {
  const rows = payable().map(s => [s, calcPay(s, period), slip(s, period)]);
  const P = await K.newDoc('cg', 'Payroll', [['Month', monthName(period)], ['Rate', 'L$' + M.rate() + ' = $1']]);
  K.table(P, [{ h: 'Staff', w: 44 }, { h: 'Days', w: 14, a: 'right' }, { h: 'Hours', w: 16, a: 'right' }, { h: 'Pay', w: 22, a: 'right' }, { h: 'Bonus', w: 20, a: 'right' }, { h: 'Advances', w: 22, a: 'right' }, { h: 'Deduct.', w: 22, a: 'right' }, { h: 'Net', w: 24, a: 'right' }, { h: 'Status', w: 18 }],
    rows.map(([s, c, sl]) => [s.name, c.days, c.hours, usd(c.base), usd(c.bonus), usd(c.advances), usd(c.deductions + c.late), usd(sl && sl.status === 'paid' ? sl.net : c.net), sl && sl.status === 'paid' ? 'Paid' : 'Due']),
    { total: ['Total', '', '', '', '', '', '', usd(rows.reduce((a, [, c, sl]) => a + (sl && sl.status === 'paid' ? Number(sl.net) : c.net), 0)), ''] });
  K.signatures(P, ['Prepared by', 'Approved by (owner)']); K.finish(P);
  await saveBlob(P.output('blob'), 'Payroll ' + period + '.pdf', 'application/pdf');
};

// ---------------- advances, bonuses, deductions ----------------
function vMoneyTab() {
  const list = S.all('staff_money', x => x.period === period).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const shorts = S.all('shifts', s => s.closed_at && M.shiftCounts(s) && s.opened_at.slice(0, 7) === period).map(s => ({ s, d: (Number(s.counted_usd) - Number(s.expected_usd)) + (Number(s.counted_lrd) - Number(s.expected_lrd)) / M.rate() })).filter(x => x.d < -0.009);
  return `<div class="row" style="margin-bottom:12px;flex-wrap:wrap"><button class="btn" style="flex:none" data-act="tm_m" data-v="-1">‹</button><b style="flex:none;font-size:18px">${monthName(period)}</b><button class="btn" style="flex:none" data-act="tm_m" data-v="1" ${period >= thisMonth() ? 'disabled' : ''}>›</button><span></span>
    <button class="btn pri" style="flex:none" data-act="tm_new" data-v="advance">+ Advance</button><button class="btn" style="flex:none" data-act="tm_new" data-v="bonus">+ Bonus</button><button class="btn" style="flex:none" data-act="tm_new" data-v="deduction">+ Deduction</button></div>
    ${shorts.length ? `<div class="warnbox">Till shortages this month: ${shorts.map(x => `${esc(x.s.staff_name)} ${usd(-x.d)} (${new Date(x.s.opened_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })})`).join(' · ')}. Add a deduction if the cashier must pay it back.</div>` : ''}
    <div class="list">${list.map(x => `<div class="li"><div class="grow"><b>${esc(x.staff_name)}</b> <span class="tag ${x.kind === 'bonus' ? 'green' : x.kind === 'advance' ? 'gold' : 'red'}">${x.kind}</span><br><span class="mut small">${esc(x.day)}${x.reason ? ' · ' + esc(x.reason) : ''}${x.from_drawer ? ' · from the drawer' : ''} · by ${esc(x.created_by || '')}</span></div><b class="num">${money(x.amount, x.currency)}</b>${slipPaid(x) ? '' : `<button class="btn sm ghost" data-act="tm_del" data-id="${x.id}" aria-label="Remove">✕</button>`}</div>`).join('') || '<p class="empty">Nothing this month.</p>'}</div>`;
}
const slipPaid = x => { const sl = S.all('payroll', p => p.staff_id === x.staff_id && p.period === x.period)[0]; return sl && sl.status === 'paid'; };
acts.tm_new = el => {
  const k = el.dataset.v, staff = M.activeStaff();
  openModal(`${mhead({ advance: 'Advance (money given before payday)', bonus: 'Bonus', deduction: 'Deduction' }[k])}
    <div class="grid2"><label class="f">Staff<select id="sm-s">${staff.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
    <label class="f">Amount<input id="sm-a" type="number" inputmode="decimal" autofocus></label>
    <label class="f">Currency<select id="sm-c"><option value="USD">US$</option><option value="LRD">L$</option></select></label>
    <label class="f">Date<input id="sm-d" type="date" value="${new Date().toISOString().slice(0, 10)}"></label></div>
    <label class="f">Reason${k === 'deduction' ? '' : ' (optional)'}<input id="sm-r" placeholder="${k === 'deduction' ? 'Broken glasses, till shortage…' : ''}"></label>
    ${k === 'advance' ? '<label class="tgl"><input type="checkbox" id="sm-dr"><span><b>Taken from the cash drawer</b><br><span class="mut small">Also written as an expense today so the cash count stays right.</span></span></label>' : ''}
    <button class="btn pri block" data-act="tm_save" data-v="${k}">Save</button>`);
};
acts.tm_save = async el => {
  const k = el.dataset.v, s = S.get('staff', $('#sm-s').value), a = parseFloat($('#sm-a').value), cur = $('#sm-c').value, d = $('#sm-d').value, r = $('#sm-r').value.trim();
  if (!s || !(a > 0)) return toast('Choose the person and the amount');
  if (k === 'deduction' && !r) return toast('Write the reason');
  const p = d.slice(0, 7), sl = S.all('payroll', x => x.staff_id === s.id && x.period === p && x.status === 'paid')[0];
  if (sl) return toast(monthName(p) + ' is already paid for ' + s.name + '. Use next month.');
  if (!M.isMgr(A.user)) { const ok = await approve(`${k} of ${money(a, cur)} for ${s.name}`); if (!ok) return; }
  const fd = k === 'advance' && $('#sm-dr') && $('#sm-dr').checked;
  S.save('staff_money', { staff_id: s.id, staff_name: s.name, kind: k, amount: a, currency: cur, day: d, period: p, reason: r || null, from_drawer: fd });
  if (fd) S.save('expenses', { day: M.today(), description: 'Salary advance: ' + s.name, amount: a, currency: cur, taken_by: s.name, given_by: A.user.name, shift_id: shiftId() });
  M.log('Staff ' + k, `${s.name} · ${money(a, cur)}${r ? ' · ' + r : ''}`);
  closeModal(); period = p; render();
};
acts.tm_del = async el => {
  const x = S.get('staff_money', el.dataset.id);
  if (!(await ask('Remove this ' + x.kind + '?', esc(x.staff_name) + ' · ' + money(x.amount, x.currency), 'Remove', true))) return;
  S.remove('staff_money', x); M.log('Removed staff ' + x.kind, x.staff_name + ' · ' + money(x.amount, x.currency)); render();
};

// ---------------- rota ----------------
const monday = d => { const x = new Date(d + 'T12:00:00'), w = (x.getDay() + 6) % 7; x.setDate(x.getDate() - w); return x.toISOString().slice(0, 10); };
const addD = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const weekDays = w => [...Array(7)].map((_, i) => addD(w, i));
const fmtDay = d => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
const cellOf = (sid, d) => S.all('rota', r => r.staff_id === sid && r.day === d)[0] || null;
const rotaStaff = () => M.activeStaff().filter(s => !M.isEventRole(s.role) || s.unit !== 'Bailey Caters');
function vRota() {
  week = week || monday(new Date().toISOString().slice(0, 10));
  const D = weekDays(week), staff = rotaStaff();
  return `<div class="row" style="margin-bottom:12px;flex-wrap:wrap"><button class="btn" style="flex:none" data-act="ro_w" data-v="-7">‹</button><b style="flex:none;font-size:17px">Week of ${fmtDay(D[0])} – ${fmtDay(D[6])}</b><button class="btn" style="flex:none" data-act="ro_w" data-v="7">›</button><span></span>
    <button class="btn" style="flex:none" data-act="ro_copy">Copy last week</button><button class="btn" style="flex:none" data-act="ro_pdf">🖨 Print</button><button class="btn go" style="flex:none" data-act="ro_send">💬 Send to staff</button></div>
    <div class="card tbl-scroll"><table class="rota"><thead><tr><th>Staff</th>${D.map(d => `<th>${fmtDay(d)}</th>`).join('')}</tr></thead><tbody>
    ${staff.map(s => `<tr><td><b>${esc(s.name)}</b><br><span class="mut small">${esc(M.ROLES[s.role])}</span></td>${D.map(d => { const c = cellOf(s.id, d); return `<td><button class="cell${c ? ' on' : ''}" data-act="ro_cell" data-s="${s.id}" data-d="${d}">${c ? esc(c.start_time + '–' + c.end_time) + (c.job ? '<br><span style="font-weight:600">' + esc(c.job) + '</span>' : '') : 'off'}</button></td>`; }).join('')}</tr>`).join('') || '<tr><td colspan="8" class="mut">No staff yet.</td></tr>'}
    </tbody></table></div><p class="mut small">Tap a box to set the hours. Empty boxes are days off.</p>`;
}
acts.ro_w = el => { week = addD(week, Number(el.dataset.v)); render(); };
acts.ro_cell = el => {
  const s = S.get('staff', el.dataset.s), d = el.dataset.d, c = cellOf(s.id, d), last = S.all('rota', r => r.staff_id === s.id).sort((a, b) => b.day.localeCompare(a.day))[0];
  openModal(`${mhead(esc(s.name) + ' · ' + fmtDay(d))}<div class="chips" style="flex-wrap:wrap;margin-bottom:12px">${[['08:00', '16:00', 'Morning'], ['10:00', '18:00', 'Day'], ['16:00', '00:00', 'Evening'], ['18:00', '02:00', 'Night']].map(([a, b, l]) => `<button class="chip" data-act="ro_pre" data-a="${a}" data-b="${b}">${l} ${a}–${b}</button>`).join('')}</div>
    <div class="grid2"><label class="f">Starts<input id="ro-a" type="time" value="${esc(c ? c.start_time : last ? last.start_time : s.shift_start || '10:00')}"></label><label class="f">Ends<input id="ro-b" type="time" value="${esc(c ? c.end_time : last ? last.end_time : '18:00')}"></label></div>
    <label class="f">Job / place (optional)<input id="ro-j" value="${esc(c ? c.job || '' : '')}" placeholder="Bar, kitchen, front till, Bailey event…"></label>
    <div class="row"><button class="btn pri" data-act="ro_save" data-s="${s.id}" data-d="${d}">Save</button>${c ? `<button class="btn" data-act="ro_off" data-s="${s.id}" data-d="${d}">Day off</button>` : ''}</div>`);
};
acts.ro_pre = el => { $('#ro-a').value = el.dataset.a; $('#ro-b').value = el.dataset.b; };
acts.ro_save = el => {
  const s = S.get('staff', el.dataset.s), d = el.dataset.d, a = $('#ro-a').value, b = $('#ro-b').value;
  if (!a || !b) return toast('Set the hours');
  S.save('rota', Object.assign(cellOf(s.id, d) || { staff_id: s.id, day: d }, { staff_name: s.name, start_time: a, end_time: b, job: $('#ro-j').value.trim() || null }));
  closeModal(); render();
};
acts.ro_off = el => { const c = cellOf(el.dataset.s, el.dataset.d); if (c) S.remove('rota', c); closeModal(); render(); };
acts.ro_copy = async () => {
  const prev = weekDays(addD(week, -7)), D = weekDays(week);
  const src = S.all('rota', r => prev.includes(r.day));
  if (!src.length) return toast('Last week is empty');
  if (S.all('rota', r => D.includes(r.day)).length && !(await ask('Replace this week?', 'This week already has shifts. Copy last week over it?', 'Copy'))) return;
  for (const r of S.all('rota', r => D.includes(r.day))) S.remove('rota', r);
  for (const r of src) S.save('rota', { staff_id: r.staff_id, staff_name: r.staff_name, day: addD(r.day, 7), start_time: r.start_time, end_time: r.end_time, job: r.job });
  M.log('Copied the rota', 'week of ' + week); render();
};
const weekText = (s, D) => `*${M.bizName()}* — your shifts, week of ${fmtDay(D[0])}\n\n` + D.map(d => { const c = cellOf(s.id, d); return `${fmtDay(d)}: ${c ? c.start_time + '–' + c.end_time + (c.job ? ' (' + c.job + ')' : '') : 'off'}`; }).join('\n') + '\n\nPlease be on time. Thank you! 🙏';
acts.ro_send = () => {
  const D = weekDays(week), staff = rotaStaff().filter(s => D.some(d => cellOf(s.id, d)));
  openModal(`${mhead('Send the rota')}<p class="mut" style="margin-top:0">Each button opens WhatsApp with that person's shifts for the week.</p>
    <div class="list">${staff.map(s => `<div class="li"><div class="grow"><b>${esc(s.name)}</b><br><span class="mut small">${D.filter(d => cellOf(s.id, d)).length} shift(s) · ${esc(s.phone || 'no phone')}</span></div>${s.phone ? `<button class="btn sm go" data-act="ro_wa" data-id="${s.id}">💬 Send</button>` : '<span class="mut small">add phone</span>'}</div>`).join('') || '<p class="mut">Nobody has shifts this week.</p>'}</div>`, { wide: true });
};
acts.ro_wa = el => {
  const s = S.get('staff', el.dataset.id);
  window.open('https://wa.me/' + waNumber(s.phone) + '?text=' + encodeURIComponent(weekText(s, weekDays(week))), '_blank', 'noopener');
  el.textContent = '✓ Sent'; el.classList.remove('go');
};
acts.ro_pdf = async () => {
  const D = weekDays(week), staff = rotaStaff();
  const P = await K.newDoc('cg', 'Staff rota', [['Week of', fmtDay(D[0]) + ' – ' + fmtDay(D[6])]]);
  K.table(P, [{ h: 'Staff', w: 34 }, ...D.map(d => ({ h: fmtDay(d), w: 21, a: 'center' }))],
    staff.map(s => [s.name, ...D.map(d => { const c = cellOf(s.id, d); return c ? c.start_time + '-' + c.end_time + (c.job ? '\n' + c.job : '') : 'off'; })]));
  K.finish(P);
  await saveBlob(P.output('blob'), 'Rota ' + week + '.pdf', 'application/pdf');
};

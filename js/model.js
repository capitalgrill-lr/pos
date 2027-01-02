// Business rules: settings, exchange rate, order totals, staff PINs, logging, attendance.
import * as S from './store.js';
import { sha256, randomSalt, dayKey, nowIso, pad, stableId } from './util.js';
import { season } from './season.js';

export const ROLES = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier', server: 'Server', kitchen: 'Kitchen', bar: 'Bar', event_lead: 'Event supervisor', event: 'Event staff' };
export const UNITS = ['Capital Grill', 'Bailey Caters'];
export const isEventRole = r => r === 'event' || r === 'event_lead';
// The two businesses that issue documents. Bailey Caters is Capital Grill's catering and events business.
export function brand(key) {
  const s = settings();
  if (key === 'bailey') {
    const b = { ...BAILEY, ...(s.bailey || {}) };
    for (const k of ['address', 'om', 'momo', 'bank', 'tin']) if (!b[k]) b[k] = s[k];
    return { key: 'bailey', logo: 'img/bailey.jpg', color: [184, 146, 42], dark: [17, 20, 32], ...b };
  }
  return { key: 'cg', name: bizName(), tagline: 'Restaurant · Bar · Lodge', logo: 'img/logo.jpg', color: [207, 58, 34], dark: [18, 14, 13],
    address: s.address, phone: s.phone, email: s.email, om: s.om, momo: s.momo, bank: s.bank, tin: s.tin };
}
export const BAILEY = { name: 'Bailey Caters', tagline: 'Great Food · Good People', phone: '', email: '', address: '', om: '', momo: '', bank: '', tin: '',
  terms_quote: 'Prices valid until the date above. A deposit confirms your event date.', terms_proforma: 'Please pay the deposit to confirm the booking. The balance is due before the event.' };
export const AREAS = ['Food', 'Drinks', 'Rooms'];
export const PLACES = ['Restaurant', 'Bar', 'Lodge'];
// Can check the money (read-only): owner, managers, and anyone the owner allows (e.g. a supervisor).
export const canAudit = s => !!s && (s.role === 'owner' || s.role === 'manager' || s.can_audit === true);
export const isMgr = s => !!s && (s.role === 'owner' || s.role === 'manager');
export const isOwner = s => !!s && s.role === 'owner';
export const hasOwner = () => S.all('staff', x => x.role === 'owner' && x.active !== false).length > 0;
// Owner-only things. Until an owner is set, managers keep them so nothing gets locked away.
export const ownerOK = s => isOwner(s) || (isMgr(s) && !hasOwner());

// Points and "on account" sales are not money received. Account sales are paid later (Money → Accounts).
// A shift result a manager marked as not counted (e.g. a shift that was left open for days).
export const shiftCounts = s => !/^\[Not counted/.test(s.note || '');
export const isMoney = p => p.method !== 'Loyalty points' && p.method !== 'Account' && p.method !== 'Deposit';

// Time specials and happy hour: { price, from: '16:00', to: '19:00', days: [0..6] } (empty days = every day).
export function specialNow(m, d = new Date()) {
  const sp = m && m.special; if (!sp || sp.price == null || sp.price === '') return null;
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  if (hm < (sp.from || '00:00') || hm > (sp.to || '23:59')) return null;
  if (sp.days && sp.days.length && !sp.days.includes(d.getDay())) return null;
  return Number(sp.price);
}
export const priceNow = m => { const p = specialNow(m); return p == null ? Number(m.price) : p; };
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DEFAULTS = {
  pts: 5,
  address: 'RIA Highway, Old Highway Gas Station, Gbengbar Town (Skye Petroleum)',
  phone: '', email: 'info.capitalgrilloffice@gmail.com', tin: '',
  om: '2339446', momo: '0881517889', bank: '',
  rate: 160, service: 0, tax: 0, dayEnd: 5,
  footer: 'Thank you! Come again.',
};
export const settings = () => ({ ...DEFAULTS, ...((S.meta.business || {}).settings || {}) });
export const POWERED = 'Powered by Laala Biz Solution';
export const seasonNow = () => season(settings().season);
export const bizName = () => (S.meta.business || {}).name || 'Capital Grill';

// Today's exchange rate: the newest rate entered, or the business default.
export function rate() {
  const r = S.all('rates').sort((a, b) => (b.day + b.updated_at).localeCompare(a.day + a.updated_at))[0];
  return r ? Number(r.rate) : Number(settings().rate) || 160;
}
export function setRate(v) {
  const day = dayKey(Date.now(), settings().dayEnd);
  const ex = S.all('rates', r => r.day === day)[0];
  S.save('rates', Object.assign(ex || { id: stableId(((S.meta.business || {}).id || '') + ':rate:' + day), day }, { rate: Number(v) }));
}
export const today = () => dayKey(Date.now(), settings().dayEnd);

// ---------- order totals ----------
export const lineTotal = l => (Number(l.qty) || 0) * (Number(l.price) || 0);
export function orderLines(orderId) {
  return S.all('order_items', l => l.order_id === orderId).sort((a, b) => a.created_at.localeCompare(b.created_at));
}
// All prices are in US$ or L$. Totals are kept exactly, and shown in both currencies.
export function totals(order, lines, r = rate()) {
  let U = 0, L = 0;
  for (const l of lines) { if (l.void) continue; if (l.currency === 'LRD') L += lineTotal(l); else U += lineTotal(l); }
  const sub = U + L / r;
  const disc = sub * (Number(order.discount_pct) || 0) / 100;
  const base = sub - disc;
  const svc = base * (Number(order.service_pct) || 0) / 100;
  const tax = base * (Number(order.tax_pct) || 0) / 100;
  const exact = base + svc + tax;
  return { sub, disc, svc, tax, exact, usd: Math.round(exact * 100) / 100, lrd: Math.round(exact * r), onlyLrd: L > 0 && U === 0, rate: r };
}
export function refreshTotals(order) {
  const t = totals(order, orderLines(order.id));
  order.total_usd = t.usd; order.total_lrd = t.lrd; order.rate = t.rate;
  S.save('orders', order);
  return t;
}
export const paymentsFor = orderId => S.all('payments', p => p.order_id === orderId && !p.void);
// How much of a payment counts towards the bill, in US$.
export const payUsd = p => p.currency === 'LRD' ? Number(p.amount) / Number(p.rate || rate()) : Number(p.amount);

export function nextNumber(prefix = '') {
  const code = (S.meta.device || {}).code || 'A';
  const k = 'seq_' + prefix;
  const n = (S.meta[k] || 1000) + 1;
  S.setMeta(k, n);
  return prefix ? prefix + '-' + code + n : code + '-' + n;
}

// ---------- staff ----------
export async function makePin(pin) { const salt = randomSalt(); return { pin_salt: salt, pin_hash: await sha256(salt + ':' + pin) }; }
export async function checkPin(staff, pin) { return !!staff.pin_hash && (await sha256(staff.pin_salt + ':' + pin)) === staff.pin_hash; }
export async function findManagerByPin(pin) {
  for (const s of S.all('staff', x => x.active !== false && isMgr(x))) if (await checkPin(s, pin)) return s;
  return null;
}
export const activeStaff = () => S.all('staff', s => s.active !== false).sort((a, b) => a.name.localeCompare(b.name));
// People who can sign in on a till (event staff without a PIN cannot).
export const loginStaff = () => activeStaff().filter(s => s.pin_hash);

export function log(action, detail) {
  S.save('activity_log', { at: nowIso(), staff_name: S.ctx.actor || '', action, detail: detail || '' });
}
export const openShift = staffId => S.all('attendance', a => a.staff_id === staffId && !a.clock_out)[0] || null;
export function clockIn(st, by) {
  if (openShift(st.id)) return;
  S.save('attendance', { staff_id: st.id, staff_name: st.name, clock_in: nowIso(), in_by: by || st.name });
  S.save('activity_log', { at: nowIso(), staff_name: st.name, action: 'Clocked in', detail: by && by !== st.name ? 'by ' + by : '' });
}
export function clockOut(st, by) {
  const a = openShift(st.id); if (!a) return;
  a.clock_out = nowIso(); a.out_by = by || st.name; S.save('attendance', a);
  const h = (new Date(a.clock_out) - new Date(a.clock_in)) / 3600000;
  S.save('activity_log', { at: nowIso(), staff_name: st.name, action: 'Clocked out', detail: (by && by !== st.name ? 'by ' + by + ' · ' : '') + h.toFixed(1) + ' hours' });
}

// ---------- receipt text (32 characters wide, for receipt printers) ----------
export function receiptText(order, lines, pays, opts = {}) {
  const st = settings(), W = 32, line = '-'.repeat(W);
  // Centre a line; longer text is wrapped onto more lines so nothing runs off the paper.
  const c = x => { x = String(x || '').trim(); if (!x) return ''; const out = []; let cur = '';
    for (const w of x.split(/\s+/)) { if (cur && (cur + ' ' + w).length > W) { out.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; while (cur.length > W) { out.push(cur.slice(0, W)); cur = cur.slice(W); } }
    if (cur) out.push(cur); return out.map(l => ' '.repeat(Math.max(0, Math.floor((W - l.length) / 2))) + l).join('\n'); };
  const r = (l, v) => { l = String(l); v = String(v); return l.length + v.length + 1 > W ? l + '\n' + v.padStart(W) : l + ' '.repeat(W - l.length - v.length) + v; };
  const m = (v, cur) => (v < 0 ? '-' : '') + (cur === 'LRD' ? 'L$' + Math.abs(Math.round(v)).toLocaleString('en-US') : '$' + Math.abs(Number(v)).toFixed(2));
  const t = totals(order, lines, order.rate || rate());
  const o = [...(window.__DEMO__ ? [c('*** TRAINING DEMO ***'), c('NOT A REAL RECEIPT')] : []), c(bizName().toUpperCase()), c('Restaurant & Lodge')];
  (st.address || '').match(/.{1,32}(\s|$)/g)?.forEach(x => o.push(c(x.trim())));
  if (st.phone) o.push(c('Tel ' + st.phone));
  o.push(line, c(opts.bill ? 'BILL - NOT PAID' : order.status === 'void' ? '*** VOIDED ***' : 'RECEIPT ' + order.number));
  o.push(c(new Date(order.closed_at || Date.now()).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })));
  if (order.table_label) o.push('Table: ' + order.table_label);
  if (order.server_name) o.push('Server: ' + order.server_name);
  if (opts.cashier) o.push('Cashier: ' + opts.cashier);
  o.push(line);
  for (const l of lines) if (!l.void) o.push(r(l.qty + ' x ' + l.name, m(lineTotal(l), l.currency)));
  o.push(line, r('Subtotal', m(t.sub, 'USD')));
  if (t.disc) o.push(r('Discount ' + order.discount_pct + '%', '-' + m(t.disc, 'USD')));
  if (t.svc) o.push(r('Service ' + order.service_pct + '%', m(t.svc, 'USD')));
  if (t.tax) o.push(r('Tax ' + order.tax_pct + '%', m(t.tax, 'USD')));
  o.push(r('TOTAL', m(t.usd, 'USD')), r('', m(t.lrd, 'LRD')), r('Rate', 'L$' + t.rate + ' = $1'));
  if (!opts.bill && pays && pays.length) {
    o.push(line);
    for (const p of pays) {
      if (p.amount < 0) { o.push(r(p.ref === 'Sent back' ? 'Sent back (' + p.method + ')' : 'Change given', m(-p.amount, p.currency))); continue; }
      o.push(r(p.method === 'Cash' ? (p.currency === 'LRD' ? 'Cash L$' : 'Cash US$') + (p.tendered != null ? ' given' : '') : p.method, m(p.amount, p.currency)));
      if (p.ref) o.push(r('  Ref', p.ref));
      if (p.change) o.push(r('  Cash given', m(p.tendered, p.currency)), r('  Change', m(p.change, p.currency)));
    }
  }
  if (opts.bill) {
    o.push(line, 'Pay by Orange Money', '  Merchant code ' + st.om, '  L$ *144*253#  US$ *144*164#', 'Pay by MTN MoMo', '  Merchant no. ' + st.momo, '  Dial *156*3#');
  }
  { const se = seasonNow(); if (se) o.push(line, c(se.line)); }
  o.push(line, c(st.footer || ''), '', c(POWERED));
  return o.join('\n');
}
export const pad2 = pad;

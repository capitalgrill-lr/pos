// Bring over data from the old Capital Grill POS (the "Download backup" .json file).
// Every old record gets a fixed id, so importing the same file twice does not double anything.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, toast, stableId, dayKey } from '../util.js';
import { A, acts, inputs, render } from '../ui.js';
import { findOrCreate } from './customers.js';
import { ROOM_TYPES } from './rooms.js';
import { ensureStaffNo } from './idcard.js';

let data = null, result = '';
const iso = t => new Date(typeof t === 'number' ? t : t || Date.now()).toISOString();
const sid = (k, v) => stableId(((S.meta.business || {}).id || '') + ':old:' + k + ':' + v);
const METHOD = m => ({ 'Cash USD': ['Cash', 'USD'], 'Cash LRD': ['Cash', 'LRD'] }[m] || [m || 'Cash', null]);

export function importPanel() {
  if (A.user.role !== 'owner' && A.user.role !== 'manager') return '<p class="mut">Only the owner or a manager can import.</p>';
  const c = data ? counts(data) : null;
  return `<div class="card" style="max-width:760px"><h2>Bring over the old data</h2>
    <p class="mut small">In the old app: Settings → Backup → <b>Download backup</b>. Then choose that file here. A backup from this new app (Settings → Business → Download backup) can also be restored here. You can import the backup from the old till and from the old phone app; nothing is counted twice.</p>
    <label class="btn" style="display:inline-flex;margin:6px 0 12px">Choose backup file<input type="file" accept=".json,application/json" data-in="im_file" style="display:none"></label>
    ${c ? `<div class="info"><b>Found in this file:</b><br>${c.map(([k, n]) => `${n} ${k}`).join(' · ')}</div>
      <button class="btn go block lg" data-act="im_go">Import now</button>` : ''}
    ${result ? `<div class="info" style="margin-top:12px">${result}</div>` : ''}
    <p class="mut small" style="margin-top:12px">Imported sales show in the dashboard and reports on their real dates. Old unpaid bills appear in Bills. Old staff get their old PIN.</p></div>`;
}
function counts(d) {
  if (d.app === 'cgpos2') return Object.entries(d.tables).map(([t, L]) => [t.replace('_', ' '), L.length]).filter(x => x[1]);
  return [['sales', (d.sales || []).filter(s => !s.doc).length], ['unpaid bills', (d.tabs || []).length], ['quotations & invoices', (d.docs || []).length], ['expenses', (d.exp || []).length],
    ['cash counts', Object.keys(d.cash || {}).length], ['rooms', (d.rooms || []).length], ['room stays', (d.stays || []).length], ['staff', (d.staff || []).length],
    ['clock-ins', (d.att || []).length], ['activity records', (d.log || []).length]].filter(x => x[1]);
}
inputs.im_file = el => {
  const f = el.files && el.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try { const d = JSON.parse(r.result); if (!d || !(Array.isArray(d.sales) || (d.app === 'cgpos2' && d.tables))) throw new Error(); data = d; result = ''; render(); }
    catch (e) { toast('That is not a backup file from the old app'); }
  };
  r.readAsText(f);
};

acts.im_go = async () => {
  const d = data; if (!d) return;
  if (d.app === 'cgpos2') {   // a backup from this app: put back anything that is missing
    let added = 0, had = 0;
    const byName = ['staff', 'devices', 'categories', 'menu_items', 'floor_tables', 'rooms', 'stock_items'];   // don't double these if they were set up again
    const map = {};   // old id -> id already here (same name), so links still work
    for (const [t, rows] of Object.entries(d.tables)) for (const r of rows) {
      if (S.raw(t, r.id)) { had++; continue; }
      const same = byName.includes(t) && !r.deleted && S.all(t, x => String(x.name).toLowerCase() === String(r.name).toLowerCase() && (t !== 'menu_items' || x.area === r.area))[0];
      if (same) { map[r.id] = same.id; had++; continue; }
      for (const k of ['category_id', 'stock_item_id', 'table_id', 'room_id', 'staff_id', 'item_id']) if (r[k] && map[r[k]]) r[k] = map[r[k]];
      delete r.business_id; S.save(t, r); added++;
    }
    M.log('Restored from a backup', added + ' records from ' + (d.exported_at || '').slice(0, 10));
    result = `Restored <b>${added}</b> records from the backup of ${esc((d.exported_at || '').slice(0, 10))}${had ? ` (${had} were already here)` : ''}.`;
    data = null; render(); return;
  }
  const n = { sales: 0, bills: 0, docs: 0, exp: 0, skip: 0 };
  const put = (t, row) => { if (S.raw(t, row.id)) { n.skip++; return false; } S.save(t, row); return true; };
  const rate = Number((d.settings || {}).rate) || M.rate();
  const line = (orderId, it, i) => ({ id: sid('line', orderId + ':' + i), order_id: orderId, name: it.n || 'Item', qty: Number(it.q) || 1, price: Number(it.p) || 0, currency: it.cur === 'LRD' ? 'LRD' : 'USD', area: it.a || 'Food', station: 'none', options: [], sent_qty: Number(it.q) || 1, void: false });
  // ----- staff -----
  const staffId = {};
  for (const s of d.staff || []) {
    const ex = S.all('staff', x => x.name.toLowerCase() === String(s.name || '').toLowerCase())[0];
    if (ex) { staffId[s.id] = ex.id; continue; }
    const row = { id: sid('staff', s.id), name: s.name, role: s.role === 'admin' ? 'manager' : (M.ROLES[s.role] ? s.role : 'server'), active: true, shift_start: s.shift || null };
    if (/^\d{4,6}$/.test(String(s.pin || ''))) Object.assign(row, await M.makePin(String(s.pin)));
    ensureStaffNo(row);
    if (put('staff', row)) staffId[s.id] = row.id;
  }
  // ----- sales (paid and voided) -----
  for (const s of d.sales || []) {
    if (s.doc) continue;                        // catering payments come in with their invoice below
    const id = sid('sale', s.no + ':' + s.t);
    if (S.raw('orders', id)) { n.skip++; continue; }
    const r = Number(s.rate) || rate, sub = Number(s.sub) || 0, base = sub - (Number(s.d) || 0);
    S.save('orders', { id, number: 'OLD-' + s.no, status: s.void ? 'void' : 'paid', table_label: s.table || '', server_name: s.server || '', place: s.place || 'Restaurant',
      discount_pct: Number(s.disc) || 0, service_pct: base ? Math.round((Number(s.svc) || 0) / base * 1000) / 10 : 0, tax_pct: base ? Math.round((Number(s.tax) || 0) / base * 1000) / 10 : 0,
      rate: r, total_usd: Number(s.total) || 0, total_lrd: Number(s.totalL) || Math.round((Number(s.total) || 0) * r), opened_at: iso(s.t), closed_at: iso(s.t), void_reason: s.voidReason || s.vr || null, old: true });
    (s.items || []).forEach((it, i) => S.save('order_items', line(id, it, i)));
    const pays = s.method === 'Split' && Array.isArray(s.parts) ? s.parts.map(p => ({ m: p.m, cur: p.cur, amt: p.amt })) :
      [{ m: s.method, cur: s.mmCur || METHOD(s.method)[1] || 'USD', amt: s.mmAmt != null ? s.mmAmt : (METHOD(s.method)[1] || s.mmCur) === 'LRD' ? (Number(s.totalL) || 0) : (Number(s.total) || 0) }];
    pays.forEach((p, i) => {
      const [m, c] = METHOD(p.m);
      S.save('payments', { id: sid('pay', s.no + ':' + s.t + ':' + i), order_id: id, method: m, currency: c || (p.cur === 'LRD' ? 'LRD' : 'USD'), amount: Number(p.amt) || 0,
        tendered: i === 0 && s.tend != null ? Number(s.tend) : null, change: i === 0 && s.change ? Number(s.change) : null, ref: s.ref || null, rate: r, received_by: s.cashier || '', received_at: iso(s.t), receipt_no: 'OLD-' + s.no, void: !!s.void });
    });
    n.sales++;
  }
  // ----- unpaid bills -----
  for (const t of d.tabs || []) {
    const id = sid('tab', t.id);
    if (S.raw('orders', id)) { n.skip++; continue; }
    const o = S.save('orders', { id, number: 'OLD-B' + String(t.id).slice(-4).toUpperCase(), status: 'open', table_label: (t.table || 'Old bill') + (t.old ? '' : ' (old system)'), server_name: t.server || '', place: t.place || 'Restaurant',
      discount_pct: Number(t.disc) || 0, service_pct: 0, tax_pct: 0, rate: M.rate(), total_usd: 0, total_lrd: 0, opened_at: iso(t.t), old: true });
    (t.items || []).forEach((it, i) => S.save('order_items', line(id, it, i)));
    M.refreshTotals(o); n.bills++;
  }
  // ----- quotations, proformas, invoices and their payments -----
  for (const x of d.docs || []) {
    const id = sid('doc', x.id);
    if (S.raw('documents', id)) { n.skip++; continue; }
    const cust = { name: x.cust?.name || '', org: x.cust?.org || '', phone: x.cust?.phone || '', email: x.cust?.email || '', address: x.cust?.addr || '' };
    const c = findOrCreate(cust);
    const doc = S.save('documents', { id, type: ['quote', 'proforma', 'invoice'].includes(x.type) ? x.type : 'invoice', number: x.no || 'OLD-DOC', doc_date: (x.date || iso(x.created)).slice(0, 10), valid_until: x.valid || null, due_date: x.due || null,
      currency: x.cur === 'LRD' ? 'LRD' : 'USD', customer_id: c ? c.id : null, customer: cust, event: { name: x.ev?.kind || '', date: x.ev?.date || '', place: x.ev?.venue || '', guests: x.ev?.guests || '', time: x.ev?.time || '' },
      lines: (x.lines || []).map(l => ({ desc: l.d || '', qty: Number(l.q) || 1, price: Number(l.p) || 0 })), discount_pct: Number(x.disc) || 0, service_pct: Number(x.svc) || 0, tax_pct: Number(x.tax) || 0, deposit_pct: Number(x.dep) || 0,
      notes: x.notes || '', terms: x.terms || '', status: x.status || 'Draft', old: !!x.old });
    (x.pays || []).forEach((p, i) => {
      const sale = (d.sales || []).find(s => s.no === p.sale && s.doc === x.id);
      const [m] = METHOD(p.m);
      S.save('payments', { id: sid('dpay', x.id + ':' + (p.id || i)), document_id: doc.id, method: m, currency: doc.currency, amount: Number(p.amt) || 0, ref: p.ref || null, rate: sale ? Number(sale.rate) || rate : rate,
        received_by: p.by || '', received_at: iso(p.t), receipt_no: p.no || doc.number, void: !!(sale && sale.void), old: !p.t });
    });
    n.docs++;
  }
  // ----- expenses and cash counts -----
  const st = M.settings();
  for (const e of d.exp || []) if (put('expenses', { id: sid('exp', e.id), day: dayKey(e.t, st.dayEnd), description: e.desc || 'Expense', amount: Number(e.amt) || 0, currency: e.cur === 'LRD' ? 'LRD' : 'USD', taken_by: e.to || '', given_by: e.by || '' })) n.exp++;
  for (const [day, c] of Object.entries(d.cash || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const id = stableId(((S.meta.business || {}).id || '') + ':cash:' + day);
    if (!S.raw('cash_counts', id)) S.save('cash_counts', { id, day, float_usd: c.fu ?? null, float_lrd: c.fl ?? null, counted_usd: c.cu ?? null, counted_lrd: c.cl ?? null, counted_by: c.by || '' });
  }
  // ----- rooms and stays -----
  for (const r of d.rooms || []) {
    const name = /room|suite/i.test(String(r.no)) ? String(r.no) : 'Room ' + r.no;
    if (S.all('rooms', x => x.name.toLowerCase() === name.toLowerCase()).length) continue;
    put('rooms', { id: sid('room', r.id), name, type: ROOM_TYPES[r.type] ? r.type : 'AC', active: true });
  }
  for (const s of d.stays || []) {
    const room = S.raw('rooms', sid('room', s.room)) || S.all('rooms', x => x.name.toLowerCase().endsWith(String(s.no).toLowerCase()))[0];
    if (!room) continue;
    put('stays', { id: sid('stay', s.id), room_id: room.id, guest_name: s.guest || 'Guest', phone: s.phone || null, mode: s.mode === 'hour' ? 'hour' : 'day', qty: Number(s.qty) || 1,
      check_in: iso(s.in), check_out_due: iso(s.out), checked_out_at: s.outAt ? iso(s.outAt) : null, order_id: s.tab ? sid('tab', s.tab) : null });
  }
  // ----- attendance and activity -----
  for (const a of d.att || []) put('attendance', { id: sid('att', a.id), staff_id: staffId[a.sid] || sid('staff', a.sid), staff_name: a.name || '', clock_in: iso(a.in), clock_out: a.out ? iso(a.out) : (Date.now() - a.in > 16 * 3600000 ? iso(a.in) : null), in_by: a.inBy || null, out_by: a.outBy || (a.out ? null : 'old system') });
  (d.log || []).forEach((l, i) => put('activity_log', { id: sid('log', l.t + ':' + i), at: iso(l.t), staff_name: l.w || '', action: l.a || '', detail: (l.d || '') + ' (old system)' }));
  M.log('Imported old data', `${n.sales} sales · ${n.bills} unpaid bills · ${n.docs} documents · ${n.exp} expenses`);
  result = `Done. Imported <b>${n.sales}</b> sales, <b>${n.bills}</b> unpaid bills, <b>${n.docs}</b> quotations/invoices and <b>${n.exp}</b> expenses${n.skip ? ` (${n.skip} were already here and were skipped)` : ''}. They upload to the database over the next minutes.`;
  data = null; render();
};

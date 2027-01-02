// TRAINING DEMO: the real app, with a fake business full of fake numbers, so everyone can practise.
// It keeps its own storage on the device (never the real business data) and never connects to the real database.
import * as S from './store.js';
import * as M from './model.js';
import { SEED } from './seed.js';
import { dayKey, stableId } from './util.js';

// ---------- no real database: every call succeeds and nothing leaves the device ----------
(() => {
  const biz = { id: 'demo-biz', name: 'Capital Grill', settings: {} };
  const q = t => { let mode = 'select', rows = null, patch = null; const api = {
    select() { return api; }, gt() { return api; }, order() { return api; }, limit() { return api; }, eq() { return api; }, in() { return api; },
    upsert(r) { mode = 'upsert'; rows = r.map(x => ({ ...x, updated_at: new Date().toISOString() })); return api; },
    update(p) { mode = 'update'; patch = p; return api; },
    then(res, rej) { let data = []; if (mode === 'upsert') data = rows; else if (t === 'businesses') { const b = S.meta.business || biz; if (mode === 'update') Object.assign(b, patch); data = [b]; } return Promise.resolve({ data, error: null }).then(res, rej); } }; return api; };
  window.__MOCK_SB__ = {
    auth: { signInWithPassword: async () => ({ data: { session: { user: { id: 'demo' } } }, error: null }), getSession: async () => ({ data: { session: { user: { id: 'demo' } } } }), signOut: async () => ({}) },
    rpc: async fn => ({ data: fn === 'my_role' ? 'owner' : fn === 'my_business' ? 'demo-biz' : null, error: null }),
    from: t => q(t), channel: () => ({ on() { return this; }, subscribe() { return this; } }),
  };
})();

const PINS = [
  ['Olivia Owner', 'owner', '1111', 'Capital Grill'], ['Mark Manager', 'manager', '2222', 'Capital Grill'], ['Cathy Cashier', 'cashier', '3333', 'Capital Grill'],
  ['Sam Server', 'server', '4444', 'Capital Grill'], ['Kofi Kitchen', 'kitchen', '5555', 'Capital Grill'], ['Ben Bar', 'bar', '6666', 'Capital Grill'],
  ['Esther Events', 'event_lead', '7777', 'Bailey Caters'], ['Eric Event Staff', 'event', '8888', 'Bailey Caters'], ['Abel Supervisor', 'event_lead', '9999', 'Bailey Caters'],
];
window.__demoPins = () => {
  const box = document.getElementById('modal');
  box.innerHTML = `<div class="ov" onclick="if(event.target===this)this.remove()"><div class="box"><div class="mh"><h2>Training PINs</h2><button class="btn sm ghost" onclick="this.closest('.ov').remove()">Close</button></div>
    <p class="mut small" style="margin-top:0">Log in as any role to see what that person sees. All fake.</p><table><tbody>${PINS.map(([n, r, p]) => `<tr><td><b>${n}</b><br><span class="mut small">${M.ROLES[r]}${n === 'Abel Supervisor' ? ' · can check the money' : ''}</span></td><td class="n" style="font-size:20px;font-weight:800;letter-spacing:2px">${p}</td></tr>`).join('')}</tbody></table>
    <p class="mut small">Manager approvals (cancel, discount) use a manager or owner PIN: 2222 or 1111.</p></div></div>`;
};
window.__demoReset = async () => {
  if (!confirm('Start the training demo again with fresh fake numbers? Everything done in the demo is removed (the real business is not touched).')) return;
  for (const k of Object.keys(localStorage)) if (k.startsWith('demo:')) localStorage.removeItem(k.slice(5));
  await new Promise(r => { const q = indexedDB.deleteDatabase('cgpos-demo'); q.onsuccess = q.onerror = q.onblocked = () => r(); });
  location.reload();
};

// ---------- fake business ----------
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const pick = a => a[Math.floor(rnd() * a.length)];
// days are business days (the day ends at 5 AM), so the demo looks right at any hour
const ago = mins => new Date(Date.now() - mins * 60000).toISOString();
const at = (daysAgo, h, m = 0) => { if (daysAgo === 0 && h != null && new Date().getHours() < h && h !== 20) return ago(30 + rnd() * 90); const d = new Date(Date.now() - 5 * 3600e3); d.setDate(d.getDate() - daysAgo); d.setHours(h, m, Math.floor(rnd() * 59), 0); return d.toISOString(); };

async function build() {
  const RATE = 160;
  const settings = { ...M.DEFAULTS, address: 'Demo Street, Paynesville (TRAINING)', phone: '0770 000 000', email: 'demo@example.com', om: '0000 111', momo: '0880 000 000', owner_wa: '0770 000 001', footer: 'Thank you! Come again.', rate: RATE, require_shift: true };
  await S.setMeta('account', { email: 'demo@example.com', role: 'owner' });
  await S.setMeta('business', { id: 'demo-biz', name: 'Capital Grill', settings });
  await S.setMeta('device', { id: 'demo-dev-a', name: 'Front till (demo)', code: 'A' });
  S.save('devices', { id: 'demo-dev-a', name: 'Front till (demo)', code: 'A', last_seen: new Date().toISOString() });
  S.save('devices', { id: 'demo-dev-b', name: 'Bar tablet (demo)', code: 'B', last_seen: at(0, 18) });
  for (let d = 8; d >= 0; d--) S.save('rates', { id: stableId('demo:rate:' + dayKey(at(d, 12), 5)), day: dayKey(at(d, 12), 5), rate: RATE });

  // staff
  const staff = {};
  for (const [i, [name, role, pin, unit]] of PINS.entries()) staff[role + (name === 'Abel Supervisor' ? '2' : '')] = S.save('staff', { name, role, active: true, unit, staff_no: 'CG-' + String(i + 1).padStart(4, '0'), phone: '0770 000 0' + (10 + i), pay_rate: [0, 15, 8, 6, 7, 7, 12, 5, 10][i], pay_unit: 'day', shift_start: '12:00', can_audit: name === 'Abel Supervisor', ...(await M.makePin(pin)) });

  // menu and tables
  const catIds = SEED.categories.map(c => S.save('categories', { name: c.name, area: c.area, sort: c.sort }).id);
  const items = SEED.items.map(it => S.save('menu_items', { name: it.name, category_id: catIds[it.cat], area: it.area, station: it.station, price: it.price, currency: it.currency, sort: it.sort, active: true, options: [], online: true, recipe: [] }));
  const tables = SEED.tables.concat([{ name: 'T9', area: 'Restaurant', seats: 4 }, { name: 'T10', area: 'Restaurant', seats: 6 }]).map((t, i) => S.save('floor_tables', { name: t.name, area: t.area, seats: t.seats, x: i, y: 0, w: 10, h: 10, shape: 'square' }));
  const I = n => items.find(x => x.name === n);
  const food = items.filter(x => x.area === 'Food' && x.price >= 8), sides = items.filter(x => x.area === 'Food' && x.price < 8), drinks = items.filter(x => x.area === 'Drinks' && x.currency === 'LRD');

  // suppliers and stock (drinks linked, so stock goes down by itself when sold)
  const sup1 = S.save('suppliers', { name: 'Demo Beverages Ltd', phone: '0770 000 101', notes: 'Beer, soft drinks, water' });
  const sup2 = S.save('suppliers', { name: 'Demo Fish & Meat Market', phone: '0770 000 102', notes: 'Fish, chicken, goat' });
  const stock = {};
  for (const [n, unit, lvl, cost, open, sup, menu] of [['Stout bottle', 'bottle', 24, 1.1, 96, sup1, 'Stout'], ['S/Beer bottle', 'bottle', 24, 0.8, 120, sup1, 'S/Beer'], ['Heineken bottle', 'bottle', 12, 1.6, 48, sup1, 'Heineken'],
    ['Coke can', 'can', 24, 0.6, 30, sup1, 'Coke'], ['Water bottle', 'bottle', 24, 0.3, 60, sup1, 'Water'], ['Malta bottle', 'bottle', 12, 0.9, 20, sup1, 'Malta'],
    ['Fish (whole)', 'kg', 5, 6, 14, sup2, null], ['Chicken', 'kg', 5, 4, 12, sup2, null], ['Charcoal', 'bag', 2, 5, 4, null, null]]) {
    const s = S.save('stock_items', { name: n, unit, reorder_level: lvl, cost, cost_currency: 'USD', supplier_id: sup ? sup.id : null, active: true });
    stock[n] = s;
    S.save('stock_moves', { stock_item_id: s.id, kind: 'count', qty: open, ref: 'Opening stock (demo)', by_name: 'Olivia Owner', at: at(9, 10) });
    if (menu) { const mi = I(menu); mi.stock_item_id = s.id; mi.stock_per_sale = 1; S.save('menu_items', mi); }
  }
  // grilled fish uses fish from stock (a recipe), so food cost shows
  for (const n of ['Grilled Fish $20', 'Grilled Fish $25']) { const mi = I(n); mi.recipe = [{ stock_item_id: stock['Fish (whole)'].id, qty: n.includes('20') ? 0.8 : 1 }]; S.save('menu_items', mi); }

  // customers and Rewards Club
  const custs = [['Mr. James Demo', '0770 000 201', true, 340], ['Mrs. Grace Sample', '0770 000 202', true, 120], ['Peter Test', '0770 000 203', false, 0], ['Demo NGO Ltd', '0770 000 204', false, 0], ['Musu Example', '0770 000 205', true, 60], ['Hotel Guest Demo', '0770 000 206', false, 0]]
    .map(([name, phone, club, points], i) => S.save('customers', { name, phone, points, club, joined_at: club ? at(20 - i, 15) : null, code: club ? 'DEMO' + (i + 1) : null, consent: club, source: 'demo', credit_limit: name.includes('NGO') ? 300 : null, org: name.includes('NGO') ? 'Demo NGO Ltd' : null }));
  S.save('rewards', { customer_id: custs[0].id, code: 'TRY123', kind: 'welcome', title: 'Welcome gift', offer: 'free_item', value: 3, valid_from: dayKey(at(3, 12), 5), valid_until: dayKey(at(-20, 12), 5), status: 'active' });

  const servers = [staff.server, staff.cashier];
  const cashier = staff.cashier;
  let num = 1000;
  const pays = [];
  function bill({ daysAgo, h, lines, place, table, paidWith, server = pick(servers), discount = 0, open = false, custId = null, channel = 'pos' }) {
    const opened = daysAgo === 0 ? ago(80 + rnd() * 120) : at(daysAgo, h, Math.floor(rnd() * 50)), closed = daysAgo === 0 ? ago(10 + rnd() * 60) : new Date(new Date(opened).getTime() + (25 + rnd() * 60) * 60000).toISOString();
    const o = S.save('orders', { number: 'A-' + (++num), status: 'open', table_id: table ? table.id : null, table_label: table ? table.name : place, place: table ? table.area : 'Restaurant', server_id: server.id, server_name: server.name,
      guests: 1 + Math.floor(rnd() * 4), discount_pct: discount, service_pct: 0, tax_pct: 0, rate: RATE, total_usd: 0, total_lrd: 0, opened_at: opened, customer_id: custId, channel, device: 'A' });
    o.created_at = opened;
    for (const [mi, qty] of lines) S.save('order_items', { order_id: o.id, item_id: mi.id, name: mi.name, qty, price: mi.price, currency: mi.currency, area: mi.area, station: mi.station, options: [], sent_qty: open === 'unsent' ? 0 : qty, void: false, created_at: opened, device: 'A' });
    M.refreshTotals(o);
    if (open) return o;
    const t = M.totals(o, M.orderLines(o.id));
    o.status = 'paid'; o.closed_at = closed; S.save('orders', o);
    const by = cashier.name, sid = shiftFor(daysAgo);
    const P = (method, currency, amount, extra = {}) => pays.push(S.save('payments', { order_id: o.id, method, currency, amount, rate: RATE, received_by: by, received_at: closed, receipt_no: o.number, shift_id: sid, ...extra }));
    const lrdT = Math.round(t.lrd), usdT = Math.round(t.usd * 100) / 100;
    if (paidWith === 'cash_usd') { const give = Math.ceil(usdT / 5) * 5; P('Cash', 'USD', give, { tendered: give }); if (give - usdT > 0.001) P('Cash', 'LRD', -Math.round((give - usdT) * RATE), { ref: 'Change given', change: Math.round((give - usdT) * RATE) }); }
    else if (paidWith === 'cash_lrd') P('Cash', 'LRD', lrdT);
    else if (paidWith === 'momo') P('MTN MoMo', 'LRD', lrdT, { ref: 'MP' + (240000 + num) });
    else if (paidWith === 'om') P('Orange Money', 'USD', usdT, { ref: 'OM' + (880000 + num) });
    else if (paidWith === 'split') { const half = Math.round(lrdT / 2); P('Cash', 'LRD', half); P('MTN MoMo', 'LRD', lrdT - half, { ref: 'MP' + (250000 + num) }); }
    else if (paidWith === 'account') P('Account', 'USD', usdT, { customer_id: custId });
    // stock taken for drinks sold
    const need = {}; for (const l of M.orderLines(o.id)) { const mi = S.get('menu_items', l.item_id); if (mi && mi.stock_item_id) need[mi.stock_item_id] = (need[mi.stock_item_id] || 0) + Number(l.qty); if (mi && mi.recipe) for (const r of mi.recipe) need[r.stock_item_id] = (need[r.stock_item_id] || 0) + r.qty * Number(l.qty); }
    for (const [id, qty] of Object.entries(need)) S.save('stock_moves', { stock_item_id: id, kind: 'sale', qty, ref: o.number, by_name: by, at: closed });
    return o;
  }
  const shifts = {};
  function shiftFor(daysAgo) { return shifts[daysAgo] ? shifts[daysAgo].id : null; }

  // ---------- the last 7 days: paid bills, expenses, shifts, closed days ----------
  for (let d = 7; d >= 1; d--) {
    shifts[d] = S.save('shifts', { staff_id: cashier.id, staff_name: cashier.name, opened_at: at(d, 11, 45), float_usd: 20, float_lrd: 5000 });
    for (const st of Object.values(staff)) if (!['event', 'event_lead'].includes(st.role) || d % 3 === 0) S.save('attendance', { staff_id: st.id, staff_name: st.name, clock_in: at(d, 11, st.role === 'server' && d === 4 ? 55 : 30), clock_out: at(d, 23, 10), in_by: st.name, out_by: st.name });
    const n = 9 + Math.floor(rnd() * 6);
    for (let k = 0; k < n; k++) {
      const lines = [];
      if (rnd() < 0.7) lines.push([pick(food), 1 + Math.floor(rnd() * 2)]);
      if (rnd() < 0.4) lines.push([pick(sides), 1]);
      lines.push([pick(drinks), 1 + Math.floor(rnd() * 4)]); if (rnd() < 0.5) lines.push([I(pick(['Stout', 'S/Beer', 'Water', 'Coke'])), 1 + Math.floor(rnd() * 3)]);
      const w = rnd(), paidWith = w < 0.3 ? 'cash_usd' : w < 0.55 ? 'cash_lrd' : w < 0.75 ? 'momo' : w < 0.88 ? 'om' : 'split';
      bill({ daysAgo: d, h: 13 + Math.floor(rnd() * 9), lines, table: rnd() < 0.75 ? pick(tables) : null, place: 'Walk-in', paidWith, discount: rnd() < 0.08 ? 10 : 0 });
    }
    if (d === 5) bill({ daysAgo: d, h: 14, lines: [[I('Chicken Shawarma'), 6], [I('Water'), 6]], place: 'Demo NGO lunch', paidWith: 'account', custId: custs[3].id });
    S.save('expenses', { day: dayKey(at(d, 12), 5), description: pick(['Charcoal', 'Ice', 'Gas refill', 'Transport to market', 'Cleaning soap']), amount: pick([500, 750, 1000, 1500]), currency: 'LRD', taken_by: pick(['Kofi Kitchen', 'Ben Bar', 'Sam Server']), given_by: cashier.name, shift_id: shifts[d].id, created_at: at(d, 15) });
    // end of day: shift count and closed day (one day short so the training can show it)
    const dk = dayKey(at(d, 12), 5), dayPays = pays.filter(p => p.shift_id === shifts[d].id && p.method === 'Cash');
    const exp = S.all('expenses', e => e.day === dk);
    const cU = 20 + dayPays.filter(p => p.currency === 'USD').reduce((a, p) => a + Number(p.amount), 0), cL = 5000 + dayPays.filter(p => p.currency === 'LRD').reduce((a, p) => a + Number(p.amount), 0) - exp.filter(e => e.currency === 'LRD').reduce((a, e) => a + Number(e.amount), 0);
    const short = d === 3 ? 1000 : 0;
    Object.assign(shifts[d], { closed_at: at(d, 23, 20), counted_usd: cU, counted_lrd: cL - short, expected_usd: cU, expected_lrd: cL, note: short ? 'Demo: drawer short L$1,000' : null }); S.save('shifts', shifts[d]);
    S.save('cash_counts', { id: stableId('demo-biz:cash:' + dk), day: dk, float_usd: 20, float_lrd: 5000, counted_usd: cU, counted_lrd: cL - short, counted_by: cashier.name, closed_at: at(d, 23, 30), closed_by: cashier.name, note: short ? 'Short L$1,000 — cashier to explain' : null });
    for (const p of pays.filter(p => p.shift_id === shifts[d].id && ['MTN MoMo', 'Orange Money'].includes(p.method))) if (d > 2) { p.checked_by = 'Abel Supervisor'; p.checked_at = at(d - 1, 10); S.save('payments', p); }
  }
  // a delivery came in, a purchase order is waiting, and a fish order
  const po1 = { number: 'PO-A1001', status: 'received', payments: [{ date: dayKey(at(4, 12), 5), method: 'Cash', amount: 50, by: 'Mark Manager' }], supplier_id: sup1.id, supplier_name: sup1.name, date: dayKey(at(5, 12), 5), currency: 'USD',
    lines: [{ stock_item_id: stock['Stout bottle'].id, name: 'Stout bottle', unit: 'bottle', qty: 48, ordered_qty: 48, cost: 1.1 }, { stock_item_id: stock['Water bottle'].id, name: 'Water bottle', unit: 'bottle', qty: 20, ordered_qty: 24, cost: 0.3 }], total: 58.8, received_at: at(4, 11), received_by: 'Mark Manager', notes: 'Invoice DB-5521 (demo)' };
  S.save('purchases', po1);
  S.save('stock_moves', { stock_item_id: stock['Stout bottle'].id, kind: 'purchase', qty: 48, cost: 1.1, ref: 'PO-A1001 · Demo Beverages Ltd', by_name: 'Mark Manager', at: at(4, 11) });
  S.save('stock_moves', { stock_item_id: stock['Water bottle'].id, kind: 'purchase', qty: 20, cost: 0.3, ref: 'PO-A1001 · Demo Beverages Ltd', by_name: 'Mark Manager', at: at(4, 11) });
  S.save('purchases', { number: 'PO-A1002', status: 'ordered', payments: [], supplier_id: sup2.id, supplier_name: sup2.name, date: dayKey(at(1, 12), 5), currency: 'USD', lines: [{ stock_item_id: stock['Fish (whole)'].id, name: 'Fish (whole)', unit: 'kg', qty: 10, cost: 6 }], total: 60 });
  S.save('stock_moves', { stock_item_id: stock['Charcoal'].id, kind: 'waste', qty: 1, ref: 'Used in kitchen', by_name: 'Kofi Kitchen', at: at(2, 13) });
  await S.setMeta('seq_PO', 1002);

  // ---------- today ----------
  shifts[0] = S.save('shifts', { staff_id: cashier.id, staff_name: cashier.name, opened_at: ago(240), float_usd: 20, float_lrd: 5000 });
  for (const st of Object.values(staff)) if (!['event', 'event_lead'].includes(st.role)) S.save('attendance', { staff_id: st.id, staff_name: st.name, clock_in: ago(250), in_by: st.name });
  const h = new Date().getHours(), early = Math.max(0, Math.min(h - 3, 12));
  bill({ daysAgo: 0, h: early, lines: [[I('Goat Soup'), 2], [I('Stout'), 3]], table: tables[4], paidWith: 'cash_usd' });
  bill({ daysAgo: 0, h: early, lines: [[I('CG Burger'), 1], [I('Coke'), 2]], place: 'Takeaway', paidWith: 'momo' });
  bill({ daysAgo: 0, h: early, lines: [[I('Half Rotisserie Chicken'), 1], [I('Heineken'), 2]], table: tables[6], paidWith: 'om', custId: custs[1].id });
  const o1 = bill({ daysAgo: 0, h: early, lines: [[I('Grilled Fish $20'), 1], [I('Attieke'), 1], [I('S/Beer'), 4]], table: tables[0], open: true });
  const o2 = bill({ daysAgo: 0, h: early, lines: [[I('Pepperoni Pizza'), 1], [I('Malta'), 2]], table: tables[2], open: true });
  const o3 = bill({ daysAgo: 0, h: early, lines: [[I('Stout'), 2], [I('Orijin'), 2]], table: tables.find(t => t.name === 'Bar 2'), open: true });
  bill({ daysAgo: 0, h: early, lines: [[I('Chicken Shawarma'), 2], [I('Water'), 2]], place: 'Walk-in · Peter', open: 'unsent' });
  for (const o of [o1, o2, o3]) { o.opened_at = new Date(Date.now() - (o === o1 ? 150 : o === o2 ? 35 : 15) * 60000).toISOString(); S.save('orders', o); }
  S.save('kitchen_tickets', { order_id: o1.id, number: o1.number, station: 'kitchen', table_label: o1.table_label, server_name: o1.server_name, items: [{ name: 'Grilled Fish $20', qty: 1, note: 'Well done, extra pepper' }, { name: 'Attieke', qty: 1 }], status: 'cooking', times: { new: ago(150) } });
  S.save('kitchen_tickets', { order_id: o2.id, number: o2.number, station: 'kitchen', table_label: o2.table_label, server_name: o2.server_name, items: [{ name: 'Pepperoni Pizza', qty: 1 }], status: 'new', times: { new: new Date().toISOString() } });
  S.save('kitchen_tickets', { order_id: o3.id, number: o3.number, station: 'bar', table_label: o3.table_label, server_name: o3.server_name, items: [{ name: 'Stout', qty: 2 }, { name: 'Orijin', qty: 2 }], status: 'new', times: { new: new Date().toISOString() } });
  // portions the kitchen can still make today
  const hold = S.save('stock_items', { name: 'Daily portions (kitchen counts)', unit: 'portions today', reorder_level: 0, active: false });
  S.save('stock_moves', { stock_item_id: hold.id, kind: 'count', qty: 6, ref: 'portions:' + I('Grilled Fish $20').id, by_name: 'Kofi Kitchen', at: ago(200) });
  S.save('stock_moves', { stock_item_id: hold.id, kind: 'count', qty: 0, ref: 'portions:' + I('Seafood Soup').id, by_name: 'Kofi Kitchen', at: ago(200) });
  // a deposit for tonight, bookings, a room guest
  S.save('payments', { order_id: null, document_id: null, method: 'MTN MoMo', currency: 'USD', amount: 20, ref: 'Deposit · Mr. James Demo · 0770 000 201 · Table for 6 tonight · ID MP999001', rate: RATE, received_by: cashier.name, received_at: ago(150), receipt_no: 'DEP-A000001', shift_id: shifts[0].id, customer_id: custs[0].id });
  S.save('reservations', { customer_id: custs[0].id, name: 'Mr. James Demo', phone: '0770 000 201', at: new Date(Date.now() + 3 * 3600e3).toISOString(), guests: 6, table_id: tables.find(t => t.name === 'T10').id, notes: 'Birthday · deposit $20 paid', status: 'booked' });
  S.save('reservations', { name: 'Mrs. Grace Sample', phone: '0770 000 202', at: new Date(Date.now() + 27 * 3600e3).toISOString(), guests: 2, notes: 'Window table', status: 'booked' });
  const rooms = [['Room 1', 'Fan'], ['Room 2', 'AC'], ['Room 3', 'AC'], ['Suite', 'AC suite']].map(([name, type]) => S.save('rooms', { name, type, active: true, description: 'Demo room' }));
  const ro = S.save('orders', { number: 'A-' + (++num), status: 'open', table_id: null, table_label: 'Room 2 · Hotel Guest Demo', place: 'Lodge', server_name: '', discount_pct: 0, service_pct: 0, tax_pct: 0, rate: RATE, total_usd: 0, total_lrd: 0, opened_at: ago(300) });
  const rmi = I('AC room · daily');
  S.save('order_items', { order_id: ro.id, item_id: rmi.id, name: rmi.name + ' · Room 2', qty: 1, price: rmi.price, currency: rmi.currency, area: 'Rooms', station: 'none', options: [], sent_qty: 1, void: false });
  M.refreshTotals(ro);
  S.save('stays', { room_id: rooms[1].id, guest_name: 'Hotel Guest Demo', phone: '0770 000 206', mode: 'day', qty: 1, check_in: ago(300), check_out_due: new Date(new Date(ago(300)).getTime() + 24 * 3600e3).toISOString(), order_id: ro.id, customer_id: custs[5].id });

  // ---------- Bailey Caters: quote, proforma, invoice (part paid) and an event ----------
  const client = { name: 'Demo NGO Ltd', org: 'Demo NGO Ltd', phone: '0770 000 204' };
  const ev = { name: 'Staff end-of-year party', date: dayKey(at(-10, 12), 5), guests: 80, venue: 'Demo Hall, Sinkor' };
  const lines = [{ desc: 'Buffet per person (rice, chicken, fish, salad)', qty: 80, price: 15 }, { desc: 'Soft drinks per person', qty: 80, price: 2 }, { desc: 'Waiters (6) and setup', qty: 1, price: 150 }];
  S.save('documents', { type: 'quote', brand: 'bailey', number: 'BQ-A1001', doc_date: dayKey(at(6, 12), 5), valid_until: dayKey(at(-8, 12), 5), currency: 'USD', customer: client, customer_id: custs[3].id, event: ev, lines, discount_pct: 0, service_pct: 0, tax_pct: 0, deposit_pct: 50, status: 'Accepted', terms: '50% deposit to confirm.' });
  const inv = S.save('documents', { type: 'invoice', brand: 'bailey', number: 'BI-A1001', doc_date: dayKey(at(3, 12), 5), due_date: dayKey(at(-9, 12), 5), currency: 'USD', customer: client, customer_id: custs[3].id, event: ev, lines, discount_pct: 5, service_pct: 0, tax_pct: 0, deposit_pct: 50, status: 'Unpaid', from_number: 'BQ-A1001' });
  S.save('payments', { document_id: inv.id, method: 'Bank transfer', currency: 'USD', amount: 700, ref: 'Demo bank ref 7781', rate: RATE, received_by: 'Mark Manager', received_at: at(2, 11), receipt_no: inv.number });
  S.save('documents', { type: 'proforma', brand: 'bailey', number: 'BP-A1001', doc_date: dayKey(at(1, 12), 5), currency: 'USD', customer: { name: 'Musu Example', phone: '0770 000 205' }, event: { name: 'Wedding reception', date: dayKey(at(-30, 12), 5), guests: 150, venue: 'Capital Grill garden' }, lines: [{ desc: 'Wedding menu per person', qty: 150, price: 18 }, { desc: 'Cake table and decoration', qty: 1, price: 250 }], discount_pct: 0, service_pct: 0, tax_pct: 0, deposit_pct: 40, status: 'Draft' });
  S.save('events', { name: ev.name, brand: 'bailey', customer_id: custs[3].id, client, document_id: inv.id, date: ev.date, start_time: '18:00', end_time: '23:00', venue: ev.venue, guests: 80, status: 'Confirmed', menu: 'Buffet: jollof rice, grilled chicken, fried fish, salad, soft drinks',
    tasks: [['Confirm final guest number', true], ['Buy drinks', false], ['Book 6 waiters', true], ['Transport and setup', false]].map(([text, done], i) => ({ id: 'demo-t' + i, text, done })),
    staff: [{ id: staff.event.id, name: staff.event.name, role: 'Waiter' }, { id: staff.event_lead.id, name: staff.event_lead.name, role: 'Supervisor' }], costs: [{ desc: 'Chicken 30kg', amount: 120 }, { desc: 'Drinks', amount: 90 }] });

  // a few things on Owner's watch
  const log = (a, d, t, who) => S.save('activity_log', { at: t, staff_name: who, action: a, detail: d });
  log('Cancelled an item', '1 × Heineken on A-1012 (L$450) · Customer changed mind · approved by Mark Manager', at(2, 20), 'Sam Server');
  log('Gave a discount', '10% on A-1020 · approved by Mark Manager', at(3, 19), 'Cathy Cashier');
  log('Changed the exchange rate', 'L$160 = $1', at(6, 9), 'Olivia Owner');
  await S.setMeta('seq_', num); await S.setMeta('seq_INV', 1001); await S.setMeta('seq_BQ', 1001); await S.setMeta('seq_BI', 1001); await S.setMeta('seq_BP', 1001);
  await S.setMeta('demoSeeded', Date.now());
}

(async () => {
  await S.load();
  if (!S.meta.demoSeeded) {
    document.querySelector('#app .boot p').textContent = 'Setting up the training demo…';
    await build();
  }
  await import('./app.js');
})();

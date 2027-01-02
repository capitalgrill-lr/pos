// Letterhead and page design shared by every A4 document (reports, receipts, quotations,
// invoices, event sheets) for both businesses: Capital Grill and Bailey Caters.
import * as M from './model.js';
import { loadPdf, logoData, plainPdf } from './print.js';

export const W = 210, H = 297, L = 15, R = 195;

// The look of each business on paper.
export function look(key) {
  const b = M.brand(key);
  return b.key === 'bailey'
    ? { ...b, band: [15, 18, 26], accent: [196, 158, 58], accent2: [233, 205, 120], ink: [17, 20, 32], soft: [250, 246, 234], line: [228, 214, 170], logoHd: 'img/bailey-hd.jpg', ratio: 900 / 708 }
    : { ...b, band: [8, 7, 7], accent: [207, 58, 34], accent2: [242, 176, 64], ink: [24, 18, 16], soft: [252, 244, 240], line: [236, 214, 205], logoHd: 'img/logo-hd.jpg', ratio: 900 / 740 };
}

// A new A4 page set (jsPDF) with the business's letterhead on page 1.
// meta: [[label, value], …] shown in the title box on the right.
export async function newDoc(key, title, meta = [], opts = {}) {
  await loadPdf();
  const P = plainPdf(new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' })), lk = look(key);
  P.lk = lk; P.logo = await logoData(lk.logoHd) || await logoData(lk.logo);
  P.setLineHeightFactor(1.25);
  let y = letterhead(P, lk, P.logo);
  // title + reference box
  P.setFont('helvetica', 'bold'); P.setFontSize(20); P.setTextColor(...lk.ink); P.text(title.toUpperCase(), L, y + 8);
  if (opts.subtitle) { P.setFont('helvetica', 'normal'); P.setFontSize(10); P.setTextColor(110); P.text(opts.subtitle, L, y + 14); }
  if (meta.length) {
    const bw = 74, bh = 6 + meta.length * 5.2, bx = R - bw;
    P.setFillColor(...lk.soft); P.setDrawColor(...lk.line); P.roundedRect(bx, y, bw, bh, 2, 2, 'FD');
    meta.forEach(([k, v], i) => {
      P.setFont('helvetica', 'normal'); P.setFontSize(8.5); P.setTextColor(120); P.text(String(k), bx + 4, y + 6 + i * 5.2);
      P.setFont('helvetica', 'bold'); P.setTextColor(...lk.ink); P.text(String(v ?? ''), R - 4, y + 6 + i * 5.2, { align: 'right' });
    });
    y += Math.max(bh, opts.subtitle ? 18 : 12) + 7;
  } else y += opts.subtitle ? 22 : 16;
  P.y = y;
  return P;
}

function letterhead(P, lk, logo) {
  const bandH = 34;
  P.setFillColor(...lk.band); P.rect(0, 0, W, bandH, 'F');
  if (logo) { const h = 27, w = h * lk.ratio; try { P.addImage(logo, 'JPEG', L - 2, (bandH - h) / 2, w, h); } catch (e) {} }
  // name and contacts on the right of the band
  P.setTextColor(...lk.accent2); P.setFont('times', 'bold'); P.setFontSize(19); P.text(lk.name.toUpperCase(), R, 12.5, { align: 'right' });
  P.setFont('helvetica', 'italic'); P.setFontSize(8.5); P.setTextColor(...lk.accent2); P.text(lk.tagline || '', R, 17.5, { align: 'right' });
  P.setFont('helvetica', 'normal'); P.setFontSize(7.8); P.setTextColor(222, 214, 200);
  const c1 = [lk.address].filter(Boolean).join(''), c2 = [lk.phone && 'Tel ' + lk.phone, lk.email].filter(Boolean).join('   ·   ');
  if (c1) P.text(P.splitTextToSize(c1, 105)[0], R, 23, { align: 'right' });
  if (c2) P.text(c2, R, 27.5, { align: 'right' });
  if (lk.key === 'bailey') { P.setFontSize(6.8); P.setTextColor(170, 160, 135); P.text('A ' + M.bizName() + ' business', R, 31.3, { align: 'right' }); }
  // accent stripes
  P.setFillColor(...lk.accent); P.rect(0, bandH, W, 1.6, 'F');
  P.setFillColor(...lk.accent2); P.rect(0, bandH + 1.6, W, 0.5, 'F');
  return bandH + 9;
}

// Small header on pages 2, 3 …
function contHeader(P) {
  const lk = P.lk;
  P.setFillColor(...lk.band); P.rect(0, 0, W, 13, 'F');
  if (P.logo) try { const h = 10, w = h * lk.ratio; P.addImage(P.logo, 'JPEG', L - 1, 1.5, w, h); } catch (e) {}
  P.setTextColor(...lk.accent2); P.setFont('times', 'bold'); P.setFontSize(11); P.text(lk.name.toUpperCase(), R, 8.3, { align: 'right' });
  P.setFillColor(...lk.accent); P.rect(0, 13, W, 0.9, 'F');
  P.y = 22;
}
export function addPage(P) { P.addPage(); contHeader(P); }
export function need(P, h) { if (P.y + h > H - 22) addPage(P); }

// Footer on every page: contacts, payment numbers and page x of y.
export function finish(P, note = '') {
  const lk = P.lk, n = P.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    P.setPage(i);
    P.setDrawColor(...lk.line); P.setLineWidth(0.3); P.line(L, H - 16, R, H - 16);
    P.setFont('helvetica', 'normal'); P.setFontSize(7.3); P.setTextColor(120);
    const pay = [lk.om && 'Orange Money merchant ' + lk.om, lk.momo && 'MTN MoMo ' + lk.momo].filter(Boolean).join('   ·   ');
    P.text([note || (lk.name + (lk.tagline ? ' · ' + lk.tagline : '')), pay].filter(Boolean), L, H - 11.5);
    P.text(`Page ${i} of ${n}`, R, H - 11.5, { align: 'right' });
    P.setFontSize(6.5); P.setTextColor(150); P.text('Powered by Laala Biz Solution', W / 2, H - 5.2, { align: 'center' });
    if (window.__DEMO__) { P.setFont('helvetica', 'bold'); P.setFontSize(40); P.setTextColor(230, 120, 120); P.text('TRAINING DEMO · NOT REAL', W / 2, H / 2, { align: 'center', angle: 30 }); }
    P.setFillColor(...lk.accent); P.rect(0, H - 3, W, 3, 'F');
  }
  return P;
}

// ---------- building blocks ----------
export function heading(P, text, right = '') {
  need(P, 16);
  const lk = P.lk;
  P.setFillColor(...lk.accent); P.rect(L, P.y - 3.6, 1.4, 5, 'F');
  P.setFont('helvetica', 'bold'); P.setFontSize(11.5); P.setTextColor(...lk.ink); P.text(text, L + 4, P.y);
  if (right) { P.setFont('helvetica', 'normal'); P.setFontSize(8.5); P.setTextColor(120); P.text(right, R, P.y, { align: 'right' }); }
  P.y += 5;
}
export function muted(P, text) { P.setFont('helvetica', 'italic'); P.setFontSize(9); P.setTextColor(150); P.text(text, L + 4, P.y + 3); P.y += 9; }

// KPI tiles: items = [{ label, value, sub, tone }] (tone: 'good' | 'bad' | undefined)
export function tiles(P, items, perRow = 4) {
  const gap = 4, w = (R - L - gap * (perRow - 1)) / perRow, h = 21, lk = P.lk;
  for (let k = 0; k < items.length; k += perRow) {
    need(P, h + 4);
    items.slice(k, k + perRow).forEach((it, i) => {
      const x = L + i * (w + gap), y = P.y;
      P.setFillColor(...lk.soft); P.setDrawColor(...lk.line); P.setLineWidth(0.3); P.roundedRect(x, y, w, h, 2, 2, 'FD');
      P.setFillColor(...(it.tone === 'bad' ? [207, 58, 34] : it.tone === 'good' ? [17, 134, 90] : lk.accent)); P.rect(x, y + 2, 1.1, h - 4, 'F');
      P.setFont('helvetica', 'normal'); P.setFontSize(7.8); P.setTextColor(110); P.text(String(it.label).toUpperCase(), x + 4, y + 5.6);
      P.setFont('helvetica', 'bold'); P.setFontSize(it.value.length > 12 ? 11.5 : 14); P.setTextColor(...(it.tone === 'bad' ? [176, 40, 20] : it.tone === 'good' ? [14, 110, 74] : lk.ink)); P.text(String(it.value), x + 4, y + 12.6);
      if (it.sub) { P.setFont('helvetica', 'normal'); P.setFontSize(7.5); P.setTextColor(120); P.text(P.splitTextToSize(String(it.sub), w - 7)[0], x + 4, y + 17.6); }
    });
    P.y += h + gap;
  }
  P.y += 3;
}

// Table: cols = [{ h: 'Header', w: 60, a: 'left'|'right'|'center' }], rows = [[cells]], opts.total = [cells] (bold last row)
export function table(P, cols, rows, opts = {}) {
  const lk = P.lk, total = cols.reduce((a, c) => a + c.w, 0), sx = (R - L) / total, xs = [];
  let x = L; for (const c of cols) { xs.push(x); x += c.w * sx; }
  const cellX = (i, a) => a === 'right' ? xs[i] + cols[i].w * sx - 2.5 : a === 'center' ? xs[i] + cols[i].w * sx / 2 : xs[i] + 2.5;
  const head = () => {
    need(P, 16);
    P.setFillColor(...lk.band); P.rect(L, P.y, R - L, 7, 'F');
    P.setFont('helvetica', 'bold'); P.setFontSize(8.3); P.setTextColor(255);
    cols.forEach((c, i) => P.text(String(c.h).toUpperCase(), cellX(i, c.a), P.y + 4.7, { align: c.a || 'left' }));
    P.y += 7;
  };
  head();
  const all = opts.total ? [...rows, opts.total] : rows;
  all.forEach((r, ri) => {
    const isTot = opts.total && ri === all.length - 1;
    P.setFont('helvetica', isTot ? 'bold' : 'normal'); P.setFontSize(9);
    const wrapped = r.map((v, i) => P.splitTextToSize(String(v ?? ''), cols[i].w * sx - 5));
    const h = Math.max(...wrapped.map(w => w.length)) * 4.2 + 2.6;
    if (P.y + h > H - 22) { addPage(P); head(); P.setFont('helvetica', isTot ? 'bold' : 'normal'); P.setFontSize(9); }
    if (isTot) { P.setFillColor(...lk.soft); P.rect(L, P.y, R - L, h, 'F'); P.setDrawColor(...lk.accent); P.setLineWidth(0.4); P.line(L, P.y, R, P.y); }
    else if (ri % 2 === 1) { P.setFillColor(248, 247, 245); P.rect(L, P.y, R - L, h, 'F'); }
    P.setTextColor(...lk.ink);
    wrapped.forEach((w, i) => {
      if (opts.colors && opts.colors[ri] && opts.colors[ri][i]) P.setTextColor(...opts.colors[ri][i]); else P.setTextColor(...lk.ink);
      P.text(w, cellX(i, cols[i].a), P.y + 4.3, { align: cols[i].a || 'left' });
    });
    P.y += h;
  });
  P.setDrawColor(...lk.line); P.setLineWidth(0.3); P.line(L, P.y, R, P.y);
  P.y += 7;
}

// Horizontal bars: rows = [[label, value, valueText]]
export function bars(P, rows) {
  const lk = P.lk, max = Math.max(1e-9, ...rows.map(r => r[1]));
  for (const [label, v, txt] of rows) {
    need(P, 8);
    P.setFont('helvetica', 'normal'); P.setFontSize(9); P.setTextColor(...lk.ink); P.text(P.splitTextToSize(String(label), 44)[0], L + 2, P.y + 3.8);
    P.setFillColor(238, 234, 228); P.roundedRect(L + 48, P.y + 1, 100, 3.8, 1.5, 1.5, 'F');
    if (v > 0) { P.setFillColor(...lk.accent); P.roundedRect(L + 48, P.y + 1, Math.max(2, 100 * v / max), 3.8, 1.5, 1.5, 'F'); }
    P.setFont('helvetica', 'bold'); P.text(String(txt), R, P.y + 3.8, { align: 'right' });
    P.y += 7;
  }
  P.y += 4;
}

// Big rubber stamp, e.g. PAID
export function stamp(P, text, color = [17, 134, 90], x = 150, y = 110) {
  P.saveGraphicsState && P.saveGraphicsState();
  try { P.setGState(new P.GState({ opacity: 0.18 })); } catch (e) {}
  P.setTextColor(...color); P.setFont('helvetica', 'bold'); P.setFontSize(54); P.text(text, x, y, { angle: 18, align: 'center' });
  P.restoreGraphicsState && P.restoreGraphicsState();
}

// Signature lines
export function signatures(P, labels) {
  need(P, 24); P.y += 10;
  const w = (R - L - 10 * (labels.length - 1)) / labels.length;
  labels.forEach((l, i) => {
    const x = L + i * (w + 10);
    P.setDrawColor(150); P.setLineWidth(0.3); P.line(x, P.y, x + w, P.y);
    P.setFont('helvetica', 'normal'); P.setFontSize(8); P.setTextColor(120); P.text(l, x, P.y + 4.5);
  });
  P.y += 12;
}

// ---------- A4 receipt (paid) or bill (not paid yet) ----------
export async function receiptA4(order, opts = {}) {
  const S = await import('./store.js');
  const lines = M.orderLines(order.id).filter(l => !l.void), pays = M.paymentsFor(order.id);
  const r = order.rate || M.rate(), t = M.totals(order, lines, r), paid = order.status === 'paid', isBill = opts.bill || !paid;
  const cust = order.customer_id && S.get('customers', order.customer_id);
  const stay = S.all('stays', x => x.order_id === order.id)[0];
  const m = (v, cur) => cur === 'LRD' ? 'L$' + Math.round(v).toLocaleString('en-US') : '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cashier = (pays.find(p => p.received_by) || {}).received_by || '';
  const P = await newDoc('cg', isBill ? 'Bill' : 'Receipt', [
    [isBill ? 'Bill no.' : 'Receipt no.', order.number], ['Date', new Date(order.closed_at || Date.now()).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })],
    [stay ? 'Room' : 'Table', order.table_label || '—'], order.server_name ? ['Served by', order.server_name] : null, !isBill && cashier ? ['Cashier', cashier] : null].filter(Boolean),
    { subtitle: isBill ? 'Not paid yet — amount due below' : 'Thank you for your payment' });
  // bill to
  const to = [cust && cust.name, cust && cust.org, (cust && cust.phone) || (stay && stay.phone), stay && 'Guest: ' + stay.guest_name].filter(Boolean);
  if (to.length) { P.setFont('helvetica', 'normal'); P.setFontSize(8); P.setTextColor(120); P.text(isBill ? 'BILL TO' : 'RECEIVED FROM', L, P.y); P.setFont('helvetica', 'bold'); P.setFontSize(10); P.setTextColor(...P.lk.ink); P.text(to, L, P.y + 5); P.y += 5 + to.length * 5 + 4; }
  table(P, [{ h: 'Item', w: 100 }, { h: 'Qty', w: 18, a: 'right' }, { h: 'Price', w: 30, a: 'right' }, { h: 'Amount', w: 32, a: 'right' }],
    lines.map(l => [l.name + (l.note ? '\n  ' + l.note : ''), l.qty, m(l.price, l.currency), m(M.lineTotal(l), l.currency)]));
  // totals box on the right
  const rows = [['Subtotal', '$' + t.sub.toFixed(2)], t.disc ? ['Discount ' + order.discount_pct + '%', '-$' + t.disc.toFixed(2)] : null, t.svc ? ['Service ' + order.service_pct + '%', '$' + t.svc.toFixed(2)] : null, t.tax ? ['Tax ' + order.tax_pct + '%', '$' + t.tax.toFixed(2)] : null].filter(Boolean);
  need(P, 40 + rows.length * 6);
  const bx = 112, bw = R - bx;
  rows.forEach(([k, v]) => { P.setFont('helvetica', 'normal'); P.setFontSize(9.5); P.setTextColor(90); P.text(k, bx + 3, P.y); P.setTextColor(...P.lk.ink); P.text(v, R - 3, P.y, { align: 'right' }); P.y += 5.5; });
  const totY = P.y;
  P.setFillColor(...P.lk.band); P.roundedRect(bx, P.y - 1, bw, 17, 2, 2, 'F');
  P.setTextColor(...P.lk.accent2); P.setFont('helvetica', 'bold'); P.setFontSize(9); P.text(isBill ? 'AMOUNT DUE' : 'TOTAL', bx + 4, P.y + 5);
  P.setFontSize(15); P.setTextColor(255); P.text('$' + t.usd.toFixed(2), R - 4, P.y + 6.5, { align: 'right' });
  P.setFontSize(9); P.setTextColor(222, 214, 200); P.text('or L$' + t.lrd.toLocaleString('en-US') + '  (rate L$' + r + ')', R - 4, P.y + 12.5, { align: 'right' });
  P.y += 24;
  if (!isBill && pays.length) {
    heading(P, 'Payment');
    table(P, [{ h: 'Method', w: 80 }, { h: 'Reference', w: 60 }, { h: 'Amount', w: 40, a: 'right' }],
      pays.map(p => [p.amount < 0 ? 'Change given' : p.method + (p.method === 'Cash' ? (p.currency === 'LRD' ? ' (L$)' : ' (US$)') : ''), p.amount < 0 ? '' : (p.ref || ''), p.amount < 0 ? '-' + m(-p.amount, p.currency) : m(p.amount, p.currency)]));
    stamp(P, 'PAID', [17, 134, 90], 58, totY + 12);
  }
  if (isBill) {
    heading(P, 'How to pay');
    const lk = P.lk; P.setFont('helvetica', 'normal'); P.setFontSize(9.5); P.setTextColor(...lk.ink);
    const how = ['Cash in US$ or L$ at the counter.', lk.om ? `Orange Money: merchant ${lk.om}  (L$ *144*253#  ·  US$ *144*164#)` : '', lk.momo ? `MTN MoMo: merchant ${lk.momo}  (*156*3#)` : '', 'Please send the transaction ID to the cashier.'].filter(Boolean);
    P.text(how, L + 4, P.y + 2); P.y += how.length * 5 + 6;
  }
  need(P, 14);
  P.setFont('helvetica', 'italic'); P.setFontSize(10); P.setTextColor(...P.lk.accent); P.text(M.settings().footer || 'Thank you for dining with us. We hope to see you again soon!', W / 2, P.y + 4, { align: 'center' });
  finish(P);
  const { saveBlob } = await import('./print.js');
  await saveBlob(P.output('blob'), `${isBill ? 'Bill' : 'Receipt'} ${order.number}.pdf`, 'application/pdf');
}

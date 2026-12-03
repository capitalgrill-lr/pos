// Staff ID numbers and printable ID cards (credit-card size, front and back, with photo and barcode).
import * as S from '../store.js';
import * as M from '../model.js';
import { esc, toast } from '../util.js';
import { acts, openModal, mhead } from '../ui.js';
import { loadPdf, logoData, saveBlob, plainPdf } from '../print.js';
import { sendMenu } from '../send.js';

// ---------- ID numbers: CG-0001, CG-0002 … ----------
export function nextStaffNo() {
  const max = S.all('staff').reduce((a, s) => { const m = /^CG-(\d+)$/.exec(s.staff_no || ''); return m ? Math.max(a, +m[1]) : a; }, 0);
  return 'CG-' + String(max + 1).padStart(4, '0');
}
export function ensureStaffNo(st) { if (!st.staff_no) st.staff_no = nextStaffNo(); return st; }

// ---------- photo: taken with the phone camera or chosen from the gallery, made small ----------
export function readPhoto(file, W = 300, H = 375, quality = 0.8) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const r = Math.max(W / img.width, H / img.height), w = img.width * r, h = img.height * r;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
      g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not read that picture')); };
    img.src = url;
  });
}

// ---------- Code 39 barcode (any barcode scanner can read it) ----------
const C39 = { 0: '101000111011101', 1: '111010001010111', 2: '101110001010111', 3: '111011100010101', 4: '101000111010111', 5: '111010001110101', 6: '101110001110101', 7: '101000101110111', 8: '111010001011101', 9: '101110001011101', A: '111010100010111', B: '101110100010111', C: '111011101000101', D: '101011100010111', E: '111010111000101', F: '101110111000101', G: '101010001110111', H: '111010100011101', I: '101110100011101', J: '101011100011101', K: '111010101000111', L: '101110101000111', M: '111011101010001', N: '101011101000111', O: '111010111010001', P: '101110111010001', Q: '101010111000111', R: '111010101110001', S: '101110101110001', T: '101011101110001', U: '111000101010111', V: '100011101010111', W: '111000111010101', X: '100010111010111', Y: '111000101110101', Z: '100011101110101', '-': '100010101110111', '.': '111000101011101', ' ': '100011101011101', '*': '100010111011101' };
export const barcodeBits = text => ('*' + String(text).toUpperCase() + '*').split('').map(ch => C39[ch] || '').join('0');
const barcodeSvg = text => {
  const b = barcodeBits(text);
  let x = 0, rects = '';
  for (const run of b.match(/1+|0+/g)) { if (run[0] === '1') rects += `<rect x="${x}" y="0" width="${run.length}" height="40"/>`; x += run.length; }
  return `<svg viewBox="0 0 ${b.length} 40" preserveAspectRatio="none" style="width:100%;height:100%;display:block">${rects}</svg>`;
};
const initials = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
const issued = st => new Date(st.created_at || Date.now()).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

// ---------- on-screen card (preview) ----------
const brandFor = st => M.brand(st.unit === 'Bailey Caters' ? 'bailey' : 'cg');
export function cardHtml(st) {
  const s = brandFor(st), bz = s.key === 'bailey';
  return `<div class="idc-wrap${bz ? ' bz' : ''}"><div class="idc front">
      <div class="idc-top"><img src="${s.logo}" alt=""><div><b>${esc(s.name.toUpperCase())}</b><small>${esc(s.tagline)}</small></div><span>STAFF ID</span></div>
      <div class="idc-body"><div class="idc-photo">${st.photo ? `<img src="${st.photo}" alt="">` : `<i>${esc(initials(st.name))}</i>`}</div>
        <div class="idc-info"><b class="idc-name">${esc(st.name)}</b><span class="idc-role">${esc(M.ROLES[st.role] || st.role)}</span>
          <small>ID No.</small><b class="idc-no">${esc(st.staff_no || '—')}</b><small>Issued ${esc(issued(st))}</small></div></div>
      <div class="idc-bar">${st.staff_no ? barcodeSvg(st.staff_no) : ''}</div></div>
    <div class="idc back"><p><b>This card belongs to ${esc(s.name)}${bz ? ', a ' + esc(M.bizName()) + ' business' : ''}.</b> It must be carried at work and shown when asked. It is not transferable.</p>
      <p>If found, please return to:<br><b>${esc(s.name)}</b><br>${esc(s.address || '')}${s.phone ? '<br>Tel ' + esc(s.phone) : ''}${s.email ? '<br>' + esc(s.email) : ''}</p>
      ${st.phone ? `<p>Holder's phone: ${esc(st.phone)}</p>` : ''}
      <div class="idc-sign"><span></span>Authorised signature</div></div></div>`;
}
export function showCard(staffId) {
  const st = S.get('staff', staffId); if (!st) return;
  openModal(`${mhead('ID card · ' + esc(st.name))}${cardHtml(st)}
    ${st.photo ? '' : '<p class="mut small">Tip: add a photo in the staff details (Edit → Photo) so it shows on the card.</p>'}
    <div class="row" style="margin-top:12px"><button class="btn pri" data-act="idc_pdf" data-id="${st.id}">Card size: WhatsApp / PDF / Print</button><button class="btn" data-act="idc_a4" data-id="${st.id}">PDF on A4 paper</button></div>`, { wide: true });
}
acts.idc_pdf = el => { const st = S.get('staff', el.dataset.id); sendMenu({ title: 'ID card ' + (st.staff_no || '') + ' ' + st.name, phone: st.phone, phoneLabel: 'WhatsApp number (staff or print shop)', message: `${st.name}, your ${brandFor(st).name} staff ID card (${st.staff_no}) is attached.`, makePdf: () => cardPdf([st], 'card') }); };
acts.idc_a4 = el => cardPdf([S.get('staff', el.dataset.id)], 'a4').catch(e => toast(e.message));

// ---------- PDF: real card size 85.6 × 54 mm ----------
const CW = 85.6, CH = 54;
function drawFront(P, st, ox, oy, logos) {
  const b = brandFor(st), logo = logos[b.key], [cr, cg_, cb] = b.color, [dr, dg, db] = b.dark;
  P.setFillColor(255, 255, 255); P.rect(ox, oy, CW, CH, 'F');
  P.setFillColor(dr, dg, db); P.rect(ox, oy, CW, 13, 'F');
  P.setFillColor(cr, cg_, cb); P.rect(ox, oy + 13, CW, 0.9, 'F');
  if (logo) try { b.key === 'bailey' ? P.addImage(logo, 'JPEG', ox + 2, oy + 1.5, 17, 9.9) : P.addImage(logo, 'JPEG', ox + 3, oy + 1.8, 12.5, 9.2); } catch (e) {}
  P.setTextColor(255); P.setFont('helvetica', 'bold'); P.setFontSize(10.5); P.text(b.name.toUpperCase(), ox + (b.key === 'bailey' ? 21 : 18), oy + 6.2);
  P.setFont('helvetica', 'normal'); P.setFontSize(5.6); P.text(b.tagline || '', ox + (b.key === 'bailey' ? 21 : 18), oy + 9.6);
  P.setFont('helvetica', 'bold'); P.setFontSize(6); P.setTextColor(232, 180, 80); P.text('STAFF ID', ox + CW - 3, oy + 6.2, { align: 'right' });
  // photo
  const px = ox + 4, py = oy + 17, pw = 21, ph = 26.25;
  if (st.photo) try { P.addImage(st.photo, 'JPEG', px, py, pw, ph); } catch (e) {}
  else { P.setFillColor(240, 234, 231); P.rect(px, py, pw, ph, 'F'); P.setTextColor(150); P.setFontSize(16); P.text(initials(st.name), px + pw / 2, py + ph / 2 + 2, { align: 'center' }); }
  P.setDrawColor(cr, cg_, cb); P.setLineWidth(0.4); P.rect(px, py, pw, ph);
  // details
  const tx = ox + 29;
  P.setTextColor(20); P.setFont('helvetica', 'bold');
  let fs = 11; P.setFontSize(fs); while (P.getTextWidth(st.name) > CW - 32 && fs > 7) { fs -= 0.5; P.setFontSize(fs); }
  P.text(st.name, tx, oy + 21.5);
  P.setFontSize(7); P.setTextColor(cr, cg_, cb); P.text(String(M.ROLES[st.role] || st.role).toUpperCase(), tx, oy + 25.5);
  P.setTextColor(120); P.setFont('helvetica', 'normal'); P.setFontSize(5.5); P.text('ID No.', tx, oy + 30);
  P.setTextColor(20); P.setFont('helvetica', 'bold'); P.setFontSize(10); P.text(st.staff_no || '', tx, oy + 34.2);
  P.setTextColor(120); P.setFont('helvetica', 'normal'); P.setFontSize(5.5); P.text('Issued ' + issued(st), tx, oy + 37.6);
  // barcode
  if (st.staff_no) {
    const bits = barcodeBits(st.staff_no), bw = 51, bx = tx, by = oy + 40, bh = 8, m = bw / bits.length;
    P.setFillColor(0, 0, 0); let x = 0;
    for (const run of bits.match(/1+|0+/g)) { if (run[0] === '1') P.rect(bx + x * m, by, run.length * m, bh, 'F'); x += run.length; }
    P.setFontSize(5); P.setTextColor(90); P.text(st.staff_no, bx + bw / 2, by + bh + 2.6, { align: 'center' });
  }
  P.setDrawColor(210); P.setLineWidth(0.2); P.roundedRect(ox, oy, CW, CH, 3, 3);
}
function drawBack(P, st, ox, oy) {
  const s = brandFor(st), [cr, cg_, cb] = s.color;
  P.setFillColor(255, 255, 255); P.rect(ox, oy, CW, CH, 'F');
  P.setFillColor(cr, cg_, cb); P.rect(ox, oy, CW, 2, 'F');
  P.setTextColor(20); P.setFont('helvetica', 'bold'); P.setFontSize(6.5);
  P.text(P.splitTextToSize('This card belongs to ' + s.name + (s.key === 'bailey' ? ', a ' + M.bizName() + ' business' : '') + '. It must be carried at work and shown when asked. It is not transferable.', CW - 10), ox + 5, oy + 7);
  P.setFont('helvetica', 'normal'); P.setFontSize(6); P.setTextColor(60);
  const lines = ['If found, please return to:', s.name, ...P.splitTextToSize(s.address || '', CW - 10), s.phone ? 'Tel ' + s.phone : '', s.email || ''].filter(Boolean);
  P.text(lines, ox + 5, oy + 15.5);
  if (st.phone) P.text("Holder's phone: " + st.phone, ox + 5, oy + 15.5 + lines.length * 2.6 + 1.5);
  P.setDrawColor(120); P.setLineWidth(0.25); P.line(ox + 45, oy + 46, ox + CW - 5, oy + 46);
  P.setFontSize(5.5); P.setTextColor(110); P.text('Authorised signature', ox + (45 + CW - 5) / 2, oy + 49, { align: 'center' });
  P.setFontSize(5.5); P.text(st.staff_no || '', ox + 5, oy + 49);
  P.setDrawColor(210); P.setLineWidth(0.2); P.roundedRect(ox, oy, CW, CH, 3, 3);
}
// mode 'card': one card per page (front, then back) — for a card printer or print shop.
// mode 'a4': up to 8 cards per A4 page, then a page of backs lined up for two-sided printing; cut along the edges.
export async function cardPdf(list, mode = 'card') {
  list = list.filter(Boolean); if (!list.length) return;
  for (const st of list) if (!st.staff_no) { ensureStaffNo(st); S.save('staff', st); }
  await loadPdf();
  const logos = { cg: await logoData('img/logo.jpg'), bailey: await logoData('img/bailey.jpg') }, J = window.jspdf.jsPDF;
  let P;
  if (mode === 'card') {
    P = plainPdf(new J({ unit: 'mm', format: [CW, CH], orientation: 'landscape' }));
    list.forEach((st, i) => { if (i) P.addPage([CW, CH], 'landscape'); drawFront(P, st, 0, 0, logos); P.addPage([CW, CH], 'landscape'); drawBack(P, st, 0, 0); });
  } else {
    P = plainPdf(new J({ unit: 'mm', format: 'a4' }));
    const gx = 14, gy = 18, cols = 2, rows = 4, gap = 8;
    for (let k = 0; k < list.length; k += cols * rows) {
      if (k) P.addPage();
      const chunk = list.slice(k, k + cols * rows);
      chunk.forEach((st, i) => drawFront(P, st, gx + (i % cols) * (CW + gap), gy + Math.floor(i / cols) * (CH + gap), logos));
      P.setFontSize(7); P.setTextColor(140); P.text('Fronts. Print the next page on the back of this sheet, then cut out the cards.', 105, 10, { align: 'center' });
      P.addPage();
      // backs mirrored left-right so they line up when printed on the other side
      chunk.forEach((st, i) => drawBack(P, st, gx + (cols - 1 - (i % cols)) * (CW + gap), gy + Math.floor(i / cols) * (CH + gap)));
    }
  }
  const name = list.length === 1 ? `ID card ${list[0].staff_no} ${list[0].name}` : `Staff ID cards (${list.length})`;
  await saveBlob(P.output('blob'), name.replace(/[\/\\:*?"<>|]/g, '-') + '.pdf', 'application/pdf');
}

// Printing, PDF and sharing for receipts, bills and kitchen slips.
import { $, esc, toast } from './util.js';

export function printText(text, withLogo = true) {
  const p = $('#printarea');
  p.innerHTML = (withLogo ? '<img src="img/logo.jpg" alt="">' : '') + esc(text);
  setTimeout(() => window.print(), 60);
}

let jspdfP = null;
const loadPdf = () => window.jspdf ? Promise.resolve() : (jspdfP || (jspdfP = new Promise((res, rej) => {
  const s = document.createElement('script'); s.src = 'vendor/jspdf.umd.min.js'; s.onload = res; s.onerror = () => { jspdfP = null; rej(new Error('PDF maker did not load')); };
  document.head.append(s);
})));
async function logoData() {
  try { const b = await (await fetch('img/logo.jpg')).blob(); return await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); } catch (e) { return null; }
}

// Receipt-sized PDF (80 mm wide), saved or shared.
export async function receiptPdf(text, filename, withLogo = true) {
  await loadPdf();
  const lines = text.replace(/[   ]/g, ' ').split('\n'), lh = 4.2, top = withLogo ? 38 : 10;
  const d = new window.jspdf.jsPDF({ unit: 'mm', format: [80, top + lines.length * lh + 10] });
  const logo = withLogo ? await logoData() : null;
  if (logo) try { d.addImage(logo, 'JPEG', 22, 4, 36, 26.5); } catch (e) {}
  d.setFont('courier', 'normal'); d.setFontSize(9);
  lines.forEach((l, i) => d.text(l, 6, top + i * lh));
  await saveBlob(d.output('blob'), filename, 'application/pdf');
}

export async function saveBlob(blob, filename, type) {
  const file = new File([blob], filename, { type });
  if (/Android|iPhone|iPad/i.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const u = URL.createObjectURL(file), a = document.createElement('a');
  a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 30000);
  toast('Saved ' + filename);
}

export async function shareText(text, title) {
  if (navigator.share) { try { await navigator.share({ title, text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text); toast('Copied. Paste it in WhatsApp or SMS.'); } catch (e) { toast('Could not copy'); }
}

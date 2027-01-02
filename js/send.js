// One "Send" window for every document: WhatsApp message, PDF to WhatsApp (or any app), save PDF, print.
import * as M from './model.js';
import { $, esc, toast } from './util.js';
import { acts, openModal, mhead } from './ui.js';
import { capturePdf, downloadBlob } from './print.js';

// Liberian numbers: 0777 123 456 → 231777123456 (WhatsApp needs the country code, no + or spaces).
export function waNumber(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0') && d.length === 10) d = '231' + d.slice(1);
  else if (d.length === 9 && /^[78]/.test(d)) d = '231' + d;
  return d;
}

let job = null;
/**
 * opts: { title, message (text for WhatsApp), makePdf: async () => (calls a PDF maker), print: () => void (optional),
 *         phone, phoneLabel }
 */
export function sendMenu(opts) {
  if (window.__DEMO__ && opts.message && !/TRAINING DEMO/.test(opts.message)) opts.message = '[TRAINING DEMO — not real]\n' + opts.message;
  job = opts; job.size = job.size || 'a4';
  const canShareFiles = !!(navigator.canShare && window.File && navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }));
  openModal(`${mhead(esc(opts.title))}
    <label class="f">${esc(opts.phoneLabel || "Customer's WhatsApp number")}<input id="sd-ph" type="tel" inputmode="tel" value="${esc(opts.phone || '')}" placeholder="0777 123 456 (leave empty to choose in WhatsApp)"></label>
    <div class="grid2" style="gap:10px">
      <button class="btn go lg" data-act="sd_wa">💬 WhatsApp message</button>
      ${opts.makePdfSlip ? `<div class="chips" style="grid-column:1/-1"><span class="mut small" style="align-self:center">PDF style:</span><button class="chip${job.size !== 'slip' ? ' on' : ''}" data-act="sd_size" data-v="a4">A4 page with letterhead</button><button class="chip${job.size === 'slip' ? ' on' : ''}" data-act="sd_size" data-v="slip">Small till slip</button></div>` : ''}
      ${opts.makePdf ? `<button class="btn go lg" data-act="sd_wapdf">📄 Send PDF${canShareFiles ? ' (WhatsApp…)' : ''}</button>` : '<span></span>'}
      ${opts.makePdf ? '<button class="btn" data-act="sd_save">⬇ Save as PDF</button>' : '<span></span>'}
      <button class="btn" data-act="sd_print">🖨 Print</button></div>
    <p class="mut small" style="margin-top:12px">${canShareFiles ? '“Send PDF” opens your phone’s share list: choose WhatsApp, then the customer.' : 'On this device the PDF is saved first; in WhatsApp tap 📎 to attach it.'} “WhatsApp message” sends the details as text.</p>`);
}
const phone = () => waNumber(($('#sd-ph') || {}).value);
const waUrl = text => `https://wa.me/${phone()}?text=${encodeURIComponent(text)}`;
async function makeFile() {
  const r = await capturePdf(job.size === 'slip' && job.makePdfSlip ? job.makePdfSlip : job.makePdf);
  if (!r) throw new Error('Could not make the PDF');
  return new File([r.blob], r.filename, { type: 'application/pdf' });
}
acts.sd_size = el => { const ph = ($('#sd-ph') || {}).value; job.size = el.dataset.v; job.phone = ph; sendMenu(job); };
acts.sd_wa = () => { window.open(waUrl(job.message), '_blank'); M.log('Sent by WhatsApp', job.title); };
acts.sd_wapdf = async () => {
  try {
    const f = await makeFile();
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: job.title, text: job.title }); M.log('Sent PDF', job.title); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    downloadBlob(f, f.name);
    window.open(waUrl(job.title + ' is attached as a PDF.'), '_blank');
    toast('PDF saved. In WhatsApp, tap 📎 and attach "' + f.name + '"');
    M.log('Sent PDF', job.title);
  } catch (e) { toast(e.message); }
};
acts.sd_save = async () => { try { const f = await makeFile(); downloadBlob(f, f.name); toast('Saved ' + f.name); } catch (e) { toast(e.message); } };
acts.sd_print = async () => {
  if (job.print) return job.print();
  const w = window.open('', '_blank');        // opened now, so the browser does not block it
  try { const f = await makeFile(); const u = URL.createObjectURL(f); if (w) w.location = u; else downloadBlob(f, f.name); }
  catch (e) { if (w) w.close(); toast(e.message); }
};

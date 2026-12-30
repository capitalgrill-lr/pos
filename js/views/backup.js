// Backups. Three layers:
//  1. Every manager/owner device keeps its own copies of everything (last 3), made automatically once a day
//     and when the day is closed. They survive even if the internet or the cloud database has a problem.
//  2. "Download / send backup" saves the file to the phone, a flash drive, email or WhatsApp.
//  3. A reminder on the dashboard when nobody has downloaded a backup for 7 days.
import * as S from '../store.js';
import * as M from '../model.js';
import { esc, dtm, toast } from '../util.js';
import { A, acts, render } from '../ui.js';

const KEEP = 3, DAY = 24 * 3600000;
const canBackup = u => u && M.ownerOK(u);
export async function backupData() {
  const { TABLES } = await import('../sync.js');
  const out = { app: 'cgpos2', version: 1, exported_at: new Date().toISOString(), exported_by: (A.user || {}).name, device: (S.meta.device || {}).name, business: S.meta.business || null, tables: {} };
  let n = 0;
  for (const t of TABLES) { out.tables[t] = S.rawAll(t); n += out.tables[t].length; }
  return { out, n };
}
const fileName = d => `Capital Grill backup ${new Date(d).toISOString().slice(0, 10)}.json`;
export async function downloadBackup() {
  const { saveBlob } = await import('../print.js');
  const { out, n } = await backupData();
  await saveBlob(new Blob([JSON.stringify(out)], { type: 'application/json' }), fileName(Date.now()), 'application/json');
  await S.setMeta('lastBackup', Date.now()); M.log('Downloaded a backup', n + ' records');
  if (S.pendingCount()) toast('Backup saved. Note: ' + S.pendingCount() + ' change(s) on this device are not uploaded yet (they are in the backup).');
}
export async function deviceCopy(why) {
  const { out, n } = await backupData();
  const list = (S.meta.devBackups || []).slice(-(KEEP - 1));
  list.push({ at: Date.now(), n, why, by: out.exported_by, data: JSON.stringify(out) });
  try { await S.setMeta('devBackups', list); await S.setMeta('lastDevBackup', Date.now()); } catch (e) { /* storage full: keep going */ }
}
let busy = false;
// Called as the app runs: one copy on this device per day.
export async function autoBackupTick() {
  if (busy || !canBackup(A.user) || !S.meta.business) return;
  if (Date.now() - (S.meta.lastDevBackup || 0) < DAY) return;
  busy = true; try { await deviceCopy('daily'); } finally { busy = false; }
}
export function backupReminder() {
  if (!A.user || (S.meta.account || {}).role !== 'owner' && A.user.role !== 'owner') return '';
  const last = S.meta.lastBackup || 0;
  if (Date.now() - last < 7 * DAY) return '';
  return `<div class="warnbox" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><span>💾 ${last ? 'No backup has been downloaded on this device for ' + Math.floor((Date.now() - last) / DAY) + ' days.' : 'No backup has been downloaded on this device yet.'} Save one to your phone, email or a flash drive.</span><button class="btn sm go" data-act="bk_dl">Save backup now</button></div>`;
}
export function backupCard() {
  const copies = (S.meta.devBackups || []).slice().reverse();
  return `<div class="card" style="max-width:720px;margin-top:16px"><h2>Backup</h2>
    <p class="mut small">This device keeps its own copy of everything automatically: once a day and when the day is closed (last ${KEEP} copies). For full safety, also save a copy away from this device every week — on your phone, email, WhatsApp or a flash drive.${S.meta.lastBackup ? '<br>Last saved from this device: <b>' + dtm(S.meta.lastBackup) + '</b>' : ''}</p>
    <button class="btn go" data-act="bk_dl">💾 Save / send backup now</button>
    ${copies.length ? `<h3 style="margin-top:14px">Copies on this device</h3><div class="list">${copies.map((c, i) => `<div class="li"><div class="grow"><b>${dtm(c.at)}</b><br><span class="mut small">${c.n} records · ${c.why === 'day closed' ? 'when the day was closed' : 'automatic daily copy'}${c.by ? ' · ' + esc(c.by) : ''}</span></div><button class="btn sm" data-act="bk_copy" data-i="${copies.length - 1 - i}">Save this copy</button></div>`).join('')}</div>
      <p class="mut small">To restore a copy: save it, then use Settings → Old data → choose the file.</p>` : ''}</div>`;
}
acts.bk_dl = async () => { await downloadBackup(); render(); };
acts.bk_copy = async el => {
  const c = (S.meta.devBackups || [])[Number(el.dataset.i)]; if (!c) return;
  const { saveBlob } = await import('../print.js');
  await saveBlob(new Blob([c.data], { type: 'application/json' }), fileName(c.at), 'application/json');
  await S.setMeta('lastBackup', Date.now()); render();
};

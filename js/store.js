// The local copy of the business data. Every screen reads from here;
// every change is saved here first, then uploaded by sync.js.
import * as db from './db.js';
import { uuid, nowIso } from './util.js';

const T = new Map();                 // table -> Map(id -> row)
const outbox = new Map();            // "table:id" -> { t, row, rev }
const listeners = new Set();
export const meta = {};              // device, business, cursors…
export const ctx = { actor: '', kick: null };

const tab = t => { if (!T.has(t)) T.set(t, new Map()); return T.get(t); };

export async function load() {
  for (const { key, value } of await db.entries('rows')) tab(key.slice(0, key.indexOf(':'))).set(value.id, value);
  for (const { key, value } of await db.entries('outbox')) outbox.set(key, value);
  for (const { key, value } of await db.entries('meta')) meta[key] = value;
}

export const all = (t, f) => { const a = []; for (const r of tab(t).values()) if (!r.deleted && (!f || f(r))) a.push(r); return a; };
export const get = (t, id) => { const r = id && tab(t).get(id); return r && !r.deleted ? r : null; };
export const raw = (t, id) => tab(t).get(id) || null;
export const rawAll = t => [...tab(t).values()];

// Save (create or change) a record locally and queue it for upload.
export function save(t, row) {
  if (!row.id) row.id = uuid();
  const now = nowIso();
  if (!row.created_at) row.created_at = now;
  row.updated_at = now;
  if (!row.created_by && ctx.actor) row.created_by = ctx.actor;
  if (!row.device && meta.device) row.device = meta.device.code;
  const key = t + ':' + row.id;
  tab(t).set(row.id, row);
  db.put('rows', key, row);
  const rev = (outbox.get(key)?.rev || 0) + 1;
  const item = { t, row: JSON.parse(JSON.stringify(row)), rev };
  outbox.set(key, item); db.put('outbox', key, item);
  emit(t);
  if (ctx.kick) ctx.kick();
  return row;
}
export const remove = (t, row) => save(t, Object.assign(row, { deleted: true }));

export const pendingCount = () => outbox.size;
export const outboxItems = () => [...outbox.entries()];
export async function markPushed(key, rev) {
  const o = outbox.get(key);
  if (o && o.rev === rev) { outbox.delete(key); await db.del('outbox', key); }
}
export async function dropOutbox(key) { outbox.delete(key); await db.del('outbox', key); }

// Apply records that came from the online database (other devices).
export async function applyRemote(t, rows) {
  const pairs = []; let changed = false;
  for (const r of rows) {
    if (!r || !r.id) continue;
    const key = t + ':' + r.id;
    if (outbox.has(key)) continue;            // our own newer change is still waiting to upload
    const cur = tab(t).get(r.id);
    // Never go back to an older copy (e.g. a slow download that started before our last change
    // was uploaded). updated_at is always the server's clock, so this comparison is safe.
    if (cur && cur.updated_at && r.updated_at && r.updated_at < cur.updated_at) continue;
    tab(t).set(r.id, r); pairs.push([key, r]); changed = true;
  }
  await db.putMany('rows', pairs);
  if (changed) emit(t);
}
// After an upload: take the server's copy (with the server's time) for each record we sent,
// unless we changed that record again while it was uploading. Done in one step, so nothing
// older can slip in between.
export async function acceptPushed(t, sent, rows) {
  const byId = new Map((rows || []).map(r => [r.id, r])), pairs = [], gone = [];
  for (const [key, o] of sent) {
    const cur = outbox.get(key); if (!cur || cur.rev !== o.rev) continue;   // changed again: keep ours, upload again
    outbox.delete(key); gone.push(key);
    const r = byId.get(o.row.id); if (r) { tab(t).set(r.id, r); pairs.push([key, r]); }
  }
  for (const k of gone) await db.del('outbox', k);
  await db.putMany('rows', pairs);
  if (pairs.length) emit(t);
}

export async function setMeta(k, v) { meta[k] = v; await db.put('meta', k, v); emit('meta'); }

export const on = fn => { listeners.add(fn); return () => listeners.delete(fn); };
export function emit(t) { for (const f of listeners) { try { f(t); } catch (e) { console.error(e); } } }

// Wipe this device (used when signing a device out).
export async function wipe() {
  T.clear(); outbox.clear(); for (const k in meta) delete meta[k];
  await Promise.all(['rows', 'outbox', 'meta'].map(s => db.clear(s)));
}

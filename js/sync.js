// Keeps this device and the online database in step.
// Upload: local changes waiting in the outbox. Download: anything changed since the last check.
// Live: other devices' changes arrive within seconds while online.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import * as S from './store.js';
import { debounce } from './util.js';

export const TABLES = ['staff', 'devices', 'customers', 'suppliers', 'categories', 'menu_items', 'floor_tables',
  'orders', 'order_items', 'payments', 'kitchen_tickets', 'reservations', 'rooms', 'stays', 'documents',
  'expenses', 'cash_counts', 'rates', 'stock_items', 'stock_moves', 'attendance', 'activity_log', 'events', 'rewards', 'club_messages', 'feedback', 'promos',
  'shifts', 'purchases', 'payroll', 'staff_money', 'rota'];

export const status = { syncing: false, last: 0, error: '', online: navigator.onLine };
let sb = null, live = null, timer = null;

export function client() {
  if (window.__MOCK_SB__) return window.__MOCK_SB__;            // used by automated tests only
  if (!sb && window.supabase) sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'cgpos-auth' },
  });
  return sb;
}

export async function signIn(email, password) {
  const { data, error } = await client().auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Wrong email or password' : error.message);
  return data;
}
// Check the owner's email and password without changing who this device is signed in as.
// Used to reset a forgotten PIN. Needs internet.
export async function verifyOwner(email, password) {
  if (window.__MOCK_SB__) { const m = window.__MOCK_SB__; const r = await m.auth.signInWithPassword({ email, password }); if (r.error) throw new Error('Wrong email or password'); return 'owner'; }
  if (!window.supabase) throw new Error('Not ready. Check the internet and try again.');
  const tmp = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'cgpos-verify' } });
  const { error } = await tmp.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Wrong email or password' : error.message);
  const { data: role } = await tmp.rpc('my_role');
  try { await tmp.auth.signOut({ scope: 'local' }); } catch (e) {}
  if (role !== 'owner') throw new Error('That is not the owner login.');
  return role;
}
export async function signOut() { try { await client().auth.signOut(); } catch (e) { /* offline */ } }
export async function rpc(fn, args) {
  const { data, error } = await client().rpc(fn, args || {});
  if (error) throw new Error(error.message);
  return data;
}
async function hasSession() {
  try { const { data } = await client().auth.getSession(); return !!data.session; } catch (e) { return false; }
}

const SCHEMA = /could not find the .*(column|table)|does not exist|schema cache|violates check constraint/i;
let keepErr = '';
async function push() {
  keepErr = '';
  const items = S.outboxItems(); if (!items.length) return;
  const byTable = {};
  for (const [key, o] of items) (byTable[o.t] = byTable[o.t] || []).push([key, o]);
  for (const t of Object.keys(byTable)) {
    const list = byTable[t];
    for (let i = 0; i < list.length; i += 200) {
      const chunk = list.slice(i, i + 200);
      const { data, error } = await client().from(t).upsert(chunk.map(([, o]) => o.row), { onConflict: 'id' }).select();
      if (!error) { await S.acceptPushed(t, chunk, data); continue; }
      // One bad record must not block everything: try them one by one.
      for (const [key, o] of chunk) {
        const r = await client().from(t).upsert([o.row], { onConflict: 'id' }).select();
        if (!r.error) await S.acceptPushed(t, [[key, o]], r.data);
        else if (/network|fetch|Failed/i.test(r.error.message || '')) throw r.error;
        else if (SCHEMA.test(r.error.message || '') || /^(PGRST20[45]|42P01|42703)$/.test(r.error.code || '')) {
          // The database has not been updated for this version yet: keep the record and try again later.
          await S.setMeta('dbUpdate', { at: Date.now(), table: t, msg: r.error.message }); keepErr = 'Database update needed (see Settings → Device & sync)';
        } else {
          const errs = S.meta.syncErrors || [];
          errs.push({ at: Date.now(), table: t, id: o.row.id, msg: r.error.message });
          await S.setMeta('syncErrors', errs.slice(-50));
          await S.dropOutbox(key);
        }
      }
    }
  }
}

let pullSchemaErr = false;
async function pull() {
  pullSchemaErr = false;
  for (const t of TABLES) {
    let cur = S.meta['cur_' + t] || '1970-01-01T00:00:00Z';
    for (let guard = 0; guard < 200; guard++) {
      const { data, error } = await client().from(t).select('*').gt('updated_at', cur).order('updated_at', { ascending: true }).limit(1000);
      if (error && (SCHEMA.test(error.message || '') || /^(PGRST205|42P01)$/.test(error.code || ''))) { await S.setMeta('dbUpdate', { at: Date.now(), table: t, msg: error.message }); pullSchemaErr = true; break; }
      if (error) throw error;
      if (!data || !data.length) break;
      await S.applyRemote(t, data);
      cur = data[data.length - 1].updated_at;
      await S.setMeta('cur_' + t, cur);
      if (data.length < 1000) break;
    }
  }
  const { data, error } = await client().from('businesses').select('*').limit(1);
  if (!error && data && data[0]) await S.setMeta('business', data[0]);
}

function startLive() {
  if (live || !client().channel) return;
  live = client().channel('cgpos-live')
    .on('postgres_changes', { event: '*', schema: 'public' }, p => { if (p.new && p.new.id && TABLES.includes(p.table)) S.applyRemote(p.table, [p.new]); })
    .subscribe();
}

export async function run() {
  status.online = navigator.onLine;
  if (status.syncing || !status.online) { S.emit('sync'); return; }
  status.syncing = true; S.emit('sync');
  try {
    if (!(await hasSession())) throw new Error('This device is signed out. Sign in again in Settings → Device.');
    await push();
    await pull();
    startLive();
    await deviceCheck();
    status.last = Date.now(); status.error = keepErr || (pullSchemaErr ? 'Database update needed (see Settings → Device & sync)' : '');
    if (!keepErr && !pullSchemaErr && S.meta.dbUpdate) await S.setMeta('dbUpdate', null);
  } catch (e) {
    status.error = (e && e.message) || String(e);
  } finally {
    status.syncing = false; S.emit('sync');
  }
}

export function start() {
  S.ctx.kick = debounce(run, 700);
  addEventListener('online', () => { status.online = true; run(); });
  addEventListener('offline', () => { status.online = false; S.emit('sync'); });
  clearInterval(timer); timer = setInterval(run, 20000);
  run();
}

// First download right after a device signs in (shows progress).
export async function firstPull(onStep) {
  for (const t of TABLES) {
    onStep && onStep(t);
    let cur = '1970-01-01T00:00:00Z';
    for (let guard = 0; guard < 200; guard++) {
      const { data, error } = await client().from(t).select('*').gt('updated_at', cur).order('updated_at', { ascending: true }).limit(1000);
      if (error && (SCHEMA.test(error.message || '') || /^(PGRST205|42P01)$/.test(error.code || ''))) { await S.setMeta('dbUpdate', { at: Date.now(), table: t, msg: error.message }); pullSchemaErr = true; break; }
      if (error) throw error;
      if (!data || !data.length) break;
      await S.applyRemote(t, data);
      cur = data[data.length - 1].updated_at;
      await S.setMeta('cur_' + t, cur);
      if (data.length < 1000) break;
    }
  }
  const { data } = await client().from('businesses').select('*').limit(1);
  if (data && data[0]) await S.setMeta('business', data[0]);
}

export async function saveBusinessSettings(settings) {
  const b = S.meta.business; if (!b) throw new Error('Not set up');
  const { data, error } = await client().from('businesses').update({ settings }).eq('id', b.id).select();
  if (error) throw new Error(error.message);
  if (!data || !data.length) throw new Error('Only the owner login can change these settings');
  await S.setMeta('business', data[0]);
}

// The owner removed this device: upload anything left, then sign it out and clear it.
// Otherwise note when it was last online (at most every 10 minutes).
async function deviceCheck() {
  const me = S.meta.device; if (!me || !me.id) return;
  const row = S.raw('devices', me.id);
  if (row && row.deleted) {
    if (S.pendingCount()) return;   // upload first, next round signs out
    try { localStorage.setItem('cgpos-removed', `This device ("${row.name}") was removed by the owner. Ask the owner if it should be set up again.`); localStorage.removeItem('cgpos-user'); } catch (e) {}
    await signOut(); await S.wipe(); location.reload(); return;
  }
  if (row && (!row.last_seen || Date.now() - new Date(row.last_seen) > 6e5)) { row.last_seen = new Date().toISOString(); S.save('devices', row); }
}

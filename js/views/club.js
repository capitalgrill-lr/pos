// Rewards Club: customer retention.
// Customers join by scanning a QR code (join.html) and get a welcome reward. The app then lines up the
// right message for the right person at the right time (welcome, "we still owe you", thank-you + review,
// birthday treat, bring-a-friend, win-back, expiring rewards) and staff send each one with one tap
// (WhatsApp, SMS or email). Promotions go to many customers at once for slow hours.
import * as S from '../store.js';
import * as M from '../model.js';
import * as Y from '../sync.js';
import { $, esc, usd, money, nowIso, toast, dtm, uuid, dayKey } from '../util.js';
import { A, acts, inputs, render, openModal, closeModal, mhead, ask } from '../ui.js';
import { waNumber } from '../send.js';
import * as K from '../pdfkit.js';
import { saveBlob } from '../print.js';

export const CLUB = { enabled: false, welcome_title: 'Free appetizer', welcome_value: 5, valid_days: 14, reminder_days: 7,
  birthday_title: 'Free dessert or birthday cake', birthday_value: 5, friend_pct: 15, friend_days: 30, winback_days: 30, review_url: '', wa: '' };
export const club = () => ({ ...CLUB, ...(M.settings().club || {}) });
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const fmtD = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
const first = c => String(c.name || '').split(' ')[0];
const base = () => location.origin + location.pathname.replace(/[^/]*$/, '');
export const joinUrl = ref => base() + 'join.html?b=' + ((S.meta.business || {}).id || '') + (ref ? '&ref=' + ref : '');
const feedbackUrl = c => base() + 'feedback.html?b=' + ((S.meta.business || {}).id || '') + '&m=' + (c.code || '');
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newCode() { for (;;) { let c = ''; for (let i = 0; i < 6; i++) c += ALPHA[Math.floor(Math.random() * ALPHA.length)]; if (!S.all('rewards', r => r.code === c).length) return c; } }
const members = () => S.all('customers', c => c.club);
const sentKey = (c, kind, key) => S.all('club_messages', m => m.customer_id === c.id && m.kind === kind && m.key === key)[0];
const visits = c => S.all('orders', o => o.customer_id === c.id && o.status === 'paid').sort((a, b) => b.closed_at.localeCompare(a.closed_at));
const rewardsOf = c => S.all('rewards', r => r.customer_id === c.id);
const daysUntilBirthday = c => {
  if (!c.birthday) return null;
  const t = new Date(today() + 'T12:00:00'), [, m, d] = c.birthday.split('-').map(Number);
  let b = new Date(t.getFullYear(), m - 1, d, 12); if (b < t) b = new Date(t.getFullYear() + 1, m - 1, d, 12);
  return Math.round((b - t) / 86400000);
};
const bdayThisYear = c => { const [, m, d] = c.birthday.split('-'); const y = new Date().getFullYear(); const s = `${y}-${m}-${d}`; return s < addDays(today(), -10) ? `${y + 1}-${m}-${d}` : s; };

// Make a reward (voucher) for a customer.
export function giveReward(c, kind, title, offer, value, from, until, sourceId) {
  return S.save('rewards', { customer_id: c.id, code: newCode(), kind, title, offer, value: Number(value) || 0, valid_from: from || today(), valid_until: until, status: 'active', source_id: sourceId || null });
}

// ---------------- what should be sent today ----------------
export function followUps() {
  const k = club(), out = [], t = today(), biz = M.bizName();
  if (!k.enabled) return out;
  for (const c of members()) {
    if (!c.phone && !c.email) continue;
    if (c.consent === false) continue;
    const rw = rewardsOf(c), welcome = rw.find(r => r.kind === 'welcome'), v = visits(c);
    const add = (kind, key, label, text, extra = {}) => { if (!sentKey(c, kind, key)) out.push({ c, kind, key, label, text, ...extra }); };
    // 1. welcome
    if (welcome && welcome.status === 'active' && welcome.valid_until >= t)
      add('welcome', welcome.id, 'New member · send welcome', `Welcome to the ${biz} Rewards Club, ${first(c)}! 🎉\n\nYour welcome gift: *${welcome.title}* on your next visit.\nYour code: *${welcome.code}*\nValid until ${fmtD(welcome.valid_until)}.\n\nJust show this message to the cashier before you pay. See you soon! 🍽️`, { prio: 1 });
    // 2. we still owe you
    if (welcome && welcome.status === 'active' && welcome.valid_until >= t && addDays(welcome.created_at.slice(0, 10), k.reminder_days) <= t && sentKey(c, 'welcome', welcome.id))
      add('remind', welcome.id, `Joined ${k.reminder_days}+ days ago · gift not used yet`, `Hi ${first(c)}, we still owe you a *${welcome.title.toLowerCase()}*! 🎁\n\nYour code *${welcome.code}* is waiting, valid until ${fmtD(welcome.valid_until)}. Come and enjoy it with us this week. 😊\n\n— ${biz}`, { prio: 4 });
    // 3. any reward about to expire
    for (const r of rw) if (r.status === 'active' && r.valid_until >= t && r.valid_until <= addDays(t, 2) && r.kind !== 'promo')
      add('expiring', r.id, `${r.title} expires ${fmtD(r.valid_until)}`, `Last chance, ${first(c)}! ⏰ Your *${r.title}* (code *${r.code}*) expires on ${fmtD(r.valid_until)}. We'd love to see you before then!\n\n— ${biz}`, { prio: 2 });
    // 4. thank you + rating after a visit (last 3 days)
    const last = v[0];
    if (last && last.closed_at.slice(0, 10) >= addDays(t, -3))
      add('thanks', last.id, `Visited ${dtm(last.closed_at)} · ask for a rating`, `Thank you for visiting ${biz}, ${first(c)}! 🙏\n\nHow was everything? Please rate us — it takes 10 seconds:\n${feedbackUrl(c)}`, { prio: 3 });
    // 5. bring a friend (after they used their welcome gift)
    if (welcome && welcome.status === 'used' && c.code)
      add('friend', c.id, 'Used welcome gift · invite a friend', `Thanks for coming in, ${first(c)}! 🎉\n\nBring a friend next time: when you come in *together you both get ${k.friend_pct}% off*. Send them this link to join:\n${joinUrl(c.code)}`, { prio: 5 });
    // 6. reward unlocked by a friend (or any reward made by staff) not announced yet
    for (const r of rw) if (r.status === 'active' && ['friend', 'custom'].includes(r.kind) && r.valid_until >= t)
      add('reward', r.id, `New reward: ${r.title}`, `Good news, ${first(c)}! 🎁 You've unlocked *${r.title}*.\nCode: *${r.code}* · valid until ${fmtD(r.valid_until)}.\n\n— ${biz}`, { prio: 2 });
    // 7. birthday: offer a week before, reminder on the day
    const dub = daysUntilBirthday(c);
    if (dub != null) {
      const yk = bdayThisYear(c).slice(0, 4);
      if (dub <= 7 && dub >= 1) add('bday', yk, `Birthday in ${dub} day(s) · send birthday treat`, null, { prio: 2, birthday: true });
      if (dub === 0) add('bdayday', yk, 'Birthday TODAY 🎂', null, { prio: 1, birthday: true });
    }
    // 8. we miss you
    const lastSeen = (last && last.closed_at.slice(0, 10)) || (c.joined_at || '').slice(0, 10);
    if (lastSeen && lastSeen <= addDays(t, -k.winback_days))
      add('winback', t.slice(0, 7), `Not seen for ${Math.round((new Date(t) - new Date(lastSeen)) / 86400000)} days`, `We miss you, ${first(c)}! 😊 It's been a while since your last visit to ${biz}. Come by this week — your table is waiting. 🍽️`, { prio: 6 });
  }
  return out.sort((a, b) => a.prio - b.prio);
}

// Birthday messages need a reward code, made when the message is sent.
function birthdayText(f) {
  const k = club(), c = f.c, bd = bdayThisYear(c), biz = M.bizName();
  let r = rewardsOf(c).find(x => x.kind === 'birthday' && x.valid_until >= bd && x.valid_from <= bd);
  if (!r) r = giveReward(c, 'birthday', k.birthday_title, 'free_item', k.birthday_value, addDays(bd, -7), addDays(bd, 7));
  return f.kind === 'bday'
    ? `Happy early birthday, ${first(c)}! 🎂🎉\n\n${biz} would love to celebrate you: enjoy a *${r.title}* on us, any day from ${fmtD(r.valid_from)} to ${fmtD(r.valid_until)}.\nYour code: *${r.code}*\n\nBook your table or just come in. 🥳`
    : `Happy birthday, ${first(c)}! 🎉🎂\n\nToday is your day — don't forget your *${r.title}* at ${biz}.\nCode: *${r.code}* · valid until ${fmtD(r.valid_until)}.\n\nWe can't wait to celebrate with you!`;
}

// ---------------- the screen ----------------
export const goTab = t => { tab = t; };
let tab = 'today', q = '';
const TABS = [['today', 'Today'], ['members', 'Members'], ['rewards', 'Rewards'], ['promos', 'Promotions'], ['feedback', 'Feedback'], ['setup', 'Set-up & QR']];
export function vClub() {
  const k = club();
  const head = `<div class="page-h"><div><h1>Rewards Club</h1><span class="mut small">${k.enabled ? '<span class="tag green">ON</span> customers can join by scanning your QR code' : '<span class="tag red">OFF</span> turn it on in Set-up & QR'}</span></div>
    <button class="btn" data-act="cl_poster">🖨 QR poster</button></div>
    <div class="chips" style="margin-bottom:14px">${TABS.map(([t, l]) => `<button class="chip${tab === t ? ' on' : ''}" data-act="cl_tab" data-v="${t}">${l}${t === 'today' ? ' (' + followUps().length + ')' : ''}</button>`).join('')}</div>`;
  return head + ({ today: vToday, members: vMembers, rewards: vRewards, promos: vPromos, feedback: vFeedback, setup: vSetup })[tab]();
}
acts.cl_tab = el => { tab = el.dataset.v; render(); };

function stats() {
  const m = members(), t = today(), month = t.slice(0, 7), rw = S.all('rewards');
  const used = rw.filter(r => r.status === 'used'), fb = S.all('feedback');
  const memberIds = new Set(m.map(c => c.id)), mOrders = S.all('orders', o => o.status === 'paid' && memberIds.has(o.customer_id) && (o.closed_at || '').startsWith(month));
  return { members: m.length, newMonth: m.filter(c => (c.joined_at || '').startsWith(month)).length, issued: rw.length, used: used.length,
    rate: fb.length ? fb.reduce((a, f) => a + Number(f.stars), 0) / fb.length : null, fb: fb.length, visits: mOrders.length, sales: mOrders.reduce((a, o) => a + Number(o.total_usd || 0), 0) };
}
function vToday() {
  const s = stats(), list = followUps();
  return `<div class="cards3" style="margin-bottom:14px">
      <div class="card"><small class="mut">Members</small><div class="big num">${s.members}</div><span class="mut small">${s.newMonth} joined this month</span></div>
      <div class="card"><small class="mut">Rewards used</small><div class="big num">${s.used} / ${s.issued}</div><span class="mut small">${s.issued ? Math.round(s.used / s.issued * 100) : 0}% came back to use them</span></div>
      <div class="card"><small class="mut">Member visits this month</small><div class="big num">${s.visits}</div><span class="mut small">${usd(s.sales)} in sales</span></div>
      <div class="card"><small class="mut">Rating</small><div class="big num">${s.rate ? s.rate.toFixed(1) + ' ★' : '—'}</div><span class="mut small">${s.fb} review(s)</span></div></div>
    <div class="page-h" style="margin-bottom:8px"><h2 style="margin:0">Messages to send today</h2><span class="mut small">Tap a channel, send, then it's ticked off</span></div>
    <div class="list">${list.map((f, i) => `<div class="li" style="flex-wrap:wrap;align-items:flex-start">
      <div class="grow" style="min-width:200px"><b>${esc(f.c.name)}</b> <span class="mut small">${esc(f.c.phone || f.c.email || '')}</span><br><span class="tag ${f.prio <= 2 ? 'gold' : ''}">${esc(f.label)}</span></div>
      <div class="row" style="flex:none;gap:6px;flex-wrap:wrap">
        ${f.c.phone ? `<button class="btn sm go" data-act="cl_send" data-i="${i}" data-v="wa">WhatsApp</button><button class="btn sm" data-act="cl_send" data-i="${i}" data-v="sms">SMS</button>` : ''}
        ${f.c.email ? `<button class="btn sm" data-act="cl_send" data-i="${i}" data-v="email">Email</button>` : ''}
        <button class="btn sm ghost" data-act="cl_skip" data-i="${i}" title="Don't send this one">Skip</button></div></div>`).join('') || `<p class="empty">${club().enabled ? 'All caught up! 🎉 New messages appear here when members join, visit, have a birthday or have rewards waiting.' : 'Turn the Rewards Club on in “Set-up & QR”.'}</p>`}</div>`;
}
let lastList = [];
const pick = i => { lastList = followUps(); return lastList[Number(i)]; };
function openChannel(c, ch, text) {
  const subject = M.bizName() + ' Rewards Club';
  const url = ch === 'wa' ? `https://wa.me/${waNumber(c.phone)}?text=${encodeURIComponent(text)}`
    : ch === 'sms' ? `sms:${'+' + waNumber(c.phone)}?&body=${encodeURIComponent(text.replace(/\*/g, ''))}`
      : `mailto:${c.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text.replace(/\*/g, ''))}`;
  if (ch === 'wa') window.open(url, '_blank'); else location.href = url;
}
function markSent(c, kind, key, ch) { S.save('club_messages', { customer_id: c.id, kind, key: String(key), channel: ch, sent_by: A.user.name }); }
acts.cl_send = el => {
  const f = pick(el.dataset.i); if (!f) return render();
  const text = f.birthday ? birthdayText(f) : f.text;
  openChannel(f.c, el.dataset.v, text);
  markSent(f.c, f.kind, f.key, el.dataset.v);
  M.log('Sent a club message', `${f.c.name} · ${f.kind} · ${el.dataset.v}`);
  setTimeout(render, 400);
};
acts.cl_skip = el => { const f = pick(el.dataset.i); if (!f) return; markSent(f.c, f.kind, f.key, 'skipped'); render(); };

// ---------------- members ----------------
function vMembers() {
  const L = members().filter(c => !q || (c.name + ' ' + (c.phone || '') + ' ' + (c.email || '')).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (b.joined_at || '').localeCompare(a.joined_at || ''));
  return `<div class="row" style="margin-bottom:12px"><input placeholder="Search name, phone, email" value="${esc(q)}" data-in="cl_q"><button class="btn" style="flex:none" data-act="cl_csv">⬇ Export list</button><button class="btn pri" style="flex:none" data-act="cl_add">+ Add member</button></div>
    <div class="list">${L.map(c => { const v = visits(c), rw = rewardsOf(c), act = rw.filter(r => r.status === 'active' && r.valid_until >= today()); return `<button class="li" data-act="cl_member" data-id="${c.id}">
      <div class="grow"><b>${esc(c.name)}</b> ${c.consent === false ? '<span class="tag red">no messages</span>' : ''}${c.source === 'friend' ? ' <span class="tag blue">invited by a friend</span>' : ''}<br>
      <span class="mut small">${esc(c.phone || '')}${c.email ? ' · ' + esc(c.email) : ''} · joined ${esc((c.joined_at || '').slice(0, 10))}${c.birthday ? ' · 🎂 ' + fmtD(c.birthday) : ''} · ${v.length} visit(s) · ${Number(c.points) || 0} pts</span></div>
      ${act.length ? `<span class="tag gold">${act.length} reward(s)</span>` : ''}</button>`; }).join('') || '<p class="empty">No members yet. Print the QR poster and put it on the tables and at the counter.</p>'}</div>`;
}
inputs.cl_q = el => { q = el.value; render(); };
acts.cl_csv = async () => {
  const rows = [['Name', 'Phone', 'WhatsApp', 'Email', 'Birthday', 'Joined', 'Visits', 'Points', 'Agrees to messages']].concat(members().map(c => [c.name, c.phone || '', waNumber(c.phone), c.email || '', c.birthday ? c.birthday.slice(5) : '', (c.joined_at || '').slice(0, 10), visits(c).length, Number(c.points) || 0, c.consent === false ? 'no' : 'yes']));
  const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  await saveBlob(new Blob(['﻿' + csv], { type: 'text/csv' }), 'Rewards Club members.csv', 'text/csv');
};
acts.cl_add = () => openModal(`${mhead('Add a club member')}<p class="mut" style="margin-top:0">For customers who join at the counter. They get the welcome gift too.</p>
  <div class="grid2"><label class="f">Name<input id="ca-n" autofocus></label><label class="f">WhatsApp / phone<input id="ca-p" type="tel"></label>
  <label class="f">Email (optional)<input id="ca-e" type="email"></label><label class="f">Birthday (optional)<input id="ca-b" type="date"></label></div>
  <label class="f" style="display:flex;gap:10px;align-items:center;flex-direction:row"><input type="checkbox" id="ca-ok" checked style="width:22px;height:22px"> The customer agrees to receive rewards and offers</label>
  <button class="btn pri block lg" data-act="cl_addgo">Add and give welcome gift</button>`);
acts.cl_addgo = () => {
  const n = $('#ca-n').value.trim(), p = $('#ca-p').value.trim(), e = $('#ca-e').value.trim(), b = $('#ca-b').value;
  if (!n || !p) return toast('Enter the name and phone number');
  const norm = x => String(x || '').replace(/\D/g, '').slice(-8);
  let c = S.all('customers', x => norm(x.phone) && norm(x.phone) === norm(p))[0];
  c = S.save('customers', Object.assign(c || { points: 0 }, { name: c ? c.name : n, phone: c && c.phone ? c.phone : p, email: (c && c.email) || e || null, birthday: (c && c.birthday) || (b ? '1904' + b.slice(4) : null),
    club: true, joined_at: (c && c.joined_at) || nowIso(), code: (c && c.code) || newCode(), consent: $('#ca-ok').checked, source: (c && c.source) || 'counter' }));
  const k = club();
  if (!rewardsOf(c).some(r => r.kind === 'welcome')) giveReward(c, 'welcome', k.welcome_title, 'free_item', k.welcome_value, today(), addDays(today(), k.valid_days));
  M.log('Added a club member', c.name); closeModal(); toast(c.name + ' joined the club'); tab = 'today'; render();
};
acts.cl_member = el => {
  const c = S.get('customers', el.dataset.id), rw = rewardsOf(c).sort((a, b) => b.created_at.localeCompare(a.created_at)), msgs = S.all('club_messages', m => m.customer_id === c.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const fb = S.all('feedback', f => f.customer_id === c.id);
  openModal(`${mhead(esc(c.name))}
    <div class="info">${esc(c.phone || '')}${c.email ? ' · ' + esc(c.email) : ''}<br>Member ${esc(c.code || '')} · joined ${esc((c.joined_at || '').slice(0, 10))}${c.birthday ? ' · birthday ' + fmtD(c.birthday) : ''} · ${visits(c).length} visit(s) · ${Number(c.points) || 0} points
    ${c.referred_by ? '<br>Invited by ' + esc((S.get('customers', c.referred_by) || {}).name || 'a member') : ''}</div>
    <h3>Rewards</h3><table><tbody>${rw.map(r => `<tr><td><b>${esc(r.title)}</b> · ${esc(r.code)}<br><span class="mut small">${esc(r.kind)} · ${fmtD(r.valid_from)}–${fmtD(r.valid_until)}</span></td><td class="n"><span class="tag ${r.status === 'used' ? 'green' : r.status === 'active' && r.valid_until >= today() ? 'gold' : 'red'}">${r.status === 'active' && r.valid_until < today() ? 'expired' : esc(r.status)}</span></td></tr>`).join('') || '<tr><td class="mut">None</td></tr>'}</tbody></table>
    <div class="row" style="margin:10px 0 14px;flex-wrap:wrap"><button class="btn sm" data-act="cl_gift" data-id="${c.id}">🎁 Give a reward</button><button class="btn sm" data-act="cl_consent" data-id="${c.id}">${c.consent === false ? 'Allow messages again' : 'Stop messages (opt out)'}</button></div>
    ${fb.length ? `<h3>Feedback</h3>${fb.map(f => `<p>${'★'.repeat(f.stars)}${'☆'.repeat(5 - f.stars)} ${esc(f.comment || '')}</p>`).join('')}` : ''}
    <h3>Messages sent</h3><p class="mut small">${msgs.map(m => `${dtm(m.created_at)} · ${esc(m.kind)} · ${esc(m.channel)}`).join('<br>') || 'None yet'}</p>`, { wide: true });
};
acts.cl_consent = el => { const c = S.get('customers', el.dataset.id); c.consent = c.consent === false; S.save('customers', c); M.log(c.consent ? 'Member allows messages' : 'Member opted out of messages', c.name); acts.cl_member(el); };
acts.cl_gift = el => {
  const c = S.get('customers', el.dataset.id);
  openModal(`${mhead('Give ' + esc(first(c)) + ' a reward')}
    <label class="f">Reward<input id="gf-t" value="Free drink" placeholder="Free drink, 10% off, free dessert…"></label>
    <div class="grid2"><label class="f">Type<select id="gf-o"><option value="free_item">Free item (up to a value)</option><option value="percent">% off the bill</option><option value="amount">US$ off the bill</option></select></label>
    <label class="f">Value (US$ or %)<input id="gf-v" type="number" value="5"></label><label class="f">Valid for (days)<input id="gf-d" type="number" value="14"></label></div>
    <button class="btn pri block" data-act="cl_giftgo" data-id="${c.id}">Create reward</button><p class="mut small">It shows up in “Today” so you can send it to them.</p>`);
};
acts.cl_giftgo = el => {
  const c = S.get('customers', el.dataset.id), t = $('#gf-t').value.trim(); if (!t) return;
  giveReward(c, 'custom', t, $('#gf-o').value, $('#gf-v').value, today(), addDays(today(), Number($('#gf-d').value) || 14));
  M.log('Gave a reward', c.name + ' · ' + t); closeModal(); tab = 'today'; render();
};

// ---------------- rewards ----------------
function vRewards() {
  const L = S.all('rewards').sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 300);
  const st = r => r.status === 'active' && r.valid_until < today() ? 'expired' : r.status;
  return `<p class="mut small" style="margin-top:0">To use a reward, the cashier opens the bill → <b>Pay</b> → <b>🎁 Reward code</b>.</p>
    <table><thead><tr><th>Code</th><th>Reward</th><th>Customer</th><th>Valid</th><th class="n">Status</th></tr></thead><tbody>${L.map(r => `<tr><td><b>${esc(r.code)}</b></td><td>${esc(r.title)}<br><span class="mut small">${esc(r.kind)}</span></td><td>${esc((S.get('customers', r.customer_id) || {}).name || '')}</td>
      <td class="small">${fmtD(r.valid_from)}–${fmtD(r.valid_until)}</td><td class="n"><span class="tag ${st(r) === 'used' ? 'green' : st(r) === 'active' ? 'gold' : 'red'}">${st(r)}</span>${r.used_at ? '<br><span class="small mut">' + dtm(r.used_at) + '</span>' : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="mut">No rewards yet.</td></tr>'}</tbody></table>`;
}

// ---------------- promotions (slow hours, special days) ----------------
const AUD = { all: 'All members', lapsed: "Haven't visited in 30 days", recent: 'Visited in the last 30 days', bmonth: 'Birthday this month', top: 'Best 20 customers' };
function audience(a) {
  const t = today(), L = members().filter(c => c.consent !== false && (c.phone || c.email));
  const last = c => (visits(c)[0] || {}).closed_at || '';
  if (a === 'lapsed') return L.filter(c => !last(c) || last(c).slice(0, 10) <= addDays(t, -30));
  if (a === 'recent') return L.filter(c => last(c).slice(0, 10) > addDays(t, -30));
  if (a === 'bmonth') return L.filter(c => c.birthday && c.birthday.slice(5, 7) === t.slice(5, 7));
  if (a === 'top') return L.map(c => [c, visits(c).reduce((s, o) => s + Number(o.total_usd || 0), 0)]).sort((x, y) => y[1] - x[1]).slice(0, 20).map(x => x[0]);
  return L;
}
function vPromos() {
  const P = S.all('promos').sort((a, b) => b.created_at.localeCompare(a.created_at));
  return `<div class="page-h"><p class="mut" style="margin:0">Slow afternoon? Send one offer to all your members, e.g. “Buy 1 get 1 free, today 3–6 PM”.</p><button class="btn pri" data-act="pr_new">+ New promotion</button></div>
    <div class="list">${P.map(p => { const sent = S.all('club_messages', m => m.kind === 'promo' && m.key === p.id).length, aud = audience(p.audience).length; return `<button class="li" data-act="pr_open" data-id="${p.id}"><div class="grow"><b>${esc(p.title)}</b><br>
      <span class="mut small">${esc(AUD[p.audience] || p.audience)} · ${fmtD(p.starts)}${p.ends && p.ends !== p.starts ? '–' + fmtD(p.ends) : ''}${p.time_from ? ' · ' + esc(p.time_from) + '–' + esc(p.time_to) : ''}</span></div>
      <span class="tag ${sent >= aud && aud ? 'green' : 'gold'}">sent ${sent}/${aud}</span></button>`; }).join('') || '<p class="empty">No promotions yet.</p>'}</div>`;
}
acts.pr_new = () => {
  const t = today();
  openModal(`${mhead('New promotion')}
    <div class="chips" style="margin-bottom:10px"><span class="mut small" style="align-self:center">Ideas:</span>${[['BOGO', 'Buy 1 get 1 free'], ['HH', 'Happy hour'], ['FD', 'Free drink'], ['WK', 'Weekend family deal']].map(([k, l]) => `<button class="chip" data-act="pr_idea" data-v="${k}">${l}</button>`).join('')}</div>
    <label class="f">Title<input id="pr-t" placeholder="Buy 1 get 1 free — today 3 to 6 PM"></label>
    <label class="f">Message <small class="mut">({name} becomes the customer's first name, {code} their personal code)</small><textarea id="pr-m" rows="5"></textarea></label>
    <div class="grid2"><label class="f">Send to<select id="pr-a">${Object.entries(AUD).map(([k, l]) => `<option value="${k}">${l} (${audience(k).length})</option>`).join('')}</select></label>
    <label class="f">Personal code for each customer<select id="pr-o"><option value="">No code (just a message)</option><option value="free_item">Free item (up to a value)</option><option value="percent">% off the bill</option><option value="amount">US$ off the bill</option></select></label>
    <label class="f">Value (US$ or %)<input id="pr-v" type="number" value="10"></label>
    <label class="f">From<input id="pr-s" type="date" value="${t}"></label><label class="f">Until<input id="pr-e" type="date" value="${t}"></label>
    <div class="row"><label class="f" style="margin:0">Hours from<input id="pr-h1" type="time" value="15:00"></label><label class="f" style="margin:0">to<input id="pr-h2" type="time" value="18:00"></label></div></div>
    <button class="btn pri block lg" data-act="pr_save">Create and send</button>`, { wide: true });
};
const IDEAS = {
  BOGO: ['Buy 1 get 1 free — today 3 to 6 PM', 'Hi {name}! 🔥 Today only at {biz}: *BUY 1 GET 1 FREE* on all main meals from 3 to 6 PM.\nShow this code: *{code}*\n\nCome in or call to place your order now! 📞', 'free_item', 10],
  HH: ['Happy hour 4–7 PM', 'Hi {name}! 🍻 Happy hour at {biz} today 4–7 PM — 20% off all drinks.\nYour code: *{code}*\n\nSee you there!', 'percent', 20],
  FD: ['Free drink with any meal', 'Hi {name}! 🥤 This week at {biz}: a *free soft drink* with any meal.\nYour code: *{code}*\n\nWe saved you a seat!', 'free_item', 2],
  WK: ['Weekend family deal', 'Hi {name}! 👨‍👩‍👧 This weekend at {biz}: 15% off the whole bill for families of 4 or more.\nYour code: *{code}*', 'percent', 15],
};
acts.pr_idea = el => { const [t, m, o, v] = IDEAS[el.dataset.v]; $('#pr-t').value = t; $('#pr-m').value = m.replace('{biz}', M.bizName()); $('#pr-o').value = o; $('#pr-v').value = v; };
acts.pr_save = () => {
  const t = $('#pr-t').value.trim(), m = $('#pr-m').value.trim(); if (!t || !m) return toast('Write the title and the message');
  const o = $('#pr-o').value;
  if (o && !m.includes('{code}')) return toast('Put {code} in the message so each customer sees their code');
  const p = S.save('promos', { title: t, message: m, audience: $('#pr-a').value, reward: o ? { offer: o, value: Number($('#pr-v').value) || 0 } : null,
    starts: $('#pr-s').value || today(), ends: $('#pr-e').value || $('#pr-s').value || today(), time_from: $('#pr-h1').value || null, time_to: $('#pr-h2').value || null });
  M.log('Created a promotion', t); acts.pr_open({ dataset: { id: p.id } });
};
acts.pr_open = el => {
  const p = S.get('promos', el.dataset.id), L = audience(p.audience);
  const sent = new Set(S.all('club_messages', m => m.kind === 'promo' && m.key === p.id).map(m => m.customer_id));
  openModal(`${mhead(esc(p.title))}
    <div class="info" style="white-space:pre-wrap">${esc(p.message)}</div>
    <p class="mut small">${esc(AUD[p.audience])} · ${L.length} people · ${sent.size} sent${p.time_from ? ' · codes work ' + esc(p.time_from) + '–' + esc(p.time_to) : ''}</p>
    <div class="row" style="flex-wrap:wrap;margin-bottom:10px"><button class="btn sm" data-act="pr_copy" data-id="${p.id}">📋 Copy all numbers (for a WhatsApp Business broadcast)</button></div>
    <div class="list" style="max-height:52vh;overflow:auto">${L.map(c => `<div class="li"><div class="grow"><b>${esc(c.name)}</b> <span class="mut small">${esc(c.phone || c.email || '')}</span></div>
      ${sent.has(c.id) ? '<span class="tag green">sent ✓</span>' : `${c.phone ? `<button class="btn sm go" data-act="pr_send" data-id="${p.id}" data-c="${c.id}" data-v="wa">WhatsApp</button><button class="btn sm" data-act="pr_send" data-id="${p.id}" data-c="${c.id}" data-v="sms">SMS</button>` : ''}${c.email ? `<button class="btn sm" data-act="pr_send" data-id="${p.id}" data-c="${c.id}" data-v="email">Email</button>` : ''}`}</div>`).join('') || '<p class="empty">Nobody in this group yet.</p>'}</div>`, { wide: true });
};
acts.pr_send = el => {
  const p = S.get('promos', el.dataset.id), c = S.get('customers', el.dataset.c);
  let r = p.reward && S.all('rewards', x => x.source_id === p.id && x.customer_id === c.id)[0];
  if (p.reward && !r) r = giveReward(c, 'promo', p.title, p.reward.offer, p.reward.value, p.starts, p.ends || p.starts, p.id);
  const text = p.message.replace(/\{name\}/g, first(c)).replace(/\{code\}/g, r ? r.code : '').replace(/\{biz\}/g, M.bizName());
  openChannel(c, el.dataset.v, text); markSent(c, 'promo', p.id, el.dataset.v);
  p.sent = S.all('club_messages', m => m.kind === 'promo' && m.key === p.id).length; S.save('promos', p);
  setTimeout(() => acts.pr_open({ dataset: { id: p.id } }), 400);
};
acts.pr_copy = async el => {
  const p = S.get('promos', el.dataset.id), nums = audience(p.audience).filter(c => c.phone).map(c => '+' + waNumber(c.phone)).join('\n');
  try { await navigator.clipboard.writeText(nums); toast('Numbers copied. In WhatsApp Business, make a broadcast list and paste them.'); } catch (e) { toast('Could not copy on this device'); }
};

// ---------------- feedback ----------------
function vFeedback() {
  const L = S.all('feedback').sort((a, b) => b.created_at.localeCompare(a.created_at)), s = stats();
  const dist = [5, 4, 3, 2, 1].map(n => [n, L.filter(f => Number(f.stars) === n).length]);
  return `<div class="cards3" style="margin-bottom:14px"><div class="card"><small class="mut">Average rating</small><div class="big num">${s.rate ? s.rate.toFixed(1) + ' ★' : '—'}</div><span class="mut small">${L.length} review(s)</span></div>
      <div class="card">${dist.map(([n, k]) => `<div class="bar"><span class="bl">${n} ★</span><span class="bt"><i style="width:${L.length ? k / L.length * 100 : 0}%"></i></span><b class="num">${k}</b></div>`).join('')}</div></div>
    <p class="mut small">4–5 stars: the customer is invited to post a Google review. 1–3 stars: only you see it, so you can fix the problem and call them back.</p>
    <div class="list">${L.map(f => { const c = S.get('customers', f.customer_id); return `<div class="li" style="align-items:flex-start${Number(f.stars) <= 3 && !f.handled ? ';border-color:var(--flame)' : ''}"><div class="grow">
      <b style="color:${Number(f.stars) <= 3 ? 'var(--flame-d)' : 'var(--pay)'}">${'★'.repeat(f.stars)}${'☆'.repeat(5 - f.stars)}</b> <span class="mut small">${dtm(f.created_at)}${c ? ' · ' + esc(c.name) : ''}</span><br>${esc(f.comment || '(no comment)')}</div>
      ${Number(f.stars) <= 3 ? `<div class="row" style="flex:none;gap:6px">${c && c.phone ? `<button class="btn sm" data-act="fb_call" data-id="${f.id}">Reply</button>` : ''}${f.handled ? '<span class="tag green">handled</span>' : `<button class="btn sm go" data-act="fb_done" data-id="${f.id}">Handled</button>`}</div>` : ''}</div>`; }).join('') || '<p class="empty">No feedback yet. After each visit, “Today” suggests a thank-you message with the rating link.</p>'}</div>`;
}
acts.fb_done = el => { const f = S.get('feedback', el.dataset.id); f.handled = true; S.save('feedback', f); render(); };
acts.fb_call = el => { const f = S.get('feedback', el.dataset.id), c = S.get('customers', f.customer_id); openChannel(c, 'wa', `Hello ${first(c)}, this is ${A.user.name} from ${M.bizName()}. Thank you for your honest feedback — we're sorry your visit wasn't perfect. Could you tell us a bit more so we can make it right?`); };

// ---------------- set-up ----------------
function vSetup() {
  const k = club(), owner = (S.meta.account || {}).role === 'owner', url = joinUrl();
  const f = (key, label, type = 'text', extra = '') => `<label class="f">${label}<input id="ck-${key}" type="${type}" value="${esc(k[key] ?? '')}" ${owner ? '' : 'disabled'} ${extra}></label>`;
  return `<div class="card" style="max-width:780px;margin-bottom:14px"><h2>Your sign-up link and QR code</h2>
      <div class="row" style="align-items:center;flex-wrap:wrap"><div id="cl-qr" style="flex:none;background:#fff;padding:8px;border-radius:12px;border:1px solid var(--line)">${qrSvg(url, 132)}</div>
      <div class="grow" style="min-width:220px"><p class="small" style="word-break:break-all;margin-top:0">${esc(url)}</p>
      <div class="row" style="flex-wrap:wrap"><button class="btn sm" data-act="cl_copy">📋 Copy link</button><button class="btn sm" data-act="cl_poster">🖨 A4 poster</button><button class="btn sm" data-act="cl_tent">🖨 Table cards</button><a class="btn sm" href="${esc(url)}" target="_blank" rel="noopener">👀 Open the page</a></div></div></div></div>
    <div class="card" style="max-width:780px"><h2>How the club works</h2>${owner ? '' : '<div class="info">Only the owner login can change these settings.</div>'}
      <label class="f" style="display:flex;gap:10px;align-items:center;flex-direction:row;font-size:16px"><input type="checkbox" id="ck-enabled" ${k.enabled ? 'checked' : ''} ${owner ? '' : 'disabled'} style="width:24px;height:24px"> <b>Rewards Club is ON</b> (customers can join and you get daily messages to send)</label>
      <div class="grid2">${f('welcome_title', 'Welcome gift')}${f('welcome_value', 'Welcome gift worth up to (US$)', 'number')}${f('valid_days', 'Welcome gift valid for (days)', 'number', 'min="1" max="90"')}${f('reminder_days', '“We still owe you” reminder after (days)', 'number')}
      ${f('birthday_title', 'Birthday treat')}${f('birthday_value', 'Birthday treat worth up to (US$)', 'number')}${f('friend_pct', 'Bring-a-friend discount (%)', 'number')}${f('friend_days', 'Friend discount valid for (days)', 'number')}
      ${f('winback_days', '“We miss you” after no visit for (days)', 'number')}${f('wa', 'Business WhatsApp number (customers save their code here)', 'tel')}</div>
      ${f('review_url', 'Google review link (from your Google Business Profile → “Ask for reviews”)', 'url', 'placeholder="https://g.page/r/…/review"')}
      ${owner ? '<button class="btn pri" data-act="cl_save">Save</button>' : ''}
      <h3 style="margin-top:18px">The journey</h3><ol class="small" style="line-height:1.7;margin:0;padding-left:18px">
        <li><b>Scan & join</b> → welcome gift code on their phone + a welcome message from you.</li>
        <li><b>After each visit</b> → thank-you + “rate us”. Happy guests are sent to Google reviews.</li>
        <li><b>Gift not used after ${k.reminder_days} days</b> → “we still owe you…”. Two days before any reward expires → last-chance reminder.</li>
        <li><b>After using the gift</b> → bring-a-friend link. When the friend uses their gift, you both get ${k.friend_pct}% off.</li>
        <li><b>A week before the birthday</b> → birthday treat code. <b>On the birthday</b> → reminder.</li>
        <li><b>No visit for ${k.winback_days} days</b> → “we miss you”. <b>Slow day?</b> → a promotion to everyone in one place.</li></ol></div>`;
}
acts.cl_save = async () => {
  const k = club(), g = id => $('#ck-' + id);
  const nk = { ...k, enabled: g('enabled').checked };
  for (const key of ['welcome_title', 'birthday_title', 'wa', 'review_url']) nk[key] = g(key).value.trim();
  for (const key of ['welcome_value', 'valid_days', 'reminder_days', 'birthday_value', 'friend_pct', 'friend_days', 'winback_days']) nk[key] = Math.max(0, Number(g(key).value) || CLUB[key]);
  try { await Y.saveBusinessSettings({ ...M.settings(), club: nk }); M.log('Changed Rewards Club settings', nk.enabled ? 'ON' : 'OFF'); toast('Saved'); render(); }
  catch (e) { toast(navigator.onLine ? e.message : 'Connect to the internet to save'); }
};
acts.cl_copy = async () => { try { await navigator.clipboard.writeText(joinUrl()); toast('Link copied'); } catch (e) { toast(joinUrl()); } };

// ---------------- QR code helpers ----------------
function qrMatrix(text) { const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make(); const n = qr.getModuleCount(); return { n, dark: (r, c) => qr.isDark(r, c) }; }
export function qrSvg(text, size = 160) {
  if (!window.qrcode) return '';
  const { n, dark } = qrMatrix(text); let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (dark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return `<svg width="${size}" height="${size}" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
export function drawQr(P, text, x, y, size) {
  const { n, dark } = qrMatrix(text), m = size / n;
  P.setFillColor(255, 255, 255); P.rect(x - 3, y - 3, size + 6, size + 6, 'F'); P.setFillColor(0, 0, 0);
  for (let r = 0; r < n; r++) { let c = 0; while (c < n) { if (dark(r, c)) { let e = c; while (e < n && dark(r, e)) e++; P.rect(x + c * m, y + r * m, (e - c) * m + 0.02, m + 0.02, 'F'); c = e; } else c++; } }
}

// A4 poster: "Scan to get a free appetizer"
acts.cl_poster = async () => {
  const k = club(), url = joinUrl();
  if (!(S.meta.business || {}).id) return toast('Sync first');
  const P = await K.newDoc('cg', '', []), lk = P.lk, W = 210;
  P.y = 66;
  P.setFont('helvetica', 'bold'); P.setFontSize(11); P.setTextColor(...lk.accent); P.text('REWARDS CLUB  ·  JOIN IN 30 SECONDS', W / 2, 52, { align: 'center' });
  P.setFont('times', 'bold'); P.setFontSize(40); P.setTextColor(...lk.accent); P.text('SCAN & GET A', W / 2, P.y, { align: 'center' });
  P.setFontSize(52); P.setTextColor(...lk.ink); P.text(k.welcome_title.toUpperCase(), W / 2, P.y + 20, { align: 'center', maxWidth: 190 });
  P.setFont('helvetica', 'normal'); P.setFontSize(16); P.setTextColor(90); P.text('on your next visit', W / 2, P.y + 31, { align: 'center' });
  const qs = 92; drawQr(P, url, (W - qs) / 2, P.y + 40, qs);
  P.setDrawColor(...lk.accent); P.setLineWidth(1.2); P.roundedRect((W - qs) / 2 - 7, P.y + 33, qs + 14, qs + 14, 4, 4);
  let y = P.y + 40 + qs + 20;
  const perks = [['Welcome gift', k.welcome_title], ['Birthday treat', k.birthday_title], ['Bring a friend', k.friend_pct + '% off together'], ['Members first', 'special offers & points']];
  perks.forEach(([a, b], i) => { const x = 22 + (i % 2) * 88, yy = y + Math.floor(i / 2) * 18; P.setFillColor(...lk.soft); P.setDrawColor(...lk.line); P.roundedRect(x, yy - 7, 82, 14, 3, 3, 'FD');
    P.setFont('helvetica', 'bold'); P.setFontSize(11); P.setTextColor(...lk.ink); P.text(a, x + 5, yy - 1); P.setFont('helvetica', 'normal'); P.setFontSize(9); P.setTextColor(100); P.text(P.splitTextToSize(b, 72)[0], x + 5, yy + 4.2); });
  y += 40;
  P.setFont('helvetica', 'normal'); P.setFontSize(10); P.setTextColor(110); P.text('Open your phone camera, point it at the code and tap the link.', W / 2, y, { align: 'center' });
  K.finish(P, 'Rewards Club · ' + M.bizName());
  await saveBlob(P.output('blob'), 'Rewards Club poster.pdf', 'application/pdf');
};
// Table cards: 4 per A4 page to cut and fold
acts.cl_tent = async () => {
  const k = club(), url = joinUrl();
  const P = await K.newDoc('cg', 'Table cards', [], { subtitle: 'Cut along the lines · 4 cards' }), lk = P.lk;
  P.deletePage(1); P.addPage();
  const cw = 105, ch = 148.5;
  for (let i = 0; i < 4; i++) {
    const x = (i % 2) * cw, y = Math.floor(i / 2) * ch;
    P.setFillColor(...lk.band); P.rect(x, y, cw, 30, 'F'); if (P.logo) try { P.addImage(P.logo, 'JPEG', x + (cw - 29) / 2, y + 2.5, 29, 29 / lk.ratio); } catch (e) {}
    P.setFillColor(...lk.accent); P.rect(x, y + 30, cw, 1.2, 'F');
    P.setFont('times', 'bold'); P.setFontSize(16); P.setTextColor(...lk.accent); P.text('SCAN & GET A', x + cw / 2, y + 42, { align: 'center' });
    P.setFontSize(20); P.setTextColor(...lk.ink); P.text(P.splitTextToSize(k.welcome_title.toUpperCase(), cw - 12), x + cw / 2, y + 51, { align: 'center' });
    drawQr(P, url, x + (cw - 52) / 2, y + 62, 52);
    P.setFont('helvetica', 'normal'); P.setFontSize(9); P.setTextColor(90);
    P.text(['on your next visit · birthday treat', 'bring-a-friend discount · member offers'], x + cw / 2, y + 126, { align: 'center' });
    P.setDrawColor(190); P.setLineDashPattern([2, 2], 0); P.rect(x, y, cw, ch); P.setLineDashPattern([], 0);
  }
  await saveBlob(P.output('blob'), 'Rewards Club table cards.pdf', 'application/pdf');
};

// ---------------- using a reward at the till ----------------
// Called from the payment window. Returns a message (string) on problems, or null when applied.
export function redeem(code, order) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const r = S.all('rewards', x => x.code === code)[0];
  if (!r) return 'Code not found. Check the letters, or tap Sync (a new member may need a moment).';
  if (r.status === 'used') return 'This code was already used' + (r.used_at ? ' on ' + dtm(r.used_at) : '') + '.';
  if (r.status !== 'active') return 'This code is ' + r.status + '.';
  const t = today();
  if (r.valid_from && r.valid_from > t) return 'This code starts on ' + fmtD(r.valid_from) + '.';
  if (r.valid_until && r.valid_until < t) return 'This code expired on ' + fmtD(r.valid_until) + '.';
  const p = r.source_id && S.get('promos', r.source_id);
  if (p && p.time_from && p.time_to) { const hm = new Date().toTimeString().slice(0, 5); if (hm < p.time_from || hm > p.time_to) return `This offer works only ${p.time_from}–${p.time_to}.`; }
  const c = S.get('customers', r.customer_id);
  if (c && !order.customer_id) order.customer_id = c.id;
  if (r.offer === 'percent') order.discount_pct = Math.max(Number(order.discount_pct) || 0, Number(r.value) || 0);
  else {
    // free item: the most expensive item on the bill up to the gift's value
    const rate = M.rate(), lines = M.orderLines(order.id).filter(l => !l.void && Number(l.price) > 0);
    const best = lines.map(l => [l, l.currency === 'LRD' ? l.price / rate : Number(l.price)]).filter(x => r.offer === 'amount' || x[1] <= (Number(r.value) || 0) + 0.001).sort((a, b) => b[1] - a[1])[0];
    const off = r.offer === 'amount' ? Number(r.value) : best ? best[1] : Number(r.value) || 0;
    if (!off) return 'Add the item to the bill first.';
    S.save('order_items', { order_id: order.id, name: `🎁 ${r.title}${best && r.offer !== 'amount' ? ' (' + best[0].name + ')' : ''} · ${r.code}`, qty: 1, price: -Math.round(off * 100) / 100, currency: 'USD', area: 'Food', station: 'none', options: [], sent_qty: 1, void: false });
  }
  S.save('orders', order); M.refreshTotals(order);
  Object.assign(r, { status: 'used', used_at: nowIso(), used_by: A.user.name, order_id: order.id }); S.save('rewards', r);
  M.log('Used a reward', `${r.code} · ${r.title}${c ? ' · ' + c.name : ''} · bill ${order.number}`);
  // a friend's first visit unlocks the bring-a-friend reward for both of them
  if (r.kind === 'welcome' && c && c.referred_by) {
    const k = club(), ref = S.get('customers', c.referred_by), title = `${k.friend_pct}% off with your friend`;
    if (ref) { giveReward(ref, 'friend', title, 'percent', k.friend_pct, t, addDays(t, k.friend_days), c.id); giveReward(c, 'friend', title, 'percent', k.friend_pct, t, addDays(t, k.friend_days), ref.id); }
  }
  return null;
}
// If a paid sale is voided, its reward can be used again.
export function unredeem(order) {
  for (const r of S.all('rewards', x => x.order_id === order.id && x.status === 'used')) { Object.assign(r, { status: 'active', used_at: null, used_by: null, order_id: null }); S.save('rewards', r); }
}

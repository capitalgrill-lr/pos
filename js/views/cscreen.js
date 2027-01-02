// Customer screen: an old phone or tablet facing the customer shows their bill as it is made,
// the total in US$ and L$, and where to pay by Orange Money / MoMo. It follows one till.
import * as S from '../store.js';
import * as M from '../model.js';
import { $, esc, usd, lrd, money, toast } from '../util.js';
import { acts, render, openModal, closeModal, mhead } from '../ui.js';

const KEY = 'cg-cscreen';
export const cscreenOn = () => { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
export function startCscreen(code) { try { localStorage.setItem(KEY, code); } catch (e) {} render(); }

function current(code) {
  const lines = S.all('order_items', l => l.device === code).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  const recent = lines[0]; if (!recent) return null;
  const o = S.get('orders', recent.order_id); if (!o) return null;
  if (o.status === 'paid' && Date.now() - new Date(o.closed_at) > 90e3) return null;   // show "thank you" for 90 seconds
  if (o.status !== 'open' && o.status !== 'paid') return null;
  if (o.status === 'open' && Date.now() - new Date(recent.updated_at) > 30 * 6e4) return null;   // nobody working on it
  return o;
}
export function vCscreen() {
  const code = cscreenOn(), st = M.settings(), o = current(code), r = M.rate();
  const pay = [st.om && `Orange Money <b>${esc(st.om)}</b>`, st.momo && `MTN MoMo <b>${esc(st.momo)}</b>`].filter(Boolean).join(' &nbsp;·&nbsp; ');
  let body;
  if (!o) body = `<div class="cs-idle"><img src="img/logo-hd.jpg" alt=""><h1>Welcome to ${esc(M.bizName())}</h1>${M.seasonNow() ? `<p>${esc(M.seasonNow().greet)} ${M.seasonNow().emoji}</p>` : ''}</div>`;
  else {
    const lines = M.orderLines(o.id).filter(l => !l.void), t = M.totals(o, lines);
    body = o.status === 'paid' ? `<div class="cs-idle"><h1>Thank you! 🙏</h1><p class="cs-big">${usd(o.total_usd)} · ${lrd(o.total_lrd)}</p><p>Paid. We hope to see you again soon.</p></div>`
      : `<div class="cs-bill"><h2>${esc(o.table_label || 'Your order')}</h2><div class="cs-lines">${lines.map(l => `<div class="cs-l"><span>${l.qty} × ${esc(l.name)}</span><b>${money(Number(l.qty) * Number(l.price), l.currency)}</b></div>`).join('') || '<p class="mut">Adding your items…</p>'}</div>
        ${o.discount_pct ? `<div class="cs-l mut"><span>Discount ${o.discount_pct}%</span><span></span></div>` : ''}
        <div class="cs-tot"><span>Total</span><b>${usd(t.usd)}</b></div><div class="cs-tot2">${lrd(t.lrd)} <span class="mut">at L$${t.rate} = $1</span></div></div>`;
  }
  return `<div class="cscreen"><button class="cs-exit" data-act="cs_exit" aria-label="Exit customer screen">⋯</button>${body}${pay ? `<div class="cs-pay">Pay by ${pay}</div>` : ''}</div>`;
}
acts.cs_exit = () => openModal(`${mhead('Stop the customer screen?')}<label class="f">Manager PIN<input id="cs-pin" type="password" inputmode="numeric" autocomplete="off" autofocus data-enter="cs_exitgo"></label><button class="btn pri block" data-act="cs_exitgo">Stop</button>`);
acts.cs_exitgo = async () => {
  const p = $('#cs-pin').value;
  for (const s of S.all('staff', s => M.isMgr(s) && s.active !== false)) if (await M.checkPin(s, p)) { try { localStorage.removeItem(KEY); } catch (e) {} closeModal(); toast('Customer screen stopped'); return render(); }
  toast('Wrong PIN');
};
setInterval(() => { if (cscreenOn() && !document.querySelector('#modal .ov')) render(); }, 10000);

// Seasonal look: festive greetings, colours and receipt lines for Liberian holidays.
// Turned on automatically by date; the owner can switch it off in Settings → Business.
const md = d => (d.getMonth() + 1) * 100 + d.getDate();
function easter(y) { // Gregorian Easter Sunday
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, mo - 1, da);
}
const nth = (y, mo, wd, n) => { const d = new Date(y, mo, 1); while (d.getDay() !== wd) d.setDate(d.getDate() + 1); d.setDate(d.getDate() + 7 * (n - 1)); return d; };
const within = (d, a, days) => { const t = new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate()); return t >= -days[0] * 864e5 && t <= days[1] * 864e5; };

export const SEASONS = {
  christmas: { name: 'Christmas', emoji: '🎄', greet: 'Merry Christmas', line: 'Merry Christmas & a happy festive season!', fx: 'snow' },
  newyear: { name: 'New Year', emoji: '🎆', greet: 'Happy New Year', line: 'Happy New Year! Thank you for a wonderful year.', fx: 'confetti' },
  valentine: { name: "Valentine's", emoji: '❤️', greet: "Happy Valentine's", line: "Happy Valentine's Day — share the love!", fx: 'hearts' },
  easter: { name: 'Easter', emoji: '🐣', greet: 'Happy Easter', line: 'Happy Easter from all of us!', fx: '' },
  independence: { name: 'Independence Day', emoji: '🇱🇷', greet: 'Happy Independence Day', line: 'Happy 26 July! Long live Liberia.', fx: 'flag' },
  flag: { name: 'Flag Day', emoji: '🇱🇷', greet: 'Happy Flag Day', line: 'Happy Flag Day, Liberia!', fx: 'flag' },
  thanks: { name: 'Thanksgiving', emoji: '🙏', greet: 'Happy Thanksgiving', line: 'Happy Thanksgiving — we are thankful for you!', fx: '' },
};
export function seasonKey(d = new Date()) {
  const n = md(d), y = d.getFullYear();
  if (n >= 1226 || n <= 106) return 'newyear';
  if (n >= 1201) return 'christmas';
  if (n >= 210 && n <= 214) return 'valentine';
  if (within(d, easter(y), [2, 1])) return 'easter';
  if (n >= 720 && n <= 727) return 'independence';
  if (n >= 823 && n <= 824) return 'flag';
  if (within(d, nth(y, 10, 4, 1), [1, 0])) return 'thanks';   // first Thursday of November
  return '';
}
// mode: 'auto' (default) | 'off' | a season key to force it
export function season(mode, d = new Date()) {
  if (mode === 'off') return null;
  const k = mode && SEASONS[mode] ? mode : seasonKey(d);
  return k ? { key: k, ...SEASONS[k] } : null;
}
// Hours and minutes to midnight on 31 December (only on that day).
export function nyCountdown(d = new Date()) {
  if (d.getMonth() !== 11 || d.getDate() !== 31) return '';
  const ms = new Date(d.getFullYear() + 1, 0, 1) - d, h = Math.floor(ms / 36e5), m = Math.floor(ms % 36e5 / 6e4);
  return `${h}h ${String(m).padStart(2, '0')}m to ${d.getFullYear() + 1}`;
}
// Light falling effect for the login screen (stops itself when the screen changes).
export function startFx(kind) {
  if (!kind || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const host = document.querySelector('.lg-brand'), cv = host && host.querySelector('canvas.fx');
  if (!cv || cv.__fx) return; cv.__fx = 1;   // the canvas is part of the page; start its animation once
  const ctx = cv.getContext('2d'), N = innerWidth < 700 ? 26 : 50;
  const cols = kind === 'confetti' ? ['#f5c542', '#e8492f', '#ffffff', '#3cc07a', '#5aa9ff'] : kind === 'flag' ? ['#bf0a30', '#ffffff', '#002868'] : kind === 'hearts' ? ['#ff5a7a', '#ffd1dc'] : ['#ffffff'];
  const P = [...Array(N)].map(() => ({ x: Math.random(), y: Math.random(), s: .4 + Math.random(), r: Math.random() * 6, c: cols[Math.floor(Math.random() * cols.length)] }));
  let last = 0;
  const step = t => {
    if (!cv.isConnected) return;
    if (t - last > 40) {
      last = t; const w = cv.width = host.clientWidth, h = cv.height = host.clientHeight; ctx.clearRect(0, 0, w, h);
      for (const p of P) {
        p.y += .0025 * p.s; p.x += Math.sin((t / 1000) + p.r) * .0008; p.r += .05; if (p.y > 1.02) { p.y = -.02; p.x = Math.random(); }
        ctx.fillStyle = p.c; ctx.globalAlpha = kind === 'snow' ? .75 : .9;
        const X = p.x * w, Y = p.y * h, z = 2 + p.s * 3;
        if (kind === 'snow') { ctx.beginPath(); ctx.arc(X, Y, z * .7, 0, 7); ctx.fill(); }
        else if (kind === 'hearts') { ctx.font = (z * 4) + 'px serif'; ctx.fillText('♥', X, Y); }
        else { ctx.save(); ctx.translate(X, Y); ctx.rotate(p.r); ctx.fillRect(-z, -z / 2.5, z * 2, z / 1.25); ctx.restore(); }
      }
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

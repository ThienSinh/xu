const nf = new Intl.NumberFormat('vi-VN');
const nf1 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

export const DAY = 86400000;
export const WD_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
export const WD_FULL = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];

export const fmtDigits = n => nf.format(Math.round(n));
export const fmt = n => nf.format(Math.round(n)) + '₫';
export function fmtShort(n) {
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  if (a >= 1e9) return s + nf1.format(a / 1e9) + ' tỷ';
  if (a >= 1e6) return s + nf1.format(a / 1e6) + 'tr';
  if (a >= 1e3) return s + nf1.format(a / 1e3) + 'k';
  return s + nf.format(Math.round(a)) + '₫';
}

export const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export const startOfWeek = d => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
export const startOfMonth = d => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), 1); };
export const startOfYear = d => new Date(new Date(d).getFullYear(), 0, 1);
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const addMonths = (d, n) => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth() + n, 1); };
export const daysInMonth = d => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate(); };

const pad = n => String(n).padStart(2, '0');
export const ddmm = d => { const x = new Date(d); return `${pad(x.getDate())}/${pad(x.getMonth() + 1)}`; };
export function dayLabel(ts, short = false) {
  const d = startOfDay(ts).getTime(), today = startOfDay(Date.now()).getTime();
  if (d === today) return 'Hôm nay';
  if (d === today - DAY) return 'Hôm qua';
  const x = new Date(ts);
  const wd = short ? WD_SHORT[x.getDay()] : WD_FULL[x.getDay()];
  const yr = x.getFullYear() !== new Date().getFullYear() ? '/' + x.getFullYear() : '';
  return `${wd}, ${ddmm(x)}${yr}`;
}
export const timeHM = ts => { const x = new Date(ts); return `${pad(x.getHours())}:${pad(x.getMinutes())}`; };
export const toDateInputValue = ts => { const x = new Date(ts); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
export const fromDateInputValue = v => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
export const toDateTimeInputValue = ts => `${toDateInputValue(ts)}T${timeHM(ts)}`;

export function sumRange(entries, from, to) {
  let s = 0;
  for (const e of entries) if (e.ts >= from && e.ts < to) s += e.amount;
  return s;
}
export const escapeHTML = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
export function haptic(ms = 8) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch { /* iOS has no vibrate */ } }

export function animateNumber(el, to, { duration = 700, format = fmt, from } = {}) {
  const start = from ?? (el._val ?? 0);
  el._val = to;
  cancelAnimationFrame(el._raf);
  if (start === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = format(to); return; }
  const t0 = performance.now();
  const step = now => {
    const p = Math.min(1, (now - t0) / duration);
    const k = 1 - Math.pow(1 - p, 3);
    el.textContent = format(start + (to - start) * k);
    if (p < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}

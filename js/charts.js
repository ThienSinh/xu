import { fmt, fmtShort, startOfDay, startOfWeek, addDays, dayLabel } from './utils.js';

export function bars(el, data, tipEl) {
  const max = Math.max(1, ...data.map(d => d.value));
  const counted = data.filter(d => !d.future);
  const avg = counted.length ? counted.reduce((s, d) => s + d.value, 0) / counted.length : 0;
  const cols = data.map((d, i) => {
    const h = d.value ? Math.max(3, d.value / max * 100) : 1.5;
    return `<div class="bar-col${d.hl ? ' hl' : ''}${d.future ? ' future' : ''}" data-i="${i}"><div class="bar${d.value ? '' : ' zero'}" style="height:${h}%;--i:${i}"></div>${d.label ? `<span class="bar-lb">${d.label}</span>` : ''}</div>`;
  }).join('');
  const avgLine = avg > 0 ? `<div class="avg-line" style="bottom:${avg / max * 100}%"><span>TB ${fmtShort(avg)}</span></div>` : '';
  el.innerHTML = `<div class="bars-plot">${avgLine}</div>${cols}`;
  const show = i => {
    el.querySelectorAll('.bar-col.sel').forEach(x => x.classList.remove('sel'));
    if (i == null) { tipEl.innerHTML = '<span class="muted">Chạm cột để xem</span>'; return; }
    el.querySelector(`.bar-col[data-i="${i}"]`)?.classList.add('sel');
    tipEl.innerHTML = `${data[i].tip}: <b>${fmt(data[i].value)}</b>`;
  };
  show(null);
  el.onclick = e => {
    const c = e.target.closest('.bar-col');
    if (!c) return;
    if (c.classList.contains('sel')) show(null); else show(Number(c.dataset.i));
  };
}

export function donut(el, data, total) {
  const size = 160, sw = 20, r = (size - sw) / 2, cx = size / 2, C = 2 * Math.PI * r;
  const gap = data.length > 1 ? 2.5 : 0;
  let acc = 0;
  const segs = data.map(d => {
    const frac = total ? d.value / total : 0;
    const len = Math.max(0.5, frac * C - gap);
    const s = `<circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="${d.color}" stroke-width="${sw}" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-acc * C).toFixed(2)}"/>`;
    acc += frac;
    return s;
  }).join('');
  el.innerHTML = `<svg viewBox="0 0 ${size} ${size}"><g transform="rotate(-90 ${cx} ${cx})"><circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="${sw}"/>${segs}</g></svg><div class="donut-center"><div class="t num">${fmtShort(total)}</div><div class="s">${data.length ? data.length + ' danh mục' : 'chưa có dữ liệu'}</div></div>`;
}

export function heatmap(el, entries, weeks = 15) {
  const today = startOfDay(new Date());
  const end = addDays(startOfWeek(today), 7);
  const start = addDays(end, -7 * weeks);
  const map = new Map();
  for (const e of entries) {
    if (e.ts < start.getTime()) break; // entries are sorted newest first
    if (e.ts >= end.getTime()) continue;
    const k = startOfDay(e.ts).getTime();
    map.set(k, (map.get(k) || 0) + e.amount);
  }
  const vals = [...map.values()].sort((a, b) => a - b);
  const q = p => (vals.length ? vals[Math.min(vals.length - 1, Math.floor(p * vals.length))] : 0);
  const t1 = q(0.25), t2 = q(0.5), t3 = q(0.8);
  let html = '';
  for (let i = 0; i < weeks * 7; i++) {
    const k = addDays(start, i).getTime();
    const v = map.get(k) || 0;
    let lv = 0;
    if (v > 0) lv = v <= t1 ? 1 : v <= t2 ? 2 : v <= t3 ? 3 : 4;
    html += `<i class="l${lv}${k > today.getTime() ? ' future' : ''}${k === today.getTime() ? ' today' : ''}" style="--i:${i}" title="${dayLabel(k)}: ${fmt(v)}"></i>`;
  }
  el.innerHTML = `<div class="heat">${html}</div><div class="heat-legend">Ít <i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i> Nhiều</div>`;
}

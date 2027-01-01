import * as store from './store.js';
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  TRANSFER_CAT,
  WALLET_ICONS,
  WALLET_ICON_META,
  WALLET_COLORS,
  catById,
} from './store.js';
import {
  DAY, WD_SHORT, WD_FULL, fmt, fmtShort, fmtDigits, startOfDay, startOfWeek, startOfMonth,
  startOfYear, addDays, addMonths, daysInMonth, ddmm, dayLabel, timeHM, toDateInputValue,
  fromDateInputValue, toDateTimeInputValue, escapeHTML, norm, haptic, animateNumber,
} from './utils.js';
import { bars, donut, heatmap } from './charts.js';
import * as sync from './sync.js';
import { icon } from './icons.js';
import { computeCashflowSummary, isDuplicateSubmission, isDeletedWallet, previewBalances } from './domain/ledger.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = () => matchMedia('(pointer: fine)').matches;
const parseDigits = s => parseInt(String(s).replace(/\D/g, '') || '0', 10);
const catVars = c => `--c1:${c.color};--c2:${c.color2}`;
const walletIcon = w => icon(w && WALLET_ICON_META[w.icon] ? w.icon : 'wallet');
const catIcon = c => icon(c.id);
// Khớp với media query bố cục dashboard trong styles.css
const wideMQ = matchMedia('(min-width:820px) and (min-height:600px)');
const shows = tab => ui.tab === tab || (wideMQ.matches && ui.tab === 'add');
// Đổi emoji đầu thông báo thành icon SVG
const TOAST_ICONS = { '⚠️': 'warn', '✅': 'check', '🗑': 'trash', '📦': 'box', '↩️': 'undo', '⭐': 'bonus', '📥': 'box', '✨': 'check', '☁️': 'check', '👋': 'check' };

const ICONS = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"/><path d="M17 9l-6 6M11 9l6 6"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>',
  google: '<svg viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>',
};
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0', 'back'];
const TABS = ['add', 'wallets', 'stats', 'history'];
const MODES = ['expense', 'income', 'transfer'];
const PERIODS = ['week', 'month', 'year'];
const PREV_SAME = { week: 'cùng kỳ tuần trước', month: 'cùng kỳ tháng trước', year: 'cùng kỳ năm trước' };
const PREV_FULL = { week: 'tuần trước', month: 'tháng trước', year: 'năm trước' };
const QUICK_AMOUNTS = [5000, 10000, 20000, 50000, 100000, 200000, 500000];
const QUICK_TRANSFER = [50000, 100000, 200000, 500000, 1000000, 2000000];

const ui = {
  raw: '',
  mode: 'expense', // 'expense' | 'income' | 'transfer'
  entryWalletId: null,
  tfFrom: null,
  tfTo: null,
  dateTs: null,
  tab: 'add',
  period: 'month',
  statType: 'expense', // 'expense' | 'income'
  anchor: new Date(),
  histType: 'all',
  histWallet: 'all',
  histCat: 'all',
  histQuery: '',
  histLimit: 120,
};
let lastSwipeAt = 0;
let suppressBackClick = false;
let toastTimer = null;
let lastCommit = null;
let conflictPromptOpen = false;

function retrigger(el, cls) {
  el.classList.remove('bump', 'shake', 'fly', 'hit', 'flash');
  void el.offsetWidth;
  el.classList.add(cls);
}

function getEffectiveEntryWalletId() {
  const active = store.getActiveWallets();
  if (!active.length) return 'cash';
  if (ui.entryWalletId && active.some(w => w.id === ui.entryWalletId)) return ui.entryWalletId;
  const def = store.getState().defaultWalletId;
  ui.entryWalletId = active.some(w => w.id === def) ? def : active[0].id;
  return ui.entryWalletId;
}

function ensureTransferWalletPair() {
  const active = store.getActiveWallets();
  if (active.length === 0) return { active, from: null, to: null };
  if (!ui.tfFrom || !active.some(w => w.id === ui.tfFrom)) ui.tfFrom = getEffectiveEntryWalletId();
  if (active.length >= 2) {
    if (!ui.tfTo || !active.some(w => w.id === ui.tfTo) || ui.tfTo === ui.tfFrom) {
      const other = active.find(w => w.id !== ui.tfFrom);
      ui.tfTo = other ? other.id : active[0].id;
    }
  } else {
    ui.tfTo = null;
  }
  return { active, from: ui.tfFrom, to: ui.tfTo };
}

/* =================== ENTRY (Ghi: Chi / Thu / Chuyển ví) =================== */
function effectiveAmount() {
  return parseDigits(ui.raw);
}

function setEntryMode(mode) {
  ui.mode = MODES.includes(mode) ? mode : 'expense';
  const seg = $('#entryModeSeg');
  seg.dataset.mode = ui.mode;
  $$('button', seg).forEach(b => b.classList.toggle('active', b.dataset.m === ui.mode));
  $('.seg-thumb', seg).style.transform = `translateX(${MODES.indexOf(ui.mode) * 100}%)`;

  const isTransfer = ui.mode === 'transfer';
  $('#catGrid').hidden = isTransfer;
  $('#transferPanel').hidden = !isTransfer;
  if (!isTransfer) buildCatGrid();
  else renderTransferPanel();

  renderQuick();
  renderAmount(false);
  renderMonthCard();
  haptic();
}

function renderAmount(bump = true) {
  const el = $('#amount');
  const n = parseDigits(ui.raw);
  const main = n ? fmtDigits(n) : '0';
  $('#amtMain').textContent = main;
  const len = main.length;
  el.classList.toggle('empty', !n);
  el.classList.toggle('income', ui.mode === 'income' && n > 0);
  el.classList.toggle('transfer', ui.mode === 'transfer' && n > 0);
  el.classList.toggle('long', len > 9 && len <= 12);
  el.classList.toggle('xlong', len > 12);
  $('#catGrid').classList.toggle('ready', n > 0);
  $('#quickRow').classList.toggle('adding', n > 0);
  $('#amtHint').textContent = ui.mode === 'transfer'
    ? (n ? 'Chuyển nội bộ · không tính vào Thu/Chi' : 'Nhập số tiền rồi xác nhận chuyển ví')
    : (n ? 'Chạm một danh mục để lưu ngay' : 'Nhập số tiền hoặc chạm gợi ý → chọn danh mục');

  if (ui.mode === 'transfer') {
    const active = store.getActiveWallets();
    $('#tfSubmit').disabled = !(n > 0 && active.length >= 2 && ui.tfFrom && ui.tfTo && ui.tfFrom !== ui.tfTo);
  }
  renderBalancePreview();
  if (bump) retrigger(el, 'bump');
}

function renderBalancePreview() {
  const el = $('#balPreview');
  const isTransfer = ui.mode === 'transfer';
  const from = isTransfer ? ui.tfFrom : getEffectiveEntryWalletId();
  const p = previewBalances(store.getWalletBalances(), ui.mode, effectiveAmount(), from, isTransfer ? ui.tfTo : null);
  const money = (v, format) => `<b${v < 0 ? ' class="neg"' : ''}>${format(v)}</b>`;
  if (!p) el.innerHTML = '';
  else if (!isTransfer) el.innerHTML = `Số dư sau khi ghi: ${money(p.from, fmt)}`;
  else {
    const name = id => escapeHTML(store.walletById(id)?.name || '');
    el.innerHTML = `${name(from)} còn ${money(p.from, fmtShort)} · ${name(ui.tfTo)} thành ${money(p.to, fmtShort)}`;
  }
}

function pressKey(k) {
  haptic();
  if (k === 'back') ui.raw = ui.raw.slice(0, -1);
  else if (k === '000' || k === '0') { if (ui.raw) ui.raw += k; }
  else ui.raw += k;
  if (ui.raw.length > 11) ui.raw = ui.raw.slice(0, 11);
  renderAmount();
}

function flashKey(k) {
  const b = $(`.key[data-k="${k}"]`);
  if (!b) return;
  b.classList.add('pressed');
  setTimeout(() => b.classList.remove('pressed'), 120);
}

function buildKeypad() {
  const kp = $('#keypad');
  kp.innerHTML = KEYS.map(k => (k === 'back'
    ? `<button class="key fn" data-k="back" aria-label="Xoá">${ICONS.back}</button>`
    : `<button class="key${k === '000' ? ' fn' : ''}" data-k="${k}">${k}</button>`)).join('');
  kp.addEventListener('click', e => {
    const b = e.target.closest('.key');
    if (!b) return;
    if (b.dataset.k === 'back' && suppressBackClick) { suppressBackClick = false; return; }
    pressKey(b.dataset.k);
  });
  const back = $('[data-k="back"]', kp);
  let timer = null;
  back.addEventListener('pointerdown', () => {
    suppressBackClick = false;
    clearTimeout(timer);
    timer = setTimeout(() => { ui.raw = ''; renderAmount(); haptic(25); suppressBackClick = true; }, 450);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => back.addEventListener(ev, () => clearTimeout(timer)));
}

function buildCatGrid() {
  const g = $('#catGrid');
  const cats = ui.mode === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  g.innerHTML = cats.map((c, i) => `<button class="cat" data-cat="${c.id}" style="${catVars(c)};--i:${i}"><span class="ic">${catIcon(c)}</span><span class="nm">${c.name}</span></button>`).join('');
}

function renderTransferPanel() {
  const { active, from, to } = ensureTransferWalletPair();
  const balances = store.getWalletBalances();
  const fromSel = $('#tfFrom');
  const toSel = $('#tfTo');
  const options = active.map(w => `<option value="${w.id}">${escapeHTML(w.name)} (${fmtShort(balances[w.id] || 0)})</option>`).join('');
  fromSel.innerHTML = options;
  toSel.innerHTML = active.length >= 2 ? options : '<option value="">Cần tạo thêm ví</option>';
  if (from) fromSel.value = from;
  if (to) toSel.value = to;
  fromSel.disabled = active.length < 2;
  toSel.disabled = active.length < 2;
  $('#tfSwap').disabled = active.length < 2;
  $('#tfCreateWallet').hidden = active.length >= 2;
  const n = parseDigits(ui.raw);
  $('#tfSubmit').disabled = !(n > 0 && active.length >= 2 && from && to && from !== to);
  renderBalancePreview();
}

function withCurrentTime(dayTs) {
  const d = new Date(dayTs), now = new Date();
  d.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), 0);
  return d.getTime();
}

function commit(catId, btn) {
  const amount = effectiveAmount();
  if (!amount) {
    retrigger($('#amount'), 'shake');
    toast('Nhập số tiền trước nhé');
    return;
  }
  const note = $('#noteInput').value.trim();
  const type = ui.mode === 'income' ? 'income' : 'expense';
  const walletId = getEffectiveEntryWalletId();
  const candidate = { type, amount, cat: catId, walletId, toWalletId: null, note, submittedAt: Date.now() };
  if (isDuplicateSubmission(lastCommit, candidate, 350)) return;
  const ts = ui.dateTs ? withCurrentTime(ui.dateTs) : Date.now();
  const entry = store.addEntry({ amount, cat: catId, note, ts, type, walletId });
  if (!entry) return;
  lastCommit = candidate;
  const c = catById(catId);
  burst(btn, c, amount, type === 'income' ? '+' : '-');
  retrigger(btn, 'hit');
  retrigger($('#amount'), 'fly');
  retrigger($('#entryWalletBtn'), 'flash');
  haptic(20);
  ui.raw = '';
  renderBalancePreview();
  ui.dateTs = null;
  $('#noteInput').value = '';
  $('#noteInput').blur();
  setTimeout(() => renderAmount(false), 290);
  renderDateChip();
  const when = ts < startOfDay(Date.now()).getTime() ? ` · ${dayLabel(ts, true)}` : '';
  const verb = type === 'income' ? 'Đã ghi thu' : 'Đã lưu';
  toast(`${catIcon(c)} ${verb} <b>${fmt(amount)}</b>${when}`, 'Hoàn tác', () => {
    store.removeEntry(entry.id);
    toast('↩️ Đã hoàn tác');
  });
}

function commitTransfer() {
  const amount = effectiveAmount();
  const { active, from, to } = ensureTransferWalletPair();
  if (active.length < 2) {
    toast('Tạo thêm ít nhất 1 ví để chuyển tiền');
    return;
  }
  if (!amount) {
    retrigger($('#amount'), 'shake');
    toast('Nhập số tiền trước nhé');
    return;
  }
  if (!from || !to || from === to) {
    toast('Chọn hai ví khác nhau nhé');
    return;
  }
  const note = $('#noteInput').value.trim();
  const candidate = { type: 'transfer', amount, cat: 'transfer', walletId: from, toWalletId: to, note, submittedAt: Date.now() };
  if (isDuplicateSubmission(lastCommit, candidate, 350)) return;
  const ts = ui.dateTs ? withCurrentTime(ui.dateTs) : Date.now();
  const entry = store.addEntry({ type: 'transfer', amount, cat: 'transfer', walletId: from, toWalletId: to, note, ts });
  if (!entry) return;
  lastCommit = candidate;
  burst($('#tfSubmit'), TRANSFER_CAT, amount, '⇄ ');
  retrigger($('#amount'), 'fly');
  haptic(20);
  ui.raw = '';
  renderBalancePreview();
  ui.dateTs = null;
  $('#noteInput').value = '';
  $('#noteInput').blur();
  setTimeout(() => renderAmount(false), 290);
  renderDateChip();
  const wf = store.walletById(from);
  const wt = store.walletById(to);
  toast(`${icon('transfer')} Đã chuyển <b>${fmt(amount)}</b> (${escapeHTML(wf?.name || '')} → ${escapeHTML(wt?.name || '')})`, 'Hoàn tác', () => {
    store.removeEntry(entry.id);
    toast('↩️ Đã hoàn tác');
  });
}

function burst(btn, c, amount, prefix = '-') {
  if (reduceMotion() || !btn) return;
  const r = btn.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const fx = $('#fx');
  const N = 14;
  for (let i = 0; i < N; i++) {
    const p = document.createElement('span');
    const isIcon = i % 4 === 0;
    p.className = 'particle' + (isIcon ? '' : ' dotp');
    if (isIcon) { p.innerHTML = catIcon(c); p.style.color = c.color; } else p.style.background = i % 2 ? c.color : c.color2;
    fx.appendChild(p);
    const ang = (Math.PI * 2 * i) / N + Math.random() * 0.5;
    const dist = 48 + Math.random() * 68;
    const tx = Math.cos(ang) * dist, ty = Math.sin(ang) * dist - 40;
    const anim = p.animate([
      { transform: `translate(${cx}px, ${cy}px) translate(-50%, -50%) scale(.4)`, opacity: 1 },
      { transform: `translate(${cx + tx}px, ${cy + ty}px) translate(-50%, -50%) scale(1)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${cx + tx * 1.1}px, ${cy + ty + 40}px) translate(-50%, -50%) scale(.6)`, opacity: 0 },
    ], { duration: 750 + Math.random() * 250, easing: 'cubic-bezier(.2,.8,.2,1)' });
    anim.onfinish = () => p.remove();
  }
  const lbl = document.createElement('span');
  lbl.className = 'particle float-amt num';
  lbl.textContent = prefix + fmtShort(amount);
  fx.appendChild(lbl);
  const a = lbl.animate([
    { transform: `translate(${cx}px, ${r.top}px) translate(-50%, -50%) scale(.6)`, opacity: 0 },
    { transform: `translate(${cx}px, ${r.top - 40}px) translate(-50%, -50%) scale(1.1)`, opacity: 1, offset: 0.3 },
    { transform: `translate(${cx}px, ${r.top - 105}px) translate(-50%, -50%) scale(1)`, opacity: 0 },
  ], { duration: 1000, easing: 'cubic-bezier(.2,.8,.2,1)' });
  a.onfinish = () => lbl.remove();
}

function renderDateChip() {
  const input = $('#dateInput');
  $('#dateLabel').textContent = ui.dateTs ? dayLabel(ui.dateTs, true) : 'Hôm nay';
  $('#dateChip').classList.toggle('active', !!ui.dateTs);
  input.max = toDateInputValue(Date.now());
  input.value = toDateInputValue(ui.dateTs || Date.now());
}

function onDateChange() {
  const v = $('#dateInput').value;
  if (!v) ui.dateTs = null;
  else {
    const ts = fromDateInputValue(v);
    ui.dateTs = ts >= startOfDay(Date.now()).getTime() ? null : ts;
  }
  renderDateChip();
  haptic();
}

function renderMonthCard() {
  const now = new Date();
  const entries = store.getEntries();
  const mFrom = startOfMonth(now).getTime();
  const mTo = addMonths(now, 1).getTime();
  const monthCF = computeCashflowSummary(entries, mFrom, mTo);
  const dFrom = startOfDay(now).getTime();
  const todayCF = computeCashflowSummary(entries, dFrom, dFrom + DAY);

  const todayLine = $('#todayLine');
  if (todayCF.income > 0) {
    todayLine.innerHTML = `Hôm nay <b class="num">-${fmtShort(todayCF.expense)}</b> · <b class="num td-inc">+${fmtShort(todayCF.income)}</b>`;
  } else {
    todayLine.innerHTML = `Hôm nay <b class="num" id="todayTotal">${fmt(todayCF.expense)}</b>`;
  }

  const wid = getEffectiveEntryWalletId();
  const w = store.walletById(wid) || store.getActiveWallets()[0];
  const balances = store.getWalletBalances();
  $('#entryWalletIc').innerHTML = walletIcon(w);
  $('#entryWalletName').textContent = w ? w.name : 'Tiền mặt';
  $('#entryWalletBal').textContent = fmtShort(w ? (balances[w.id] || 0) : 0);

  $('#mcLabel').textContent = `Chi T${now.getMonth() + 1}`;
  $('#mcTotal').textContent = fmtShort(monthCF.expense);
  $('#mcIncome').textContent = fmtShort(monthCF.income);

  const budget = store.getState().budget;
  const ring = $('#budgetRing');
  const sub = $('#mcSub');
  const today = `<span class="mc-today">Hôm nay <b class="num">${fmtShort(todayCF.expense)}</b>${todayCF.income > 0 ? `<span class="td-inc"> · <b class="num">+${fmtShort(todayCF.income)}</b></span>` : ''}</span>`;
  if (budget > 0) {
    const pct = monthCF.expense / budget;
    const C = 2 * Math.PI * 24;
    const prog = $('.prog', ring);
    prog.style.strokeDasharray = String(C);
    prog.style.strokeDashoffset = String(C * (1 - Math.min(pct, 1)));
    prog.setAttribute('stroke', pct >= 1 ? '#ff5c7a' : 'url(#ringGrad)');
    $('.ring-text', ring).textContent = Math.round(pct * 100) + '%';
    ring.style.display = '';
    const left = budget - monthCF.expense;
    const daysLeft = daysInMonth(now) - now.getDate() + 1;
    sub.innerHTML = `${today}<span class="mc-today"> · </span>` + (left >= 0
      ? `Còn <b>${fmtShort(left)}</b> · ~<b>${fmtShort(left / daysLeft)}</b>/ngày`
      : `${icon('warn')} Vượt ngân sách <b style="color:var(--bad)">${fmtShort(-left)}</b>`);
  } else {
    ring.style.display = 'none';
    sub.innerHTML = today;
  }

  if (ui.mode === 'transfer') renderTransferPanel();
  else renderBalancePreview();
}

function renderQuick() {
  const list = ui.mode === 'transfer' ? QUICK_TRANSFER : QUICK_AMOUNTS;
  $('#quickRow').innerHTML = list.map(v => `<button class="quick num" data-v="${v}"><span class="plus">+</span>${fmtShort(v)}</button>`).join('');
}

function openEntryWalletPicker() {
  const active = store.getActiveWallets();
  const balances = store.getWalletBalances();
  const curId = getEffectiveEntryWalletId();
  openSheet(`
    <h3>Chọn ví ghi giao dịch</h3>
    <div>${active.map(w => `
      <button class="wallet-pick-row${w.id === curId ? ' sel' : ''}" data-wid="${w.id}">
        <span style="display:flex;align-items:center;gap:10px;min-width:0">
          <span class="wi-ic" style="--wc:${w.color};width:34px;height:34px">${walletIcon(w)}</span>
          <span style="font-weight:700;font-size:14.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHTML(w.name)}</span>
        </span>
        <b class="num" style="font-size:14px">${fmt(balances[w.id] || 0)}</b>
      </button>`).join('')}
    </div>
    <div class="btn-row"><button class="btn" id="wpManage">Quản lý ví</button><button class="btn primary" id="wpClose">Đóng</button></div>
  `, body => {
    $$('[data-wid]', body).forEach(btn => {
      btn.onclick = () => {
        ui.entryWalletId = btn.dataset.wid;
        closeSheet();
        renderMonthCard();
        haptic();
      };
    });
    $('#wpManage', body).onclick = () => { closeSheet(); setTab('wallets'); };
    $('#wpClose', body).onclick = closeSheet;
  });
}

/* =================== WALLETS (Ví — Archive-only) =================== */
function renderWallets() {
  const now = new Date();
  const entries = store.getEntries();
  const balances = store.getWalletBalances();
  const netWorth = store.getNetWorth();
  const mFrom = startOfMonth(now).getTime();
  const mTo = addMonths(now, 1).getTime();
  const cf = computeCashflowSummary(entries, mFrom, mTo);

  const active = store.getActiveWallets();
  const archived = store.getArchivedWallets();
  const defId = store.getState().defaultWalletId;

  $('#nwWalletCount').textContent = `${active.length} ví đang dùng`;
  animateNumber($('#nwTotal'), netWorth);
  $('#nwMonth1').textContent = String(now.getMonth() + 1);
  $('#nwMonth2').textContent = String(now.getMonth() + 1);
  $('#nwIncome').textContent = fmtShort(cf.income);
  $('#nwExpense').textContent = fmtShort(cf.expense);
  $('#nwNet').textContent = `${cf.net >= 0 ? '+' : ''}${fmt(cf.net)}`;
  $('#activeWalletCount').textContent = String(active.length);

  const rowHTML = (w, isArch) => {
    const bal = balances[w.id] || 0;
    const cnt = store.getWalletTxCount(w.id);
    const isDef = !isArch && w.id === defId;
    return `
      <div class="wallet-item${isArch ? ' archived' : ''}" data-wid="${w.id}">
        <div class="wi-ic" style="--wc:${escapeHTML(w.color)}">${walletIcon(w)}</div>
        <div class="wi-mid">
          <div class="wi-name">${escapeHTML(w.name)}${isDef ? '<span class="wi-badge">Mặc định</span>' : ''}</div>
          <div class="wi-sub">${cnt} giao dịch · Ban đầu ${fmtShort(w.initialBalance || 0)}</div>
        </div>
        ${isArch ? `<button class="wallet-restore-btn" data-restore="${w.id}">Khôi phục</button>` : `<div class="wi-bal num${bal < 0 ? ' neg' : ''}">${fmt(bal)}</div>`}
      </div>`;
  };

  $('#activeWalletList').innerHTML = active.map(w => rowHTML(w, false)).join('');
  $('#archivedWrap').hidden = archived.length === 0;
  $('#archivedWalletCount').textContent = String(archived.length);
  $('#archivedWalletList').innerHTML = archived.map(w => rowHTML(w, true)).join('');
}

function openWalletForm(walletId = null) {
  const existing = walletId ? store.walletById(walletId) : null;
  let wIcon = existing ? existing.icon : 'bank';
  let color = existing ? existing.color : WALLET_COLORS[1];
  const isDefault = existing && store.getState().defaultWalletId === existing.id;
  const canArchive = existing && !existing.archived && store.getActiveWallets().length > 1;
  const bal = existing ? (store.getWalletBalances()[existing.id] || 0) : 0;

  openSheet(`
    <h3>${existing ? 'Quản lý ví' : 'Tạo ví mới'}</h3>
    ${existing ? `<div class="sync-desc">Số dư hiện tại: <b class="num" style="color:var(--text)">${fmt(bal)}</b> · ${store.getWalletTxCount(existing.id)} giao dịch</div>` : ''}
    <div class="field"><label>Tên ví</label><input class="input" id="wfName" maxlength="40" placeholder="VD: Vietcombank, MoMo…" value="${escapeHTML(existing?.name || '')}"></div>
    <div class="field"><label>Số dư ban đầu (₫)</label><input class="input num" id="wfInit" inputmode="numeric" placeholder="0" value="${existing ? fmtDigits(existing.initialBalance || 0) : ''}"></div>
    <div class="field"><label>Biểu tượng</label><div class="icon-row">${WALLET_ICONS.map(k => `<button type="button" class="icon-pick${k === wIcon ? ' sel' : ''}" data-ic="${k}" aria-label="${k}">${icon(k)}</button>`).join('')}</div></div>
    <div class="field"><label>Màu nhận diện</label><div class="color-row">${WALLET_COLORS.map(c => `<button type="button" class="color-dot${c.toLowerCase() === color.toLowerCase() ? ' sel' : ''}" data-col="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}</div></div>
    ${existing && !existing.archived && !isDefault ? `<div class="set-row"><div><div class="sl">Ví mặc định</div><div class="ss">Tự chọn sẵn khi mở tab Ghi</div></div><button type="button" class="set-btn" id="wfSetDefault">Đặt mặc định</button></div>` : ''}
    ${existing && !existing.archived ? `<div class="set-row"><div><div class="sl">Lưu trữ ví</div><div class="ss">${canArchive ? 'Ẩn khỏi màn Ghi nhanh, giữ nguyên lịch sử & số dư' : 'Phải giữ lại ít nhất 1 ví đang hoạt động'}</div></div><button type="button" class="set-btn danger" id="wfArchive" ${canArchive ? '' : 'disabled'}>Lưu trữ</button></div>` : ''}
    ${existing && existing.archived ? `<div class="set-row"><div><div class="sl">Khôi phục ví</div><div class="ss">Hiện lại ví trong màn Ghi nhanh</div></div><button type="button" class="set-btn" id="wfUnarchive">Khôi phục</button></div>` : ''}
    ${existing ? `<div class="set-row"><div><div class="sl">Xoá ví</div><div class="ss">${existing.archived || canArchive ? 'Xoá ví cùng các khoản thu chi của ví' : 'Phải giữ lại ít nhất 1 ví đang hoạt động'}</div></div><button type="button" class="set-btn danger" id="wfDelete" ${existing.archived || canArchive ? '' : 'disabled'}>Xoá</button></div>` : ''}
    <div class="btn-row"><button type="button" class="btn" id="wfCancel">Đóng</button><button type="button" class="btn primary" id="wfSave">${existing ? 'Lưu ví' : 'Tạo ví'}</button></div>
  `, body => {
    const initInput = $('#wfInit', body);
    initInput.addEventListener('input', () => {
      const neg = initInput.value.trim().startsWith('-');
      const n = parseDigits(initInput.value);
      initInput.value = n ? `${neg ? '-' : ''}${fmtDigits(n)}` : (neg ? '-' : '');
    });
    $$('[data-ic]', body).forEach(b => {
      b.onclick = () => {
        wIcon = b.dataset.ic;
        $$('[data-ic]', body).forEach(x => x.classList.toggle('sel', x === b));
        haptic();
      };
    });
    $$('[data-col]', body).forEach(b => {
      b.onclick = () => {
        color = b.dataset.col;
        $$('[data-col]', body).forEach(x => x.classList.toggle('sel', x === b));
        haptic();
      };
    });
    $('#wfCancel', body).onclick = closeSheet;
    const delBtn = $('#wfDelete', body);
    if (delBtn) delBtn.onclick = () => confirmDeleteWallet(existing);
    const setDefBtn = $('#wfSetDefault', body);
    if (setDefBtn) setDefBtn.onclick = () => {
      try {
        store.setDefaultWallet(existing.id);
        ui.entryWalletId = existing.id;
        closeSheet();
        toast(`⭐ Đã đặt "${escapeHTML(existing.name)}" làm mặc định`);
      } catch (err) { toast('⚠️ ' + escapeHTML(err.message)); }
    };
    const archBtn = $('#wfArchive', body);
    if (archBtn) archBtn.onclick = () => {
      try {
        store.archiveWallet(existing.id);
        closeSheet();
        toast(`📦 Đã lưu trữ "${escapeHTML(existing.name)}" (giữ nguyên lịch sử)`);
      } catch (err) { toast('⚠️ ' + escapeHTML(err.message)); }
    };
    const unarchBtn = $('#wfUnarchive', body);
    if (unarchBtn) unarchBtn.onclick = () => {
      try {
        store.unarchiveWallet(existing.id);
        closeSheet();
        toast(`✅ Đã khôi phục "${escapeHTML(existing.name)}"`);
      } catch (err) { toast('⚠️ ' + escapeHTML(err.message)); }
    };
    $('#wfSave', body).onclick = () => {
      const name = $('#wfName', body).value.trim();
      const rawInit = initInput.value.trim();
      const neg = rawInit.startsWith('-');
      const initialBalance = (neg ? -1 : 1) * parseDigits(rawInit);
      try {
        if (existing) {
          store.updateWallet(existing.id, { name, icon: wIcon, color, initialBalance });
          toast('✅ Đã cập nhật ví');
        } else {
          const w = store.addWallet({ name, icon: wIcon, color, initialBalance });
          toast(`✅ Đã tạo ví "${escapeHTML(w.name)}"`);
        }
        closeSheet();
      } catch (err) {
        retrigger($('#wfName', body), 'shake');
        toast('⚠️ ' + escapeHTML(err.message));
      }
    };
  });
}

function confirmDeleteWallet(w) {
  const { doomed, keptTransfers } = store.getWalletDeletionPlan(w.id);
  openSheet(`
    <h3>Xoá ví “${escapeHTML(w.name)}”?</h3>
    <p class="sync-desc"><b>${doomed.length} giao dịch</b> của ví sẽ bị xoá vĩnh viễn, không khôi phục được.${keptTransfers ? ` ${keptTransfers} khoản chuyển với ví khác được giữ để số dư ví đó không đổi.` : ''}</p>
    <div class="btn-row"><button type="button" class="btn" id="wdExport">Xuất JSON trước</button></div>
    <div class="btn-row"><button type="button" class="btn" id="wdCancel">Huỷ</button><button type="button" class="btn danger" id="wdConfirm">Xoá vĩnh viễn</button></div>
  `, body => {
    $('#wdExport', body).onclick = doExport;
    $('#wdCancel', body).onclick = closeSheet;
    $('#wdConfirm', body).onclick = () => {
      try {
        const { removed } = store.deleteWallet(w.id);
        closeSheet();
        toast(`🗑 Đã xoá ví "${escapeHTML(w.name)}" và ${removed} giao dịch`);
      } catch (err) { toast('⚠️ ' + escapeHTML(err.message)); }
    };
  });
}

/* =================== STATS (Thu / Chi / Ròng — excludes transfer) =================== */
function periodRange() {
  const a = ui.anchor;
  let from, to, prevFrom, label;
  if (ui.period === 'week') {
    from = startOfWeek(a); to = addDays(from, 7); prevFrom = addDays(from, -7);
    label = `${ddmm(from)} – ${ddmm(addDays(to, -1))}`;
  } else if (ui.period === 'month') {
    from = startOfMonth(a); to = addMonths(from, 1); prevFrom = addMonths(from, -1);
    label = `Tháng ${from.getMonth() + 1}, ${from.getFullYear()}`;
  } else {
    from = startOfYear(a); to = new Date(from.getFullYear() + 1, 0, 1); prevFrom = new Date(from.getFullYear() - 1, 0, 1);
    label = `Năm ${from.getFullYear()}`;
  }
  return { from, to, prevFrom, label };
}

function groupByCat(list) {
  const m = new Map();
  for (const e of list) m.set(e.cat, (m.get(e.cat) || 0) + e.amount);
  return [...m.entries()].map(([id, value]) => ({ ...catById(id), value })).sort((a, b) => b.value - a.value);
}

function barData(list, from, to) {
  const now = new Date();
  const today = startOfDay(now).getTime();
  if (ui.period === 'year') {
    const y = from.getFullYear();
    const arr = Array.from({ length: 12 }, (_, m) => ({
      label: 'T' + (m + 1), tip: `Tháng ${m + 1}/${y}`, value: 0,
      hl: y === now.getFullYear() && m === now.getMonth(),
      future: y > now.getFullYear() || (y === now.getFullYear() && m > now.getMonth()),
    }));
    for (const e of list) arr[new Date(e.ts).getMonth()].value += e.amount;
    return arr;
  }
  const n = Math.round((to - from) / DAY);
  const arr = [];
  for (let i = 0; i < n; i++) {
    const d = addDays(from, i), k = d.getTime();
    arr.push({
      label: ui.period === 'week' ? WD_SHORT[d.getDay()] : (i === 0 || (i + 1) % 5 === 0 ? String(i + 1) : ''),
      tip: dayLabel(k, true), value: 0, hl: k === today, future: k > today,
    });
  }
  for (const e of list) {
    const i = Math.round((startOfDay(e.ts).getTime() - from.getTime()) / DAY);
    if (arr[i]) arr[i].value += e.amount;
  }
  return arr;
}

function streak(all) {
  const days = new Set(all.map(e => startOfDay(e.ts).getTime()));
  let d = startOfDay(new Date());
  if (!days.has(d.getTime())) d = addDays(d, -1);
  let n = 0;
  while (days.has(d.getTime())) { n++; d = addDays(d, -1); }
  return n;
}

function topWeekday(list) {
  const since = startOfDay(new Date()).getTime() - 89 * DAY;
  const sums = Array(7).fill(0);
  let cnt = 0;
  for (const e of list) {
    if (e.ts < since) break;
    sums[new Date(e.ts).getDay()] += e.amount;
    cnt++;
  }
  if (cnt < 5) return null;
  let best = 0;
  for (let i = 1; i < 7; i++) if (sums[i] > sums[best]) best = i;
  return { day: best, avg: sums[best] / (90 / 7) };
}

function renderInsights(list, total, from, to, allType) {
  const now = Date.now();
  const f = from.getTime(), t = to.getTime();
  const elapsedDays = Math.max(1, Math.ceil((Math.min(now, t) - f) / DAY));
  const avg = total / elapsedDays;
  const isInc = ui.statType === 'income';
  const cards = [];
  cards.push({ e: 'chart', l: 'Trung bình / ngày', v: fmt(avg), s: `trong ${elapsedDays} ngày` });
  cards.push({ e: 'receipt', l: 'Số giao dịch', v: String(list.length), s: list.length ? `TB ${fmtShort(total / list.length)}/lần` : '—' });
  if (list.length) {
    const big = list.reduce((a, b) => (b.amount > a.amount ? b : a));
    const bc = catById(big.cat);
    cards.push({ e: bc.id, l: 'Khoản lớn nhất', v: fmt(big.amount), s: `${big.note ? escapeHTML(big.note) + ' · ' : ''}${dayLabel(big.ts, true)}` });
    const top = groupByCat(list)[0];
    cards.push({ e: top.id, l: isInc ? 'Nguồn thu chính' : 'Tiêu nhiều nhất', v: top.name, s: `${Math.round(top.value / total * 100)}% tổng ${isInc ? 'thu' : 'chi'}` });
  }
  if (!isInc && ui.period === 'month' && now >= f && now < t) {
    const proj = avg * daysInMonth(from);
    const budget = store.getState().budget;
    const s = budget
      ? (proj > budget ? `Có thể vượt ngân sách ${fmtShort(proj - budget)}` : `Dưới ngân sách ${fmtShort(budget - proj)}`)
      : 'nếu giữ nhịp chi như hiện tại';
    cards.push({ e: 'target', l: 'Dự báo cuối tháng', v: fmt(proj), s, wide: true });
  }
  cards.push({ e: 'flame', l: 'Chuỗi ghi chép', v: `${streak(store.getEntries())} ngày`, s: 'liên tục có ghi giao dịch' });
  const wd = topWeekday(allType);
  if (wd) cards.push({ e: 'calendar', l: isInc ? 'Ngày hay nhận tiền' : 'Ngày “đốt ví”', v: WD_FULL[wd.day], s: `TB ${fmtShort(wd.avg)} · 90 ngày qua` });
  $('#insights').innerHTML = cards.map((c, i) => `<div class="ins${c.wide ? ' wide' : ''}" style="--i:${i}"><div class="ie">${icon(c.e)}</div><div class="il">${c.l}</div><div class="iv num">${c.v}</div><div class="is">${c.s}</div></div>`).join('');
}

function renderStats() {
  const { from, to, prevFrom, label } = periodRange();
  const all = store.getEntries();
  const f = from.getTime(), t = to.getTime(), pf = prevFrom.getTime();
  const now = Date.now();

  const cf = computeCashflowSummary(all, f, t);
  $('#cfExpense').textContent = fmt(cf.expense);
  $('#cfIncome').textContent = fmt(cf.income);
  $('#cfNet').textContent = `${cf.net >= 0 ? '+' : ''}${fmt(cf.net)}`;
  $('#cfTransferNote').textContent = cf.transferCount ? `· Chuyển ví: ${fmtShort(cf.transferTotal)} (tách riêng)` : '';

  const allType = all.filter(e => (ui.statType === 'income' ? e.type === 'income' : (e.type !== 'income' && e.type !== 'transfer')));
  const list = allType.filter(e => e.ts >= f && e.ts < t);
  const total = list.reduce((s, e) => s + e.amount, 0);
  const isCurrent = now >= f && now < t;
  const prevEnd = isCurrent ? Math.min(f, pf + (now - f)) : f;
  const prevTotal = allType.filter(e => e.ts >= pf && e.ts < prevEnd).reduce((s, e) => s + e.amount, 0);

  $('#statTypeTitle').textContent = ui.statType === 'income' ? 'Tổng thu trong kỳ' : 'Tổng chi trong kỳ';
  $('#heatmapTitle').textContent = ui.statType === 'income' ? 'Nhịp thu nhập 15 tuần' : 'Nhịp chi tiêu 15 tuần';
  $('#periodLabel').textContent = label;
  $('#nextPeriod').disabled = t > now;
  animateNumber($('#statTotal'), total, { from: 0 });

  const d = $('#statDelta');
  if (prevTotal > 0) {
    const pct = (total - prevTotal) / prevTotal * 100;
    const up = pct >= 0;
    const isGood = ui.statType === 'income' ? up : !up;
    d.className = 'delta ' + (isGood ? 'down' : 'up');
    d.textContent = `${up ? '▲' : '▼'} ${Math.abs(pct).toFixed(0)}% so với ${isCurrent ? PREV_SAME[ui.period] : PREV_FULL[ui.period]}`;
  } else {
    d.className = 'delta';
    d.textContent = `${list.length} giao dịch`;
  }

  bars($('#barChart'), barData(list, from, to), $('#barTip'));
  const byCat = groupByCat(list);
  donut($('#donut'), byCat, total);
  $('#legend').innerHTML = byCat.length
    ? byCat.map((x, i) => `<li style="${catVars(x)};--i:${i}"><span class="dot"></span><span class="ln">${catIcon(x)} ${x.name}</span><span class="num">${fmtShort(x.value)}</span><span class="pc">${Math.round(x.value / total * 100)}%</span></li>`).join('')
    : '<li style="--i:0" class="muted">Chưa có dữ liệu trong kỳ này</li>';
  renderInsights(list, total, from, to, allType);
  heatmap($('#heatmap'), allType, 15);
}

function setPeriod(p) {
  ui.period = p;
  ui.anchor = new Date();
  $$('#periodSeg button').forEach(b => b.classList.toggle('active', b.dataset.p === p));
  $('#periodSeg .seg-thumb').style.transform = `translateX(${PERIODS.indexOf(p) * 100}%)`;
  renderStats();
  haptic();
}

function setStatType(t) {
  ui.statType = t === 'income' ? 'income' : 'expense';
  $$('#statTypeSeg button').forEach(b => b.classList.toggle('active', b.dataset.t === ui.statType));
  $('#statTypeSeg .seg-thumb').style.transform = `translateX(${ui.statType === 'income' ? 100 : 0}%)`;
  renderStats();
  haptic();
}

function shiftPeriod(dir) {
  const a = ui.anchor;
  if (ui.period === 'week') ui.anchor = addDays(startOfWeek(a), 7 * dir);
  else if (ui.period === 'month') ui.anchor = addMonths(a, dir);
  else ui.anchor = new Date(a.getFullYear() + dir, 0, 1);
  renderStats();
  haptic();
}

/* =================== HISTORY (Chi / Thu / Chuyển ví + Wallet filters) =================== */
function buildHistFilters() {
  const typeWrap = $('#typeFilter');
  typeWrap.innerHTML = [
    ['all', 'Tất cả'],
    ['expense', 'Chi'],
    ['income', 'Thu'],
    ['transfer', 'Chuyển ví'],
  ].map(([k, lbl]) => `<button class="fchip${ui.histType === k ? ' active' : ''}" data-type="${k}">${lbl}</button>`).join('');

  const walletWrap = $('#walletFilter');
  const wallets = store.getWallets().filter(w => !isDeletedWallet(w));
  if (ui.histWallet !== 'all' && !wallets.some(w => w.id === ui.histWallet)) ui.histWallet = 'all';
  walletWrap.innerHTML = `<button class="fchip${ui.histWallet === 'all' ? ' active' : ''}" data-wallet="all">Mọi ví</button>` +
    wallets.map(w => `<button class="fchip${ui.histWallet === w.id ? ' active' : ''}" data-wallet="${w.id}">${walletIcon(w)} ${escapeHTML(w.name)}${w.archived ? ' (cũ)' : ''}</button>`).join('');

  const catWrap = $('#catFilter');
  const cats = ui.histType === 'income'
    ? INCOME_CATEGORIES
    : ui.histType === 'expense'
      ? EXPENSE_CATEGORIES
      : ui.histType === 'transfer'
        ? []
        : [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES];
  catWrap.hidden = ui.histType === 'transfer';
  catWrap.innerHTML = cats.length
    ? `<button class="fchip${ui.histCat === 'all' ? ' active' : ''}" data-cat="all">Mọi danh mục</button>` +
      cats.map(c => `<button class="fchip${ui.histCat === c.id ? ' active' : ''}" data-cat="${c.id}">${catIcon(c)} ${c.name}</button>`).join('')
    : '';
}

function walletLabel(id) {
  const w = store.walletById(id);
  if (!w) return id;
  return `${w.name}${isDeletedWallet(w) ? ' (đã xoá)' : w.archived ? ' (lưu trữ)' : ''}`;
}

function matches(e, q) {
  const c = catById(e.cat);
  const w1 = walletLabel(e.walletId);
  const w2 = e.toWalletId ? walletLabel(e.toWalletId) : '';
  if (norm(e.note || '').includes(q) || norm(c.name).includes(q) || norm(w1).includes(q) || norm(w2).includes(q)) return true;
  const digits = q.replace(/\D/g, '');
  return digits.length > 0 && String(e.amount).includes(digits);
}

function itemHTML(e) {
  const c = catById(e.cat);
  const wSrc = walletLabel(e.walletId);
  if (e.type === 'transfer') {
    const wDst = walletLabel(e.toWalletId);
    return `<div class="item" data-id="${e.id}"><div class="item-del">Xoá ${icon('trash')}</div><div class="item-row"><div class="ic" style="${catVars(TRANSFER_CAT)}">${icon('transfer')}</div><div class="mid"><div class="t1">${e.note ? escapeHTML(e.note) : 'Chuyển ví'}</div><div class="t2">${escapeHTML(wSrc)} → ${escapeHTML(wDst)} · ${timeHM(e.ts)}</div></div><div class="amt transfer num">${fmt(e.amount)}</div></div></div>`;
  }
  const isInc = e.type === 'income';
  return `<div class="item" data-id="${e.id}"><div class="item-del">Xoá ${icon('trash')}</div><div class="item-row"><div class="ic" style="${catVars(c)}">${catIcon(c)}</div><div class="mid"><div class="t1">${e.note ? escapeHTML(e.note) : c.name}</div><div class="t2">${e.note ? c.name + ' · ' : ''}${escapeHTML(wSrc)} · ${timeHM(e.ts)}</div></div><div class="amt${isInc ? ' income' : ''} num">${isInc ? '+' : '-'}${fmt(e.amount)}</div></div></div>`;
}

function renderHistory(animate = false) {
  buildHistFilters();
  const list = $('#historyList');
  list.classList.toggle('anim', animate);
  const q = norm(ui.histQuery.trim());
  const all = store.getEntries();
  const filtered = all.filter(e => {
    if (ui.histType !== 'all' && e.type !== ui.histType) return false;
    if (ui.histWallet !== 'all' && e.walletId !== ui.histWallet && e.toWalletId !== ui.histWallet) return false;
    if (ui.histCat !== 'all' && e.cat !== ui.histCat) return false;
    if (q && !matches(e, q)) return false;
    return true;
  });
  if (!filtered.length) {
    list.innerHTML = `<div class="empty"><div class="big-emoji">${icon(all.length ? 'search' : 'income_other')}</div><div>${all.length ? 'Không tìm thấy giao dịch nào' : 'Chưa có giao dịch nào.<br>Qua tab <b>Ghi</b> để thêm khoản đầu tiên!'}</div></div>`;
    return;
  }
  const shown = filtered.slice(0, ui.histLimit);
  const dayCF = new Map();
  for (const e of filtered) {
    const k = startOfDay(e.ts).getTime();
    const cur = dayCF.get(k) || { inc: 0, exp: 0 };
    if (e.type === 'income') cur.inc += e.amount;
    else if (e.type !== 'transfer') cur.exp += e.amount;
    dayCF.set(k, cur);
  }
  const groups = [];
  let cur = null;
  for (const e of shown) {
    const k = startOfDay(e.ts).getTime();
    if (!cur || cur.k !== k) { cur = { k, items: [] }; groups.push(cur); }
    cur.items.push(e);
  }
  const cf = computeCashflowSummary(filtered);
  const sumParts = [`${filtered.length} mục`];
  if (cf.income > 0) sumParts.push(`Thu <b style="color:var(--good)">+${fmtShort(cf.income)}</b>`);
  if (cf.expense > 0) sumParts.push(`Chi <b>-${fmtShort(cf.expense)}</b>`);
  if (cf.transferTotal > 0) sumParts.push(`Chuyển <b style="color:var(--info)">${fmtShort(cf.transferTotal)}</b>`);

  list.innerHTML = `<div class="hist-sum">${sumParts.join(' · ')}</div>` +
    groups.map((g, gi) => {
      const d = dayCF.get(g.k);
      const dt = [d.inc ? `+${fmtShort(d.inc)}` : '', d.exp ? `-${fmtShort(d.exp)}` : ''].filter(Boolean).join(' · ');
      return `<div class="day-group" style="animation-delay:${Math.min(gi, 8) * 40}ms"><div class="day-head"><span>${dayLabel(g.k)}</span><span class="num">${dt}</span></div><div class="day-items">${g.items.map(itemHTML).join('')}</div></div>`;
    }).join('') +
    (filtered.length > shown.length ? `<button class="more-btn" id="moreBtn">Xem thêm (${filtered.length - shown.length})</button>` : '');
}

function deleteWithUndo(id) {
  const e = store.removeEntry(id);
  if (!e) return;
  toast(`🗑 Đã xoá ${fmt(e.amount)}`, 'Hoàn tác', () => { store.restoreEntry(e); toast('↩️ Đã khôi phục'); });
}

function setupSwipe() {
  const list = $('#historyList');
  let row = null, startX = 0, startY = 0, dx = 0, active = false, pid = null;
  list.addEventListener('pointerdown', e => {
    const r = e.target.closest('.item-row');
    if (!r) return;
    row = r; startX = e.clientX; startY = e.clientY; dx = 0; active = false; pid = e.pointerId;
  });
  list.addEventListener('pointermove', e => {
    if (!row || e.pointerId !== pid) return;
    const mx = e.clientX - startX, my = e.clientY - startY;
    if (!active) {
      if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my) * 1.2) {
        active = true;
        row.classList.add('dragging');
        try { row.setPointerCapture(pid); } catch { /* ignore */ }
      } else if (Math.abs(my) > 10) { row = null; return; } else return;
    }
    dx = Math.min(0, mx);
    const shown = dx < -120 ? -120 + (dx + 120) * 0.3 : dx;
    row.style.transform = `translateX(${shown}px)`;
  });
  const end = e => {
    if (!row || e.pointerId !== pid) return;
    const r = row;
    row = null;
    if (!active) return;
    r.classList.remove('dragging');
    lastSwipeAt = Date.now();
    if (dx < -90) {
      const item = r.closest('.item');
      r.style.transform = 'translateX(-100%)';
      item.classList.add('removing');
      haptic(15);
      setTimeout(() => deleteWithUndo(item.dataset.id), 280);
    } else {
      r.style.transform = '';
    }
  };
  list.addEventListener('pointerup', end);
  list.addEventListener('pointercancel', end);
}

function openEdit(id) {
  const e = store.getEntries().find(x => x.id === id);
  if (!e) return;
  let type = e.type || 'expense';
  let cat = e.cat;
  // Ví đã xoá chỉ xuất hiện nếu chính khoản này đang dùng, để lưu không bị đổi ví ngầm
  const wallets = store.getWallets().filter(w => !isDeletedWallet(w) || w.id === e.walletId || w.id === e.toWalletId);
  const walletOptions = (selectedId) => wallets.map(w =>
    `<option value="${w.id}"${w.id === selectedId ? ' selected' : ''}>${escapeHTML(w.name)}${isDeletedWallet(w) ? ' (đã xoá)' : w.archived ? ' (lưu trữ)' : ''}</option>`).join('');

  const renderEditCats = (body) => {
    const wrap = $('#edCatField', body);
    const toWrap = $('#edToWalletField', body);
    const lblFrom = $('#edWalletLbl', body);
    if (type === 'transfer') {
      wrap.hidden = true;
      toWrap.hidden = false;
      lblFrom.textContent = 'Ví nguồn';
      cat = 'transfer';
      return;
    }
    wrap.hidden = false;
    toWrap.hidden = true;
    lblFrom.textContent = type === 'income' ? 'Ví nhận tiền' : 'Ví chi';
    const list = type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    if (!list.some(c => c.id === cat)) cat = list[0].id;
    $('#edCatPick', body).innerHTML = list.map(c => `<button type="button" class="cat${c.id === cat ? ' sel' : ''}" data-cat="${c.id}" style="${catVars(c)}"><span class="ic">${catIcon(c)}</span><span class="nm">${c.name}</span></button>`).join('');
  };

  openSheet(`
    <h3>Sửa giao dịch</h3>
    <div class="seg mode-seg" id="edTypeSeg" data-mode="${type}">
      <span class="seg-thumb" style="transform:translateX(${MODES.indexOf(type) * 100}%)"></span>
      <button type="button" data-m="expense"${type === 'expense' ? ' class="active"' : ''}>Chi</button>
      <button type="button" data-m="income"${type === 'income' ? ' class="active"' : ''}>Thu</button>
      <button type="button" data-m="transfer"${type === 'transfer' ? ' class="active"' : ''}>Chuyển ví</button>
    </div>
    <div class="field" style="margin-top:10px"><label>Số tiền (₫)</label><input class="input big num" id="edAmount" inputmode="numeric" value="${fmtDigits(e.amount)}"></div>
    <div class="field"><label id="edWalletLbl">Ví</label><select class="input" id="edWallet">${walletOptions(e.walletId)}</select></div>
    <div class="field" id="edToWalletField" hidden><label>Ví đích</label><select class="input" id="edToWallet">${walletOptions(e.toWalletId || wallets.find(w => w.id !== e.walletId)?.id || e.walletId)}</select></div>
    <div class="field" id="edCatField"><label>Danh mục</label><div class="cat-pick" id="edCatPick"></div></div>
    <div class="field"><label>Ghi chú</label><input class="input" id="edNote" maxlength="60" value="${escapeHTML(e.note || '')}" placeholder="Không có"></div>
    <div class="field"><label>Ngày & giờ</label><input class="input" id="edDate" type="datetime-local" value="${toDateTimeInputValue(e.ts)}"></div>
    <div class="btn-row"><button type="button" class="btn danger" id="edDel">Xoá</button><button type="button" class="btn primary" id="edSave">Lưu thay đổi</button></div>
  `, body => {
    renderEditCats(body);
    const amt = $('#edAmount', body);
    amt.addEventListener('input', () => { const n = parseDigits(amt.value); amt.value = n ? fmtDigits(n) : ''; });
    $('#edTypeSeg', body).addEventListener('click', ev => {
      const b = ev.target.closest('button[data-m]');
      if (!b) return;
      type = b.dataset.m;
      $('#edTypeSeg', body).dataset.mode = type;
      $$('#edTypeSeg button', body).forEach(x => x.classList.toggle('active', x === b));
      $('#edTypeSeg .seg-thumb', body).style.transform = `translateX(${MODES.indexOf(type) * 100}%)`;
      renderEditCats(body);
      haptic();
    });
    $('#edCatPick', body).addEventListener('click', ev => {
      const b = ev.target.closest('.cat');
      if (!b) return;
      cat = b.dataset.cat;
      $$('#edCatPick .cat', body).forEach(x => x.classList.toggle('sel', x === b));
      haptic();
    });
    $('#edDel', body).onclick = () => { closeSheet(); deleteWithUndo(id); };
    $('#edSave', body).onclick = () => {
      const n = parseDigits(amt.value);
      if (!n) { retrigger(amt, 'shake'); return; }
      const walletId = $('#edWallet', body).value;
      const toWalletId = type === 'transfer' ? $('#edToWallet', body).value : null;
      if (type === 'transfer' && (!toWalletId || toWalletId === walletId)) {
        toast('⚠️ Chọn 2 ví khác nhau khi chuyển ví');
        return;
      }
      const dv = $('#edDate', body).value;
      const ts = dv ? new Date(dv).getTime() : e.ts;
      store.updateEntry(id, {
        type,
        amount: n,
        walletId,
        toWalletId,
        cat: type === 'transfer' ? 'transfer' : cat,
        note: $('#edNote', body).value.trim(),
        ts: Number.isFinite(ts) ? ts : e.ts,
      });
      closeSheet();
      toast('✅ Đã cập nhật');
    };
  });
}

/* =================== SHEET / SETTINGS / TOAST =================== */
let sheetOpener = null;

// inert: khi sheet mở thì khoá nền, khi đóng thì khoá sheet (không Tab lạc vào phần bị ẩn)
function setSheetModal(open) {
  const sheet = $('#sheet');
  for (const el of document.body.children) {
    if (['sheet', 'backdrop', 'toast'].includes(el.id) || el.tagName === 'SCRIPT') continue;
    el.inert = open;
  }
  sheet.inert = !open;
}

function openSheet(html, onMount) {
  if (!$('#sheet').classList.contains('open')) sheetOpener = document.activeElement;
  setSheetModal(true);
  const body = $('#sheetBody');
  body.innerHTML = html;
  const title = body.querySelector('h3');
  if (title) title.id = 'sheetTitle';
  $('#sheet').scrollTop = 0;
  $('#sheet').classList.add('open');
  $('#backdrop').classList.add('open');
  if (onMount) onMount(body);
  if (!$('#sheet').contains(document.activeElement)) $('#sheet').focus({ preventScroll: true });
}

function closeSheet() {
  const wasOpen = $('#sheet').classList.contains('open');
  $('#sheet').classList.remove('open');
  $('#backdrop').classList.remove('open');
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  if (!wasOpen) return;
  setSheetModal(false);
  // Trả focus về nút đã mở sheet; bỏ qua ô nhập để không bật lại bàn phím
  if (sheetOpener?.isConnected && sheetOpener.tagName !== 'INPUT') sheetOpener.focus({ preventScroll: true });
  sheetOpener = null;
}

function setupSheetDrag() {
  const sheet = $('#sheet'), grab = $('.sheet-grab');
  let y0 = null, dy = 0;
  grab.addEventListener('pointerdown', e => {
    y0 = e.clientY; dy = 0;
    sheet.style.transition = 'none';
    try { grab.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  grab.addEventListener('pointermove', e => {
    if (y0 === null) return;
    dy = Math.max(0, e.clientY - y0);
    sheet.style.transform = `translateY(${dy}px)`;
  });
  const up = () => {
    if (y0 === null) return;
    y0 = null;
    sheet.style.transition = '';
    sheet.style.transform = '';
    if (dy > 100) closeSheet();
  };
  grab.addEventListener('pointerup', up);
  grab.addEventListener('pointercancel', up);
}

async function doExport() {
  const name = `xu-backup-${toDateInputValue(Date.now())}.json`;
  const file = new File([store.exportJSON()], name, { type: 'application/json' });
  if (!finePointer() && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Xu backup' }); return; } catch (err) { if (err && err.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast('📦 Đã xuất file sao lưu');
}

const SYNC_LABELS = {
  signed_out: 'Chưa đăng nhập',
  syncing: 'Đang đồng bộ…',
  synced: 'Đã đồng bộ',
  offline: 'Ngoại tuyến',
  error: 'Lỗi đồng bộ',
};

function renderSyncButton() {
  const btn = $('#btnSync');
  if (!btn) return;
  const st = sync.getSyncState();
  if (!st.user) {
    btn.innerHTML = ICONS.cloud;
    btn.setAttribute('aria-label', 'Đăng nhập đồng bộ');
    return;
  }
  const initial = escapeHTML((st.user.name || st.user.email || 'U').trim().charAt(0).toUpperCase());
  const avatar = st.user.photo
    ? `<img class="avatar" src="${escapeHTML(st.user.photo)}" alt="" referrerpolicy="no-referrer">`
    : `<span class="avatar-fb">${initial}</span>`;
  btn.innerHTML = `${avatar}<span class="sync-dot ${st.status}"></span>`;
  btn.setAttribute('aria-label', `Tài khoản · ${SYNC_LABELS[st.status] || ''}`);
}

function renderSyncCard(container = $('#syncCard')) {
  if (!container) return;
  const st = sync.getSyncState();
  if (!st.configured) {
    container.innerHTML = `<div class="sync-card-title"><span>Đồng bộ đa thiết bị</span><span class="sync-badge">Chưa cấu hình</span></div><div class="sync-desc">Chưa có cấu hình Firebase.</div>`;
    return;
  }
  if (!st.user) {
    container.innerHTML = `
      <div class="sync-card-title"><span>Đồng bộ đa thiết bị</span><span class="sync-badge">Cục bộ</span></div>
      <div class="sync-desc">Đăng nhập Google để tự động đồng bộ thu chi &amp; đa ví giữa iPhone và máy tính theo thời gian thực.</div>
      <button class="btn-google" id="stSignIn">${ICONS.google}<span>Đăng nhập bằng Google</span></button>
    `;
    const btn = $('#stSignIn', container);
    btn.onclick = async () => {
      btn.disabled = true;
      $('span', btn).textContent = 'Đang mở đăng nhập…';
      try {
        await sync.signInGoogle();
        toast('☁️ Đã đăng nhập & bật đồng bộ');
      } catch (err) {
        toast('⚠️ ' + escapeHTML(err?.message || 'Đăng nhập thất bại'));
        btn.disabled = false;
        $('span', btn).textContent = 'Đăng nhập bằng Google';
      }
    };
    return;
  }
  const initial = escapeHTML((st.user.name || st.user.email || 'U').trim().charAt(0).toUpperCase());
  const avatar = st.user.photo
    ? `<img class="sync-avatar" src="${escapeHTML(st.user.photo)}" alt="" referrerpolicy="no-referrer">`
    : `<div class="sync-avatar">${initial}</div>`;
  const badgeText = SYNC_LABELS[st.status] || 'Đã kết nối';
  container.innerHTML = `
    <div class="sync-card-title"><span>Đồng bộ đa thiết bị</span><span class="sync-badge ${st.status}">${badgeText}</span></div>
    <div class="sync-user">
      ${avatar}
      <div class="sync-meta">
        <div class="sync-name">${escapeHTML(st.user.name)}</div>
        <div class="sync-email">${escapeHTML(st.user.email)}</div>
      </div>
      <button class="set-btn" id="stSignOut">Đăng xuất</button>
    </div>
    ${st.error ? `<div class="sync-err">${escapeHTML(st.error)}</div>` : ''}
  `;
  $('#stSignOut', container).onclick = async () => {
    if (sync.hasUnsyncedWrites()) {
      const cur = sync.getSyncState();
      const countTxt = cur.unsyncedCount > 1 ? `${cur.unsyncedCount} khoản` : 'khoản';
      openSheet(`
        <h3>Chưa đồng bộ xong</h3>
        <p class="sync-desc">Vẫn còn <b>${countTxt}</b> ngoại tuyến chưa đồng bộ lên đám mây. Bạn nên ở lại chờ mạng để đảm bảo dữ liệu lên máy chủ ngay, hoặc sao lưu JSON rồi đăng xuất an toàn.</p>
        <div class="btn-row">
          <button class="btn" id="soBackupExit">Sao lưu JSON &amp; Đăng xuất an toàn</button>
          <button class="btn primary" id="soStay">Ở lại chờ đồng bộ</button>
        </div>
      `, sheetBody => {
        $('#soStay', sheetBody).onclick = () => closeSheet();
        $('#soBackupExit', sheetBody).onclick = async () => {
          try {
            downloadTextFile(`xu-unsynced-backup-${toDateInputValue(Date.now())}.json`, store.exportJSON());
            await sync.signOutGoogle({ force: true });
            closeSheet();
            toast('📦 Đã sao lưu & đăng xuất an toàn (khoản chờ đồng bộ sẽ tự khôi phục khi đăng nhập lại)');
          } catch (err) {
            toast('⚠️ ' + escapeHTML(err?.message || 'Không đăng xuất được'));
          }
        };
      });
      return;
    }
    try {
      await sync.signOutGoogle();
      toast('👋 Đã đăng xuất (không gian trên máy đã được làm sạch)');
    } catch (err) {
      toast('⚠️ ' + escapeHTML(err?.message || 'Không đăng xuất được'));
    }
  };
}

function downloadTextFile(filename, text, type = 'application/json') {
  const file = new File([text], filename, { type });
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function renderSyncAlert() {
  const el = $('#syncAlert');
  if (!el) return;
  const st = sync.getSyncState();

  if (st.versionBlocked) {
    el.hidden = false;
    el.className = 'sync-alert';
    el.innerHTML = `<div class="sync-alert-msg">⚠️ <b>Phiên bản cũ:</b> ${escapeHTML(st.error || 'Vui lòng tải lại trang để tiếp tục đồng bộ an toàn.')}</div><div class="sync-alert-actions"><button class="sync-alert-btn" id="saReload">Tải lại</button></div>`;
    $('#saReload', el).onclick = () => location.reload();
    return;
  }

  if (st.mergeDeferred) {
    el.hidden = false;
    el.className = 'sync-alert warn';
    el.innerHTML = `<div class="sync-alert-msg">📶 ${escapeHTML(st.error || 'Chưa thể kiểm tra dữ liệu đám mây — dữ liệu trên máy vẫn an toàn.')}</div><div class="sync-alert-actions"><button class="sync-alert-btn" id="saRetryMerge">Thử gộp lại</button></div>`;
    $('#saRetryMerge', el).onclick = () => sync.retryGuestHandoff();
    return;
  }

  if (st.rejectedItems.length > 0) {
    const first = st.rejectedItems[0];
    const amtTxt = first.amount ? ` (${fmt(first.amount)})` : '';
    el.hidden = false;
    el.className = 'sync-alert';
    el.innerHTML = `<div class="sync-alert-msg">⚠️ <b>${st.rejectedItems.length} thao tác bị từ chối đồng bộ</b>${amtTxt}: ${escapeHTML(first.reason)}</div><div class="sync-alert-actions"><button class="sync-alert-btn" id="saExportErr">Xuất lỗi</button><button class="sync-alert-btn" id="saDismissErr">Đóng</button></div>`;
    $('#saExportErr', el).onclick = () => {
      downloadTextFile(`xu-sync-errors-${toDateInputValue(Date.now())}.json`, sync.exportRejectedItemsJSON());
      toast('📦 Đã xuất file thao tác bị từ chối');
    };
    $('#saDismissErr', el).onclick = () => sync.clearRejectedItems();
    return;
  }

  el.hidden = true;
  el.innerHTML = '';
}

function maybePromptGuestConflict() {
  const st = sync.getSyncState();
  if (!st.guestConflict) {
    conflictPromptOpen = false;
    return;
  }
  if (conflictPromptOpen) return;
  conflictPromptOpen = true;
  const { guestCount, email } = st.guestConflict;
  openSheet(`
    <h3>Phát hiện dữ liệu trên máy</h3>
    <p class="sync-desc">Bạn đang có <b>${guestCount} khoản</b> ghi trên máy trước khi đăng nhập, và tài khoản <b>${escapeHTML(email)}</b> cũng đã có dữ liệu trên đám mây. Bạn muốn xử lý thế nào?</p>
    <div class="btn-row">
      <button class="btn" id="gcCloud">Dùng đám mây (tải sao lưu máy)</button>
      <button class="btn primary" id="gcMerge">Gộp vào tài khoản</button>
    </div>
  `, body => {
    $('#gcCloud', body).onclick = async () => {
      downloadTextFile(`xu-guest-backup-${toDateInputValue(Date.now())}.json`, store.exportJSON());
      conflictPromptOpen = false;
      closeSheet();
      await sync.resolveGuestConflict('cloud');
    };
    $('#gcMerge', body).onclick = async () => {
      conflictPromptOpen = false;
      closeSheet();
      await sync.resolveGuestConflict('merge');
    };
  });
}

function updateSettingsFooter() {
  const foot = $('#stFoot');
  if (!foot) return;
  const count = store.getEntries().length;
  const wCount = store.getActiveWallets().length;
  const synced = Boolean(sync.getSyncState().user);
  foot.textContent = `Xu v2.0-r8 · ${count} giao dịch · ${wCount} ví · ${synced ? 'đồng bộ đám mây' : 'chỉ lưu trên thiết bị này'}`;
}

function openSettings() {
  const s = store.getState();
  const synced = Boolean(sync.getSyncState().user);
  openSheet(`
    <h3>Cài đặt</h3>
    <div class="sync-card" id="syncCard"></div>
    <div class="field"><label>Ngân sách chi mỗi tháng (₫)</label><input class="input num" id="stBudget" inputmode="numeric" placeholder="VD: 8.000.000" value="${s.budget ? fmtDigits(s.budget) : ''}"></div>
    <div class="set-row"><div><div class="sl">Sao lưu dữ liệu</div><div class="ss">Xuất file JSON v3 (đủ Thu, Chi, Chuyển ví &amp; Ví)</div></div><button class="set-btn" id="stExport">Xuất</button></div>
    <div class="set-row"><div><div class="sl">Khôi phục</div><div class="ss">Nhập file JSON v1, v2 hoặc v3</div></div><button class="set-btn" id="stImport">Nhập</button><input type="file" id="stFile" accept="application/json,.json" hidden></div>
    <div class="set-row"><div><div class="sl">Dữ liệu mẫu</div><div class="ss">${synced ? 'Chỉ dùng khi chưa đăng nhập để tránh trộn vào dữ liệu đám mây' : 'Thêm 60 ngày thu chi giả để xem thử'}</div></div><button class="set-btn" id="stDemo" ${synced ? 'disabled' : ''}>Tạo</button></div>
    <div class="set-row"><div><div class="sl">Xoá toàn bộ giao dịch</div><div class="ss">Giữ nguyên danh sách ví · Không thể hoàn tác</div></div><button class="set-btn danger" id="stClear">Xoá</button></div>
    <div class="foot" id="stFoot">Xu v2.0-r8 · ${s.transactions.length} giao dịch · ${store.getActiveWallets().length} ví · ${synced ? 'đồng bộ đám mây' : 'chỉ lưu trên thiết bị này'}</div>
  `, body => {
    renderSyncCard($('#syncCard', body));
    const b = $('#stBudget', body);
    b.addEventListener('input', () => { const n = parseDigits(b.value); b.value = n ? fmtDigits(n) : ''; store.setBudget(n); });
    $('#stExport', body).onclick = doExport;
    const file = $('#stFile', body);
    $('#stImport', body).onclick = () => file.click();
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      try {
        const text = await f.text();
        if (confirm('Thay thế toàn bộ dữ liệu hiện tại bằng file này?')) {
          const n = store.importJSON(text);
          closeSheet();
          toast(`📥 Đã khôi phục ${n} giao dịch`);
        }
      } catch (err) {
        toast('⚠️ ' + (err instanceof SyntaxError ? 'File không hợp lệ' : (err.message || 'Không đọc được file')));
      }
      file.value = '';
    });
    $('#stDemo', body).onclick = () => {
      if (!confirm('Thêm dữ liệu mẫu 60 ngày? (có thể xoá sau)')) return;
      try {
        store.seedDemo();
        closeSheet();
        toast('✨ Đã tạo dữ liệu mẫu');
      } catch (err) {
        toast('⚠️ ' + escapeHTML(err?.message || 'Không tạo được dữ liệu mẫu'));
      }
    };
    $('#stClear', body).onclick = () => {
      if (!confirm('Xoá TOÀN BỘ giao dịch?')) return;
      if (!confirm('Chắc chắn chứ? Không thể hoàn tác.')) return;
      store.clearAll();
      closeSheet();
      toast('🗑 Đã xoá toàn bộ giao dịch');
    };
  });
}

function toast(html, actionLabel = '', onAction = null) {
  const t = $('#toast');
  const lead = Object.keys(TOAST_ICONS).find(k => html.startsWith(k));
  if (lead) html = `${icon(TOAST_ICONS[lead])} ${html.slice(lead.length).trim()}`;
  t.innerHTML = `<span class="tmsg">${html}</span><button>${actionLabel}</button>`;
  $('button', t).onclick = () => {
    clearTimeout(toastTimer);
    t.classList.remove('show');
    if (onAction) onAction();
  };
  t.classList.remove('show');
  void t.offsetWidth;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), actionLabel ? 4500 : 2200);
}

/* =================== TABS / GLOBAL =================== */
function setTab(tab) {
  if (ui.tab === tab) {
    if (tab !== 'add' || wideMQ.matches) $('#view-' + tab).scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  ui.tab = tab;
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + tab));
  $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('.tabbar').style.setProperty('--tab', TABS.indexOf(tab));
  $('#app').dataset.tab = tab;
  renderPanels(true);
  haptic();
}

function renderPanels(animate = false) {
  if (shows('wallets')) renderWallets();
  if (shows('stats')) renderStats();
  if (shows('history')) renderHistory(animate);
}

function renderGreeting() {
  const h = new Date().getHours();
  $('#hello').textContent = h < 11 ? 'Chào buổi sáng' : h < 14 ? 'Chào buổi trưa' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
}

function onKey(e) {
  if (e.key === 'Escape') { closeSheet(); return; }
  if ($('#sheet').classList.contains('open')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (ui.tab !== 'add' && !wideMQ.matches) return;
  if (/^[0-9]$/.test(e.key)) { pressKey(e.key); flashKey(e.key); }
  else if (e.key === 'Backspace') { e.preventDefault(); pressKey('back'); flashKey('back'); }
}

function onStoreChange() {
  renderMonthCard();
  renderPanels();
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (['localhost', '127.0.0.1'].includes(location.hostname) || !window.isSecureContext) return;
  navigator.serviceWorker.register('./sw.js').catch(err => console.warn('[xu] SW', err));
}

function applyLocalSafeAreaSim() {
  if (
    ['localhost', '127.0.0.1'].includes(location.hostname) &&
    new URLSearchParams(location.search).get('pwaSafeArea') === '1'
  ) {
    document.documentElement.style.setProperty('--sat', '59px');
    document.documentElement.style.setProperty('--sab', '34px');
    document.documentElement.classList.add('pwa');
  }
}

function init() {
  applyLocalSafeAreaSim();
  if (window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches) {
    document.documentElement.classList.add('pwa');
  }
  buildKeypad();
  buildCatGrid();
  renderQuick();
  buildHistFilters();
  setupSwipe();
  setupSheetDrag();

  $('#entryModeSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-m]');
    if (b) setEntryMode(b.dataset.m);
  });
  $('#entryWalletBtn').addEventListener('click', openEntryWalletPicker);
  $('#catGrid').addEventListener('click', e => {
    const b = e.target.closest('.cat');
    if (b) commit(b.dataset.cat, b);
  });
  $('#tfFrom').addEventListener('change', e => {
    const next = e.target.value;
    if (next === ui.tfTo) ui.tfTo = ui.tfFrom;
    ui.tfFrom = next;
    renderTransferPanel();
  });
  $('#tfTo').addEventListener('change', e => {
    const next = e.target.value;
    if (next === ui.tfFrom) ui.tfFrom = ui.tfTo;
    ui.tfTo = next;
    renderTransferPanel();
  });
  $('#tfSwap').addEventListener('click', () => {
    const tmp = ui.tfFrom;
    ui.tfFrom = ui.tfTo;
    ui.tfTo = tmp;
    renderTransferPanel();
    haptic();
  });
  $('#tfSubmit').addEventListener('click', commitTransfer);
  $('#tfCreateWallet').addEventListener('click', () => openWalletForm(null));

  $('#btnNewWallet').addEventListener('click', () => openWalletForm(null));
  $('#btnQuickTransfer').addEventListener('click', () => {
    setTab('add');
    setEntryMode('transfer');
  });
  $('#activeWalletList').addEventListener('click', e => {
    const card = e.target.closest('.wallet-item');
    if (card) openWalletForm(card.dataset.wid);
  });
  $('#archivedWalletList').addEventListener('click', e => {
    const restoreBtn = e.target.closest('[data-restore]');
    if (restoreBtn) {
      e.stopPropagation();
      try {
        store.unarchiveWallet(restoreBtn.dataset.restore);
        toast('✅ Đã khôi phục ví');
      } catch (err) { toast('⚠️ ' + escapeHTML(err.message)); }
      return;
    }
    const card = e.target.closest('.wallet-item');
    if (card) openWalletForm(card.dataset.wid);
  });

  $('#quickRow').addEventListener('click', e => {
    const b = e.target.closest('.quick');
    if (!b) return;
    const sum = Math.min(parseDigits(ui.raw) + Number(b.dataset.v), 99999999999);
    ui.raw = String(sum);
    renderAmount();
    retrigger(b, 'hit');
    haptic();
  });
  const dateInput = $('#dateInput');
  dateInput.addEventListener('change', onDateChange);
  dateInput.addEventListener('click', () => { if (finePointer()) { try { dateInput.showPicker(); } catch { /* ignore */ } } });
  $('#noteInput').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

  $$('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('#periodSeg button').forEach(b => b.addEventListener('click', () => setPeriod(b.dataset.p)));
  $$('#statTypeSeg button').forEach(b => b.addEventListener('click', () => setStatType(b.dataset.t)));
  $('#prevPeriod').addEventListener('click', () => shiftPeriod(-1));
  $('#nextPeriod').addEventListener('click', () => shiftPeriod(1));
  $('#btnSync').addEventListener('click', openSettings);
  $('#btnSettings').addEventListener('click', openSettings);
  $('#backdrop').addEventListener('click', closeSheet);

  $('#typeFilter').addEventListener('click', e => {
    const b = e.target.closest('[data-type]');
    if (!b) return;
    ui.histType = b.dataset.type;
    ui.histCat = 'all';
    ui.histLimit = 120;
    renderHistory(true);
    haptic();
  });
  $('#walletFilter').addEventListener('click', e => {
    const b = e.target.closest('[data-wallet]');
    if (!b) return;
    ui.histWallet = b.dataset.wallet;
    ui.histLimit = 120;
    renderHistory(true);
    haptic();
  });
  $('#catFilter').addEventListener('click', e => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    ui.histCat = b.dataset.cat;
    ui.histLimit = 120;
    renderHistory(true);
    haptic();
  });
  $('#historyList').addEventListener('click', e => {
    if (e.target.closest('#moreBtn')) { ui.histLimit += 200; renderHistory(); return; }
    const item = e.target.closest('.item');
    if (!item || Date.now() - lastSwipeAt < 400) return;
    openEdit(item.dataset.id);
  });
  let searchTimer = null;
  $('#searchInput').addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { ui.histQuery = e.target.value; ui.histLimit = 120; renderHistory(); }, 120);
  });

  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { renderGreeting(); renderMonthCard(); renderDateChip(); }
  });
  store.subscribe(onStoreChange);
  sync.subscribeNotice(msg => toast(msg));
  sync.subscribeSync(() => {
    renderSyncButton();
    renderSyncAlert();
    renderSyncCard();
    updateSettingsFooter();
    maybePromptGuestConflict();
  });

  renderGreeting();
  renderDateChip();
  renderMonthCard();
  renderAmount(false);
  renderSyncButton();
  renderSyncAlert();
  wideMQ.addEventListener('change', () => { closeSheet(); renderPanels(); });
  renderPanels();
  sync.initSync();
  registerSW();
}

init();

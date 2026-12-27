export const CATEGORIES = [
  { id: 'food',   name: 'Ăn uống',   emoji: '🍜', color: '#FF7A59', color2: '#FF3D77' },
  { id: 'coffee', name: 'Cà phê',    emoji: '☕', color: '#D4A373', color2: '#8B5E3C' },
  { id: 'move',   name: 'Di chuyển', emoji: '🛵', color: '#3DD5F3', color2: '#3B82F6' },
  { id: 'shop',   name: 'Mua sắm',   emoji: '🛍️', color: '#F472B6', color2: '#A855F7' },
  { id: 'bill',   name: 'Hóa đơn',   emoji: '💡', color: '#FACC15', color2: '#F97316' },
  { id: 'fun',    name: 'Giải trí',  emoji: '🎮', color: '#818CF8', color2: '#6366F1' },
  { id: 'health', name: 'Sức khỏe',  emoji: '💊', color: '#34D399', color2: '#10B981' },
  { id: 'other',  name: 'Khác',      emoji: '✨', color: '#94A3B8', color2: '#64748B' },
];
const CAT_MAP = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));
export const catById = id => CAT_MAP[id] || CAT_MAP.other;

const KEY = 'xu.v1';
const DEFAULT_SETTINGS = { quickK: true };
const listeners = new Set();
let syncHandler = null;

export function setSyncHandler(fn) { syncHandler = fn; }
function emitSync(evt) {
  if (syncHandler) {
    try { syncHandler(evt); } catch (err) { console.error('[xu] sync', err); }
  }
}

function byTsDesc(a, b) { return b.ts - a.ts; }
export function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function fresh() { return { v: 1, entries: [], budget: 0, settings: { ...DEFAULT_SETTINGS } }; }
function normalizeEntry(e) {
  if (!e) return null;
  const amount = Math.round(Number(e.amount));
  const ts = Number(e.ts);
  if (!(amount > 0) || !Number.isFinite(ts)) return null;
  const updatedAt = Number.isFinite(Number(e.updatedAt)) && Number(e.updatedAt) > 0 ? Math.round(Number(e.updatedAt)) : ts;
  return { id: String(e.id || uid()), amount, cat: CAT_MAP[e.cat] ? e.cat : 'other', note: String(e.note || '').slice(0, 60), ts, updatedAt };
}
function normalizeState(s) {
  const out = fresh();
  if (!s || typeof s !== 'object') return out;
  out.budget = Math.max(0, Math.round(Number(s.budget) || 0));
  out.settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
  out.entries = (Array.isArray(s.entries) ? s.entries : []).map(normalizeEntry).filter(Boolean).sort(byTsDesc);
  return out;
}
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return normalizeState(JSON.parse(raw));
  } catch (e) { console.warn('[xu] load failed', e); }
  return fresh();
}
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.error('[xu] save failed', e); }
  listeners.forEach(fn => { try { fn(state); } catch (err) { console.error(err); } });
}

let state = load();

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export const getState = () => state;
export const getEntries = () => state.entries;
export const getSettings = () => state.settings;

export function addEntry({ amount, cat, note = '', ts = Date.now() }) {
  const e = normalizeEntry({ id: uid(), amount, cat, note: String(note).trim(), ts, updatedAt: Date.now() });
  if (!e) return null;
  state.entries.push(e);
  state.entries.sort(byTsDesc);
  persist();
  emitSync({ type: 'upsert', entry: e });
  return e;
}
export function updateEntry(id, patch) {
  const i = state.entries.findIndex(x => x.id === id);
  if (i < 0) return;
  const e = normalizeEntry({ ...state.entries[i], ...patch, id, updatedAt: Date.now() });
  if (!e) return;
  state.entries[i] = e;
  state.entries.sort(byTsDesc);
  persist();
  emitSync({ type: 'upsert', entry: e });
}
export function removeEntry(id) {
  const i = state.entries.findIndex(x => x.id === id);
  if (i < 0) return null;
  const [e] = state.entries.splice(i, 1);
  persist();
  emitSync({ type: 'delete', id });
  return e;
}
export function restoreEntry(e) {
  if (!e || state.entries.some(x => x.id === e.id)) return;
  const entry = normalizeEntry({ ...e, updatedAt: Date.now() });
  if (!entry) return;
  state.entries.push(entry);
  state.entries.sort(byTsDesc);
  persist();
  emitSync({ type: 'upsert', entry });
}
export function setBudget(n) {
  state.budget = Math.max(0, Math.round(Number(n) || 0));
  persist();
  emitSync({ type: 'budget', budget: state.budget });
}
export function setSetting(k, v) { state.settings = { ...state.settings, [k]: v }; persist(); }
export const exportJSON = () => JSON.stringify({ app: 'xu', exportedAt: new Date().toISOString(), ...state }, null, 2);
export function importJSON(text) {
  const s = JSON.parse(text);
  if (!s || !Array.isArray(s.entries)) throw new Error('File không đúng định dạng');
  state = normalizeState(s);
  persist();
  emitSync({ type: 'replaceAll', entries: state.entries, budget: state.budget });
  return state.entries.length;
}
export function clearAll() {
  state = { ...fresh(), budget: state.budget, settings: state.settings };
  persist();
  emitSync({ type: 'clearEntries' });
}

export function applyRemoteEntries(entries) {
  state.entries = (Array.isArray(entries) ? entries : []).map(normalizeEntry).filter(Boolean).sort(byTsDesc);
  persist();
}
export function applyRemoteBudget(budget) {
  const b = Math.max(0, Math.round(Number(budget) || 0));
  if (b === state.budget) return;
  state.budget = b;
  persist();
}

export function seedDemo(days = 60) {
  const now = new Date();
  const stamp = Date.now();
  const plan = [
    ['food', 2, 25000, 70000, ['Phở', 'Cơm tấm', 'Bún bò', 'Bánh mì', 'Cơm văn phòng']],
    ['coffee', 1, 25000, 60000, ['Highlands', 'Cà phê sữa đá', 'Trà sữa']],
    ['move', 0.7, 15000, 60000, ['Grab', 'Xăng', 'Gửi xe']],
    ['shop', 0.12, 100000, 800000, ['Shopee', 'Quần áo', 'Đồ gia dụng']],
    ['fun', 0.2, 80000, 300000, ['Xem phim', 'Game', 'Karaoke']],
    ['health', 0.08, 50000, 400000, ['Thuốc', 'Gym']],
    ['other', 0.15, 20000, 200000, ['Quà', 'Linh tinh']],
  ];
  const added = [];
  const push = (amount, cat, note, ts) => {
    if (ts <= Date.now()) {
      const e = { id: uid(), amount, cat, note, ts, updatedAt: stamp };
      state.entries.push(e);
      added.push(e);
    }
  };
  for (let d = 0; d < days; d++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
    for (const [cat, rate, min, max, notes] of plan) {
      const n = Math.floor(rate) + (Math.random() < rate % 1 ? 1 : 0);
      for (let k = 0; k < n; k++) {
        const ts = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 7 + Math.floor(Math.random() * 15), Math.floor(Math.random() * 60)).getTime();
        const amount = Math.round((min + Math.random() * (max - min)) / 1000) * 1000;
        push(amount, cat, Math.random() < 0.7 ? notes[Math.floor(Math.random() * notes.length)] : '', ts);
      }
    }
    if (day.getDate() === 5) push(850000, 'bill', 'Tiền điện', new Date(day.getFullYear(), day.getMonth(), 5, 20, 0).getTime());
    if (day.getDate() === 10) push(250000, 'bill', 'Internet', new Date(day.getFullYear(), day.getMonth(), 10, 9, 30).getTime());
  }
  if (!state.budget) state.budget = 10000000;
  state.entries.sort(byTsDesc);
  persist();
  emitSync({ type: 'upsertMany', entries: added, budget: state.budget });
}

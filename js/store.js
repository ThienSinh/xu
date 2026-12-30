import {
  SCHEMA_VERSION,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  makeDefaultWallet,
  newId,
  nextTimestamp,
  normalizeWallet,
  normalizeTransaction,
  toProfileDoc,
} from './domain/ledger.js';

export const CATEGORIES = EXPENSE_CATEGORIES;
export { EXPENSE_CATEGORIES, INCOME_CATEGORIES };

const ALL_CAT_MAP = Object.fromEntries(
  [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES].map(c => [c.id, c]),
);
export const catById = id => ALL_CAT_MAP[id] || ALL_CAT_MAP.other;

const KEY = 'xu.v2';
const listeners = new Set();
let syncHandler = null;

export function setSyncHandler(fn) { syncHandler = fn; }
function emitSync(evt) {
  if (syncHandler) {
    try { syncHandler(evt); } catch (err) { console.error('[xu] sync', err); }
  }
}

function byTsDesc(a, b) { return b.ts - a.ts; }
export const uid = newId;

function fresh(now = Date.now()) {
  return {
    v: SCHEMA_VERSION,
    schemaVersion: SCHEMA_VERSION,
    minClientSchema: SCHEMA_VERSION,
    ownerUid: null,
    defaultWalletId: 'cash',
    budget: 0,
    profileUpdatedAt: 0,
    wallets: [makeDefaultWallet(now)],
    transactions: [],
    settings: {},
  };
}

function normalizeState(s, now = Date.now()) {
  const out = fresh(now);
  if (!s || typeof s !== 'object') return out;
  out.ownerUid = typeof s.ownerUid === 'string' && s.ownerUid ? s.ownerUid : null;
  out.minClientSchema = Math.max(SCHEMA_VERSION, Math.round(Number(s.minClientSchema) || SCHEMA_VERSION));
  out.budget = Math.max(0, Math.round(Number(s.budget) || 0));
  out.profileUpdatedAt = Number.isFinite(Number(s.profileUpdatedAt)) ? Math.round(Number(s.profileUpdatedAt)) : 0;

  const wallets = (Array.isArray(s.wallets) ? s.wallets : []).map(w => normalizeWallet(w, now)).filter(Boolean);
  out.wallets = wallets.length ? wallets.sort((a, b) => a.order - b.order) : [makeDefaultWallet(now)];

  const defaultId = typeof s.defaultWalletId === 'string' && s.defaultWalletId.trim() ? s.defaultWalletId.trim().slice(0, 40) : out.wallets[0].id;
  out.defaultWalletId = out.wallets.some(w => w.id === defaultId) ? defaultId : out.wallets[0].id;

  // Accept v2 `transactions` or v1 backup `entries` (auto-upgraded cleanly on import)
  const rawTx = Array.isArray(s.transactions) ? s.transactions : (Array.isArray(s.entries) ? s.entries : []);
  out.transactions = rawTx.map(t => normalizeTransaction(t, now)).filter(Boolean).sort(byTsDesc);
  out.settings = s.settings && typeof s.settings === 'object' ? { ...s.settings } : {};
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
export const getEntries = () => state.transactions;
export const getTransactions = () => state.transactions;
export const getWallets = () => state.wallets;
export const getSettings = () => state.settings;
export const getOwnerUid = () => state.ownerUid;

export function addEntry({ amount, cat, note = '', ts = Date.now(), type = 'expense', walletId, toWalletId = null }) {
  const now = Date.now();
  const tx = normalizeTransaction({
    id: newId(),
    schemaVersion: SCHEMA_VERSION,
    type,
    amount,
    walletId: walletId || state.defaultWalletId || 'cash',
    toWalletId,
    cat,
    note: String(note || '').trim(),
    ts,
    createdAt: now,
    updatedAt: now,
  }, now);
  if (!tx) return null;
  state.transactions.push(tx);
  state.transactions.sort(byTsDesc);
  persist();
  emitSync({ kind: 'tx', op: 'create', id: tx.id, data: tx });
  return tx;
}

export function updateEntry(id, patch) {
  const i = state.transactions.findIndex(x => x.id === id);
  if (i < 0) return null;
  const prev = state.transactions[i];
  const updatedAt = nextTimestamp(prev.updatedAt);
  const tx = normalizeTransaction({
    ...prev,
    ...patch,
    id,
    createdAt: prev.createdAt, // immutable on update
    updatedAt,
  });
  if (!tx) return null;
  state.transactions[i] = tx;
  state.transactions.sort(byTsDesc);
  persist();
  emitSync({ kind: 'tx', op: 'update', id, data: tx });
  return tx;
}

export function removeEntry(id) {
  const i = state.transactions.findIndex(x => x.id === id);
  if (i < 0) return null;
  const [tx] = state.transactions.splice(i, 1);
  persist();
  emitSync({ kind: 'tx', op: 'delete', id });
  return tx;
}

export function restoreEntry(e) {
  if (!e || state.transactions.some(x => x.id === e.id)) return null;
  const updatedAt = nextTimestamp(e.updatedAt || 0);
  const tx = normalizeTransaction({ ...e, updatedAt });
  if (!tx) return null;
  state.transactions.push(tx);
  state.transactions.sort(byTsDesc);
  persist();
  // Explicit user undo right after local delete recreates the doc cleanly
  emitSync({ kind: 'tx', op: 'create', id: tx.id, data: tx });
  return tx;
}

export function setBudget(n) {
  state.budget = Math.max(0, Math.round(Number(n) || 0));
  state.profileUpdatedAt = nextTimestamp(state.profileUpdatedAt);
  persist();
  emitSync({ kind: 'profile', op: 'upsert', data: toProfileDoc(state) });
}

export function setSetting(k, v) {
  state.settings = { ...state.settings, [k]: v };
  persist();
}

export const exportJSON = () => JSON.stringify({
  app: 'xu',
  v: SCHEMA_VERSION,
  schemaVersion: SCHEMA_VERSION,
  exportedAt: new Date().toISOString(),
  budget: state.budget,
  defaultWalletId: state.defaultWalletId,
  wallets: state.wallets,
  transactions: state.transactions,
}, null, 2);

export function importJSON(text) {
  const s = JSON.parse(text);
  if (!s || (!Array.isArray(s.transactions) && !Array.isArray(s.entries))) {
    throw new Error('File không đúng định dạng');
  }
  const prevTxIds = state.transactions.map(t => t.id);
  const prevWalletIds = state.wallets.map(w => w.id);
  const ownerUid = state.ownerUid;
  const prevProfileUpdatedAt = state.profileUpdatedAt;
  const next = normalizeState(s);
  next.ownerUid = ownerUid;
  next.profileUpdatedAt = nextTimestamp(prevProfileUpdatedAt);
  state = next;
  persist();
  emitSync({
    kind: 'bulk',
    op: 'replaceAll',
    prevTxIds,
    prevWalletIds,
    state: {
      budget: state.budget,
      defaultWalletId: state.defaultWalletId,
      minClientSchema: state.minClientSchema,
      profileUpdatedAt: state.profileUpdatedAt,
      wallets: state.wallets,
      transactions: state.transactions,
    },
  });
  return state.transactions.length;
}

export function clearAll() {
  const deletedIds = state.transactions.map(t => t.id);
  state.transactions = [];
  persist();
  emitSync({ kind: 'bulk', op: 'clearTransactions', deletedIds });
}

export function seedDemo(days = 60) {
  if (state.ownerUid !== null) {
    throw new Error('Chỉ tạo dữ liệu mẫu khi chưa đăng nhập để tránh trộn vào dữ liệu đám mây.');
  }
  const now = new Date();
  const stamp = Date.now();
  const plan = [
    ['food', 2, 25000, 70000, ['Phở', 'Cơm tấm', 'Bún bò', 'Bánh mì', 'Cơm văn phòng']],
    ['move', 0.7, 15000, 60000, ['Grab', 'Xăng', 'Gửi xe']],
    ['shop', 0.12, 100000, 800000, ['Shopee', 'Quần áo', 'Đồ gia dụng']],
    ['fun', 0.2, 80000, 300000, ['Xem phim', 'Game', 'Karaoke']],
    ['health', 0.08, 50000, 400000, ['Thuốc', 'Gym']],
    ['other', 0.15, 20000, 200000, ['Quà', 'Linh tinh']],
  ];
  const push = (amount, cat, note, ts) => {
    if (ts <= Date.now()) {
      const tx = normalizeTransaction({
        id: newId(),
        schemaVersion: SCHEMA_VERSION,
        type: 'expense',
        amount,
        walletId: state.defaultWalletId || 'cash',
        toWalletId: null,
        cat,
        note,
        ts,
        createdAt: stamp,
        updatedAt: stamp,
      }, stamp);
      if (tx) state.transactions.push(tx);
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
  state.transactions.sort(byTsDesc);
  persist();
}

/* =================== Remote-only appliers (do NOT emit sync) =================== */
export function setOwnerUid(ownerUid) {
  state.ownerUid = ownerUid || null;
  persist();
}

export function resetToGuestWorkspace() {
  state = fresh();
  persist();
}

export function applyRemoteProfile(profile) {
  if (!profile || typeof profile !== 'object') return;
  const budget = Math.max(0, Math.round(Number(profile.budget) || 0));
  const minClientSchema = Math.max(SCHEMA_VERSION, Math.round(Number(profile.minClientSchema) || SCHEMA_VERSION));
  const defaultWalletId = typeof profile.defaultWalletId === 'string' && profile.defaultWalletId ? profile.defaultWalletId : state.defaultWalletId;
  const profileUpdatedAt = Number.isFinite(Number(profile.updatedAt)) ? Math.round(Number(profile.updatedAt)) : state.profileUpdatedAt;
  if (
    budget === state.budget &&
    minClientSchema === state.minClientSchema &&
    defaultWalletId === state.defaultWalletId &&
    profileUpdatedAt === state.profileUpdatedAt
  ) return;
  state.budget = budget;
  state.minClientSchema = minClientSchema;
  state.defaultWalletId = defaultWalletId;
  state.profileUpdatedAt = profileUpdatedAt;
  persist();
}

export function applyRemoteWallets(wallets) {
  const list = (Array.isArray(wallets) ? wallets : []).map(w => normalizeWallet(w)).filter(Boolean);
  if (!list.length) return;
  state.wallets = list.sort((a, b) => a.order - b.order);
  if (!state.wallets.some(w => w.id === state.defaultWalletId)) {
    state.defaultWalletId = state.wallets[0].id;
  }
  persist();
}

export function applyRemoteTransactions(transactions) {
  state.transactions = (Array.isArray(transactions) ? transactions : []).map(t => normalizeTransaction(t)).filter(Boolean).sort(byTsDesc);
  persist();
}

export function removeLocalTransactionSilently(id) {
  const i = state.transactions.findIndex(x => x.id === id);
  if (i < 0) return false;
  state.transactions.splice(i, 1);
  persist();
  return true;
}

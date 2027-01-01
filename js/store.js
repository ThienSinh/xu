import {
  SCHEMA_VERSION,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  TRANSFER_CAT,
  WALLET_ICONS,
  WALLET_ICON_META,
  WALLET_COLORS,
  makeDefaultWallet,
  newId,
  nextTimestamp,
  normalizeWallet,
  normalizeTransaction,
  toProfileDoc,
  computeWalletBalances,
  computeNetWorth,
  countWalletTransactions,
  ensureActiveCashWallet,
  isDeletedWallet,
  DELETED_WALLET_ORDER,
  rebaseOnExisting,
} from './domain/ledger.js';

export const CATEGORIES = EXPENSE_CATEGORIES;
export {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  TRANSFER_CAT,
  WALLET_ICONS,
  WALLET_ICON_META,
  WALLET_COLORS,
};

const ALL_CAT_MAP = Object.fromEntries(
  [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES, TRANSFER_CAT].map(c => [c.id, c]),
);
export const catById = id => ALL_CAT_MAP[id] || ALL_CAT_MAP.other;

const KEY = 'xu.v3';
const LEGACY_V2_KEY = 'xu.v2';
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

function ensureValidDefaultWallet(out) {
  const active = out.wallets.filter(w => !w.archived);
  if (!active.length) return;
  const cur = out.wallets.find(w => w.id === out.defaultWalletId);
  if (!cur || cur.archived) {
    const cash = active.find(w => w.id === 'cash');
    out.defaultWalletId = cash ? cash.id : active[0].id;
  }
}

function normalizeState(s, now = Date.now()) {
  const out = fresh(now);
  if (!s || typeof s !== 'object') return out;
  out.ownerUid = typeof s.ownerUid === 'string' && s.ownerUid ? s.ownerUid : null;
  out.minClientSchema = Math.max(SCHEMA_VERSION, Math.round(Number(s.minClientSchema) || SCHEMA_VERSION));
  out.budget = Math.max(0, Math.round(Number(s.budget) || 0));
  out.profileUpdatedAt = Number.isFinite(Number(s.profileUpdatedAt)) ? Math.round(Number(s.profileUpdatedAt)) : 0;

  const rawWallets = (Array.isArray(s.wallets) ? s.wallets : []).map(w => normalizeWallet(w, now)).filter(Boolean);
  const baseWallets = rawWallets.length ? rawWallets : [makeDefaultWallet(now)];
  const healed = ensureActiveCashWallet(baseWallets, now);
  out.wallets = healed.wallets.sort((a, b) => a.order - b.order);

  const requestedDefault = typeof s.defaultWalletId === 'string' && s.defaultWalletId.trim()
    ? s.defaultWalletId.trim().slice(0, 40)
    : out.wallets[0].id;
  out.defaultWalletId = requestedDefault;
  ensureValidDefaultWallet(out);

  // Accept v3/v2 `transactions` or v1 backup `entries`
  const rawTx = Array.isArray(s.transactions) ? s.transactions : (Array.isArray(s.entries) ? s.entries : []);
  out.transactions = rawTx.map(t => normalizeTransaction(t, now)).filter(Boolean).sort(byTsDesc);
  out.settings = s.settings && typeof s.settings === 'object' ? { ...s.settings } : {};
  return out;
}

function load() {
  try {
    const rawV3 = localStorage.getItem(KEY);
    if (rawV3) return normalizeState(JSON.parse(rawV3));
    const rawV2 = localStorage.getItem(LEGACY_V2_KEY);
    if (rawV2) {
      // Migrate xu.v2 → xu.v3 locally (keep xu.v2 untouched for safety!).
      // For signed-in accounts, sync.js will NEVER diff xu.v2.transactions against Cloud;
      // it only rescues explicit unsynced queues (Condition 1).
      const migrated = normalizeState(JSON.parse(rawV2));
      try { localStorage.setItem(KEY, JSON.stringify(migrated)); } catch (e) { console.warn('[xu] save v3 migration', e); }
      return migrated;
    }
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
export const getActiveWallets = () => state.wallets.filter(w => !w.archived);
export const getArchivedWallets = () => state.wallets.filter(w => w.archived && !isDeletedWallet(w));
export const walletById = id => state.wallets.find(w => w.id === id) || null;
export const getWalletBalances = () => computeWalletBalances(state.wallets, state.transactions);
export const getNetWorth = () => computeNetWorth(state.wallets, state.transactions);
export const getWalletTxCount = id => countWalletTransactions(id, state.transactions);
export const getSettings = () => state.settings;
export const getOwnerUid = () => state.ownerUid;

/* =================== Wallet CRUD (Archive-Only — Condition 4) =================== */
export function addWallet({ name, icon = 'wallet', color = '#38BDF8', initialBalance = 0 }) {
  const trimmed = String(name || '').trim().slice(0, 40);
  if (!trimmed) throw new Error('Vui lòng nhập tên ví');
  const now = Date.now();
  const maxOrder = state.wallets.reduce((m, w) => (isDeletedWallet(w) ? m : Math.max(m, Number(w.order) || 0)), 0);
  const w = normalizeWallet({
    id: newId(),
    schemaVersion: SCHEMA_VERSION,
    name: trimmed,
    icon,
    color,
    initialBalance: Math.round(Number(initialBalance) || 0),
    archived: false,
    order: Math.min(DELETED_WALLET_ORDER - 1, maxOrder + 1),
    createdAt: now,
    updatedAt: now,
  }, now);
  if (!w) throw new Error('Thông tin ví không hợp lệ');
  state.wallets.push(w);
  state.wallets.sort((a, b) => a.order - b.order);
  persist();
  emitSync({ kind: 'wallet', op: 'create', id: w.id, data: w });
  return w;
}

export function updateWallet(id, patch) {
  const i = state.wallets.findIndex(w => w.id === id);
  if (i < 0 || isDeletedWallet(state.wallets[i])) return null;
  const prev = state.wallets[i];
  const updated = normalizeWallet({
    ...prev,
    ...patch,
    id: prev.id,
    createdAt: prev.createdAt,
    updatedAt: nextTimestamp(prev.updatedAt),
  });
  if (!updated) throw new Error('Thông tin ví không hợp lệ');
  if (updated.order >= DELETED_WALLET_ORDER) updated.order = DELETED_WALLET_ORDER - 1;
  state.wallets[i] = updated;
  state.wallets.sort((a, b) => a.order - b.order);
  ensureValidDefaultWallet(state);
  persist();
  emitSync({ kind: 'wallet', op: 'update', id: updated.id, data: updated });
  return updated;
}

export function setDefaultWallet(id) {
  const w = state.wallets.find(x => x.id === id);
  if (!w || w.archived) throw new Error('Chỉ đặt ví đang hoạt động làm mặc định');
  if (state.defaultWalletId === id) return;
  state.defaultWalletId = id;
  state.profileUpdatedAt = nextTimestamp(state.profileUpdatedAt);
  persist();
  emitSync({ kind: 'profile', op: 'upsert', data: toProfileDoc(state) });
}

export function archiveWallet(id) {
  const i = state.wallets.findIndex(w => w.id === id);
  if (i < 0) throw new Error('Không tìm thấy ví');
  const prev = state.wallets[i];
  if (prev.archived) return prev;
  const active = state.wallets.filter(w => !w.archived);
  if (active.length <= 1) {
    throw new Error('Phải giữ lại ít nhất 1 ví đang hoạt động');
  }
  const updated = {
    ...prev,
    schemaVersion: SCHEMA_VERSION,
    archived: true,
    order: Math.min(DELETED_WALLET_ORDER - 1, Number(prev.order) || 0),
    updatedAt: nextTimestamp(prev.updatedAt),
  };
  state.wallets[i] = updated;
  const prevDefault = state.defaultWalletId;
  ensureValidDefaultWallet(state);
  const changedDefault = state.defaultWalletId !== prevDefault;
  if (changedDefault) state.profileUpdatedAt = nextTimestamp(state.profileUpdatedAt);
  persist();
  emitSync({ kind: 'wallet', op: 'update', id: updated.id, data: updated });
  if (changedDefault) emitSync({ kind: 'profile', op: 'upsert', data: toProfileDoc(state) });
  return updated;
}

// Các khoản sẽ mất khi xoá ví. Khoản chuyển với ví còn tồn tại được giữ lại
// để số dư của ví kia không đổi.
export function getWalletDeletionPlan(id) {
  const doomed = [];
  let keptTransfers = 0;
  for (const t of state.transactions) {
    if (t.walletId !== id && t.toWalletId !== id) continue;
    if (t.type === 'transfer') {
      const other = walletById(t.walletId === id ? t.toWalletId : t.walletId);
      if (other && !isDeletedWallet(other)) { keptTransfers += 1; continue; }
    }
    doomed.push(t);
  }
  return { doomed, keptTransfers };
}

export function deleteWallet(id) {
  const i = state.wallets.findIndex(w => w.id === id);
  if (i < 0 || isDeletedWallet(state.wallets[i])) throw new Error('Không tìm thấy ví');
  const prev = state.wallets[i];
  if (!prev.archived && state.wallets.filter(w => !w.archived).length <= 1) {
    throw new Error('Phải giữ lại ít nhất 1 ví đang hoạt động');
  }
  const { doomed, keptTransfers } = getWalletDeletionPlan(id);
  const ids = new Set(doomed.map(t => t.id));
  state.transactions = state.transactions.filter(t => !ids.has(t.id));
  const updated = {
    ...prev,
    schemaVersion: SCHEMA_VERSION,
    archived: true,
    order: DELETED_WALLET_ORDER,
    initialBalance: 0,
    updatedAt: nextTimestamp(prev.updatedAt),
  };
  state.wallets[i] = updated;
  const prevDefault = state.defaultWalletId;
  ensureValidDefaultWallet(state);
  const changedDefault = state.defaultWalletId !== prevDefault;
  if (changedDefault) state.profileUpdatedAt = nextTimestamp(state.profileUpdatedAt);
  persist();
  emitSync({
    kind: 'bulk',
    op: 'deleteWallet',
    deletedTxs: doomed.map(t => ({ id: t.id, updatedAt: t.updatedAt })),
    wallet: updated,
    profile: changedDefault ? toProfileDoc(state) : null,
  });
  return { removed: doomed.length, keptTransfers };
}

export function unarchiveWallet(id) {
  const i = state.wallets.findIndex(w => w.id === id);
  if (i < 0 || isDeletedWallet(state.wallets[i])) throw new Error('Không tìm thấy ví');
  const prev = state.wallets[i];
  if (!prev.archived) return prev;
  const updated = {
    ...prev,
    schemaVersion: SCHEMA_VERSION,
    archived: false,
    updatedAt: nextTimestamp(prev.updatedAt),
  };
  state.wallets[i] = updated;
  persist();
  emitSync({ kind: 'wallet', op: 'update', id: updated.id, data: updated });
  return updated;
}

/* =================== Transaction CRUD =================== */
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
  emitSync({ kind: 'tx', op: 'delete', id, updatedAt: tx.updatedAt });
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
  const prevWallets = state.wallets.map(w => ({ ...w }));
  const ownerUid = state.ownerUid;
  const prevProfileUpdatedAt = state.profileUpdatedAt;
  const next = normalizeState(s);
  next.ownerUid = ownerUid;
  next.wallets = rebaseOnExisting(next.wallets, state.wallets);
  next.transactions = rebaseOnExisting(next.transactions, state.transactions);
  next.profileUpdatedAt = nextTimestamp(prevProfileUpdatedAt);
  state = next;
  persist();
  emitSync({
    kind: 'bulk',
    op: 'replaceAll',
    prevTxIds,
    prevWalletIds,
    prevWallets,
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
  const push = (amount, cat, note, ts, type = 'expense', walletId = state.defaultWalletId || 'cash', toWalletId = null) => {
    if (ts <= Date.now()) {
      const tx = normalizeTransaction({
        id: newId(),
        schemaVersion: SCHEMA_VERSION,
        type,
        amount,
        walletId,
        toWalletId,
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
    if (day.getDate() === 1) push(15000000, 'salary', 'Lương tháng', new Date(day.getFullYear(), day.getMonth(), 1, 9, 0).getTime(), 'income');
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
  ensureValidDefaultWallet(state);
  persist();
}

/**
 * Apply remote wallets list. If concurrent offline archiving left zero active
 * wallets (Condition 4), automatically restore default 'cash' wallet and return
 * `{ restoredCash, createdCash }` so sync.js can persist the recovery to Cloud.
 */
export function applyRemoteWallets(wallets) {
  const list = (Array.isArray(wallets) ? wallets : []).map(w => normalizeWallet(w)).filter(Boolean);
  if (!list.length) return { restoredCash: null, createdCash: false };
  const healed = ensureActiveCashWallet(list);
  state.wallets = healed.wallets.sort((a, b) => a.order - b.order);
  ensureValidDefaultWallet(state);
  persist();
  return { restoredCash: healed.restoredCash, createdCash: healed.createdCash };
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

export const SCHEMA_VERSION = 3;
export const MAX_AMOUNT = 99999999999;
export const MAX_BUDGET = 1000000000000;
export const MAX_EPOCH_MS = 8640000000000000;

export const EXPENSE_CATEGORIES = [
  { id: 'food',   name: 'Ăn uống',   emoji: '🍜', color: '#FF7A59', color2: '#FF3D77' },
  { id: 'move',   name: 'Di chuyển', emoji: '🛵', color: '#3DD5F3', color2: '#3B82F6' },
  { id: 'shop',   name: 'Mua sắm',   emoji: '🛍️', color: '#F472B6', color2: '#A855F7' },
  { id: 'bill',   name: 'Hóa đơn',   emoji: '💡', color: '#FACC15', color2: '#F97316' },
  { id: 'fun',    name: 'Giải trí',  emoji: '🎮', color: '#818CF8', color2: '#6366F1' },
  { id: 'health', name: 'Sức khỏe',  emoji: '💊', color: '#34D399', color2: '#10B981' },
  { id: 'other',  name: 'Khác',      emoji: '✨', color: '#94A3B8', color2: '#64748B' },
];

export const INCOME_CATEGORIES = [
  { id: 'salary',       name: 'Lương',          emoji: '💼', color: '#34D399', color2: '#059669' },
  { id: 'bonus',        name: 'Thưởng',         emoji: '🎉', color: '#FBBF24', color2: '#F59E0B' },
  { id: 'invest',       name: 'Đầu tư / Lãi',   emoji: '📈', color: '#38BDF8', color2: '#0284C7' },
  { id: 'side',         name: 'Thu phụ',        emoji: '🧩', color: '#A78BFA', color2: '#7C3AED' },
  { id: 'gift',         name: 'Quà / Hoàn tiền',emoji: '🎁', color: '#F472B6', color2: '#DB2777' },
  { id: 'income_other', name: 'Thu khác',       emoji: '💰', color: '#94A3B8', color2: '#64748B' },
];

export const TRANSFER_CAT = {
  id: 'transfer',
  name: 'Chuyển ví',
  emoji: '⇄',
  color: '#38BDF8',
  color2: '#3B82F6',
};

export const WALLET_ICONS = ['cash', 'bank', 'card', 'ewallet', 'piggy', 'vault', 'wallet'];
export const WALLET_ICON_META = {
  cash:    '💵',
  bank:    '🏦',
  card:    '💳',
  ewallet: '📱',
  piggy:   '🐷',
  vault:   '🔐',
  wallet:  '👛',
};
export const WALLET_COLORS = ['#34D399', '#38BDF8', '#7C5CFF', '#FF5CAA', '#FBBF24', '#F97316'];

const EXPENSE_CAT_MAP = Object.fromEntries(EXPENSE_CATEGORIES.map(c => [c.id, c]));
const INCOME_CAT_MAP = Object.fromEntries(INCOME_CATEGORIES.map(c => [c.id, c]));
const VALID_TYPES = new Set(['expense', 'income', 'transfer']);
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export function makeDefaultWallet(now = Date.now()) {
  const ts = isValidEpochMs(now) ? Math.round(now) : Date.now();
  return {
    id: 'cash',
    schemaVersion: SCHEMA_VERSION,
    name: 'Tiền mặt',
    icon: 'cash',
    color: '#34D399',
    initialBalance: 0,
    archived: false,
    order: 0,
    createdAt: ts,
    updatedAt: ts,
  };
}

export function isValidEpochMs(val) {
  return typeof val === 'number' && Number.isFinite(val) && val > 0 && val <= MAX_EPOCH_MS;
}

export function isValidId(val) {
  return typeof val === 'string' && val.length >= 1 && val.length <= 40;
}

export function newId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function nextTimestamp(prevUpdatedAt = 0, now = Date.now()) {
  const prev = Number.isFinite(Number(prevUpdatedAt)) ? Math.round(Number(prevUpdatedAt)) : 0;
  const cur = Number.isFinite(Number(now)) ? Math.round(Number(now)) : Date.now();
  return Math.max(cur, prev + 1, 1);
}

// Xoá ví = bia mộ (archived + order 1000): rules cấm xoá cứng document ví,
// và giữ document lại để máy offline ghi vào ví này không tạo giao dịch mồ côi.
export const DELETED_WALLET_ORDER = 1000;
export const isDeletedWallet = w => Boolean(w && w.archived && w.order === DELETED_WALLET_ORDER);

export function normalizeWallet(w, now = Date.now()) {
  if (!w || typeof w !== 'object') return null;
  const id = typeof w.id === 'string' && w.id.trim() ? w.id.trim().slice(0, 40) : newId();
  const name = typeof w.name === 'string' ? w.name.trim().slice(0, 40) : '';
  if (!name) return null;
  const icon = WALLET_ICONS.includes(w.icon) ? w.icon : 'wallet';
  const color = typeof w.color === 'string' && HEX_COLOR_RE.test(w.color) ? w.color : '#34D399';
  const rawBal = Math.round(Number(w.initialBalance ?? 0));
  if (!Number.isFinite(rawBal) || rawBal < -MAX_BUDGET || rawBal > MAX_BUDGET) return null;
  const orderNum = Number(w.order ?? 0);
  const order = Number.isFinite(orderNum) ? Math.min(1000, Math.max(0, Math.round(orderNum))) : 0;
  const createdAt = isValidEpochMs(Number(w.createdAt)) ? Math.round(Number(w.createdAt)) : Math.round(now);
  const updatedAt = isValidEpochMs(Number(w.updatedAt)) ? Math.round(Number(w.updatedAt)) : createdAt;
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    name,
    icon,
    color,
    initialBalance: rawBal,
    archived: Boolean(w.archived),
    order,
    createdAt,
    updatedAt,
  };
}

export function normalizeTransaction(t, now = Date.now()) {
  if (!t || typeof t !== 'object') return null;
  const amount = Math.round(Number(t.amount));
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) return null;
  const tsNum = Number(t.ts);
  if (!isValidEpochMs(tsNum)) return null;
  const ts = Math.round(tsNum);
  const type = VALID_TYPES.has(t.type) ? t.type : 'expense';
  const walletId = isValidId(t.walletId) ? t.walletId : 'cash';

  let toWalletId = null;
  let cat;
  if (type === 'transfer') {
    if (!isValidId(t.toWalletId) || t.toWalletId === walletId) return null;
    toWalletId = t.toWalletId;
    cat = 'transfer';
  } else if (type === 'income') {
    cat = INCOME_CAT_MAP[t.cat] ? t.cat : 'income_other';
  } else {
    cat = EXPENSE_CAT_MAP[t.cat] ? t.cat : 'other';
  }

  const id = isValidId(t.id) ? t.id : newId();
  const note = String(t.note ?? '').trim().slice(0, 60);
  const createdAt = isValidEpochMs(Number(t.createdAt)) ? Math.round(Number(t.createdAt)) : ts;
  const updatedAt = isValidEpochMs(Number(t.updatedAt)) ? Math.round(Number(t.updatedAt)) : createdAt;

  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    type,
    amount,
    walletId,
    toWalletId,
    cat,
    note,
    ts,
    createdAt,
    updatedAt,
  };
}

export function toProfileDoc(state) {
  return {
    schemaVersion: SCHEMA_VERSION,
    minClientSchema: Math.max(SCHEMA_VERSION, Math.round(Number(state?.minClientSchema) || SCHEMA_VERSION)),
    budget: Math.min(MAX_BUDGET, Math.max(0, Math.round(Number(state?.budget) || 0))),
    defaultWalletId: isValidId(state?.defaultWalletId) ? state.defaultWalletId : 'cash',
    updatedAt: nextTimestamp(state?.profileUpdatedAt || state?.updatedAt || 0),
  };
}

export function toWalletDoc(w) {
  return {
    schemaVersion: SCHEMA_VERSION,
    name: w.name,
    icon: w.icon,
    color: w.color,
    initialBalance: Math.round(w.initialBalance),
    archived: Boolean(w.archived),
    order: Math.round(w.order),
    createdAt: Math.round(w.createdAt),
    updatedAt: Math.round(w.updatedAt),
  };
}

export function toTransactionDoc(t) {
  return {
    schemaVersion: SCHEMA_VERSION,
    type: t.type,
    amount: Math.round(t.amount),
    walletId: t.walletId,
    toWalletId: t.type === 'transfer' ? t.toWalletId : null,
    cat: t.cat,
    note: String(t.note || '').slice(0, 60),
    ts: Math.round(t.ts),
    createdAt: Math.round(t.createdAt),
    updatedAt: Math.round(t.updatedAt),
  };
}

/**
 * Coalesce queued boot mutations before Auth hydration finishes.
 * Critical invariant (Condition 1): `update` NEVER upgrades to `create`!
 */
export function coalesceOps(ops) {
  const byKey = new Map();
  const order = [];
  for (const item of ops) {
    if (!item || !item.kind) continue;
    const key = `${item.kind}:${item.id ?? '__singleton__'}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...item });
      order.push(key);
      continue;
    }
    if (prev.op === 'create' && item.op === 'update') {
      byKey.set(key, { ...item, op: 'create' });
    } else if (prev.op === 'create' && item.op === 'delete') {
      byKey.delete(key);
    } else if (prev.op === 'update' && item.op === 'update') {
      byKey.set(key, { ...item, op: 'update' });
    } else if (prev.op === 'update' && item.op === 'delete') {
      byKey.set(key, { ...item, op: 'delete' });
    } else if (prev.op === 'delete' && item.op === 'create') {
      byKey.set(key, { ...item, op: 'create' });
    } else if (item.op === 'upsert') {
      byKey.set(key, { ...item });
    } else {
      byKey.set(key, { ...item });
    }
  }
  return order.filter(k => byKey.has(k)).map(k => byKey.get(k));
}

export function isDuplicateSubmission(lastSub, candidate, windowMs = 350) {
  if (!lastSub || !candidate) return false;
  const elapsed = Number(candidate.submittedAt) - Number(lastSub.submittedAt);
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > windowMs) return false;
  return (
    lastSub.type === candidate.type &&
    lastSub.amount === candidate.amount &&
    lastSub.cat === candidate.cat &&
    lastSub.walletId === candidate.walletId &&
    (lastSub.toWalletId ?? null) === (candidate.toWalletId ?? null) &&
    String(lastSub.note || '') === String(candidate.note || '')
  );
}

export function computeWalletBalances(wallets, transactions) {
  const balances = {};
  for (const w of wallets || []) {
    if (!w || !w.id) continue;
    balances[w.id] = Math.round(Number(w.initialBalance) || 0);
  }
  for (const t of transactions || []) {
    if (!t) continue;
    const amt = Math.round(Number(t.amount) || 0);
    if (!(amt > 0)) continue;
    const src = t.walletId || 'cash';
    if (!(src in balances)) balances[src] = 0;
    if (t.type === 'income') {
      balances[src] += amt;
    } else if (t.type === 'transfer') {
      const dst = t.toWalletId;
      if (dst) {
        if (!(dst in balances)) balances[dst] = 0;
        balances[src] -= amt;
        balances[dst] += amt;
      }
    } else {
      balances[src] -= amt;
    }
  }
  return balances;
}

/** Số dư dự kiến nếu ghi khoản đang nhập; null khi chưa đủ dữ liệu. */
export function previewBalances(balances, type, amount, walletId, toWalletId = null) {
  const amt = Math.round(Number(amount) || 0);
  if (!(amt > 0) || !walletId) return null;
  const current = id => Math.round(Number(balances?.[id]) || 0);
  if (type === 'transfer') {
    if (!toWalletId || toWalletId === walletId) return null;
    return { from: current(walletId) - amt, to: current(toWalletId) + amt };
  }
  return { from: current(walletId) + (type === 'income' ? amt : -amt), to: null };
}

export function countWalletTransactions(walletId, transactions) {
  let count = 0;
  for (const t of transactions || []) {
    if (t && (t.walletId === walletId || t.toWalletId === walletId)) count++;
  }
  return count;
}

/**
 * Run independent async write operations with bounded concurrency and
 * full fault isolation (Condition 2): one rejected op never blocks the rest.
 */
/**
 * Pack groups of writes into batches of at most `limit`, keeping order and
 * never splitting a group (a group must commit atomically).
 */
// Ghi đè document đã có: rules bắt createdAt giữ nguyên và updatedAt không lùi.
export function rebaseOnExisting(items, existing) {
  const byId = new Map(existing.map(x => [x.id, x]));
  return items.map(x => {
    const prev = byId.get(x.id);
    return prev ? { ...x, createdAt: prev.createdAt, updatedAt: nextTimestamp(prev.updatedAt) } : x;
  });
}

export function packWriteGroups(groups, limit) {
  const batches = [];
  let current = [];
  for (const group of groups) {
    if (current.length && current.length + group.length > limit) {
      batches.push(current);
      current = [];
    }
    current.push(...group);
  }
  if (current.length) batches.push(current);
  return batches;
}

export async function runIsolatedOps(ops, executor, concurrency = 20) {
  const succeeded = [];
  const rejected = [];
  const skipped = [];
  const limit = Math.max(1, Math.round(concurrency));

  for (let i = 0; i < ops.length; i += limit) {
    const chunk = ops.slice(i, i + limit);
    const results = await Promise.allSettled(chunk.map(op => executor(op)));
    for (let j = 0; j < chunk.length; j++) {
      const op = chunk[j];
      const res = results[j];
      if (res.status === 'fulfilled') {
        if (res.value && res.value.skipped) skipped.push({ op, reason: res.value.reason || '' });
        else succeeded.push(op);
      } else {
        rejected.push({ op, error: res.reason });
      }
    }
  }
  return { succeeded, rejected, skipped };
}

/**
 * Maintain a compact cross-session receipt list for dispatched writes so
 * rules-rejected offline mutations can be surfaced even after app close/reload.
 */
export function upsertInflightReceipt(list, receipt, maxItems = 50) {
  if (!receipt || !receipt.uid || !receipt.kind) {
    return Array.isArray(list) ? list.slice(0, maxItems) : [];
  }
  const id = receipt.id ?? '__profile__';
  const key = `${receipt.uid}:${receipt.kind}:${id}`;
  const out = Array.isArray(list) ? list.map(r => ({ ...r })) : [];
  const idx = out.findIndex(r => `${r.uid}:${r.kind}:${r.id ?? '__profile__'}` === key);

  if (idx < 0) {
    out.unshift({ ...receipt, id });
    return out.slice(0, maxItems);
  }

  const prev = out[idx];
  out.splice(idx, 1);

  if (prev.op === 'create' && receipt.op === 'update') {
    out.unshift({
      ...prev,
      amount: receipt.amount ?? prev.amount,
      note: receipt.note ?? prev.note,
      updatedAt: receipt.updatedAt ?? prev.updatedAt,
      data: receipt.data ?? prev.data,
      sessionId: receipt.sessionId ?? prev.sessionId,
      dispatchedAt: receipt.dispatchedAt ?? prev.dispatchedAt,
      op: 'create',
    });
  } else if (prev.op === 'create' && receipt.op === 'delete') {
    // Created and deleted before confirmation → drop receipt completely
  } else if (prev.op === 'update' && receipt.op === 'update') {
    out.unshift({
      ...prev,
      amount: receipt.amount ?? prev.amount,
      note: receipt.note ?? prev.note,
      updatedAt: receipt.updatedAt ?? prev.updatedAt,
      data: receipt.data ?? prev.data,
      sessionId: receipt.sessionId ?? prev.sessionId,
      dispatchedAt: receipt.dispatchedAt ?? prev.dispatchedAt,
      op: 'update',
    });
  } else if (prev.op === 'update' && receipt.op === 'delete') {
    out.unshift({
      ...prev,
      amount: receipt.amount ?? prev.amount,
      note: receipt.note ?? prev.note,
      updatedAt: receipt.updatedAt ?? prev.updatedAt,
      data: receipt.data ?? prev.data,
      sessionId: receipt.sessionId ?? prev.sessionId,
      dispatchedAt: receipt.dispatchedAt ?? prev.dispatchedAt,
      op: 'delete',
    });
  } else if (prev.op === 'delete' && receipt.op === 'create') {
    out.unshift({ ...receipt, id, op: 'create' });
  } else {
    out.unshift({ ...receipt, id });
  }

  return out.slice(0, maxItems);
}

/**
 * Reconcile previous-session inflight receipts against a fresh authoritative
 * server snapshot (`!fromCache && !hasPendingWrites`).
 */
export function reconcileInflightWithServer(list, uid, kind, serverById, currentSessionId) {
  const remaining = [];
  const rejected = [];
  const deletedRemotely = [];

  for (const r of list || []) {
    if (!r || r.uid !== uid || r.kind !== kind) {
      remaining.push(r);
      continue;
    }

    const isSameSession = r.sessionId === currentSessionId;

    if (kind === 'profile') {
      const remote = serverById.get('__profile__');
      const confirmed = Boolean(remote && Number(remote.updatedAt) >= Number(r.updatedAt));
      if (confirmed) {
        // Confirmed on server (safe to drop in same or previous session)
      } else if (isSameSession) {
        remaining.push(r);
      } else {
        rejected.push(r);
      }
      continue;
    }

    // kind === 'tx' | 'wallet'
    const remote = serverById.get(r.id);
    if (r.op === 'create') {
      if (remote) {
        // Confirmed on server
      } else if (isSameSession) {
        remaining.push(r);
      } else {
        rejected.push(r);
      }
    } else if (r.op === 'update') {
      if (remote && Number(remote.updatedAt) >= Number(r.updatedAt)) {
        // Confirmed on server
      } else if (isSameSession) {
        remaining.push(r);
      } else if (!remote) {
        // Condition 1: doc deleted on another device → silent rollback, NOT error
        deletedRemotely.push(r);
      } else {
        // Server kept older doc → offline update rejected
        rejected.push(r);
      }
    } else if (r.op === 'delete') {
      if (!remote) {
        // Confirmed deleted on server
      } else if (isSameSession) {
        remaining.push(r);
      } else {
        rejected.push(r);
      }
    }
  }

  return { remaining, rejected, deletedRemotely };
}

export function computeNetWorth(wallets, transactions) {
  const balances = computeWalletBalances(wallets, transactions);
  const gone = new Set((wallets || []).filter(isDeletedWallet).map(w => w.id));
  return Object.entries(balances).reduce((sum, [id, v]) => (gone.has(id) ? sum : sum + v), 0);
}

export function computeCashflowSummary(transactions, fromMs = -Infinity, toMs = Infinity) {
  let income = 0;
  let expense = 0;
  let transferTotal = 0;
  let incomeCount = 0;
  let expenseCount = 0;
  let transferCount = 0;
  for (const t of transactions || []) {
    if (!t) continue;
    const ts = Number(t.ts);
    if (!Number.isFinite(ts) || ts < fromMs || ts >= toMs) continue;
    const amt = Math.round(Number(t.amount) || 0);
    if (!(amt > 0)) continue;
    if (t.type === 'income') {
      income += amt;
      incomeCount++;
    } else if (t.type === 'transfer') {
      transferTotal += amt;
      transferCount++;
    } else {
      expense += amt;
      expenseCount++;
    }
  }
  return {
    income,
    expense,
    net: income - expense,
    transferTotal,
    incomeCount,
    expenseCount,
    transferCount,
  };
}

/**
 * Condition 4 self-healer: if concurrent offline archiving leaves zero active
 * wallets, automatically restore the default 'cash' wallet.
 */
export function ensureActiveCashWallet(wallets, now = Date.now()) {
  const list = Array.isArray(wallets) ? wallets.map(w => ({ ...w })) : [];
  if (list.some(w => !w.archived)) {
    return { wallets: list, restoredCash: null, createdCash: false };
  }
  const cashIdx = list.findIndex(w => w.id === 'cash');
  if (cashIdx >= 0 && !isDeletedWallet(list[cashIdx])) {
    const restored = {
      ...list[cashIdx],
      schemaVersion: SCHEMA_VERSION,
      archived: false,
      updatedAt: nextTimestamp(list[cashIdx].updatedAt, now),
    };
    list[cashIdx] = restored;
    return { wallets: list, restoredCash: restored, createdCash: false };
  }
  if (cashIdx >= 0) {
    // 'cash' was explicitly deleted (tombstone): prefer restoring a non-deleted archived wallet first
    const archIdx = list.findIndex(w => w.archived && !isDeletedWallet(w));
    if (archIdx >= 0) {
      const restored = {
        ...list[archIdx],
        schemaVersion: SCHEMA_VERSION,
        archived: false,
        updatedAt: nextTimestamp(list[archIdx].updatedAt, now),
      };
      list[archIdx] = restored;
      return { wallets: list, restoredCash: restored, createdCash: false };
    }
    // All existing wallets are deleted tombstones → revive 'cash' and reset order to 0
    const restored = {
      ...list[cashIdx],
      schemaVersion: SCHEMA_VERSION,
      archived: false,
      order: 0,
      updatedAt: nextTimestamp(list[cashIdx].updatedAt, now),
    };
    list[cashIdx] = restored;
    return { wallets: list, restoredCash: restored, createdCash: false };
  }
  const created = makeDefaultWallet(now);
  list.unshift(created);
  return { wallets: list, restoredCash: created, createdCash: true };
}

/**
 * Condition 1 signed-in xu.v2 → xu.v3 unsynced queue extractor.
 * NEVER diffs xu.v2.transactions against Cloud (could resurrect deleted items!).
 * ONLY rescues operations explicitly present in inflight, rejected (rules-locked
 * r1 permission-denied with valid payload), or pending backup ops for `uid`.
 */
export function extractSignedInV2UnsyncedOps(uid, inflightV2 = [], rejectedV2 = [], pendingBackupsV2 = {}) {
  if (!uid) return { ops: [], rescuedRejectedIds: [] };
  const rawOps = [];
  const rescuedRejectedIds = [];
  const inflightIds = new Set();

  for (const r of Array.isArray(inflightV2) ? inflightV2 : []) {
    if (!r || r.uid !== uid || r.kind !== 'tx' || !r.id) continue;
    inflightIds.add(r.id);
    if (r.op === 'delete') {
      rawOps.push({ kind: 'tx', op: 'delete', id: r.id, updatedAt: r.updatedAt || Date.now() });
    } else if (r.op === 'create' || r.op === 'update') {
      const tx = normalizeTransaction({ ...(r.data || {}), id: r.id, schemaVersion: SCHEMA_VERSION });
      if (tx) rawOps.push({ kind: 'tx', op: r.op, id: r.id, data: tx });
    }
  }

  for (const r of Array.isArray(rejectedV2) ? rejectedV2 : []) {
    if (!r || r.kind !== 'tx' || !r.id) continue;
    if (r.op === 'delete' && (r.code === 'permission-denied' || r.code === 'error')) {
      // Rescues both rules-locked r1 deletes AND f74fdeb's TypeError stuck deletes
      const rejectedAt = Number(r.at) || 0;
      rawOps.push({ kind: 'tx', op: 'delete', id: r.id, updatedAt: rejectedAt || Date.now(), rejectedAt });
      rescuedRejectedIds.push(r.id);
    } else if ((r.op === 'create' || r.op === 'update') && r.code === 'permission-denied') {
      const tx = normalizeTransaction({ ...(r.data || {}), id: r.id, schemaVersion: SCHEMA_VERSION });
      // Genuine invalid payloads (e.g. amount <= 0) return null and are NOT rescued
      if (tx) {
        rawOps.push({ kind: 'tx', op: r.op, id: r.id, data: tx });
        rescuedRejectedIds.push(r.id);
      }
    }
  }

  const backup = pendingBackupsV2 && typeof pendingBackupsV2 === 'object' ? pendingBackupsV2[uid] : null;
  if (backup && Array.isArray(backup.ops)) {
    for (const o of backup.ops) {
      if (!o || o.kind !== 'tx' || !o.id) continue;
      if (o.op === 'delete') {
        rawOps.push({ kind: 'tx', op: 'delete', id: o.id, updatedAt: o.updatedAt || Date.now() });
      } else if (o.op === 'create' || o.op === 'update') {
        const tx = normalizeTransaction({ ...(o.data || {}), id: o.id, schemaVersion: SCHEMA_VERSION });
        if (tx) rawOps.push({ kind: 'tx', op: o.op, id: o.id, data: tx });
      }
    }
  } else if (backup && Array.isArray(backup.transactions) && inflightIds.size > 0) {
    // r1 pending_backups only stored full transactions[] — rescue ONLY items also flagged in inflightIds
    for (const t of backup.transactions) {
      if (!t || !t.id || !inflightIds.has(t.id)) continue;
      const tx = normalizeTransaction({ ...t, schemaVersion: SCHEMA_VERSION });
      if (tx) rawOps.push({ kind: 'tx', op: 'create', id: tx.id, data: tx });
    }
  }

  return { ops: coalesceOps(rawOps), rescuedRejectedIds };
}

export function toMigratedReceiptDoc(receipt) {
  const now = Date.now();
  const migratedAt = isValidEpochMs(Number(receipt?.migratedAt)) ? Math.round(Number(receipt.migratedAt)) : now;
  const sourceUpdatedAt = isValidEpochMs(Number(receipt?.sourceUpdatedAt)) ? Math.round(Number(receipt.sourceUpdatedAt)) : migratedAt;
  return {
    schemaVersion: SCHEMA_VERSION,
    migratedAt,
    sourceUpdatedAt,
  };
}

/**
 * Condition 2 idempotent Cloud migration planner: users/{uid}/transactions → users/{uid}/ledger
 * paired with permanent tombstone receipts in users/{uid}/migrated_r1/{txId}.
 * - Never duplicates (preserves deterministic doc ID).
 * - Never resurrects deleted r1 items on late Device B or after rollback re-upgrade.
 * - Picks up new items written to transactions/ during a rollback period.
 */
export function planR1CloudMigration(r1Docs, migratedReceiptsById, ledgerById, now = Date.now()) {
  const actions = [];
  for (const d of Array.isArray(r1Docs) ? r1Docs : []) {
    if (!d || !isValidId(d.id)) continue;
    const tx = normalizeTransaction({ ...d, schemaVersion: SCHEMA_VERSION }, now);
    if (!tx) continue;

    const receipt = migratedReceiptsById?.get(d.id) || null;
    const existing = ledgerById?.get(d.id) || null;

    if (!receipt) {
      if (!existing) {
        actions.push({
          type: 'create_with_receipt',
          id: d.id,
          tx,
          receipt: toMigratedReceiptDoc({ migratedAt: now, sourceUpdatedAt: tx.updatedAt }),
        });
      } else {
        actions.push({
          type: 'receipt_only',
          id: d.id,
          receipt: toMigratedReceiptDoc({ migratedAt: now, sourceUpdatedAt: Math.max(tx.updatedAt, existing.updatedAt) }),
        });
      }
      continue;
    }

    const prevSourceUpdated = Number(receipt.sourceUpdatedAt || 0);
    if (tx.updatedAt <= prevSourceUpdated) {
      // Already migrated (even if deleted in r2) → skip completely!
      continue;
    }

    if (existing && Number(existing.updatedAt) < tx.updatedAt) {
      actions.push({
        type: 'update_with_receipt',
        id: d.id,
        tx: {
          ...tx,
          createdAt: existing.createdAt,
          updatedAt: nextTimestamp(existing.updatedAt, tx.updatedAt),
        },
        receipt: toMigratedReceiptDoc({ migratedAt: now, sourceUpdatedAt: tx.updatedAt }),
      });
    } else {
      // Deleted in r2 (do NOT resurrect!) or r2 already newer → advance receipt only
      actions.push({
        type: 'receipt_only',
        id: d.id,
        receipt: toMigratedReceiptDoc({ migratedAt: now, sourceUpdatedAt: tx.updatedAt }),
      });
    }
  }
  return actions;
}

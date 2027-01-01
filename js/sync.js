import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  getAuth,
  connectAuthEmulator,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import {
  initializeFirestore,
  getFirestore,
  connectFirestoreEmulator,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  disableNetwork,
  enableNetwork,
  onSnapshot,
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import * as store from './store.js';
import {
  SCHEMA_VERSION,
  newId,
  nextTimestamp,
  coalesceOps,
  toProfileDoc,
  toWalletDoc,
  toTransactionDoc,
  toMigratedReceiptDoc,
  runIsolatedOps,
  packWriteGroups,
  upsertInflightReceipt,
  reconcileInflightWithServer,
  extractSignedInV2UnsyncedOps,
  planR1CloudMigration,
} from './domain/ledger.js';

const REJECTED_KEY = 'xu.sync.rejected.v3';
const INFLIGHT_KEY = 'xu.sync.inflight.v3';
const PENDING_BACKUP_KEY = 'xu.sync.pending_backups.v3';
const LEGACY_V2_REJECTED_KEY = 'xu.sync.rejected.v2';
const LEGACY_V2_INFLIGHT_KEY = 'xu.sync.inflight.v2';
const LEGACY_V2_BACKUP_KEY = 'xu.sync.pending_backups.v2';
const MAX_REJECTED = 50;
const MAX_INFLIGHT = 50;
const BATCH_LIMIT = 450;
const SESSION_ID = newId();
const IS_EMULATOR =
  ['localhost', '127.0.0.1'].includes(location.hostname) &&
  new URLSearchParams(location.search).get('emulator') === '1';

const listeners = new Set();
const noticeListeners = new Set();

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}

function saveJSON(key, val, label) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (e) { console.warn(`[xu] failed to persist ${label}`, e); }
}

function loadRejected() {
  const arr = loadJSON(REJECTED_KEY, []);
  return Array.isArray(arr) ? arr.slice(0, MAX_REJECTED) : [];
}

function saveRejected(list) {
  saveJSON(REJECTED_KEY, list.slice(0, MAX_REJECTED), 'rejected ops');
}

function loadInflight() {
  const arr = loadJSON(INFLIGHT_KEY, []);
  return Array.isArray(arr) ? arr.slice(0, MAX_INFLIGHT) : [];
}

function saveInflight(list) {
  saveJSON(INFLIGHT_KEY, list.slice(0, MAX_INFLIGHT), 'inflight ops');
}

function loadPendingBackups() {
  const obj = loadJSON(PENDING_BACKUP_KEY, {});
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
}

function savePendingBackups(map) {
  saveJSON(PENDING_BACKUP_KEY, map, 'pending backups');
}

let inflightOps = loadInflight();

const syncState = {
  configured: Boolean(firebaseConfig?.apiKey && firebaseConfig?.projectId),
  ready: false,
  emulator: IS_EMULATOR,
  user: null,
  status: 'signed_out', // 'signed_out' | 'syncing' | 'synced' | 'offline' | 'error'
  error: '',
  hasPendingWrites: false,
  versionBlocked: false,
  mergeDeferred: false,
  guestConflict: null, // { guestCount, email, uid }
  rejectedItems: loadRejected(),
};

let app = null;
let auth = null;
let db = null;
let currentUid = null;
let pendingUser = null;
let pendingConflictCloud = null;
let lastHandoffError = '';
let authHydrated = false;
let r1SourceIds = new Set();
let migratedR1Ids = new Set();
let r1MigrationChecked = false;
let walletAutoHealInFlight = false;
let bootQueue = [];
let unsubProfile = null;
let unsubWallets = null;
let unsubTransactions = null;
let authEpoch = 0;

function notify() {
  const snap = getSyncState();
  listeners.forEach(fn => {
    try { fn(snap); } catch (err) { console.error('[xu] sync listener', err); }
  });
}

function emitNotice(message) {
  noticeListeners.forEach(fn => {
    try { fn(message); } catch (err) { console.error('[xu] notice listener', err); }
  });
}

function setState(patch) {
  Object.assign(syncState, patch);
  notify();
}

function setStatus(status, error = '') {
  if (syncState.status === status && syncState.error === error) return;
  syncState.status = status;
  syncState.error = error;
  notify();
}

export function subscribeSync(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function subscribeNotice(fn) {
  noticeListeners.add(fn);
  return () => noticeListeners.delete(fn);
}

export function hasUnsyncedWrites() {
  return Boolean(
    syncState.hasPendingWrites ||
    bootQueue.length > 0 ||
    syncState.mergeDeferred ||
    (currentUid && inflightOps.some(r => r.uid === currentUid)),
  );
}

export const getSyncState = () => {
  const trackedCount = (currentUid ? inflightOps.filter(r => r.uid === currentUid).length : 0) + bootQueue.length;
  const unsyncedCount = trackedCount > 0 ? trackedCount : (syncState.hasPendingWrites || syncState.mergeDeferred ? 1 : 0);
  return {
    ...syncState,
    unsyncedCount,
    rejectedItems: [...syncState.rejectedItems],
  };
};

function trackInflight(uid, evt, payload) {
  if (!uid || !evt?.kind) return;
  const id = evt.kind === 'profile' ? '__profile__' : evt.id;
  if (!id) return;
  inflightOps = upsertInflightReceipt(inflightOps, {
    uid,
    id,
    kind: evt.kind,
    op: evt.op || 'upsert',
    amount: payload?.amount ?? evt.data?.amount ?? null,
    note: payload?.note ?? evt.data?.note ?? '',
    updatedAt: payload?.updatedAt ?? evt.data?.updatedAt ?? Date.now(),
    data: payload ?? evt.data ?? null,
    sessionId: SESSION_ID,
    dispatchedAt: Date.now(),
  }, MAX_INFLIGHT);
  saveInflight(inflightOps);
}

function clearInflight(uid, kind, id) {
  if (!uid || !kind) return;
  const normId = kind === 'profile' ? '__profile__' : id;
  const next = inflightOps.filter(r => !(r.uid === uid && r.kind === kind && (r.id ?? '__profile__') === normId));
  if (next.length !== inflightOps.length) {
    inflightOps = next;
    saveInflight(inflightOps);
  }
}

function reconcileCollectionInflight(uid, kind, serverById) {
  if (!uid || !inflightOps.length) return;
  const { remaining, rejected, deletedRemotely } = reconcileInflightWithServer(
    inflightOps,
    uid,
    kind,
    serverById,
    SESSION_ID,
  );
  if (
    remaining.length !== inflightOps.length ||
    rejected.length > 0 ||
    deletedRemotely.length > 0
  ) {
    inflightOps = remaining;
    saveInflight(inflightOps);
  }
  if (deletedRemotely.length > 0) {
    emitNotice('ℹ️ Khoản chi đã bị xoá trên thiết bị khác nên không khôi phục bản sửa ngoại tuyến.');
  }
  for (const r of rejected) {
    recordRejected(r, {
      code: 'permission-denied',
      message: 'Thao tác ngoại tuyến từ phiên trước bị máy chủ từ chối (sai quy tắc bảo mật hoặc dữ liệu không hợp lệ).',
    });
  }
}

function recoverPendingBackupIfNeeded(uid, serverById) {
  const backups = loadPendingBackups();
  const backup = backups[uid];
  if (!backup || !Array.isArray(backup.transactions)) return;

  const rejectedIds = new Set(syncState.rejectedItems.map(r => r.id));
  const pendingDeleteIds = new Set(
    inflightOps
      .filter(r => r.uid === uid && r.kind === 'tx' && r.op === 'delete')
      .map(r => r.id),
  );
  const missing = backup.transactions.filter(
    t => t && t.id && !serverById.has(t.id) && !rejectedIds.has(t.id) && !pendingDeleteIds.has(t.id),
  );
  if (missing.length > 0) {
    runIsolatedAndReport(
      uid,
      missing.map(t => ({ kind: 'tx', op: 'create', id: t.id, data: t })),
    ).then(() => {
      const latest = loadPendingBackups();
      delete latest[uid];
      savePendingBackups(latest);
    });
  } else {
    delete backups[uid];
    savePendingBackups(backups);
  }
}

function humanizeSyncError(err) {
  const code = err?.code || '';
  if (code === 'permission-denied') return 'Bị từ chối bởi Firestore Security Rules (dữ liệu không hợp lệ hoặc sai phiên bản).';
  if (code === 'invalid-argument') return 'Dữ liệu không đúng định dạng Firestore.';
  if (code === 'unavailable' || code === 'deadline-exceeded') return 'Không kết nối được máy chủ Firestore.';
  return err?.message || 'Lỗi đồng bộ không xác định.';
}

function recordRejected(evt, err) {
  const uid = evt?.uid || currentUid;
  if (uid && evt?.kind) {
    clearInflight(uid, evt.kind, evt.kind === 'profile' ? '__profile__' : evt.id);
  }
  const entry = {
    id: evt.id || 'profile',
    kind: evt.kind || 'tx',
    op: evt.op || 'unknown',
    amount: evt.data?.amount ?? evt.amount ?? null,
    note: evt.data?.note ?? evt.note ?? '',
    code: err?.code || 'error',
    reason: err?.message && !err?.code ? err.message : (err?.code === 'permission-denied' && err?.message?.includes('phiên trước') ? err.message : humanizeSyncError(err)),
    at: Date.now(),
    data: evt.data || null,
  };
  const next = [entry, ...syncState.rejectedItems].slice(0, MAX_REJECTED);
  syncState.rejectedItems = next;
  saveRejected(next);
  setStatus('error', entry.reason);
}

export function clearRejectedItems() {
  syncState.rejectedItems = [];
  saveRejected([]);
  if (syncState.versionBlocked) return;
  setStatus(currentUid ? (navigator.onLine ? (syncState.hasPendingWrites ? 'syncing' : 'synced') : 'offline') : 'signed_out', '');
}

export function exportRejectedItemsJSON() {
  return JSON.stringify({
    app: 'xu',
    type: 'rejected-sync-ops',
    exportedAt: new Date().toISOString(),
    items: syncState.rejectedItems,
  }, null, 2);
}

function detachListeners() {
  if (unsubProfile) { unsubProfile(); unsubProfile = null; }
  if (unsubWallets) { unsubWallets(); unsubWallets = null; }
  if (unsubTransactions) { unsubTransactions(); unsubTransactions = null; }
}

function handleListenerError(err) {
  console.error('[xu] firestore listener error', err);
  if (!navigator.onLine) {
    setStatus('offline');
    return;
  }
  setStatus('error', humanizeSyncError(err));
}

function docRefFor(uid, kind, id) {
  if (kind === 'profile') return doc(db, 'users', uid);
  if (kind === 'wallet') return doc(db, 'users', uid, 'wallets', id);
  if (kind === 'migrated_r1') return doc(db, 'users', uid, 'migrated_r1', id);
  return doc(db, 'users', uid, 'ledger', id);
}

// Condition 2: an r1-origin (or not-yet-checked) tx must be deleted together
// with its migrated_r1 receipt so it never resurrects.
function needsR1Receipt(txId) {
  return !migratedR1Ids.has(txId) && (r1SourceIds.has(txId) || !r1MigrationChecked);
}

function deletionReceipt(updatedAt) {
  return toMigratedReceiptDoc({
    migratedAt: Date.now(),
    sourceUpdatedAt: Math.max(Date.now(), Number(updatedAt || 0)),
  });
}

/**
 * Execute one isolated Firestore operation (Conditions 1, 2 & Wave 2):
 * - `create` uses setDoc
 * - `update` uses updateDoc (wire precondition exists=true → never resurrects deleted docs)
 * - `delete` on r1-origin tx uses atomic writeBatch(delete ledger + set migrated_r1)
 */
export async function executeSingleOp(uid, evt) {
  if (!evt || !uid || !db) return { skipped: true };
  const ref = docRefFor(uid, evt.kind, evt.id);

  if (evt.kind === 'profile') {
    const payload = evt.raw ? evt.raw : toProfileDoc(evt.data);
    trackInflight(uid, evt, payload);
    await setDoc(ref, payload);
    clearInflight(uid, 'profile', '__profile__');
    return { ok: true };
  }

  const payload = evt.op === 'delete'
    ? null
    : (evt.raw
      ? evt.raw
      : (evt.kind === 'wallet' ? toWalletDoc(evt.data) : toTransactionDoc(evt.data)));

  if (evt.op === 'create') {
    trackInflight(uid, evt, payload);
    await setDoc(ref, payload);
    clearInflight(uid, evt.kind, evt.id);
    return { ok: true };
  }
  if (evt.op === 'update') {
    trackInflight(uid, evt, payload);
    try {
      await updateDoc(ref, payload);
      clearInflight(uid, evt.kind, evt.id);
      return { ok: true };
    } catch (err) {
      let deletedRemotely = err?.code === 'not-found';
      if (!deletedRemotely && err?.code === 'permission-denied' && navigator.onLine) {
        const snap = await getDocFromServer(ref).catch(() => null);
        if (snap && !snap.exists()) deletedRemotely = true;
      }
      if (deletedRemotely) {
        clearInflight(uid, evt.kind, evt.id);
        if (evt.kind === 'tx') {
          store.removeLocalTransactionSilently(evt.id);
          emitNotice('ℹ️ Khoản này đã bị xoá trên thiết bị khác nên không khôi phục bản sửa ngoại tuyến.');
        }
        return { skipped: true, reason: 'deleted-remotely' };
      }
      throw err;
    }
  }
  if (evt.op === 'delete') {
    trackInflight(uid, evt, null);
    try {
      if (evt.kind === 'tx' && needsR1Receipt(evt.id)) {
        const batch = writeBatch(db);
        batch.delete(ref);
        batch.set(docRefFor(uid, 'migrated_r1', evt.id), deletionReceipt(evt.updatedAt));
        await batch.commit();
        migratedR1Ids.add(evt.id);
      } else {
        await deleteDoc(ref);
      }
      clearInflight(uid, evt.kind, evt.id);
      return { ok: true };
    } catch (err) {
      if (err?.code === 'not-found') {
        clearInflight(uid, evt.kind, evt.id);
        return { skipped: true, reason: 'not-found' };
      }
      throw err;
    }
  }
  return { skipped: true };
}

async function runIsolatedAndReport(uid, ops) {
  if (!ops.length) return { succeeded: [], rejected: [], skipped: [] };
  const res = await runIsolatedOps(ops, op => executeSingleOp(uid, op), 20);
  for (const item of res.rejected) {
    console.error('[xu] isolated sync op rejected', item.op, item.error);
    recordRejected(item.op, item.error);
  }
  if (res.rejected.length === 0 && !syncState.versionBlocked && syncState.rejectedItems.length === 0) {
    setStatus(navigator.onLine ? 'synced' : 'offline', '');
  }
  return res;
}

/**
 * Delete a wallet with its transactions. commit() only resolves on server ack,
 * so every batch is queued before any is awaited: offline (or app closed) the
 * whole operation is already in Firestore's queue. Wallet tombstone + profile
 * go in the last batch; up to BATCH_LIMIT writes the operation is atomic.
 */
async function commitDeleteWallet(uid, evt) {
  const { wallet, profile, deletedTxs = [] } = evt;
  if (!wallet) return;
  const fail = err => {
    console.error('[xu] delete wallet rejected', err);
    clearInflight(uid, 'profile', '__profile__');
    recordRejected(
      { uid, kind: 'wallet', op: 'delete', id: wallet.id, data: wallet },
      new Error(`Chưa xoá xong ví "${wallet.name}". ${humanizeSyncError(err)}`),
    );
  };

  let batches;
  try {
    const receiptIds = [];
    const groups = deletedTxs.map(t => {
      const ref = docRefFor(uid, 'tx', t.id);
      if (!needsR1Receipt(t.id)) return [b => b.delete(ref)];
      const receiptRef = docRefFor(uid, 'migrated_r1', t.id);
      const receipt = deletionReceipt(t.updatedAt);
      receiptIds.push(t.id);
      return [b => b.delete(ref), b => b.set(receiptRef, receipt)];
    });
    const walletDoc = toWalletDoc(wallet);
    const tail = [b => b.update(docRefFor(uid, 'wallet', wallet.id), walletDoc)];
    if (profile) tail.push(b => b.set(docRefFor(uid, 'profile'), profile));
    groups.push(tail);
    batches = packWriteGroups(groups, BATCH_LIMIT).map(writes => {
      const batch = writeBatch(db);
      writes.forEach(write => write(batch));
      return batch;
    });

    // The delete supersedes pending edits/backups of these txs: drop them so a
    // later session neither reports them as rejected nor restores them.
    const ids = new Set(deletedTxs.map(t => t.id));
    inflightOps = inflightOps.filter(r => !(r.uid === uid && r.kind === 'tx' && ids.has(r.id)));
    const backups = loadPendingBackups();
    if (backups[uid]?.transactions) {
      backups[uid].transactions = backups[uid].transactions.filter(t => !ids.has(t?.id));
      savePendingBackups(backups);
    }
    // Only wallet + profile are tracked: they ride in the last batch.
    trackInflight(uid, { kind: 'wallet', op: 'update', id: wallet.id }, walletDoc);
    if (profile) trackInflight(uid, { kind: 'profile', op: 'upsert' }, profile);

    const results = await Promise.allSettled(batches.map(b => b.commit()));
    const failed = results.find(r => r.status === 'rejected');
    if (failed) return fail(failed.reason);
    receiptIds.forEach(id => migratedR1Ids.add(id));
    clearInflight(uid, 'wallet', wallet.id);
    if (profile) clearInflight(uid, 'profile', '__profile__');
    if (!syncState.versionBlocked && syncState.rejectedItems.length === 0) {
      setStatus(navigator.onLine ? 'synced' : 'offline', '');
    }
  } catch (err) {
    fail(err);
  }
}

/**
 * Import JSON / clear all. Same rule as wallet deletion: queue every batch before
 * awaiting any ack, so going offline or closing the app loses nothing. Atomic up
 * to BATCH_LIMIT writes; larger operations span several batches.
 */
async function commitBulk(uid, evt) {
  const isClear = evt.op === 'clearTransactions';
  const fail = err => {
    console.error(`[xu] ${evt.op} rejected`, err);
    clearInflight(uid, 'profile', '__profile__');
    const what = isClear ? 'Chưa xoá xong toàn bộ giao dịch' : 'Chưa nhập xong file';
    recordRejected({ uid, kind: 'profile', op: evt.op }, new Error(`${what}. ${humanizeSyncError(err)}`));
  };

  try {
    const next = isClear ? null : evt.state;
    const txs = next?.transactions || [];
    const keepTx = new Set(txs.map(t => t.id));
    const deletedIds = (isClear ? evt.deletedIds : evt.prevTxIds || []).filter(id => !keepTx.has(id));

    const receiptIds = [];
    const groups = deletedIds.map(id => {
      const ref = docRefFor(uid, 'tx', id);
      if (!needsR1Receipt(id)) return [b => b.delete(ref)];
      const receiptRef = docRefFor(uid, 'migrated_r1', id);
      const receipt = deletionReceipt();
      receiptIds.push(id);
      return [b => b.delete(ref), b => b.set(receiptRef, receipt)];
    });
    const setGroup = (kind, id, data) => {
      const ref = docRefFor(uid, kind, id);
      groups.push([b => b.set(ref, data)]);
    };

    const touched = new Set(deletedIds);
    let profile = null;
    if (next) {
      // set() covers create and update; timestamps were rebased in store.importJSON.
      const keepWallets = new Set(next.wallets.map(w => w.id));
      const archived = (evt.prevWallets || [])
        .filter(w => !keepWallets.has(w.id) && !w.archived) // archive-only, never hard-delete
        .map(w => ({ ...w, archived: true, updatedAt: nextTimestamp(w.updatedAt) }));
      for (const w of [...next.wallets, ...archived]) {
        touched.add(w.id);
        setGroup('wallet', w.id, toWalletDoc(w));
      }
      for (const t of txs) {
        touched.add(t.id);
        setGroup('tx', t.id, toTransactionDoc(t));
      }
      profile = toProfileDoc(next);
      setGroup('profile', null, profile); // last batch
    }

    const batches = packWriteGroups(groups, BATCH_LIMIT).map(writes => {
      const batch = writeBatch(db);
      writes.forEach(write => write(batch));
      return batch;
    });

    // This operation supersedes pending edits/backups of the docs it touches.
    inflightOps = inflightOps.filter(r => !(r.uid === uid && r.kind !== 'profile' && touched.has(r.id)));
    saveInflight(inflightOps);
    const backups = loadPendingBackups();
    if (backups[uid]?.transactions) {
      backups[uid].transactions = backups[uid].transactions.filter(t => !touched.has(t?.id));
      savePendingBackups(backups);
    }
    if (profile) trackInflight(uid, { kind: 'profile', op: 'upsert' }, profile);

    const results = await Promise.allSettled(batches.map(b => b.commit()));
    const failed = results.find(r => r.status === 'rejected');
    if (failed) return fail(failed.reason);
    receiptIds.forEach(id => migratedR1Ids.add(id));
    if (profile) clearInflight(uid, 'profile', '__profile__');
    if (!syncState.versionBlocked && syncState.rejectedItems.length === 0) {
      setStatus(navigator.onLine ? 'synced' : 'offline', '');
    }
  } catch (err) {
    fail(err);
  }
}

async function handleLocalMutation(evt) {
  if (!evt || syncState.versionBlocked) return;

  // Hold taps during ~200ms Auth boot when device already belongs to a signed-in user
  if (!authHydrated && store.getOwnerUid() !== null) {
    if (evt.kind === 'bulk') bootQueue.push(evt);
    else {
      bootQueue = coalesceOps([...bootQueue, evt]);
    }
    return;
  }

  if (!currentUid || !db) return;
  const uid = currentUid;

  if (evt.kind === 'bulk') {
    if (evt.op === 'deleteWallet') await commitDeleteWallet(uid, evt);
    else if (evt.op === 'clearTransactions' || (evt.op === 'replaceAll' && evt.state)) await commitBulk(uid, evt);
    return;
  }

  try {
    await executeSingleOp(uid, evt);
  } catch (err) {
    console.error('[xu] single sync op rejected', evt, err);
    recordRejected(evt, err);
  }
}

async function flushBootQueue(uid) {
  if (!bootQueue.length) return;
  const queued = [...bootQueue];
  bootQueue = [];
  const scalar = coalesceOps(queued.filter(q => q.kind !== 'bulk'));
  const bulks = queued.filter(q => q.kind === 'bulk');
  if (scalar.length) await runIsolatedAndReport(uid, scalar);
  for (const b of bulks) await handleLocalMutation(b);
}

function attachRealtimeListeners(uid) {
  detachListeners();
  const profileRef = doc(db, 'users', uid);
  const walletsCol = collection(db, 'users', uid, 'wallets');
  const txCol = collection(db, 'users', uid, 'ledger');

  let pendingProfile = false;
  let pendingWallets = false;
  let pendingTx = false;

  const updateSyncBadge = () => {
    const anyPending = pendingProfile || pendingWallets || pendingTx;
    syncState.hasPendingWrites = anyPending;
    if (syncState.versionBlocked) return;
    if (syncState.rejectedItems.length > 0) {
      setStatus('error', syncState.error || 'Có thao tác chưa được đồng bộ');
      return;
    }
    if (!navigator.onLine) setStatus('offline');
    else if (anyPending) setStatus('syncing');
    else setStatus('synced');
  };

  unsubProfile = onSnapshot(
    profileRef,
    { includeMetadataChanges: true },
    snap => {
      pendingProfile = snap.metadata.hasPendingWrites;
      if (snap.exists()) {
        const data = snap.data();
        if (Number(data.minClientSchema) > SCHEMA_VERSION) {
          syncState.versionBlocked = true;
          setStatus('error', 'Phiên bản ứng dụng đã cũ. Vui lòng tải lại để tiếp tục đồng bộ an toàn.');
          return;
        }
        store.applyRemoteProfile(data);
      }
      if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
        const map = snap.exists() ? new Map([['__profile__', snap.data()]]) : new Map();
        reconcileCollectionInflight(uid, 'profile', map);
      }
      updateSyncBadge();
    },
    handleListenerError,
  );

  unsubWallets = onSnapshot(
    walletsCol,
    { includeMetadataChanges: true },
    snap => {
      pendingWallets = snap.metadata.hasPendingWrites;
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (list.length) {
        const { restoredCash, createdCash } = store.applyRemoteWallets(list);
        // Condition 4: if concurrent offline archiving left zero active wallets,
        // persist restored 'cash' wallet and defaultWalletId='cash' back to Cloud.
        if (
          restoredCash &&
          !snap.metadata.fromCache &&
          !snap.metadata.hasPendingWrites &&
          !syncState.versionBlocked &&
          !walletAutoHealInFlight
        ) {
          walletAutoHealInFlight = true;
          const healOps = [
            { kind: 'wallet', op: createdCash ? 'create' : 'update', id: restoredCash.id, data: restoredCash },
            { kind: 'profile', op: 'upsert', data: { ...store.getState(), defaultWalletId: restoredCash.id } },
          ];
          runIsolatedAndReport(uid, healOps).finally(() => {
            walletAutoHealInFlight = false;
          });
          emitNotice(`ℹ️ Không còn ví nào đang hoạt động — hệ thống đã tự khôi phục ví ${restoredCash.name}.`);
        }
      }
      if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
        reconcileCollectionInflight(uid, 'wallet', new Map(list.map(w => [w.id, w])));
      }
      updateSyncBadge();
    },
    handleListenerError,
  );

  unsubTransactions = onSnapshot(
    txCol,
    { includeMetadataChanges: true },
    snap => {
      pendingTx = snap.metadata.hasPendingWrites;
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      store.applyRemoteTransactions(list);
      if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
        const serverById = new Map(list.map(t => [t.id, t]));
        reconcileCollectionInflight(uid, 'tx', serverById);
        recoverPendingBackupIfNeeded(uid, serverById);
      }
      updateSyncBadge();
    },
    handleListenerError,
  );
}

async function ensureAccountDocsV3(uid) {
  try {
    const profileRef = doc(db, 'users', uid);
    const walletsCol = collection(db, 'users', uid, 'wallets');
    const [profileSnap, walletSnap] = await Promise.all([
      getDocFromServer(profileRef),
      getDocsFromServer(walletsCol),
    ]);
    const ops = [];

    if (!profileSnap.exists() || !(Number(profileSnap.data()?.schemaVersion) >= SCHEMA_VERSION)) {
      // Preserve existing cloud budget & defaultWalletId when upgrading from v1/v2!
      const remote = profileSnap.exists() ? profileSnap.data() : null;
      const s = store.getState();
      const mergedProfile = {
        budget: remote ? Math.max(0, Math.round(Number(remote.budget) || 0)) : s.budget,
        defaultWalletId: (remote && typeof remote.defaultWalletId === 'string' && remote.defaultWalletId)
          ? remote.defaultWalletId
          : (s.defaultWalletId || 'cash'),
        minClientSchema: SCHEMA_VERSION,
        profileUpdatedAt: nextTimestamp(remote?.updatedAt || s.profileUpdatedAt || 0),
      };
      if (remote) {
        store.applyRemoteProfile({
          budget: mergedProfile.budget,
          defaultWalletId: mergedProfile.defaultWalletId,
          minClientSchema: SCHEMA_VERSION,
          updatedAt: mergedProfile.profileUpdatedAt,
        });
      }
      ops.push({ kind: 'profile', op: 'upsert', data: mergedProfile });
    }

    if (walletSnap.empty) {
      for (const w of store.getWallets()) {
        ops.push({ kind: 'wallet', op: 'create', id: w.id, data: w });
      }
    } else {
      for (const d of walletSnap.docs) {
        const w = d.data();
        if (!(Number(w.schemaVersion) >= SCHEMA_VERSION)) {
          ops.push({
            kind: 'wallet',
            op: 'update',
            id: d.id,
            data: {
              ...w,
              id: d.id,
              schemaVersion: SCHEMA_VERSION,
              updatedAt: nextTimestamp(w.updatedAt || 0),
            },
          });
        }
      }
    }

    if (ops.length) await runIsolatedAndReport(uid, ops);
  } catch (err) {
    console.warn('[xu] skipped v3 account upgrade check (offline?)', err);
  }
}

/**
 * Condition 2: Idempotent Cloud migration users/{uid}/transactions → users/{uid}/ledger
 * paired atomically via writeBatch with permanent migrated_r1 receipts.
 */
async function syncR1Migration(uid, epoch) {
  if (!uid || !db) return { migrated: 0, updated: 0, receiptOnly: 0, failed: 0 };
  try {
    const [r1Snap, migratedSnap, ledgerSnap] = await Promise.all([
      getDocsFromServer(collection(db, 'users', uid, 'transactions')),
      getDocsFromServer(collection(db, 'users', uid, 'migrated_r1')),
      getDocsFromServer(collection(db, 'users', uid, 'ledger')),
    ]);
    if (epoch !== authEpoch) return { migrated: 0, updated: 0, receiptOnly: 0, failed: 0 };

    const r1Docs = r1Snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const migratedMap = new Map(migratedSnap.docs.map(d => [d.id, d.data()]));
    const ledgerMap = new Map(ledgerSnap.docs.map(d => [d.id, d.data()]));
    r1SourceIds = new Set(r1Docs.map(d => d.id));
    migratedR1Ids = new Set(migratedMap.keys());
    r1MigrationChecked = true;

    const actions = planR1CloudMigration(r1Docs, migratedMap, ledgerMap);
    if (!actions.length) return { migrated: 0, updated: 0, receiptOnly: 0, failed: 0 };

    let migrated = 0;
    let updated = 0;
    let receiptOnly = 0;
    const res = await runIsolatedOps(actions, async a => {
      const ledgerRef = doc(db, 'users', uid, 'ledger', a.id);
      const receiptRef = doc(db, 'users', uid, 'migrated_r1', a.id);
      const receiptPayload = toMigratedReceiptDoc(a.receipt);
      if (a.type === 'create_with_receipt') {
        const batch = writeBatch(db);
        batch.set(ledgerRef, toTransactionDoc(a.tx));
        batch.set(receiptRef, receiptPayload);
        await batch.commit();
        migratedR1Ids.add(a.id);
        migrated++;
      } else if (a.type === 'update_with_receipt') {
        const batch = writeBatch(db);
        batch.update(ledgerRef, toTransactionDoc(a.tx));
        batch.set(receiptRef, receiptPayload);
        await batch.commit();
        migratedR1Ids.add(a.id);
        updated++;
      } else if (a.type === 'receipt_only') {
        await setDoc(receiptRef, receiptPayload);
        migratedR1Ids.add(a.id);
        receiptOnly++;
      }
      return { ok: true };
    }, 10);

    for (const item of res.rejected) {
      console.error('[xu] r1 migration action failed', item.op, item.error);
      recordRejected({ kind: 'tx', op: item.op.type, id: item.op.id, data: item.op.tx }, item.error);
    }
    return { migrated, updated, receiptOnly, failed: res.rejected.length };
  } catch (err) {
    console.warn('[xu] skipped r1->ledger migration (offline?)', err);
    return { migrated: 0, updated: 0, receiptOnly: 0, failed: 0, offline: true };
  }
}

/**
 * Condition 1: Rescue unsynced r1 ops strictly from explicit local queues
 * (inflight.v2 / rejected.v2 / pending_backups.v2). NEVER diffs xu.v2.transactions!
 */
async function rescueV2QueuesForUid(uid, epoch) {
  if (!uid || !db) return { rescued: 0 };
  const inflightV2 = loadJSON(LEGACY_V2_INFLIGHT_KEY, []);
  const rejectedV2 = loadJSON(LEGACY_V2_REJECTED_KEY, []);
  const backupsV2 = loadJSON(LEGACY_V2_BACKUP_KEY, {});

  const { ops, rescuedRejectedIds } = extractSignedInV2UnsyncedOps(uid, inflightV2, rejectedV2, backupsV2);
  if (!ops.length) return { rescued: 0 };

  // Filter out stuck r1 deletes if the doc was subsequently undone/edited on Cloud
  const opsToRun = [];
  for (const op of ops) {
    if (op.op === 'delete' && op.rejectedAt > 0 && navigator.onLine) {
      try {
        const snap = await getDocFromServer(doc(db, 'users', uid, 'ledger', op.id));
        if (snap.exists() && Number(snap.data()?.updatedAt || 0) > op.rejectedAt) {
          continue; // User undid or edited the item after the failed delete → preserve it!
        }
      } catch { /* proceed with delete op when existence check is unavailable */ }
    }
    opsToRun.push(op);
  }

  const res = opsToRun.length ? await runIsolatedAndReport(uid, opsToRun) : { succeeded: [] };
  if (epoch !== authEpoch) return { rescued: res.succeeded.length };

  // Remove only processed uid records from legacy v2 queues
  const remainingInflight = (Array.isArray(inflightV2) ? inflightV2 : []).filter(r => !r || r.uid !== uid);
  saveJSON(LEGACY_V2_INFLIGHT_KEY, remainingInflight, 'legacy inflight v2');

  if (rescuedRejectedIds.length) {
    const rescuedSet = new Set(rescuedRejectedIds);
    const remainingRejected = (Array.isArray(rejectedV2) ? rejectedV2 : []).filter(r => !r || !rescuedSet.has(r.id));
    saveJSON(LEGACY_V2_REJECTED_KEY, remainingRejected, 'legacy rejected v2');
  }

  if (backupsV2 && typeof backupsV2 === 'object' && uid in backupsV2) {
    delete backupsV2[uid];
    saveJSON(LEGACY_V2_BACKUP_KEY, backupsV2, 'legacy backups v2');
  }
  return { rescued: res.succeeded.length };
}

async function runAccountUpgradePipeline(uid, epoch) {
  await ensureAccountDocsV3(uid);
  if (epoch !== authEpoch) return;
  await syncR1Migration(uid, epoch);
  if (epoch !== authEpoch) return;
  await rescueV2QueuesForUid(uid, epoch);
}

async function uploadGuestWorkspaceAndAttach(user, epoch, cloudMeta = {}) {
  const uid = user.uid;
  const {
    cloudProfileExists = false,
    cloudWalletIds = new Set(),
    cloudTxIds = new Set(),
  } = cloudMeta;
  const s = store.getState();
  const ops = [
    // Never overwrite existing cloud wallets (protects immutable createdAt/name/color)
    ...s.wallets
      .filter(w => !cloudWalletIds.has(w.id))
      .map(w => ({ kind: 'wallet', op: 'create', id: w.id, data: w })),
    ...s.transactions
      .filter(t => !cloudTxIds.has(t.id))
      .map(t => ({ kind: 'tx', op: 'create', id: t.id, data: t })),
  ];
  // Never overwrite existing cloud profile settings with Guest defaults
  if (!cloudProfileExists) {
    ops.push({ kind: 'profile', op: 'upsert', data: s });
  }
  const res = await runIsolatedAndReport(uid, ops);
  if (epoch !== authEpoch) return;
  if (res.rejected.length === 0) {
    store.setOwnerUid(uid);
    currentUid = uid;
    setState({ mergeDeferred: false, guestConflict: null });
    attachRealtimeListeners(uid);
  } else {
    emitNotice(`⚠️ Có ${res.rejected.length} mục chưa đẩy được lên đám mây — xem cảnh báo phía trên.`);
    store.setOwnerUid(uid);
    currentUid = uid;
    setState({ mergeDeferred: false, guestConflict: null });
    attachRealtimeListeners(uid);
  }
}

async function attemptGuestHandoff(user, epoch, allowRetry = false) {
  const uid = user.uid;
  const profileRef = doc(db, 'users', uid);
  const walletCol = collection(db, 'users', uid, 'wallets');
  const txCol = collection(db, 'users', uid, 'ledger');

  try {
    // Always verify against server (never trust empty cache snapshot when deciding merge vs prompt)
    const [profileSnap, walletSnap, txSnap] = await Promise.all([
      getDocFromServer(profileRef),
      getDocsFromServer(walletCol),
      getDocsFromServer(txCol),
    ]);
    if (epoch !== authEpoch) return;
    lastHandoffError = '';

    const cloudMeta = {
      cloudProfileExists: profileSnap.exists(),
      cloudWalletIds: new Set(walletSnap.docs.map(d => d.id)),
      cloudTxIds: new Set(txSnap.docs.map(d => d.id)),
    };
    const cloudHasData =
      cloudMeta.cloudProfileExists ||
      cloudMeta.cloudWalletIds.size > 0 ||
      cloudMeta.cloudTxIds.size > 0;

    if (cloudHasData) {
      const localTxIds = new Set(store.getTransactions().map(t => t.id));
      const isPartialResume =
        txSnap.docs.length > 0 && txSnap.docs.every(d => localTxIds.has(d.id));
      if (isPartialResume) {
        await uploadGuestWorkspaceAndAttach(user, epoch, cloudMeta);
        return;
      }
      pendingConflictCloud = cloudMeta;
      setState({
        mergeDeferred: false,
        status: 'syncing',
        guestConflict: { guestCount: store.getEntries().length, email: user.email || '', uid },
      });
      return;
    }

    await uploadGuestWorkspaceAndAttach(user, epoch, cloudMeta);
  } catch (err) {
    if (epoch !== authEpoch) return;
    lastHandoffError = `${err?.code || 'error'}: ${err?.message || String(err)}`;
    if (
      allowRetry &&
      navigator.onLine &&
      (err?.code === 'unavailable' || err?.code === 'deadline-exceeded')
    ) {
      await new Promise(r => setTimeout(r, 400));
      if (epoch !== authEpoch) return;
      return attemptGuestHandoff(user, epoch, false);
    }
    console.warn('[xu] guest handoff deferred', err);
    // CRITICAL: Keep Guest items intact on screen; do NOT attach onSnapshot!
    setState({
      mergeDeferred: true,
      status: 'offline',
      error: 'Chưa thể kiểm tra dữ liệu đám mây — dữ liệu trên máy vẫn an toàn.',
    });
  }
}

export async function retryGuestHandoff() {
  if (!pendingUser || !syncState.mergeDeferred) return;
  setState({ mergeDeferred: false, status: 'syncing', error: '' });
  await attemptGuestHandoff(pendingUser, authEpoch, true);
}

export async function resolveGuestConflict(choice) {
  if (!pendingUser || !syncState.guestConflict) return;
  const user = pendingUser;
  const epoch = authEpoch;
  const cloudMeta = pendingConflictCloud || {};
  pendingConflictCloud = null;
  if (choice === 'merge') {
    setState({ guestConflict: null, status: 'syncing' });
    await uploadGuestWorkspaceAndAttach(user, epoch, cloudMeta);
    emitNotice('☁️ Đã gộp dữ liệu trên máy vào tài khoản Google.');
    return;
  }
  if (choice === 'cloud') {
    setState({ guestConflict: null, status: 'syncing' });
    store.resetToGuestWorkspace();
    store.setOwnerUid(user.uid);
    currentUid = user.uid;
    attachRealtimeListeners(user.uid);
    emitNotice('☁️ Đã tải dữ liệu từ đám mây.');
  }
}

function handleAuthChange(user) {
  authEpoch++;
  const epoch = authEpoch;
  authHydrated = true;
  detachListeners();
  pendingUser = user || null;
  pendingConflictCloud = null;
  r1SourceIds = new Set();
  migratedR1Ids = new Set();
  r1MigrationChecked = false;
  walletAutoHealInFlight = false;

  if (!user) {
    currentUid = null;
    bootQueue = [];
    setState({
      ready: true,
      user: null,
      status: 'signed_out',
      error: '',
      hasPendingWrites: false,
      versionBlocked: false,
      mergeDeferred: false,
      guestConflict: null,
    });
    return;
  }

  const userSummary = {
    uid: user.uid,
    name: user.displayName || 'Người dùng',
    email: user.email || '',
    photo: user.photoURL || '',
  };
  setState({
    ready: true,
    user: userSummary,
    status: navigator.onLine ? 'syncing' : 'offline',
    error: '',
    versionBlocked: false,
  });

  const localOwner = store.getOwnerUid();
  if (localOwner === user.uid) {
    // Same account reload: rely on Firestore's native IndexedDB queue + flush bootQueue
    // + run idempotent v3 upgrade / r1->ledger migration / v2 queue rescue.
    currentUid = user.uid;
    flushBootQueue(user.uid)
      .then(() => runAccountUpgradePipeline(user.uid, epoch))
      .finally(() => {
        if (epoch === authEpoch) attachRealtimeListeners(user.uid);
      });
    return;
  }

  if (localOwner === null && store.getEntries().length > 0) {
    // Guest has unsynced items: gate onSnapshot until server check resolves
    currentUid = null;
    attemptGuestHandoff(user, epoch);
    return;
  }

  // Clean login or defensive account switch (different ownerUid)
  if (localOwner !== null && localOwner !== user.uid) {
    store.resetToGuestWorkspace();
    bootQueue = [];
  }
  store.setOwnerUid(user.uid);
  currentUid = user.uid;
  runAccountUpgradePipeline(user.uid, epoch).finally(() => {
    if (epoch === authEpoch) attachRealtimeListeners(user.uid);
  });
}

export function initSync() {
  if (!syncState.configured) {
    authHydrated = true;
    setState({ ready: true });
    return;
  }
  try {
    const appConfig = IS_EMULATOR
      ? { ...firebaseConfig, projectId: 'demo-xu-test' }
      : firebaseConfig;
    app = initializeApp(appConfig);
    auth = getAuth(app);
    try {
      db = initializeFirestore(app, {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      });
    } catch (err) {
      console.warn('[xu] persistent cache unavailable, falling back', err);
      db = getFirestore(app);
    }

    if (IS_EMULATOR) {
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
      exposeTestHook();
    }

    store.setSyncHandler(handleLocalMutation);

    window.addEventListener('online', () => {
      if (syncState.mergeDeferred && pendingUser) {
        retryGuestHandoff();
        return;
      }
      if (currentUid && !syncState.versionBlocked && syncState.rejectedItems.length === 0) {
        setStatus(syncState.hasPendingWrites ? 'syncing' : 'synced');
      }
    });
    window.addEventListener('offline', () => {
      if (currentUid || pendingUser) setStatus('offline');
    });

    onAuthStateChanged(auth, handleAuthChange);
  } catch (err) {
    authHydrated = true;
    console.error('[xu] initSync failed', err);
    setState({ ready: true, status: 'error', error: 'Không khởi tạo được đồng bộ' });
  }
}

function mapAuthError(err) {
  const code = err?.code || '';
  if (code === 'auth/popup-blocked') return 'Trình duyệt đã chặn cửa sổ đăng nhập. Hãy cho phép popup rồi thử lại.';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return 'Bạn đã huỷ đăng nhập.';
  if (code === 'auth/unauthorized-domain') return 'Tên miền này chưa được phép trong Firebase Authorized domains.';
  if (code === 'auth/network-request-failed') return 'Không có kết nối mạng. Kiểm tra Wi-Fi/4G và thử lại.';
  return err?.message || 'Đăng nhập Google thất bại.';
}

export async function signInGoogle() {
  if (!auth) throw new Error('Đồng bộ chưa sẵn sàng.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const res = await signInWithPopup(auth, provider);
    return res.user;
  } catch (err) {
    throw new Error(mapAuthError(err));
  }
}

export async function signOutGoogle({ force = false } = {}) {
  if (!auth) return;
  if (!force && hasUnsyncedWrites()) {
    const err = new Error('Vẫn còn khoản chưa đồng bộ lên đám mây. Hãy chờ đồng bộ xong hoặc sao lưu trước khi đăng xuất.');
    err.code = 'xu/unsynced-writes';
    throw err;
  }
  if (force && currentUid && hasUnsyncedWrites()) {
    const backups = loadPendingBackups();
    const ops = inflightOps
      .filter(r => r.uid === currentUid && r.kind === 'tx')
      .map(r => ({ kind: 'tx', op: r.op, id: r.id, data: r.data, updatedAt: r.updatedAt }));
    backups[currentUid] = {
      uid: currentUid,
      savedAt: Date.now(),
      ops,
      transactions: store.getTransactions(),
      wallets: store.getWallets(),
    };
    savePendingBackups(backups);
  }
  detachListeners();
  currentUid = null;
  pendingUser = null;
  pendingConflictCloud = null;
  r1SourceIds = new Set();
  migratedR1Ids = new Set();
  r1MigrationChecked = false;
  walletAutoHealInFlight = false;
  bootQueue = [];
  store.resetToGuestWorkspace();
  await signOut(auth);
}

function exposeTestHook() {
  window.__XU_TEST__ = {
    async signInTestUser(email, password) {
      try {
        const res = await signInWithEmailAndPassword(auth, email, password);
        return res.user.uid;
      } catch (err) {
        if (err?.code === 'auth/user-not-found' || err?.code === 'auth/invalid-credential') {
          const res = await createUserWithEmailAndPassword(auth, email, password);
          return res.user.uid;
        }
        throw err;
      }
    },
    signOut: signOutGoogle,
    goOffline: () => disableNetwork(db),
    goOnline: () => enableNetwork(db),
    retryGuestHandoff,
    resolveGuestConflict,
    hasUnsyncedWrites,
    addEntry: store.addEntry,
    updateEntry: store.updateEntry,
    removeEntry: store.removeEntry,
    addWallet: store.addWallet,
    updateWallet: store.updateWallet,
    archiveWallet: store.archiveWallet,
    unarchiveWallet: store.unarchiveWallet,
    deleteWallet: store.deleteWallet,
    getWalletDeletionPlan: store.getWalletDeletionPlan,
    setDefaultWallet: store.setDefaultWallet,
    importJSON: store.importJSON,
    clearAll: store.clearAll,
    exportJSON: store.exportJSON,
    resetToGuestWorkspace: store.resetToGuestWorkspace,
    runR1MigrationNow: () => syncR1Migration(currentUid, authEpoch),
    rescueV2QueuesNow: () => rescueV2QueuesForUid(currentUid, authEpoch),
    async runIsolatedRawOps(ops) {
      if (!currentUid) throw new Error('Not signed in');
      return runIsolatedAndReport(currentUid, ops);
    },
    async rawWriteTx(id, op, rawDoc) {
      if (!currentUid) throw new Error('Not signed in');
      return runIsolatedAndReport(currentUid, [{ kind: 'tx', op, id, raw: rawDoc, data: rawDoc }]);
    },
    getSyncState,
    getStoreState: store.getState,
    clearRejectedItems,
    clearTestLocalBuffers() {
      inflightOps = [];
      bootQueue = [];
      syncState.rejectedItems = [];
      r1SourceIds = new Set();
      migratedR1Ids = new Set();
      r1MigrationChecked = false;
      localStorage.removeItem(INFLIGHT_KEY);
      localStorage.removeItem(REJECTED_KEY);
      localStorage.removeItem(PENDING_BACKUP_KEY);
      localStorage.removeItem(LEGACY_V2_INFLIGHT_KEY);
      localStorage.removeItem(LEGACY_V2_REJECTED_KEY);
      localStorage.removeItem(LEGACY_V2_BACKUP_KEY);
    },
    getInflightOps: () => [...inflightOps],
    getLastHandoffError: () => lastHandoffError,
    async fetchServerTransactions(uid) {
      const snap = await getDocsFromServer(collection(db, 'users', uid, 'ledger'));
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    },
    async fetchServerLedger(uid) {
      const snap = await getDocsFromServer(collection(db, 'users', uid, 'ledger'));
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    },
    async fetchServerWallets(uid) {
      const snap = await getDocsFromServer(collection(db, 'users', uid, 'wallets'));
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    },
    async fetchServerProfile(uid) {
      const snap = await getDocFromServer(doc(db, 'users', uid));
      return snap.exists() ? snap.data() : null;
    },
    async fetchServerMigratedR1(uid) {
      const snap = await getDocsFromServer(collection(db, 'users', uid, 'migrated_r1'));
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    },
    async fetchServerR1Transactions(uid) {
      const snap = await getDocsFromServer(collection(db, 'users', uid, 'transactions'));
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    },
  };
}

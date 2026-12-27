import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  writeBatch,
  onSnapshot,
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import * as store from './store.js';

const SYNC_UID_KEY = 'xu.sync.uid';
const BATCH_LIMIT = 400;

const listeners = new Set();
const syncState = {
  configured: Boolean(firebaseConfig?.apiKey && firebaseConfig?.projectId),
  ready: false,
  user: null,
  status: 'signed_out', // 'signed_out' | 'syncing' | 'synced' | 'offline' | 'error'
  error: '',
};

let app = null;
let auth = null;
let db = null;
let currentUid = null;
let unsubProfile = null;
let unsubEntries = null;
let authEpoch = 0;

function notify() {
  listeners.forEach(fn => {
    try { fn({ ...syncState }); } catch (err) { console.error('[xu] sync listener', err); }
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

export const getSyncState = () => ({ ...syncState });

function entryPayload(e) {
  return {
    amount: Math.round(Number(e.amount)),
    cat: String(e.cat || 'other'),
    note: String(e.note || '').slice(0, 60),
    ts: Number(e.ts),
    updatedAt: Number.isFinite(Number(e.updatedAt)) && Number(e.updatedAt) > 0 ? Math.round(Number(e.updatedAt)) : Date.now(),
  };
}

function detachListeners() {
  if (unsubProfile) { unsubProfile(); unsubProfile = null; }
  if (unsubEntries) { unsubEntries(); unsubEntries = null; }
}

function handleSyncError(err) {
  console.error('[xu] firestore sync error', err);
  if (!navigator.onLine) {
    setStatus('offline');
    return;
  }
  const msg = err?.code === 'permission-denied'
    ? 'Không có quyền truy cập dữ liệu đám mây'
    : 'Lỗi kết nối đồng bộ';
  setStatus('error', msg);
}

async function commitBatches(ops) {
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + BATCH_LIMIT)) {
      if (op.type === 'set') batch.set(op.ref, op.data);
      else if (op.type === 'delete') batch.delete(op.ref);
    }
    await batch.commit();
  }
}

async function mergeAndSubscribe(user, epoch) {
  const uid = user.uid;
  const profileRef = doc(db, 'users', uid);
  const entriesCol = collection(db, 'users', uid, 'entries');
  const lastUid = localStorage.getItem(SYNC_UID_KEY);

  try {
    const [profileSnap, entriesSnap] = await Promise.all([
      getDoc(profileRef),
      getDocs(entriesCol),
    ]);
    if (epoch !== authEpoch) return;

    const shouldMergeLocal = !lastUid || lastUid === uid;
    if (shouldMergeLocal) {
      const remoteIds = new Set(entriesSnap.docs.map(d => d.id));
      const ops = [];
      for (const e of store.getEntries()) {
        if (!remoteIds.has(e.id)) {
          ops.push({ type: 'set', ref: doc(entriesCol, e.id), data: entryPayload(e) });
        }
      }
      const remoteBudget = profileSnap.exists() ? (Number(profileSnap.data()?.budget) || 0) : 0;
      const localBudget = store.getState().budget;
      if (!profileSnap.exists() || (remoteBudget === 0 && localBudget > 0)) {
        ops.push({ type: 'set', ref: profileRef, data: { budget: localBudget, updatedAt: Date.now() } });
      }
      if (ops.length) await commitBatches(ops);
    }
    localStorage.setItem(SYNC_UID_KEY, uid);
  } catch (err) {
    if (epoch !== authEpoch) return;
    console.warn('[xu] initial sync deferred (offline?)', err);
    if (!navigator.onLine) setStatus('offline');
  }

  if (epoch !== authEpoch) return;

  unsubProfile = onSnapshot(
    profileRef,
    snap => {
      if (snap.exists()) store.applyRemoteBudget(snap.data().budget);
    },
    handleSyncError,
  );

  unsubEntries = onSnapshot(
    entriesCol,
    { includeMetadataChanges: true },
    snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      store.applyRemoteEntries(list);
      if (!navigator.onLine) setStatus('offline');
      else if (snap.metadata.hasPendingWrites) setStatus('syncing');
      else setStatus('synced');
    },
    handleSyncError,
  );
}

function handleAuthChange(user) {
  authEpoch++;
  const epoch = authEpoch;
  detachListeners();

  if (!user) {
    currentUid = null;
    setState({ ready: true, user: null, status: 'signed_out', error: '' });
    return;
  }

  currentUid = user.uid;
  setState({
    ready: true,
    user: {
      uid: user.uid,
      name: user.displayName || 'Người dùng',
      email: user.email || '',
      photo: user.photoURL || '',
    },
    status: navigator.onLine ? 'syncing' : 'offline',
    error: '',
  });
  mergeAndSubscribe(user, epoch);
}

async function handleLocalMutation(evt) {
  if (!currentUid || !db || !evt) return;
  const uid = currentUid;
  const profileRef = doc(db, 'users', uid);
  const entriesCol = collection(db, 'users', uid, 'entries');

  try {
    if (evt.type === 'upsert' && evt.entry) {
      await setDoc(doc(entriesCol, evt.entry.id), entryPayload(evt.entry));
    } else if (evt.type === 'delete' && evt.id) {
      await deleteDoc(doc(entriesCol, evt.id));
    } else if (evt.type === 'budget') {
      await setDoc(profileRef, { budget: Math.max(0, Math.round(Number(evt.budget) || 0)), updatedAt: Date.now() });
    } else if (evt.type === 'upsertMany') {
      const ops = (evt.entries || []).map(e => ({ type: 'set', ref: doc(entriesCol, e.id), data: entryPayload(e) }));
      if (typeof evt.budget === 'number') {
        ops.push({ type: 'set', ref: profileRef, data: { budget: Math.max(0, Math.round(evt.budget)), updatedAt: Date.now() } });
      }
      if (ops.length) await commitBatches(ops);
    } else if (evt.type === 'clearEntries') {
      const snap = await getDocs(entriesCol);
      const ops = snap.docs.map(d => ({ type: 'delete', ref: d.ref }));
      if (ops.length) await commitBatches(ops);
    } else if (evt.type === 'replaceAll') {
      const snap = await getDocs(entriesCol);
      const keepIds = new Set((evt.entries || []).map(e => e.id));
      const ops = [];
      for (const d of snap.docs) {
        if (!keepIds.has(d.id)) ops.push({ type: 'delete', ref: d.ref });
      }
      for (const e of evt.entries || []) {
        ops.push({ type: 'set', ref: doc(entriesCol, e.id), data: entryPayload(e) });
      }
      ops.push({ type: 'set', ref: profileRef, data: { budget: Math.max(0, Math.round(Number(evt.budget) || 0)), updatedAt: Date.now() } });
      if (ops.length) await commitBatches(ops);
    }
  } catch (err) {
    handleSyncError(err);
  }
}

export function initSync() {
  if (!syncState.configured) {
    setState({ ready: true });
    return;
  }
  try {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    try {
      db = initializeFirestore(app, {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      });
    } catch (err) {
      console.warn('[xu] persistent cache unavailable, falling back', err);
      db = getFirestore(app);
    }
    store.setSyncHandler(handleLocalMutation);

    window.addEventListener('online', () => {
      if (currentUid) setStatus('syncing');
    });
    window.addEventListener('offline', () => {
      if (currentUid) setStatus('offline');
    });

    onAuthStateChanged(auth, handleAuthChange);
  } catch (err) {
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

export async function signOutGoogle() {
  if (!auth) return;
  detachListeners();
  currentUid = null;
  await signOut(auth);
}

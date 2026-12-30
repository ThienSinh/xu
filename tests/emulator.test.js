import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { runIsolatedOps } from '../js/domain/ledger.js';

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-xu-test';
const AUTH_BASE = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const FS_BASE = `http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

async function createUser(email, password) {
  const res = await fetch(`${AUTH_BASE}/accounts:signUp?key=fake-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Auth signup failed: ${JSON.stringify(data)}`);
  return { uid: data.localId, token: data.idToken };
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null) fields[k] = { nullValue: null };
    else if (typeof v === 'boolean') fields[k] = { booleanValue: v };
    else if (typeof v === 'number' && Number.isInteger(v)) fields[k] = { integerValue: String(v) };
    else if (typeof v === 'number') fields[k] = { doubleValue: v };
    else if (typeof v === 'string') fields[k] = { stringValue: v };
  }
  return { fields };
}

async function fsRequest(method, path, token, body = null, query = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const url = `${FS_BASE}/${path}${query}`;
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, data };
}

function validTx(overrides = {}) {
  const now = Date.now();
  return {
    schemaVersion: 3,
    type: 'expense',
    amount: 30000,
    walletId: 'cash',
    toWalletId: null,
    cat: 'food',
    note: 'Phở',
    ts: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

let alice;
let bob;

describe('Firebase Emulator — Firestore v3 Rules & Wave 2 Invariants', () => {
  before(async () => {
    alice = await createUser(`alice_${Date.now()}@xu.local`, 'pass123456');
    bob = await createUser(`bob_${Date.now()}@xu.local`, 'pass123456');
  });

  it('blocks unauthenticated and cross-user reads/writes on ledger/ (403)', async () => {
    const r1 = await fsRequest('GET', `users/${alice.uid}`, null);
    assert.equal(r1.status, 403);

    const tx = validTx();
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/ledger/tx-auth`, alice.token, toFirestoreFields(tx))).status, 200);
    assert.equal((await fsRequest('GET', `users/${alice.uid}/ledger/tx-auth`, bob.token)).status, 403);
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/ledger/tx-auth`, bob.token, toFirestoreFields(validTx({ amount: 999 })))).status, 403);
  });

  it('blocks legacy entries/ completely and blocks all writes to r1 transactions/ (403)', async () => {
    const legacy = { amount: 25000, cat: 'food', note: 'old', ts: Date.now(), updatedAt: Date.now() };
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/entries/old1`, alice.token, toFirestoreFields(legacy))).status, 403);
    assert.equal((await fsRequest('GET', `users/${alice.uid}/entries/old1`, alice.token)).status, 403);

    // Seed an r1 transaction via admin owner token
    const r1Tx = { ...validTx({ schemaVersion: 2 }) };
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-r1-ro`, 'owner', toFirestoreFields(r1Tx))).status, 200);

    // User CAN read r1 transactions for migration, CANNOT write/update/delete them
    assert.equal((await fsRequest('GET', `users/${alice.uid}/transactions/tx-r1-ro`, alice.token)).status, 200);
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-r1-ro`, alice.token, toFirestoreFields({ ...r1Tx, amount: 99999 }))).status, 403);
    assert.equal((await fsRequest('DELETE', `users/${alice.uid}/transactions/tx-r1-ro`, alice.token)).status, 403);
  });

  it('Upgrades v1 profile (no schemaVersion) cleanly to v3 and blocks downgrade 3→2 (Requirement #2)', async () => {
    const legacyUser = await createUser(`v1prof_${Date.now()}@xu.local`, 'pass123456');
    const t1 = 1798342261987;
    // Seed exact v1 profile doc without schemaVersion
    assert.equal((await fsRequest('PATCH', `users/${legacyUser.uid}`, 'owner', toFirestoreFields({ budget: 8000000, updatedAt: t1 }))).status, 200);

    // Stale v1 client cannot overwrite v1 profile
    assert.equal((await fsRequest('PATCH', `users/${legacyUser.uid}`, legacyUser.token, toFirestoreFields({ budget: 5000000, updatedAt: t1 + 100 }))).status, 403);

    // Wave 2 (schemaVersion 3) upgrades v1 profile preserving budget
    const v3Profile = { schemaVersion: 3, minClientSchema: 3, budget: 8000000, defaultWalletId: 'cash', updatedAt: t1 + 500 };
    assert.equal((await fsRequest('PATCH', `users/${legacyUser.uid}`, legacyUser.token, toFirestoreFields(v3Profile))).status, 200);

    // Downgrade 3 → 2 or stale updatedAt MUST be blocked (403)
    assert.equal((await fsRequest('PATCH', `users/${legacyUser.uid}`, legacyUser.token, toFirestoreFields({ ...v3Profile, schemaVersion: 2, minClientSchema: 2, updatedAt: t1 + 600 }))).status, 403);
    assert.equal((await fsRequest('PATCH', `users/${legacyUser.uid}`, legacyUser.token, toFirestoreFields({ ...v3Profile, updatedAt: t1 + 400 }))).status, 403);
  });

  it('blocks stale r1 (schemaVersion: 2) writes on users, wallets, transactions, and ledger (Requirement #1)', async () => {
    const now = 1800000015000;
    const w3 = { schemaVersion: 3, name: 'Tiền mặt', icon: 'cash', color: '#34D399', initialBalance: 0, archived: false, order: 0, createdAt: now, updatedAt: now };
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/wallets/cash`, alice.token, toFirestoreFields(w3))).status, 200);

    // r1 wallet write (schemaVersion: 2) blocked
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/wallets/cash`, alice.token, toFirestoreFields({ ...w3, schemaVersion: 2, updatedAt: now + 100 }))).status, 403);
    // r1 ledger write (schemaVersion: 2) blocked
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/ledger/tx-r1-bad`, alice.token, toFirestoreFields(validTx({ schemaVersion: 2 })))).status, 403);
    // r1 transactions write blocked
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-r1-bad`, alice.token, toFirestoreFields(validTx({ schemaVersion: 2 })))).status, 403);
  });

  it('enforces archive-only wallets (DELETE blocked 403) and permanent migrated_r1 receipts', async () => {
    const now = 1800000018000;
    const w = { schemaVersion: 3, name: 'MoMo', icon: 'ewallet', color: '#FF5CAA', initialBalance: 0, archived: false, order: 1, createdAt: now, updatedAt: now };
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/wallets/momo`, alice.token, toFirestoreFields(w))).status, 200);
    // Hard DELETE forbidden
    assert.equal((await fsRequest('DELETE', `users/${alice.uid}/wallets/momo`, alice.token)).status, 403);
    // Archive allowed
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/wallets/momo`, alice.token, toFirestoreFields({ ...w, archived: true, updatedAt: now + 50 }))).status, 200);
    // Unarchive allowed
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/wallets/momo`, alice.token, toFirestoreFields({ ...w, archived: false, updatedAt: now + 100 }))).status, 200);

    // migrated_r1 receipts: create allowed, monotonic update allowed, DELETE forbidden
    const rec = { schemaVersion: 3, migratedAt: now, sourceUpdatedAt: now };
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/migrated_r1/tx-m1`, alice.token, toFirestoreFields(rec))).status, 200);
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/migrated_r1/tx-m1`, alice.token, toFirestoreFields({ schemaVersion: 3, migratedAt: now + 10, sourceUpdatedAt: now - 5 }))).status, 403);
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/migrated_r1/tx-m1`, alice.token, toFirestoreFields({ schemaVersion: 3, migratedAt: now + 10, sourceUpdatedAt: now + 50 }))).status, 200);
    assert.equal((await fsRequest('DELETE', `users/${alice.uid}/migrated_r1/tx-m1`, alice.token)).status, 403);
  });

  it('validates income categories, removed coffee, and transfer constraints on ledger/', async () => {
    const inc = validTx({ type: 'income', cat: 'salary', amount: 15000000, toWalletId: null });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/ledger/tx-inc`, alice.token, toFirestoreFields(inc))).status, 200);
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/ledger/tx-badcat`, alice.token, toFirestoreFields(validTx({ type: 'income', cat: 'food' })))).status, 403);
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/ledger/tx-coffee`, alice.token, toFirestoreFields(validTx({ type: 'expense', cat: 'coffee' })))).status, 403);
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/ledger/tx-tr-bad`, alice.token, toFirestoreFields(validTx({ type: 'transfer', cat: 'transfer', walletId: 'cash', toWalletId: 'cash' })))).status, 403);
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/ledger/tx-tr-ok`, alice.token, toFirestoreFields(validTx({ type: 'transfer', cat: 'transfer', walletId: 'cash', toWalletId: 'bank' })))).status, 200);
  });

  it('Condition 1 & 2: deleted doc does not resurrect on offline updateDoc; 1 rejected op does not block batch', async () => {
    const now = 1800000025000;
    const orig = validTx({ createdAt: now, updatedAt: now, ts: now, amount: 30000 });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/ledger/tx-cond1`, alice.token, toFirestoreFields(orig))).status, 200);
    assert.equal((await fsRequest('DELETE', `users/${alice.uid}/ledger/tx-cond1`, alice.token)).status, 200);

    const replay = await fsRequest(
      'PATCH',
      `users/${alice.uid}/ledger/tx-cond1`,
      alice.token,
      toFirestoreFields(validTx({ createdAt: now, updatedAt: now + 5000, ts: now, amount: 55000 })),
      '?currentDocument.exists=true',
    );
    assert.ok(replay.status === 404 || replay.status === 403 || replay.status === 400);
    assert.equal((await fsRequest('GET', `users/${alice.uid}/ledger/tx-cond1`, alice.token)).status, 404);

    const ops = [
      { id: 'iso-1', doc: validTx({ amount: 11000 }) },
      { id: 'iso-bad', doc: validTx({ amount: -100, cat: 'coffee' }) },
      { id: 'iso-3', doc: validTx({ amount: 33000 }) },
    ];
    const res = await runIsolatedOps(ops, async op => {
      const r = await fsRequest('PATCH', `users/${alice.uid}/ledger/${op.id}`, alice.token, toFirestoreFields(op.doc));
      if (r.status >= 400) throw Object.assign(new Error(`HTTP ${r.status}`), { code: 'permission-denied' });
      return { ok: true };
    }, 3);
    assert.equal(res.succeeded.length, 2);
    assert.equal(res.rejected.length, 1);
    assert.equal(res.rejected[0].op.id, 'iso-bad');
  });
});

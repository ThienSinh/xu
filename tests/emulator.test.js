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
    schemaVersion: 2,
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

describe('Firebase Emulator — Firestore v2 Rules & Sync Invariants', () => {
  before(async () => {
    alice = await createUser(`alice_${Date.now()}@xu.local`, 'pass123456');
    bob = await createUser(`bob_${Date.now()}@xu.local`, 'pass123456');
  });

  it('blocks unauthenticated and cross-user reads/writes (403)', async () => {
    const r1 = await fsRequest('GET', `users/${alice.uid}`, null);
    assert.equal(r1.status, 403);

    const tx = validTx();
    const c = await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-auth`, alice.token, toFirestoreFields(tx));
    assert.equal(c.status, 200);

    const crossRead = await fsRequest('GET', `users/${alice.uid}/transactions/tx-auth`, bob.token);
    assert.equal(crossRead.status, 403);

    const crossWrite = await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-auth`, bob.token, toFirestoreFields(validTx({ amount: 999 })));
    assert.equal(crossWrite.status, 403);
  });

  it('blocks legacy users/{uid}/entries/{id} completely (403)', async () => {
    const legacy = { amount: 25000, cat: 'food', note: 'old', ts: Date.now(), updatedAt: Date.now() };
    const w = await fsRequest('PATCH', `users/${alice.uid}/entries/old1`, alice.token, toFirestoreFields(legacy));
    assert.equal(w.status, 403);

    const r = await fsRequest('GET', `users/${alice.uid}/entries/old1`, alice.token);
    assert.equal(r.status, 403);
  });

  it('blocks v1-style payloads missing type/walletId/schemaVersion (403)', async () => {
    const missingFields = { amount: 25000, cat: 'food', note: 'v1', ts: Date.now(), updatedAt: Date.now() };
    const r = await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-v1`, alice.token, toFirestoreFields(missingFields));
    assert.equal(r.status, 403);

    const badProfile = { budget: 10000000, updatedAt: Date.now() };
    const rp = await fsRequest('PATCH', `users/${alice.uid}`, alice.token, toFirestoreFields(badProfile));
    assert.equal(rp.status, 403);
  });

  it('blocks schemaVersion downgrade and stale updatedAt on update (403)', async () => {
    const now = 1800000010000;
    const base = validTx({ createdAt: now, updatedAt: now, ts: now });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-mono`, alice.token, toFirestoreFields(base))).status, 200);

    const stale = validTx({ createdAt: now, updatedAt: now - 5000, ts: now, amount: 45000 });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-mono`, alice.token, toFirestoreFields(stale))).status, 403);

    const badCreatedAt = validTx({ createdAt: now + 10, updatedAt: now + 20, ts: now });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-mono`, alice.token, toFirestoreFields(badCreatedAt))).status, 403);

    const downgrade = validTx({ schemaVersion: 1, createdAt: now, updatedAt: now + 30, ts: now });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-mono`, alice.token, toFirestoreFields(downgrade))).status, 403);
  });

  it('validates wallets, income categories, and transfers strictly', async () => {
    const now = Date.now();
    const w = { schemaVersion: 2, name: 'Tiền mặt', icon: 'cash', color: '#34D399', initialBalance: 1000000, archived: false, order: 0, createdAt: now, updatedAt: now };
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/wallets/cash`, alice.token, toFirestoreFields(w))).status, 200);

    const inc = validTx({ type: 'income', cat: 'salary', amount: 10000000, toWalletId: null });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-inc`, alice.token, toFirestoreFields(inc))).status, 200);

    const badCat = validTx({ type: 'income', cat: 'food' });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-badcat`, alice.token, toFirestoreFields(badCat))).status, 403);

    const badCoffee = validTx({ type: 'expense', cat: 'coffee' });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-coffee`, alice.token, toFirestoreFields(badCoffee))).status, 403);

    const sameWalletTransfer = validTx({ type: 'transfer', cat: 'transfer', walletId: 'cash', toWalletId: 'cash' });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-tr-bad`, alice.token, toFirestoreFields(sameWalletTransfer))).status, 403);

    const validTransfer = validTx({ type: 'transfer', cat: 'transfer', walletId: 'cash', toWalletId: 'bank' });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-tr-ok`, alice.token, toFirestoreFields(validTransfer))).status, 200);
  });

  it('Condition 1: deleted tx on Device A does NOT resurrect when Device B replays offline updateDoc', async () => {
    const now = 1800000020000;
    const orig = validTx({ createdAt: now, updatedAt: now, ts: now, amount: 30000 });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/tx-cond1`, alice.token, toFirestoreFields(orig))).status, 200);

    // Device A deletes tx-cond1
    assert.equal((await fsRequest('DELETE', `users/${alice.uid}/transactions/tx-cond1`, alice.token)).status, 200);

    // Device B replays updateDoc (wire precondition currentDocument.exists=true)
    const offlineEdit = validTx({ createdAt: now, updatedAt: now + 5000, ts: now, amount: 55000 });
    const replay = await fsRequest(
      'PATCH',
      `users/${alice.uid}/transactions/tx-cond1`,
      alice.token,
      toFirestoreFields(offlineEdit),
      '?currentDocument.exists=true',
    );
    // REST API returns 403/404 depending on Emulator vs prod evaluation order;
    // either way the write MUST be rejected and the doc MUST remain deleted (404).
    console.log('[Condition 1 REST replay]', replay.status, JSON.stringify(replay.data?.error?.status || replay.data));
    assert.ok(replay.status === 404 || replay.status === 403 || replay.status === 400, `Expected rejection, got ${replay.status}`);

    // Confirm document is still gone (zero resurrection)
    const check = await fsRequest('GET', `users/${alice.uid}/transactions/tx-cond1`, alice.token);
    assert.equal(check.status, 404);
  });

  it('Condition 2: one rules-rejected op does NOT block the other 4 ops in isolated runner', async () => {
    const ops = [
      { id: 'iso-1', doc: validTx({ amount: 11000 }) },
      { id: 'iso-2', doc: validTx({ amount: 22000 }) },
      { id: 'iso-bad', doc: validTx({ amount: -100, cat: 'coffee' }) },
      { id: 'iso-4', doc: validTx({ amount: 44000 }) },
      { id: 'iso-5', doc: validTx({ amount: 55000 }) },
    ];

    const res = await runIsolatedOps(ops, async op => {
      const r = await fsRequest('PATCH', `users/${alice.uid}/transactions/${op.id}`, alice.token, toFirestoreFields(op.doc));
      if (r.status >= 400) {
        const err = new Error(`HTTP ${r.status}`);
        err.code = r.status === 403 ? 'permission-denied' : 'error';
        throw err;
      }
      return { ok: true };
    }, 5);

    assert.equal(res.succeeded.length, 4);
    assert.equal(res.rejected.length, 1);
    assert.equal(res.rejected[0].op.id, 'iso-bad');
    assert.equal(res.rejected[0].error.code, 'permission-denied');

    // Verify all 4 valid docs truly persisted on Firestore Emulator
    for (const id of ['iso-1', 'iso-2', 'iso-4', 'iso-5']) {
      assert.equal((await fsRequest('GET', `users/${alice.uid}/transactions/${id}`, alice.token)).status, 200);
    }
    assert.equal((await fsRequest('GET', `users/${alice.uid}/transactions/iso-bad`, alice.token)).status, 404);
  });

  it('disambiguates 403 on update via server existence check (deleted vs rule violation)', async () => {
    const now = 1800000030000;
    const valid = validTx({ createdAt: now, updatedAt: now, ts: now, amount: 20000 });
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/dis-del`, alice.token, toFirestoreFields(valid))).status, 200);
    assert.equal((await fsRequest('PATCH', `users/${alice.uid}/transactions/dis-keep`, alice.token, toFirestoreFields(valid))).status, 200);
    assert.equal((await fsRequest('DELETE', `users/${alice.uid}/transactions/dis-del`, alice.token)).status, 200);

    const ops = [
      { id: 'dis-del', doc: validTx({ createdAt: now, updatedAt: now + 1000, ts: now, amount: 55000 }) },
      { id: 'dis-keep', doc: validTx({ createdAt: now, updatedAt: now + 1000, ts: now, cat: 'coffee' }) },
    ];

    const res = await runIsolatedOps(ops, async op => {
      const r = await fsRequest('PATCH', `users/${alice.uid}/transactions/${op.id}`, alice.token, toFirestoreFields(op.doc), '?currentDocument.exists=true');
      if (r.status === 403) {
        const check = await fsRequest('GET', `users/${alice.uid}/transactions/${op.id}`, alice.token);
        if (check.status === 404) return { skipped: true, reason: 'deleted-remotely' };
        const err = new Error('permission-denied');
        err.code = 'permission-denied';
        throw err;
      }
      if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
      return { ok: true };
    }, 5);

    assert.equal(res.skipped.length, 1);
    assert.equal(res.skipped[0].op.id, 'dis-del');
    assert.equal(res.skipped[0].reason, 'deleted-remotely');
    assert.equal(res.rejected.length, 1);
    assert.equal(res.rejected[0].op.id, 'dis-keep');
    assert.equal(res.rejected[0].error.code, 'permission-denied');
    assert.equal((await fsRequest('GET', `users/${alice.uid}/transactions/dis-del`, alice.token)).status, 404);
    assert.equal((await fsRequest('GET', `users/${alice.uid}/transactions/dis-keep`, alice.token)).status, 200);
  });
});

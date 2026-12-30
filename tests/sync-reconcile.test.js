import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  coalesceOps,
  runIsolatedOps,
  upsertInflightReceipt,
  reconcileInflightWithServer,
  extractSignedInV2UnsyncedOps,
  planR1CloudMigration,
} from '../js/domain/ledger.js';

describe('sync fault isolation & offline conflict invariants', () => {
  it('isolates a rule-rejected op so all other ops succeed unblocked (Condition 2)', async () => {
    const persisted = [];
    const ops = [
      { kind: 'tx', op: 'create', id: 'tx1', data: { amount: 10000 } },
      { kind: 'tx', op: 'create', id: 'tx2', data: { amount: 20000 } },
      { kind: 'tx', op: 'create', id: 'tx-bad', data: { amount: -500 } },
      { kind: 'tx', op: 'create', id: 'tx4', data: { amount: 40000 } },
      { kind: 'tx', op: 'create', id: 'tx5', data: { amount: 50000 } },
    ];

    const res = await runIsolatedOps(ops, async op => {
      if (op.data.amount <= 0) {
        const err = new Error('Permission denied');
        err.code = 'permission-denied';
        throw err;
      }
      persisted.push(op.id);
      return { ok: true };
    }, 2);

    assert.deepEqual(persisted, ['tx1', 'tx2', 'tx4', 'tx5']);
    assert.equal(res.succeeded.length, 4);
    assert.equal(res.rejected.length, 1);
    assert.equal(res.rejected[0].op.id, 'tx-bad');
    assert.equal(res.rejected[0].error.code, 'permission-denied');
  });

  it('treats updateDoc not-found as skipped rollback instead of error (Condition 1)', async () => {
    const cloud = new Map(); // tx1 already deleted on Device A
    const rolledBack = [];
    const ops = [
      { kind: 'tx', op: 'update', id: 'tx1', data: { amount: 55000 } },
      { kind: 'tx', op: 'create', id: 'tx2', data: { amount: 25000 } },
    ];

    const res = await runIsolatedOps(ops, async op => {
      if (op.op === 'update' && !cloud.has(op.id)) {
        rolledBack.push(op.id);
        return { skipped: true, reason: 'not-found' };
      }
      cloud.set(op.id, op.data);
      return { ok: true };
    }, 5);

    assert.equal(cloud.has('tx1'), false, 'Deleted tx must NOT resurrect on offline edit');
    assert.equal(cloud.has('tx2'), true);
    assert.deepEqual(rolledBack, ['tx1']);
    assert.equal(res.rejected.length, 0);
    assert.equal(res.skipped.length, 1);
    assert.equal(res.succeeded.length, 1);
  });

  it('preserves strict create/update/delete semantics across bootQueue coalescing (Condition 1)', () => {
    const seq = [
      { kind: 'tx', op: 'update', id: 'deleted-elsewhere', data: { amount: 1 } },
      { kind: 'tx', op: 'update', id: 'deleted-elsewhere', data: { amount: 2 } },
      { kind: 'tx', op: 'create', id: 'brand-new', data: { amount: 3 } },
      { kind: 'tx', op: 'update', id: 'brand-new', data: { amount: 4 } },
      { kind: 'tx', op: 'create', id: 'ephemeral', data: { amount: 5 } },
      { kind: 'tx', op: 'delete', id: 'ephemeral' },
    ];
    const out = coalesceOps(seq);
    assert.equal(out.length, 2);
    assert.equal(out[0].id, 'deleted-elsewhere');
    assert.equal(out[0].op, 'update'); // MUST remain update so server checks exists=true
    assert.equal(out[0].data.amount, 2);
    assert.equal(out[1].id, 'brand-new');
    assert.equal(out[1].op, 'create');
    assert.equal(out[1].data.amount, 4);
  });

  it('disambiguates 403 permission-denied on update: deleted doc rolls back, existing doc rejects (Conditions 1 & 2)', async () => {
    const cloud = new Map([['tx-exists', { amount: 10000 }]]);
    const rolledBack = [];

    const ops = [
      { kind: 'tx', op: 'update', id: 'tx-deleted', data: { amount: 55000 } },
      { kind: 'tx', op: 'update', id: 'tx-exists', data: { amount: -100 } },
    ];

    const res = await runIsolatedOps(ops, async op => {
      // Simulate Firestore rules returning permission-denied on both missing doc & invalid existing doc update
      const err = new Error('Missing or insufficient permissions.');
      err.code = 'permission-denied';
      if (!cloud.has(op.id)) {
        rolledBack.push(op.id);
        return { skipped: true, reason: 'deleted-remotely' };
      }
      throw err;
    }, 5);

    assert.deepEqual(rolledBack, ['tx-deleted']);
    assert.equal(cloud.has('tx-deleted'), false);
    assert.equal(res.skipped.length, 1);
    assert.equal(res.skipped[0].reason, 'deleted-remotely');
    assert.equal(res.rejected.length, 1);
    assert.equal(res.rejected[0].op.id, 'tx-exists');
    assert.equal(res.rejected[0].error.code, 'permission-denied');
  });

  it('coalesces inflight receipts across create/update/delete cleanly', () => {
    let list = [];
    list = upsertInflightReceipt(list, { uid: 'u1', kind: 'tx', id: 'a', op: 'create', amount: 10000, updatedAt: 10, sessionId: 's1' });
    list = upsertInflightReceipt(list, { uid: 'u1', kind: 'tx', id: 'a', op: 'update', amount: 25000, updatedAt: 20, sessionId: 's1' });
    assert.equal(list.length, 1);
    assert.equal(list[0].op, 'create');
    assert.equal(list[0].amount, 25000);

    // create + delete drops receipt completely
    list = upsertInflightReceipt(list, { uid: 'u1', kind: 'tx', id: 'a', op: 'delete', updatedAt: 30, sessionId: 's1' });
    assert.equal(list.length, 0);

    // update + update stays update
    list = upsertInflightReceipt(list, { uid: 'u1', kind: 'tx', id: 'b', op: 'update', amount: 30000, updatedAt: 40, sessionId: 's1' });
    list = upsertInflightReceipt(list, { uid: 'u1', kind: 'tx', id: 'b', op: 'update', amount: 45000, updatedAt: 50, sessionId: 's1' });
    assert.equal(list.length, 1);
    assert.equal(list[0].op, 'update');
    assert.equal(list[0].amount, 45000);

    // update + delete becomes delete
    list = upsertInflightReceipt(list, { uid: 'u1', kind: 'tx', id: 'b', op: 'delete', updatedAt: 60, sessionId: 's1' });
    assert.equal(list.length, 1);
    assert.equal(list[0].op, 'delete');
  });

  it('reconciles previous-session inflight receipts and confirms same-session ones', () => {
    const receipts = [
      { uid: 'u1', kind: 'tx', id: 'cur-sess', op: 'create', updatedAt: 100, sessionId: 's2' },
      { uid: 'u1', kind: 'tx', id: 'cur-sess-confirmed', op: 'create', updatedAt: 100, sessionId: 's2' },
      { uid: 'u2', kind: 'tx', id: 'other-uid', op: 'create', updatedAt: 100, sessionId: 's1' },
      { uid: 'u1', kind: 'wallet', id: 'other-kind', op: 'create', updatedAt: 100, sessionId: 's1' },
      { uid: 'u1', kind: 'tx', id: 'ok-create', op: 'create', updatedAt: 100, sessionId: 's1' },
      { uid: 'u1', kind: 'tx', id: 'bad-create', op: 'create', updatedAt: 100, sessionId: 's1' },
      { uid: 'u1', kind: 'tx', id: 'del-update', op: 'update', updatedAt: 200, sessionId: 's1' },
      { uid: 'u1', kind: 'tx', id: 'bad-update', op: 'update', updatedAt: 200, sessionId: 's1' },
      { uid: 'u1', kind: 'tx', id: 'ok-update', op: 'update', updatedAt: 200, sessionId: 's1' },
    ];
    const serverById = new Map([
      ['cur-sess-confirmed', { updatedAt: 100 }], // same-session already confirmed → cleared
      ['ok-create', { updatedAt: 100 }],
      ['bad-update', { updatedAt: 150 }], // server kept older version → rejected
      ['ok-update', { updatedAt: 200 }],  // server accepted update
    ]);

    const { remaining, rejected, deletedRemotely } = reconcileInflightWithServer(
      receipts,
      'u1',
      'tx',
      serverById,
      's2',
    );

    assert.deepEqual(remaining.map(r => r.id).sort(), ['cur-sess', 'other-kind', 'other-uid']);
    assert.deepEqual(rejected.map(r => r.id).sort(), ['bad-create', 'bad-update']);
    assert.deepEqual(deletedRemotely.map(r => r.id), ['del-update']);
  });

  it('Condition 1: signed-in xu.v2 rescue extracts ONLY explicit unsynced queues (never cached xu.v2 txs)', () => {
    const inflightV2 = [
      { uid: 'u1', kind: 'tx', id: 'off-create', op: 'create', data: { amount: 40000, cat: 'food', ts: 1000, createdAt: 1000, updatedAt: 1000 } },
      { uid: 'u1', kind: 'tx', id: 'off-update', op: 'update', data: { amount: 55000, cat: 'food', ts: 1000, createdAt: 1000, updatedAt: 2000 } },
      { uid: 'u2', kind: 'tx', id: 'other-user-op', op: 'create', data: { amount: 10000, cat: 'food', ts: 1000 } },
    ];
    const rejectedV2 = [
      { id: 'r1-locked-valid', kind: 'tx', op: 'create', code: 'permission-denied', data: { amount: 25000, cat: 'move', ts: 1500, createdAt: 1500, updatedAt: 1500 } },
      { id: 'corrupt-invalid', kind: 'tx', op: 'create', code: 'permission-denied', data: { amount: -500, cat: 'food', ts: 1500 } },
    ];
    const pendingBackupsV2 = {
      u1: {
        transactions: [
          { id: 'deleted-elsewhere-cached', amount: 99000, cat: 'shop', ts: 1000 }, // NOT in inflightIds → MUST NOT rescue!
          { id: 'off-create', amount: 40000, cat: 'food', ts: 1000 },
        ],
      },
    };
    const { ops, rescuedRejectedIds } = extractSignedInV2UnsyncedOps('u1', inflightV2, rejectedV2, pendingBackupsV2);
    assert.deepEqual(ops.map(o => `${o.op}:${o.id}`).sort(), ['create:off-create', 'create:r1-locked-valid', 'update:off-update']);
    assert.deepEqual(rescuedRejectedIds, ['r1-locked-valid']);
  });

  it('Condition 2: planR1CloudMigration is idempotent, never resurrects deleted r1 items, and captures rollback writes', () => {
    const r1Docs = [
      { id: 'r1-keep', amount: 30000, cat: 'food', ts: 1000, createdAt: 1000, updatedAt: 1000 },
      { id: 'r1-deleted-in-r2', amount: 50000, cat: 'shop', ts: 1000, createdAt: 1000, updatedAt: 1000 },
      { id: 'r1-new-in-rollback', amount: 70000, cat: 'move', ts: 2000, createdAt: 2000, updatedAt: 2000 },
      { id: 'r1-edited-in-rollback', amount: 85000, cat: 'bill', ts: 1000, createdAt: 1000, updatedAt: 3000 },
      { id: 'r1-del-then-edit-rollback', amount: 95000, cat: 'fun', ts: 1000, createdAt: 1000, updatedAt: 4000 },
    ];
    const receipts = new Map([
      ['r1-keep', { schemaVersion: 3, migratedAt: 1500, sourceUpdatedAt: 1000 }],
      ['r1-deleted-in-r2', { schemaVersion: 3, migratedAt: 1500, sourceUpdatedAt: 1000 }],
      ['r1-edited-in-rollback', { schemaVersion: 3, migratedAt: 1500, sourceUpdatedAt: 1000 }],
      ['r1-del-then-edit-rollback', { schemaVersion: 3, migratedAt: 1500, sourceUpdatedAt: 1000 }],
    ]);
    const ledger = new Map([
      ['r1-keep', { id: 'r1-keep', updatedAt: 1000, createdAt: 1000 }],
      ['r1-edited-in-rollback', { id: 'r1-edited-in-rollback', updatedAt: 1200, createdAt: 1000 }],
      // r1-deleted-in-r2 and r1-del-then-edit-rollback are NOT in ledger (deleted in r2)
    ]);

    const actions = planR1CloudMigration(r1Docs, receipts, ledger, 5000);
    const byId = Object.fromEntries(actions.map(a => [a.id, a.type]));
    assert.equal(byId['r1-keep'], undefined); // already migrated → skip
    assert.equal(byId['r1-deleted-in-r2'], undefined); // tombstone receipt prevents resurrection
    assert.equal(byId['r1-new-in-rollback'], 'create_with_receipt'); // captured!
    assert.equal(byId['r1-edited-in-rollback'], 'update_with_receipt'); // updated safely!
    assert.equal(byId['r1-del-then-edit-rollback'], 'receipt_only'); // NOT resurrected!
  });

  it('rescues stuck f74fdeb delete ops (code: error TypeError) while ignoring invalid create errors', () => {
    const rejectedV2 = [
      {
        id: 'stuck-del-1',
        kind: 'tx',
        op: 'delete',
        code: 'error',
        reason: "Cannot read properties of undefined (reading 'type')",
        at: 2000,
        data: null,
      },
      {
        id: 'invalid-create-err',
        kind: 'tx',
        op: 'create',
        code: 'error',
        reason: 'network blip',
        at: 2100,
        data: { amount: 15000, cat: 'food', ts: 1000 },
      },
    ];
    const { ops, rescuedRejectedIds } = extractSignedInV2UnsyncedOps('u1', [], rejectedV2, {});
    assert.equal(ops.length, 1);
    assert.equal(ops[0].id, 'stuck-del-1');
    assert.equal(ops[0].op, 'delete');
    assert.equal(ops[0].rejectedAt, 2000);
    assert.deepEqual(rescuedRejectedIds, ['stuck-del-1']);
  });
});

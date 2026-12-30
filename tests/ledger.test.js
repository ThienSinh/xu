import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  makeDefaultWallet,
  newId,
  nextTimestamp,
  normalizeWallet,
  normalizeTransaction,
  toProfileDoc,
  toWalletDoc,
  toTransactionDoc,
  coalesceOps,
  isDuplicateSubmission,
  computeWalletBalances,
  countWalletTransactions,
} from '../js/domain/ledger.js';

describe('ledger domain core', () => {
  it('generates unique valid IDs <= 40 chars', () => {
    const a = newId();
    const b = newId();
    assert.notEqual(a, b);
    assert.ok(a.length >= 1 && a.length <= 40);
  });

  it('computes monotonic Lamport timestamps even with backwards clock skew', () => {
    const remoteTs = 1800000005000;
    const skewedLocalClock = 1800000001000;
    assert.equal(nextTimestamp(remoteTs, skewedLocalClock), 1800000005001);
    assert.equal(nextTimestamp(1000, 2000), 2000);
  });

  it('normalizes wallets and rejects invalid wallet payloads', () => {
    assert.equal(normalizeWallet(null), null);
    assert.equal(normalizeWallet({ name: '   ' }), null);
    const w = normalizeWallet({
      id: 'vcb',
      name: 'Vietcombank',
      icon: 'bank',
      color: '#3B82F6',
      initialBalance: -500000,
      archived: false,
      order: 2,
      createdAt: 1000,
      updatedAt: 2000,
    });
    assert.deepEqual(w, {
      id: 'vcb',
      schemaVersion: SCHEMA_VERSION,
      name: 'Vietcombank',
      icon: 'bank',
      color: '#3B82F6',
      initialBalance: -500000,
      archived: false,
      order: 2,
      createdAt: 1000,
      updatedAt: 2000,
    });
    const doc = toWalletDoc(w);
    assert.equal('id' in doc, false);
    assert.equal(Object.keys(doc).length, 9);
  });

  it('normalizes expense, income, and transfer transactions matching v2 rules', () => {
    const exp = normalizeTransaction({ id: 't1', amount: 35000, cat: 'coffee', note: '  phở  ', ts: 5000 });
    assert.equal(exp.type, 'expense');
    assert.equal(exp.walletId, 'cash');
    assert.equal(exp.toWalletId, null);
    assert.equal(exp.cat, 'other'); // removed coffee category maps safely to other
    assert.equal(exp.note, 'phở');
    assert.equal(Object.keys(toTransactionDoc(exp)).length, 10);

    const inc = normalizeTransaction({ id: 't2', type: 'income', amount: 15000000, walletId: 'bank', cat: 'salary', ts: 6000 });
    assert.equal(inc.type, 'income');
    assert.equal(inc.toWalletId, null);
    assert.equal(inc.cat, 'salary');

    const badTransferSameWallet = normalizeTransaction({ id: 't3', type: 'transfer', amount: 500000, walletId: 'cash', toWalletId: 'cash', ts: 7000 });
    assert.equal(badTransferSameWallet, null);

    const badTransferNoDest = normalizeTransaction({ id: 't4', type: 'transfer', amount: 500000, walletId: 'cash', toWalletId: null, ts: 7000 });
    assert.equal(badTransferNoDest, null);

    const tr = normalizeTransaction({ id: 't5', type: 'transfer', amount: 500000, walletId: 'bank', toWalletId: 'cash', cat: 'food', ts: 7000 });
    assert.equal(tr.cat, 'transfer');
    assert.equal(tr.toWalletId, 'cash');

    assert.equal(normalizeTransaction({ amount: 0, ts: 5000 }), null);
    assert.equal(normalizeTransaction({ amount: -100, ts: 5000 }), null);
  });

  it('produces exact profile doc matching v2 schema', () => {
    const doc = toProfileDoc({ budget: 10000000, defaultWalletId: 'cash', minClientSchema: 2 });
    assert.deepEqual(Object.keys(doc).sort(), ['budget', 'defaultWalletId', 'minClientSchema', 'schemaVersion', 'updatedAt']);
    assert.equal(doc.schemaVersion, 2);
  });

  it('coalesceOps keeps update as update and never upgrades update to create (Condition 1)', () => {
    const out1 = coalesceOps([
      { kind: 'tx', op: 'update', id: 'a', data: { amount: 10 } },
      { kind: 'tx', op: 'update', id: 'a', data: { amount: 20 } },
    ]);
    assert.equal(out1.length, 1);
    assert.equal(out1[0].op, 'update');
    assert.equal(out1[0].data.amount, 20);

    const out2 = coalesceOps([
      { kind: 'tx', op: 'create', id: 'b', data: { amount: 10 } },
      { kind: 'tx', op: 'update', id: 'b', data: { amount: 30 } },
    ]);
    assert.equal(out2.length, 1);
    assert.equal(out2[0].op, 'create');
    assert.equal(out2[0].data.amount, 30);

    const out3 = coalesceOps([
      { kind: 'tx', op: 'create', id: 'c', data: { amount: 10 } },
      { kind: 'tx', op: 'delete', id: 'c' },
    ]);
    assert.equal(out3.length, 0);

    const out4 = coalesceOps([
      { kind: 'tx', op: 'update', id: 'd', data: { amount: 10 } },
      { kind: 'tx', op: 'delete', id: 'd' },
    ]);
    assert.equal(out4.length, 1);
    assert.equal(out4[0].op, 'delete');
  });

  it('detects accidental double-tap submissions within 350ms', () => {
    const base = { type: 'expense', amount: 35000, cat: 'food', walletId: 'cash', toWalletId: null, note: 'Phở', submittedAt: 1000 };
    assert.equal(isDuplicateSubmission(base, { ...base, submittedAt: 1200 }), true);
    assert.equal(isDuplicateSubmission(base, { ...base, submittedAt: 1400 }), false);
    assert.equal(isDuplicateSubmission(base, { ...base, amount: 40000, submittedAt: 1100 }), false);
  });

  it('computes derived wallet balances accurately including transfers and orphans', () => {
    const wallets = [
      { ...makeDefaultWallet(1000), initialBalance: 100000 },
      { id: 'bank', name: 'Bank', initialBalance: 1000000 },
    ];
    const txs = [
      { id: '1', type: 'income', amount: 5000000, walletId: 'bank', toWalletId: null },
      { id: '2', type: 'transfer', amount: 1000000, walletId: 'bank', toWalletId: 'cash' },
      { id: '3', type: 'expense', amount: 250000, walletId: 'cash', toWalletId: null },
      { id: '4', type: 'expense', amount: 50000, walletId: 'deleted_wallet', toWalletId: null },
    ];
    const balances = computeWalletBalances(wallets, txs);
    assert.equal(balances.bank, 5000000);
    assert.equal(balances.cash, 850000);
    assert.equal(balances.deleted_wallet, -50000);
    assert.equal(countWalletTransactions('cash', txs), 2);
    assert.equal(countWalletTransactions('bank', txs), 2);
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import type { DailyDisbursementRow, DailyReport } from '../types/domain.ts';
import {
  buildAssociationBalanceRows,
  getAssociationBalanceHistory,
  getAssociationBalancesForDate,
  parseBalanceInputValue,
} from './associationBalance.ts';

test('parseBalanceInputValue handles Arabic-Indic digits, decimals, empty, and rejects negatives/text', () => {
  assert.deepEqual(parseBalanceInputValue(''), { valid: true, value: null });
  assert.deepEqual(parseBalanceInputValue('   '), { valid: true, value: null });
  assert.deepEqual(parseBalanceInputValue('٢٥٠'), { valid: true, value: 250 });
  assert.deepEqual(parseBalanceInputValue('120.5'), { valid: true, value: 120.5 });
  assert.deepEqual(parseBalanceInputValue('0'), { valid: true, value: 0 });

  const neg = parseBalanceInputValue('-5');
  assert.equal(neg.valid, false);

  const bad = parseBalanceInputValue('abc');
  assert.equal(bad.valid, false);
});

test('buildAssociationBalanceRows preserves existing openingBalance and settlementQty on the same date', () => {
  const existing: DailyDisbursementRow[] = [
    {
      id: 'rep-gov-ismailia-2026-11-24_assoc-1_urea',
      reportId: 'rep-gov-ismailia-2026-11-24',
      governorateId: 'gov-ismailia',
      associationId: 'assoc-1',
      fertilizerCode: 'urea',
      openingBalance: 400,
      closingBalance: 350,
      settlementQty: 50,
      actualDisbursed: 50,
      variance: 0,
      varianceReason: 'مطابق',
      updatedAt: '2026-11-24T08:00:00Z',
    },
  ];

  const res = buildAssociationBalanceRows({
    governorateId: 'gov-ismailia',
    associationId: 'assoc-1',
    reportDate: '2026-11-24',
    balances: { urea: 320, nitrate: 145, sulfate: 0 },
    existingDisbursements: existing,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.rows.length, 3);
    assert.equal(res.rows[0].fertilizerCode, 'urea');
    assert.equal(res.rows[0].openingBalance, 400);
    assert.equal(res.rows[0].closingBalance, 320);
    assert.equal(res.rows[0].settlementQty, 50);
    assert.equal(res.rows[0].varianceReason, 'مطابق');

    assert.equal(res.rows[1].fertilizerCode, 'nitrate');
    assert.equal(res.rows[1].openingBalance, null);
    assert.equal(res.rows[1].closingBalance, 145);

    assert.equal(res.rows[2].fertilizerCode, 'sulfate');
    assert.equal(res.rows[2].closingBalance, 0);
  }
});

test('buildAssociationBalanceRows rejects all-empty input when no record exists on date and rejects negatives', () => {
  const emptyRes = buildAssociationBalanceRows({
    governorateId: 'gov-ismailia',
    associationId: 'assoc-1',
    reportDate: '2026-11-24',
    balances: { urea: null, nitrate: null, sulfate: null },
    existingDisbursements: [],
  });
  assert.equal(emptyRes.ok, false);

  const negRes = buildAssociationBalanceRows({
    governorateId: 'gov-ismailia',
    associationId: 'assoc-1',
    reportDate: '2026-11-24',
    balances: { urea: -10, nitrate: 100, sulfate: null },
    existingDisbursements: [],
  });
  assert.equal(negRes.ok, false);
});

test('getAssociationBalanceHistory and getAssociationBalancesForDate sort newest first and compute totals', () => {
  const reports: DailyReport[] = [
    {
      id: 'rep-gov-ismailia-2026-11-20',
      governorateId: 'gov-ismailia',
      reportDate: '2026-11-20',
      status: 'approved',
      createdByUid: 'u1',
      createdByName: 'Admin',
      centralSyncStatus: 'synced',
      createdAt: '2026-11-20T08:00:00Z',
      updatedAt: '2026-11-20T08:00:00Z',
    },
    {
      id: 'rep-gov-ismailia-2026-11-24',
      governorateId: 'gov-ismailia',
      reportDate: '2026-11-24',
      status: 'draft',
      createdByUid: 'u1',
      createdByName: 'Admin',
      centralSyncStatus: 'pending',
      createdAt: '2026-11-24T08:00:00Z',
      updatedAt: '2026-11-24T08:00:00Z',
    },
  ];

  const disbursements: DailyDisbursementRow[] = [
    {
      id: 'r1',
      reportId: 'rep-gov-ismailia-2026-11-20',
      governorateId: 'gov-ismailia',
      associationId: 'assoc-1',
      fertilizerCode: 'urea',
      openingBalance: null,
      closingBalance: 200,
      settlementQty: null,
      actualDisbursed: null,
      variance: null,
      varianceReason: '',
      updatedAt: '2026-11-20T08:00:00Z',
    },
    {
      id: 'r2',
      reportId: 'rep-gov-ismailia-2026-11-24',
      governorateId: 'gov-ismailia',
      associationId: 'assoc-1',
      fertilizerCode: 'urea',
      openingBalance: null,
      closingBalance: 320,
      settlementQty: null,
      actualDisbursed: null,
      variance: null,
      varianceReason: '',
      updatedAt: '2026-11-24T08:00:00Z',
    },
    {
      id: 'r3',
      reportId: 'rep-gov-ismailia-2026-11-24',
      governorateId: 'gov-ismailia',
      associationId: 'assoc-1',
      fertilizerCode: 'nitrate',
      openingBalance: null,
      closingBalance: 145,
      settlementQty: null,
      actualDisbursed: null,
      variance: null,
      varianceReason: '',
      updatedAt: '2026-11-24T08:00:00Z',
    },
  ];

  const history = getAssociationBalanceHistory({
    associationId: 'assoc-1',
    reports,
    disbursements,
  });

  assert.equal(history.length, 2);
  assert.equal(history[0].reportDate, '2026-11-24');
  assert.equal(history[0].urea, 320);
  assert.equal(history[0].nitrate, 145);
  assert.equal(history[0].sulfate, null);
  assert.equal(history[0].total, 465);
  assert.equal(history[1].reportDate, '2026-11-20');
  assert.equal(history[1].total, 200);

  const onDate = getAssociationBalancesForDate({
    governorateId: 'gov-ismailia',
    associationId: 'assoc-1',
    reportDate: '2026-11-24',
    disbursements,
  });
  assert.deepEqual(onDate, { urea: 320, nitrate: 145, sulfate: null, hasRecordOnDate: true });
});

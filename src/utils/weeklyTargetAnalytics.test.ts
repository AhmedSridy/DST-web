import test from 'node:test';
import assert from 'node:assert/strict';
import type { DailyDisbursementRow, DailyReport } from '../types/domain.ts';
import {
  computeWeeklyDisbursementVsTarget,
  getCurrentWeekDatesIso,
  sanitizeWeeklyTarget,
} from './weeklyTargetAnalytics.ts';

test('getCurrentWeekDatesIso returns Saturday-to-Friday 7-day Egyptian work week', () => {
  // 2026-12-01 is Tuesday -> Saturday is 2026-11-28, Friday is 2026-12-04
  const week = getCurrentWeekDatesIso('2026-12-01');
  assert.equal(week.length, 7);
  assert.equal(week[0], '2026-11-28');
  assert.equal(week[3], '2026-12-01');
  assert.equal(week[6], '2026-12-04');

  // Saturday itself starts on that same day
  const satWeek = getCurrentWeekDatesIso('2026-11-28');
  assert.equal(satWeek[0], '2026-11-28');
  assert.equal(satWeek[6], '2026-12-04');

  // Friday ends the week
  const friWeek = getCurrentWeekDatesIso('2026-12-04');
  assert.equal(friWeek[0], '2026-11-28');
  assert.equal(friWeek[6], '2026-12-04');
});

test('computeWeeklyDisbursementVsTarget aggregates current week disbursements vs targets and filters out prior weeks', () => {
  const reports: DailyReport[] = [
    {
      id: 'rep-gov-suez-2026-11-28',
      governorateId: 'gov-suez',
      reportDate: '2026-11-28',
      status: 'approved',
      createdByUid: 'u1',
      createdByName: 'م. أحمد',
      centralSyncStatus: 'synced',
      createdAt: '2026-11-28T09:00:00Z',
      updatedAt: '2026-11-28T09:00:00Z',
    },
    {
      id: 'rep-gov-suez-2026-12-01',
      governorateId: 'gov-suez',
      reportDate: '2026-12-01',
      status: 'draft',
      createdByUid: 'u1',
      createdByName: 'م. أحمد',
      centralSyncStatus: 'pending',
      createdAt: '2026-12-01T09:00:00Z',
      updatedAt: '2026-12-01T09:00:00Z',
    },
    {
      id: 'rep-gov-ismailia-2026-12-01',
      governorateId: 'gov-ismailia',
      reportDate: '2026-12-01',
      status: 'approved',
      createdByUid: 'u1',
      createdByName: 'م. أحمد',
      centralSyncStatus: 'synced',
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z',
    },
    {
      id: 'rep-gov-suez-2026-11-20',
      governorateId: 'gov-suez',
      reportDate: '2026-11-20', // Outside current week
      status: 'approved',
      createdByUid: 'u1',
      createdByName: 'م. أحمد',
      centralSyncStatus: 'synced',
      createdAt: '2026-11-20T09:00:00Z',
      updatedAt: '2026-11-20T09:00:00Z',
    },
  ];

  const disbursements: DailyDisbursementRow[] = [
    {
      id: 'd1',
      reportId: 'rep-gov-suez-2026-11-28',
      governorateId: 'gov-suez',
      associationId: 'a1',
      fertilizerCode: 'urea',
      openingBalance: 1000,
      closingBalance: 700,
      settlementQty: 300,
      actualDisbursed: 300,
      variance: 0,
      varianceReason: '',
      updatedAt: '2026-11-28T10:00:00Z',
    },
    {
      id: 'd2',
      reportId: 'rep-gov-suez-2026-12-01',
      governorateId: 'gov-suez',
      associationId: 'a1',
      fertilizerCode: 'nitrate',
      openingBalance: 500,
      closingBalance: 350,
      settlementQty: 150,
      actualDisbursed: 150,
      variance: 0,
      varianceReason: '',
      updatedAt: '2026-12-01T10:00:00Z',
    },
    {
      id: 'd3',
      reportId: 'rep-gov-ismailia-2026-12-01',
      governorateId: 'gov-ismailia',
      associationId: 'a2',
      fertilizerCode: 'sulfate',
      openingBalance: 200,
      closingBalance: 150,
      settlementQty: 50,
      actualDisbursed: 50,
      variance: 0,
      varianceReason: '',
      updatedAt: '2026-12-01T11:00:00Z',
    },
    {
      id: 'd-old',
      reportId: 'rep-gov-suez-2026-11-20',
      governorateId: 'gov-suez',
      associationId: 'a1',
      fertilizerCode: 'urea',
      openingBalance: 900,
      closingBalance: 400,
      settlementQty: 500,
      actualDisbursed: 500,
      variance: 0,
      varianceReason: '',
      updatedAt: '2026-11-20T10:00:00Z',
    },
  ];

  const allGovs = computeWeeklyDisbursementVsTarget({
    reports,
    disbursements,
    todayDate: '2026-12-01',
    weeklyTarget: { urea: 1000, nitrate: 600, sulfate: 400 },
  });

  assert.equal(allGovs.weekStartDate, '2026-11-28');
  assert.equal(allGovs.weekEndDate, '2026-12-04');
  assert.equal(allGovs.actualTotal, 500);
  assert.equal(allGovs.targetTotal, 2000);
  assert.equal(allGovs.remainingBags, 1500);
  assert.equal(allGovs.surplusBags, 0);
  assert.equal(allGovs.attainmentPct, 25);
  assert.equal(allGovs.daysElapsed, 4);
  assert.equal(allGovs.dailySeries.length, 7);
  assert.equal(allGovs.dailySeries[0].actualTotal, 300);
  assert.equal(allGovs.dailySeries[3].actualTotal, 200);
  assert.equal(allGovs.dailySeries[3].isToday, true);
  assert.equal(allGovs.dailySeries[4].isFuture, true);
  assert.equal(allGovs.dailySeries[6].cumulativeActual, 500);
  assert.equal(allGovs.dailySeries[6].cumulativeTarget, 2000);

  // Governorate filter isolates Suez only (450 bags)
  const suezOnly = computeWeeklyDisbursementVsTarget({
    reports,
    disbursements,
    todayDate: '2026-12-01',
    weeklyTarget: { urea: 1000, nitrate: 600, sulfate: 400 },
    governorateFilter: 'gov-suez',
  });
  assert.equal(suezOnly.actualTotal, 450);
  assert.equal(suezOnly.byFertilizer.find((f) => f.code === 'sulfate')?.actual, 0);
});

test('sanitizeWeeklyTarget rejects negative or non-finite inputs safely', () => {
  const clean = sanitizeWeeklyTarget({ urea: -50, nitrate: Number.NaN, sulfate: 420.6 });
  assert.equal(clean.urea, 3500);
  assert.equal(clean.nitrate, 2500);
  assert.equal(clean.sulfate, 421);
});

import type {
  DailyDisbursementRow,
  DailyReport,
  Governorate,
} from '../types/domain.ts';
import { addDaysIso, CORE_FERTILIZERS, type CoreFertilizerCode } from './analytics.ts';
import { computeDisbursementRow } from './calculations.ts';

export interface WeeklyDisbursementTarget {
  urea: number;
  nitrate: number;
  sulfate: number;
}

export const DEFAULT_WEEKLY_TARGET: WeeklyDisbursementTarget = {
  urea: 3500,
  nitrate: 2500,
  sulfate: 1000,
};

const ARABIC_WEEKDAY_SHORT: Record<number, string> = {
  6: 'السبت',
  0: 'الأحد',
  1: 'الاثنين',
  2: 'الثلاثاء',
  3: 'الأربعاء',
  4: 'الخميس',
  5: 'الجمعة',
};

/**
 * Returns the 7 ISO dates (Saturday -> Friday) of the Egyptian agricultural work week
 * containing `todayDate` (YYYY-MM-DD).
 */
export function getCurrentWeekDatesIso(todayDate: string): string[] {
  const [y, m, d] = todayDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  // JS getUTCDay(): 0=Sun, 1=Mon, ..., 5=Fri, 6=Sat.
  // Offset from Saturday: Sat->0, Sun->1, Mon->2, ..., Fri->6
  const offsetFromSaturday = (dt.getUTCDay() + 1) % 7;
  const saturdayIso = addDaysIso(todayDate, -offsetFromSaturday);
  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    dates.push(addDaysIso(saturdayIso, i));
  }
  return dates;
}

export function sanitizeWeeklyTarget(
  input: Partial<WeeklyDisbursementTarget> | null | undefined,
): WeeklyDisbursementTarget {
  const cleanVal = (val: unknown, fallback: number): number => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Math.min(10_000_000, Math.round(n));
  };
  return {
    urea: cleanVal(input?.urea, DEFAULT_WEEKLY_TARGET.urea),
    nitrate: cleanVal(input?.nitrate, DEFAULT_WEEKLY_TARGET.nitrate),
    sulfate: cleanVal(input?.sulfate, DEFAULT_WEEKLY_TARGET.sulfate),
  };
}

export interface WeeklyDayPoint {
  dateIso: string;
  dayLabelAr: string;
  shortDate: string;
  isToday: boolean;
  isFuture: boolean;
  urea: number;
  nitrate: number;
  sulfate: number;
  actualTotal: number;
  dailyTarget: number;
  cumulativeActual: number;
  cumulativeTarget: number;
}

export interface WeeklyFertilizerVsTargetPoint {
  code: CoreFertilizerCode;
  nameAr: string;
  actual: number;
  target: number;
  remaining: number;
  attainmentPct: number;
}

export interface WeeklyDisbursementVsTargetResult {
  weekStartDate: string;
  weekEndDate: string;
  todayDate: string;
  actualTotal: number;
  targetTotal: number;
  remainingBags: number;
  surplusBags: number;
  attainmentPct: number;
  hasAnyActualData: boolean;
  daysElapsed: number;
  dailySeries: WeeklyDayPoint[];
  byFertilizer: WeeklyFertilizerVsTargetPoint[];
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export function computeWeeklyDisbursementVsTarget(params: {
  reports: DailyReport[];
  disbursements: DailyDisbursementRow[];
  todayDate: string;
  weeklyTarget: WeeklyDisbursementTarget;
  allowedGovernorateIds?: Set<string>;
  governorateFilter?: string;
  governorates?: Governorate[];
}): WeeklyDisbursementVsTargetResult {
  const target = sanitizeWeeklyTarget(params.weeklyTarget);
  const weekDates = getCurrentWeekDatesIso(params.todayDate);
  const weekDateSet = new Set(weekDates);

  const reportById = new Map(params.reports.map((r) => [r.id, r]));

  const resolveRowDateAndGov = (
    row: DailyDisbursementRow,
  ): { date: string; govId: string } => {
    const rep = reportById.get(row.reportId);
    if (rep) {
      return {
        date: rep.reportDate,
        govId: row.governorateId || rep.governorateId || '',
      };
    }
    const match = row.reportId.match(/(\d{4}-\d{2}-\d{2})$/);
    return {
      date: match ? match[1] : '',
      govId: row.governorateId || '',
    };
  };

  const perDayMap = new Map<
    string,
    { urea: number; nitrate: number; sulfate: number }
  >();
  for (const iso of weekDates) {
    perDayMap.set(iso, { urea: 0, nitrate: 0, sulfate: 0 });
  }

  let hasAnyActualData = false;

  for (const row of params.disbursements) {
    if (
      row.fertilizerCode !== 'urea' &&
      row.fertilizerCode !== 'nitrate' &&
      row.fertilizerCode !== 'sulfate'
    ) {
      continue;
    }

    const { date, govId } = resolveRowDateAndGov(row);
    if (!weekDateSet.has(date)) continue;

    if (
      params.allowedGovernorateIds &&
      params.allowedGovernorateIds.size > 0 &&
      govId &&
      !params.allowedGovernorateIds.has(govId)
    ) {
      continue;
    }

    if (
      params.governorateFilter &&
      params.governorateFilter !== 'all' &&
      govId !== params.governorateFilter
    ) {
      continue;
    }

    let disbursed: number | null =
      row.actualDisbursed !== null && row.actualDisbursed !== undefined
        ? Number(row.actualDisbursed)
        : null;

    if (disbursed === null && row.openingBalance !== null && row.closingBalance !== null) {
      disbursed = computeDisbursementRow(
        {
          openingBalance: row.openingBalance,
          closingBalance: row.closingBalance,
          settlementQty: row.settlementQty,
        },
        false,
      ).actualDisbursed;
    }

    if (disbursed === null || !Number.isFinite(disbursed) || disbursed < 0) continue;

    const bucket = perDayMap.get(date);
    if (!bucket) continue;
    bucket[row.fertilizerCode] += disbursed;
    if (disbursed > 0) hasAnyActualData = true;
  }

  const targetTotal = round2(target.urea + target.nitrate + target.sulfate);
  const dailyTarget = round2(targetTotal / 7);

  let runningActual = 0;
  let runningTarget = 0;
  let daysElapsed = 0;

  const fertTotals: Record<CoreFertilizerCode, number> = {
    urea: 0,
    nitrate: 0,
    sulfate: 0,
  };

  const dailySeries: WeeklyDayPoint[] = weekDates.map((iso, index) => {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
    const dayLabelAr = ARABIC_WEEKDAY_SHORT[dt.getUTCDay()] || iso;
    const shortDate = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
    const isToday = iso === params.todayDate;
    const isFuture = iso > params.todayDate;
    if (!isFuture) daysElapsed++;

    const bucket = perDayMap.get(iso) || { urea: 0, nitrate: 0, sulfate: 0 };
    const urea = round2(bucket.urea);
    const nitrate = round2(bucket.nitrate);
    const sulfate = round2(bucket.sulfate);
    const actualTotal = round2(urea + nitrate + sulfate);

    fertTotals.urea += urea;
    fertTotals.nitrate += nitrate;
    fertTotals.sulfate += sulfate;

    runningActual = round2(runningActual + actualTotal);
    runningTarget = index === 6 ? targetTotal : round2(runningTarget + dailyTarget);

    return {
      dateIso: iso,
      dayLabelAr,
      shortDate,
      isToday,
      isFuture,
      urea,
      nitrate,
      sulfate,
      actualTotal,
      dailyTarget,
      cumulativeActual: runningActual,
      cumulativeTarget: runningTarget,
    };
  });

  const actualTotal = round2(runningActual);
  const attainmentPct =
    targetTotal > 0 ? Number(((actualTotal / targetTotal) * 100).toFixed(1)) : 0;
  const remainingBags = round2(Math.max(0, targetTotal - actualTotal));
  const surplusBags = round2(Math.max(0, actualTotal - targetTotal));

  const byFertilizer: WeeklyFertilizerVsTargetPoint[] = CORE_FERTILIZERS.map((ft) => {
    const actual = round2(fertTotals[ft.code]);
    const ftTarget = round2(target[ft.code]);
    const pct = ftTarget > 0 ? Number(((actual / ftTarget) * 100).toFixed(1)) : 0;
    return {
      code: ft.code,
      nameAr: ft.nameAr,
      actual,
      target: ftTarget,
      remaining: round2(Math.max(0, ftTarget - actual)),
      attainmentPct: pct,
    };
  });

  return {
    weekStartDate: weekDates[0],
    weekEndDate: weekDates[6],
    todayDate: params.todayDate,
    actualTotal,
    targetTotal,
    remainingBags,
    surplusBags,
    attainmentPct,
    hasAnyActualData,
    daysElapsed,
    dailySeries,
    byFertilizer,
  };
}

const STORAGE_PREFIX = 'dst_weekly_target_v1_';

export function loadWeeklyTargetFromStorage(scopeKey: string): WeeklyDisbursementTarget {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return { ...DEFAULT_WEEKLY_TARGET };
    const parsed = JSON.parse(raw) as Partial<WeeklyDisbursementTarget>;
    return sanitizeWeeklyTarget(parsed);
  } catch {
    return { ...DEFAULT_WEEKLY_TARGET };
  }
}

export function saveWeeklyTargetToStorage(
  scopeKey: string,
  target: WeeklyDisbursementTarget,
): WeeklyDisbursementTarget {
  const clean = sanitizeWeeklyTarget(target);
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${scopeKey}`, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors gracefully
  }
  return clean;
}

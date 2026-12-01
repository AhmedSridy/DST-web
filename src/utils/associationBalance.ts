import type {
  DailyDisbursementRow,
  DailyReport,
  FertilizerCode,
} from '../types/domain.ts';
import { parseArabicDigits } from './arabicNormalize.ts';

export type CoreBalanceFertilizer = 'urea' | 'nitrate' | 'sulfate';

export const BALANCE_FERTILIZER_ORDER: ReadonlyArray<{
  code: CoreBalanceFertilizer;
  nameAr: string;
}> = [
  { code: 'urea', nameAr: 'يوريا' },
  { code: 'nitrate', nameAr: 'نترات' },
  { code: 'sulfate', nameAr: 'سلفات' },
];

export interface AssociationBalanceInput {
  urea: number | null;
  nitrate: number | null;
  sulfate: number | null;
}

export interface AssociationBalanceHistoryEntry {
  reportId: string;
  reportDate: string;
  reportStatus: DailyReport['status'];
  urea: number | null;
  nitrate: number | null;
  sulfate: number | null;
  total: number;
}

export interface ParsedBalanceField {
  valid: boolean;
  value: number | null;
  error?: string;
}

/**
 * Parses a single numeric balance field entered by the user (supporting Arabic-Indic
 * and Persian numerals). Empty string maps to null (unrecorded); negative or invalid text is rejected.
 */
export function parseBalanceInputValue(raw: string): ParsedBalanceField {
  const normalized = parseArabicDigits(raw).replace(/,/g, '').trim();
  if (normalized === '') {
    return { valid: true, value: null };
  }
  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return {
      valid: false,
      value: null,
      error: 'يُرجى إدخال رقم صحيح أو عشري غير سالب فقط.',
    };
  }
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) {
    return {
      valid: false,
      value: null,
      error: 'لا يُسمح بإدخال رصيد سالب.',
    };
  }
  return { valid: true, value: Number(num.toFixed(3)) };
}

export interface SaveDisbursementRowPayload {
  associationId: string;
  fertilizerCode: FertilizerCode;
  openingBalance: number | null;
  closingBalance: number | null;
  settlementQty: number | null;
  varianceReason: string;
}

/**
 * Builds the batch rows for saving an association's direct fertilizer balances on `reportDate`.
 * Preserves any existing `openingBalance`, `settlementQty`, and `varianceReason` already recorded
 * on that date for the association so updating the closing balance never erases daily sheet fields.
 */
export function buildAssociationBalanceRows(params: {
  governorateId: string;
  associationId: string;
  reportDate: string;
  balances: AssociationBalanceInput;
  existingDisbursements: DailyDisbursementRow[];
}): { ok: true; rows: SaveDisbursementRowPayload[] } | { ok: false; error: string } {
  const { governorateId, associationId, reportDate, balances, existingDisbursements } = params;

  if (!governorateId || !associationId) {
    return { ok: false, error: 'بيانات الجمعية أو المحافظة غير مكتملة.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
    return { ok: false, error: 'تاريخ الرصيد غير صالح.' };
  }

  const values: Array<{ code: CoreBalanceFertilizer; value: number | null }> = [
    { code: 'urea', value: balances.urea },
    { code: 'nitrate', value: balances.nitrate },
    { code: 'sulfate', value: balances.sulfate },
  ];

  for (const item of values) {
    if (item.value !== null && (!Number.isFinite(item.value) || item.value < 0)) {
      return { ok: false, error: 'لا يُسمح بإدخال كميات سالبة أو غير صالحة للرصيد.' };
    }
  }

  const reportId = `rep-${governorateId}-${reportDate}`;
  const existingByCode = new Map<string, DailyDisbursementRow>();
  for (const row of existingDisbursements) {
    if (row.reportId === reportId && row.associationId === associationId) {
      existingByCode.set(row.fertilizerCode, row);
    }
  }

  const hasAnyBalance = values.some((v) => v.value !== null);
  const hasAnyExisting = existingByCode.size > 0;
  if (!hasAnyBalance && !hasAnyExisting) {
    return {
      ok: false,
      error: 'يُرجى إدخال رصيد صنف واحد على الأقل (يوريا أو نترات أو سلفات) قبل الحفظ.',
    };
  }

  const rows: SaveDisbursementRowPayload[] = values.map(({ code, value }) => {
    const existing = existingByCode.get(code);
    return {
      associationId,
      fertilizerCode: code,
      openingBalance: existing?.openingBalance ?? null,
      closingBalance: value === null ? null : Number(value.toFixed(3)),
      settlementQty: existing?.settlementQty ?? null,
      varianceReason: existing?.varianceReason ?? '',
    };
  });

  return { ok: true, rows };
}

/**
 * Reads an association's recorded balances on a specific date, if any exist.
 */
export function getAssociationBalancesForDate(params: {
  governorateId: string;
  associationId: string;
  reportDate: string;
  disbursements: DailyDisbursementRow[];
}): AssociationBalanceInput & { hasRecordOnDate: boolean } {
  const reportId = `rep-${params.governorateId}-${params.reportDate}`;
  let urea: number | null = null;
  let nitrate: number | null = null;
  let sulfate: number | null = null;
  let hasRecordOnDate = false;

  for (const row of params.disbursements) {
    if (row.reportId !== reportId || row.associationId !== params.associationId) continue;
    if (row.closingBalance === null || row.closingBalance === undefined) continue;
    if (row.fertilizerCode === 'urea') {
      urea = Number(row.closingBalance);
      hasRecordOnDate = true;
    } else if (row.fertilizerCode === 'nitrate') {
      nitrate = Number(row.closingBalance);
      hasRecordOnDate = true;
    } else if (row.fertilizerCode === 'sulfate') {
      sulfate = Number(row.closingBalance);
      hasRecordOnDate = true;
    }
  }

  return { urea, nitrate, sulfate, hasRecordOnDate };
}

/**
 * Returns chronological balance history (newest date first) for a single association.
 */
export function getAssociationBalanceHistory(params: {
  associationId: string;
  reports: DailyReport[];
  disbursements: DailyDisbursementRow[];
}): AssociationBalanceHistoryEntry[] {
  const reportById = new Map(params.reports.map((r) => [r.id, r]));
  const byReport = new Map<string, AssociationBalanceHistoryEntry>();

  for (const row of params.disbursements) {
    if (row.associationId !== params.associationId) continue;
    if (row.closingBalance === null || row.closingBalance === undefined) continue;

    const rep = reportById.get(row.reportId);
    const inferredDateMatch = row.reportId.match(/(\d{4}-\d{2}-\d{2})$/);
    const reportDate = rep?.reportDate || inferredDateMatch?.[1] || '';
    if (!reportDate) continue;

    let entry = byReport.get(row.reportId);
    if (!entry) {
      entry = {
        reportId: row.reportId,
        reportDate,
        reportStatus: rep?.status || 'draft',
        urea: null,
        nitrate: null,
        sulfate: null,
        total: 0,
      };
      byReport.set(row.reportId, entry);
    }

    const val = Number(row.closingBalance);
    if (row.fertilizerCode === 'urea') entry.urea = val;
    if (row.fertilizerCode === 'nitrate') entry.nitrate = val;
    if (row.fertilizerCode === 'sulfate') entry.sulfate = val;
  }

  const list = Array.from(byReport.values()).map((entry) => ({
    ...entry,
    total: Number(((entry.urea ?? 0) + (entry.nitrate ?? 0) + (entry.sulfate ?? 0)).toFixed(3)),
  }));

  list.sort((a, b) => b.reportDate.localeCompare(a.reportDate));
  return list;
}

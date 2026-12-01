import type {
  AgriculturalAssociation,
  DailyDisbursementRow,
  DailyReport,
  FertilizerCode,
  FertilizerType,
  Governorate,
  GovernorateCenter,
  ReportStatus,
} from '../types/domain.ts';
import {
  normalizeArabicName,
  parseArabicDigits,
  sortAssociationsByOrder,
} from './arabicNormalize.ts';
import { STATUS_LABELS_AR } from './rbac.ts';

export type GlobalSearchScope = 'all' | 'associations' | 'disbursements';

export interface AssociationClosingSummary {
  urea: number | null;
  nitrate: number | null;
  sulfate: number | null;
  latestDate: string | null;
}

export interface AssociationSearchHit {
  kind: 'association';
  id: string;
  association: AgriculturalAssociation;
  governorateName: string;
  centerName: string;
  closingSummary: AssociationClosingSummary;
  score: number;
}

export interface DisbursementSearchHit {
  kind: 'disbursement';
  id: string;
  disbursement: DailyDisbursementRow;
  associationName: string;
  associationCode: string;
  governorateId: string;
  governorateName: string;
  centerName: string;
  reportDate: string;
  reportStatus: ReportStatus | null;
  reportStatusLabel: string;
  fertilizerNameAr: string;
  score: number;
}

export type DashboardSearchHit = AssociationSearchHit | DisbursementSearchHit;

export interface DashboardGlobalSearchInput {
  query: string;
  scope?: GlobalSearchScope;
  governorates: Governorate[];
  centers: GovernorateCenter[];
  associations: AgriculturalAssociation[];
  reports: DailyReport[];
  disbursements: DailyDisbursementRow[];
  fertilizerTypes: FertilizerType[];
  allowedGovernorateIds?: Set<string> | null;
  maxAssociations?: number;
  maxDisbursements?: number;
}

export interface DashboardGlobalSearchResult {
  normalizedQuery: string;
  tokens: string[];
  associations: AssociationSearchHit[];
  totalAssociationsMatched: number;
  disbursements: DisbursementSearchHit[];
  totalDisbursementsMatched: number;
  totalMatched: number;
}

const FIXED_FERTILIZER_ORDER: Record<string, number> = {
  urea: 0,
  nitrate: 1,
  sulfate: 2,
};

const DEFAULT_FERTILIZER_LABELS_AR: Record<string, string> = {
  urea: 'يوريا',
  nitrate: 'نترات',
  sulfate: 'سلفات',
};

const DATE_LIKE_TOKEN_REGEX = /^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/;
const HYPHENATED_CODE_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)+$/i;

function getFertilizerOrder(code: FertilizerCode): number {
  return FIXED_FERTILIZER_ORDER[code] ?? 99;
}

function tokenizeQuery(query: string): { normalizedQuery: string; tokens: string[] } {
  const withAsciiDigits = parseArabicDigits(query).trim();
  if (!withAsciiDigits) {
    return { normalizedQuery: '', tokens: [] };
  }

  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const rawPart of withAsciiDigits.split(/\s+/)) {
    if (!rawPart) continue;
    const dateMatch = rawPart.match(DATE_LIKE_TOKEN_REGEX);
    if (dateMatch) {
      const year = dateMatch[1];
      const month = dateMatch[2].padStart(2, '0');
      const day = dateMatch[3] ? `-${dateMatch[3].padStart(2, '0')}` : '';
      const isoToken = `${year}-${month}${day}`;
      if (!seen.has(isoToken)) {
        seen.add(isoToken);
        tokens.push(isoToken);
      }
      continue;
    }

    if (HYPHENATED_CODE_REGEX.test(rawPart)) {
      const codeToken = rawPart.toLowerCase();
      if (!seen.has(codeToken)) {
        seen.add(codeToken);
        tokens.push(codeToken);
      }
      continue;
    }

    const normPart = normalizeArabicName(rawPart);
    if (!normPart) continue;
    for (const sub of normPart.split(' ')) {
      if (sub && !seen.has(sub)) {
        seen.add(sub);
        tokens.push(sub);
      }
    }
  }

  return {
    normalizedQuery: tokens.join(' '),
    tokens,
  };
}

function hasRecordedActivity(row: DailyDisbursementRow): boolean {
  return (
    row.openingBalance !== null ||
    row.closingBalance !== null ||
    row.settlementQty !== null ||
    row.actualDisbursed !== null
  );
}

function resolveRowDate(row: DailyDisbursementRow, report?: DailyReport): string {
  if (report?.reportDate) return report.reportDate;
  if (row.updatedAt && row.updatedAt.length >= 10) return row.updatedAt.slice(0, 10);
  return '';
}

function buildClosingSummaries(
  disbursements: DailyDisbursementRow[],
  reportById: Map<string, DailyReport>,
  allowedGovIds: Set<string> | null,
): Map<string, AssociationClosingSummary> {
  const latestByAssocAndFert = new Map<
    string,
    { date: string; updatedAt: string; value: number }
  >();
  const latestDateByAssoc = new Map<string, string>();

  for (const row of disbursements) {
    const report = reportById.get(row.reportId);
    const govId = row.governorateId || report?.governorateId || '';
    if (allowedGovIds && (!govId || !allowedGovIds.has(govId))) continue;
    if (row.closingBalance === null) continue;
    if (row.fertilizerCode !== 'urea' && row.fertilizerCode !== 'nitrate' && row.fertilizerCode !== 'sulfate') {
      continue;
    }

    const rowDate = resolveRowDate(row, report);
    const key = `${row.associationId}::${row.fertilizerCode}`;
    const prev = latestByAssocAndFert.get(key);
    const updatedAt = row.updatedAt || '';

    if (
      !prev ||
      rowDate > prev.date ||
      (rowDate === prev.date && updatedAt > prev.updatedAt)
    ) {
      latestByAssocAndFert.set(key, {
        date: rowDate,
        updatedAt,
        value: row.closingBalance,
      });
    }

    const prevDate = latestDateByAssoc.get(row.associationId);
    if (rowDate && (!prevDate || rowDate > prevDate)) {
      latestDateByAssoc.set(row.associationId, rowDate);
    }
  }

  const summaries = new Map<string, AssociationClosingSummary>();
  for (const [key, entry] of latestByAssocAndFert.entries()) {
    const [assocId, fertCode] = key.split('::');
    const summary = summaries.get(assocId) || {
      urea: null,
      nitrate: null,
      sulfate: null,
      latestDate: latestDateByAssoc.get(assocId) || null,
    };
    if (fertCode === 'urea') summary.urea = entry.value;
    if (fertCode === 'nitrate') summary.nitrate = entry.value;
    if (fertCode === 'sulfate') summary.sulfate = entry.value;
    summaries.set(assocId, summary);
  }

  return summaries;
}

export function searchDashboardRecords(
  input: DashboardGlobalSearchInput,
): DashboardGlobalSearchResult {
  const {
    query,
    scope = 'all',
    governorates,
    centers,
    associations,
    reports,
    disbursements,
    fertilizerTypes,
    allowedGovernorateIds = null,
    maxAssociations = scope === 'associations' ? 12 : 4,
    maxDisbursements = scope === 'disbursements' ? 15 : 6,
  } = input;

  const { normalizedQuery, tokens } = tokenizeQuery(query);
  if (tokens.length === 0) {
    return {
      normalizedQuery,
      tokens,
      associations: [],
      totalAssociationsMatched: 0,
      disbursements: [],
      totalDisbursementsMatched: 0,
      totalMatched: 0,
    };
  }

  const govById = new Map(governorates.map((g) => [g.id, g]));
  const centerById = new Map(centers.map((c) => [c.id, c]));
  const assocById = new Map(associations.map((a) => [a.id, a]));
  const reportById = new Map(reports.map((r) => [r.id, r]));
  const fertNameByCode = new Map<string, string>(
    Object.entries(DEFAULT_FERTILIZER_LABELS_AR),
  );
  for (const ft of fertilizerTypes) {
    if (ft.code && ft.nameAr) {
      fertNameByCode.set(ft.code, ft.nameAr);
    }
  }

  const closingSummaries = buildClosingSummaries(
    disbursements,
    reportById,
    allowedGovernorateIds,
  );

  // 1. Search Associations
  const matchedAssociations: AssociationSearchHit[] = [];
  const orderedAssocs = sortAssociationsByOrder(associations);

  for (const assoc of orderedAssocs) {
    if (allowedGovernorateIds && !allowedGovernorateIds.has(assoc.governorateId)) {
      continue;
    }

    const govName = govById.get(assoc.governorateId)?.nameAr || assoc.governorateId;
    const centerName = centerById.get(assoc.centerId)?.nameAr || '';
    const normName = normalizeArabicName(assoc.normalizedName || assoc.nameAr);
    const rawCode = parseArabicDigits(assoc.code || '').trim().toLowerCase();
    const normCode = normalizeArabicName(assoc.code || '');
    const normGov = normalizeArabicName(govName);
    const normCenter = normalizeArabicName(centerName);
    const normManager = normalizeArabicName(assoc.managerName || '');
    const normPhone = normalizeArabicName(assoc.managerPhone || '');
    const normStatus = assoc.isActive ? 'نشطه مفعله' : 'موقوفه غير نشطه';

    const haystack = `${normName} ${rawCode} ${normCode} ${normGov} ${normCenter} ${normManager} ${normPhone} ${normStatus}`;
    if (!tokens.every((t) => haystack.includes(t))) {
      continue;
    }

    let score = assoc.isActive ? 10 : 0;
    if (
      normName === normalizedQuery ||
      (rawCode && rawCode === normalizedQuery) ||
      (normCode && normCode === normalizedQuery)
    ) {
      score += 120;
    } else if (
      normName.startsWith(normalizedQuery) ||
      (rawCode && rawCode.startsWith(normalizedQuery)) ||
      (normCode && normCode.startsWith(normalizedQuery))
    ) {
      score += 75;
    } else if (normName.includes(normalizedQuery)) {
      score += 45;
    }

    for (const token of tokens) {
      if (
        normName.startsWith(token) ||
        (rawCode && rawCode.startsWith(token)) ||
        (normCode && normCode.startsWith(token))
      ) {
        score += 24;
      } else if (normName.includes(token)) {
        score += 16;
      } else if (
        rawCode.includes(token) ||
        normCode.includes(token) ||
        normGov.includes(token) ||
        normCenter.includes(token)
      ) {
        score += 10;
      } else if (normManager.includes(token) || normPhone.includes(token)) {
        score += 6;
      }
    }

    matchedAssociations.push({
      kind: 'association',
      id: `assoc:${assoc.id}`,
      association: assoc,
      governorateName: govName,
      centerName,
      closingSummary: closingSummaries.get(assoc.id) || {
        urea: null,
        nitrate: null,
        sulfate: null,
        latestDate: null,
      },
      score,
    });
  }

  matchedAssociations.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const orderA =
      typeof a.association.sortOrder === 'number' && Number.isFinite(a.association.sortOrder)
        ? a.association.sortOrder
        : Number.MAX_SAFE_INTEGER;
    const orderB =
      typeof b.association.sortOrder === 'number' && Number.isFinite(b.association.sortOrder)
        ? b.association.sortOrder
        : Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return a.association.nameAr.localeCompare(b.association.nameAr, 'ar');
  });

  // 2. Search Recent Disbursements
  const matchedDisbursements: DisbursementSearchHit[] = [];

  for (const row of disbursements) {
    if (!hasRecordedActivity(row)) continue;
    const report = reportById.get(row.reportId);
    const assoc = assocById.get(row.associationId);
    const govId = row.governorateId || report?.governorateId || assoc?.governorateId || '';
    if (allowedGovernorateIds && (!govId || !allowedGovernorateIds.has(govId))) {
      continue;
    }

    const reportDate = resolveRowDate(row, report);
    if (!reportDate) continue;

    const assocName = assoc?.nameAr || row.associationId;
    const assocCode = assoc?.code || '';
    const govName = govById.get(govId)?.nameAr || govId;
    const centerName = assoc ? centerById.get(assoc.centerId)?.nameAr || '' : '';
    const fertNameAr = fertNameByCode.get(row.fertilizerCode) || row.fertilizerCode;
    const reportStatus = report?.status ?? null;
    const reportStatusLabel = reportStatus ? STATUS_LABELS_AR[reportStatus] : 'غير مصنّف';
    const hasVariance = row.variance !== null && Math.abs(row.variance) > 0.001;

    const normAssocName = normalizeArabicName(assocName);
    const rawAssocCode = parseArabicDigits(assocCode).trim().toLowerCase();
    const normAssocCode = normalizeArabicName(assocCode);
    const normGov = normalizeArabicName(govName);
    const normCenter = normalizeArabicName(centerName);
    const normFert = normalizeArabicName(`${fertNameAr} ${row.fertilizerCode}`);
    const normDate = normalizeArabicName(reportDate);
    const compactDate = reportDate.replace(/-/g, '');
    const normStatus = normalizeArabicName(reportStatusLabel);
    const normReason = normalizeArabicName(row.varianceReason || '');
    const varianceKeywords = hasVariance ? 'فرق فروقات اختلاف تسويه' : '';
    const numericFields = [
      row.openingBalance,
      row.actualDisbursed,
      row.closingBalance,
      row.settlementQty,
      row.variance,
    ]
      .filter((v): v is number => v !== null && Number.isFinite(v))
      .map((v) => String(v))
      .join(' ');

    const haystack = `${normAssocName} ${rawAssocCode} ${normAssocCode} ${normGov} ${normCenter} ${normFert} ${reportDate} ${normDate} ${compactDate} ${normStatus} ${normReason} ${varianceKeywords} ${numericFields}`;
    if (!tokens.every((t) => haystack.includes(t))) {
      continue;
    }

    let score = 0;
    if (
      normAssocName === normalizedQuery ||
      (rawAssocCode && rawAssocCode === normalizedQuery) ||
      (normAssocCode && normAssocCode === normalizedQuery)
    ) {
      score += 80;
    } else if (normAssocName.includes(normalizedQuery)) {
      score += 40;
    }
    if (hasVariance) score += 6;

    for (const token of tokens) {
      if (normAssocName.includes(token)) score += 18;
      else if (normFert.includes(token)) score += 14;
      else if (
        reportDate.includes(token) ||
        normDate.includes(token) ||
        compactDate.includes(token)
      )
        score += 14;
      else if (normGov.includes(token) || normCenter.includes(token)) score += 10;
      else if (normReason.includes(token) || varianceKeywords.includes(token)) score += 10;
      else score += 4;
    }

    matchedDisbursements.push({
      kind: 'disbursement',
      id: `disb:${row.id}`,
      disbursement: row,
      associationName: assocName,
      associationCode: assocCode,
      governorateId: govId,
      governorateName: govName,
      centerName,
      reportDate,
      reportStatus,
      reportStatusLabel,
      fertilizerNameAr: fertNameAr,
      score,
    });
  }

  // Sort disbursements newest-first, then highest relevance score, then fixed fertilizer order
  matchedDisbursements.sort((a, b) => {
    if (a.reportDate !== b.reportDate) {
      return b.reportDate.localeCompare(a.reportDate);
    }
    if (b.score !== a.score) return b.score - a.score;
    const fertDiff =
      getFertilizerOrder(a.disbursement.fertilizerCode) -
      getFertilizerOrder(b.disbursement.fertilizerCode);
    if (fertDiff !== 0) return fertDiff;
    return a.associationName.localeCompare(b.associationName, 'ar');
  });

  const totalAssociationsMatched = matchedAssociations.length;
  const totalDisbursementsMatched = matchedDisbursements.length;

  return {
    normalizedQuery,
    tokens,
    associations:
      scope === 'disbursements' ? [] : matchedAssociations.slice(0, maxAssociations),
    totalAssociationsMatched,
    disbursements:
      scope === 'associations' ? [] : matchedDisbursements.slice(0, maxDisbursements),
    totalDisbursementsMatched,
    totalMatched: totalAssociationsMatched + totalDisbursementsMatched,
  };
}

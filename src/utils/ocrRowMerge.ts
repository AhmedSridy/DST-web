import type { SheetOcrExtractedRow, SheetSectionType } from '../types/domain.ts';

export const MERGE_CONFLICT_WARNING = 'تعارض بيانات — راجع يدويًا';

const NUMERIC_MERGE_FIELDS = [
  'ureaOpening',
  'nitrateOpening',
  'sulfateOpening',
  'ureaClosing',
  'nitrateClosing',
  'sulfateClosing',
  'ureaSettlement',
  'nitrateSettlement',
  'sulfateSettlement',
  'ureaExtractedDisbursed',
  'nitrateExtractedDisbursed',
  'sulfateExtractedDisbursed',
] as const;

type NumericMergeField = (typeof NUMERIC_MERGE_FIELDS)[number];

export interface OcrRowMergeCandidate extends SheetOcrExtractedRow {
  /** Optional raw model confidence prior to null-cell fallback calibration */
  rawConfidence?: unknown;
}

export function calibrateRowConfidence(params: {
  rawConfidence: unknown;
  hasNullCell: boolean;
  hasArithmeticMismatch: boolean;
  hasStrongAssociationMatch: boolean;
}): number {
  const numeric =
    params.rawConfidence !== null &&
    params.rawConfidence !== undefined &&
    params.rawConfidence !== ''
      ? Number(params.rawConfidence)
      : Number.NaN;

  let confidence: number;
  if (Number.isFinite(numeric)) {
    confidence = Math.max(0, Math.min(1, numeric));
  } else {
    // Only use conservative fallback when a real issue exists (missing cell / mismatch / weak match)
    confidence =
      !params.hasNullCell && !params.hasArithmeticMismatch && params.hasStrongAssociationMatch
        ? 0.85
        : 0.65;
  }

  if (params.hasArithmeticMismatch) {
    confidence = Math.min(confidence, 0.75);
  }

  return Number(confidence.toFixed(2));
}

export function computeDisbursedMismatchWarnings(
  row: Pick<
    SheetOcrExtractedRow,
    | 'ureaOpening'
    | 'ureaClosing'
    | 'ureaExtractedDisbursed'
    | 'nitrateOpening'
    | 'nitrateClosing'
    | 'nitrateExtractedDisbursed'
    | 'sulfateOpening'
    | 'sulfateClosing'
    | 'sulfateExtractedDisbursed'
  >,
  sectionType: SheetSectionType,
): string[] {
  if (sectionType !== 'full_sheet') return [];
  const warnings: string[] = [];
  const check = (
    label: string,
    sVal: number | null,
    eVal: number | null,
    pVal: number | null | undefined,
  ) => {
    if (sVal !== null && eVal !== null && pVal !== null && pVal !== undefined) {
      const expected = Number((sVal - eVal).toFixed(3));
      if (Math.abs(expected - pVal) > 0.01) {
        warnings.push(`${label}: المنصرف المقروء (${pVal}) يختلف عن (بداية − نهاية) = ${expected}`);
      }
    }
  };
  check('يوريا', row.ureaOpening, row.ureaClosing, row.ureaExtractedDisbursed);
  check('نترات', row.nitrateOpening, row.nitrateClosing, row.nitrateExtractedDisbursed);
  check('سلفات', row.sulfateOpening, row.sulfateClosing, row.sulfateExtractedDisbursed);
  return warnings;
}

export function hasRelevantNullCell(
  row: Pick<
    SheetOcrExtractedRow,
    | 'ureaOpening'
    | 'ureaClosing'
    | 'ureaSettlement'
    | 'nitrateOpening'
    | 'nitrateClosing'
    | 'nitrateSettlement'
    | 'sulfateOpening'
    | 'sulfateClosing'
    | 'sulfateSettlement'
  >,
  sectionType: SheetSectionType,
): boolean {
  const relevantValues: Array<number | null> =
    sectionType === 'full_sheet'
      ? [
          row.ureaOpening,
          row.ureaClosing,
          row.ureaSettlement,
          row.nitrateOpening,
          row.nitrateClosing,
          row.nitrateSettlement,
          row.sulfateOpening,
          row.sulfateClosing,
          row.sulfateSettlement,
        ]
      : sectionType === 'opening'
        ? [row.ureaOpening, row.nitrateOpening, row.sulfateOpening]
        : sectionType === 'closing'
          ? [row.ureaClosing, row.nitrateClosing, row.sulfateClosing]
          : [row.ureaSettlement, row.nitrateSettlement, row.sulfateSettlement];

  return relevantValues.some((v) => v === null);
}

function isFiniteNumber(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function finalizeRow(
  candidate: OcrRowMergeCandidate,
  sectionType: SheetSectionType,
  rowIndex: number,
  options: {
    duplicateAssociationWarning: boolean;
    mergeConflictWarning?: string;
  },
): SheetOcrExtractedRow {
  const disbursedMismatchWarnings = computeDisbursedMismatchWarnings(candidate, sectionType);
  const hasNullCell = hasRelevantNullCell(candidate, sectionType);
  const hasStrongAssociationMatch = Boolean(
    candidate.matchedAssociationId && candidate.matchConfidence >= 0.75,
  );
  const rawConf =
    candidate.rawConfidence !== undefined ? candidate.rawConfidence : candidate.confidence;

  const confidence = calibrateRowConfidence({
    rawConfidence: rawConf,
    hasNullCell,
    hasArithmeticMismatch: disbursedMismatchWarnings.length > 0,
    hasStrongAssociationMatch,
  });

  const duplicateAssociationWarning = options.duplicateAssociationWarning;
  const mergeConflictWarning = options.mergeConflictWarning || candidate.mergeConflictWarning;

  const needsReview =
    confidence < 0.8 ||
    hasNullCell ||
    !candidate.matchedAssociationId ||
    candidate.matchConfidence < 0.75 ||
    disbursedMismatchWarnings.length > 0 ||
    duplicateAssociationWarning ||
    Boolean(mergeConflictWarning);

  const finalized: SheetOcrExtractedRow = {
    rowIndex,
    ...(candidate.pageNumber !== undefined ? { pageNumber: candidate.pageNumber } : {}),
    extractedName: candidate.extractedName,
    matchedAssociationId: candidate.matchedAssociationId,
    matchConfidence: candidate.matchConfidence,
    ureaOpening: candidate.ureaOpening,
    ureaClosing: candidate.ureaClosing,
    ureaSettlement: candidate.ureaSettlement,
    ureaExtractedDisbursed: candidate.ureaExtractedDisbursed ?? null,
    nitrateOpening: candidate.nitrateOpening,
    nitrateClosing: candidate.nitrateClosing,
    nitrateSettlement: candidate.nitrateSettlement,
    nitrateExtractedDisbursed: candidate.nitrateExtractedDisbursed ?? null,
    sulfateOpening: candidate.sulfateOpening,
    sulfateClosing: candidate.sulfateClosing,
    sulfateSettlement: candidate.sulfateSettlement,
    sulfateExtractedDisbursed: candidate.sulfateExtractedDisbursed ?? null,
    disbursedMismatchWarnings,
    duplicateAssociationWarning,
    ...(mergeConflictWarning ? { mergeConflictWarning } : {}),
    confidence,
    needsReview,
    include: !needsReview,
    notes: candidate.notes || '',
  };

  return finalized;
}

/**
 * Deterministically merges OCR rows that matched the exact same non-null `matchedAssociationId`.
 * - Preserves original row order (first occurrence position for each merged group).
 * - For each numeric cell (`s[0..2]`, `e[0..2]`, `t[0..2]`, `p[0..2]`), picks the first non-null
 *   value across the group in order.
 * - If two rows in the same group have conflicting non-null values for the same cell, refuses
 *   silent merging, keeps all rows in that group separate, and attaches `MERGE_CONFLICT_WARNING`.
 * - Joins non-empty `notes` from merged rows with `" | "`.
 * - Takes the highest confidence and highest matchConfidence among merged rows, then recalculates
 *   `disbursedMismatchWarnings`, `hasNullCell`, `needsReview`, and `include = !needsReview` AFTER merging.
 * - Leaves unmatched rows (`matchedAssociationId` null/empty) completely separate without merging.
 */
export function mergeMatchedOcrRows(
  rows: OcrRowMergeCandidate[],
  sectionType: SheetSectionType,
): SheetOcrExtractedRow[] {
  // Group indices by non-empty matchedAssociationId
  const groupsByAssocId = new Map<string, number[]>();
  for (let i = 0; i < rows.length; i++) {
    const assocId = rows[i].matchedAssociationId?.trim() || '';
    if (!assocId) continue;
    const list = groupsByAssocId.get(assocId);
    if (list) {
      list.push(i);
    } else {
      groupsByAssocId.set(assocId, [i]);
    }
  }

  // Evaluate each multi-row group for conflicts or merged payload
  const mergedByFirstIdx = new Map<number, OcrRowMergeCandidate>();
  const skippedIndices = new Set<number>();
  const conflictedIndices = new Set<number>();

  for (const [, indices] of groupsByAssocId.entries()) {
    if (indices.length <= 1) continue;

    const groupRows = indices.map((idx) => rows[idx]);
    let hasConflict = false;
    const mergedNumbers: Record<NumericMergeField, number | null> = {
      ureaOpening: null,
      nitrateOpening: null,
      sulfateOpening: null,
      ureaClosing: null,
      nitrateClosing: null,
      sulfateClosing: null,
      ureaSettlement: null,
      nitrateSettlement: null,
      sulfateSettlement: null,
      ureaExtractedDisbursed: null,
      nitrateExtractedDisbursed: null,
      sulfateExtractedDisbursed: null,
    };

    for (const field of NUMERIC_MERGE_FIELDS) {
      let chosen: number | null = null;
      for (const r of groupRows) {
        const val = r[field];
        if (!isFiniteNumber(val)) continue;
        if (chosen === null) {
          chosen = val;
        } else if (Math.abs(val - chosen) > 0.001) {
          hasConflict = true;
          break;
        }
      }
      if (hasConflict) break;
      mergedNumbers[field] = chosen;
    }

    if (hasConflict) {
      for (const idx of indices) {
        conflictedIndices.add(idx);
      }
      continue;
    }

    // No conflict: merge all rows of this association into one deterministic row
    const firstRow = groupRows[0];
    const distinctNotes: string[] = [];
    for (const r of groupRows) {
      const note = (r.notes || '').trim();
      if (note && !distinctNotes.includes(note)) {
        distinctNotes.push(note);
      }
    }

    const numericConfidences = groupRows
      .map((r) => {
        const raw = r.rawConfidence !== undefined ? r.rawConfidence : r.confidence;
        return raw !== null && raw !== undefined && raw !== '' ? Number(raw) : Number.NaN;
      })
      .filter((n) => Number.isFinite(n));
    const maxRawConfidence =
      numericConfidences.length > 0 ? Math.max(...numericConfidences) : undefined;
    const maxMatchConfidence = Math.max(...groupRows.map((r) => r.matchConfidence || 0));

    const mergedCandidate: OcrRowMergeCandidate = {
      ...firstRow,
      ...mergedNumbers,
      matchConfidence: maxMatchConfidence,
      confidence: maxRawConfidence ?? firstRow.confidence,
      rawConfidence: maxRawConfidence,
      notes: distinctNotes.join(' | '),
      duplicateAssociationWarning: false,
      mergeConflictWarning: undefined,
    };

    mergedByFirstIdx.set(indices[0], mergedCandidate);
    for (let k = 1; k < indices.length; k++) {
      skippedIndices.add(indices[k]);
    }
  }

  const output: SheetOcrExtractedRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (skippedIndices.has(i)) continue;

    const merged = mergedByFirstIdx.get(i);
    if (merged) {
      output.push(
        finalizeRow(merged, sectionType, output.length + 1, {
          duplicateAssociationWarning: false,
        }),
      );
      continue;
    }

    const isConflicted = conflictedIndices.has(i);
    output.push(
      finalizeRow(rows[i], sectionType, output.length + 1, {
        duplicateAssociationWarning: isConflicted,
        mergeConflictWarning: isConflicted ? MERGE_CONFLICT_WARNING : undefined,
      }),
    );
  }

  return output;
}

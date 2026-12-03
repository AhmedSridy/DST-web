import assert from 'node:assert/strict';
import test from 'node:test';
import type { SheetOcrExtractedRow } from '../types/domain.ts';
import {
  MERGE_CONFLICT_WARNING,
  mergeMatchedOcrRows,
  type OcrRowMergeCandidate,
} from './ocrRowMerge.ts';

function makeCandidate(overrides: Partial<OcrRowMergeCandidate>): OcrRowMergeCandidate {
  return {
    rowIndex: 1,
    extractedName: 'قرية عامر',
    matchedAssociationId: 'assoc-amer',
    matchConfidence: 0.98,
    ureaOpening: null,
    ureaClosing: null,
    ureaSettlement: null,
    ureaExtractedDisbursed: null,
    nitrateOpening: null,
    nitrateClosing: null,
    nitrateSettlement: null,
    nitrateExtractedDisbursed: null,
    sulfateOpening: null,
    sulfateClosing: null,
    sulfateSettlement: null,
    sulfateExtractedDisbursed: null,
    disbursedMismatchWarnings: [],
    duplicateAssociationWarning: false,
    confidence: 0.9,
    needsReview: true,
    include: false,
    notes: '',
    ...overrides,
  };
}

test('mergeMatchedOcrRows merges 3 partial rows for the same associationId into 1 complete auto-included row', () => {
  const input: OcrRowMergeCandidate[] = [
    makeCandidate({
      rowIndex: 1,
      pageNumber: 1,
      ureaOpening: 1884,
      nitrateOpening: 0,
      sulfateOpening: 0,
      confidence: 0.91,
      rawConfidence: 0.91,
      notes: 'إيصال بداية اليوم',
    }),
    makeCandidate({
      rowIndex: 2,
      pageNumber: 2,
      ureaClosing: 1876,
      nitrateClosing: 0,
      sulfateClosing: 0,
      confidence: 0.96,
      rawConfidence: 0.96,
      notes: 'إيصال نهاية اليوم',
    }),
    makeCandidate({
      rowIndex: 3,
      pageNumber: 3,
      ureaSettlement: 8,
      nitrateSettlement: 0,
      sulfateSettlement: 0,
      ureaExtractedDisbursed: 8,
      nitrateExtractedDisbursed: 0,
      sulfateExtractedDisbursed: 0,
      confidence: 0.89,
      rawConfidence: 0.89,
      notes: 'إيصال التسوية',
    }),
  ];

  const merged = mergeMatchedOcrRows(input, 'full_sheet');
  assert.equal(merged.length, 1);

  const row = merged[0];
  assert.equal(row.rowIndex, 1);
  assert.equal(row.matchedAssociationId, 'assoc-amer');
  assert.deepEqual([row.ureaOpening, row.nitrateOpening, row.sulfateOpening], [1884, 0, 0]);
  assert.deepEqual([row.ureaClosing, row.nitrateClosing, row.sulfateClosing], [1876, 0, 0]);
  assert.deepEqual([row.ureaSettlement, row.nitrateSettlement, row.sulfateSettlement], [8, 0, 0]);
  assert.deepEqual(
    [row.ureaExtractedDisbursed, row.nitrateExtractedDisbursed, row.sulfateExtractedDisbursed],
    [8, 0, 0],
  );
  // Highest confidence among merged rows + all cells complete -> auto-included
  assert.equal(row.confidence, 0.96);
  assert.equal(row.duplicateAssociationWarning, false);
  assert.equal(row.mergeConflictWarning, undefined);
  assert.deepEqual(row.disbursedMismatchWarnings, []);
  assert.equal(row.needsReview, false);
  assert.equal(row.include, true);
  assert.equal(row.notes, 'إيصال بداية اليوم | إيصال نهاية اليوم | إيصال التسوية');
});

test('mergeMatchedOcrRows refuses silent merge on conflicting non-null values and flags both rows', () => {
  const input: OcrRowMergeCandidate[] = [
    makeCandidate({
      rowIndex: 1,
      ureaOpening: 1884,
      nitrateOpening: 0,
      sulfateOpening: 0,
      confidence: 0.95,
      notes: 'إيصال 1',
    }),
    makeCandidate({
      rowIndex: 2,
      ureaOpening: 1900, // Conflicts with 1884!
      ureaClosing: 1876,
      nitrateClosing: 0,
      sulfateClosing: 0,
      confidence: 0.94,
      notes: 'إيصال 2',
    }),
  ];

  const result = mergeMatchedOcrRows(input, 'full_sheet');
  assert.equal(result.length, 2);
  assert.equal(result[0].ureaOpening, 1884);
  assert.equal(result[1].ureaOpening, 1900);
  for (const r of result) {
    assert.equal(r.mergeConflictWarning, MERGE_CONFLICT_WARNING);
    assert.equal(r.duplicateAssociationWarning, true);
    assert.equal(r.needsReview, true);
    assert.equal(r.include, false);
  }
});

test('mergeMatchedOcrRows never merges unmatched rows (matchedAssociationId === null)', () => {
  const input: OcrRowMergeCandidate[] = [
    makeCandidate({
      rowIndex: 1,
      extractedName: 'جمعية غير معروفة',
      matchedAssociationId: null,
      matchConfidence: 0,
      ureaOpening: 500,
      nitrateOpening: 0,
      sulfateOpening: 0,
      notes: 'صف غير مطابق 1',
    }),
    makeCandidate({
      rowIndex: 2,
      extractedName: 'جمعية غير معروفة',
      matchedAssociationId: null,
      matchConfidence: 0,
      ureaClosing: 450,
      nitrateClosing: 0,
      sulfateClosing: 0,
      notes: 'صف غير مطابق 2',
    }),
  ];

  const result: SheetOcrExtractedRow[] = mergeMatchedOcrRows(input, 'full_sheet');
  assert.equal(result.length, 2);
  assert.equal(result[0].matchedAssociationId, null);
  assert.equal(result[1].matchedAssociationId, null);
  assert.equal(result[0].ureaOpening, 500);
  assert.equal(result[0].ureaClosing, null);
  assert.equal(result[1].ureaOpening, null);
  assert.equal(result[1].ureaClosing, 450);
  assert.equal(result[0].needsReview, true);
  assert.equal(result[1].needsReview, true);
  assert.equal(result[0].include, false);
  assert.equal(result[1].include, false);
});

test('mergeMatchedOcrRows detects post-merge arithmetic mismatch across merged receipts', () => {
  const input: OcrRowMergeCandidate[] = [
    makeCandidate({
      rowIndex: 1,
      ureaOpening: 100,
      nitrateOpening: 0,
      sulfateOpening: 0,
      confidence: 0.95,
    }),
    makeCandidate({
      rowIndex: 2,
      ureaClosing: 80,
      nitrateClosing: 0,
      sulfateClosing: 0,
      confidence: 0.95,
    }),
    makeCandidate({
      rowIndex: 3,
      ureaSettlement: 20,
      nitrateSettlement: 0,
      sulfateSettlement: 0,
      ureaExtractedDisbursed: 25, // Disagrees with 100 - 80 = 20
      nitrateExtractedDisbursed: 0,
      sulfateExtractedDisbursed: 0,
      confidence: 0.95,
    }),
  ];

  const merged = mergeMatchedOcrRows(input, 'full_sheet');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].disbursedMismatchWarnings?.length, 1);
  assert.equal(merged[0].confidence, 0.75);
  assert.equal(merged[0].needsReview, true);
  assert.equal(merged[0].include, false);
});

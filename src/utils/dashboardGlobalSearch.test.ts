import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  AgriculturalAssociation,
  DailyDisbursementRow,
  DailyReport,
  FertilizerType,
  Governorate,
  GovernorateCenter,
} from '../types/domain.ts';
import { searchDashboardRecords } from './dashboardGlobalSearch.ts';

const GOVERNORATES: Governorate[] = [
  { id: 'gov-ismailia', code: 'ISM', nameAr: 'الإسماعيلية', region: 'القناة', isActive: true },
  { id: 'gov-sharqia', code: 'SHR', nameAr: 'الشرقية', region: 'الدلتا', isActive: true },
];

const CENTERS: GovernorateCenter[] = [
  { id: 'ctr-qantara', governorateId: 'gov-ismailia', code: 'QNT', nameAr: 'القنطرة غرب', isActive: true },
  { id: 'ctr-zagazig', governorateId: 'gov-sharqia', code: 'ZAG', nameAr: 'الزقازيق', isActive: true },
];

const FERTILIZERS: FertilizerType[] = [
  { id: 'f-urea', code: 'urea', nameAr: 'يوريا', sortOrder: 1, bagWeightKg: 50, isActive: true },
  { id: 'f-nitrate', code: 'nitrate', nameAr: 'نترات', sortOrder: 2, bagWeightKg: 50, isActive: true },
  { id: 'f-sulfate', code: 'sulfate', nameAr: 'سلفات', sortOrder: 3, bagWeightKg: 50, isActive: true },
];

const ASSOCIATIONS: AgriculturalAssociation[] = [
  {
    id: 'assoc-1',
    code: 'ISM-001',
    nameAr: 'جمعية الأمل الزراعية',
    normalizedName: 'جمعيه الامل الزراعيه',
    governorateId: 'gov-ismailia',
    centerId: 'ctr-qantara',
    managerName: 'أحمد حسن',
    managerPhone: '01012345678',
    sortOrder: 1,
    isActive: true,
  },
  {
    id: 'assoc-2',
    code: 'ISM-002',
    nameAr: 'جمعية النور للتنمية',
    normalizedName: 'جمعيه النور للتنميه',
    governorateId: 'gov-ismailia',
    centerId: 'ctr-qantara',
    managerName: 'محمود علي',
    managerPhone: '01099887766',
    sortOrder: 2,
    isActive: false,
  },
  {
    id: 'assoc-3',
    code: 'SHR-010',
    nameAr: 'جمعية أمل الشرقية',
    normalizedName: 'جمعيه امل الشرقيه',
    governorateId: 'gov-sharqia',
    centerId: 'ctr-zagazig',
    managerName: 'إبراهيم سالم',
    managerPhone: '01233445566',
    sortOrder: 1,
    isActive: true,
  },
];

const REPORTS: DailyReport[] = [
  {
    id: 'rep-ism-old',
    governorateId: 'gov-ismailia',
    reportDate: '2026-05-01',
    status: 'approved',
    createdByUid: 'u1',
    createdByName: 'مشرف الإسماعيلية',
    centralSyncStatus: 'synced',
    createdAt: '2026-05-01T10:00:00Z',
    updatedAt: '2026-05-01T12:00:00Z',
  },
  {
    id: 'rep-ism-new',
    governorateId: 'gov-ismailia',
    reportDate: '2026-05-12',
    status: 'under_review',
    createdByUid: 'u1',
    createdByName: 'مشرف الإسماعيلية',
    centralSyncStatus: 'pending',
    createdAt: '2026-05-12T10:00:00Z',
    updatedAt: '2026-05-12T12:00:00Z',
  },
  {
    id: 'rep-shr-new',
    governorateId: 'gov-sharqia',
    reportDate: '2026-05-15',
    status: 'completed',
    createdByUid: 'u2',
    createdByName: 'مشرف الشرقية',
    centralSyncStatus: 'pending',
    createdAt: '2026-05-15T10:00:00Z',
    updatedAt: '2026-05-15T12:00:00Z',
  },
];

const DISBURSEMENTS: DailyDisbursementRow[] = [
  {
    id: 'd-1',
    reportId: 'rep-ism-old',
    governorateId: 'gov-ismailia',
    associationId: 'assoc-1',
    fertilizerCode: 'urea',
    openingBalance: 200,
    closingBalance: 150,
    settlementQty: 50,
    actualDisbursed: 50,
    variance: 0,
    varianceReason: '',
    updatedAt: '2026-05-01T12:00:00Z',
  },
  {
    id: 'd-2',
    reportId: 'rep-ism-new',
    governorateId: 'gov-ismailia',
    associationId: 'assoc-1',
    fertilizerCode: 'urea',
    openingBalance: 150,
    closingBalance: 110,
    settlementQty: 35,
    actualDisbursed: 40,
    variance: 5,
    varianceReason: 'صرف طارئ للمزارعين',
    updatedAt: '2026-05-12T12:00:00Z',
  },
  {
    id: 'd-3',
    reportId: 'rep-ism-new',
    governorateId: 'gov-ismailia',
    associationId: 'assoc-1',
    fertilizerCode: 'nitrate',
    openingBalance: 90,
    closingBalance: 70,
    settlementQty: 20,
    actualDisbursed: 20,
    variance: 0,
    varianceReason: '',
    updatedAt: '2026-05-12T12:00:00Z',
  },
  {
    id: 'd-4',
    reportId: 'rep-shr-new',
    governorateId: 'gov-sharqia',
    associationId: 'assoc-3',
    fertilizerCode: 'sulfate',
    openingBalance: 300,
    closingBalance: 260,
    settlementQty: 40,
    actualDisbursed: 40,
    variance: 0,
    varianceReason: '',
    updatedAt: '2026-05-15T12:00:00Z',
  },
];

describe('searchDashboardRecords', () => {
  it('returns empty results for blank or whitespace queries', () => {
    const res = searchDashboardRecords({
      query: '   ',
      governorates: GOVERNORATES,
      centers: CENTERS,
      associations: ASSOCIATIONS,
      reports: REPORTS,
      disbursements: DISBURSEMENTS,
      fertilizerTypes: FERTILIZERS,
    });
    assert.equal(res.totalMatched, 0);
    assert.equal(res.associations.length, 0);
    assert.equal(res.disbursements.length, 0);
  });

  it('normalizes Arabic hamza, taa marbuta, and tashkeel when matching associations and attaches latest closing summary', () => {
    const res = searchDashboardRecords({
      query: 'الامل الزراعيه',
      governorates: GOVERNORATES,
      centers: CENTERS,
      associations: ASSOCIATIONS,
      reports: REPORTS,
      disbursements: DISBURSEMENTS,
      fertilizerTypes: FERTILIZERS,
    });

    assert.equal(res.totalAssociationsMatched, 1);
    assert.equal(res.associations[0].association.id, 'assoc-1');
    assert.equal(res.associations[0].governorateName, 'الإسماعيلية');
    assert.equal(res.associations[0].centerName, 'القنطرة غرب');
    // Latest urea closing is 110 (from 2026-05-12), not 150 (from 2026-05-01)
    assert.deepEqual(res.associations[0].closingSummary, {
      urea: 110,
      nitrate: 70,
      sulfate: null,
      latestDate: '2026-05-12',
    });
  });

  it('supports multi-token cross-field queries and sorts recent disbursements newest-first', () => {
    const res = searchDashboardRecords({
      query: 'الاسماعيليه يوريا',
      governorates: GOVERNORATES,
      centers: CENTERS,
      associations: ASSOCIATIONS,
      reports: REPORTS,
      disbursements: DISBURSEMENTS,
      fertilizerTypes: FERTILIZERS,
    });

    assert.equal(res.totalDisbursementsMatched, 2);
    assert.equal(res.disbursements[0].disbursement.id, 'd-2');
    assert.equal(res.disbursements[0].reportDate, '2026-05-12');
    assert.equal(res.disbursements[1].disbursement.id, 'd-1');
    assert.equal(res.disbursements[1].reportDate, '2026-05-01');
  });

  it('matches Arabic-Indic digits for dates and association codes', () => {
    const dateRes = searchDashboardRecords({
      query: '٢٠٢٦-٠٥-١٥',
      governorates: GOVERNORATES,
      centers: CENTERS,
      associations: ASSOCIATIONS,
      reports: REPORTS,
      disbursements: DISBURSEMENTS,
      fertilizerTypes: FERTILIZERS,
    });
    assert.equal(dateRes.totalDisbursementsMatched, 1);
    assert.equal(dateRes.disbursements[0].disbursement.id, 'd-4');

    const codeRes = searchDashboardRecords({
      query: 'ISM-٠٠٢',
      governorates: GOVERNORATES,
      centers: CENTERS,
      associations: ASSOCIATIONS,
      reports: REPORTS,
      disbursements: DISBURSEMENTS,
      fertilizerTypes: FERTILIZERS,
    });
    assert.equal(codeRes.totalAssociationsMatched, 1);
    assert.equal(codeRes.associations[0].association.id, 'assoc-2');
  });

  it('matches disbursement rows with variance via Arabic variance keyword and reason', () => {
    const res = searchDashboardRecords({
      query: 'فرق طارئ',
      governorates: GOVERNORATES,
      centers: CENTERS,
      associations: ASSOCIATIONS,
      reports: REPORTS,
      disbursements: DISBURSEMENTS,
      fertilizerTypes: FERTILIZERS,
    });
    assert.equal(res.totalDisbursementsMatched, 1);
    assert.equal(res.disbursements[0].disbursement.id, 'd-2');
  });

  it('strictly enforces allowedGovernorateIds RBAC scoping', () => {
    const res = searchDashboardRecords({
      query: 'جمعيه',
      governorates: GOVERNORATES,
      centers: CENTERS,
      associations: ASSOCIATIONS,
      reports: REPORTS,
      disbursements: DISBURSEMENTS,
      fertilizerTypes: FERTILIZERS,
      allowedGovernorateIds: new Set(['gov-ismailia']),
    });

    assert.equal(res.totalAssociationsMatched, 2);
    assert.ok(res.associations.every((hit) => hit.association.governorateId === 'gov-ismailia'));
    assert.ok(res.disbursements.every((hit) => hit.governorateId === 'gov-ismailia'));
  });

  it('filters displayed hits by scope while preserving cross-tab match counts', () => {
    const res = searchDashboardRecords({
      query: 'الامل',
      scope: 'disbursements',
      governorates: GOVERNORATES,
      centers: CENTERS,
      associations: ASSOCIATIONS,
      reports: REPORTS,
      disbursements: DISBURSEMENTS,
      fertilizerTypes: FERTILIZERS,
    });

    assert.equal(res.associations.length, 0);
    assert.equal(res.totalAssociationsMatched, 1);
    assert.equal(res.disbursements.length, 3);
    assert.equal(res.totalDisbursementsMatched, 3);
  });
});

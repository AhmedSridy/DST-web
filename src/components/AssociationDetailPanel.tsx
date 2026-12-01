import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  Copy,
  Edit3,
  History,
  Loader2,
  Save,
  Warehouse,
} from 'lucide-react';
import { useAppData } from '../context/AppDataContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { getTodayDateIso } from '../data/seedData.ts';
import type { AgriculturalAssociation } from '../types/domain.ts';
import { computeBalancesReport } from '../utils/analytics.ts';
import {
  BALANCE_FERTILIZER_ORDER,
  buildAssociationBalanceRows,
  getAssociationBalanceHistory,
  getAssociationBalancesForDate,
  parseBalanceInputValue,
} from '../utils/associationBalance.ts';
import { bagsToTons, formatNumberAr } from '../utils/calculations.ts';
import { canAccessGovernorate, hasGranularAccess, STATUS_LABELS_AR } from '../utils/rbac.ts';

interface AssociationDetailPanelProps {
  association: AgriculturalAssociation;
  backLabel: string;
  initialDate?: string;
  onBack: () => void;
  onEditAssociation?: (assoc: AgriculturalAssociation) => void;
}

export const AssociationDetailPanel: React.FC<AssociationDetailPanelProps> = ({
  association,
  backLabel,
  initialDate,
  onBack,
  onEditAssociation,
}) => {
  const { profile } = useAuth();
  const {
    governorates,
    centers,
    villages,
    fertilizerTypes,
    reports,
    disbursements,
    saveDisbursementsBatch,
    pushToast,
  } = useAppData();

  const [balanceDate, setBalanceDate] = useState<string>(initialDate || getTodayDateIso());
  const [ureaInput, setUreaInput] = useState<string>('');
  const [nitrateInput, setNitrateInput] = useState<string>('');
  const [sulfateInput, setSulfateInput] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  const gov = useMemo(
    () => governorates.find((g) => g.id === association.governorateId),
    [association.governorateId, governorates],
  );
  const center = useMemo(
    () => centers.find((c) => c.id === association.centerId),
    [association.centerId, centers],
  );
  const village = useMemo(
    () => villages.find((v) => v.id === association.villageId),
    [association.villageId, villages],
  );

  const isActive = association.isActive !== false && association.active !== false;
  const canEditBalances =
    hasGranularAccess(profile, 'canEdit') &&
    canAccessGovernorate(profile, association.governorateId);
  const canManageAssoc = hasGranularAccess(profile, 'canManageAssociations');

  const todayIso = getTodayDateIso();

  // Latest recorded balance for this association across all dates up to today/latest
  const history = useMemo(
    () =>
      getAssociationBalanceHistory({
        associationId: association.id,
        reports,
        disbursements,
      }),
    [association.id, disbursements, reports],
  );

  const latestUpToDate = useMemo(() => {
    const maxHistoryDate = history[0]?.reportDate;
    return maxHistoryDate && maxHistoryDate > todayIso ? maxHistoryDate : todayIso;
  }, [history, todayIso]);

  const currentBalance = useMemo(() => {
    if (!gov) return null;
    const summary = computeBalancesReport({
      governorates: [gov],
      associations: [association],
      reports,
      disbursements,
      upToDate: latestUpToDate,
    });
    return summary.byGovernorate[0]?.associations[0] || null;
  }, [association, disbursements, gov, latestUpToDate, reports]);

  const reportIdForDate = `rep-${association.governorateId}-${balanceDate}`;
  const reportForDate = useMemo(
    () => reports.find((r) => r.id === reportIdForDate),
    [reportIdForDate, reports],
  );
  const isApprovedLocked =
    reportForDate?.status === 'approved' && profile?.role !== 'admin';

  const existingOnDate = useMemo(
    () =>
      getAssociationBalancesForDate({
        governorateId: association.governorateId,
        associationId: association.id,
        reportDate: balanceDate,
        disbursements,
      }),
    [association.governorateId, association.id, balanceDate, disbursements],
  );

  const hasExistingSheetColumnsOnDate = useMemo(() => {
    return disbursements.some(
      (d) =>
        d.reportId === reportIdForDate &&
        d.associationId === association.id &&
        (d.openingBalance !== null || d.settlementQty !== null),
    );
  }, [association.id, disbursements, reportIdForDate]);

  // Sync form inputs whenever the selected association or selected date changes
  useEffect(() => {
    setUreaInput(existingOnDate.urea !== null ? String(existingOnDate.urea) : '');
    setNitrateInput(existingOnDate.nitrate !== null ? String(existingOnDate.nitrate) : '');
    setSulfateInput(existingOnDate.sulfate !== null ? String(existingOnDate.sulfate) : '');
    setFormError(null);
  }, [
    association.id,
    balanceDate,
    existingOnDate.nitrate,
    existingOnDate.sulfate,
    existingOnDate.urea,
  ]);

  const parsedPreview = useMemo(() => {
    const u = parseBalanceInputValue(ureaInput);
    const n = parseBalanceInputValue(nitrateInput);
    const s = parseBalanceInputValue(sulfateInput);
    const hasInvalid = !u.valid || !n.valid || !s.valid;
    const totalBags = (u.value ?? 0) + (n.value ?? 0) + (s.value ?? 0);
    const hasAnyValue = u.value !== null || n.value !== null || s.value !== null;

    const ureaWeight = fertilizerTypes.find((f) => f.code === 'urea')?.bagWeightKg;
    const nitrateWeight = fertilizerTypes.find((f) => f.code === 'nitrate')?.bagWeightKg;
    const sulfateWeight = fertilizerTypes.find((f) => f.code === 'sulfate')?.bagWeightKg;
    const totalTons =
      (u.value !== null ? bagsToTons(u.value, ureaWeight) ?? 0 : 0) +
      (n.value !== null ? bagsToTons(n.value, nitrateWeight) ?? 0 : 0) +
      (s.value !== null ? bagsToTons(s.value, sulfateWeight) ?? 0 : 0);

    return {
      u,
      n,
      s,
      hasInvalid,
      hasAnyValue,
      totalBags: Number(totalBags.toFixed(3)),
      totalTons: Number(totalTons.toFixed(3)),
    };
  }, [fertilizerTypes, nitrateInput, sulfateInput, ureaInput]);

  const handleCopyLatestBalance = () => {
    if (!currentBalance || !currentBalance.hasAnyRecord) return;
    setUreaInput(currentBalance.urea !== null ? String(currentBalance.urea) : '');
    setNitrateInput(currentBalance.nitrate !== null ? String(currentBalance.nitrate) : '');
    setSulfateInput(currentBalance.sulfate !== null ? String(currentBalance.sulfate) : '');
    setFormError(null);
  };

  const handleSaveBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!canEditBalances) {
      setFormError('ليس لديك صلاحية تعديل رصيد هذه الجمعية.');
      return;
    }
    if (isApprovedLocked) {
      setFormError(
        'كشف هذا التاريخ معتمد نهائيًا ولا يمكن تعديله إلا بواسطة مدير النظام. اختر تاريخًا آخر غير معتمد.',
      );
      return;
    }

    if (!parsedPreview.u.valid) {
      setFormError(`يوريا: ${parsedPreview.u.error}`);
      return;
    }
    if (!parsedPreview.n.valid) {
      setFormError(`نترات: ${parsedPreview.n.error}`);
      return;
    }
    if (!parsedPreview.s.valid) {
      setFormError(`سلفات: ${parsedPreview.s.error}`);
      return;
    }

    const built = buildAssociationBalanceRows({
      governorateId: association.governorateId,
      associationId: association.id,
      reportDate: balanceDate,
      balances: {
        urea: parsedPreview.u.value,
        nitrate: parsedPreview.n.value,
        sulfate: parsedPreview.s.value,
      },
      existingDisbursements: disbursements,
    });

    if (!built.ok) {
      setFormError(built.error);
      return;
    }

    setSaving(true);
    try {
      await saveDisbursementsBatch({
        governorateId: association.governorateId,
        reportDate: balanceDate,
        rows: built.rows,
      });
      pushToast({
        type: 'success',
        title: `تم حفظ رصيد جمعية ${association.nameAr}`,
        description: `بتاريخ ${balanceDate} — الإجمالي: ${formatNumberAr(parsedPreview.totalBags)} شيكارة`,
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'تعذر حفظ رصيد الجمعية.';
      setFormError(msg);
      pushToast({ type: 'error', title: 'تعذر حفظ رصيد الجمعية', description: msg });
    } finally {
      setSaving(false);
    }
  };

  const inputsByCode = {
    urea: { value: ureaInput, setter: setUreaInput, accent: 'text-emerald-800 dark:text-emerald-400' },
    nitrate: { value: nitrateInput, setter: setNitrateInput, accent: 'text-teal-800 dark:text-teal-400' },
    sulfate: { value: sulfateInput, setter: setSulfateInput, accent: 'text-slate-800 dark:text-slate-200' },
  } as const;

  return (
    <div className="space-y-5">
      {/* Top Header & Back Button */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
            <span>{backLabel}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {isActive ? (
              <span className="inline-flex items-center rounded px-2.5 py-1 text-xs font-bold bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300">
                ✔ جمعية نشطة
              </span>
            ) : (
              <span className="inline-flex items-center rounded px-2.5 py-1 text-xs font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                ⛔ موقوفة
              </span>
            )}
            {onEditAssociation && canManageAssoc && (
              <button
                type="button"
                onClick={() => onEditAssociation(association)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>تعديل بيانات الجمعية</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Building2 className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                  {association.nameAr}
                </h2>
                <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-mono-num font-bold text-emerald-900 dark:text-emerald-400">
                  {association.code}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                محافظة {gov?.nameAr || association.governorateId} ·{' '}
                {center?.nameAr || 'نقطة توزيع عامة'}
                {village ? ` · ${village.nameAr}` : ''}
                {association.managerName ? ` · المدير: ${association.managerName}` : ''}
                {association.managerPhone ? ` (${association.managerPhone})` : ''}
              </p>
              {association.notes && (
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  ملاحظات: {association.notes}
                </p>
              )}
            </div>
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 sm:text-left">
            <span>آخر تحديث للرصيد: </span>
            <strong className="font-mono-num text-slate-800 dark:text-slate-200">
              {currentBalance?.lastUpdatedDate || 'لم يُسجل بعد'}
            </strong>
          </div>
        </div>
      </div>

      {/* Current Balance Summary Cards (Fixed Order: Urea -> Nitrate -> Sulfate -> Total) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            رصيد يوريا الحالي
          </span>
          <p className="mt-1 text-2xl font-bold font-mono-num text-emerald-800 dark:text-emerald-400">
            {currentBalance && currentBalance.urea !== null
              ? formatNumberAr(currentBalance.urea)
              : '—'}
          </p>
          <span className="text-[11px] text-slate-400">شيكارة</span>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            رصيد نترات الحالي
          </span>
          <p className="mt-1 text-2xl font-bold font-mono-num text-teal-800 dark:text-teal-400">
            {currentBalance && currentBalance.nitrate !== null
              ? formatNumberAr(currentBalance.nitrate)
              : '—'}
          </p>
          <span className="text-[11px] text-slate-400">شيكارة</span>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            رصيد سلفات الحالي
          </span>
          <p className="mt-1 text-2xl font-bold font-mono-num text-slate-800 dark:text-slate-200">
            {currentBalance && currentBalance.sulfate !== null
              ? formatNumberAr(currentBalance.sulfate)
              : '—'}
          </p>
          <span className="text-[11px] text-slate-400">شيكارة</span>
        </div>

        <div className="bg-emerald-900 text-white rounded-xl p-4">
          <span className="text-xs font-semibold text-emerald-200">إجمالي رصيد الجمعية</span>
          <p className="mt-1 text-2xl font-bold font-mono-num">
            {currentBalance && currentBalance.hasAnyRecord
              ? formatNumberAr(currentBalance.total)
              : '—'}
          </p>
          <span className="text-[11px] text-emerald-200">شيكارة (يوريا + نترات + سلفات)</span>
        </div>
      </div>

      {/* Set / Update Association Balance Form */}
      {canEditBalances ? (
        <form
          onSubmit={(e) => void handleSaveBalance(e)}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4 sm:p-5 space-y-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Warehouse className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  تسجيل / تعديل رصيد الجمعية
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  أدخل الرصيد الحالي للجمعية (شيكارة) بالتاريخ المحدد ليتم اعتماده تلقائيًا في شاشة الأرصدة وكشف الصرف والتقارير.
                </p>
              </div>
            </div>

            {currentBalance?.hasAnyRecord && !existingOnDate.hasRecordOnDate && (
              <button
                type="button"
                onClick={handleCopyLatestBalance}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>نسخ آخر رصيد مسجل</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <label className="space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                تاريخ الرصيد
              </span>
              <input
                type="date"
                aria-label="تاريخ رصيد الجمعية"
                value={balanceDate}
                onChange={(e) => setBalanceDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 font-mono-num text-sm dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </label>

            {BALANCE_FERTILIZER_ORDER.map((fert) => {
              const ctrl = inputsByCode[fert.code];
              return (
                <label key={fert.code} className="space-y-1">
                  <span className={`font-bold ${ctrl.accent}`}>
                    رصيد {fert.nameAr} (شيكارة)
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    aria-label={`رصيد ${fert.nameAr} للجمعية`}
                    value={ctrl.value}
                    disabled={isApprovedLocked || saving}
                    onChange={(e) => {
                      ctrl.setter(e.target.value);
                      setFormError(null);
                    }}
                    placeholder="مثال: 250"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 font-mono-num text-sm text-left dark:text-slate-100 focus:border-emerald-600 focus:outline-none disabled:opacity-50"
                  />
                </label>
              );
            })}
          </div>

          {hasExistingSheetColumnsOnDate && (
            <p className="rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 px-3 py-2 text-[11px] text-sky-900 dark:text-sky-200">
              يوجد لهذا التاريخ بيانات في كشف الصرف اليومي (بداية اليوم / التسوية) — حفظ الرصيد هنا سيحدّث «نهاية اليوم (الرصيد)» فقط دون المساس ببقية الخانات.
            </p>
          )}

          {isApprovedLocked && (
            <p
              role="alert"
              className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-amber-900 dark:text-amber-200 font-semibold flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                كشف تاريخ {balanceDate} معتمد نهائيًا ولا يمكن تعديله إلا بواسطة مدير النظام. يمكنك اختيار تاريخ آخر لتسجيل الرصيد.
              </span>
            </p>
          )}

          {formError && (
            <p
              role="alert"
              className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-rose-800 dark:text-rose-200 font-semibold"
            >
              ⚠ {formError}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
              <span>
                إجمالي الرصيد المُدخل:{' '}
                <strong className="font-mono-num text-emerald-800 dark:text-emerald-400">
                  {parsedPreview.hasAnyValue && !parsedPreview.hasInvalid
                    ? `${formatNumberAr(parsedPreview.totalBags)} شيكارة`
                    : '—'}
                </strong>
              </span>
              {parsedPreview.hasAnyValue && !parsedPreview.hasInvalid && parsedPreview.totalTons > 0 && (
                <span>
                  المكافئ بالطن:{' '}
                  <strong className="font-mono-num text-slate-800 dark:text-slate-200">
                    {formatNumberAr(parsedPreview.totalTons)} طن
                  </strong>
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={saving || isApprovedLocked}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50 transition-colors"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>{saving ? 'جارٍ حفظ الرصيد...' : 'حفظ رصيد الجمعية'}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
          وضع الاطلاع فقط — صلاحية تعديل رصيد الجمعية متاحة للموظف الميداني والمشرف ومدير النظام ضمن المحافظات المصرح بها.
        </div>
      )}

      {/* Historical Balances Table for this Association */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              سجل أرصدة الجمعية ({formatNumberAr(history.length)})
            </h3>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            مرتب من الأحدث إلى الأقدم
          </span>
        </div>

        <div className="overflow-x-auto">
          {history.length === 0 ? (
            <p className="px-4 py-6 text-xs text-center text-slate-500 dark:text-slate-400">
              لم يُسجل رصيد لهذه الجمعية بعد. استخدم النموذج أعلاه لإدخال أول رصيد لها.
            </p>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700">
                  <th className="px-3 py-2.5 text-right">التاريخ</th>
                  <th className="px-3 py-2.5 text-center">يوريا</th>
                  <th className="px-3 py-2.5 text-center">نترات</th>
                  <th className="px-3 py-2.5 text-center">سلفات</th>
                  <th className="px-3 py-2.5 text-center">الإجمالي</th>
                  <th className="px-3 py-2.5 text-center">الحالة</th>
                  {canEditBalances && <th className="px-3 py-2.5 text-center">إجراء</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                {history.map((item) => (
                  <tr
                    key={item.reportId}
                    className={
                      item.reportDate === balanceDate
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
                    }
                  >
                    <td className="px-3 py-2.5 font-mono-num font-bold text-slate-900 dark:text-slate-100">
                      {item.reportDate}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono-num dark:text-slate-200">
                      {item.urea === null ? '—' : formatNumberAr(item.urea)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono-num dark:text-slate-200">
                      {item.nitrate === null ? '—' : formatNumberAr(item.nitrate)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono-num dark:text-slate-200">
                      {item.sulfate === null ? '—' : formatNumberAr(item.sulfate)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono-num font-bold text-emerald-800 dark:text-emerald-400">
                      {formatNumberAr(item.total)}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <span className="inline-block rounded px-2 py-0.5 text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {STATUS_LABELS_AR[item.reportStatus] || item.reportStatus}
                      </span>
                    </td>
                    {canEditBalances && (
                      <td className="px-3 py-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => setBalanceDate(item.reportDate)}
                          className="rounded border border-slate-300 dark:border-slate-600 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          تعديل
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpLeft,
  CalendarRange,
  Check,
  SlidersHorizontal,
  Target,
  X,
} from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  DailyDisbursementRow,
  DailyReport,
  Governorate,
} from '../types/domain.ts';
import { formatNumberAr } from '../utils/calculations.ts';
import {
  computeWeeklyDisbursementVsTarget,
  DEFAULT_WEEKLY_TARGET,
  loadWeeklyTargetFromStorage,
  saveWeeklyTargetToStorage,
  type WeeklyDayPoint,
  type WeeklyDisbursementTarget,
  type WeeklyFertilizerVsTargetPoint,
} from '../utils/weeklyTargetAnalytics.ts';

interface WeeklyDisbursementTargetChartsProps {
  reports: DailyReport[];
  disbursements: DailyDisbursementRow[];
  visibleGovernorates: Governorate[];
  allowedGovernorateIds: Set<string>;
  todayDate: string;
  scopeUserKey: string;
  onNavigateSheet: () => void;
}

type WeeklyChartMode = 'daily' | 'cumulative';

interface TooltipPayloadEntry<T> {
  payload?: T;
}

const DailyWeeklyTooltip: React.FC<{
  active?: boolean;
  payload?: Array<TooltipPayloadEntry<WeeklyDayPoint>>;
  mode: WeeklyChartMode;
}> = ({ active, payload, mode }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const actualVal = mode === 'daily' ? point.actualTotal : point.cumulativeActual;
  const targetVal = mode === 'daily' ? point.dailyTarget : point.cumulativeTarget;
  const delta = Number((actualVal - targetVal).toFixed(2));

  return (
    <div
      dir="rtl"
      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-sm space-y-1.5 min-w-[190px]"
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-1.5">
        <span className="font-bold text-slate-900 dark:text-slate-100">
          {point.dayLabelAr}
          {point.isToday ? ' (اليوم)' : ''}
        </span>
        <span className="font-mono-num tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
          {point.dateIso}
        </span>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-600 dark:text-slate-300">
            {mode === 'daily' ? 'المنصرف اليومي:' : 'التراكمي الفعلي:'}
          </span>
          <span className="font-mono-num tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
            {formatNumberAr(actualVal)} شيكارة
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-600 dark:text-slate-300">
            {mode === 'daily' ? 'المستهدف اليومي:' : 'المسار المستهدف:'}
          </span>
          <span className="font-mono-num tabular-nums font-semibold text-amber-700 dark:text-amber-400">
            {formatNumberAr(targetVal)} شيكارة
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">الفرق:</span>
          <span
            className={`font-mono-num tabular-nums font-semibold ${
              delta >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {delta > 0 ? '+' : ''}
            {formatNumberAr(delta)} شيكارة
          </span>
        </div>
      </div>

      {mode === 'daily' && point.actualTotal > 0 && (
        <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            يوريا <strong className="font-mono-num text-slate-700 dark:text-slate-200">{formatNumberAr(point.urea)}</strong>
          </span>
          <span>·</span>
          <span>
            نترات <strong className="font-mono-num text-slate-700 dark:text-slate-200">{formatNumberAr(point.nitrate)}</strong>
          </span>
          <span>·</span>
          <span>
            سلفات <strong className="font-mono-num text-slate-700 dark:text-slate-200">{formatNumberAr(point.sulfate)}</strong>
          </span>
        </div>
      )}
    </div>
  );
};

const FertilizerTargetTooltip: React.FC<{
  active?: boolean;
  payload?: Array<TooltipPayloadEntry<WeeklyFertilizerVsTargetPoint>>;
}> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;

  return (
    <div
      dir="rtl"
      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-sm space-y-1.5 min-w-[180px]"
    >
      <div className="font-bold text-slate-900 dark:text-slate-100 border-b border-slate-100 dark:border-slate-800 pb-1">
        صنف {item.nameAr}
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-slate-300">المنصرف هذا الأسبوع:</span>
        <span className="font-mono-num tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
          {formatNumberAr(item.actual)} شيكارة
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-600 dark:text-slate-300">المستهدف الأسبوعي:</span>
        <span className="font-mono-num tabular-nums font-semibold text-slate-800 dark:text-slate-200">
          {formatNumberAr(item.target)} شيكارة
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-500 dark:text-slate-400">نسبة التحقيق:</span>
        <span className="font-mono-num tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
          {item.attainmentPct}%
        </span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-slate-500 dark:text-slate-400">المتبقي للمستهدف:</span>
        <span className="font-mono-num tabular-nums text-slate-700 dark:text-slate-300">
          {formatNumberAr(item.remaining)} شيكارة
        </span>
      </div>
    </div>
  );
};

export const WeeklyDisbursementTargetCharts: React.FC<WeeklyDisbursementTargetChartsProps> = ({
  reports,
  disbursements,
  visibleGovernorates,
  allowedGovernorateIds,
  todayDate,
  scopeUserKey,
  onNavigateSheet,
}) => {
  const [chartMode, setChartMode] = useState<WeeklyChartMode>('daily');
  const [govFilter, setGovFilter] = useState<string>('all');
  const [editingTarget, setEditingTarget] = useState<boolean>(false);

  const storageScopeKey = `${scopeUserKey || 'org'}_${govFilter}`;
  const [weeklyTarget, setWeeklyTarget] = useState<WeeklyDisbursementTarget>(() =>
    loadWeeklyTargetFromStorage(storageScopeKey),
  );
  const [draftUrea, setDraftUrea] = useState<string>(String(weeklyTarget.urea));
  const [draftNitrate, setDraftNitrate] = useState<string>(String(weeklyTarget.nitrate));
  const [draftSulfate, setDraftSulfate] = useState<string>(String(weeklyTarget.sulfate));

  useEffect(() => {
    const loaded = loadWeeklyTargetFromStorage(storageScopeKey);
    setWeeklyTarget(loaded);
    setDraftUrea(String(loaded.urea));
    setDraftNitrate(String(loaded.nitrate));
    setDraftSulfate(String(loaded.sulfate));
    setEditingTarget(false);
  }, [storageScopeKey]);

  const weeklyStats = useMemo(
    () =>
      computeWeeklyDisbursementVsTarget({
        reports,
        disbursements,
        todayDate,
        weeklyTarget,
        allowedGovernorateIds,
        governorateFilter: govFilter,
      }),
    [allowedGovernorateIds, disbursements, govFilter, reports, todayDate, weeklyTarget],
  );

  const handleSaveTarget = (e: React.FormEvent) => {
    e.preventDefault();
    const saved = saveWeeklyTargetToStorage(storageScopeKey, {
      urea: Number(draftUrea),
      nitrate: Number(draftNitrate),
      sulfate: Number(draftSulfate),
    });
    setWeeklyTarget(saved);
    setDraftUrea(String(saved.urea));
    setDraftNitrate(String(saved.nitrate));
    setDraftSulfate(String(saved.sulfate));
    setEditingTarget(false);
  };

  const handleResetTarget = () => {
    const saved = saveWeeklyTargetToStorage(storageScopeKey, DEFAULT_WEEKLY_TARGET);
    setWeeklyTarget(saved);
    setDraftUrea(String(saved.urea));
    setDraftNitrate(String(saved.nitrate));
    setDraftSulfate(String(saved.sulfate));
    setEditingTarget(false);
  };

  const cappedProgress = Math.min(100, Math.max(0, weeklyStats.attainmentPct));

  return (
    <section
      aria-label="إجمالي كميات الأسمدة المصروفة خلال الأسبوع الحالي مقابل المستهدف"
      data-testid="weekly-target-charts-section"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5 space-y-5"
    >
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Target className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              صرف الأسمدة خلال الأسبوع الحالي مقابل المستهدف
            </h3>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <CalendarRange className="w-3.5 h-3.5 text-slate-400" />
              الأسبوع الحالي:{' '}
              <span className="font-mono-num tabular-nums text-slate-700 dark:text-slate-300">
                {weeklyStats.weekStartDate}
              </span>
              {' ← '}
              <span className="font-mono-num tabular-nums text-slate-700 dark:text-slate-300">
                {weeklyStats.weekEndDate}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              اليوم {formatNumberAr(weeklyStats.daysElapsed)} من 7 أيام
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {visibleGovernorates.length > 1 && (
            <select
              aria-label="تصفية المخطط الأسبوعي حسب المحافظة"
              data-testid="weekly-chart-gov-filter"
              value={govFilter}
              onChange={(e) => setGovFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:border-emerald-600 focus:outline-none"
            >
              <option value="all">كل المحافظات</option>
              {visibleGovernorates.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nameAr}
                </option>
              ))}
            </select>
          )}

          {/* Chart Mode Segmented Switch */}
          <div
            role="group"
            aria-label="نمط عرض المخطط الأسبوعي"
            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-0.5"
          >
            <button
              type="button"
              onClick={() => setChartMode('daily')}
              data-testid="weekly-chart-mode-daily"
              className={`h-8 px-2.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                chartMode === 'daily'
                  ? 'bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              الأداء اليومي
            </button>
            <button
              type="button"
              onClick={() => setChartMode('cumulative')}
              data-testid="weekly-chart-mode-cumulative"
              className={`h-8 px-2.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                chartMode === 'cumulative'
                  ? 'bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              التراكمي مقابل المسار
            </button>
          </div>

          <button
            type="button"
            onClick={() => setEditingTarget((prev) => !prev)}
            data-testid="weekly-target-edit-btn"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>تعديل المستهدف</span>
          </button>
        </div>
      </div>

      {/* Inline Target Configuration Drawer */}
      {editingTarget && (
        <form
          onSubmit={handleSaveTarget}
          data-testid="weekly-target-editor-form"
          className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/30 p-3.5 flex flex-col md:flex-row md:items-end gap-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                مستهدف اليوريا (شيكارة)
              </label>
              <input
                type="number"
                min={0}
                step={1}
                required
                data-testid="weekly-target-input-urea"
                value={draftUrea}
                onChange={(e) => setDraftUrea(e.target.value)}
                className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-num text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                مستهدف النترات (شيكارة)
              </label>
              <input
                type="number"
                min={0}
                step={1}
                required
                data-testid="weekly-target-input-nitrate"
                value={draftNitrate}
                onChange={(e) => setDraftNitrate(e.target.value)}
                className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-num text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                مستهدف السلفات (شيكارة)
              </label>
              <input
                type="number"
                min={0}
                step={1}
                required
                data-testid="weekly-target-input-sulfate"
                value={draftSulfate}
                onChange={(e) => setDraftSulfate(e.target.value)}
                className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-num text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetTarget}
              className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              افتراضي
            </button>
            <button
              type="button"
              onClick={() => setEditingTarget(false)}
              aria-label="إغلاق تعديل المستهدف"
              className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
            <button
              type="submit"
              data-testid="weekly-target-save-btn"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-emerald-700 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <Check className="w-3.5 h-3.5" />
              حفظ
            </button>
          </div>
        </form>
      )}

      {/* Hairline-Divided Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
        <div className="py-3 sm:pl-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            إجمالي المنصرف هذا الأسبوع
          </p>
          <p
            data-testid="weekly-actual-total"
            className="mt-1 flex items-baseline gap-1.5 text-xl font-bold text-slate-900 dark:text-slate-100"
          >
            <span className="font-mono-num tabular-nums">
              {formatNumberAr(weeklyStats.actualTotal)}
            </span>
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">شيكارة</span>
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {weeklyStats.hasAnyActualData
              ? 'إجمالي اليوريا والنترات والسلفات المسجلة بالأسبوع'
              : 'لم تُسجَّل كميات منصرفة في الأسبوع الحالي بعد'}
          </p>
        </div>

        <div className="py-3 sm:px-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            المستهدف الأسبوعي المعتمد
          </p>
          <p
            data-testid="weekly-target-total"
            className="mt-1 flex items-baseline gap-1.5 text-xl font-bold text-slate-900 dark:text-slate-100"
          >
            <span className="font-mono-num tabular-nums">
              {formatNumberAr(weeklyStats.targetTotal)}
            </span>
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">شيكارة</span>
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            بمتوسط{' '}
            <span className="font-mono-num tabular-nums">
              {formatNumberAr(Math.round(weeklyStats.targetTotal / 7))}
            </span>{' '}
            شيكارة يوميًا
          </p>
        </div>

        <div className="py-3 sm:pr-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>نسبة تحقيق المستهدف</span>
            <span
              data-testid="weekly-attainment-pct"
              className={`font-mono-num tabular-nums font-bold ${
                weeklyStats.attainmentPct >= 100
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : weeklyStats.attainmentPct >= 60
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-700 dark:text-slate-200'
              }`}
            >
              {weeklyStats.attainmentPct}%
            </span>
          </div>
          <div className="mt-2 h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                weeklyStats.attainmentPct >= 100
                  ? 'bg-emerald-600'
                  : weeklyStats.attainmentPct >= 60
                    ? 'bg-emerald-500'
                    : 'bg-amber-500'
              }`}
              style={{ width: `${cappedProgress}%` }}
            />
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            {weeklyStats.surplusBags > 0 ? (
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                تجاوز المستهدف بمقدار{' '}
                <span className="font-mono-num tabular-nums">
                  +{formatNumberAr(weeklyStats.surplusBags)}
                </span>{' '}
                شيكارة
              </span>
            ) : (
              <>
                المتبقي لتحقيق المستهدف:{' '}
                <span className="font-mono-num tabular-nums font-semibold text-slate-700 dark:text-slate-300">
                  {formatNumberAr(weeklyStats.remainingBags)}
                </span>{' '}
                شيكارة
              </>
            )}
          </p>
        </div>
      </div>

      {/* Interactive Recharts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Main Daily / Cumulative vs Target Chart */}
        <div className="lg:col-span-7">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {chartMode === 'daily'
                ? 'المنصرف اليومي مقابل المستهدف اليومي (السبت ← الجمعة)'
                : 'المسار التراكمي للمنصرف مقابل المستهدف الأسبوعي'}
            </p>
            {!weeklyStats.hasAnyActualData && (
              <button
                type="button"
                onClick={onNavigateSheet}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
              >
                <span>تسجيل كشف اليوم</span>
                <ArrowUpLeft className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="h-64 w-full" dir="ltr" data-testid="weekly-main-recharts-container">
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === 'daily' ? (
                <ComposedChart
                  data={weeklyStats.dailySeries}
                  margin={{ top: 10, right: 12, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                  <XAxis
                    dataKey="dayLabelAr"
                    tick={{ fontSize: 12, fill: '#64748b' }}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip content={<DailyWeeklyTooltip mode="daily" />} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar
                    dataKey="actualTotal"
                    name="المنصرف الفعلي"
                    maxBarSize={38}
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  >
                    {weeklyStats.dailySeries.map((day) => (
                      <Cell
                        key={day.dateIso}
                        fill={
                          day.isToday
                            ? '#047857'
                            : day.actualTotal >= day.dailyTarget && day.dailyTarget > 0
                              ? '#10b981'
                              : '#0f766e'
                        }
                      />
                    ))}
                  </Bar>
                  <Line
                    type="monotone"
                    dataKey="dailyTarget"
                    name="المستهدف اليومي"
                    stroke="#d97706"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              ) : (
                <ComposedChart
                  data={weeklyStats.dailySeries}
                  margin={{ top: 10, right: 12, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                  <XAxis
                    dataKey="dayLabelAr"
                    tick={{ fontSize: 12, fill: '#64748b' }}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip content={<DailyWeeklyTooltip mode="cumulative" />} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Area
                    type="monotone"
                    dataKey="cumulativeActual"
                    name="التراكمي الفعلي"
                    stroke="#047857"
                    strokeWidth={2.5}
                    fill="#10b981"
                    fillOpacity={0.18}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="cumulativeTarget"
                    name="المسار المستهدف"
                    stroke="#d97706"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={{ r: 3, fill: '#d97706' }}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        {/* Fertilizer Breakdown vs Target BarChart */}
        <div className="lg:col-span-5">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2.5">
            المنصرف الأسبوعي مقابل المستهدف حسب الصنف (شيكارة)
          </p>
          <div className="h-64 w-full" dir="ltr" data-testid="weekly-fertilizer-recharts-container">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={weeklyStats.byFertilizer}
                margin={{ top: 10, right: 12, left: 0, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} />
                <XAxis dataKey="nameAr" tick={{ fontSize: 12, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip content={<FertilizerTargetTooltip />} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar
                  dataKey="target"
                  name="المستهدف الأسبوعي"
                  fill="#94a3b8"
                  maxBarSize={32}
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="actual"
                  name="المنصرف الفعلي"
                  fill="#047857"
                  maxBarSize={32}
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </section>
  );
};

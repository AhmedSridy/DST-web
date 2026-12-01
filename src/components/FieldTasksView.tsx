import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Edit3,
  FileText,
  ListPlus,
  MessageSquarePlus,
  MessageSquareText,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useAppData } from '../context/AppDataContext.tsx';
import { getTodayDateIso } from '../data/seedData.ts';
import type {
  FieldDailyTask,
  FieldTaskCategory,
  FieldTaskPriority,
} from '../types/domain.ts';
import { formatNumberAr } from '../utils/calculations.ts';
import {
  computeFieldTasksSummary,
  FIELD_TASK_ASSIGNEE_MAX_LENGTH,
  FIELD_TASK_CATEGORIES,
  FIELD_TASK_CATEGORY_LABELS_AR,
  FIELD_TASK_NOTES_MAX_LENGTH,
  FIELD_TASK_PRIORITIES,
  FIELD_TASK_PRIORITY_LABELS_AR,
  FIELD_TASK_TITLE_MAX_LENGTH,
  filterAndSortFieldTasks,
  validateFieldTaskInput,
  type FieldTaskStatusFilter,
} from '../utils/fieldTasks.ts';
import { getVisibleGovernorates } from '../utils/rbac.ts';

function formatCompletedTimeAr(iso: string | null): string {
  if (!iso) return '';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const FieldTasksView: React.FC = () => {
  const { profile } = useAuth();
  const {
    governorates,
    associations,
    fieldTasks,
    saveFieldTask,
    toggleFieldTaskCompleted,
    updateFieldTaskNotes,
    deleteFieldTask,
    createRoutineFieldTasks,
  } = useAppData();

  const today = getTodayDateIso();
  const visibleGovernorates = useMemo(
    () => getVisibleGovernorates(profile, governorates),
    [governorates, profile],
  );
  const visibleGovIds = useMemo(
    () => new Set(visibleGovernorates.map((g) => g.id)),
    [visibleGovernorates],
  );
  const defaultGovId = visibleGovernorates[0]?.id || 'gov-ismailia';

  const isViewer = profile?.role === 'viewer';

  // Filters
  const [selectedDate, setSelectedDate] = useState<string>(today);
  const [showAllDates, setShowAllDates] = useState<boolean>(false);
  const [govFilter, setGovFilter] = useState<string>(
    visibleGovernorates.length === 1 ? defaultGovId : 'all',
  );
  const [statusFilter, setStatusFilter] = useState<FieldTaskStatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FieldTaskCategory>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Create / Edit Form state
  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [formGovId, setFormGovId] = useState<string>(defaultGovId);
  const [formAssocId, setFormAssocId] = useState<string>('');
  const [formDate, setFormDate] = useState<string>(today);
  const [formTitle, setFormTitle] = useState<string>('');
  const [formCategory, setFormCategory] = useState<FieldTaskCategory>('disbursement_check');
  const [formPriority, setFormPriority] = useState<FieldTaskPriority>('normal');
  const [formAssignee, setFormAssignee] = useState<string>(profile?.displayName || '');
  const [formNotes, setFormNotes] = useState<string>('');
  const [formError, setFormError] = useState<string>('');
  const [savingForm, setSavingForm] = useState<boolean>(false);

  // Inline note editor state
  const [editingNotesTaskId, setEditingNotesTaskId] = useState<string | null>(null);
  const [draftNotes, setDraftNotes] = useState<string>('');
  const [savingNotesId, setSavingNotesId] = useState<string | null>(null);

  // Busy states & inline delete confirmation
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [addingRoutine, setAddingRoutine] = useState<boolean>(false);

  useEffect(() => {
    if (visibleGovernorates.length > 0 && !visibleGovIds.has(formGovId)) {
      setFormGovId(visibleGovernorates[0].id);
    }
  }, [formGovId, visibleGovIds, visibleGovernorates]);

  const govNameById = useMemo(
    () => new Map(governorates.map((g) => [g.id, g.nameAr])),
    [governorates],
  );
  const assocNameById = useMemo(
    () => new Map(associations.map((a) => [a.id, a.nameAr])),
    [associations],
  );

  const formAssociations = useMemo(
    () =>
      associations.filter(
        (a) => a.governorateId === formGovId && a.isActive !== false,
      ),
    [associations, formGovId],
  );

  const scopedTasks = useMemo(
    () => fieldTasks.filter((t) => visibleGovIds.has(t.governorateId)),
    [fieldTasks, visibleGovIds],
  );

  const baseDateGovTasks = useMemo(
    () =>
      filterAndSortFieldTasks(scopedTasks, {
        dateFilter: showAllDates ? 'all' : selectedDate,
        governorateFilter: govFilter,
        statusFilter: 'all',
        categoryFilter: 'all',
        searchQuery: '',
        associations,
      }),
    [associations, govFilter, scopedTasks, selectedDate, showAllDates],
  );

  const summary = useMemo(
    () => computeFieldTasksSummary(baseDateGovTasks),
    [baseDateGovTasks],
  );

  const visibleTasks = useMemo(
    () =>
      filterAndSortFieldTasks(scopedTasks, {
        dateFilter: showAllDates ? 'all' : selectedDate,
        governorateFilter: govFilter,
        statusFilter,
        categoryFilter,
        searchQuery,
        associations,
      }),
    [
      associations,
      categoryFilter,
      govFilter,
      scopedTasks,
      searchQuery,
      selectedDate,
      showAllDates,
      statusFilter,
    ],
  );

  const canManageTask = (task: FieldDailyTask): boolean => {
    if (!profile || profile.role === 'viewer') return false;
    if (
      profile.role === 'admin' ||
      profile.role === 'supervisor' ||
      profile.role === 'chief'
    ) {
      return true;
    }
    return task.createdByUid === profile.uid;
  };

  const openCreateForm = () => {
    setEditingTaskId(null);
    setFormGovId(govFilter !== 'all' ? govFilter : defaultGovId);
    setFormAssocId('');
    setFormDate(selectedDate || today);
    setFormTitle('');
    setFormCategory('disbursement_check');
    setFormPriority('normal');
    setFormAssignee(profile?.displayName || '');
    setFormNotes('');
    setFormError('');
    setFormOpen(true);
  };

  const openEditForm = (task: FieldDailyTask) => {
    setEditingTaskId(task.id);
    setFormGovId(task.governorateId);
    setFormAssocId(task.associationId || '');
    setFormDate(task.taskDate);
    setFormTitle(task.title);
    setFormCategory(task.category);
    setFormPriority(task.priority);
    setFormAssignee(task.assignedToName || '');
    setFormNotes(task.notes || '');
    setFormError('');
    setFormOpen(true);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const payload = {
      ...(editingTaskId ? { id: editingTaskId } : {}),
      governorateId: formGovId,
      associationId: formAssocId,
      taskDate: formDate,
      title: formTitle,
      category: formCategory,
      priority: formPriority,
      assignedToName: formAssignee,
      notes: formNotes,
    };
    const check = validateFieldTaskInput(payload);
    if (!check.ok) {
      setFormError(check.error);
      return;
    }
    setSavingForm(true);
    try {
      await saveFieldTask(payload);
      setFormOpen(false);
      setEditingTaskId(null);
      setFormTitle('');
      setFormNotes('');
      if (!showAllDates && formDate !== selectedDate) {
        setSelectedDate(formDate);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ المهمة.');
    } finally {
      setSavingForm(false);
    }
  };

  const handleToggleComplete = async (task: FieldDailyTask) => {
    if (isViewer || togglingId) return;
    setTogglingId(task.id);
    try {
      await toggleFieldTaskCompleted(task.id, !task.isCompleted);
    } finally {
      setTogglingId(null);
    }
  };

  const handleStartEditNotes = (task: FieldDailyTask) => {
    setEditingNotesTaskId(task.id);
    setDraftNotes(task.notes || '');
  };

  const handleSaveNotes = async (taskId: string) => {
    setSavingNotesId(taskId);
    try {
      await updateFieldTaskNotes(taskId, draftNotes);
      setEditingNotesTaskId(null);
      setDraftNotes('');
    } finally {
      setSavingNotesId(null);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    setDeletingId(taskId);
    try {
      await deleteFieldTask(taskId);
      setConfirmDeleteId(null);
      if (editingNotesTaskId === taskId) {
        setEditingNotesTaskId(null);
      }
    } finally {
      setDeletingId(null);
    }
  };

  const handleAddRoutineTasks = async () => {
    if (isViewer || addingRoutine) return;
    const targetGovId = govFilter !== 'all' ? govFilter : defaultGovId;
    const targetDate = showAllDates ? today : selectedDate;
    setAddingRoutine(true);
    try {
      await createRoutineFieldTasks({
        governorateId: targetGovId,
        taskDate: targetDate,
      });
    } finally {
      setAddingRoutine(false);
    }
  };

  const hasActiveFilters =
    statusFilter !== 'all' ||
    categoryFilter !== 'all' ||
    searchQuery.trim().length > 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            إدارة المهام اليومية للموظفين الميدانيين
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            متابعة تنفيذ المهام الميدانية اليومية، تحديد المهام المكتملة، وتوثيق الملاحظات النصية المرتبطة بكل مهمة
          </p>
        </div>

        {!isViewer && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleAddRoutineTasks()}
              disabled={addingRoutine}
              data-testid="field-tasks-routine-btn"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <ListPlus className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              {addingRoutine ? 'جارٍ الإضافة...' : 'المهام الروتينية لليوم'}
            </button>
            <button
              type="button"
              onClick={openCreateForm}
              data-testid="field-tasks-new-btn"
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              مهمة جديدة
            </button>
          </div>
        )}
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>نسبة الإنجاز</span>
            <ClipboardCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 font-mono-num tabular-nums">
            {summary.completionRate}%
          </p>
          <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
              style={{ width: `${summary.completionRate}%` }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>المهام المكتملة</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-800 dark:text-emerald-400 font-mono-num tabular-nums">
            {formatNumberAr(summary.completed)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            من إجمالي <span className="font-mono-num tabular-nums">{formatNumberAr(summary.total)}</span> مهمة{' '}
            {showAllDates ? 'مسجّلة' : `ليوم ${selectedDate}`}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>المهام قيد التنفيذ</span>
            <Clock
              className={`w-4 h-4 ${
                summary.urgentPending > 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 font-mono-num tabular-nums">
            {formatNumberAr(summary.pending)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {summary.urgentPending > 0 ? (
              <span className="text-rose-600 dark:text-rose-400 font-semibold">
                منها <span className="font-mono-num tabular-nums">{formatNumberAr(summary.urgentPending)}</span> عاجلة
              </span>
            ) : summary.pending === 0 && summary.total > 0 ? (
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                ✔ تم إنجاز جميع المهام
              </span>
            ) : (
              'لا توجد مهام عاجلة متأخرة'
            )}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>مهام بملاحظات ميدانية</span>
            <FileText className="w-4 h-4 text-slate-600 dark:text-slate-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 font-mono-num tabular-nums">
            {formatNumberAr(summary.withNotes)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            ملاحظات نصية موثّقة ومرتبطة بالمهام
          </p>
        </div>
      </div>

      {/* Create / Edit Task Form */}
      {formOpen && !isViewer && (
        <section
          aria-label={editingTaskId ? 'تعديل مهمة ميدانية' : 'إضافة مهمة ميدانية جديدة'}
          data-testid="field-task-form"
          className="bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {editingTaskId ? 'تعديل بيانات المهمة اليومية' : 'إضافة مهمة يومية جديدة'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingTaskId(null);
                setFormError('');
              }}
              aria-label="إغلاق النموذج"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-6">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  عنوان المهمة <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_TASK_TITLE_MAX_LENGTH}
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  data-testid="field-task-title-input"
                  placeholder="مثال: مراجعة أرصدة جمعية الإسماعيلية الجديدة ومطابقة اليوريا"
                  className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  تاريخ المهمة <span className="text-rose-600">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  المحافظة <span className="text-rose-600">*</span>
                </label>
                <select
                  value={formGovId}
                  disabled={Boolean(editingTaskId)}
                  onChange={(e) => {
                    setFormGovId(e.target.value);
                    setFormAssocId('');
                  }}
                  className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 disabled:opacity-60 focus:border-emerald-600 focus:outline-none"
                >
                  {visibleGovernorates.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.nameAr}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  التصنيف
                </label>
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value as FieldTaskCategory)}
                  className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                >
                  {FIELD_TASK_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {FIELD_TASK_CATEGORY_LABELS_AR[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  الأولوية
                </label>
                <select
                  value={formPriority}
                  onChange={(e) => setFormPriority(e.target.value as FieldTaskPriority)}
                  className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                >
                  {FIELD_TASK_PRIORITIES.map((prio) => (
                    <option key={prio} value={prio}>
                      {FIELD_TASK_PRIORITY_LABELS_AR[prio]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  الجمعية المرتبطة (اختياري)
                </label>
                <select
                  value={formAssocId}
                  onChange={(e) => setFormAssocId(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                >
                  <option value="">عام على مستوى المحافظة</option>
                  {formAssociations.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.nameAr}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  الموظف المكلف
                </label>
                <input
                  type="text"
                  maxLength={FIELD_TASK_ASSIGNEE_MAX_LENGTH}
                  value={formAssignee}
                  onChange={(e) => setFormAssignee(e.target.value)}
                  placeholder="اسم الموظف الميداني"
                  className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              <div className="md:col-span-12">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    ملاحظات نصية مرتبطة بالمهمة (اختياري)
                  </label>
                  <span className="text-[11px] font-mono-num tabular-nums text-slate-400 dark:text-slate-500">
                    {formNotes.length} / {FIELD_TASK_NOTES_MAX_LENGTH}
                  </span>
                </div>
                <textarea
                  rows={3}
                  maxLength={FIELD_TASK_NOTES_MAX_LENGTH}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  data-testid="field-task-notes-input"
                  placeholder="أضف تفاصيل ميدانية، أرقام بوليصات، أو ملاحظات لمتابعة التنفيذ..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
                />
              </div>
            </div>

            {formError && (
              <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-800 dark:text-rose-200">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingTaskId(null);
                  setFormError('');
                }}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingForm}
                data-testid="field-task-submit-btn"
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingForm
                  ? 'جارٍ الحفظ...'
                  : editingTaskId
                    ? 'حفظ التعديلات'
                    : 'إضافة المهمة'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Filter & Search Bar + Task List Container */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
        {/* Controls Toolbar */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            {/* Search Input */}
            <div className="relative flex-1 min-w-0">
              <Search
                className="pointer-events-none w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                data-testid="field-tasks-search-input"
                placeholder="ابحث في المهام أو الملاحظات الميدانية أو اسم الجمعية أو الموظف..."
                className="w-full h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 pr-9 pl-8 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="مسح البحث"
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Date & Scope Controls */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                type="date"
                aria-label="تاريخ المهام"
                value={selectedDate}
                disabled={showAllDates}
                onChange={(e) => {
                  setSelectedDate(e.target.value);
                  setShowAllDates(false);
                }}
                className="h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 px-2.5 text-xs font-mono-num text-slate-800 dark:text-slate-200 focus:border-emerald-600 focus:outline-none disabled:opacity-50"
              />

              <button
                type="button"
                onClick={() => {
                  if (showAllDates) {
                    setShowAllDates(false);
                    setSelectedDate(today);
                  } else {
                    setShowAllDates(true);
                  }
                }}
                className={`h-10 px-3 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                  showAllDates
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                {showAllDates ? 'كل الأيام' : 'عرض كل الأيام'}
              </button>

              {visibleGovernorates.length > 1 && (
                <select
                  aria-label="تصفية حسب المحافظة"
                  value={govFilter}
                  onChange={(e) => setGovFilter(e.target.value)}
                  className="h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:border-emerald-600 focus:outline-none"
                >
                  <option value="all">كل المحافظات</option>
                  {visibleGovernorates.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.nameAr}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="تصفية حسب التصنيف"
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(e.target.value as 'all' | FieldTaskCategory)
                }
                className="h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:border-emerald-600 focus:outline-none"
              >
                <option value="all">كل التصنيفات</option>
                {FIELD_TASK_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {FIELD_TASK_CATEGORY_LABELS_AR[cat]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Status Segmented Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="تصفية حسب حالة الإنجاز"
              className="flex items-center gap-1"
            >
              {(
                [
                  { id: 'all', label: 'الكل', count: summary.total },
                  { id: 'pending', label: 'قيد التنفيذ', count: summary.pending },
                  { id: 'completed', label: 'مكتملة', count: summary.completed },
                ] as const
              ).map((tab) => {
                const active = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    data-testid={`field-tasks-filter-${tab.id}`}
                    className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                        : 'bg-transparent text-slate-600 dark:text-slate-400 border-transparent hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="font-mono-num tabular-nums text-[11px] opacity-80">
                      {formatNumberAr(tab.count)}
                    </span>
                  </button>
                );
              })}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setCategoryFilter('all');
                  setSearchQuery('');
                }}
                className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                مسح الفلاتر
              </button>
            )}
          </div>
        </div>

        {/* Task List */}
        {visibleTasks.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-3">
            <ClipboardCheck className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
            <div>
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {hasActiveFilters
                  ? 'لا توجد مهام مطابقة لمعايير البحث أو التصفية الحالية'
                  : showAllDates
                    ? 'لم تُسجَّل مهام يومية ميدانية بعد'
                    : `لا توجد مهام مسجلة ليوم ${selectedDate}`}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {hasActiveFilters
                  ? 'جرّب تغيير حالة الإنجاز أو مسح عبارة البحث.'
                  : 'يمكنك إضافة المهام الروتينية القياسية بنقرة واحدة أو إنشاء مهمة مخصصة وتوثيق ملاحظاتها.'}
              </p>
            </div>
            {!hasActiveFilters && !isViewer && (
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleAddRoutineTasks()}
                  disabled={addingRoutine}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <ListPlus className="w-4 h-4" />
                  إضافة المهام الروتينية لليوم
                </button>
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <Plus className="w-4 h-4" />
                  إنشاء مهمة مخصصة
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {visibleTasks.map((task) => {
              const isEditingNotes = editingNotesTaskId === task.id;
              const isToggling = togglingId === task.id;
              const isSavingNotes = savingNotesId === task.id;
              const isDeleting = deletingId === task.id;
              const assocName = task.associationId
                ? assocNameById.get(task.associationId) || ''
                : '';
              const govName = govNameById.get(task.governorateId) || task.governorateId;
              const completedTime = formatCompletedTimeAr(task.completedAt);

              return (
                <article
                  key={task.id}
                  data-testid={`field-task-item-${task.id}`}
                  className={`p-4 sm:px-5 transition-colors ${
                    task.isCompleted
                      ? 'bg-slate-50/70 dark:bg-slate-950/35'
                      : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/35'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {/* Completion Checkbox */}
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={task.isCompleted}
                      aria-label={
                        task.isCompleted
                          ? `إلغاء إتمام المهمة: ${task.title}`
                          : `تحديد المهمة كمكتملة: ${task.title}`
                      }
                      disabled={isViewer || isToggling}
                      onClick={() => void handleToggleComplete(task)}
                      data-testid={`task-toggle-${task.id}`}
                      className={`mt-0.5 w-6 h-6 rounded-md border flex items-center justify-center shrink-0 transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-600/30 ${
                        task.isCompleted
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 hover:border-emerald-600'
                      } ${isViewer ? 'cursor-default opacity-75' : 'cursor-pointer'}`}
                    >
                      {task.isCompleted && <Check className="w-4 h-4 stroke-[2.5]" />}
                    </button>

                    {/* Task Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3
                            className={`text-sm font-semibold leading-snug ${
                              task.isCompleted
                                ? 'line-through text-slate-500 dark:text-slate-400'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {task.title}
                          </h3>

                          {/* Unboxed Metadata Line (Zero-Pill) */}
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                            <span>{FIELD_TASK_CATEGORY_LABELS_AR[task.category]}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                task.priority === 'urgent'
                                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                                  : task.priority === 'high'
                                    ? 'font-semibold text-amber-700 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              أولوية {FIELD_TASK_PRIORITY_LABELS_AR[task.priority]}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>محافظة {govName}</span>
                            {assocName && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-slate-700 dark:text-slate-300 font-medium">
                                  {assocName}
                                </span>
                              </>
                            )}
                            {task.assignedToName && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>المكلف: {task.assignedToName}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num tabular-nums">{task.taskDate}</span>
                          </p>

                          {task.isCompleted && (task.completedByName || completedTime) && (
                            <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                              ✔ أُنجزت
                              {task.completedByName ? ` بواسطة ${task.completedByName}` : ''}
                              {completedTime ? ` · الساعة ${completedTime}` : ''}
                            </p>
                          )}
                        </div>

                        {/* Row Actions */}
                        {!isViewer && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                isEditingNotes
                                  ? setEditingNotesTaskId(null)
                                  : handleStartEditNotes(task)
                              }
                              data-testid={`task-notes-btn-${task.id}`}
                              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
                            >
                              {task.notes ? (
                                <>
                                  <MessageSquareText className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                                  <span>تعديل الملاحظة</span>
                                </>
                              ) : (
                                <>
                                  <MessageSquarePlus className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                                  <span>إضافة ملاحظة</span>
                                </>
                              )}
                            </button>

                            {canManageTask(task) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditForm(task)}
                                  aria-label={`تعديل المهمة: ${task.title}`}
                                  title="تعديل المهمة"
                                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>

                                {confirmDeleteId === task.id ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() => void handleDeleteTask(task.id)}
                                      className="h-8 px-2.5 rounded-lg bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 whitespace-nowrap"
                                    >
                                      {isDeleting ? '...' : 'تأكيد الحذف'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                                    >
                                      تراجع
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(task.id)}
                                    aria-label={`حذف المهمة: ${task.title}`}
                                    title="حذف المهمة"
                                    className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 hover:text-rose-600 hover:border-rose-200 dark:hover:border-rose-800 dark:hover:text-rose-400"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Attached Notes Display or Inline Editor */}
                      {isEditingNotes ? (
                        <div className="mt-3 space-y-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">
                              ملاحظات الموظف الميداني المرتبطة بالمهمة
                            </span>
                            <span className="font-mono-num tabular-nums text-[11px] text-slate-400">
                              {draftNotes.length} / {FIELD_TASK_NOTES_MAX_LENGTH}
                            </span>
                          </div>
                          <textarea
                            rows={3}
                            maxLength={FIELD_TASK_NOTES_MAX_LENGTH}
                            value={draftNotes}
                            onChange={(e) => setDraftNotes(e.target.value)}
                            onKeyDown={(e) => {
                              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveNotes(task.id);
                              }
                            }}
                            data-testid={`task-notes-editor-${task.id}`}
                            placeholder="اكتب ملاحظاتك الميدانية حول تنفيذ المهمة أو أي معوقات أو أرقام مرجعية..."
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-400 hidden sm:inline">
                              يمكنك الضغط على Ctrl+Enter للحفظ السريع
                            </span>
                            <div className="flex items-center gap-2 mr-auto">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingNotesTaskId(null);
                                  setDraftNotes('');
                                }}
                                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                إلغاء
                              </button>
                              <button
                                type="button"
                                disabled={isSavingNotes}
                                onClick={() => void handleSaveNotes(task.id)}
                                data-testid={`task-notes-save-${task.id}`}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                              >
                                <Save className="w-3.5 h-3.5" />
                                {isSavingNotes ? 'جارٍ الحفظ...' : 'حفظ الملاحظة'}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : task.notes ? (
                        <div
                          data-testid={`task-notes-display-${task.id}`}
                          className="mt-2.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5 flex items-start gap-2.5"
                        >
                          <MessageSquareText className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 mt-0.5 shrink-0" />
                          <p className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed break-words">
                            {task.notes}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

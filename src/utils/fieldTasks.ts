import type {
  AgriculturalAssociation,
  FieldDailyTask,
  FieldTaskCategory,
  FieldTaskPriority,
} from '../types/domain.ts';
import { normalizeArabicName, sanitizeExtractedText } from './arabicNormalize.ts';

// Synchronized verbatim with firebase-blueprint.json and firestore.rules
export const FIELD_TASK_TITLE_MAX_LENGTH = 160;
export const FIELD_TASK_NOTES_MAX_LENGTH = 1000;
export const FIELD_TASK_ASSIGNEE_MAX_LENGTH = 120;
export const FIELD_TASK_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const FIELD_TASK_DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export const FIELD_TASK_CATEGORIES: FieldTaskCategory[] = [
  'disbursement_check',
  'balance_audit',
  'tractor_inspection',
  'sheet_upload',
  'general',
];

export const FIELD_TASK_PRIORITIES: FieldTaskPriority[] = ['urgent', 'high', 'normal'];

export const FIELD_TASK_CATEGORY_LABELS_AR: Record<FieldTaskCategory, string> = {
  disbursement_check: 'متابعة الصرف اليومي',
  balance_audit: 'جرد ومطابقة الأرصدة',
  tractor_inspection: 'استلام وفحص الجرارات',
  sheet_upload: 'تصوير ورفع الكشوف',
  general: 'مهمة ميدانية عامة',
};

export const FIELD_TASK_PRIORITY_LABELS_AR: Record<FieldTaskPriority, string> = {
  normal: 'عادية',
  high: 'مهمة',
  urgent: 'عاجلة',
};

const PRIORITY_RANK: Record<FieldTaskPriority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
};

export interface RoutineFieldTaskTemplate {
  title: string;
  category: FieldTaskCategory;
  priority: FieldTaskPriority;
  defaultNote?: string;
}

export const DAILY_FIELD_TASK_TEMPLATES: RoutineFieldTaskTemplate[] = [
  {
    title: 'تسجيل أرصدة بداية اليوم للجمعيات التابعة قبل بدء الصرف',
    category: 'balance_audit',
    priority: 'urgent',
  },
  {
    title: 'مطابقة كشوف الصرف اليومي والتسويات (يوريا · نترات · سلفات)',
    category: 'disbursement_check',
    priority: 'high',
  },
  {
    title: 'فحص شحنات الجرارات الواردة ومطابقة البوليصات بالكميات الفعلية',
    category: 'tractor_inspection',
    priority: 'high',
  },
  {
    title: 'تصوير ورفع كشوف نهاية اليوم وتوثيق أي فروقات أو ملاحظات',
    category: 'sheet_upload',
    priority: 'normal',
  },
];

export interface FieldTaskInputPayload {
  id?: string;
  governorateId: string;
  associationId?: string;
  taskDate: string;
  title: string;
  category: FieldTaskCategory;
  priority: FieldTaskPriority;
  notes?: string;
  assignedToName?: string;
  isCompleted?: boolean;
}

export interface SanitizedFieldTaskInput {
  governorateId: string;
  associationId: string;
  taskDate: string;
  title: string;
  category: FieldTaskCategory;
  priority: FieldTaskPriority;
  notes: string;
  assignedToName: string;
}

export function sanitizeFieldTaskNotes(rawNotes: unknown): string {
  if (typeof rawNotes !== 'string') return '';
  return rawNotes
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, FIELD_TASK_NOTES_MAX_LENGTH);
}

export function validateFieldTaskInput(
  input: FieldTaskInputPayload,
): { ok: true; value: SanitizedFieldTaskInput } | { ok: false; error: string } {
  const governorateId = String(input.governorateId || '').trim();
  if (!governorateId || governorateId.length > 128 || !FIELD_TASK_ID_PATTERN.test(governorateId)) {
    return { ok: false, error: 'يرجى اختيار المحافظة بشكل صحيح.' };
  }

  const associationId = String(input.associationId || '').trim();
  if (
    associationId &&
    (associationId.length > 128 || !FIELD_TASK_ID_PATTERN.test(associationId))
  ) {
    return { ok: false, error: 'معرّف الجمعية غير صالح.' };
  }

  const taskDate = String(input.taskDate || '').trim();
  if (!FIELD_TASK_DATE_PATTERN.test(taskDate)) {
    return { ok: false, error: 'تاريخ المهمة يجب أن يكون بصيغة YYYY-MM-DD.' };
  }

  const cleanTitle = sanitizeExtractedText(input.title || '');
  if (!cleanTitle) {
    return { ok: false, error: 'يرجى إدخال عنوان واضح للمهمة.' };
  }
  if (cleanTitle.length > FIELD_TASK_TITLE_MAX_LENGTH) {
    return {
      ok: false,
      error: `عنوان المهمة يجب ألا يتجاوز ${FIELD_TASK_TITLE_MAX_LENGTH} حرفًا.`,
    };
  }

  if (!FIELD_TASK_CATEGORIES.includes(input.category)) {
    return { ok: false, error: 'تصنيف المهمة غير صالح.' };
  }

  if (!FIELD_TASK_PRIORITIES.includes(input.priority)) {
    return { ok: false, error: 'درجة أولوية المهمة غير صالحة.' };
  }

  const rawNotes = typeof input.notes === 'string' ? input.notes.trim() : '';
  if (rawNotes.length > FIELD_TASK_NOTES_MAX_LENGTH) {
    return {
      ok: false,
      error: `الملاحظات النصية يجب ألا تتجاوز ${FIELD_TASK_NOTES_MAX_LENGTH} حرفًا.`,
    };
  }

  const cleanNotes = sanitizeFieldTaskNotes(rawNotes);
  const cleanAssignee = sanitizeExtractedText(input.assignedToName || '').slice(
    0,
    FIELD_TASK_ASSIGNEE_MAX_LENGTH,
  );

  return {
    ok: true,
    value: {
      governorateId,
      associationId,
      taskDate,
      title: cleanTitle,
      category: input.category,
      priority: input.priority,
      notes: cleanNotes,
      assignedToName: cleanAssignee,
    },
  };
}

export type FieldTaskStatusFilter = 'all' | 'pending' | 'completed';

export interface FieldTasksFilterOptions {
  dateFilter: string; // 'all' or 'YYYY-MM-DD'
  governorateFilter: string; // 'all' or govId
  statusFilter: FieldTaskStatusFilter;
  categoryFilter: 'all' | FieldTaskCategory;
  searchQuery: string;
  associations?: AgriculturalAssociation[];
}

export function filterAndSortFieldTasks(
  tasks: FieldDailyTask[],
  options: FieldTasksFilterOptions,
): FieldDailyTask[] {
  const assocNameById = new Map(
    (options.associations || []).map((a) => [a.id, a.nameAr]),
  );
  const normQuery = normalizeArabicName(options.searchQuery || '');
  const tokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];

  const filtered = tasks.filter((task) => {
    if (options.dateFilter !== 'all' && task.taskDate !== options.dateFilter) {
      return false;
    }
    if (
      options.governorateFilter !== 'all' &&
      task.governorateId !== options.governorateFilter
    ) {
      return false;
    }
    if (options.statusFilter === 'pending' && task.isCompleted) return false;
    if (options.statusFilter === 'completed' && !task.isCompleted) return false;
    if (options.categoryFilter !== 'all' && task.category !== options.categoryFilter) {
      return false;
    }

    if (tokens.length > 0) {
      const assocName = task.associationId ? assocNameById.get(task.associationId) || '' : '';
      const haystack = normalizeArabicName(
        `${task.title} ${task.notes} ${task.assignedToName} ${task.createdByName} ${assocName} ${FIELD_TASK_CATEGORY_LABELS_AR[task.category] || ''}`,
      );
      if (!tokens.every((t) => haystack.includes(t))) {
        return false;
      }
    }

    return true;
  });

  return filtered.sort((a, b) => {
    // 1. Pending tasks before completed tasks
    if (a.isCompleted !== b.isCompleted) {
      return a.isCompleted ? 1 : -1;
    }
    // 2. Newer date first when viewing all dates
    if (a.taskDate !== b.taskDate) {
      return b.taskDate.localeCompare(a.taskDate);
    }
    // 3. For pending tasks: priority (urgent -> high -> normal)
    if (!a.isCompleted) {
      const prioDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (prioDiff !== 0) return prioDiff;
      return b.createdAt.localeCompare(a.createdAt);
    }
    // 4. For completed tasks: most recently completed first
    return (b.completedAt || b.updatedAt).localeCompare(a.completedAt || a.updatedAt);
  });
}

export interface FieldTasksSummary {
  total: number;
  completed: number;
  pending: number;
  urgentPending: number;
  withNotes: number;
  completionRate: number;
}

export function computeFieldTasksSummary(tasks: FieldDailyTask[]): FieldTasksSummary {
  const total = tasks.length;
  let completed = 0;
  let urgentPending = 0;
  let withNotes = 0;

  for (const t of tasks) {
    if (t.isCompleted) {
      completed++;
    } else if (t.priority === 'urgent') {
      urgentPending++;
    }
    if (t.notes.trim().length > 0) {
      withNotes++;
    }
  }

  const pending = total - completed;
  const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;

  return {
    total,
    completed,
    pending,
    urgentPending,
    withNotes,
    completionRate,
  };
}

export function buildMissingRoutineTasksForDate(params: {
  governorateId: string;
  taskDate: string;
  assignedToName: string;
  existingTasks: FieldDailyTask[];
}): FieldTaskInputPayload[] {
  const existingTitles = new Set(
    params.existingTasks
      .filter(
        (t) =>
          t.governorateId === params.governorateId && t.taskDate === params.taskDate,
      )
      .map((t) => normalizeArabicName(t.title)),
  );

  const missing: FieldTaskInputPayload[] = [];
  for (const tpl of DAILY_FIELD_TASK_TEMPLATES) {
    if (existingTitles.has(normalizeArabicName(tpl.title))) {
      continue;
    }
    missing.push({
      governorateId: params.governorateId,
      associationId: '',
      taskDate: params.taskDate,
      title: tpl.title,
      category: tpl.category,
      priority: tpl.priority,
      notes: tpl.defaultNote || '',
      assignedToName: params.assignedToName,
    });
  }
  return missing;
}

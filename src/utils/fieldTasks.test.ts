import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FieldDailyTask } from '../types/domain.ts';
import {
  buildMissingRoutineTasksForDate,
  computeFieldTasksSummary,
  DAILY_FIELD_TASK_TEMPLATES,
  FIELD_TASK_NOTES_MAX_LENGTH,
  FIELD_TASK_TITLE_MAX_LENGTH,
  filterAndSortFieldTasks,
  sanitizeFieldTaskNotes,
  validateFieldTaskInput,
} from './fieldTasks.ts';

function makeTask(overrides: Partial<FieldDailyTask> = {}): FieldDailyTask {
  return {
    id: overrides.id || 'ftask-1',
    governorateId: overrides.governorateId || 'gov-ismailia',
    associationId: overrides.associationId || '',
    taskDate: overrides.taskDate || '2026-11-30',
    title: overrides.title || 'مراجعة رصيد جمعية الأمل',
    category: overrides.category || 'balance_audit',
    priority: overrides.priority || 'normal',
    isCompleted: overrides.isCompleted ?? false,
    completedAt: overrides.completedAt ?? null,
    completedByUid: overrides.completedByUid ?? null,
    completedByName: overrides.completedByName || '',
    notes: overrides.notes || '',
    assignedToName: overrides.assignedToName || 'أحمد الميداني',
    createdByUid: overrides.createdByUid || 'u1',
    createdByName: overrides.createdByName || 'أحمد الميداني',
    createdAt: overrides.createdAt || '2026-11-30T08:00:00.000Z',
    updatedAt: overrides.updatedAt || '2026-11-30T08:00:00.000Z',
  };
}

describe('fieldTasks utilities', () => {
  it('validates required fields and enforces blueprint character bounds', () => {
    const emptyTitle = validateFieldTaskInput({
      governorateId: 'gov-ismailia',
      taskDate: '2026-11-30',
      title: '   ',
      category: 'general',
      priority: 'normal',
    });
    assert.equal(emptyTitle.ok, false);

    const longTitle = validateFieldTaskInput({
      governorateId: 'gov-ismailia',
      taskDate: '2026-11-30',
      title: 'أ'.repeat(FIELD_TASK_TITLE_MAX_LENGTH + 1),
      category: 'general',
      priority: 'normal',
    });
    assert.equal(longTitle.ok, false);

    const longNotes = validateFieldTaskInput({
      governorateId: 'gov-ismailia',
      taskDate: '2026-11-30',
      title: 'مهمة ميدانية',
      category: 'general',
      priority: 'normal',
      notes: 'م'.repeat(FIELD_TASK_NOTES_MAX_LENGTH + 1),
    });
    assert.equal(longNotes.ok, false);

    const valid = validateFieldTaskInput({
      governorateId: 'gov-ismailia',
      associationId: 'assoc-ism-1',
      taskDate: '2026-11-30',
      title: 'فحص شحنة اليوريا الصباحية',
      category: 'tractor_inspection',
      priority: 'urgent',
      notes: 'تم التأكد من سلامة الأختام\nوالمطابقة مع البوليصة',
      assignedToName: 'محمد سمير',
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.value.title, 'فحص شحنة اليوريا الصباحية');
      assert.equal(valid.value.notes.includes('\n'), true);
    }
  });

  it('sanitizes HTML tags from field task notes while preserving multiline Arabic text', () => {
    const clean = sanitizeFieldTaskNotes('<b>ملاحظة</b>\nالسطر الثاني');
    assert.equal(clean, 'ملاحظة\nالسطر الثاني');
  });

  it('sorts pending tasks by priority before completed tasks and supports Arabic-normalized search across notes', () => {
    const tasks = [
      makeTask({
        id: 't-done',
        title: 'رفع كشف الأمس',
        priority: 'urgent',
        isCompleted: true,
        completedAt: '2026-11-30T10:00:00.000Z',
        notes: 'تم الرفع بالكامل',
      }),
      makeTask({
        id: 't-normal',
        title: 'زيارة ميدانية عادية',
        priority: 'normal',
        notes: 'تنسيق مع مدير الجمعية',
      }),
      makeTask({
        id: 't-urgent',
        title: 'عاجل: مراجعة فرق التسوية',
        priority: 'urgent',
        notes: 'وجود فرق 5 شكائر يوريا',
      }),
      makeTask({
        id: 't-high',
        title: 'مطابقة أرصدة القنطرة',
        priority: 'high',
        notes: '',
      }),
    ];

    const sortedAll = filterAndSortFieldTasks(tasks, {
      dateFilter: '2026-11-30',
      governorateFilter: 'all',
      statusFilter: 'all',
      categoryFilter: 'all',
      searchQuery: '',
    });
    assert.deepEqual(
      sortedAll.map((t) => t.id),
      ['t-urgent', 't-high', 't-normal', 't-done'],
    );

    // Search inside notes with Arabic normalization (ة -> ه)
    const searchNotes = filterAndSortFieldTasks(tasks, {
      dateFilter: '2026-11-30',
      governorateFilter: 'all',
      statusFilter: 'all',
      categoryFilter: 'all',
      searchQuery: 'شكائر يوريا',
    });
    assert.deepEqual(
      searchNotes.map((t) => t.id),
      ['t-urgent'],
    );
  });

  it('computes accurate summary counts and completion percentage', () => {
    const summary = computeFieldTasksSummary([
      makeTask({ id: '1', isCompleted: true, notes: 'تم التنفيذ' }),
      makeTask({ id: '2', isCompleted: false, priority: 'urgent', notes: '' }),
      makeTask({ id: '3', isCompleted: false, priority: 'normal', notes: 'جاري المتابعة' }),
      makeTask({ id: '4', isCompleted: true, notes: '' }),
    ]);

    assert.deepEqual(summary, {
      total: 4,
      completed: 2,
      pending: 2,
      urgentPending: 1,
      withNotes: 2,
      completionRate: 50,
    });
  });

  it('skips routine task templates that already exist for the same governorate and date', () => {
    const existing = [
      makeTask({
        id: 'existing-1',
        governorateId: 'gov-ismailia',
        taskDate: '2026-11-30',
        title: DAILY_FIELD_TASK_TEMPLATES[0].title,
      }),
    ];

    const missing = buildMissingRoutineTasksForDate({
      governorateId: 'gov-ismailia',
      taskDate: '2026-11-30',
      assignedToName: 'موظف ميداني',
      existingTasks: existing,
    });

    assert.equal(missing.length, DAILY_FIELD_TASK_TEMPLATES.length - 1);
    assert.ok(missing.every((m) => m.title !== DAILY_FIELD_TASK_TEMPLATES[0].title));
  });
});

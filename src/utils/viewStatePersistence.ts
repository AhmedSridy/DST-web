export interface AssociationsViewPersistedState {
  govId: string;
  centerId: string;
  searchQuery: string;
  showInactive: boolean;
  selectedAssociationId: string | null;
}

export interface BalancesViewPersistedState {
  asOfDate: string;
  govFilter: string;
  searchQuery: string;
  hideUnrecorded: boolean;
  selectedAssociationId: string | null;
}

export interface SheetViewPersistedState {
  govId: string;
  date: string;
  centerFilter: string;
  assocSearch: string;
}

export interface WorkspacePersistedViewState {
  activeTab: string;
  associations: AssociationsViewPersistedState;
  balances: BalancesViewPersistedState;
  sheet: SheetViewPersistedState;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_PREFIX = 'dst_workspace_view_state_v1:';

export function createDefaultWorkspaceViewState(
  defaultGovId: string,
  todayIso: string,
): WorkspacePersistedViewState {
  return {
    activeTab: 'dashboard',
    associations: {
      govId: defaultGovId,
      centerId: 'all',
      searchQuery: '',
      showInactive: false,
      selectedAssociationId: null,
    },
    balances: {
      asOfDate: todayIso,
      govFilter: 'all',
      searchQuery: '',
      hideUnrecorded: false,
      selectedAssociationId: null,
    },
    sheet: {
      govId: defaultGovId,
      date: todayIso,
      centerFilter: 'all',
      assocSearch: '',
    },
  };
}

function resolveStorage(customStorage?: StorageLike | null): StorageLike | null {
  if (customStorage !== undefined) return customStorage;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Ignore storage access errors in private/restricted browsers
  }
  return null;
}

function asString(val: unknown, fallback: string): string {
  return typeof val === 'string' ? val : fallback;
}

function asNullableString(val: unknown): string | null {
  return typeof val === 'string' && val.trim() !== '' ? val : null;
}

function asBool(val: unknown, fallback: boolean): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

export function loadWorkspaceViewState(
  userUid: string | null | undefined,
  defaultGovId: string,
  todayIso: string,
  customStorage?: StorageLike | null,
): WorkspacePersistedViewState {
  const defaults = createDefaultWorkspaceViewState(defaultGovId, todayIso);
  if (!userUid) return defaults;

  const storage = resolveStorage(customStorage);
  if (!storage) return defaults;

  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}${userUid}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<WorkspacePersistedViewState> | null;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const assoc = (parsed.associations || {}) as Partial<AssociationsViewPersistedState>;
    const bal = (parsed.balances || {}) as Partial<BalancesViewPersistedState>;
    const sh = (parsed.sheet || {}) as Partial<SheetViewPersistedState>;

    return {
      activeTab: asString(parsed.activeTab, defaults.activeTab) || defaults.activeTab,
      associations: {
        govId: asString(assoc.govId, defaults.associations.govId) || defaults.associations.govId,
        centerId: asString(assoc.centerId, defaults.associations.centerId) || 'all',
        searchQuery: asString(assoc.searchQuery, ''),
        showInactive: asBool(assoc.showInactive, false),
        selectedAssociationId: asNullableString(assoc.selectedAssociationId),
      },
      balances: {
        asOfDate: /^\d{4}-\d{2}-\d{2}$/.test(String(bal.asOfDate || ''))
          ? String(bal.asOfDate)
          : defaults.balances.asOfDate,
        govFilter: asString(bal.govFilter, 'all') || 'all',
        searchQuery: asString(bal.searchQuery, ''),
        hideUnrecorded: asBool(bal.hideUnrecorded, false),
        selectedAssociationId: asNullableString(bal.selectedAssociationId),
      },
      sheet: {
        govId: asString(sh.govId, defaults.sheet.govId) || defaults.sheet.govId,
        date: /^\d{4}-\d{2}-\d{2}$/.test(String(sh.date || ''))
          ? String(sh.date)
          : defaults.sheet.date,
        centerFilter: asString(sh.centerFilter, 'all') || 'all',
        assocSearch: asString(sh.assocSearch, ''),
      },
    };
  } catch {
    return defaults;
  }
}

export function saveWorkspaceViewState(
  userUid: string | null | undefined,
  state: WorkspacePersistedViewState,
  customStorage?: StorageLike | null,
): void {
  if (!userUid) return;
  const storage = resolveStorage(customStorage);
  if (!storage) return;
  try {
    storage.setItem(`${STORAGE_PREFIX}${userUid}`, JSON.stringify(state));
  } catch {
    // Ignore quota/private-mode storage errors cleanly
  }
}

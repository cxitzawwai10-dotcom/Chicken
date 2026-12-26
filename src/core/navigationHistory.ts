import type { StudioSection } from '../components/DashboardPanel';

export const ROOT_DASHBOARD_SECTION: StudioSection = 'dashboard';

export const SECONDARY_SECTIONS: readonly StudioSection[] = [
  'project_library',
  'novel_dashboard',
  'cinematic_dashboard',
  'new_story',
  'story_outline',
  'story_blueprint',
  'architect',
  'bible',
  'novel',
  'screenplay',
  'scenes',
  'shots',
  'export',
  'settings',
  'api_manager',
  'v2_preview',
  'v2_studio',
];

export interface NavigationHistoryState {
  stack: StudioSection[];
}

export interface UnsavedChangesPromptContext {
  targetSection: StudioSection;
  source: 'in_app_back' | 'browser_popstate' | 'system_back' | 'route_switch';
  dirtySections: StudioSection[];
}

export interface NavigationDecision {
  outcome: 'navigate' | 'confirm_unsaved' | 'noop';
  nextSection: StudioSection;
  nextState: NavigationHistoryState;
  promptContext: UnsavedChangesPromptContext | null;
}

const VALID_SECTIONS: ReadonlySet<StudioSection> = new Set<StudioSection>([
  'dashboard',
  'project_library',
  'novel_dashboard',
  'cinematic_dashboard',
  'new_story',
  'story_outline',
  'story_blueprint',
  'architect',
  'bible',
  'novel',
  'screenplay',
  'scenes',
  'shots',
  'export',
  'settings',
  'api_manager',
  'v2_preview',
  'v2_studio',
]);

const SECTION_LABELS: Record<StudioSection, string> = {
  dashboard: 'Studio Dashboard',
  project_library: 'Project Library',
  novel_dashboard: 'Process 01 · Novel Dashboard',
  cinematic_dashboard: 'Process 02 · Cinematic Dashboard',
  new_story: 'Novel Input',
  story_outline: 'Novel Outline',
  story_blueprint: 'Story Blueprint',
  architect: 'Story Architect',
  bible: 'Story Bible',
  novel: 'Full Novel Review',
  screenplay: 'Screenplay',
  scenes: 'Scene Manager',
  shots: 'Shot Workspace',
  export: 'Final Output',
  settings: 'Project Settings',
  api_manager: 'API Manager',
  v2_preview: 'Story Pipeline V2 Preview',
  v2_studio: 'V2 Studio Entry',
};

export function isValidStudioSection(value: unknown): value is StudioSection {
  return typeof value === 'string' && VALID_SECTIONS.has(value as StudioSection);
}

export function normalizeSection(section: StudioSection | string | null | undefined): StudioSection {
  if (isValidStudioSection(section)) {
    return section;
  }
  return ROOT_DASHBOARD_SECTION;
}

export function isSecondarySection(section: StudioSection): boolean {
  return section !== ROOT_DASHBOARD_SECTION;
}

export function getSectionTitle(section: StudioSection): string {
  return SECTION_LABELS[section] ?? 'Studio';
}

export function createNavigationHistoryState(
  initialSection: StudioSection = ROOT_DASHBOARD_SECTION
): NavigationHistoryState {
  const normalized = normalizeSection(initialSection);
  if (normalized === ROOT_DASHBOARD_SECTION) {
    return { stack: [ROOT_DASHBOARD_SECTION] };
  }
  return { stack: [ROOT_DASHBOARD_SECTION, normalized] };
}

export function getCurrentSection(state: NavigationHistoryState): StudioSection {
  if (!state.stack || state.stack.length === 0) {
    return ROOT_DASHBOARD_SECTION;
  }
  return normalizeSection(state.stack[state.stack.length - 1]);
}

export function getPreviousSection(state: NavigationHistoryState): StudioSection {
  if (!state.stack || state.stack.length <= 1) {
    return ROOT_DASHBOARD_SECTION;
  }
  const current = getCurrentSection(state);
  for (let i = state.stack.length - 2; i >= 0; i -= 1) {
    const candidate = normalizeSection(state.stack[i]);
    if (candidate !== current) {
      return candidate;
    }
  }
  return ROOT_DASHBOARD_SECTION;
}

export function canNavigateBack(state: NavigationHistoryState): boolean {
  return isSecondarySection(getCurrentSection(state));
}

/**
 * Push a target route onto history while:
 * 1) Skipping adjacent duplicates
 * 2) Collapsing direct A -> B -> A oscillation loops cleanly if navigating to parent
 * 3) Ensuring root dashboard stays anchored at index 0
 */
export function pushNavigationEntry(
  state: NavigationHistoryState,
  targetSection: StudioSection
): NavigationHistoryState {
  const normalizedTarget = normalizeSection(targetSection);
  const baseStack =
    state.stack && state.stack.length > 0
      ? state.stack.map(normalizeSection)
      : [ROOT_DASHBOARD_SECTION];

  const current = baseStack[baseStack.length - 1];
  if (current === normalizedTarget) {
    return { stack: baseStack };
  }

  // Always anchor root cleanly when navigating back to root dashboard
  if (normalizedTarget === ROOT_DASHBOARD_SECTION) {
    return { stack: [ROOT_DASHBOARD_SECTION] };
  }

  // Collapse immediate A -> B -> A loop so back button never ping-pongs infinitely
  if (
    baseStack.length >= 2 &&
    baseStack[baseStack.length - 2] === normalizedTarget
  ) {
    return { stack: baseStack.slice(0, baseStack.length - 1) };
  }

  // Deduplicate any adjacent duplicates and keep bounded history depth
  const nextStack = [...baseStack, normalizedTarget];
  const deduped: StudioSection[] = [];
  for (const item of nextStack) {
    if (deduped.length === 0 || deduped[deduped.length - 1] !== item) {
      deduped.push(item);
    }
  }
  return {
    stack: deduped.length > 24 ? [ROOT_DASHBOARD_SECTION, ...deduped.slice(-23)] : deduped,
  };
}

/**
 * Pop the active secondary page from history.
 * Always falls back safely to ROOT_DASHBOARD_SECTION when stack is empty or exhausted.
 */
export function popNavigationEntry(state: NavigationHistoryState): {
  nextSection: StudioSection;
  nextState: NavigationHistoryState;
} {
  if (!state.stack || state.stack.length <= 1) {
    return {
      nextSection: ROOT_DASHBOARD_SECTION,
      nextState: { stack: [ROOT_DASHBOARD_SECTION] },
    };
  }

  const current = getCurrentSection(state);
  let idx = state.stack.length - 2;
  while (idx >= 0 && normalizeSection(state.stack[idx]) === current) {
    idx -= 1;
  }

  if (idx < 0) {
    return {
      nextSection: ROOT_DASHBOARD_SECTION,
      nextState: { stack: [ROOT_DASHBOARD_SECTION] },
    };
  }

  const sliced = state.stack.slice(0, idx + 1).map(normalizeSection);
  const nextSection = sliced[sliced.length - 1] ?? ROOT_DASHBOARD_SECTION;
  return {
    nextSection,
    nextState: { stack: sliced.length > 0 ? sliced : [ROOT_DASHBOARD_SECTION] },
  };
}

/**
 * Resolve hash/query section parameter on initial load or browser popstate.
 */
export function parseSectionFromLocationSearch(
  search: string,
  hash = ''
): StudioSection {
  try {
    const params = new URLSearchParams(search || '');
    const fromQuery = params.get('section');
    if (isValidStudioSection(fromQuery)) {
      return fromQuery;
    }
  } catch {
    // Ignore malformed query strings
  }
  const cleanHash = (hash || '').replace(/^#\/?/, '').trim();
  if (isValidStudioSection(cleanHash)) {
    return cleanHash;
  }
  return ROOT_DASHBOARD_SECTION;
}

export function buildUrlForSection(
  currentHref: string,
  section: StudioSection
): string {
  try {
    const url = new URL(currentHref, 'http://localhost:3000');
    if (section === ROOT_DASHBOARD_SECTION) {
      url.searchParams.delete('section');
    } else {
      url.searchParams.set('section', section);
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return section === ROOT_DASHBOARD_SECTION ? '/' : `/?section=${section}`;
  }
}

/**
 * Pure Back Navigation & Unsaved-Changes decision helper.
 * IMPORTANT: Running AI pipelines (`RUNNING` / `PAUSED` / `AWAITING_USER_APPROVAL`)
 * MUST NEVER be treated as dirty unsaved form changes and MUST NEVER block navigation.
 */
export function buildBackNavigationDecision(params: {
  historyState: NavigationHistoryState;
  dirtySections: Iterable<StudioSection>;
  source?: 'in_app_back' | 'browser_popstate' | 'system_back';
  overrideTargetSection?: StudioSection;
}): NavigationDecision {
  const current = getCurrentSection(params.historyState);
  const dirtyList = Array.from(new Set(params.dirtySections));
  const currentIsDirty = dirtyList.includes(current);
  const source = params.source ?? 'in_app_back';

  const popped =
    params.overrideTargetSection !== undefined
      ? {
          nextSection: normalizeSection(params.overrideTargetSection),
          nextState: pushNavigationEntry(params.historyState, params.overrideTargetSection),
        }
      : popNavigationEntry(params.historyState);

  if (popped.nextSection === current && !isSecondarySection(current)) {
    return {
      outcome: 'noop',
      nextSection: ROOT_DASHBOARD_SECTION,
      nextState: { stack: [ROOT_DASHBOARD_SECTION] },
      promptContext: null,
    };
  }

  if (currentIsDirty) {
    return {
      outcome: 'confirm_unsaved',
      nextSection: popped.nextSection,
      nextState: popped.nextState,
      promptContext: {
        targetSection: popped.nextSection,
        source,
        dirtySections: dirtyList,
      },
    };
  }

  return {
    outcome: 'navigate',
    nextSection: popped.nextSection,
    nextState: popped.nextState,
    promptContext: null,
  };
}

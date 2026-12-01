import { resolveLoggedKeyName } from './apiKeyNaming';
import { createEmptyProject, normalizeProject, nowIso } from './studioEngine';
import type { NovelProject } from './types';

export type StudioExecutionMode = 'production' | 'mock';
export type MockStreamSpeed = 'instant' | 'fast' | 'normal' | 'slow';
export type StudioLogPageScope =
  | 'page_01'
  | 'page_1_5'
  | 'page_1_6'
  | 'page_02'
  | 'page_03'
  | 'page_04'
  | 'page_05';
export type MockFaultMode =
  | 'none'
  | 'rate_limit_429'
  | 'quota_exhausted'
  | 'timeout'
  | 'network_error'
  | 'empty_output'
  | 'truncated_output'
  | 'malformed_json'
  | 'continuity_conflict'
  | 'duplicate_prose';

export interface ApiProcessResultRecord {
  id: string;
  timestamp: string;
  scenarioCode?: string;
  processScope?: 'process_01' | 'process_02' | 'shared';
  pageScope?: StudioLogPageScope;
  keyId?: string | null;
  keyName?: string | null;
  keyTrail?: string[];
  provider?: string | null;
  modelId?: string | null;
  tokens?: number | null;
  operation: string;
  stage: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED' | 'CANCELLED' | 'RUNNING';
  durationMs: number;
  summary: string;
  details?: string;
}

export interface StreamingResultRecord {
  id: string;
  timestamp: string;
  processScope?: 'process_01' | 'process_02' | 'shared';
  pageScope?: StudioLogPageScope;
  operation: string;
  speed: MockStreamSpeed;
  chunksReceived: number;
  totalChunks: number;
  progressPercent: number;
  status: 'STREAMING' | 'COMPLETED' | 'CANCELLED' | 'FAILED';
  previewSnippet: string;
  errorMessage?: string;
}

export interface TestingResultRecord {
  id: string;
  timestamp: string;
  testCode?: string;
  processScope?: 'process_01' | 'process_02' | 'shared';
  testName: string;
  category: string;
  status: 'PASS' | 'FAIL' | 'WARN' | 'RUNNING';
  durationMs: number;
  summary: string;
  details?: string;
}

export interface MockWorkspaceState {
  active_project_id: string;
  projects: NovelProject[];
}

export interface MockLogsState {
  streamSpeed: MockStreamSpeed;
  faultMode: MockFaultMode;
  apiProcessResults: ApiProcessResultRecord[];
  streamingResults: StreamingResultRecord[];
  testingResults: TestingResultRecord[];
}

export const EXECUTION_MODE_STORAGE_KEY = 'cinematic_ai_studio_execution_mode_v1';
export const MOCK_WORKSPACE_STORAGE_KEY = 'cinematic_ai_studio_mock_workspace_v1';
export const MOCK_LOGS_STORAGE_KEY = 'cinematic_ai_studio_mock_logs_v1';

const MAX_RESULT_RECORDS = 80;

const memoryStorage = new Map<string, string>();
const listeners = new Set<() => void>();

function readStorageItem(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {
    // Fallback to memory storage
  }
  return memoryStorage.get(key) ?? null;
}

function writeStorageItem(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // Ignore quota errors
  }
  memoryStorage.set(key, value);
}

function removeStorageItem(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage removal errors
  }
  memoryStorage.delete(key);
}

function notifyListeners(): void {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribeMockStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getStudioExecutionMode(): StudioExecutionMode {
  const raw = readStorageItem(EXECUTION_MODE_STORAGE_KEY);
  return raw === 'mock' ? 'mock' : 'production';
}

export function setStudioExecutionMode(mode: StudioExecutionMode): StudioExecutionMode {
  const normalized: StudioExecutionMode = mode === 'mock' ? 'mock' : 'production';
  writeStorageItem(EXECUTION_MODE_STORAGE_KEY, normalized);
  notifyListeners();
  return normalized;
}

export function createInitialMockProject(
  projectId = `MOCK_${Date.now().toString(36).toUpperCase()}`,
  title = '[MOCK] မိုးနှောင်းရွာသော ရန်ကုန်ည'
): NovelProject {
  const base = createEmptyProject(projectId, title);
  return normalizeProject({
    ...base,
    project_mode: 'mock',
    demo_mode: true,
    story_input: {
      ...base.story_input,
      title,
      raw_idea:
        '၁၉၉၈ ခုနှစ် မိုးနှောင်းရန်ကုန်မြို့ဟောင်းတွင် သတင်းထောက် ကိုသက်နိုင်နှင့် ဓာတ်ပုံဆရာမ မေသူဇာတို့သည် နှစ်နှစ်ဆယ်ကြာ ပျောက်ဆုံးနေသော ကြေးမုံဟောင်းတစ်ချပ်၏ လျှို့ဝှက်ချက်ကို ဖော်ထုတ်ရင်း မထင်မှတ်ထားသော အန္တရာယ်များနှင့် ရင်ဆိုင်ရသည့် စုံထောက်ဝတ္ထု။',
      genre: 'Mystery / Literary Thriller',
      setting_and_era: '၁၉၉၈ ခုနှစ် မိုးနှောင်းရန်ကုန်မြို့ဟောင်း',
      theme: 'အမှန်တရားနှင့် သစ္စာတရား',
      main_characters: 'ကိုသက်နိုင် (သတင်းထောက်)၊ မေသူဇာ (ဓာတ်ပုံဆရာမ)၊ ဦးမင်းခေါင် (ပြတိုက်မှူး)',
      central_conflict: 'သမိုင်းဝင် သက်သေပစ္စည်းကို ဖျောက်ဖျက်လိုသူများနှင့် အမှန်တရား ဖော်ထုတ်လိုသူများကြား အပြိုင်အဆိုင် ကြိုးပမ်းမှု',
      tone_and_pov: 'Noir Atmospheric · Third-person limited',
      planned_ending: 'အမှန်တရားကို ပြည်သူများရှေ့မှောက် ဖော်ထုတ်နိုင်ပြီး တရားမျှတမှု ရရှိခြင်း',
      target_chapters: 2,
      language: 'myanmar',
    },
  });
}

export function loadMockWorkspaceState(): MockWorkspaceState {
  const raw = readStorageItem(MOCK_WORKSPACE_STORAGE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        active_project_id?: string;
        projects?: Partial<NovelProject>[];
      };
      if (Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        const projects = parsed.projects.map((p) =>
          normalizeProject({
            ...p,
            project_mode: 'mock',
          })
        );
        const activeId =
          parsed.active_project_id &&
          projects.some((p) => p.project.project_id === parsed.active_project_id)
            ? parsed.active_project_id
            : projects[0].project.project_id;
        return { active_project_id: activeId, projects };
      }
    } catch {
      // Fall through to seed fresh isolated mock workspace
    }
  }
  const initial = createInitialMockProject('MOCK_PROJ_001');
  const seeded: MockWorkspaceState = {
    active_project_id: initial.project.project_id,
    projects: [initial],
  };
  writeStorageItem(MOCK_WORKSPACE_STORAGE_KEY, JSON.stringify(seeded));
  return seeded;
}

export function saveMockWorkspaceState(state: MockWorkspaceState): MockWorkspaceState {
  const projects = state.projects.map((p) =>
    normalizeProject({
      ...p,
      project_mode: 'mock',
    })
  );
  const ensured =
    projects.length > 0
      ? projects
      : [createInitialMockProject('MOCK_PROJ_001')];
  const activeId = ensured.some((p) => p.project.project_id === state.active_project_id)
    ? state.active_project_id
    : ensured[0].project.project_id;
  const next: MockWorkspaceState = {
    active_project_id: activeId,
    projects: ensured,
  };
  writeStorageItem(MOCK_WORKSPACE_STORAGE_KEY, JSON.stringify(next));
  notifyListeners();
  return next;
}

export function upsertMockProjectInStore(
  project: NovelProject,
  switchActive = false
): MockWorkspaceState {
  const ws = loadMockWorkspaceState();
  const normalized = normalizeProject({
    ...project,
    project_mode: 'mock',
  });
  const exists = ws.projects.some(
    (p) => p.project.project_id === normalized.project.project_id
  );
  const projects = exists
    ? ws.projects.map((p) =>
        p.project.project_id === normalized.project.project_id ? normalized : p
      )
    : [...ws.projects, normalized];
  return saveMockWorkspaceState({
    active_project_id: switchActive ? normalized.project.project_id : ws.active_project_id,
    projects,
  });
}

export function createMockProjectInStore(title?: string): {
  created: NovelProject;
  state: MockWorkspaceState;
} {
  const ws = loadMockWorkspaceState();
  const nextNum = ws.projects.length + 1;
  const projectId = `MOCK_PROJ_${String(nextNum).padStart(3, '0')}_${Date.now()
    .toString(36)
    .slice(-4)
    .toUpperCase()}`;
  const created = createInitialMockProject(
    projectId,
    title?.trim() || `[MOCK] စမ်းသပ်ဝတ္ထု (${nextNum})`
  );
  const state = saveMockWorkspaceState({
    active_project_id: created.project.project_id,
    projects: [...ws.projects, created],
  });
  return { created, state };
}

export function resetMockProjectInStore(projectId: string): {
  reset: NovelProject;
  state: MockWorkspaceState;
} {
  const ws = loadMockWorkspaceState();
  const target = ws.projects.find((p) => p.project.project_id === projectId);
  const reset = createInitialMockProject(
    projectId,
    target?.project.title || '[MOCK] မိုးနှောင်းရွာသော ရန်ကုန်ည'
  );
  const state = upsertMockProjectInStore(reset, true);
  return { reset, state };
}

export function deleteMockProjectFromStore(projectId: string): MockWorkspaceState {
  const ws = loadMockWorkspaceState();
  const remaining = ws.projects.filter((p) => p.project.project_id !== projectId);
  if (remaining.length === 0) {
    const fresh = createInitialMockProject('MOCK_PROJ_001');
    return saveMockWorkspaceState({
      active_project_id: fresh.project.project_id,
      projects: [fresh],
    });
  }
  return saveMockWorkspaceState({
    active_project_id:
      ws.active_project_id === projectId
        ? remaining[0].project.project_id
        : ws.active_project_id,
    projects: remaining,
  });
}

const DEFAULT_LOGS_STATE: MockLogsState = {
  streamSpeed: 'fast',
  faultMode: 'none',
  apiProcessResults: [],
  streamingResults: [],
  testingResults: [],
};

export function loadMockLogsState(): MockLogsState {
  const raw = readStorageItem(MOCK_LOGS_STORAGE_KEY);
  if (!raw) return { ...DEFAULT_LOGS_STATE };
  try {
    const parsed = JSON.parse(raw) as Partial<MockLogsState>;
    return {
      streamSpeed:
        parsed.streamSpeed === 'instant' ||
        parsed.streamSpeed === 'fast' ||
        parsed.streamSpeed === 'normal' ||
        parsed.streamSpeed === 'slow'
          ? parsed.streamSpeed
          : 'fast',
      faultMode: parsed.faultMode || 'none',
      apiProcessResults: Array.isArray(parsed.apiProcessResults)
        ? parsed.apiProcessResults
        : [],
      streamingResults: Array.isArray(parsed.streamingResults)
        ? parsed.streamingResults
        : [],
      testingResults: Array.isArray(parsed.testingResults)
        ? parsed.testingResults
        : [],
    };
  } catch {
    return { ...DEFAULT_LOGS_STATE };
  }
}

function saveMockLogsState(next: MockLogsState): MockLogsState {
  const trimmed: MockLogsState = {
    ...next,
    apiProcessResults: next.apiProcessResults.slice(0, MAX_RESULT_RECORDS),
    streamingResults: next.streamingResults.slice(0, MAX_RESULT_RECORDS),
    testingResults: next.testingResults.slice(0, MAX_RESULT_RECORDS),
  };
  writeStorageItem(MOCK_LOGS_STORAGE_KEY, JSON.stringify(trimmed));
  notifyListeners();
  return trimmed;
}

export function setMockStreamSpeed(speed: MockStreamSpeed): MockLogsState {
  const cur = loadMockLogsState();
  return saveMockLogsState({ ...cur, streamSpeed: speed });
}

export function setMockFaultMode(faultMode: MockFaultMode): MockLogsState {
  const cur = loadMockLogsState();
  return saveMockLogsState({ ...cur, faultMode });
}

export function recordApiProcessResult(
  entry: Omit<ApiProcessResultRecord, 'id' | 'timestamp'> & {
    id?: string;
    timestamp?: string;
  }
): ApiProcessResultRecord {
  const cur = loadMockLogsState();
  const record: ApiProcessResultRecord = {
    id: entry.id || `API_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: entry.timestamp || nowIso(),
    scenarioCode: entry.scenarioCode,
    ...(entry.processScope ? { processScope: entry.processScope } : {}),
    ...(entry.pageScope ? { pageScope: entry.pageScope } : {}),
    keyId: typeof entry.keyId === 'string' && entry.keyId.trim() ? entry.keyId.trim() : null,
    keyName: resolveLoggedKeyName(entry.keyName),
    ...(Array.isArray(entry.keyTrail) && entry.keyTrail.length > 0
      ? { keyTrail: entry.keyTrail.map((k) => resolveLoggedKeyName(k)) }
      : {}),
    ...(entry.provider ? { provider: entry.provider } : {}),
    ...(entry.modelId ? { modelId: entry.modelId } : {}),
    ...(entry.tokens !== undefined ? { tokens: entry.tokens } : {}),
    operation: entry.operation,
    stage: entry.stage,
    status: entry.status,
    durationMs: Math.max(0, Math.round(entry.durationMs)),
    summary: entry.summary,
    details: entry.details,
  };
  const nextList = [
    record,
    ...cur.apiProcessResults.filter((r) => r.id !== record.id),
  ];
  saveMockLogsState({ ...cur, apiProcessResults: nextList });
  return record;
}

export function upsertStreamingResult(
  entry: Omit<StreamingResultRecord, 'timestamp'> & { timestamp?: string }
): StreamingResultRecord {
  const cur = loadMockLogsState();
  const record: StreamingResultRecord = {
    ...entry,
    timestamp: entry.timestamp || nowIso(),
  };
  const existingIdx = cur.streamingResults.findIndex((r) => r.id === record.id);
  const nextList =
    existingIdx >= 0
      ? cur.streamingResults.map((r) => (r.id === record.id ? record : r))
      : [record, ...cur.streamingResults];
  saveMockLogsState({ ...cur, streamingResults: nextList });
  return record;
}

export function recordMockTestingResult(
  entry: Omit<TestingResultRecord, 'id' | 'timestamp'> & {
    id?: string;
    timestamp?: string;
  }
): TestingResultRecord {
  const cur = loadMockLogsState();
  const record: TestingResultRecord = {
    id: entry.id || `MOCK_TEST_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: entry.timestamp || nowIso(),
    testCode: entry.testCode,
    ...(entry.processScope ? { processScope: entry.processScope } : {}),
    testName: entry.testName,
    category: entry.category,
    status: entry.status,
    durationMs: Math.max(0, Math.round(entry.durationMs)),
    summary: entry.summary,
    details: entry.details,
  };
  const nextList = [
    record,
    ...cur.testingResults.filter((r) => r.id !== record.id),
  ];
  saveMockLogsState({ ...cur, testingResults: nextList });
  return record;
}

export function clearMockTestData(): MockWorkspaceState {
  removeStorageItem(MOCK_WORKSPACE_STORAGE_KEY);
  removeStorageItem(MOCK_LOGS_STORAGE_KEY);
  const fresh = createInitialMockProject('MOCK_PROJ_001');
  const ws: MockWorkspaceState = {
    active_project_id: fresh.project.project_id,
    projects: [fresh],
  };
  writeStorageItem(MOCK_WORKSPACE_STORAGE_KEY, JSON.stringify(ws));
  writeStorageItem(MOCK_LOGS_STORAGE_KEY, JSON.stringify(DEFAULT_LOGS_STATE));
  notifyListeners();
  return ws;
}

export function clearMockApiProcessResults(): MockLogsState {
  const cur = loadMockLogsState();
  return saveMockLogsState({
    ...cur,
    apiProcessResults: [],
  });
}

export function buildMockResultsExportPayload(project?: NovelProject | null) {
  const logs = loadMockLogsState();
  return {
    exported_at: nowIso(),
    studio_mode: getStudioExecutionMode(),
    active_mock_project_id: project?.project.project_id ?? null,
    active_mock_project_title: project?.project.title ?? null,
    api_process_results_count: logs.apiProcessResults.length,
    streaming_results_count: logs.streamingResults.length,
    testing_results_count: logs.testingResults.length,
    api_process_results: logs.apiProcessResults,
    streaming_results: logs.streamingResults,
    testing_results: logs.testingResults,
  };
}

export function buildMockTestingResultsExportPayload(project?: NovelProject | null) {
  const logs = loadMockLogsState();
  const passed = logs.testingResults.filter((r) => r.status === 'PASS').length;
  const warned = logs.testingResults.filter((r) => r.status === 'WARN').length;
  const failed = logs.testingResults.filter((r) => r.status === 'FAIL').length;
  return {
    exported_at: nowIso(),
    studio_mode: 'mock' as const,
    active_project_id: project?.project.project_id ?? null,
    active_project_title: project?.project.title ?? null,
    summary: {
      total: logs.testingResults.length,
      passed,
      warned,
      failed,
    },
    testing_results: logs.testingResults,
  };
}

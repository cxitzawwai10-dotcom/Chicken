import { resolveLoggedKeyName } from './apiKeyNaming';
import { nowIso } from './studioEngine';
import type {
  ApiProcessResultRecord,
  StreamingResultRecord,
  StudioLogPageScope,
  TestingResultRecord,
} from './studioLogTypes';
import type { NovelProject } from './types';

export interface ProductionStreamingResultRecord {
  id: string;
  timestamp: string;
  processScope?: 'process_01' | 'process_02' | 'shared';
  pageScope?: StudioLogPageScope;
  operation: string;
  chunksReceived: number;
  totalChunks: number;
  progressPercent: number;
  status: StreamingResultRecord['status'];
  previewSnippet: string;
  errorMessage?: string;
}

export interface ProductionLogsState {
  apiProcessResults: ApiProcessResultRecord[];
  streamingResults: ProductionStreamingResultRecord[];
  testingResults: TestingResultRecord[];
}

export const PRODUCTION_LOGS_STORAGE_KEY = 'cinematic_ai_studio_production_logs_v1';

const MAX_PRODUCTION_RESULT_RECORDS = 80;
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

export function subscribeProductionResults(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const DEFAULT_PRODUCTION_LOGS_STATE: ProductionLogsState = {
  apiProcessResults: [],
  streamingResults: [],
  testingResults: [],
};

export function loadProductionLogsState(): ProductionLogsState {
  const raw = readStorageItem(PRODUCTION_LOGS_STORAGE_KEY);
  if (!raw) {
    return {
      apiProcessResults: [],
      streamingResults: [],
      testingResults: [],
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ProductionLogsState>;
    return {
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
    return { ...DEFAULT_PRODUCTION_LOGS_STATE };
  }
}

function saveProductionLogsState(next: ProductionLogsState): ProductionLogsState {
  const trimmed: ProductionLogsState = {
    apiProcessResults: next.apiProcessResults.slice(0, MAX_PRODUCTION_RESULT_RECORDS),
    streamingResults: next.streamingResults.slice(0, MAX_PRODUCTION_RESULT_RECORDS),
    testingResults: next.testingResults.slice(0, MAX_PRODUCTION_RESULT_RECORDS),
  };
  writeStorageItem(PRODUCTION_LOGS_STORAGE_KEY, JSON.stringify(trimmed));
  notifyListeners();
  return trimmed;
}

export function recordProductionApiProcessResult(
  entry: Omit<ApiProcessResultRecord, 'id' | 'timestamp'> & {
    id?: string;
    timestamp?: string;
  }
): ApiProcessResultRecord {
  const cur = loadProductionLogsState();
  const record: ApiProcessResultRecord = {
    id:
      entry.id ||
      `PROD_API_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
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
  saveProductionLogsState({
    ...cur,
    apiProcessResults: nextList,
  });
  return record;
}

export function upsertProductionStreamingResult(
  entry: Omit<ProductionStreamingResultRecord, 'timestamp'> & {
    timestamp?: string;
  }
): ProductionStreamingResultRecord {
  const cur = loadProductionLogsState();
  const record: ProductionStreamingResultRecord = {
    ...entry,
    timestamp: entry.timestamp || nowIso(),
  };
  const existingIdx = cur.streamingResults.findIndex((r) => r.id === record.id);
  const nextList =
    existingIdx >= 0
      ? cur.streamingResults.map((r) => (r.id === record.id ? record : r))
      : [record, ...cur.streamingResults];
  saveProductionLogsState({
    ...cur,
    streamingResults: nextList,
  });
  return record;
}

export function recordProductionTestingResult(
  entry: Omit<TestingResultRecord, 'id' | 'timestamp'> & {
    id?: string;
    timestamp?: string;
  }
): TestingResultRecord {
  const cur = loadProductionLogsState();
  const record: TestingResultRecord = {
    id:
      entry.id ||
      `PROD_TEST_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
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
  saveProductionLogsState({
    ...cur,
    testingResults: nextList,
  });
  return record;
}

export function clearProductionLogsState(): ProductionLogsState {
  removeStorageItem(PRODUCTION_LOGS_STORAGE_KEY);
  const empty: ProductionLogsState = {
    apiProcessResults: [],
    streamingResults: [],
    testingResults: [],
  };
  writeStorageItem(PRODUCTION_LOGS_STORAGE_KEY, JSON.stringify(empty));
  notifyListeners();
  return empty;
}

export function clearProductionApiProcessResults(): ProductionLogsState {
  const cur = loadProductionLogsState();
  return saveProductionLogsState({
    ...cur,
    apiProcessResults: [],
  });
}

export function buildProductionResultsExportPayload(project?: NovelProject | null) {
  const logs = loadProductionLogsState();
  return {
    exported_at: nowIso(),
    studio_mode: 'production' as const,
    active_project_id: project?.project.project_id ?? null,
    active_project_title: project?.project.title ?? null,
    api_process_results_count: logs.apiProcessResults.length,
    streaming_results_count: logs.streamingResults.length,
    testing_results_count: logs.testingResults.length,
    api_process_results: logs.apiProcessResults,
    streaming_results: logs.streamingResults,
    testing_results: logs.testingResults,
  };
}

export function buildProductionTestingResultsExportPayload(project?: NovelProject | null) {
  const logs = loadProductionLogsState();
  const passed = logs.testingResults.filter((r) => r.status === 'PASS').length;
  const warned = logs.testingResults.filter((r) => r.status === 'WARN').length;
  const failed = logs.testingResults.filter((r) => r.status === 'FAIL').length;
  return {
    exported_at: nowIso(),
    studio_mode: 'production' as const,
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

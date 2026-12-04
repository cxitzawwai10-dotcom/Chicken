export type StudioExecutionMode = 'production' | 'mock';
export type StudioLogPageScope =
  | 'page_01'
  | 'page_1_5'
  | 'page_1_6'
  | 'page_02'
  | 'page_03'
  | 'page_04'
  | 'page_05';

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

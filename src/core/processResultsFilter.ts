import type {
  ApiProcessResultRecord,
  StudioExecutionMode,
  StudioLogPageScope,
  TestingResultRecord,
} from './types';
import type { ProductionStreamingResultRecord } from './productionResultsStore';
import { nowIso } from './studioEngine';
import type { NovelProject } from './types';

const PROCESS_02_STAGE_SET = new Set([
  'PROCESS_02',
  'SCREENPLAY',
  'SCREENPLAY_BREAKDOWN',
  'SHOT_BREAKDOWN',
  'SHOT_REFINEMENT',
  'SCENE_REVIEW',
  'SHOT_REVIEW',
  'FLOW_EXPORT',
  'THREE_BOX_VALIDATION',
  'THREE_BOX_MAPPING',
  'PROCESS_02_LOCK',
  'PROCESS_02_GATE',
  'PROCESS_02_SOURCE',
  'VISUAL_CONTINUITY',
  'CINEMATIC_EXPORT',
  'CONVERTING_NOVEL_INTO_SCREENPLAY',
  'BREAKING_DOWN_SCENES',
  'BREAKING_DOWN_SHOTS',
  'GENERATING_FIRST_FRAME_PROMPTS',
  'GENERATING_LAST_FRAME_PROMPTS',
  'GENERATING_MOTION_CINEMATIC_PROMPTS',
  'RUNNING_AI_QUALITY_VALIDATION',
  'AUTOMATICALLY_APPROVING_VALID_OUTPUTS',
  'PREPARING_FINAL_PRODUCTION_PACKAGE',
  'FINAL_OUTPUT_READY',
]);

const PROCESS_01_STAGE_PREFIXES = [
  'PROCESS_01',
  'INPUT_VALIDATION',
  'STORY_BIBLE',
  'STORY_BLUEPRINT',
  'READY_TO_WRITE',
  'PART_',
  'CHAPTER_',
  'COMPLETE_NOVEL',
  'FINAL_NOVEL',
  'NOVEL_ASSEMBLY',
  'ANALYZING_USER_INPUT',
  'DEVELOPING_STORY_CONCEPT',
  'BUILDING_STORY_STRUCTURE',
  'GENERATING_NOVEL',
  'CHECKING_STORY_CONTINUITY',
  'CREATING_STORY_BIBLE',
  'MEMORY_ISOLATION',
  'VERSION_CONTROL',
  'STREAMING_CANCEL',
  'STREAMING_ERROR',
  'STREAMING_RETRY',
  'MODE_ISOLATION',
  'CLEAR_DATA_SAFETY',
];

const PROCESS_02_SCENARIO_CODES = new Set(['M06', 'M20', 'M21', 'M22', 'M25', 'T06']);

export function isProcess02ApiResult(rec: ApiProcessResultRecord): boolean {
  if (rec.processScope === 'process_02') return true;
  if (rec.processScope === 'process_01') return false;

  const stageUpper = (rec.stage || '').trim().toUpperCase();
  const op = (rec.operation || '').trim();
  const code = (rec.scenarioCode || '').trim().toUpperCase();

  if (code && PROCESS_02_SCENARIO_CODES.has(code)) return true;
  if (/^M(0[1-5]|0[7-9]|1[0-9]|2[34])$/.test(code)) return false;

  if (PROCESS_02_STAGE_SET.has(stageUpper)) return true;
  if (PROCESS_01_STAGE_PREFIXES.some((prefix) => stageUpper.startsWith(prefix))) {
    return false;
  }

  return /Process\s*0?2|Screenplay|Scene\b|Shot\b|Shots\b|First Frame|Last Frame|Motion\s*&\s*Cinematic|Flow AI|3-?Box|Animation Reference/i.test(
    op
  );
}

export function isProcess02TestingResult(rec: TestingResultRecord): boolean {
  if (rec.processScope === 'process_02') return true;
  if (rec.processScope === 'process_01') return false;

  const codeUpper = (rec.testCode || '').trim().toUpperCase();
  const categoryUpper = (rec.category || '').trim().toUpperCase();
  const name = (rec.testName || '').trim();

  if (codeUpper.startsWith('P2_')) return true;
  if (PROCESS_02_SCENARIO_CODES.has(codeUpper)) return true;
  if (/^(T0[1-5]|M(0[1-5]|0[7-9]|1[0-9]|2[34]))$/.test(codeUpper)) return false;

  if (PROCESS_02_STAGE_SET.has(categoryUpper)) return true;
  if (PROCESS_01_STAGE_PREFIXES.some((prefix) => categoryUpper.startsWith(prefix))) {
    return false;
  }

  return /Process\s*0?2|Screenplay|Scene|Shot|First Frame|Last Frame|Motion|Flow AI|3-?Box/i.test(
    name
  );
}

export function isProcess02StreamingResult(
  rec: Pick<ProductionStreamingResultRecord, 'processScope' | 'operation'>
): boolean {
  if (rec.processScope === 'process_02') return true;
  if (rec.processScope === 'process_01') return false;

  const op = (rec.operation || '').trim();
  if (/Process\s*0?1\b/i.test(op)) return false;

  return /Process\s*0?2|Screenplay|Scene\b|Shot\b|Shots\b|First Frame|Last Frame|Motion\s*&\s*Cinematic|Flow AI|3-?Box/i.test(
    op
  );
}

export function filterProcess02ApiResults(
  records: ApiProcessResultRecord[]
): ApiProcessResultRecord[] {
  return records.filter(isProcess02ApiResult);
}

export function filterProcess02StreamingResults<
  T extends Pick<ProductionStreamingResultRecord, 'processScope' | 'operation'>
>(records: T[]): T[] {
  return records.filter(isProcess02StreamingResult);
}

export function filterProcess02TestingResults(
  records: TestingResultRecord[]
): TestingResultRecord[] {
  return records.filter(isProcess02TestingResult);
}

export function buildProcess02ResultsExportPayload(
  mode: StudioExecutionMode,
  apiResults: ApiProcessResultRecord[],
  testingResults: TestingResultRecord[],
  project?: NovelProject | null
) {
  const scopedApi = filterProcess02ApiResults(apiResults);
  const scopedTesting = filterProcess02TestingResults(testingResults);
  return {
    exported_at: nowIso(),
    studio_mode: mode,
    process_scope: 'process_02' as const,
    active_project_id: project?.project.project_id ?? null,
    active_project_title: project?.project.title ?? null,
    api_process_results_count: scopedApi.length,
    testing_results_count: scopedTesting.length,
    api_process_results: scopedApi,
    testing_results: scopedTesting,
  };
}

export function buildProcess02TestingResultsExportPayload(
  mode: StudioExecutionMode,
  testingResults: TestingResultRecord[],
  project?: NovelProject | null
) {
  const scopedTesting = filterProcess02TestingResults(testingResults);
  return {
    exported_at: nowIso(),
    studio_mode: mode,
    process_scope: 'process_02' as const,
    active_project_id: project?.project.project_id ?? null,
    active_project_title: project?.project.title ?? null,
    summary: {
      total: scopedTesting.length,
      passed: scopedTesting.filter((r) => r.status === 'PASS').length,
      warned: scopedTesting.filter((r) => r.status === 'WARN').length,
      failed: scopedTesting.filter((r) => r.status === 'FAIL').length,
    },
    testing_results: scopedTesting,
  };
}

export function shouldShowPage05ProcessLogs(options: {
  isExportSection: boolean;
  isFullOutputOpen: boolean;
}): boolean {
  return options.isExportSection && !options.isFullOutputOpen;
}

export function resolveApiResultPageScope(rec: ApiProcessResultRecord): StudioLogPageScope {
  if (rec.pageScope) return rec.pageScope;
  if (isProcess02ApiResult(rec)) return 'page_05';

  const stageUpper = (rec.stage || '').trim().toUpperCase();
  const op = (rec.operation || '').trim();

  if (
    stageUpper === 'STORY_INPUT' ||
    stageUpper === 'STORY_IDEA' ||
    stageUpper === 'INPUT_VALIDATION' ||
    stageUpper === 'STORY_CONCEPT' ||
    /Generate Story Ideas|Story Idea|Interpret Story Input|Story Concept/i.test(op)
  ) {
    return 'page_01';
  }

  if (
    stageUpper === 'STORY_OUTLINE' ||
    stageUpper === 'CHAPTER_OUTLINE_REVIEW' ||
    /Macro Story Outline|Story Outline.*Step 1\.5|Outline.*1\.5/i.test(op)
  ) {
    return 'page_1_5';
  }

  if (
    stageUpper === 'STORY_BLUEPRINT' ||
    stageUpper === 'STORY_BLUEPRINT_REVIEW' ||
    /Full Story Blueprint|Story Blueprint.*1\.6|Update Blueprint Section|Regenerate Blueprint Section/i.test(op)
  ) {
    return 'page_1_6';
  }

  return 'page_02';
}

export function resolveStreamingResultPageScope(
  rec: Pick<ProductionStreamingResultRecord, 'pageScope' | 'processScope' | 'operation'>
): StudioLogPageScope {
  if (rec.pageScope) return rec.pageScope;
  if (isProcess02StreamingResult(rec)) return 'page_05';

  const op = (rec.operation || '').trim();
  if (/Generate Story Ideas|Story Idea|Interpret Story Input|Story Concept/i.test(op)) {
    return 'page_01';
  }
  if (/Macro Story Outline|Story Outline.*Step 1\.5|Outline.*1\.5/i.test(op)) {
    return 'page_1_5';
  }
  if (/Full Story Blueprint|Story Blueprint.*1\.6|Blueprint/i.test(op)) {
    return 'page_1_6';
  }

  return 'page_02';
}

export function isApiResultForPageScope(
  rec: ApiProcessResultRecord,
  targetScope: StudioLogPageScope
): boolean {
  return resolveApiResultPageScope(rec) === targetScope;
}

export function isStreamingResultForPageScope(
  rec: Pick<ProductionStreamingResultRecord, 'pageScope' | 'processScope' | 'operation'>,
  targetScope: StudioLogPageScope
): boolean {
  return resolveStreamingResultPageScope(rec) === targetScope;
}

export function filterApiResultsByPageScope(
  records: ApiProcessResultRecord[],
  targetScope: StudioLogPageScope
): ApiProcessResultRecord[] {
  return records.filter((rec) => isApiResultForPageScope(rec, targetScope));
}

export function filterStreamingResultsByPageScope<
  T extends Pick<ProductionStreamingResultRecord, 'pageScope' | 'processScope' | 'operation'>
>(records: T[], targetScope: StudioLogPageScope): T[] {
  return records.filter((rec) => isStreamingResultForPageScope(rec, targetScope));
}

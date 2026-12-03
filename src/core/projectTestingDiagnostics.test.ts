import { createCompleteSampleStudioProject } from './studioSampleProject';
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMockTestingResultsExportPayload, clearMockTestData, loadMockLogsState, recordMockTestingResult, } from './mockModeStore';
import {
  buildProductionTestingResultsExportPayload, clearProductionLogsState, loadProductionLogsState, recordProductionTestingResult, } from './productionResultsStore';
import {
  evaluateProjectTestingDiagnostics, runProjectTestingDiagnostics, } from './projectTestingDiagnostics';
import { createCompleteSampleStudioProject, createEmptyProject } from './studioEngine';

test('Testing Results Log stays strictly isolated between Production and Mock stores', () => {
  clearProductionLogsState();
  clearMockTestData();

  recordMockTestingResult({
    testCode: 'M01',
    testName: 'Mock Edge Case',
    category: 'INPUT_VALIDATION',
    status: 'PASS',
    durationMs: 12,
    summary: 'Mock testing entry.',
  });

  recordProductionTestingResult({
    testCode: 'API_CONN',
    testName: 'Gemini Connection Test',
    category: 'API_TEST',
    status: 'PASS',
    durationMs: 185,
    summary: 'Verified 8 live models.',
  });

  const prod = loadProductionLogsState();
  const mock = loadMockLogsState();

  assert.equal(prod.testingResults.length, 1);
  assert.equal(prod.testingResults[0].testCode, 'API_CONN');
  assert.equal(mock.testingResults.length, 1);
  assert.equal(mock.testingResults[0].testCode, 'M01');

  const prodExport = buildProductionTestingResultsExportPayload();
  assert.equal(prodExport.studio_mode, 'production');
  assert.equal(prodExport.summary.total, 1);
  assert.equal(prodExport.summary.passed, 1);
  assert.equal(prodExport.testing_results.length, 1);

  const mockExport = buildMockTestingResultsExportPayload();
  assert.equal(mockExport.studio_mode, 'mock');
  assert.equal(mockExport.summary.total, 1);
  assert.equal(mockExport.summary.passed, 1);
  assert.equal(mockExport.testing_results.length, 1);
});

test('runProjectTestingDiagnostics audits empty, completed, and conflicted projects cleanly', () => {
  clearProductionLogsState();
  clearMockTestData();

  const empty = createEmptyProject('EMPTY_DIAG_01', 'Untitled');
  const emptyChecks = evaluateProjectTestingDiagnostics(empty);
  assert.equal(emptyChecks.length, 6);
  assert.equal(emptyChecks[0].status, 'WARN');

  const sample = createCompleteSampleStudioProject();
  const summary = runProjectTestingDiagnostics(sample, 'production');
  assert.equal(summary.total, 6);
  assert.equal(summary.failed, 0);
  assert.ok(summary.passed >= 4);

  const prodExport = buildProductionTestingResultsExportPayload(sample);
  assert.equal(prodExport.active_project_id, sample.project.project_id);
  assert.equal(prodExport.summary.total, 6);
  assert.equal(prodExport.testing_results.length, 6);

  // Inject an unresolved CRITICAL continuity issue into chapter 1 part 1
  const conflicted = structuredClone(sample);
  conflicted.chapters[0].parts[0].continuity_report.issues.push({
    issue_id: 'CRIT_01',
    severity: 'CRITICAL',
    category: 'character_state',
    description: 'Conflicting character timeline state.',
    suggested_fix: 'Resolve before approval.',
    resolved: false,
  });
  const conflictedSummary = runProjectTestingDiagnostics(conflicted, 'mock');
  const t03 = conflictedSummary.results.find((r) => r.testCode === 'T03');
  assert.equal(t03?.status, 'FAIL');
  assert.equal(conflictedSummary.failed, 1);

  // T01 should PASS when premise is stored in Blueprint and chapters count in chapter_outline
  const outlineOnly = createEmptyProject('OUTLINE_01', 'မျှော်လင့်ခြင်း ခရီးစဉ်');
  outlineOnly.story_input.raw_idea = '';
  outlineOnly.story_input.target_chapters = 0;
  outlineOnly.story_blueprint = {
    blueprint_id: 'BP_TEST_01',
    current_version_number: 1,
    approved_version_number: null,
    approved_version_id: null,
    approved_content_hash: null,
    status: 'draft',
    approved_at: null,
    rejection_reason: null,
    updated_at: null,
    source_tag: 'AI GENERATED',
    main_story_info: {
      title: 'မျှော်လင့်ခြင်း ခရီးစဉ်',
      genre: [],
      tone: 'Drama',
      theme: [],
      story_setting: 'Yangon',
      premise: 'မြန်မာဝတ္ထု ဇာတ်လမ်းအကျဉ်းချုပ်',
      writing_style: 'Literary Burmese',
      point_of_view: 'Third Person',
      language: 'Myanmar',
      target_audience: 'Adult',
    },
    story_structure: {
      opening_hook: '',
      inciting_incident: '',
      first_turning_point: '',
      rising_action: '',
      midpoint_shift: '',
      complications_escalation: '',
      dark_night_all_is_lost: '',
      climax: '',
      falling_action: '',
      resolution: '',
      ending_impact: '',
    },
    character_architecture: [],
    world_building: {
      setting_and_era: '',
      locations: [],
      rules_and_constraints: [],
      atmosphere_and_culture: '',
      important_objects: [],
    },
    plot_architecture: {
      central_conflict: '',
      main_plot: '',
      subplots: [],
      major_twists: [],
      foreshadowing_seeds: [],
      mystery_payoffs: [],
    },
    ending_architecture: {
      ending_type: '',
      planned_ending: '',
      climax_payoff: '',
      final_character_states: [],
      final_emotional_resonance: '',
    },
    chapter_outlines: [],
    versions: [],
    affected_approved_chapter_ids: [],
  };
  outlineOnly.chapter_outline = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'အစ',
      objective: 'မိတ်ဆက်',
      key_turning_point: 'စတင်ခြင်း',
      estimated_parts_count: 2,
      planned_parts: [],
      status: 'not_started',
      approval_status: 'not_required',
      key_events: [],
    },
  ];
  const outlineChecks = evaluateProjectTestingDiagnostics(outlineOnly);
  const t01 = outlineChecks.find((c) => c.testCode === 'T01');
  assert.equal(t01?.status, 'PASS');
  assert.match(t01?.summary || '', /target: 1 chapters/);

  // T03 should FAIL if latest chapter version has status === 'blocked_critical' even with empty issues
  const blockedVer = structuredClone(sample);
  blockedVer.chapters[0].versions = [
    {
      version_id: 'VER_BLK',
      version_number: 1,
      created_at: new Date().toISOString(),
      source: 'generated',
      revision_reason: null,
      blueprint_version_number: 1,
      status: 'REVIEW_REQUIRED',
      title: blockedVer.chapters[0].title,
      compiled_prose: '...',
      chapter_summary: '...',
      chapter_ending: '...',
      word_count: 10,
      char_count: 50,
      continuity_report: {
        status: 'blocked_critical',
        checked_at: new Date().toISOString(),
        issues: [],
      },
      quality_report: {
        status: 'evaluated',
        score: 75,
        overall_result: 'PASS',
        strengths: [],
        weaknesses: [],
        required_corrections: [],
        optional_improvements: [],
      },
      memory_update_proposal: {
        new_facts: [],
        character_changes: [],
        timeline_events: [],
        plot_thread_changes: [],
        location_changes: [],
        object_changes: [],
      },
      chunks: [],
    },
  ];
  const blockedChecks = evaluateProjectTestingDiagnostics(blockedVer);
  assert.equal(blockedChecks.find((c) => c.testCode === 'T03')?.status, 'FAIL');
});

import {
  buildProcess02ResultsExportPayload,
  buildProcess02TestingResultsExportPayload,
  filterProcess02ApiResults,
  filterProcess02StreamingResults,
  filterProcess02TestingResults,
  isProcess02ApiResult,
  isProcess02StreamingResult,
  isProcess02TestingResult,
  shouldShowPage05ProcessLogs,
} from './processResultsFilter';
import type {
  ApiProcessResultRecord,
  StreamingResultRecord,
  TestingResultRecord,
} from './mockModeStore';

test('processResultsFilter isolates Process 02 API and Testing logs from Process 01 logs', () => {
  const mixedApi: ApiProcessResultRecord[] = [
    {
      id: 'api_p1_scope',
      timestamp: '2026-11-28T00:00:00.000Z',
      processScope: 'process_01',
      stage: 'INPUT_VALIDATION',
      operation: 'Process 01 Input Check',
      status: 'PASS',
      durationMs: 10,
      summary: 'P1 check.',
    },
    {
      id: 'api_p1_legacy',
      timestamp: '2026-11-28T00:00:01.000Z',
      stage: 'CHAPTER_APPROVED',
      operation: 'Approve Chapter 1',
      scenarioCode: 'M05',
      status: 'PASS',
      durationMs: 12,
      summary: 'Legacy P1 record.',
    },
    {
      id: 'api_p2_scope',
      timestamp: '2026-11-28T00:00:02.000Z',
      processScope: 'process_02',
      stage: 'CONVERTING_NOVEL_INTO_SCREENPLAY',
      operation: 'Convert CH_001 to Screenplay',
      status: 'PASS',
      durationMs: 42,
      summary: 'P2 screenplay done.',
    },
    {
      id: 'api_p2_legacy',
      timestamp: '2026-11-28T00:00:03.000Z',
      stage: 'SHOT_BREAKDOWN',
      operation: 'Generate Shots for SC_001',
      scenarioCode: 'M21',
      status: 'PASS',
      durationMs: 31,
      summary: 'Legacy P2 shot breakdown.',
    },
  ];

  assert.equal(isProcess02ApiResult(mixedApi[0]), false);
  assert.equal(isProcess02ApiResult(mixedApi[1]), false);
  assert.equal(isProcess02ApiResult(mixedApi[2]), true);
  assert.equal(isProcess02ApiResult(mixedApi[3]), true);

  const scopedApi = filterProcess02ApiResults(mixedApi);
  assert.deepEqual(
    scopedApi.map((r) => r.id),
    ['api_p2_scope', 'api_p2_legacy']
  );

  const mixedTesting: TestingResultRecord[] = [
    {
      id: 'test_p1_t01',
      timestamp: '2026-11-28T00:00:00.000Z',
      processScope: 'process_01',
      testCode: 'T01',
      testName: 'Story Input Integrity',
      category: 'SCHEMA_VALIDATION',
      status: 'PASS',
      durationMs: 2,
      summary: 'P1 diagnostic.',
    },
    {
      id: 'test_p1_m04',
      timestamp: '2026-11-28T00:00:01.000Z',
      testCode: 'M04',
      testName: 'Chapter Continuity Block',
      category: 'CONTINUITY',
      status: 'PASS',
      durationMs: 3,
      summary: 'P1 edge case.',
    },
    {
      id: 'test_p2_diag',
      timestamp: '2026-11-28T00:00:02.000Z',
      processScope: 'process_02',
      testCode: 'P2_T04',
      testName: '3-Box Flow AI Prompt Completeness',
      category: 'THREE_BOX_VALIDATION',
      status: 'PASS',
      durationMs: 4,
      summary: 'P2 3-box check.',
    },
    {
      id: 'test_p2_m21',
      timestamp: '2026-11-28T00:00:03.000Z',
      testCode: 'M21',
      testName: 'Shot Breakdown Prompts',
      category: 'SHOT_BREAKDOWN',
      status: 'PASS',
      durationMs: 5,
      summary: 'P2 edge case.',
    },
  ];

  assert.equal(isProcess02TestingResult(mixedTesting[0]), false);
  assert.equal(isProcess02TestingResult(mixedTesting[1]), false);
  assert.equal(isProcess02TestingResult(mixedTesting[2]), true);
  assert.equal(isProcess02TestingResult(mixedTesting[3]), true);

  const scopedTesting = filterProcess02TestingResults(mixedTesting);
  assert.deepEqual(
    scopedTesting.map((r) => r.id),
    ['test_p2_diag', 'test_p2_m21']
  );

  const sample = createCompleteSampleStudioProject();
  const combinedExport = buildProcess02ResultsExportPayload(
    'mock',
    mixedApi,
    mixedTesting,
    sample
  );
  assert.equal(combinedExport.process_scope, 'process_02');
  assert.equal(combinedExport.api_process_results_count, 2);
  assert.equal(combinedExport.testing_results_count, 2);

  const testingExport = buildProcess02TestingResultsExportPayload(
    'mock',
    mixedTesting,
    sample
  );
  assert.equal(testingExport.process_scope, 'process_02');
  assert.equal(testingExport.summary.total, 2);
  assert.equal(testingExport.summary.passed, 2);
});

test('runProjectTestingDiagnostics with process_02 scope emits P2_T01..P2_T06 tagged process_02', () => {
  clearProductionLogsState();
  clearMockTestData();

  const sample = createCompleteSampleStudioProject();
  const p2Summary = runProjectTestingDiagnostics(sample, 'mock', 'process_02');
  assert.equal(p2Summary.total, 6);
  assert.deepEqual(
    p2Summary.results.map((r) => r.testCode),
    ['P2_T01', 'P2_T02', 'P2_T03', 'P2_T04', 'P2_T05', 'P2_T06']
  );
  assert.ok(p2Summary.results.every((r) => r.processScope === 'process_02'));

  const stored = loadMockLogsState().testingResults;
  assert.equal(filterProcess02TestingResults(stored).length, 6);
});

test('shouldShowPage05ProcessLogs hides API and Testing results logs while Final Output viewer is open', () => {
  assert.equal(
    shouldShowPage05ProcessLogs({ isExportSection: true, isFullOutputOpen: false }),
    true
  );
  assert.equal(
    shouldShowPage05ProcessLogs({ isExportSection: true, isFullOutputOpen: true }),
    false
  );
  assert.equal(
    shouldShowPage05ProcessLogs({ isExportSection: false, isFullOutputOpen: false }),
    false
  );
  assert.equal(
    shouldShowPage05ProcessLogs({ isExportSection: false, isFullOutputOpen: true }),
    false
  );
});

import fs from 'node:fs';
import path from 'node:path';

test('Testing Results Log UI lives exclusively inside ApiManagerPanel', () => {
  const apiMgrSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ApiManagerPanel.tsx'),
    'utf8'
  );
  const mockCardsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MockResultsCards.tsx'),
    'utf8'
  );
  const appSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8'
  );
  const settingsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ProjectSettingsPanel.tsx'),
    'utf8'
  );

  assert.match(apiMgrSrc, /TestingResultsLogCard/);
  assert.doesNotMatch(mockCardsSrc, /testing-results-log-card|TestingResultsLogCard|Testing Results Log/);
  assert.doesNotMatch(appSrc, /TestingResultsLogCard/);
  assert.doesNotMatch(settingsSrc, /testing-results-log-card|TestingResultsLogCard/);
});

test('Streaming Results displays real-time percentage progress and white output text', () => {
  const mockCardsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MockResultsCards.tsx'),
    'utf8'
  );

  assert.match(mockCardsSrc, /data-testid="streaming-header-live-progress"/);
  assert.match(mockCardsSrc, /data-testid="streaming-result-progress"/);
  assert.match(mockCardsSrc, /role="progressbar"/);

  const streamTextTagMatch = mockCardsSrc.match(
    /data-testid="streaming-result-text"[\s\S]*?className="([^"]+)"/
  );
  assert.ok(streamTextTagMatch, 'Expected streaming-result-text element in MockResultsCards.tsx');
  assert.match(streamTextTagMatch[1], /\btext-white\b/);
  assert.doesNotMatch(streamTextTagMatch[1], /studio-neon-log-text/);
});

test('filterProcess02StreamingResults isolates Process 02 streams from Process 01 streams', () => {
  const mixedStreams: StreamingResultRecord[] = [
    {
      id: 'strm_p1_scope',
      timestamp: '2026-11-29T00:00:00.000Z',
      processScope: 'process_01',
      operation: 'Process 01 Stream · CH_001 Part 1',
      speed: 'fast',
      chunksReceived: 3,
      totalChunks: 4,
      progressPercent: 75,
      status: 'STREAMING',
      previewSnippet: 'မိုးသက်လေပြင်း...',
    },
    {
      id: 'strm_p1_legacy',
      timestamp: '2026-11-29T00:00:01.000Z',
      operation: 'Process 01 · Novel Pipeline Stream',
      speed: 'fast',
      chunksReceived: 4,
      totalChunks: 4,
      progressPercent: 100,
      status: 'COMPLETED',
      previewSnippet: 'Novel done.',
    },
    {
      id: 'strm_p2_scope',
      timestamp: '2026-11-29T00:00:02.000Z',
      processScope: 'process_02',
      operation: 'Process 02 · Cinematic Pipeline Stream',
      speed: 'fast',
      chunksReceived: 2,
      totalChunks: 5,
      progressPercent: 40,
      status: 'STREAMING',
      previewSnippet: 'Converting scene SC_001...',
    },
    {
      id: 'strm_p2_legacy',
      timestamp: '2026-11-29T00:00:03.000Z',
      operation: 'Process 02 Stream · Shots SC_001',
      speed: 'fast',
      chunksReceived: 3,
      totalChunks: 3,
      progressPercent: 100,
      status: 'COMPLETED',
      previewSnippet: 'SH_001 | Box1=...',
    },
  ];

  assert.equal(isProcess02StreamingResult(mixedStreams[0]), false);
  assert.equal(isProcess02StreamingResult(mixedStreams[1]), false);
  assert.equal(isProcess02StreamingResult(mixedStreams[2]), true);
  assert.equal(isProcess02StreamingResult(mixedStreams[3]), true);

  const filtered = filterProcess02StreamingResults(mixedStreams);
  assert.deepEqual(
    filtered.map((s) => s.id),
    ['strm_p2_scope', 'strm_p2_legacy']
  );
});

test('API Process Results log renders result texts in white without neon gradient overrides', () => {
  const mockCardsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MockResultsCards.tsx'),
    'utf8'
  );

  const apiTextTagMatch = mockCardsSrc.match(
    /data-testid="api-result-text"[\s\S]*?className="([^"]+)"/
  );
  assert.ok(apiTextTagMatch, 'Expected api-result-text element in MockResultsCards.tsx');
  assert.match(apiTextTagMatch[1], /\btext-white\b/);
  assert.doesNotMatch(apiTextTagMatch[1], /studio-neon-log-text/);

  const scrollSectionMatch = mockCardsSrc.match(
    /data-testid="api-process-results-scroll"[\s\S]*?<\/section>/
  );
  assert.ok(scrollSectionMatch, 'Expected api-process-results-scroll block in MockResultsCards.tsx');
  assert.doesNotMatch(scrollSectionMatch[0], /studio-neon-log-text|studio-neon-log-heading/);
  assert.match(scrollSectionMatch[0], /text-white/);
});

test('Page 03 chapter approval automatically navigates to Page 04 (cinematic_dashboard)', () => {
  const appSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8'
  );

  const singleHandlerMatch = appSrc.match(
    /const handleSingleChapterAction = async[\s\S]*?^\s{2}\};/m
  );
  assert.ok(singleHandlerMatch, 'Expected handleSingleChapterAction in App.tsx');
  assert.match(singleHandlerMatch[0], /return action === 'APPROVE';/);
  assert.match(
    singleHandlerMatch[0],
    /if \(shouldNavigateToPage04 && sectionRef\.current === 'novel'\)[\s\S]*?navigateTo\('cinematic_dashboard'/
  );

  const approveHandlerMatch = appSrc.match(
    /const handleApproveChapter = async[\s\S]*?^\s{2}\};/m
  );
  assert.ok(approveHandlerMatch, 'Expected handleApproveChapter in App.tsx');
  assert.match(
    approveHandlerMatch[0],
    /if \(approved && sectionRef\.current === 'novel'\)[\s\S]*?navigateTo\('cinematic_dashboard'/
  );
});

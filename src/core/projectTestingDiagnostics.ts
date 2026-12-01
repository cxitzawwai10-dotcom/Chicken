import {
  recordMockTestingResult,
  type StudioExecutionMode,
  type TestingResultRecord,
} from './mockModeStore';
import { recordProductionTestingResult } from './productionResultsStore';
import { canConvertChapterToScreenplay, nowIso } from './studioEngine';
import { deriveProcess02State, isFinalOutputAvailable } from './twoStageProcess';
import type { NovelProject } from './types';

export type ProjectDiagnosticScope = 'all' | 'process_02';

export interface ProjectDiagnosticCheck {
  testCode: string;
  testName: string;
  category: string;
  processScope: 'process_01' | 'process_02';
  status: TestingResultRecord['status'];
  durationMs: number;
  summary: string;
  details?: string;
}

export interface ProjectTestingDiagnosticsSummary {
  total: number;
  passed: number;
  warned: number;
  failed: number;
  results: TestingResultRecord[];
}

export function evaluateProcess02TestingDiagnostics(
  project?: NovelProject | null
): ProjectDiagnosticCheck[] {
  if (!project) {
    return [
      {
        testCode: 'P2_T01',
        testName: 'Process 02 Active Project Check',
        category: 'PROCESS_02_SOURCE',
        processScope: 'process_02',
        status: 'WARN',
        durationMs: 1,
        summary: 'No active project selected to audit Process 02 outputs.',
      },
    ];
  }

  const checks: ProjectDiagnosticCheck[] = [];
  const p2 = deriveProcess02State(project);
  const selectedChapterId =
    p2.selectedChapterId || project.scenes[0]?.source_chapter_id || '';
  const approvedChaptersCount = project.chapters.filter(
    (ch) => ch.approval_status === 'approved'
  ).length;

  // P2_T01 — Source Chapter & Snapshot Lock
  const t01Start = Date.now();
  const hasSnapshot = Boolean(p2.approvedNovelSnapshot);
  checks.push({
    testCode: 'P2_T01',
    testName: 'Process 02 Approved Source Chapter Lock',
    category: 'PROCESS_02_SOURCE',
    processScope: 'process_02',
    status: hasSnapshot || approvedChaptersCount > 0 ? 'PASS' : 'WARN',
    durationMs: Math.max(1, Date.now() - t01Start),
    summary: selectedChapterId
      ? `Source chapter ${selectedChapterId} locked (${approvedChaptersCount} approved chapter(s) available for Process 02).`
      : approvedChaptersCount > 0
      ? `${approvedChaptersCount} approved chapter(s) ready; select a chapter in Page 04 to generate Process 02 prompts.`
      : 'No approved chapters available for Process 02 conversion yet.',
  });

  // P2_T02 — Screenplay Scene Breakdown
  const t02Start = Date.now();
  const scopedScenes = selectedChapterId
    ? project.scenes.filter((sc) => sc.source_chapter_id === selectedChapterId)
    : project.scenes;
  const incompleteScenes = scopedScenes.filter(
    (sc) => !sc.scene_title?.trim() || !sc.location?.trim() || !sc.action?.trim()
  );
  checks.push({
    testCode: 'P2_T02',
    testName: 'Screenplay Scene Breakdown Integrity',
    category: 'SCREENPLAY',
    processScope: 'process_02',
    status:
      incompleteScenes.length > 0
        ? 'FAIL'
        : scopedScenes.length > 0
        ? 'PASS'
        : 'WARN',
    durationMs: Math.max(1, Date.now() - t02Start),
    summary:
      incompleteScenes.length > 0
        ? `${incompleteScenes.length} scene(s) missing title, location, or action.`
        : scopedScenes.length > 0
        ? `${scopedScenes.length} screenplay scene(s) validated with location, action, and title.`
        : 'No screenplay scenes generated yet for the selected chapter.',
  });

  // P2_T03 — Shot Breakdown & Camera Specs
  const t03Start = Date.now();
  const scopedSceneIds = new Set(scopedScenes.map((sc) => sc.scene_id));
  const scopedShots = project.shots.filter((sh) => scopedSceneIds.has(sh.scene_id));
  const missingCameraSpecShots = scopedShots.filter(
    (sh) => !sh.shot_type?.trim() || !sh.camera_movement?.trim() || !sh.shot_duration?.trim()
  );
  checks.push({
    testCode: 'P2_T03',
    testName: 'Cinematic Shot Breakdown & Camera Specs',
    category: 'SHOT_BREAKDOWN',
    processScope: 'process_02',
    status:
      missingCameraSpecShots.length > 0
        ? 'FAIL'
        : scopedShots.length > 0
        ? 'PASS'
        : 'WARN',
    durationMs: Math.max(1, Date.now() - t03Start),
    summary:
      missingCameraSpecShots.length > 0
        ? `${missingCameraSpecShots.length} shot(s) missing shot type, camera movement, or duration.`
        : scopedShots.length > 0
        ? `${scopedShots.length} shot(s) validated across ${scopedScenes.length} scene(s) with complete camera specs.`
        : 'No cinematic shots generated yet.',
  });

  // P2_T04 — Strict 3-Box Prompt Completeness
  const t04Start = Date.now();
  const incompleteBoxShots = scopedShots.filter(
    (sh) =>
      !sh.first_frame_prompt?.trim() ||
      !sh.last_frame_prompt?.trim() ||
      !sh.motion_prompt?.trim()
  );
  checks.push({
    testCode: 'P2_T04',
    testName: '3-Box Flow AI Prompt Completeness (Start / End / Motion)',
    category: 'THREE_BOX_VALIDATION',
    processScope: 'process_02',
    status:
      incompleteBoxShots.length > 0
        ? 'FAIL'
        : scopedShots.length > 0
        ? 'PASS'
        : 'WARN',
    durationMs: Math.max(1, Date.now() - t04Start),
    summary:
      incompleteBoxShots.length > 0
        ? `${incompleteBoxShots.length} of ${scopedShots.length} shot(s) have incomplete Box 1/2/3 prompts.`
        : scopedShots.length > 0
        ? `All ${scopedShots.length} shot(s) verified with complete Box 1 (Start), Box 2 (End), and Box 3 (Motion & Audio) prompts (${scopedShots.length * 3} boxes).`
        : 'No 3-box shot prompts generated yet.',
  });

  // P2_T05 — Visual Style & Continuity Alignment
  const t05Start = Date.now();
  const activeStyle =
    project.visualStyleConfig?.animationStyle ||
    project.visualStyleConfig?.artStyle ||
    project.visualStyleConfig?.animationType;
  const visualContinuityCount = project.story_memory?.visual_continuity?.length ?? 0;
  checks.push({
    testCode: 'P2_T05',
    testName: 'Visual Style & Continuity Synchronization',
    category: 'VISUAL_CONTINUITY',
    processScope: 'process_02',
    status: 'PASS',
    durationMs: Math.max(1, Date.now() - t05Start),
    summary: `Style: ${activeStyle || 'Default Cinematic'} · ${visualContinuityCount} visual continuity anchor(s) tracked for Process 02.`,
  });

  // P2_T06 — Flow AI Final Output & Package Readiness
  const t06Start = Date.now();
  const finalUnlocked = isFinalOutputAvailable(
    project,
    selectedChapterId || undefined
  );
  checks.push({
    testCode: 'P2_T06',
    testName: 'Google Flow AI Final Output & Export Readiness',
    category: 'FLOW_EXPORT',
    processScope: 'process_02',
    status: finalUnlocked ? 'PASS' : 'WARN',
    durationMs: Math.max(1, Date.now() - t06Start),
    summary: finalUnlocked
      ? `Final Output unlocked (${scopedScenes.length} scene(s), ${scopedShots.length} shot(s)) and ready for JSON export.`
      : `Final Output not unlocked yet (${p2.executionState.status} · ${p2.executionState.progress_percent}%).`,
  });

  return checks;
}

export function evaluateProjectTestingDiagnostics(
  project?: NovelProject | null,
  scope: ProjectDiagnosticScope = 'all'
): ProjectDiagnosticCheck[] {
  if (scope === 'process_02') {
    return evaluateProcess02TestingDiagnostics(project);
  }
  if (!project) {
    return [
      {
        testCode: 'T01',
        testName: 'Active Project Availability Check',
        category: 'DIAGNOSTIC',
        processScope: 'process_01',
        status: 'WARN',
        durationMs: 1,
        summary: 'No active novel project selected to audit.',
      },
    ];
  }

  const checks: ProjectDiagnosticCheck[] = [];

  // T01 — Story Input & Project Metadata Integrity
  const t01Start = Date.now();
  const hasTitle = Boolean(project.project.title?.trim());
  const hasIdea = Boolean(
    project.story_input.raw_idea?.trim() ||
      project.story_concept?.concept_summary?.trim() ||
      project.story_blueprint?.main_story_info?.premise?.trim() ||
      project.story_bible?.premise?.trim()
  );
  const targetChapters =
    project.story_input.target_chapters && project.story_input.target_chapters > 0
      ? project.story_input.target_chapters
      : project.chapter_outline?.length ||
        project.story_blueprint?.chapter_outlines?.length ||
        project.chapters?.length ||
        0;
  checks.push({
    testCode: 'T01',
    testName: 'Story Input & Project Metadata Integrity',
    category: 'SCHEMA_VALIDATION',
    processScope: 'process_01',
    status: hasTitle && hasIdea && targetChapters > 0 ? 'PASS' : 'WARN',
    durationMs: Math.max(1, Date.now() - t01Start),
    summary:
      hasTitle && hasIdea
        ? `Project "${project.project.title}" verified (target: ${targetChapters} chapters, language: ${project.project.language}).`
        : 'Missing story premise or project title in Story Input or Blueprint.',
  });

  // T02 — Story Bible & Architecture Gate
  const t02Start = Date.now();
  const outlineCount = project.chapter_outline.length;
  const archApproved =
    Boolean(project.workflow.architecture_approved) &&
    Boolean(project.workflow.outline_approved);
  const blueprintApproved = project.story_blueprint?.status === 'approved';
  checks.push({
    testCode: 'T02',
    testName: 'Story Architecture & Blueprint Approval Gate',
    category: 'WORKFLOW_GATE',
    processScope: 'process_01',
    status: archApproved || blueprintApproved ? 'PASS' : outlineCount > 0 ? 'WARN' : 'WARN',
    durationMs: Math.max(1, Date.now() - t02Start),
    summary:
      archApproved || blueprintApproved
        ? `Architecture approved (${outlineCount} outlined chapters, ${project.characters.length} characters, ${project.world.locations.length} locations).`
        : outlineCount > 0
        ? `Architecture generated (${outlineCount} chapters) but awaiting user approval.`
        : 'Story Architecture has not been generated yet.',
  });

  // T03 — Chapter & Part Continuity Audit
  const t03Start = Date.now();
  const allParts = project.chapters.flatMap((ch) => ch.parts || []);
  const unresolvedCriticalCount = allParts.reduce(
    (sum, pt) =>
      sum +
      (pt.continuity_report?.issues?.filter(
        (iss) => iss.severity === 'CRITICAL' && !iss.resolved
      ).length ?? 0),
    0
  );
  const blockedPartsCount = allParts.filter(
    (pt) => pt.continuity_report?.status === 'blocked_critical'
  ).length;
  const chapterVersionBlocked = project.chapters.filter((ch) => {
    const latestVer = ch.versions?.[ch.versions.length - 1];
    return Boolean(
      latestVer?.continuity_report?.status === 'blocked_critical' ||
        latestVer?.continuity_report?.issues?.some(
          (iss) => iss.severity === 'CRITICAL' && !iss.resolved
        )
    );
  }).length;
  const totalCritical = unresolvedCriticalCount + blockedPartsCount + chapterVersionBlocked;

  checks.push({
    testCode: 'T03',
    testName: 'Chapter & Part Continuity Consistency Audit',
    category: 'CONTINUITY',
    processScope: 'process_01',
    status:
      totalCritical > 0
        ? 'FAIL'
        : project.chapters.length === 0
        ? 'WARN'
        : 'PASS',
    durationMs: Math.max(1, Date.now() - t03Start),
    summary:
      totalCritical > 0
        ? `Detected ${totalCritical} unresolved CRITICAL continuity issue(s) across generated prose.`
        : project.chapters.length === 0
        ? 'No chapters generated yet to evaluate continuity.'
        : `All ${project.chapters.length} chapter(s) and ${allParts.length} part(s) passed continuity checks with 0 unresolved CRITICAL conflicts.`,
  });

  // T04 — Literary Quality Audit
  const t04Start = Date.now();
  const scores: number[] = [];
  for (const ch of project.chapters) {
    const latestVer = ch.versions?.[ch.versions.length - 1];
    if (typeof latestVer?.quality_report?.score === 'number') {
      scores.push(latestVer.quality_report.score);
    }
    for (const pt of ch.parts || []) {
      if (typeof pt.quality_report?.score === 'number') {
        scores.push(pt.quality_report.score);
      }
    }
  }
  const avgScore =
    scores.length > 0
      ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
      : null;

  checks.push({
    testCode: 'T04',
    testName: 'Burmese Literary Quality Score Audit',
    category: 'QUALITY',
    processScope: 'process_01',
    status:
      avgScore === null ? 'WARN' : avgScore >= 70 ? 'PASS' : 'WARN',
    durationMs: Math.max(1, Date.now() - t04Start),
    summary:
      avgScore === null
        ? 'No quality evaluation scores recorded yet.'
        : `Average literary quality score: ${avgScore}/100 across ${scores.length} evaluated unit(s).`,
  });

  // T05 — Story Memory & Plot Thread Registry Check
  const t05Start = Date.now();
  const approvedChaptersCount = project.chapters.filter(
    (ch) => ch.approval_status === 'approved'
  ).length;
  const memVersion = project.story_memory?.memory_version ?? 0;
  const factsCount = project.story_memory?.permanent_facts?.length ?? 0;
  const threadsCount =
    (project.story_memory?.active_plot_threads?.length ?? 0) +
    (project.story_memory?.resolved_plot_threads?.length ?? 0);

  checks.push({
    testCode: 'T05',
    testName: 'Story Memory & Plot Thread Integrity',
    category: 'MEMORY_SYNC',
    processScope: 'process_01',
    status:
      approvedChaptersCount > 0 && memVersion === 0
        ? 'WARN'
        : memVersion > 0 || approvedChaptersCount === 0
        ? 'PASS'
        : 'WARN',
    durationMs: Math.max(1, Date.now() - t05Start),
    summary: `Memory v${memVersion} · ${factsCount} permanent fact(s) · ${project.story_memory?.character_states?.length ?? 0} character state(s) · ${threadsCount} tracked plot thread(s).`,
  });

  // T06 — Process 02 Cinematic Readiness Gate
  const t06Start = Date.now();
  const convertibleChapters = project.chapters.filter(
    (ch) => canConvertChapterToScreenplay(project, ch.chapter_id).allowed
  );
  checks.push({
    testCode: 'T06',
    testName: 'Process 02 Cinematic Conversion Readiness',
    category: 'PROCESS_02_GATE',
    processScope: 'process_02',
    status: convertibleChapters.length > 0 ? 'PASS' : 'WARN',
    durationMs: Math.max(1, Date.now() - t06Start),
    summary:
      convertibleChapters.length > 0
        ? `${convertibleChapters.length} approved chapter(s) unlocked and ready for Process 02 (Screenplay & 3-Box Shots).`
        : 'No individually approved chapters ready for Process 02 conversion yet.',
  });

  return checks;
}

export function runProjectTestingDiagnostics(
  project: NovelProject | null | undefined,
  mode: StudioExecutionMode,
  scope: ProjectDiagnosticScope = 'all'
): ProjectTestingDiagnosticsSummary {
  const checks = evaluateProjectTestingDiagnostics(project, scope);
  const runStamp = Date.now().toString(36);
  const recorder =
    mode === 'mock' ? recordMockTestingResult : recordProductionTestingResult;

  const recorded: TestingResultRecord[] = [];
  for (const chk of checks) {
    const rec = recorder({
      id: `${mode.toUpperCase()}_DIAG_${chk.testCode}_${runStamp}`,
      timestamp: nowIso(),
      testCode: chk.testCode,
      processScope: chk.processScope,
      testName: chk.testName,
      category: chk.category,
      status: chk.status,
      durationMs: chk.durationMs,
      summary: chk.summary,
      details: chk.details,
    });
    recorded.push(rec);
  }

  return {
    total: recorded.length,
    passed: recorded.filter((r) => r.status === 'PASS').length,
    warned: recorded.filter((r) => r.status === 'WARN').length,
    failed: recorded.filter((r) => r.status === 'FAIL').length,
    results: recorded,
  };
}

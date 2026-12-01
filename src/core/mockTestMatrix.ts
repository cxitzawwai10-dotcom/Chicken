import {
  applyPartDraft,
  approveChapterTransaction,
  approveCompleteNovelTransaction,
  approvePartTransaction,
  buildFlowAllShotsExport,
  canApproveCompleteNovel,
  canApprovePart,
  canGeneratePart,
  createEmptyProject,
  rejectPartTransaction,
} from './studioEngine';
import {
  generateMockNovelPartWithValidation,
  generateMockShotsForScene,
  convertMockChapterToScenes,
  validateMockPartContent,
} from './mockAiEngine';
import {
  clearMockTestData,
  createInitialMockProject,
  getStudioExecutionMode,
  loadMockLogsState,
  loadMockWorkspaceState,
  recordApiProcessResult,
  recordMockTestingResult,
  setStudioExecutionMode,
  upsertMockProjectInStore,
} from './mockModeStore';
import {
  mockApproveArchitectureStep,
  mockApproveChapterStep,
  mockAssembleFlowPackageLocal,
  mockBuildArchitectureStep,
  mockCompleteNovelActionStep,
  mockConvertChapterToScreenplayStep,
  mockGeneratePartStreamedStep,
  mockGenerateShotsForSceneStep,
  mockInterpretInputStep,
  mockPartActionStep,
  runMockTextStream,
} from './mockStreamingEngine';
import { formatShotThreeBoxes } from './autoPipeline';
import { normalizeGenerationBudgetSettings } from './apiBudgetEngine';
import { isFinalOutputAvailable, validateApprovedNovelSnapshotForProcess02 } from './twoStageProcess';
import type { NovelProject } from './types';

export interface MatrixScenarioResult {
  code: string;
  title: string;
  passed: boolean;
  durationMs: number;
  detail: string;
}

export interface MatrixRunSummary {
  total: number;
  passed: number;
  failed: number;
  results: MatrixScenarioResult[];
}

async function runScenario(
  code: string,
  title: string,
  stage: string,
  fn: () => Promise<string> | string
): Promise<MatrixScenarioResult> {
  const start = Date.now();
  try {
    const detail = await fn();
    const durationMs = Math.max(1, Date.now() - start);
    recordApiProcessResult({
      scenarioCode: code,
      operation: `${code}: ${title}`,
      stage,
      status: 'PASS',
      durationMs,
      summary: detail,
    });
    recordMockTestingResult({
      testCode: code,
      testName: `${code}: ${title}`,
      category: stage,
      status: 'PASS',
      durationMs,
      summary: detail,
    });
    return { code, title, passed: true, durationMs, detail };
  } catch (err) {
    const durationMs = Math.max(1, Date.now() - start);
    const msg = err instanceof Error ? err.message : String(err);
    recordApiProcessResult({
      scenarioCode: code,
      operation: `${code}: ${title}`,
      stage,
      status: 'FAIL',
      durationMs,
      summary: msg,
    });
    recordMockTestingResult({
      testCode: code,
      testName: `${code}: ${title}`,
      category: stage,
      status: 'FAIL',
      durationMs,
      summary: msg,
    });
    return { code, title, passed: false, durationMs, detail: msg };
  }
}

function assertCondition(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function buildApprovedMockBaseProject(): Promise<NovelProject> {
  let proj = createInitialMockProject(`MATRIX_BASE_${Date.now().toString(36)}`);
  proj = await mockInterpretInputStep(proj, proj.story_input);
  proj = await mockBuildArchitectureStep(proj, '');
  proj = mockApproveArchitectureStep(proj, 'all');
  return proj;
}

export async function runAll25MockEdgeCaseScenarios(): Promise<MatrixRunSummary> {
  const results: MatrixScenarioResult[] = [];
  const prevMode = getStudioExecutionMode();
  const prevWorkspace = loadMockWorkspaceState();

  try {
    // 01. Missing Story Input
    results.push(
      await runScenario('M01', 'Missing required Story Input blocked', 'INPUT_VALIDATION', async () => {
        const proj = createInitialMockProject('M01_PROJ');
        let blocked = false;
        try {
          await mockInterpretInputStep(proj, { ...proj.story_input, raw_idea: '   ' });
        } catch {
          blocked = true;
        }
        assertCondition(blocked, 'Empty raw_idea should have been blocked');
        return 'Empty raw_idea cleanly rejected before architecture generation.';
      })
    );

    // 02. Empty Title Fallback Extraction
    results.push(
      await runScenario('M02', 'Blank title handled cleanly during input interpretation', 'INPUT_VALIDATION', async () => {
        const proj = createInitialMockProject('M02_PROJ');
        const res = await mockInterpretInputStep(proj, { ...proj.story_input, title: '' });
        assertCondition(res.project.title.trim().length > 0, 'Title fallback failed');
        return `Resolved fallback title "${res.project.title}".`;
      })
    );

    // 03. Malformed JSON Stream Payload
    results.push(
      await runScenario('M03', 'Malformed JSON mock payload rejected cleanly', 'STREAMING_ERROR', async () => {
        let threw = false;
        try {
          await runMockTextStream({
            operation: 'M03 Malformed JSON Check',
            fullText: 'valid',
            speed: 'instant',
            faultMode: 'malformed_json',
          });
        } catch {
          threw = true;
        }
        assertCondition(threw, 'Malformed JSON should throw parse error');
        return 'Malformed JSON rejected and logged as FAILED without saving corrupt part.';
      })
    );

    // 04. Empty Generated Novel Part Rejected
    results.push(
      await runScenario('M04', 'Empty novel part prose flagged CRITICAL & blocked', 'PART_VALIDATION', async () => {
        const base = await buildApprovedMockBaseProject();
        const updated = await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
          speed: 'instant',
          faultMode: 'empty_output',
        });
        const pt = updated.chapters[0]?.parts[0];
        assertCondition(
          pt &&
            (pt.continuity_report.status === 'blocked_critical' ||
              pt.continuity_report.status === 'needs_revision') &&
            pt.approval_status === 'needs_revision',
          'Empty text should trigger needs_revision'
        );
        const gate = canApprovePart(pt);
        assertCondition(!gate.allowed, 'Empty part must not be approvable');
        return 'Empty prose flagged CRITICAL and blocked from approval.';
      })
    );

    // 05. Truncated Novel Part Blocked
    results.push(
      await runScenario('M05', 'Truncated novel part (<60 chars) blocked from approval', 'PART_VALIDATION', async () => {
        const base = await buildApprovedMockBaseProject();
        const updated = await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
          speed: 'instant',
          faultMode: 'truncated_output',
        });
        const pt = updated.chapters[0]?.parts[0];
        assertCondition(pt && !canApprovePart(pt).allowed, 'Truncated part should be blocked');
        return `Truncated part (${pt.novel_text.length} chars) blocked from approval.`;
      })
    );

    // 06. Schema Validation Missing Snapshot / Project Keys
    results.push(
      await runScenario('M06', 'Process 02 blocks invalid/missing Approved Snapshot schema', 'SCHEMA_VALIDATION', () => {
        const empty = createEmptyProject('M06_PROJ');
        const check = validateApprovedNovelSnapshotForProcess02(empty);
        assertCondition(!check.valid, 'Expected invalid snapshot check');
        return `Snapshot schema gate enforced: ${check.reason}`;
      })
    );

    // 07. Duplicate / Repeated Paragraph Detection
    results.push(
      await runScenario('M07', 'Duplicate prose across parts flagged CRITICAL', 'QUALITY_VALIDATION', async () => {
        let base = await buildApprovedMockBaseProject();
        base = await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
          speed: 'instant',
        });
        const p1Id = base.chapters[0].parts[0].part_id;
        base = await mockPartActionStep(base, 'CH_001', p1Id, 'APPROVE', undefined, {
          speed: 'instant',
        });
        const dupProj = await mockGeneratePartStreamedStep(base, 'CH_001', 2, 'generate', undefined, {
          speed: 'instant',
          faultMode: 'duplicate_prose',
        });
        const p2 = dupProj.chapters[0].parts.find((p) => p.part_number === 2);
        assertCondition(
          p2?.continuity_report.issues.some((i) => i.category === 'repetition' && i.severity === 'CRITICAL'),
          'Duplicate prose was not caught'
        );
        return 'Duplicate prose between Part 1 and Part 2 caught as CRITICAL.';
      })
    );

    // 08. Out-of-order Part Generation Blocked
    results.push(
      await runScenario('M08', 'Out-of-order Part 2 generation before Part 1 blocked', 'WORKFLOW_GATE', async () => {
        const base = await buildApprovedMockBaseProject();
        const gate = canGeneratePart(base, 'CH_001', 2);
        assertCondition(!gate.allowed, 'Part 2 must be locked before Part 1 approval');
        return `Out-of-order generation blocked: ${gate.reason}`;
      })
    );

    // 09. Duplicate Part Number Attempt Blocked
    results.push(
      await runScenario('M09', 'Duplicate approved part generation attempt blocked', 'WORKFLOW_GATE', async () => {
        let base = await buildApprovedMockBaseProject();
        base = await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
          speed: 'instant',
        });
        const p1Id = base.chapters[0].parts[0].part_id;
        base = await mockPartActionStep(base, 'CH_001', p1Id, 'APPROVE', undefined, {
          speed: 'instant',
        });
        const gate = canGeneratePart(base, 'CH_001', 1);
        assertCondition(!gate.allowed, 'Regenerating already approved Part 1 via generate must be blocked');
        return 'Duplicate part generation prevented cleanly.';
      })
    );

    // 10. Continuity Conflict: Historical World Rule Violation
    results.push(
      await runScenario('M10', 'World Rule anachronism flagged CRITICAL', 'CONTINUITY_CHECK', async () => {
        const base = await buildApprovedMockBaseProject();
        const val = validateMockPartContent(
          base,
          'CH_001',
          1,
          '၁၉၉၈ ခုနှစ် ရန်ကုန်လမ်းမပေါ်တွင် ကိုသက်နိုင်သည် smartphone ဖြင့် GPS tracker ဖွင့်ကြည့်လိုက်သည်။ ဤစာသားသည် အနည်းဆုံး စကားလုံးပြည့်မီစေရန် ဖြစ်သည်။'
        );
        assertCondition(
          val.continuity_report.issues.some((i) => i.category === 'world_rule' && i.severity === 'CRITICAL'),
          'World rule anachronism should be flagged CRITICAL'
        );
        return 'Modern smartphone reference in 1998 historical setting blocked as CRITICAL.';
      })
    );

    // 11. Continuity Conflict: Deceased Character Reappearing
    results.push(
      await runScenario('M11', 'Deceased character acting alive flagged CRITICAL', 'CONTINUITY_CHECK', async () => {
        const base = await buildApprovedMockBaseProject();
        const targetChar = base.characters[2] ?? base.characters[1] ?? base.characters[0];
        if (targetChar) {
          targetChar.current_state.physical_condition = 'Deceased';
        }
        const deadName = targetChar?.character_name || 'မေသူဇာ';
        const val = validateMockPartContent(
          base,
          'CH_001',
          1,
          `${deadName} သည် တံခါးဖွင့်ပြီး ခန်းမထဲသို့ ပြုံးရွှင်စွာ ဝင်လာကာ စကားစတင်ပြောဆိုလိုက်သည်။ ဤစာသားသည် အနည်းဆုံး စကားလုံးပြည့်မီစေရန် ဖြစ်သည်။`
        );
        assertCondition(
          val.continuity_report.issues.some((i) => i.category === 'character_state' && i.severity === 'CRITICAL'),
          'Deceased character contradiction should fail continuity'
        );
        return `Contradictory appearance of deceased character "${deadName}" caught.`;
      })
    );

    // 12. Injected Continuity Conflict Blocks Part Approval
    results.push(
      await runScenario('M12', 'Injected continuity conflict blocks approval until resolved', 'CONTINUITY_CHECK', async () => {
        const base = await buildApprovedMockBaseProject();
        const conflicted = await mockGeneratePartStreamedStep(
          base,
          'CH_001',
          1,
          'generate',
          undefined,
          { speed: 'instant', faultMode: 'continuity_conflict' }
        );
        const pt = conflicted.chapters[0].parts[0];
        let approveThrew = false;
        try {
          approvePartTransaction(conflicted, 'CH_001', pt.part_id);
        } catch {
          approveThrew = true;
        }
        assertCondition(approveThrew, 'approvePartTransaction must block unresolved CRITICAL conflict');
        return 'Unresolved CRITICAL continuity issue strictly blocked part approval.';
      })
    );

    // 13. Rejected Draft Memory Isolation
    results.push(
      await runScenario('M13', 'Rejected draft memory proposals never commit to Story Memory', 'MEMORY_ISOLATION', async () => {
        let base = await buildApprovedMockBaseProject();
        const memBefore = base.story_memory.memory_version;
        const factsBefore = base.story_memory.permanent_facts.length;
        base = await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
          speed: 'instant',
        });
        const ptId = base.chapters[0].parts[0].part_id;
        const afterReject = rejectPartTransaction(base, 'CH_001', ptId, 'Draft rejected in M13');
        assertCondition(
          afterReject.story_memory.memory_version === memBefore &&
            afterReject.story_memory.permanent_facts.length === factsBefore,
          'Memory changed despite rejection'
        );
        return 'Rejected draft facts kept strictly isolated from permanent story memory.';
      })
    );

    // 14. Part Revise & Rewrite Version History Preserved
    results.push(
      await runScenario('M14', 'Revise & Rewrite preserve full version history', 'VERSION_CONTROL', async () => {
        let base = await buildApprovedMockBaseProject();
        base = await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
          speed: 'instant',
        });
        base = await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'revise', 'Deepen dialogue tension', {
          speed: 'instant',
        });
        base = await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'rewrite', undefined, {
          speed: 'instant',
        });
        const pt = base.chapters[0].parts[0];
        assertCondition(pt.versions.length === 3, `Expected 3 versions, got ${pt.versions.length}`);
        return `Version history preserved cleanly (${pt.versions.map((v) => v.version_id).join(' → ')}).`;
      })
    );

    // 15. Unapproved Chapter Gate
    results.push(
      await runScenario('M15', 'Chapter approval blocked when planned parts are incomplete', 'CHAPTER_GATE', async () => {
        let base = await buildApprovedMockBaseProject();
        base = await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
          speed: 'instant',
        });
        const p1Id = base.chapters[0].parts[0].part_id;
        base = approvePartTransaction(base, 'CH_001', p1Id);
        let chThrew = false;
        try {
          approveChapterTransaction(base, 'CH_001');
        } catch {
          chThrew = true;
        }
        assertCondition(chThrew, 'Chapter with missing Part 2 must not be approvable');
        return 'Chapter approval blocked until all planned parts are generated and approved.';
      })
    );

    // 16. Incomplete Novel Assembly Gate
    results.push(
      await runScenario('M16', 'Complete Novel approval blocked when chapters remain unapproved', 'NOVEL_ASSEMBLY', async () => {
        let base = await buildApprovedMockBaseProject();
        const p1 = generateMockNovelPartWithValidation(base, 'CH_001', 1, 'generate');
        base = applyPartDraft(base, 'CH_001', p1, 'generated');
        base = approvePartTransaction(base, 'CH_001', base.chapters[0].parts[0].part_id);
        const gate = canApproveCompleteNovel(base);
        assertCondition(!gate.allowed, 'Incomplete novel should be blocked');
        return `Novel assembly gate blocked: ${gate.reason}`;
      })
    );

    // 17. Streaming Cancellation Leaves Approved State Clean
    results.push(
      await runScenario('M17', 'Mid-stream cancellation aborts cleanly without committing draft', 'STREAMING_CANCEL', async () => {
        const base = await buildApprovedMockBaseProject();
        const controller = new AbortController();
        let aborted = false;
        try {
          await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
            speed: 'slow',
            signal: controller.signal,
            onChunk: () => {
              controller.abort();
            },
          });
        } catch {
          aborted = true;
        }
        assertCondition(aborted, 'AbortController should cancel active stream');
        assertCondition(
          base.chapters.every((ch) => ch.parts.length === 0),
          'Original project must remain unmodified'
        );
        return 'Stream aborted mid-flight; zero partial drafts committed.';
      })
    );

    // 18. Simulated Streaming Network Failure Handled Safely
    results.push(
      await runScenario('M18', 'Simulated streaming failure surfaces error cleanly', 'STREAMING_ERROR', async () => {
        const base = await buildApprovedMockBaseProject();
        let failed = false;
        try {
          await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
            speed: 'instant',
            faultMode: 'network_error',
          });
        } catch {
          failed = true;
        }
        assertCondition(failed, 'Simulated network_error should fail cleanly');
        return 'Simulated stream interruption caught and logged without crashing.';
      })
    );

    // 19. Retry After Failure Succeeds Without Duplicate Parts
    results.push(
      await runScenario('M19', 'Retry after simulated stream failure succeeds cleanly', 'STREAMING_RETRY', async () => {
        const base = await buildApprovedMockBaseProject();
        try {
          await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
            speed: 'instant',
            faultMode: 'network_error',
          });
        } catch {
          // Expected first attempt failure
        }
        const retried = await mockGeneratePartStreamedStep(base, 'CH_001', 1, 'generate', undefined, {
          speed: 'instant',
          faultMode: 'none',
        });
        assertCondition(retried.chapters[0]?.parts.length === 1, 'Retry should create exactly 1 part');
        return 'Retry after failure created clean Part 1 without duplicates.';
      })
    );

    // 20. Process 02 Unlocks Per Individually Approved Chapter Without Complete Novel Approval
    results.push(
      await runScenario('M20', 'Process 02 locks unapproved chapters and unlocks individually approved chapters without Complete Novel Approval', 'PROCESS_02_LOCK', async () => {
        let base = await buildApprovedMockBaseProject();
        let lockedBeforeChapterApproval = false;
        try {
          await mockConvertChapterToScreenplayStep(base, 'CH_001');
        } catch {
          lockedBeforeChapterApproval = true;
        }
        assertCondition(lockedBeforeChapterApproval, 'Unapproved CH_001 must stay locked prior to Chapter 1 approval');

        // Generate & approve Chapter 1 ONLY (without approving Chapter 2 or Complete Novel)
        const ch1Outline = base.chapter_outline.find((c) => c.chapter_id === 'CH_001')!;
        for (const pt of ch1Outline.planned_parts) {
          base = await mockGeneratePartStreamedStep(base, 'CH_001', pt.part_number, 'generate', undefined, { speed: 'instant' });
          const pObj = base.chapters.find((c) => c.chapter_id === 'CH_001')!.parts.find((p) => p.part_number === pt.part_number)!;
          base = await mockPartActionStep(base, 'CH_001', pObj.part_id, 'APPROVE', undefined, { speed: 'instant' });
        }
        base = mockApproveChapterStep(base, 'CH_001');
        assertCondition(base.complete_novel_review.approval_status !== 'approved', 'Complete novel must remain unapproved');

        // Chapter 1 MUST immediately unlock Process 02 without Complete Novel Approval
        base = await mockConvertChapterToScreenplayStep(base, 'CH_001');
        assertCondition(base.scenes.some((s) => s.source_chapter_id === 'CH_001'), 'Approved Chapter 1 must convert into scenes immediately');

        // Unapproved Chapter 2 MUST remain blocked from Process 02
        let ch2Blocked = false;
        try {
          await mockConvertChapterToScreenplayStep(base, 'CH_002');
        } catch {
          ch2Blocked = true;
        }
        assertCondition(ch2Blocked, 'Unapproved Chapter 2 must stay blocked from Process 02');
        return 'Unapproved chapters blocked; individually approved Chapter 1 unlocked Process 02 without Complete Novel Approval.';
      })
    );

    // 21. Missing 3-Box Prompt Integrity Gate
    results.push(
      await runScenario('M21', 'Final Output blocks incomplete 3-box shot prompt data', 'THREE_BOX_VALIDATION', async () => {
        let base = await buildApprovedMockBaseProject();
        for (const ch of base.chapter_outline) {
          for (const pt of ch.planned_parts) {
            base = await mockGeneratePartStreamedStep(base, ch.chapter_id, pt.part_number, 'generate', undefined, { speed: 'instant' });
            const pObj = base.chapters.find((c) => c.chapter_id === ch.chapter_id)!.parts.find((p) => p.part_number === pt.part_number)!;
            base = await mockPartActionStep(base, ch.chapter_id, pObj.part_id, 'APPROVE', undefined, { speed: 'instant' });
          }
          base = mockApproveChapterStep(base, ch.chapter_id);
        }
        base = mockCompleteNovelActionStep(base, 'APPROVE');
        base = await mockConvertChapterToScreenplayStep(base, 'CH_001');
        base = await mockGenerateShotsForSceneStep(base, base.scenes[0].scene_id);
        const broken = structuredClone(base);
        broken.shots[0].motion_prompt = '';
        assertCondition(!isFinalOutputAvailable(broken, 'CH_001'), 'Empty motion_prompt should block Final Output');
        return 'Empty Box 3 (motion_prompt) prevented Final Output unlock.';
      })
    );

    // 22. Box 2 (last_frame) vs Box 3 (motion_prompt) Mapping Integrity
    results.push(
      await runScenario('M22', 'Box 2 (Last Frame) and Box 3 (Motion & Audio) stay distinct and accurate', 'THREE_BOX_MAPPING', async () => {
        let base = await buildApprovedMockBaseProject();
        const scenes = convertMockChapterToScenes(base, 'CH_001').length
          ? convertMockChapterToScenes(base, 'CH_001')
          : [
              {
                scene_id: 'SC_001',
                scene_number: 1,
                source_chapter_id: 'CH_001',
                source_part_id: 'CH_001_PART_001',
                scene_title: 'Test Scene',
                location: 'Yangon Archive',
                interior_or_exterior: 'INT' as const,
                day_or_night: 'NIGHT' as const,
                characters: ['Ko Thet Naing'],
                action: 'Inspecting the mirror',
                dialogue: [],
                emotional_tone: 'Suspenseful',
                scene_description: 'Test scene',
                approval_status: 'approved' as const,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ];
        const shots = generateMockShotsForScene(base, scenes[0], 2);
        const boxes = formatShotThreeBoxes(shots[0], scenes[0]);
        assertCondition(boxes.box1FirstFrame === shots[0].first_frame_prompt.trim(), 'Box 1 mismatch');
        assertCondition(boxes.box2LastFrame === shots[0].last_frame_prompt.trim(), 'Box 2 must match last_frame_prompt');
        assertCondition(
          boxes.box3CompleteMotionAndCinematic.includes('Motion Prompt') &&
            boxes.box3CompleteMotionAndCinematic.includes(shots[0].motion_prompt.trim()),
          'Box 3 missing Motion Prompt section'
        );
        assertCondition(boxes.box2LastFrame !== boxes.box3CompleteMotionAndCinematic, 'Box 2 & Box 3 collided');
        return 'Box 1 (Start Frame), Box 2 (End Frame), Box 3 (Motion & Audio) verified accurate.';
      })
    );

    // 23. Mode Switch Isolation (Production <-> Mock)
    results.push(
      await runScenario('M23', 'Production and Mock modes remain completely isolated on switch', 'MODE_ISOLATION', () => {
        setStudioExecutionMode('mock');
        const mockProj = createInitialMockProject('M23_MOCK_ONLY', '[MOCK] Isolation Check');
        upsertMockProjectInStore(mockProj, true);
        assertCondition(getStudioExecutionMode() === 'mock', 'Mode did not switch to mock');
        setStudioExecutionMode('production');
        assertCondition(getStudioExecutionMode() === 'production', 'Mode did not restore to production');
        const wsCheck = loadMockWorkspaceState();
        assertCondition(
          wsCheck.projects.every((p) => p.project_mode === 'mock'),
          'Mock workspace contains non-mock project'
        );
        return 'Mode switch toggled cleanly with zero cross-contamination.';
      })
    );

    // 24. Clear Mock Test Data Safety
    results.push(
      await runScenario('M24', 'Clear Mock Test Data resets only Mock storage & preserves state safety', 'CLEAR_DATA_SAFETY', () => {
        const snapshotBeforeClear = loadMockLogsState();
        const wsAfterClear = clearMockTestData();
        const logsAfterClear = loadMockLogsState();
        assertCondition(wsAfterClear.projects.length === 1, 'Cleared workspace should re-seed 1 fresh mock starter');
        assertCondition(
          wsAfterClear.projects[0].chapters.length === 0 && logsAfterClear.streamingResults.length === 0,
          'Clear Mock Test Data did not clean logs/chapters'
        );
        // Restore prior matrix scenario telemetry so the full 25-scenario report remains visible in API Process Results & Testing Results Log
        for (const prevRec of [...snapshotBeforeClear.apiProcessResults].reverse()) {
          recordApiProcessResult(prevRec);
        }
        for (const prevTest of [...snapshotBeforeClear.testingResults].reverse()) {
          recordMockTestingResult(prevTest);
        }
        return 'Clear Mock Test Data wiped Mock logs/projects safely and re-seeded clean workspace.';
      })
    );

    // 25. Flow AI JSON Export + Re-Import Parse Validation
    results.push(
      await runScenario('M25', 'Flow AI JSON export & re-import parse validation passes locally', 'FLOW_EXPORT', async () => {
        let base = await buildApprovedMockBaseProject();
        for (const ch of base.chapter_outline) {
          for (const pt of ch.planned_parts) {
            base = await mockGeneratePartStreamedStep(base, ch.chapter_id, pt.part_number, 'generate', undefined, { speed: 'instant' });
            const pObj = base.chapters.find((c) => c.chapter_id === ch.chapter_id)!.parts.find((p) => p.part_number === pt.part_number)!;
            base = await mockPartActionStep(base, ch.chapter_id, pObj.part_id, 'APPROVE', undefined, { speed: 'instant' });
          }
          base = mockApproveChapterStep(base, ch.chapter_id);
        }
        base = mockCompleteNovelActionStep(base, 'APPROVE');
        base = await mockConvertChapterToScreenplayStep(base, 'CH_001');
        base = await mockGenerateShotsForSceneStep(base, base.scenes[0].scene_id);
        const assembled = mockAssembleFlowPackageLocal(base, 'CH_001');
        const exportFile = buildFlowAllShotsExport(base, 'json', 'CH_001');
        const reparsed = JSON.parse(exportFile.content) as {
          shots?: Array<{
            first_frame_prompt?: string;
            last_frame_prompt?: string;
            motion_prompt?: string;
          }>;
        };
        assertCondition(
          assembled.shotCount > 0 && Array.isArray(reparsed.shots) && reparsed.shots.length > 0,
          'Exported Flow JSON missing shots'
        );
        const first = reparsed.shots[0];
        assertCondition(
          Boolean(first.first_frame_prompt && first.last_frame_prompt && first.motion_prompt),
          'Exported Flow JSON shot missing one of 3 prompt boxes'
        );
        return `Flow AI JSON exported (${assembled.shotCount} shots) and re-parsed cleanly with all 3 boxes intact.`;
      })
    );
  } finally {
    // Restore prior execution mode and mock workspace (while keeping newly recorded API Process Results visible!)
    setStudioExecutionMode(prevMode);
    if (prevWorkspace.projects.length > 0) {
      for (const p of prevWorkspace.projects) {
        upsertMockProjectInStore(p, p.project.project_id === prevWorkspace.active_project_id);
      }
    }
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  return {
    total: results.length,
    passed,
    failed,
    results,
  };
}

export async function runV5MockEdgeCaseScenarios(): Promise<MatrixRunSummary> {
  const results: MatrixScenarioResult[] = [];
  const prevMode = getStudioExecutionMode();
  const prevWorkspace = loadMockWorkspaceState();

  try {
    setStudioExecutionMode('mock');
    const {
      mockGenerateBlueprintStep,
      mockApproveBlueprintStep,
      mockUpdateBlueprintSectionStep,
      mockRegenerateBlueprintSectionStep,
      mockGenerateSingleChapterStreamedStep,
      mockSingleChapterActionStep,
      mockCompleteNovelAssemblyStep,
    } = await import('./mockStreamingEngine');

    // V5_01: Full Story Blueprint required & approved before any chapter prose
    results.push(
      await runScenario('V5_01', 'Blueprint approval strictly locks chapter generation until explicit approval', 'STORY_BLUEPRINT', async () => {
        let proj = createInitialMockProject('V5_01_PROJ');
        proj = await mockGenerateBlueprintStep(proj, '');
        assertCondition(proj.story_blueprint?.status === 'under_review', 'Blueprint should enter under_review and require explicit approval');
        assertCondition(proj.chapters.every((c) => c.parts.length === 0), 'Zero prose must exist at Blueprint stage');
        let blocked = false;
        try {
          await mockGenerateSingleChapterStreamedStep(proj, 'CH_001', 'generate', { speed: 'instant' });
        } catch {
          blocked = true;
        }
        assertCondition(blocked, 'Chapter 1 generation must block before Blueprint approval');
        proj = mockApproveBlueprintStep(proj, 'Approved for V5_01');
        assertCondition(proj.story_blueprint?.status === 'approved', 'Blueprint did not approve');
        return 'Blueprint generated with 0 prose, blocked Chapter 1 prior to approval, and unlocked Chapter 1 upon approval.';
      })
    );

    // V5_02: Single-Chapter Chunked Streaming + Retry Failed Chunk
    results.push(
      await runScenario('V5_02', 'Long chapter auto-chunks and retries failed chunk while preserving completed chunks', 'CHAPTER_CHUNKING', async () => {
        let proj = createInitialMockProject('V5_02_PROJ');
        proj.generation_budget_settings = {
          ...normalizeGenerationBudgetSettings(proj.generation_budget_settings),
          target_chapter_length_words: 3500,
          auto_chunk_long_chapters: true,
        };
        proj = await mockGenerateBlueprintStep(proj, '');
        proj = mockApproveBlueprintStep(proj);

        let partialProject: NovelProject | null = null;
        try {
          await mockGenerateSingleChapterStreamedStep(proj, 'CH_001', 'generate', {
            speed: 'instant',
            faultMode: 'network_error',
            failOnChunkIndex: 2,
          });
        } catch (err) {
          partialProject = (err as { partialProject?: NovelProject }).partialProject ?? null;
        }
        assertCondition(partialProject, 'Expected partialProject state after chunk 2 network fault');
        const ch1Partial = partialProject.chapters.find((c) => c.chapter_id === 'CH_001');
        assertCondition(ch1Partial && ch1Partial.chunks && ch1Partial.chunks.length >= 2, 'Expected multi-chunk plan');
        assertCondition(ch1Partial.chunks[0].status === 'completed', 'Chunk 1 must remain completed');
        assertCondition(ch1Partial.chunks[1].status === 'failed', 'Chunk 2 must be marked failed');

        const retried = await mockGenerateSingleChapterStreamedStep(partialProject, 'CH_001', 'generate', {
          speed: 'instant',
          faultMode: 'none',
          retryChunkIndex: 2,
          resumeFromCheckpoint: true,
        });
        const ch1Done = retried.chapters.find((c) => c.chapter_id === 'CH_001');
        assertCondition(ch1Done?.chapter_lifecycle_status === 'REVIEW_REQUIRED', 'Retried chapter should reach REVIEW_REQUIRED');
        assertCondition(ch1Done?.chunks?.every((c) => c.status === 'completed'), 'All chunks must complete after single-chunk retry');
        return `Chunk 1 preserved on Chunk 2 failure; single-chunk retry completed ${ch1Done?.chunks?.length} chunks cleanly.`;
      })
    );

    // V5_03: HTTP 429 Retry-After bounded retry vs Quota Exhausted halt
    results.push(
      await runScenario('V5_03', 'HTTP 429 uses bounded Retry-After wait and Quota Exhausted halts safely preserving approved chapters', 'API_RECOVERY', async () => {
        let proj = createInitialMockProject('V5_03_PROJ');
        proj = await mockGenerateBlueprintStep(proj, '');
        proj = mockApproveBlueprintStep(proj);

        let retryWaits = 0;
        let failedAfterRetries = false;
        try {
          await mockGenerateSingleChapterStreamedStep(proj, 'CH_001', 'generate', {
            speed: 'instant',
            faultMode: 'rate_limit_429',
            onRetryWait: () => {
              retryWaits += 1;
            },
          });
        } catch {
          failedAfterRetries = true;
        }
        assertCondition(failedAfterRetries && retryWaits >= 2, `Expected >=2 retry waits before failure, got ${retryWaits}`);

        let quotaWaits = 0;
        let quotaHalted = false;
        try {
          await mockGenerateSingleChapterStreamedStep(proj, 'CH_001', 'generate', {
            speed: 'instant',
            faultMode: 'quota_exhausted',
            onRetryWait: () => {
              quotaWaits += 1;
            },
          });
        } catch {
          quotaHalted = true;
        }
        assertCondition(quotaHalted && quotaWaits === 0, 'Quota exhausted must halt immediately without retrying');
        return `429 executed ${retryWaits} bounded retries; quota_exhausted halted cleanly with 0 retries.`;
      })
    );

    // V5_04: Independent Chapter-Level Process 02 Unlock + Stale Revised Preservation
    results.push(
      await runScenario('V5_04', 'Approving Chapter 1 unlocks Process 02 without Final Novel Approval and flags stale_chapter_revised on revision', 'INDEPENDENT_P2', async () => {
        let proj = createInitialMockProject('V5_04_PROJ');
        proj = await mockGenerateBlueprintStep(proj, '');
        proj = mockApproveBlueprintStep(proj);
        proj = await mockGenerateSingleChapterStreamedStep(proj, 'CH_001', 'generate', { speed: 'instant' });
        proj = mockSingleChapterActionStep(proj, 'CH_001', 'APPROVE');

        assertCondition(proj.complete_novel_review.approval_status !== 'approved', 'Complete novel must NOT be approved yet');
        assertCondition(proj.story_memory.memory_version >= 1, 'Continuity Memory must commit on Chapter 1 approval');

        // Run Process 02 strictly on Chapter 1
        proj = await mockConvertChapterToScreenplayStep(proj, 'CH_001');
        assertCondition(proj.scenes.some((s) => s.source_chapter_id === 'CH_001'), 'Process 02 scenes must unlock immediately for Chapter 1');
        const { upsertChapterCinematicJobRecord } = await import('./chapterGenerationEngine');
        const ch1Scenes = proj.scenes.filter((s) => s.source_chapter_id === 'CH_001').map((s) => s.scene_id);
        proj = upsertChapterCinematicJobRecord(proj, { chapterId: 'CH_001', sceneIds: ch1Scenes, shotIds: [] });

        // Revise & re-approve Chapter 1 -> prior Process 02 job marked stale_chapter_revised while scenes preserved!
        proj = await mockGenerateSingleChapterStreamedStep(proj, 'CH_001', 'revise', {
          speed: 'instant',
          userInstruction: 'Deepen monsoon tension',
        });
        proj = mockSingleChapterActionStep(proj, 'CH_001', 'APPROVE');
        const job = proj.chapter_cinematic_jobs?.find((j) => j.source_chapter_id === 'CH_001');
        assertCondition(job?.status === 'stale_chapter_revised', `Expected stale_chapter_revised, got ${job?.status}`);
        assertCondition(proj.scenes.some((s) => s.source_chapter_id === 'CH_001'), 'Prior Process 02 scenes must remain preserved');
        return 'Chapter 1 Process 02 unlocked pre-novel-approval and cleanly flagged stale_chapter_revised upon v2 re-approval.';
      })
    );

    // V5_05: Selective Blueprint Edit flags approved chapters stale + Complete Novel Assembly preserves outputs
    results.push(
      await runScenario('V5_05', 'Post-approval Blueprint section edit flags approved chapters stale and Complete Novel Assembly compiles without regeneration', 'BLUEPRINT_STALE_AND_ASSEMBLY', async () => {
        let proj = createInitialMockProject('V5_05_PROJ');
        proj = await mockGenerateBlueprintStep(proj, '');
        proj = mockApproveBlueprintStep(proj);

        for (const chId of ['CH_001', 'CH_002']) {
          proj = await mockGenerateSingleChapterStreamedStep(proj, chId, 'generate', { speed: 'instant' });
          proj = mockSingleChapterActionStep(proj, chId, 'APPROVE');
        }

        // Post-approval Blueprint selective edit -> flags approved chapters stale!
        proj = await mockRegenerateBlueprintSectionStep(proj, 'plot_architecture', 'Add secret diary twist');
        assertCondition(proj.chapters.every((c) => c.stale_against_blueprint === true), 'Approved chapters should flag stale_against_blueprint');

        // Also verify manual section edit & Complete Novel Assembly
        proj = mockUpdateBlueprintSectionStep(proj, 'ending_architecture', {
          ...proj.story_blueprint!.ending_architecture,
          final_scene_direction: 'Rain clears over Shwedagon horizon as truth is archived.',
        });
        const audit = mockCompleteNovelAssemblyStep(proj, 'AUDIT');
        assertCondition(audit.report.canAssemble && audit.report.approvedChaptersCount === 2, 'Assembly should compile 2 approved chapters');
        const finalApproved = mockCompleteNovelAssemblyStep(audit.project, 'APPROVE', 'Verified V5 final novel');
        assertCondition(finalApproved.project.complete_novel_review.approval_status === 'approved', 'Final Novel approval failed');
        return `Flagged ${proj.chapters.length} chapters stale after post-approval Blueprint edit, then audited & approved final novel (${audit.report.totalWords} words).`;
      })
    );
  } finally {
    setStudioExecutionMode(prevMode);
    if (prevWorkspace.projects.length > 0) {
      for (const p of prevWorkspace.projects) {
        upsertMockProjectInStore(p, p.project.project_id === prevWorkspace.active_project_id);
      }
    }
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  return {
    total: results.length,
    passed,
    failed,
    results,
  };
}

import { formatShotBox3CompleteCinematic } from './autoPipeline';
import {
  buildApprovedChaptersOnlySnapshot,
  buildCompleteNovelAssemblyReport,
} from './chapterGenerationEngine';
import type { DashboardTargetSection } from './dashboardMetrics';
import {
  createDefaultProcessExecutionState,
  mapLegacyRunStatusToCanonical,
  PROCESS_01_STAGES,
  PROCESS_02_STAGES,
} from './notificationStages';
import type {
  ApprovalStatus,
  ApprovedNovelChapterSnapshot,
  ApprovedNovelSnapshot,
  AutomationRunState,
  BlueprintApprovalState,
  ChapterCinematicJobRecord,
  ChapterOutlineItem,
  NovelProject,
  Process01StepId,
  Process02StepId,
  ProcessExecutionState,
  ProcessKind,
  SceneRecord,
  ShotRecord,
  StoryBible,
  StoryInputForm,
  StoryInputProfile,
  TwoStageProcessRecord,
} from './types';
import { normalizeVisualStyleConfig } from './visualStyleConfig';
import { validateBlueprintPointerIntegrity } from './blueprintHash';

// ============================================================================
// MODULAR FUTURE PROCESS LOGIC INTERFACES (NO AI API INTEGRATION IN PHASE 1)
// ============================================================================

export interface ProcessLogicPortMetadata {
  contract_version: '1.0.0';
  integration_status: 'INTERFACE_READY_DEFERRED';
  provider_bound: boolean;
  notes: string;
}

export interface Process01LogicPort {
  readonly metadata: ProcessLogicPortMetadata;
  interpretNovelInput(input: StoryInputForm): Promise<StoryInputProfile>;
  planNovelArchitecture(
    input: StoryInputForm,
    profile: StoryInputProfile | null
  ): Promise<{ storyBible: StoryBible; outline: ChapterOutlineItem[] }>;
  draftNovelChapterPart(params: {
    project: NovelProject;
    chapterId: string;
    partNumber: number;
    instruction?: string;
  }): Promise<{ partTitle: string; novelText: string; summary: string }>;
  evaluateFullNovelReview(project: NovelProject): Promise<{
    overallScore: number;
    editorialSummary: string;
    blockers: string[];
  }>;
}

export interface Process02LogicPort {
  readonly metadata: ProcessLogicPortMetadata;
  adaptApprovedNovelToScreenplay(
    snapshot: ApprovedNovelSnapshot,
    chapterId: string
  ): Promise<SceneRecord[]>;
  breakdownScenesForProduction(
    snapshot: ApprovedNovelSnapshot,
    scenes: SceneRecord[]
  ): Promise<SceneRecord[]>;
  composeShotThreePromptBoxes(
    scene: SceneRecord,
    shot: ShotRecord
  ): Promise<ThreePromptBoxesTuple>;
  assembleFinalOutputPackage(
    snapshot: ApprovedNovelSnapshot,
    scenes: SceneRecord[],
    shots: ShotRecord[]
  ): Promise<{ packageId: string; totalShots: number; promptBoxesCount: number }>;
}

export interface DeferredPhase2Capability {
  id: string;
  process: 'PROCESS_01' | 'PROCESS_02';
  title: string;
  description: string;
  targetInterface: string;
}

export const DEFERRED_PHASE_2_CAPABILITIES: readonly DeferredPhase2Capability[] = [
  {
    id: 'ai_novel_prose_engine',
    process: 'PROCESS_01',
    title: 'AI Novel Ideation, Architecture & Prose Generation',
    description:
      'Live LLM story ideation, Burmese chapter-part literary drafting, and automated continuity critique.',
    targetInterface: 'Process01LogicPort',
  },
  {
    id: 'ai_screenplay_shot_adaptation',
    process: 'PROCESS_02',
    title: 'AI Screenplay & 3-Box Shot Prompt Synthesis',
    description:
      'Automated conversion from an Approved Novel Snapshot into formatted scenes and 3-box cinematic prompts.',
    targetInterface: 'Process02LogicPort.adaptApprovedNovelToScreenplay',
  },
  {
    id: 'external_image_generation_api',
    process: 'PROCESS_02',
    title: 'Image Generation API (First & Last Keyframes)',
    description:
      'Rendering Box 1 (First Frame) and Box 2 (Last Frame) reference keyframes via external image models.',
    targetInterface: 'Process02LogicPort.composeShotThreePromptBoxes',
  },
  {
    id: 'external_video_audio_api',
    process: 'PROCESS_02',
    title: 'Video & Audio Synthesis APIs (Motion & Dialogue)',
    description:
      'Synthesizing Box 3 motion clips, Burmese voiceovers, SFX stems, and final video assembly.',
    targetInterface: 'Process02LogicPort.assembleFinalOutputPackage',
  },
] as const;

// ============================================================================
// STRICT 3-BOX PROMPT STRUCTURE PER SHOT (EXACTLY 3 PROMPT BOXES)
// ============================================================================

export type ShotPromptBoxKey = 'first_frame' | 'last_frame' | 'motion_cinematic';

export interface StrictShotPromptBox {
  boxNumber: 1 | 2 | 3;
  boxKey: ShotPromptBoxKey;
  title: string;
  shortLabel: string;
  subtitle: string;
  content: string;
  isPopulated: boolean;
}

export type ThreePromptBoxesTuple = readonly [
  StrictShotPromptBox,
  StrictShotPromptBox,
  StrictShotPromptBox,
];

export const THREE_PROMPT_BOX_LABELS: readonly [string, string, string] = [
  'BOX 1 — FIRST FRAME PROMPT',
  'BOX 2 — LAST FRAME PROMPT',
  'BOX 3 — MOTION & CINEMATIC PROMPT',
] as const;

export function extractThreePromptBoxes(
  shot: ShotRecord,
  scene?: SceneRecord
): ThreePromptBoxesTuple {
  const firstFrame = (shot.first_frame_prompt || '').trim();
  const lastFrame = (shot.last_frame_prompt || '').trim();
  const motionPromptRaw = (shot.motion_prompt || '').trim();
  const compiledBox3 = formatShotBox3CompleteCinematic(shot, scene);

  const boxes: ThreePromptBoxesTuple = [
    {
      boxNumber: 1,
      boxKey: 'first_frame',
      title: THREE_PROMPT_BOX_LABELS[0],
      shortLabel: 'First Frame',
      subtitle: 'Opening visual keyframe composition, wardrobe & lighting',
      content: firstFrame || '(Pending First Frame image prompt)',
      isPopulated: firstFrame.length > 0,
    },
    {
      boxNumber: 2,
      boxKey: 'last_frame',
      title: THREE_PROMPT_BOX_LABELS[1],
      shortLabel: 'Last Frame',
      subtitle: 'Closing visual keyframe pose, camera end-state & continuity',
      content: lastFrame || '(Pending Last Frame image prompt)',
      isPopulated: lastFrame.length > 0,
    },
    {
      boxNumber: 3,
      boxKey: 'motion_cinematic',
      title: THREE_PROMPT_BOX_LABELS[2],
      shortLabel: 'Motion & Cinematic',
      subtitle: 'Timed actions, dialogue, camera movement, audio & negative prompt',
      content: compiledBox3,
      isPopulated: motionPromptRaw.length > 0,
    },
  ];

  return boxes;
}

// ============================================================================
// TWO-STAGE SNAPSHOT, CONTENT DIGEST & INDEPENDENCE HELPERS
// ============================================================================

function countWordsInText(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const tokens = trimmed.split(/\s+/).filter(Boolean).length;
  return tokens > 10 ? tokens : Math.max(tokens, Math.ceil(trimmed.length / 6));
}

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
] as const;

function sha256HexSync(input: string): string {
  const source = new TextEncoder().encode(input);
  const paddedLength = Math.ceil((source.length + 9) / 64) * 64;
  const bytes = new Uint8Array(paddedLength);
  bytes.set(source);
  bytes[source.length] = 0x80;
  const view = new DataView(bytes.buffer);
  const bitLength = source.length * 8;
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const words = new Uint32Array(64);
  const rotr = (value: number, bits: number) => (value >>> bits) | (value << (32 - bits));

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const x = words[i - 15], y = words[i - 2];
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }

    let [a, b, cc, d, e, ff, g, h] = Array.from(state);
    for (let i = 0; i < 64; i++) {
      const sum1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const choose = (e & ff) ^ (~e & g);
      const t1 = (h + sum1 + choose + SHA256_K[i] + words[i]) >>> 0;
      const sum0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const majority = (a & b) ^ (a & cc) ^ (b & cc);
      const t2 = (sum0 + majority) >>> 0;
      h = g; g = ff; ff = e; e = (d + t1) >>> 0;
      d = cc; cc = b; b = a; a = (t1 + t2) >>> 0;
    }
    state[0] = (state[0] + a) >>> 0; state[1] = (state[1] + b) >>> 0;
    state[2] = (state[2] + cc) >>> 0; state[3] = (state[3] + d) >>> 0;
    state[4] = (state[4] + e) >>> 0; state[5] = (state[5] + ff) >>> 0;
    state[6] = (state[6] + g) >>> 0; state[7] = (state[7] + h) >>> 0;
  }
  return Array.from(state, (word) => word.toString(16).padStart(8, '0')).join('');
}

function canonicalNovelChapters(
  chapters: Array<{ chapter_id: string; title: string; compiled_text: string }>
): string {
  return JSON.stringify(chapters.map((chapter) => ({
    chapter_id: chapter.chapter_id,
    title: chapter.title,
    compiled_text: chapter.compiled_text,
  })));
}

export function computeLegacyNovelChaptersDigest(
  chapters: Array<{ chapter_id: string; title: string; compiled_text: string }>
): string {
  const normalized = chapters
    .map((c) => `${c.chapter_id}::${c.title.trim()}::${c.compiled_text.trim()}`)
    .join('\n===\n');
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `DIG_${(hash >>> 0).toString(16).padStart(8, '0')}_${normalized.length}`;
}

export function computeNovelChaptersDigest(
  chapters: Array<{ chapter_id: string; title: string; compiled_text: string }>
): string {
  return `sha256:${sha256HexSync(canonicalNovelChapters(chapters))}`;
}

function areNovelChaptersExactlyEqual(
  left: Array<{ chapter_id: string; title: string; compiled_text: string }>,
  right: Array<{ chapter_id: string; title: string; compiled_text: string }>
): boolean {
  return canonicalNovelChapters(left) === canonicalNovelChapters(right);
}

export function computeProjectCurrentNovelDigest(project: NovelProject): string {
  const sorted = [...project.chapters].sort((a, b) => a.chapter_number - b.chapter_number);
  const items = sorted.map((ch) => {
    const parts = [...ch.parts]
      .filter((p) => p.novel_text.trim().length > 0)
      .sort((a, b) => a.part_number - b.part_number);
    return {
      chapter_id: ch.chapter_id,
      title: ch.title,
      compiled_text: parts.map((p) => p.novel_text.trim()).join('\n\n'),
    };
  });
  return computeNovelChaptersDigest(items);
}

export function computeLegacyProjectCurrentNovelDigest(project: NovelProject): string {
  const sorted = [...project.chapters].sort((a, b) => a.chapter_number - b.chapter_number);
  const items = sorted.map((chapter) => ({
    chapter_id: chapter.chapter_id,
    title: chapter.title,
    compiled_text: [...chapter.parts]
      .filter((part) => part.novel_text.trim().length > 0)
      .sort((a, b) => a.part_number - b.part_number)
      .map((part) => part.novel_text.trim())
      .join('\n\n'),
  }));
  return computeLegacyNovelChaptersDigest(items);
}

export function createEmptyTwoStageProcessRecord(): TwoStageProcessRecord {
  return {
    process_01_status: 'in_progress',
    process_01_approved_at: null,
    process_02_entry_mode: 'awaiting_approved_novel',
    process_02_source_snapshot: null,
    process_02_unlocked_at: null,
    last_synced_at: null,
    process_01_run: createDefaultProcessExecutionState('process_01'),
    process_02_run: createDefaultProcessExecutionState('process_02'),
  };
}

export function buildApprovedNovelSnapshotFromProject(
  project: NovelProject,
  reviewNotes?: string,
  approvedAtOverride?: string,
  versionIdOverride?: string,
  draftRevisionOverride?: number
): ApprovedNovelSnapshot {
  const timestamp =
    approvedAtOverride ||
    project.complete_novel_review.approved_at ||
    new Date().toISOString();

  const sortedChapters = [...project.chapters].sort(
    (a, b) => a.chapter_number - b.chapter_number
  );

  const chapterSnapshots: ApprovedNovelChapterSnapshot[] = sortedChapters.map((ch) => {
    const approvedParts = ch.parts
      .filter((p) => p.approval_status === 'approved' && p.novel_text.trim().length > 0)
      .sort((a, b) => a.part_number - b.part_number);
    const fallbackParts =
      approvedParts.length > 0
        ? approvedParts
        : [...ch.parts]
            .filter((p) => p.novel_text.trim().length > 0)
            .sort((a, b) => a.part_number - b.part_number);

    const compiledText = fallbackParts.map((p) => p.novel_text.trim()).join('\n\n');
    return {
      chapter_id: ch.chapter_id,
      chapter_number: ch.chapter_number,
      title: ch.title,
      summary:
        ch.chapter_summary ||
        fallbackParts.map((p) => p.part_summary).filter(Boolean).join(' '),
      compiled_text: compiledText,
      word_count: countWordsInText(compiledText),
      approval_version_id: ch.approved_version_id ?? null,
      approved_at: ch.approved_at ?? null,
    };
  });

  const partsCount = sortedChapters.reduce(
    (sum, ch) => sum + ch.parts.filter((p) => p.novel_text.trim().length > 0).length,
    0
  );
  const wordCount = chapterSnapshots.reduce((sum, ch) => sum + ch.word_count, 0);
  const charCount = chapterSnapshots.reduce(
    (sum, ch) => sum + ch.compiled_text.length,
    0
  );
  const digest = computeNovelChaptersDigest(chapterSnapshots);
  const draftRevision =
    draftRevisionOverride ??
    Math.max(1, project.complete_novel_review.draft_revision ?? 1);
  const versionId =
    versionIdOverride ||
    project.complete_novel_review.approved_version_id ||
    `NVER_${String(draftRevision).padStart(3, '0')}`;

  return {
    snapshot_id: `NOVEL_SNAP_${project.project.project_id}_V${draftRevision}`,
    version_id: versionId,
    draft_revision: draftRevision,
    content_digest: digest,
    source_project_id: project.project.project_id,
    source_mode: 'process_01_approval',
    novel_title: project.project.title || 'Untitled Novel',
    genre: [...project.project.genre],
    approved_at: timestamp,
    approval_notes:
      (reviewNotes ?? project.complete_novel_review.review_notes ?? '').trim() ||
      'Approved in Process 01 Full Novel Review.',
    chapters_count: chapterSnapshots.length,
    parts_count: partsCount,
    word_count: wordCount,
    char_count: charCount,
    story_bible_summary: project.story_bible.premise || project.story_concept.concept_summary || '',
    character_names: project.characters.map((c) => c.character_name),
    chapters: chapterSnapshots,
    cinematic_intelligence: project.cinematic_intelligence
      ? structuredClone(project.cinematic_intelligence)
      : null,
    visualStyleConfig: structuredClone(
      normalizeVisualStyleConfig(project.visualStyleConfig)
    ),
  };
}

export function normalizeProcessExecutionState(
  rawRun: ProcessExecutionState | undefined,
  kind: ProcessKind,
  legacyRun?: AutomationRunState,
  isCompleteNovelApproved = false
): ProcessExecutionState {
  const base = createDefaultProcessExecutionState(kind);
  const expectedStageDefs = kind === 'process_01' ? PROCESS_01_STAGES : PROCESS_02_STAGES;

  if (rawRun) {
    const mergedStages = expectedStageDefs.map((def) => {
      const existing = rawRun.stages?.find((st) => st.stage_id === def.stage_id);
      return existing
        ? { ...existing, stage_number: def.stage_number, label: def.label }
        : base.stages.find((st) => st.stage_id === def.stage_id)!;
    });
    const completedCount = mergedStages.filter((s) => s.status === 'completed').length;
    const computedProgress =
      rawRun.status === 'COMPLETED'
        ? 100
        : typeof rawRun.progress_percent === 'number'
        ? Math.max(0, Math.min(100, rawRun.progress_percent))
        : Math.round((completedCount / expectedStageDefs.length) * 100);

    return {
      ...base,
      ...rawRun,
      process_kind: kind,
      total_stages: expectedStageDefs.length,
      progress_percent: computedProgress,
      stages: mergedStages,
      issues: Array.isArray(rawRun.issues) ? rawRun.issues : [],
      pause_history: Array.isArray(rawRun.pause_history) ? rawRun.pause_history : [],
      execution_history: Array.isArray(rawRun.execution_history) ? rawRun.execution_history : [],
      error_message: rawRun.error_message ?? null,
      selected_chapter_id:
        rawRun.selected_chapter_id ?? rawRun.checkpoint?.selected_chapter_id ?? null,
      selected_chapter_number:
        rawRun.selected_chapter_number ?? rawRun.checkpoint?.selected_chapter_number ?? null,
      selected_chapter_title:
        rawRun.selected_chapter_title ?? rawRun.checkpoint?.selected_chapter_title ?? null,
    };
  }

  // Legacy migration fallback from single `automation_run`
  if (legacyRun && legacyRun.stages?.length > 0) {
    const scopedStages = expectedStageDefs.map((def) => {
      const legacyStage = legacyRun.stages.find((s) => s.stage_id === def.stage_id);
      return legacyStage
        ? { ...legacyStage, stage_number: def.stage_number, label: def.label }
        : base.stages.find((st) => st.stage_id === def.stage_id)!;
    });
    const completedCount = scopedStages.filter((s) => s.status === 'completed').length;
    const anyActive = scopedStages.some(
      (s) => s.status === 'processing' || s.status === 'completed' || s.status === 'paused' || s.status === 'failed'
    );
    const derivedStatus = !anyActive
      ? kind === 'process_01' && isCompleteNovelApproved
        ? 'COMPLETED'
        : 'IDLE'
      : completedCount === expectedStageDefs.length
      ? kind === 'process_01'
        ? isCompleteNovelApproved
          ? 'COMPLETED'
          : 'AWAITING_USER_APPROVAL'
        : 'COMPLETED'
      : mapLegacyRunStatusToCanonical(
          legacyRun.status,
          kind,
          completedCount,
          expectedStageDefs.length,
          isCompleteNovelApproved
        );

    const lastCompleted = [...scopedStages].reverse().find((s) => s.status === 'completed') ?? null;
    const activeStage =
      scopedStages.find((s) => s.status === 'processing' || s.status === 'paused' || s.status === 'failed') ??
      lastCompleted;

    return {
      ...base,
      run_id: anyActive ? legacyRun.run_id : null,
      status: derivedStatus,
      progress_percent: Math.round((completedCount / expectedStageDefs.length) * 100),
      current_stage_id: activeStage?.stage_id ?? null,
      current_stage_number: activeStage?.stage_number ?? 0,
      current_shot_number: kind === 'process_02' ? (legacyRun.current_shot_number ?? null) : null,
      current_task: anyActive ? (legacyRun.current_task ?? activeStage?.detail ?? null) : null,
      last_completed_stage_id: lastCompleted?.stage_id ?? null,
      stages: scopedStages,
      issues: (legacyRun.issues ?? []).filter((iss) =>
        expectedStageDefs.some((d) => d.stage_id === iss.stage_id)
      ),
      auto_repairs_count: legacyRun.auto_repairs_count ?? 0,
      started_at: anyActive ? legacyRun.started_at : null,
      paused_at: derivedStatus === 'PAUSED' ? (legacyRun.paused_at ?? null) : null,
      resumed_at: anyActive ? (legacyRun.resumed_at ?? null) : null,
      cancelled_at: derivedStatus === 'CANCELLED' ? (legacyRun.cancelled_at ?? null) : null,
      completed_at: derivedStatus === 'COMPLETED' ? (legacyRun.completed_at ?? null) : null,
      checkpoint: anyActive ? (legacyRun.production_checkpoint ?? null) : null,
      pause_history: anyActive ? (legacyRun.pause_history ?? []) : [],
    };
  }

  if (kind === 'process_01' && isCompleteNovelApproved) {
    return {
      ...base,
      status: 'COMPLETED',
      progress_percent: 100,
      stages: base.stages.map((s) => ({ ...s, status: 'completed', detail: 'Approved in Process 01' })),
    };
  }

  return base;
}

export function normalizeTwoStageProcessRecord(
  raw: TwoStageProcessRecord | undefined,
  project: NovelProject
): TwoStageProcessRecord {
  const hasChaptersWithProse =
    project.chapters.length > 0 &&
    project.chapters.every((c) => c.parts.some((p) => p.novel_text.trim().length > 0));
  const hasApprovedIndividualChapters = project.chapters.some(
    (c) =>
      (c.approval_status === 'approved' || c.chapter_lifecycle_status === 'APPROVED') &&
      c.parts.some((p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0)
  );
  const isCompleteNovelApproved =
    project.complete_novel_review?.approval_status === 'approved' && hasChaptersWithProse;

  const base = createEmptyTwoStageProcessRecord();

  if (!raw) {
    const p1Run = normalizeProcessExecutionState(
      undefined,
      'process_01',
      project.automation_run,
      isCompleteNovelApproved
    );
    const p2Run = normalizeProcessExecutionState(
      undefined,
      'process_02',
      project.automation_run,
      isCompleteNovelApproved
    );

    if (isCompleteNovelApproved) {
      const snap = buildApprovedNovelSnapshotFromProject(project);
      return {
        process_01_status: 'user_approved',
        process_01_approved_at: snap.approved_at,
        process_02_entry_mode: 'linked_process_01',
        process_02_source_snapshot: snap,
        process_02_unlocked_at: snap.approved_at,
        last_synced_at: snap.approved_at,
        process_01_run: p1Run,
        process_02_run: {
          ...p2Run,
          source_novel_snapshot_id: snap.snapshot_id,
          source_novel_version_id: snap.version_id ?? null,
        },
      };
    }
    if (hasApprovedIndividualChapters) {
      const chSnap = buildApprovedChaptersOnlySnapshot(project, 'process_01_approval');
      if (chSnap) {
        return {
          process_01_status: 'in_progress',
          process_01_approved_at: null,
          process_02_entry_mode: 'linked_process_01',
          process_02_source_snapshot: chSnap,
          process_02_unlocked_at: chSnap.approved_at,
          last_synced_at: chSnap.approved_at,
          process_01_run: p1Run,
          process_02_run: {
            ...p2Run,
            source_novel_snapshot_id: chSnap.snapshot_id,
            source_novel_version_id: chSnap.version_id ?? null,
          },
        };
      }
    }
    return {
      ...base,
      process_01_run: p1Run,
      process_02_run: p2Run,
    };
  }

  let sourceSnapshot = raw.process_02_source_snapshot ?? null;
  let entryMode = raw.process_02_entry_mode ?? 'awaiting_approved_novel';
  let unlockedAt = raw.process_02_unlocked_at ?? null;

  const isLockedOrRevisingCompleteNovel =
    Boolean(raw.process_01_approved_at) ||
    raw.process_01_status === 'user_approved' ||
    raw.process_01_status === 'needs_revision' ||
    project.complete_novel_review?.approval_status === 'needs_revision';

  if (!sourceSnapshot && isCompleteNovelApproved) {
    sourceSnapshot = buildApprovedNovelSnapshotFromProject(project);
    entryMode = 'linked_process_01';
    unlockedAt = sourceSnapshot.approved_at;
  } else if (
    entryMode !== 'standalone_import' &&
    hasApprovedIndividualChapters &&
    !isCompleteNovelApproved &&
    !isLockedOrRevisingCompleteNovel
  ) {
    const liveChSnap = buildApprovedChaptersOnlySnapshot(project, 'process_01_approval');
    if (
      liveChSnap &&
      (!sourceSnapshot ||
        sourceSnapshot.chapters.map((c) => c.chapter_id).join(',') !==
          liveChSnap.chapters.map((c) => c.chapter_id).join(',') ||
        (sourceSnapshot.content_digest &&
          sourceSnapshot.content_digest !== liveChSnap.content_digest))
    ) {
      sourceSnapshot = liveChSnap;
      entryMode = 'linked_process_01';
      unlockedAt = unlockedAt || liveChSnap.approved_at;
    }
  }

  if (sourceSnapshot && !sourceSnapshot.version_id) {
    sourceSnapshot = {
      ...sourceSnapshot,
      version_id: project.complete_novel_review?.approved_version_id || 'NVER_001',
      content_digest:
        sourceSnapshot.content_digest || computeNovelChaptersDigest(sourceSnapshot.chapters),
    };
  }

  const process01Status =
    raw.process_01_status ||
    (isCompleteNovelApproved
      ? 'user_approved'
      : project.complete_novel_review?.approval_status === 'needs_revision'
      ? 'needs_revision'
      : hasChaptersWithProse
      ? 'awaiting_approval'
      : 'in_progress');

  const p1Run = normalizeProcessExecutionState(
    raw.process_01_run,
    'process_01',
    project.automation_run,
    isCompleteNovelApproved
  );
  const p2Run = normalizeProcessExecutionState(
    raw.process_02_run,
    'process_02',
    project.automation_run,
    isCompleteNovelApproved
  );

  return {
    process_01_status: process01Status,
    process_01_approved_at:
      raw.process_01_approved_at ??
      (isCompleteNovelApproved ? project.complete_novel_review.approved_at : null),
    process_02_entry_mode: entryMode,
    process_02_source_snapshot: sourceSnapshot,
    process_02_unlocked_at: unlockedAt,
    last_synced_at: raw.last_synced_at ?? unlockedAt,
    process_01_run: p1Run,
    process_02_run: {
      ...p2Run,
      source_novel_snapshot_id:
        p2Run.source_novel_snapshot_id ?? sourceSnapshot?.snapshot_id ?? null,
      source_novel_version_id:
        p2Run.source_novel_version_id ?? sourceSnapshot?.version_id ?? null,
    },
  };
}

export function getProcessExecutionState(
  project: NovelProject,
  kind: ProcessKind
): ProcessExecutionState {
  const arch = normalizeTwoStageProcessRecord(project.process_architecture, project);
  return kind === 'process_01'
    ? arch.process_01_run ?? createDefaultProcessExecutionState('process_01')
    : arch.process_02_run ?? createDefaultProcessExecutionState('process_02');
}

export function validateApprovedNovelSnapshotForProcess02Sync(
  project: NovelProject
): { valid: true; snapshot: ApprovedNovelSnapshot } | { valid: false; reason: string } {
  const invalid = (reason: string) => ({ valid: false as const, reason });

  if (project.production_mode === 'direct_video') {
    const blueprint = project.story_blueprint;
    const pointer = validateBlueprintPointerIntegrity(blueprint);
    if (
      !blueprint ||
      blueprint.status !== 'approved' ||
      !pointer.ok ||
      !pointer.hasApprovedCanon ||
      !pointer.resolvedVersion
    ) {
      return invalid(pointer.reason || 'Direct Video Mode requires a valid, explicitly approved Story Blueprint version.');
    }
    const approvedBlueprint = pointer.resolvedVersion;
    const blueprintChapters = approvedBlueprint.chapter_outlines ?? [];
    if (blueprintChapters.length === 0) {
      return invalid('The approved Story Blueprint has no chapter outlines to adapt into video scenes.');
    }
    const chapters = blueprintChapters.map((chapter) => ({
      chapter_id: chapter.chapter_id,
      chapter_number: chapter.chapter_number,
      title: chapter.title,
      summary: chapter.chapter_summary || chapter.objective,
      compiled_text: JSON.stringify({
        chapter_id: chapter.chapter_id,
        chapter_number: chapter.chapter_number,
        title: chapter.title,
        objective: chapter.objective,
        key_events: chapter.key_events ?? [],
        important_scenes: chapter.important_scenes ?? [],
        emotional_arc: chapter.emotional_arc ?? '',
        ending_hook_or_transition: chapter.ending_hook_or_transition ?? '',
      }),
      word_count: 0,
    }));
    const directSnapshot: ApprovedNovelSnapshot = {
      snapshot_id: `DIRECT_${approvedBlueprint.version_id}`,
      version_id: approvedBlueprint.version_id,
      source_project_id: project.project.project_id,
      source_mode: 'direct_blueprint',
      novel_title: approvedBlueprint.main_story_info.title || project.project.title,
      genre: approvedBlueprint.main_story_info.genre ?? project.project.genre,
      approved_at: blueprint.approved_at || new Date().toISOString(),
      approval_notes: 'Approved Story Blueprint source. No novel prose is generated or used in Direct Video Mode.',
      chapters_count: chapters.length,
      parts_count: 0,
      word_count: 0,
      char_count: 0,
      story_bible_summary: approvedBlueprint.main_story_info.premise || project.story_bible.premise || '',
      character_names: approvedBlueprint.character_architecture.map((character) => character.name),
      chapters,
      content_digest: computeNovelChaptersDigest(chapters),
      cinematic_intelligence: project.cinematic_intelligence ?? null,
      visualStyleConfig: project.visualStyleConfig ?? null,
    };
    return { valid: true, snapshot: directSnapshot };
  }

  // Validate the persisted snapshot directly; never synthesize approval from mutable chapter flags.
  const arch = project.process_architecture;
  const snapshot = arch?.process_02_source_snapshot ?? null;
  if (!arch || !snapshot) {
    return invalid('Process 02 requires at least one human-approved chapter in a persisted approved snapshot before execution.');
  }
  if (snapshot.source_project_id !== project.project.project_id) {
    return invalid('Approved Novel Snapshot belongs to a different project.');
  }
  if (!snapshot.snapshot_id?.trim() || !snapshot.version_id?.trim()) {
    return invalid('Approved Novel Snapshot is missing its snapshot or approval version ID.');
  }
  if (!snapshot.approved_at?.trim()) {
    return invalid('Approved Novel Snapshot is missing its approval timestamp.');
  }
  if (!Array.isArray(snapshot.chapters) || snapshot.chapters.length === 0) {
    return invalid('Approved Novel Snapshot contains no approved chapters.');
  }
  if (snapshot.chapters_count !== snapshot.chapters.length) {
    return invalid('Approved Novel Snapshot chapter count does not match its content.');
  }
  const chapterIds = snapshot.chapters.map((chapter) => chapter.chapter_id);
  if (chapterIds.some((id) => !id?.trim()) || new Set(chapterIds).size !== chapterIds.length) {
    return invalid('Approved Novel Snapshot contains missing or duplicate chapter identities.');
  }
  if (snapshot.chapters.some((chapter) => !chapter.compiled_text?.trim())) {
    return invalid('Approved Novel Snapshot contains an empty chapter.');
  }

  const snapshotDigest = computeNovelChaptersDigest(snapshot.chapters);
  const legacySnapshotDigest = computeLegacyNovelChaptersDigest(snapshot.chapters);
  const isLegacySnapshot = snapshot.content_digest === legacySnapshotDigest;
  if (!snapshot.content_digest || (snapshot.content_digest !== snapshotDigest && !isLegacySnapshot)) {
    return invalid('Approved Novel Snapshot content digest is missing or invalid.');
  }
  const migratedSnapshot = { ...snapshot, content_digest: snapshotDigest };

  if (snapshot.source_mode === 'standalone_approved_import') {
    if (arch.process_02_entry_mode !== 'standalone_import') {
      return invalid('Standalone approval snapshot does not match the persisted Process 02 entry mode.');
    }
    return { valid: true, snapshot: migratedSnapshot };
  }
  if (snapshot.source_mode !== 'process_01_approval' || arch.process_02_entry_mode !== 'linked_process_01') {
    return invalid('Approved Novel Snapshot source mode does not match the persisted Process 02 entry mode.');
  }
  if (
    arch.process_01_status === 'needs_revision' ||
    project.complete_novel_review?.approval_status === 'needs_revision' ||
    project.complete_novel_review?.approval_status === 'rejected'
  ) {
    return invalid('Process 01 approval was rejected or returned for revision; Process 02 must wait for a new approval.');
  }

  if (project.complete_novel_review?.approval_status === 'approved') {
    const review = project.complete_novel_review;
    const currentDigest = computeProjectCurrentNovelDigest(project);
    const legacyCurrentDigest = computeLegacyProjectCurrentNovelDigest(project);
    const currentApprovedSnapshot = buildApprovedNovelSnapshotFromProject(
      project,
      review.review_notes,
      review.approved_at ?? undefined,
      review.approved_version_id ?? undefined,
      review.draft_revision
    );
    if (
      arch.process_01_status !== 'user_approved' ||
      !review.approved_version_id ||
      snapshot.version_id !== review.approved_version_id ||
      snapshot.draft_revision !== review.draft_revision ||
      snapshot.approved_at !== review.approved_at ||
      !review.content_digest ||
      (review.content_digest !== currentDigest && review.content_digest !== legacyCurrentDigest) ||
      !areNovelChaptersExactlyEqual(snapshot.chapters, currentApprovedSnapshot.chapters) ||
      snapshot.chapters_count !== project.chapters.length
    ) {
      return invalid('Approved Novel Snapshot does not match the current approved novel transaction or content.');
    }
    for (const snapChapter of snapshot.chapters) {
      const chapter = project.chapters.find((item) => item.chapter_id === snapChapter.chapter_id);
      if (
        !chapter ||
        chapter.approval_status !== 'approved' ||
        chapter.chapter_lifecycle_status === 'CANCELLED' ||
        chapter.chapter_lifecycle_status === 'REJECTED' ||
        chapter.parts.some((part) => part.novel_text.trim() && part.approval_status !== 'approved') ||
        (snapChapter.approval_version_id !== undefined &&
          snapChapter.approval_version_id !== (chapter.approved_version_id ?? null)) ||
        (snapChapter.approved_at !== undefined && snapChapter.approved_at !== (chapter.approved_at ?? null))
      ) {
        return invalid(`Approved Novel Snapshot chapter "${snapChapter.chapter_id}" no longer matches its approved version.`);
      }
    }
    return { valid: true, snapshot: migratedSnapshot };
  }

  // Per-chapter approval fallback compares the exact approved chapter content, not only its digest.
  const liveApprovedSnapshot = buildApprovedChaptersOnlySnapshot(project, 'process_01_approval');
  if (
    !liveApprovedSnapshot ||
    !areNovelChaptersExactlyEqual(liveApprovedSnapshot.chapters, snapshot.chapters) ||
    liveApprovedSnapshot.chapters_count !== snapshot.chapters_count
  ) {
    return invalid('Approved chapter snapshot is stale or no longer matches the currently approved chapter content.');
  }
  for (const snapChapter of snapshot.chapters) {
    const chapter = project.chapters.find((item) => item.chapter_id === snapChapter.chapter_id);
    const approvedVersion = chapter?.versions?.find(
      (version) => version.version_id === chapter.approved_version_id
    );
    if (
      !chapter ||
      chapter.approval_status !== 'approved' ||
      chapter.chapter_lifecycle_status === 'CANCELLED' ||
      chapter.chapter_lifecycle_status === 'REJECTED' ||
      !chapter.approved_version_id ||
      !chapter.approved_at ||
      !approvedVersion ||
      approvedVersion.status !== 'APPROVED' ||
      approvedVersion.compiled_prose.trim() !== snapChapter.compiled_text.trim() ||
      chapter.parts.some((part) => part.novel_text.trim() && part.approval_status !== 'approved') ||
      (snapChapter.approval_version_id !== undefined &&
        snapChapter.approval_version_id !== chapter.approved_version_id) ||
      (snapChapter.approved_at !== undefined && snapChapter.approved_at !== chapter.approved_at)
    ) {
      return invalid(`Approved chapter "${snapChapter.chapter_id}" no longer matches its persisted approval transaction.`);
    }
  }
  return { valid: true, snapshot: migratedSnapshot };
}

export async function validateApprovedNovelSnapshotForProcess02(
  project: NovelProject
): Promise<{ valid: true; snapshot: ApprovedNovelSnapshot } | { valid: false; reason: string }> {
  return validateApprovedNovelSnapshotForProcess02Sync(project);
}

export function isFinalOutputAvailable(
  project: NovelProject,
  chapterId?: string | null
): boolean {
  const p2Run = getProcessExecutionState(project, 'process_02');
  const targetChapterId =
    chapterId?.trim() ||
    p2Run.selected_chapter_id?.trim() ||
    p2Run.checkpoint?.selected_chapter_id?.trim() ||
    null;

  const chapterJob = targetChapterId
    ? (project.chapter_cinematic_jobs ?? []).find(
        (j) => j.source_chapter_id === targetChapterId
      ) ?? null
    : null;

  const globalRunCompleted =
    p2Run.status === 'COMPLETED' &&
    p2Run.stages.some(
      (s) => s.stage_id === 'final_output_ready' && s.status === 'completed'
    );

  // An individually completed chapter in chapter_cinematic_jobs stays available
  // independently even if another chapter is currently running, paused, or errored.
  const chapterCompletedIndependently = Boolean(
    chapterJob &&
      chapterJob.status === 'completed' &&
      !(p2Run.selected_chapter_id === targetChapterId && p2Run.status !== 'COMPLETED')
  );

  if (!chapterCompletedIndependently) {
    if (!globalRunCompleted) return false;
    if (
      targetChapterId &&
      p2Run.selected_chapter_id &&
      p2Run.selected_chapter_id !== targetChapterId &&
      chapterJob?.status !== 'completed' &&
      chapterJob?.status !== 'stale_chapter_revised'
    ) {
      return false;
    }
  }

  const scopedSceneIds = targetChapterId
    ? new Set(
        project.scenes
          .filter((sc) => sc.source_chapter_id === targetChapterId)
          .map((sc) => sc.scene_id)
      )
    : null;
  const scopedShots = scopedSceneIds
    ? project.shots.filter((sh) => scopedSceneIds.has(sh.scene_id))
    : project.shots;

  if (scopedShots.length === 0) return false;
  return scopedShots.every(
    (sh) =>
      sh.first_frame_prompt.trim().length > 0 &&
      sh.last_frame_prompt.trim().length > 0 &&
      sh.motion_prompt.trim().length > 0
  );
}

export function importStandaloneApprovedNovelIntoProject(
  project: NovelProject,
  payload: {
    novelTitle: string;
    genreText?: string;
    manuscriptText: string;
    approvalNotes?: string;
  }
): NovelProject {
  const timestamp = new Date().toISOString();
  const next = structuredClone(project);
  const rawParagraphs = payload.manuscriptText
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);
  const compiledText = payload.manuscriptText.trim();
  const chapters: ApprovedNovelChapterSnapshot[] =
    rawParagraphs.length > 1
      ? rawParagraphs.slice(0, 6).map((chunk, idx) => ({
          chapter_id: `STANDALONE_CH_${String(idx + 1).padStart(3, '0')}`,
          chapter_number: idx + 1,
          title: `Section ${idx + 1}`,
          summary: chunk.slice(0, 140),
          compiled_text: chunk,
          word_count: countWordsInText(chunk),
        }))
      : [
          {
            chapter_id: 'STANDALONE_CH_001',
            chapter_number: 1,
            title: payload.novelTitle.trim() || 'Approved Standalone Manuscript',
            summary: compiledText.slice(0, 140),
            compiled_text: compiledText,
            word_count: countWordsInText(compiledText),
          },
        ];

  const genres = (payload.genreText || '')
    .split(/,|·/)
    .map((g) => g.trim())
    .filter(Boolean);

  const versionId = `NVER_IMPORT_${Date.now().toString().slice(-4)}`;
  const snapshot: ApprovedNovelSnapshot = {
    snapshot_id: `STANDALONE_SNAP_${Date.now().toString().slice(-6)}`,
    version_id: versionId,
    draft_revision: 1,
    content_digest: computeNovelChaptersDigest(chapters),
    source_project_id: project.project.project_id,
    source_mode: 'standalone_approved_import',
    novel_title: payload.novelTitle.trim() || 'Standalone Approved Novel',
    genre: genres.length > 0 ? genres : ['Cinematic Drama'],
    approved_at: timestamp,
    approval_notes:
      payload.approvalNotes?.trim() ||
      'Imported directly as an approved novel source for Process 02.',
    chapters_count: chapters.length,
    parts_count: chapters.length,
    word_count: chapters.reduce((s, c) => s + c.word_count, 0),
    char_count: compiledText.length,
    story_bible_summary: compiledText.slice(0, 260),
    character_names: [],
    chapters,
    visualStyleConfig: structuredClone(
      normalizeVisualStyleConfig(project.visualStyleConfig)
    ),
  };

  const existingArch = normalizeTwoStageProcessRecord(next.process_architecture, next);
  next.process_architecture = {
    ...existingArch,
    process_02_entry_mode: 'standalone_import',
    process_02_source_snapshot: snapshot,
    process_02_unlocked_at: timestamp,
    last_synced_at: timestamp,
  };
  next.project.updated_at = timestamp;
  return next;
}

export function syncProcess01ApprovalSnapshotToProcess02(
  project: NovelProject
): NovelProject {
  const hasProseInAllChapters =
    project.chapters.length > 0 &&
    project.chapters.every((c) =>
      c.parts.some((p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0)
    );
  if (!hasProseInAllChapters || project.complete_novel_review.approval_status !== 'approved') {
    throw new Error('Process 01 Full Novel Review must be approved before syncing to Process 02.');
  }

  const next = structuredClone(project);
  const timestamp = new Date().toISOString();
  const snapshot = buildApprovedNovelSnapshotFromProject(next);
  const existingArch = normalizeTwoStageProcessRecord(next.process_architecture, next);
  next.process_architecture = {
    ...existingArch,
    process_01_status: 'user_approved',
    process_01_approved_at:
      existingArch.process_01_approved_at || snapshot.approved_at,
    process_02_entry_mode: 'linked_process_01',
    process_02_source_snapshot: snapshot,
    process_02_unlocked_at: existingArch.process_02_unlocked_at || timestamp,
    last_synced_at: timestamp,
  };
  next.project.updated_at = timestamp;
  return next;
}

// ============================================================================
// DERIVED PROCESS 01 & PROCESS 02 DASHBOARD STATE MODELS
// ============================================================================

export interface ProcessStepSummary<T extends string> {
  stepId: T;
  stepNumber: string;
  label: string;
  sublabel: string;
  status: 'completed' | 'current' | 'upcoming' | 'locked' | 'needs_revision';
  targetSection?: DashboardTargetSection;
}

export interface Process01DerivedState {
  processId: 'PROCESS_01_NOVEL_CREATION';
  title: string;
  pipelineLabel: string;
  activeStep: Process01StepId;
  steps: ProcessStepSummary<Process01StepId>[];
  hasStoryInput: boolean;
  storyBlueprintStatus: BlueprintApprovalState;
  blueprintApproved: boolean;
  architectureApproved: boolean;
  outlineApproved: boolean;
  chaptersTotal: number;
  chaptersApproved: number;
  partsTotal: number;
  partsApproved: number;
  totalWordCount: number;
  totalCharCount: number;
  approvalStatus: ApprovalStatus;
  isUserApproved: boolean;
  approvedAt: string | null;
  approvedVersionId: string | null;
  progressPercent: number;
  canApproveNovel: boolean;
  unresolvedIssuesCount: number;
  executionState: ProcessExecutionState;
}

export interface Process02DerivedState {
  processId: 'PROCESS_02_CINEMATIC_PRODUCTION';
  title: string;
  pipelineLabel: string;
  activeStep: Process02StepId;
  steps: ProcessStepSummary<Process02StepId>[];
  entryGateUnlocked: boolean;
  approvedChaptersUnlockedCount: number;
  chapterCinematicJobs: ChapterCinematicJobRecord[];
  sourceMode: TwoStageProcessRecord['process_02_entry_mode'];
  approvedNovelSnapshot: ApprovedNovelSnapshot | null;
  isSnapshotOutdatedVsProcess01: boolean;
  selectedChapterId: string | null;
  selectedChapterNumber: number | null;
  selectedChapterTitle: string | null;
  screenplayStatus: ApprovalStatus;
  scenesTotal: number;
  scenesApproved: number;
  shotsTotal: number;
  shotsApproved: number;
  promptBoxesPerShot: 3;
  totalPromptBoxesCount: number;
  shotsWithCompleteThreeBoxes: number;
  finalOutputReady: boolean;
  progressPercent: number;
  executionState: ProcessExecutionState;
}

export function deriveProcess01State(project: NovelProject): Process01DerivedState {
  const executionState = getProcessExecutionState(project, 'process_01');
  const hasStoryInput = Boolean(
    project.story_input.raw_idea.trim() ||
      project.novel_ideas.some((i) => i.approval_status === 'approved') ||
      project.story_concept.concept_summary.trim()
  );
  const storyBlueprintStatus: BlueprintApprovalState =
    project.story_blueprint?.status ??
    (project.workflow.architecture_approved && project.workflow.outline_approved
      ? 'approved'
      : 'not_started');
  const blueprintApproved = storyBlueprintStatus === 'approved';
  const architectureApproved = blueprintApproved || project.workflow.architecture_approved;
  const outlineApproved = blueprintApproved || project.workflow.outline_approved;
  const chaptersTotal =
    project.story_blueprint?.chapter_outlines.length ||
    project.chapters.length ||
    project.chapter_outline.length;
  const chaptersApproved = project.chapters.filter(
    (c) => c.approval_status === 'approved' || c.chapter_lifecycle_status === 'APPROVED'
  ).length;
  const partsTotal = project.chapters.reduce((s, c) => s + c.parts.length, 0);
  const partsApproved = project.chapters.reduce(
    (s, c) => s + c.parts.filter((p) => p.approval_status === 'approved').length,
    0
  );

  let totalWordCount = 0;
  let totalCharCount = 0;
  let unresolvedIssuesCount = 0;
  for (const ch of project.chapters) {
    for (const pt of ch.parts) {
      totalCharCount += pt.novel_text.trim().length;
      totalWordCount += countWordsInText(pt.novel_text);
      unresolvedIssuesCount += pt.continuity_report.issues.filter(
        (i) => !i.resolved
      ).length;
    }
  }

  const allChaptersHaveProse =
    project.chapters.length > 0 &&
    project.chapters.every((c) =>
      c.parts.some((p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0)
    );
  const allChaptersApproved =
    project.chapters.length > 0 &&
    project.chapters.every(
      (c) =>
        c.approval_status === 'approved' &&
        c.parts.some((p) => p.approval_status === 'approved' && p.novel_text.trim().length > 0)
    );
  const isUserApproved = project.complete_novel_review.approval_status === 'approved' && allChaptersHaveProse;
  const approvalStatus = project.complete_novel_review.approval_status;

  const hasWrittenChapters = project.chapters.some((c) =>
    c.parts.some((p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0)
  );
  const isBlueprintAwaitingReview =
    !blueprintApproved &&
    Boolean(project.story_blueprint) &&
    !hasWrittenChapters;

  let activeStep: Process01StepId = 'novel_input';
  if (isUserApproved) {
    activeStep = 'user_approved';
  } else if (
    hasWrittenChapters &&
    (executionState.status === 'AWAITING_USER_APPROVAL' ||
      project.chapters.some((c) => c.parts.length > 0))
  ) {
    activeStep = 'full_novel_review';
  } else if (
    hasStoryInput ||
    architectureApproved ||
    isBlueprintAwaitingReview ||
    executionState.status === 'RUNNING' ||
    executionState.status === 'PAUSED'
  ) {
    activeStep = 'novel_creation_dashboard';
  }

  let progressPercent = executionState.progress_percent;
  if (executionState.status === 'IDLE') {
    progressPercent = 0;
    if (hasStoryInput) progressPercent = 20;
    if (architectureApproved && outlineApproved) progressPercent = 40;
    if (partsTotal > 0) {
      progressPercent = Math.max(
        progressPercent,
        45 + Math.round((chaptersApproved / Math.max(1, chaptersTotal)) * 40)
      );
    }
    if (allChaptersHaveProse) progressPercent = 90;
    if (isUserApproved) progressPercent = 100;
  } else if (executionState.status === 'AWAITING_USER_APPROVAL') {
    if (isBlueprintAwaitingReview) {
      progressPercent = Math.max(35, Math.min(45, executionState.progress_percent || 40));
    } else if (allChaptersHaveProse) {
      progressPercent = 95;
    } else {
      progressPercent = Math.max(
        45,
        Math.min(90, 45 + Math.round((chaptersApproved / Math.max(1, chaptersTotal)) * 45))
      );
    }
  } else if (isUserApproved) {
    progressPercent = 100;
  }

  const steps: ProcessStepSummary<Process01StepId>[] = [
    {
      stepId: 'novel_input',
      stepNumber: '01',
      label: 'Novel Input',
      sublabel: 'Ideas & Story Studio',
      status: hasStoryInput ? 'completed' : 'current',
      targetSection: 'new_story',
    },
    {
      stepId: 'novel_creation_dashboard',
      stepNumber: '02',
      label: 'Novel Creation Dashboard',
      sublabel:
        executionState.status === 'RUNNING'
          ? `Running (${executionState.progress_percent}%)`
          : executionState.status === 'PAUSED'
          ? 'Paused Checkpoint Saved'
          : isBlueprintAwaitingReview
          ? 'Blueprint Review Required'
          : 'Blueprint & Chapters',
      status:
        partsTotal > 0 || (architectureApproved && outlineApproved)
          ? 'completed'
          : hasStoryInput ||
            isBlueprintAwaitingReview ||
            executionState.status === 'RUNNING'
          ? 'current'
          : 'upcoming',
      targetSection: 'novel_dashboard',
    },
    {
      stepId: 'full_novel_review',
      stepNumber: '03',
      label: 'Chapter & Novel Review',
      sublabel: 'Read, Approve Chapters & Final Assembly',
      status: isUserApproved
        ? 'completed'
        : approvalStatus === 'needs_revision'
        ? 'needs_revision'
        : partsTotal > 0 ||
          (executionState.status === 'AWAITING_USER_APPROVAL' && hasWrittenChapters)
        ? 'current'
        : 'upcoming',
      targetSection: 'novel',
    },
    {
      stepId: 'user_approved',
      stepNumber: '04',
      label: 'Final Novel Approval',
      sublabel: isUserApproved ? 'Approved Snapshot Locked' : 'Final Manuscript Gate',
      status: isUserApproved
        ? 'completed'
        : allChaptersApproved ||
          (executionState.status === 'AWAITING_USER_APPROVAL' && allChaptersHaveProse)
        ? 'current'
        : 'upcoming',
      targetSection: 'novel',
    },
  ];

  const assemblyReport = buildCompleteNovelAssemblyReport(project);

  return {
    processId: 'PROCESS_01_NOVEL_CREATION',
    title: 'Process 01 — Novel Creation',
    pipelineLabel: 'Story Input → Full Story Blueprint → Chapter-by-Chapter Approval → Final Novel Assembly',
    activeStep,
    steps,
    hasStoryInput,
    storyBlueprintStatus,
    blueprintApproved,
    architectureApproved,
    outlineApproved,
    chaptersTotal,
    chaptersApproved,
    partsTotal,
    partsApproved,
    totalWordCount,
    totalCharCount,
    approvalStatus,
    isUserApproved,
    approvedAt: project.complete_novel_review.approved_at,
    approvedVersionId: project.complete_novel_review.approved_version_id ?? null,
    progressPercent,
    canApproveNovel: assemblyReport.canApproveFinalNovel || allChaptersApproved,
    unresolvedIssuesCount,
    executionState,
  };
}

export function deriveProcess02State(project: NovelProject): Process02DerivedState {
  const arch = normalizeTwoStageProcessRecord(project.process_architecture, project);
  const executionState = getProcessExecutionState(project, 'process_02');
  const validation = validateApprovedNovelSnapshotForProcess02Sync(project);
  const entryGateUnlocked = validation.valid;
  const snapshot = validation.valid ? validation.snapshot : arch.process_02_source_snapshot;
  const approvedChaptersUnlockedCount = snapshot?.chapters.length ?? 0;
  const chapterCinematicJobs = project.chapter_cinematic_jobs ?? [];

  const selectedChapterId =
    executionState.selected_chapter_id?.trim() ||
    executionState.checkpoint?.selected_chapter_id?.trim() ||
    null;
  const selectedSnapshotChapter = selectedChapterId
    ? snapshot?.chapters.find((c) => c.chapter_id === selectedChapterId) ?? null
    : null;
  const selectedChapterNumber =
    executionState.selected_chapter_number ??
    executionState.checkpoint?.selected_chapter_number ??
    selectedSnapshotChapter?.chapter_number ??
    null;
  const selectedChapterTitle =
    executionState.selected_chapter_title ??
    executionState.checkpoint?.selected_chapter_title ??
    selectedSnapshotChapter?.title ??
    null;

  const approvedOnlySnapshotDigest =
    project.complete_novel_review.approval_status === 'approved'
      ? computeProjectCurrentNovelDigest(project)
      : buildApprovedChaptersOnlySnapshot(project, 'process_01_approval')?.content_digest ?? '';
  const isSnapshotOutdatedVsProcess01 = Boolean(
    snapshot &&
      snapshot.source_mode === 'process_01_approval' &&
      ((project.complete_novel_review.approval_status === 'approved' &&
        project.complete_novel_review.approved_version_id &&
        snapshot.version_id !== project.complete_novel_review.approved_version_id) ||
        (approvedOnlySnapshotDigest &&
          snapshot.content_digest &&
          approvedOnlySnapshotDigest !== snapshot.content_digest &&
          project.complete_novel_review.approval_status !== 'approved'))
  );

  const scopedScenes = selectedChapterId
    ? project.scenes.filter((s) => s.source_chapter_id === selectedChapterId)
    : project.scenes;
  const scopedSceneIds = new Set(scopedScenes.map((s) => s.scene_id));
  const scopedShots = selectedChapterId
    ? project.shots.filter((sh) => scopedSceneIds.has(sh.scene_id))
    : project.shots;

  const scenesTotal = scopedScenes.length;
  const scenesApproved = scopedScenes.filter(
    (s) => s.approval_status === 'approved'
  ).length;
  const shotsTotal = scopedShots.length;
  const shotsApproved = scopedShots.filter(
    (sh) => sh.approval_status === 'approved'
  ).length;
  const shotsWithCompleteThreeBoxes = scopedShots.filter(
    (sh) =>
      sh.first_frame_prompt.trim().length > 0 &&
      sh.last_frame_prompt.trim().length > 0 &&
      sh.motion_prompt.trim().length > 0
  ).length;

  const finalOutputReady =
    entryGateUnlocked && isFinalOutputAvailable(project, selectedChapterId);

  let activeStep: Process02StepId = 'approved_novel';
  if (finalOutputReady) {
    activeStep = 'final_output';
  } else if (entryGateUnlocked) {
    activeStep = 'cinematic_dashboard';
  }

  let progressPercent = executionState.progress_percent;
  if (executionState.status === 'IDLE') {
    progressPercent = 0;
    if (entryGateUnlocked) progressPercent = 15;
    if (scenesTotal > 0) progressPercent = 35;
    if (shotsTotal > 0) progressPercent = 55;
    if (finalOutputReady) progressPercent = 100;
  } else if (finalOutputReady) {
    progressPercent = 100;
  }

  const steps: ProcessStepSummary<Process02StepId>[] = [
    {
      stepId: 'approved_novel',
      stepNumber: '01',
      label: 'Approved Novel',
      sublabel: snapshot
        ? `${snapshot.chapters_count} Ch · ${snapshot.version_id || 'Approved'} (${snapshot.source_mode === 'standalone_approved_import' ? 'Standalone' : 'From P1'})`
        : 'Awaiting Approved Novel',
      status: entryGateUnlocked ? 'completed' : 'current',
      targetSection: 'cinematic_dashboard',
    },
    {
      stepId: 'cinematic_dashboard',
      stepNumber: '02',
      label: 'Select Chapter & Generate',
      sublabel:
        executionState.status === 'RUNNING'
          ? `Running (${executionState.progress_percent}%)`
          : executionState.status === 'PAUSED'
          ? 'Paused Checkpoint Saved'
          : selectedChapterNumber
          ? `Chapter ${selectedChapterNumber} · Screenplay & 3-Box Shots`
          : 'Select 1 Chapter · Screenplay · 3-Box Shots',
      status: !entryGateUnlocked
        ? 'locked'
        : finalOutputReady
        ? 'completed'
        : 'current',
      targetSection: 'cinematic_dashboard',
    },
    {
      stepId: 'final_output',
      stepNumber: '03',
      label: 'Final Output',
      sublabel: finalOutputReady
        ? `${selectedChapterNumber ? `Ch ${selectedChapterNumber} · ` : ''}${shotsTotal} Shots × 3 Prompt Boxes`
        : 'Available after Stage 16',
      status: !entryGateUnlocked
        ? 'locked'
        : finalOutputReady
        ? 'completed'
        : executionState.status === 'RUNNING' || executionState.status === 'PAUSED'
        ? 'current'
        : 'upcoming',
      targetSection: 'export',
    },
  ];

  return {
    processId: 'PROCESS_02_CINEMATIC_PRODUCTION',
    title: 'Process 02 — Cinematic Production',
    pipelineLabel: 'Approved Chapter(s) → Select One Chapter → Screenplay & Shots → Final Output',
    activeStep,
    steps,
    entryGateUnlocked,
    approvedChaptersUnlockedCount,
    chapterCinematicJobs,
    sourceMode: arch.process_02_entry_mode,
    approvedNovelSnapshot: snapshot,
    isSnapshotOutdatedVsProcess01,
    selectedChapterId,
    selectedChapterNumber,
    selectedChapterTitle,
    screenplayStatus: project.workflow.screenplay_approval_status || 'not_required',
    scenesTotal,
    scenesApproved,
    shotsTotal,
    shotsApproved,
    promptBoxesPerShot: 3,
    totalPromptBoxesCount: shotsTotal * 3,
    shotsWithCompleteThreeBoxes,
    finalOutputReady,
    progressPercent,
    executionState,
  };
}

export function getProcessDomainForSection(
  section: DashboardTargetSection
): 'overview' | 'process_01' | 'process_02' | 'shared' {
  if (section === 'dashboard') return 'overview';
  if (
    section === 'new_story' ||
    section === 'story_outline' ||
    section === 'story_blueprint' ||
    section === 'novel_dashboard' ||
    section === 'architect' ||
    section === 'novel' ||
    section === 'bible'
  ) {
    return 'process_01';
  }
  if (
    section === 'cinematic_dashboard' ||
    section === 'screenplay' ||
    section === 'scenes' ||
    section === 'shots' ||
    section === 'export'
  ) {
    return 'process_02';
  }
  return 'shared';
}


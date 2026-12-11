import assert from 'node:assert/strict';
import test from 'node:test';
import {
  approveCompleteNovelTransaction,
  createEmptyProject,
  normalizeProject,
  rejectCompleteNovelTransaction,
} from './studioEngine';
import {
  DEFERRED_PHASE_2_CAPABILITIES,
  deriveProcess01State,
  deriveProcess02State,
  extractThreePromptBoxes,
  getProcessDomainForSection,
  importStandaloneApprovedNovelIntoProject,
  isFinalOutputAvailable,
  normalizeTwoStageProcessRecord,
  syncProcess01ApprovalSnapshotToProcess02,
  computeLegacyNovelChaptersDigest,
  computeNovelChaptersDigest,
  validateApprovedNovelSnapshotForProcess02,
} from './twoStageProcess';
import type { ChapterRecord, PartRecord, SceneRecord, ShotRecord } from './types';

function makeApprovedPart(partNumber = 1, text = 'မိုးသည်းထန်သော ညတစ်ညတွင် ဇာတ်လမ်းစတင်သည်။'): PartRecord {
  return {
    part_id: `P_${partNumber}`,
    part_number: partNumber,
    title: `Part ${partNumber}`,
    narrative_objective: 'Advance scene',
    version_id: `V_${partNumber}`,
    version_number: 1,
    status: 'approved',
    approval_status: 'approved',
    novel_text: text,
    opening_state: 'Opening',
    ending_state: 'Ending',
    part_summary: 'Summary text',
    estimated_length: '500 chars',
    continuity_report: { status: 'passed', checked_at: null, issues: [] },
    quality_report: {
      score: 90,
      status: 'evaluated',
      overall_result: 'Passed',
      strengths: ['Clarity'],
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
    approved_at: '2026-11-20T00:00:00.000Z',
    versions: [],
  };
}

function makeApprovedChapter(num: number): ChapterRecord {
  const part = makeApprovedPart(1);
  const approvedVersionId = `CHVER_${num}_001`;
  return {
    chapter_id: `CH_00${num}`,
    chapter_number: num,
    title: `Chapter ${num}`,
    objective: `Objective ${num}`,
    status: 'completed',
    approval_status: 'approved',
    parts: [part],
    chapter_summary: `Chapter ${num} summary`,
    chapter_ending: `Chapter ${num} ending`,
    approved_version_id: approvedVersionId,
    approved_version_number: 1,
    explicitly_approved_by_user: true,
    approved_at: '2026-11-20T00:00:00.000Z',
    versions: [{
      version_id: approvedVersionId,
      version_number: 1,
      created_at: '2026-11-20T00:00:00.000Z',
      source: 'generated',
      revision_reason: null,
      blueprint_version_number: null,
      status: 'APPROVED',
      title: `Chapter ${num}`,
      compiled_prose: part.novel_text,
      chapter_summary: `Chapter ${num} summary`,
      chapter_ending: `Chapter ${num} ending`,
      word_count: part.novel_text.trim().split(/\s+/).length,
      char_count: part.novel_text.length,
      continuity_report: part.continuity_report,
      quality_report: part.quality_report,
      memory_update_proposal: part.memory_update_proposal,
      chunks: [],
    }],
  };
}

function makeSampleShot(id = 'SH_001'): ShotRecord {
  return {
    shot_id: id,
    scene_id: 'SC_001',
    shot_number: 1,
    shot_duration: '4s',
    shot_type: 'Medium Close-Up',
    camera_angle: 'Eye-level',
    lens: '35mm Anamorphic',
    camera_movement: 'Slow dolly push-in',
    composition: 'Rule of thirds, rain bokeh behind subject',
    lighting: 'Warm tungsten lantern vs cool blue rain',
    color_palette: 'Deep black, metallic gold, slate blue',
    environment: '1998 Yangon cobblestone alley in monsoon rain',
    character_position: 'Center-left holding leather briefcase',
    character_action: 'Turns toward shadowy archway',
    facial_expression: 'Alert and guarded',
    dialogue: 'သူတို့ ဒီည ရောက်လာလိမ့်မယ်။',
    voice_direction: 'Whispered, tense Burmese tone',
    sound_effects: 'Heavy rain droplets, distant footsteps',
    ambient_sound: 'Monsoon wind and night crickets',
    background_music: 'Low noir cello drone',
    negative_prompt: 'blurry, distorted face, extra limbs, watermark',
    continuity_notes: 'Trench coat collar damp on right shoulder',
    first_frame_prompt: 'Cinematic still of detective in dark coat under golden streetlamp',
    last_frame_prompt: 'Detective turns profile toward archway as rain streaks past lens',
    motion_prompt: '0-2s subtle turn of head; 2-4s slow dolly in as rain intensifies',
    source_tag: 'USER INPUT',
    approval_status: 'approved',
    updated_at: '2026-11-20T00:00:00.000Z',
  };
}

test('empty project initializes independent two-stage defaults and derives locked Process 02 state', () => {
  const project = createEmptyProject('P_INIT', 'Two Stage Init');
  assert.ok(project.process_architecture);
  assert.equal(project.process_architecture.process_01_status, 'in_progress');
  assert.equal(project.process_architecture.process_02_source_snapshot, null);

  const p1 = deriveProcess01State(project);
  const p2 = deriveProcess02State(project);

  assert.equal(p1.steps.length, 4);
  assert.equal(p1.isUserApproved, false);
  assert.equal(p2.steps.length, 3);
  assert.equal(p2.entryGateUnlocked, false);
  assert.equal(p2.promptBoxesPerShot, 3);
  assert.ok(DEFERRED_PHASE_2_CAPABILITIES.length >= 4);
});

test('Process 01 approval locks immutable snapshot and subsequent Process 01 rejection preserves Process 02 snapshot independence', async () => {
  let project = createEmptyProject('P_INDEP', 'Yangon Nocturne');
  project.story_input.raw_idea = 'Mystery in 1998 Yangon';
  project.workflow.architecture_approved = true;
  project.workflow.outline_approved = true;
  project.chapters = [makeApprovedChapter(1), makeApprovedChapter(2)];
  project.chapter_outline = project.chapters.map((c) => ({
    chapter_id: c.chapter_id,
    chapter_number: c.chapter_number,
    title: c.title,
    objective: c.objective,
    key_turning_point: 'Discovery',
    estimated_parts_count: 1,
    planned_parts: [],
    status: 'completed',
    approval_status: 'approved',
  }));

  project = approveCompleteNovelTransaction(project, 'Ready for film adaptation');
  assert.equal(project.process_architecture?.process_01_status, 'user_approved');
  assert.ok(project.process_architecture?.process_02_source_snapshot);
  assert.equal(project.process_architecture?.process_02_source_snapshot?.chapters_count, 2);
  assert.equal(deriveProcess02State(project).entryGateUnlocked, true);

  const lockedSnapshotId = project.process_architecture?.process_02_source_snapshot?.snapshot_id;

  // Rejecting in Process 01 (e.g. requesting draft polish) must NOT destroy Process 02's locked snapshot
  project = rejectCompleteNovelTransaction(project, 'Polish dialogue in chapter 1');
  assert.equal(project.process_architecture?.process_01_status, 'needs_revision');
  assert.equal(
    project.process_architecture?.process_02_source_snapshot?.snapshot_id,
    lockedSnapshotId
  );
  assert.equal(deriveProcess02State(project).entryGateUnlocked, false);
  assert.equal((await validateApprovedNovelSnapshotForProcess02(project)).valid, false);
});

test('importStandaloneApprovedNovelIntoProject unlocks Process 02 independently without touching Process 01 chapters', () => {
  const project = createEmptyProject('P_STANDALONE', 'Draft Story');
  project.story_input.raw_idea = 'Early unfinished Process 01 idea';

  const updated = importStandaloneApprovedNovelIntoProject(project, {
    novelTitle: 'The Golden Pagoda File',
    genreText: 'Mystery, Neo-Noir',
    manuscriptText:
      'Chapter one prose block about the rainy station.\n\nChapter two prose block about the hidden diary.',
    approvalNotes: 'Imported independently for Process 02',
  });

  // Process 01 remains untouched
  assert.equal(updated.chapters.length, 0);
  assert.equal(updated.story_input.raw_idea, 'Early unfinished Process 01 idea');
  assert.equal(updated.process_architecture?.process_01_status, 'in_progress');

  // Process 02 is unlocked with standalone snapshot
  const p2 = deriveProcess02State(updated);
  assert.equal(p2.entryGateUnlocked, true);
  assert.equal(p2.sourceMode, 'standalone_import');
  assert.equal(p2.approvedNovelSnapshot?.novel_title, 'The Golden Pagoda File');
  assert.equal(p2.approvedNovelSnapshot?.chapters_count, 2);
});

test('syncProcess01ApprovalSnapshotToProcess02 throws before Process 01 approval and syncs cleanly after approval', () => {
  let project = createEmptyProject('P_SYNC', 'Sync Test');
  assert.throws(() => syncProcess01ApprovalSnapshotToProcess02(project));

  project.chapters = [makeApprovedChapter(1)];
  project = approveCompleteNovelTransaction(project, 'Approved v1');
  project = importStandaloneApprovedNovelIntoProject(project, {
    novelTitle: 'Temporary Standalone',
    manuscriptText: 'Standalone text',
  });
  assert.equal(project.process_architecture?.process_02_entry_mode, 'standalone_import');

  const resynced = syncProcess01ApprovalSnapshotToProcess02(project);
  assert.equal(resynced.process_architecture?.process_02_entry_mode, 'linked_process_01');
  assert.equal(resynced.process_architecture?.process_02_source_snapshot?.novel_title, 'Sync Test');
});

test('extractThreePromptBoxes enforces strictly 3 prompt boxes per shot', () => {
  const shot = makeSampleShot('SH_009');
  const scene: SceneRecord = {
    scene_id: 'SC_001',
    source_chapter_id: 'CH_001',
    source_part_id: 'P_1',
    scene_number: 1,
    scene_title: 'Alleyway Encounter',
    location: 'Yangon Alley',
    interior_or_exterior: 'EXT',
    day_or_night: 'NIGHT',
    characters: ['Kyaw Min'],
    scene_description: 'Rainy confrontation',
    action: 'Detective looks around',
    dialogue: [{ character: 'Kyaw Min', line: 'သူတို့ ဒီည ရောက်လာလိမ့်မယ်။' }],
    emotional_tone: 'Tense',
    approval_status: 'approved',
    created_at: '2026-11-20T00:00:00.000Z',
    updated_at: '2026-11-20T00:00:00.000Z',
  };

  const boxes = extractThreePromptBoxes(shot, scene);
  assert.equal(boxes.length, 3);
  assert.deepEqual(
    boxes.map((b) => b.boxNumber),
    [1, 2, 3]
  );
  assert.equal(boxes[0].boxKey, 'first_frame');
  assert.equal(boxes[1].boxKey, 'last_frame');
  assert.equal(boxes[2].boxKey, 'motion_cinematic');
  assert.ok(boxes[2].content.includes(shot.motion_prompt));
});

test('normalizeProject hydrates legacy projects missing process_architecture and maps route domains cleanly', () => {
  const legacy = createEmptyProject('P_LEGACY', 'Legacy Approved Project') as unknown as Record<
    string,
    unknown
  >;
  delete legacy.process_architecture;

  const hydrated = normalizeProject(legacy);
  assert.ok(hydrated.process_architecture);
  assert.equal(hydrated.process_architecture.process_01_status, 'in_progress');

  assert.equal(getProcessDomainForSection('dashboard'), 'overview');
  assert.equal(getProcessDomainForSection('novel_dashboard'), 'process_01');
  assert.equal(getProcessDomainForSection('novel'), 'process_01');
  assert.equal(getProcessDomainForSection('cinematic_dashboard'), 'process_02');
  assert.equal(getProcessDomainForSection('shots'), 'process_02');
  assert.equal(getProcessDomainForSection('export'), 'process_02');
  assert.equal(getProcessDomainForSection('settings'), 'shared');
});

test('approved individual chapter keeps Process 02 snapshot synced while unapproved Ch2 draft does not falsely flag Ch1 outdated', () => {
  const project = createEmptyProject('P_CH_ISOLATION', 'Chapter Snapshot Isolation');
  project.workflow.architecture_approved = true;
  project.workflow.outline_approved = true;

  const ch1 = makeApprovedChapter(1);
  const ch2Draft: ChapterRecord = {
    chapter_id: 'CH_002',
    chapter_number: 2,
    title: 'Chapter 2 Draft',
    objective: 'Rising action',
    status: 'in_progress',
    approval_status: 'pending_user_approval',
    parts: [
      {
        ...makeApprovedPart(1, 'မတည်ငြိမ်သေးသော အခန်း (၂) မူကြမ်း'),
        approval_status: 'pending_user_approval',
        status: 'generated',
      },
    ],
    chapter_summary: '',
    chapter_ending: '',
    approved_version_id: null,
    approved_at: null,
  };
  project.chapters = [ch1, ch2Draft];
  project.process_architecture = normalizeTwoStageProcessRecord(project.process_architecture, project);

  const p2Initial = deriveProcess02State(project);
  assert.equal(p2Initial.entryGateUnlocked, true);
  assert.equal(p2Initial.approvedNovelSnapshot?.chapters_count, 1);
  assert.equal(p2Initial.isSnapshotOutdatedVsProcess01, false);

  // Re-approving CH_001 with revised prose updates snapshot digest automatically
  ch1.parts[0].novel_text = 'ပြင်ဆင်ပြီးသော အခန်း (၁) ဝတ္ထုစာသားအသစ်။';
  project.process_architecture = normalizeTwoStageProcessRecord(project.process_architecture, project);
  assert.match(
    project.process_architecture.process_02_source_snapshot?.chapters[0]?.compiled_text ?? '',
    /ပြင်ဆင်ပြီးသော/
  );
});

test('isFinalOutputAvailable keeps completed Chapter 1 Final Output available even while Chapter 2 Process 02 is running', () => {
  const project = createEmptyProject('P_CH_JOB_ISO', 'Independent Chapter Output');
  project.chapters = [makeApprovedChapter(1), makeApprovedChapter(2)];
  project.scenes = [
    {
      scene_id: 'SC_001',
      scene_number: 1,
      source_chapter_id: 'CH_001',
      source_part_id: 'P_1',
      scene_title: 'Ch1 Scene',
      location: 'Yangon',
      interior_or_exterior: 'EXT',
      day_or_night: 'NIGHT',
      characters: ['Hero'],
      scene_description: 'Desc',
      action: 'Act',
      dialogue: [],
      emotional_tone: 'Tense',
      approval_status: 'approved',
      created_at: '2026-11-28T00:00:00.000Z',
      updated_at: '2026-11-28T00:00:00.000Z',
    },
  ];
  project.shots = [makeSampleShot('SH_001')];
  project.chapter_cinematic_jobs = [
    {
      cinematic_job_id: 'CJOB_1',
      source_chapter_id: 'CH_001',
      source_chapter_number: 1,
      source_chapter_title: 'Chapter 1',
      approved_chapter_version: 1,
      approved_chapter_version_id: null,
      source_blueprint_version: 1,
      process_02_execution_id: 'P2_1',
      status: 'completed',
      stale_reason: null,
      scene_ids: ['SC_001'],
      shot_ids: ['SH_001'],
      final_output_reference: 'CH_001',
      created_at: '2026-11-28T00:00:00.000Z',
      updated_at: '2026-11-28T00:00:00.000Z',
    },
  ];
  // Simulate Process 02 currently running on CH_002
  project.process_architecture!.process_02_run!.status = 'RUNNING';
  project.process_architecture!.process_02_run!.selected_chapter_id = 'CH_002';

  assert.equal(isFinalOutputAvailable(project, 'CH_001'), true);
});


test('Process 02 approval gate rejects missing, mismatched, rejected, and stale approval snapshots', async () => {
  const empty = createEmptyProject('P_APPROVAL_GATE_EMPTY', 'Approval Gate');
  assert.equal((await validateApprovedNovelSnapshotForProcess02(empty)).valid, false);

  let project = createEmptyProject('P_APPROVAL_GATE_CHAPTER', 'Approval Gate');
  project.chapters = [makeApprovedChapter(1)];
  project.process_architecture = normalizeTwoStageProcessRecord(project.process_architecture, project);
  assert.equal((await validateApprovedNovelSnapshotForProcess02(project)).valid, true);

  const mismatchedProject = structuredClone(project);
  mismatchedProject.process_architecture!.process_02_source_snapshot!.source_project_id = 'OTHER_PROJECT';
  assert.equal((await validateApprovedNovelSnapshotForProcess02(mismatchedProject)).valid, false);

  const mismatchedTransaction = structuredClone(project);
  mismatchedTransaction.process_architecture!.process_02_source_snapshot!.chapters[0].approval_version_id = 'CHVER_WRONG';
  assert.equal((await validateApprovedNovelSnapshotForProcess02(mismatchedTransaction)).valid, false);

  const changedContent = structuredClone(project);
  changedContent.chapters[0].parts[0].novel_text += '\\nUnapproved content mutation.';
  changedContent.process_architecture = normalizeTwoStageProcessRecord(
    changedContent.process_architecture,
    changedContent
  );
  assert.equal((await validateApprovedNovelSnapshotForProcess02(changedContent)).valid, false);

  const rejectedPart = structuredClone(project);
  rejectedPart.chapters[0].parts[0].approval_status = 'rejected';
  assert.equal((await validateApprovedNovelSnapshotForProcess02(rejectedPart)).valid, false);

  const cancelledChapter = structuredClone(project);
  cancelledChapter.chapters[0].chapter_lifecycle_status = 'CANCELLED';
  assert.equal((await validateApprovedNovelSnapshotForProcess02(cancelledChapter)).valid, false);
});

test('Process 02 approval gate rejects Process 01 revision/rejection while retaining the immutable historical snapshot', async () => {
  let project = createEmptyProject('P_APPROVAL_GATE_REJECTED', 'Rejected Approval');
  project.story_input.raw_idea = 'Approved novel later returned for revision';
  project.workflow.architecture_approved = true;
  project.workflow.outline_approved = true;
  project.chapters = [makeApprovedChapter(1)];
  project.chapter_outline = project.chapters.map((chapter) => ({
    chapter_id: chapter.chapter_id,
    chapter_number: chapter.chapter_number,
    title: chapter.title,
    objective: chapter.objective,
    key_turning_point: 'Reveal',
    estimated_parts_count: 1,
    planned_parts: [],
    status: 'completed',
    approval_status: 'approved',
  }));
  project = approveCompleteNovelTransaction(project, 'Initial approval');
  assert.equal((await validateApprovedNovelSnapshotForProcess02(project)).valid, true);
  const historicalSnapshotId = project.process_architecture?.process_02_source_snapshot?.snapshot_id;
  project = rejectCompleteNovelTransaction(project, 'Needs revision');
  assert.equal(project.process_architecture?.process_02_source_snapshot?.snapshot_id, historicalSnapshotId);
  assert.equal((await validateApprovedNovelSnapshotForProcess02(project)).valid, false);
});
test('SHA-01..03: canonical SHA-256 digest is deterministic and binds chapter identity, title and prose', () => {
  const chapters = [{ chapter_id: 'c1', title: ' T ', compiled_text: ' hello ' }];
  assert.equal(
    computeNovelChaptersDigest(chapters),
    'sha256:84e0c844e421b9aab19132357827ab4172f7838d038164bbbd7714f1218f8361'
  );
  assert.notEqual(computeNovelChaptersDigest(chapters), computeNovelChaptersDigest([
    { ...chapters[0], compiled_text: 'hello changed' },
  ]));
  assert.notEqual(computeNovelChaptersDigest(chapters), computeNovelChaptersDigest([
    { ...chapters[0], title: 'Different title' },
  ]));
  assert.notEqual(computeNovelChaptersDigest(chapters), computeNovelChaptersDigest([
    { ...chapters[0], title: 'T' },
  ]), 'Whitespace changes in a title remain part of the approval digest.');
  assert.notEqual(computeNovelChaptersDigest(chapters), computeNovelChaptersDigest([
    { ...chapters[0], compiled_text: 'hello' },
  ]), 'Whitespace changes in prose remain part of the approval digest.');
  assert.notEqual(computeNovelChaptersDigest(chapters), computeNovelChaptersDigest([
    { ...chapters[0], chapter_id: 'c2' },
  ]));
});

test('SHA-04: a valid legacy FNV snapshot is accepted and returned with a SHA-256 migration digest', async () => {
  const project = createEmptyProject('P_LEGACY_SHA_MIGRATION', 'Legacy Snapshot');
  project.chapters = [makeApprovedChapter(1)];
  project.process_architecture = normalizeTwoStageProcessRecord(project.process_architecture, project);
  const snapshot = project.process_architecture!.process_02_source_snapshot!;
  snapshot.content_digest = computeLegacyNovelChaptersDigest(snapshot.chapters);
  const result = await validateApprovedNovelSnapshotForProcess02(project);
  assert.equal(result.valid, true);
  if (result.valid) assert.match(result.snapshot.content_digest ?? '', /^sha256:[a-f0-9]{64}$/);
});

test('SHA-05: a legacy digest that matches tampered snapshot bytes cannot bypass live approved-content comparison', async () => {
  const project = createEmptyProject('P_LEGACY_SHA_TAMPER', 'Legacy Snapshot Tamper');
  project.chapters = [makeApprovedChapter(1)];
  project.process_architecture = normalizeTwoStageProcessRecord(project.process_architecture, project);
  const snapshot = project.process_architecture!.process_02_source_snapshot!;
  snapshot.chapters[0].compiled_text += ' changed after approval';
  snapshot.content_digest = computeLegacyNovelChaptersDigest(snapshot.chapters);
  const result = await validateApprovedNovelSnapshotForProcess02(project);
  assert.equal(result.valid, false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateId,
  applyPartDraft,
  approveChapterTransaction,
  approveCompleteNovelTransaction,
  approvePartTransaction,
  approveStoryArchitecture,
  areAllChaptersApproved,
  buildFlowAllShotsExport,
  buildNovelExport,
  canApproveCompleteNovel,
  canConvertChapterToScreenplay,
  canGeneratePart,
  createBlankScene,
  createBlankShot,
  createCompleteSampleStudioProject,
  createEmptyProject,
  formatFlowShotText,
  getDisplayApprovalStatus,
  rejectChapterTransaction,
  rejectCompleteNovelTransaction,
  rejectPartTransaction,
  rejectStoryArchitecture,
} from './studioEngine';
import {
  buildMockStoryArchitecture,
  convertMockChapterToScenes,
  generateMockNovelPartWithValidation,
  generateMockShotsForScene,
  generateMockStoryConcept,
  generateMockStoryIdeas,
  interpretMockStoryInput,
} from './mockAiEngine';
import type { PartPayload } from './studioEngine';
import type { NovelProject } from './types';

function seedArchitectProject(): NovelProject {
  const project = createEmptyProject('PROJECT_TEST', 'မိုးနှောင်းရွာသော ရန်ကုန်ည');
  project.project.genre = ['Mystery', 'Drama'];
  project.story_bible = {
    status: 'draft',
    premise: '၁၉၉၈ ရန်ကုန်မြို့တွင် ပျောက်ဆုံးနေသော ၁၉၇၂ ဖလင်လိပ်ကို ရှာဖွေသည့် ဇာတ်လမ်း။',
    theme: ['အမှန်တရား'],
    tone: 'Noir literary',
    point_of_view: 'Third-person limited',
    writing_style: 'မြန်မာစာပေရသ',
    central_conflict: 'ဖလင်လိပ်ဖျက်ဆီးလိုသူများနှင့် အမှန်တရားရှာသူများ၏ ပဋိပက္ခ',
    beginning_arc: 'ဖလင်လိပ်တွေ့ရှိခြင်း',
    development_arc: 'သဲလွန်စရှာဖွေခြင်း',
    climax_arc: 'ရုံဟောင်းတွင် ရင်ဆိုင်ခြင်း',
    planned_ending: 'အမှန်တရားပေါ်ပေါက်ခြင်း',
    major_revelations: ['စက်ခန်းမှူး၏ လျှို့ဝှက်ချက်'],
    confirmed_facts: [],
    approved_at: null,
  };
  project.characters = [
    {
      character_id: 'CHAR_001',
      character_name: 'ကိုသက်နိုင်',
      identity: {
        age: '34',
        role: 'Protagonist',
        appearance: 'မျက်မှန်တပ်ထားသော ဖလင်ပြုပြင်သူ',
        personality: 'စူးစမ်းလိုစိတ်ပြင်းထန်ပြီး တည်ငြိမ်သူ',
        backstory: 'ရုပ်ရှင်ဟောင်းများကို ချစ်မြတ်နိုးသူ',
        speech_pattern: 'တည်ငြိမ်ပြတ်သားစွာ ပြောဆိုတတ်သူ',
        arc_goal: 'ဖလင်လိပ်၏ အမှန်တရားကို ဖော်ထုတ်ရန်',
      },
      current_state: {
        location_id: 'LOC_001',
        location_name: 'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်',
        physical_condition: 'ကျန်းမာ',
        emotional_condition: 'သိလိုစိတ်ပြင်းပြ',
        knowledge: ['ဖလင်လိပ် ၁၉၇၂ ခုနှစ်က ဖြစ်သည်'],
        relationships: [],
        possessions: ['မှန်ဘီလူး'],
        clothing: 'မိုးကာအင်္ကျီအညို',
      },
      state_history: [],
    },
  ];
  project.world = {
    status: 'draft',
    era_and_geography: '၁၉၉၈ ရန်ကုန်မြို့',
    social_context: 'မိုးရာသီ မြို့ပြပတ်ဝန်းကျင်',
    rules: [
      {
        rule_id: 'RULE_001',
        title: 'ခေတ်ကာလနည်းပညာ',
        description: '၁၉၉၈ ခုနှစ်ဖြစ်သဖြင့် စမတ်ဖုန်းနှင့် မြန်နှုန်းမြင့်အင်တာနက် မရှိသေးပါ။',
        scope: 'technology',
      },
    ],
    locations: [
      {
        location_id: 'LOC_001',
        name: 'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်',
        atmosphere: 'စာရွက်ဟောင်းနံ့နှင့် မိုးသံ',
        visual_details: 'သစ်သားစင်ဟောင်းများနှင့် မီးသီးဝါ',
        story_significance: 'ဖလင်လိပ်တွေ့ရှိရာနေရာ',
      },
    ],
    important_objects: [],
  };
  project.chapter_outline = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'မိုးစက်ကြားက ဖလင်ဘူးဟောင်း',
      objective: 'ကိုသက်နိုင် ဖလင်လိပ်ကို တွေ့ရှိပြီး ထူးခြားချက်ကို သိရှိခြင်း',
      key_turning_point: 'ဖလင်ပေါ်က မှတ်တမ်းစာသား',
      estimated_parts_count: 2,
      planned_parts: [
        {
          part_number: 1,
          title: 'စာအုပ်ဆိုင်ထဲက ရှာဖွေတွေ့ရှိမှု',
          narrative_objective: 'ကိုသက်နိုင် စာအုပ်ဆိုင်သို့ ရောက်ပြီး ဖလင်ဘူးကို တွေ့ခြင်း',
          expected_characters: ['ကိုသက်နိုင်'],
          location_id: 'LOC_001',
        },
        {
          part_number: 2,
          title: 'မီးရောင်အောက်က ပထမဆုံး ပုံရိပ်',
          narrative_objective: 'အလုပ်ခန်းတွင် ဖလင်ကို စစ်ဆေးကြည့်ခြင်း',
          expected_characters: ['ကိုသက်နိုင်'],
          location_id: 'LOC_001',
        },
      ],
      status: 'not_started',
      approval_status: 'not_required',
    },
    {
      chapter_id: 'CH_002',
      chapter_number: 2,
      title: 'ဆိပ်ကမ်းနံနက်ခင်း',
      objective: 'မေသူဇာနှင့် တွေ့ဆုံခြင်း',
      key_turning_point: 'ပထမဆုံး သတိပေးခံရခြင်း',
      estimated_parts_count: 1,
      planned_parts: [
        {
          part_number: 1,
          title: 'သတင်းစာတိုက်ရှေ့',
          narrative_objective: 'မေသူဇာနှင့် စကားပြောခြင်း',
          expected_characters: ['ကိုသက်နိုင်'],
          location_id: 'LOC_001',
        },
      ],
      status: 'not_started',
      approval_status: 'not_required',
    },
  ];
  return project;
}

function makePartPayload(partNumber: number, hasCritical = false): PartPayload {
  return {
    part_number: partNumber,
    title: `အပိုင်း ${partNumber}`,
    narrative_objective: 'ဇာတ်လမ်းဆက်လက်တိုးတက်ခြင်း',
    estimated_length: '800 words',
    novel_text: `အပိုင်း ${partNumber} ၏ မြန်မာဝတ္ထုစာသား အပြည့်အစုံ ဖြစ်ပါသည်။ မိုးစက်များ ကျဆင်းနေသည်။`,
    opening_state: 'ကိုသက်နိုင် စာအုပ်ဆိုင်ထဲတွင် ရှိနေသည်။',
    ending_state: `ကိုသက်နိုင်သည် အပိုင်း ${partNumber} အဆုံးတွင် ဖလင်ဘူးကို ကိုင်ထားသည်။`,
    part_summary: `အပိုင်း ${partNumber} တွင် ကိုသက်နိုင်သည် ဖလင်ဘူးကို တွေ့ရှိခဲ့သည်။`,
    continuity_report: {
      status: hasCritical ? 'blocked_critical' : 'passed',
      checked_at: null,
      issues: hasCritical
        ? [
            {
              issue_id: 'CONT_001',
              severity: 'CRITICAL',
              category: 'Timeline/Tech',
              description: '၁၉၉၈ ခုနှစ်တွင် စမတ်ဖုန်း သုံးစွဲထားသည်။',
              suggested_fix: 'စမတ်ဖုန်းအစား ကြိုးဖုန်းဟု ပြင်ဆင်ပါ။',
              resolved: false,
            },
          ]
        : [],
    },
    quality_report: {
      score: 88,
      status: 'evaluated',
      overall_result: 'GOOD',
      strengths: ['မြန်မာစာသား သဘာဝကျခြင်း'],
      weaknesses: [],
      required_corrections: [],
      optional_improvements: [],
    },
    memory_update_proposal: {
      new_facts: [`အပိုင်း ${partNumber} မှ အတည်ပြုချက်အသစ်`],
      character_changes: [
        {
          character_id: 'CHAR_001',
          character_name: 'ကိုသက်နိုင်',
          location_id: 'LOC_001',
          location_name: 'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်',
          physical_condition: 'မိုးစိုနေသည်',
          emotional_condition: 'စိတ်လှုပ်ရှား',
          new_knowledge: [`အပိုင်း ${partNumber} သဲလွန်စ`],
          new_possessions: [`၁၉၇၂ ဖလင်လိပ်_${partNumber}`],
          removed_possessions: [],
          clothing: null,
          relationship_updates: [],
          visual_change_note: 'မိုးကာအင်္ကျီ စိုစွတ်နေသည်',
        },
      ],
      timeline_events: [
        {
          event_id: '',
          event_description: `အပိုင်း ${partNumber} ဖြစ်ရပ်`,
          story_time: '၁၉၉၈ အောက်တိုဘာ ညနေ ၅ နာရီ',
          location_id: 'LOC_001',
          involved_characters: ['CHAR_001'],
          chapter_id: 'CH_001',
          part_id: null,
          event_status: 'proposed',
        },
      ],
      plot_thread_changes: [
        {
          action: 'introduce',
          thread_id: null,
          title: `ပဟေဠိ_${partNumber}`,
          description: 'ဖလင်လိပ်ပေါ်က အမည်',
          planned_resolution: 'အခန်း ၄ တွင် ဖြေရှင်းမည်',
        },
      ],
      location_changes: [],
      object_changes: [],
    },
  };
}

test('allocateId generates stable, never-reused IDs', () => {
  const project = createEmptyProject();
  assert.equal(allocateId(project, 'VER'), 'VER_001');
  assert.equal(allocateId(project, 'VER'), 'VER_002');
  assert.equal(allocateId(project, 'FACT'), 'FACT_001');
});

test('canGeneratePart requires an approved Story Blueprint canon before unlocking writing', () => {
  const project = seedArchitectProject();
  const emptyProj = createEmptyProject('EMPTY_NO_BIBLE');
  assert.equal(canGeneratePart(emptyProj, 'CH_001', 1).allowed, false);

  const gateBefore = canGeneratePart(
    {
      ...project,
      chapters: [
        {
          chapter_id: 'CH_001',
          chapter_number: 1,
          title: 'Ch 1',
          objective: 'Obj',
          status: 'not_started',
          approval_status: 'not_required',
          parts: [],
          chapter_summary: '',
          chapter_ending: '',
          approved_version_id: null,
          approved_at: null,
        },
      ],
    },
    'CH_001',
    1
  );
  assert.equal(gateBefore.allowed, false);

  const approved = approveStoryArchitecture(project, 'all');
  assert.equal(canGeneratePart(approved, 'CH_001', 1).allowed, true);
});

test('screenplay conversion unlocks independently per approved chapter and locks unapproved chapters', () => {
  const sample = createCompleteSampleStudioProject('PROJECT_SAMP');
  assert.equal(areAllChaptersApproved(sample), true);
  assert.equal(canConvertChapterToScreenplay(sample, 'CH_001').allowed, true);
  assert.equal(canConvertChapterToScreenplay(sample, 'CH_002').allowed, true);
  assert.equal(canConvertChapterToScreenplay(sample, '').allowed, false);
  assert.equal(canConvertChapterToScreenplay(sample, 'CH_NONEXISTENT').allowed, false);

  // If Chapter 2 becomes pending_user_approval, Chapter 1 remains independently unlocked for Process 02 while Chapter 2 is blocked!
  const partial = structuredClone(sample);
  partial.chapters[1].approval_status = 'pending_user_approval';
  partial.chapters[1].chapter_lifecycle_status = 'REVIEW_REQUIRED';
  assert.equal(areAllChaptersApproved(partial), false);
  assert.equal(canApproveCompleteNovel(partial).allowed, false);
  assert.equal(canConvertChapterToScreenplay(partial, 'CH_001').allowed, true);
  assert.equal(canConvertChapterToScreenplay(partial, 'CH_002').allowed, false);

  // Rejecting Complete Novel Review keeps already-approved chapters accessible in Process 02
  const unreviewedNovel = rejectCompleteNovelTransaction(sample, 'Needs final polish');
  assert.equal(canConvertChapterToScreenplay(unreviewedNovel, 'CH_001').allowed, true);

  const reApprovedNovel = approveCompleteNovelTransaction(unreviewedNovel, 'Final approved');
  assert.equal(canConvertChapterToScreenplay(reApprovedNovel, 'CH_001').allowed, true);
});

test('pending part locks next part and critical continuity issue blocks approval', () => {
  const ready = approveStoryArchitecture(seedArchitectProject(), 'all');
  const withCritical = applyPartDraft(ready, 'CH_001', makePartPayload(1, true), 'generated');
  const part1 = withCritical.chapters[0].parts[0];

  assert.equal(part1.approval_status, 'needs_revision');
  assert.throws(() => approvePartTransaction(withCritical, 'CH_001', part1.part_id));
  assert.equal(canGeneratePart(withCritical, 'CH_001', 2).allowed, false);

  const revised = applyPartDraft(
    withCritical,
    'CH_001',
    makePartPayload(1, false),
    'revised',
    'Fixed smartphone anachronism'
  );
  assert.equal(revised.chapters[0].parts[0].versions.length, 2);
});

test('approving part commits memory atomically and preserves character state history', () => {
  const ready = approveStoryArchitecture(seedArchitectProject(), 'all');
  const baseMemoryCount = ready.story_memory.permanent_facts.length;
  const draft = applyPartDraft(ready, 'CH_001', makePartPayload(1, false), 'generated');
  assert.equal(draft.story_memory.permanent_facts.length, baseMemoryCount);

  const approved = approvePartTransaction(draft, 'CH_001', draft.chapters[0].parts[0].part_id);
  assert.equal(approved.story_memory.permanent_facts.length, baseMemoryCount + 1);
  assert.equal(approved.story_memory.character_states[0].state_history.length, 1);
});

test('rejected draft does not commit memory and export includes only approved content', () => {
  const ready = approveStoryArchitecture(seedArchitectProject(), 'all');
  const baseMemoryCount = ready.story_memory.permanent_facts.length;

  const draft1 = applyPartDraft(ready, 'CH_001', makePartPayload(1, false), 'generated');
  const rejected = rejectPartTransaction(
    draft1,
    'CH_001',
    draft1.chapters[0].parts[0].part_id,
    'Tone mismatch'
  );
  assert.equal(rejected.story_memory.permanent_facts.length, baseMemoryCount);

  const draft1b = applyPartDraft(rejected, 'CH_001', makePartPayload(1, false), 'generated');
  const app1 = approvePartTransaction(draft1b, 'CH_001', draft1b.chapters[0].parts[0].part_id);
  const draft2 = applyPartDraft(app1, 'CH_001', makePartPayload(2, false), 'generated');
  const app2 = approvePartTransaction(draft2, 'CH_001', draft2.chapters[0].parts[1].part_id);
  const ch1Approved = approveChapterTransaction(app2, 'CH_001');

  const mdExport = buildNovelExport(ch1Approved, 'markdown');
  assert.equal(mdExport.approvedPartsCount, 2);
  assert.equal(mdExport.approvedChaptersCount, 1);
});

test('Flow AI shot export formats all 9 required prompt & audio blocks cleanly', () => {
  const sample = createCompleteSampleStudioProject();
  assert.equal(sample.scenes.length, 2);
  assert.equal(sample.shots.length, 3);

  const blankScene = createBlankScene(sample, 'CH_001');
  const blankShot = createBlankShot(sample, blankScene.scene_id);
  assert.ok(blankScene.scene_id.startsWith('SCENE_'));
  assert.ok(blankShot.shot_id.startsWith('SHOT_'));

  const formatted = formatFlowShotText(sample.shots[0], sample.scenes[0]);
  assert.ok(formatted.includes('1. FIRST FRAME IMAGE PROMPT:'));
  assert.ok(formatted.includes('2. LAST FRAME IMAGE PROMPT:'));
  assert.ok(formatted.includes('3. MOTION PROMPT:'));
  assert.ok(formatted.includes('4. DIALOGUE:'));
  assert.ok(formatted.includes('5. VOICE DIRECTION:'));
  assert.ok(formatted.includes('6. SOUND EFFECTS:'));
  assert.ok(formatted.includes('7. AMBIENT AUDIO:'));
  assert.ok(formatted.includes('8. BACKGROUND MUSIC:'));
  assert.ok(formatted.includes('9. NEGATIVE PROMPT:'));
  assert.ok(formatted.includes('I. SHOT TRANSITION & CONTINUITY:'));
  assert.ok(formatted.includes('SHOT TRANSITION & CONTINUITY'));

  const txtAll = buildFlowAllShotsExport(sample, 'txt');
  assert.equal(txtAll.totalShots, 3);
  assert.ok(txtAll.content.includes('SHOT_001'));
  assert.ok(txtAll.content.includes('SHOT_003'));

  const jsonAll = buildFlowAllShotsExport(sample, 'json');
  assert.equal(jsonAll.totalShots, 3);
  const parsed = JSON.parse(jsonAll.content) as { shots: unknown[] };
  assert.equal(parsed.shots.length, 3);

  // Chapter-scoped Flow AI export isolates only shots belonging to selected chapter
  const multiChSample = structuredClone(sample);
  const ch2Scene = createBlankScene(multiChSample, 'CH_002');
  ch2Scene.scene_id = 'SCENE_CH2';
  const ch2Shot = createBlankShot(multiChSample, 'SCENE_CH2');
  ch2Shot.shot_id = 'SHOT_CH2_001';
  ch2Shot.first_frame_prompt = 'Chapter 2 first frame';
  ch2Shot.last_frame_prompt = 'Chapter 2 last frame';
  ch2Shot.motion_prompt = 'Chapter 2 motion';
  multiChSample.scenes.push(ch2Scene);
  multiChSample.shots.push(ch2Shot);

  const jsonCh1 = buildFlowAllShotsExport(multiChSample, 'json', 'CH_001');
  assert.equal(jsonCh1.totalShots, 3);
  const parsedCh1 = JSON.parse(jsonCh1.content) as {
    selected_chapter_id: string | null;
    scenes: Array<{ scene_id: string; source_chapter_id: string }>;
    shots: Array<{ scene_id: string }>;
  };
  assert.equal(parsedCh1.selected_chapter_id, 'CH_001');
  assert.ok(parsedCh1.scenes.every((sc) => sc.source_chapter_id === 'CH_001'));
  const ch1SceneIds = new Set(parsedCh1.scenes.map((sc) => sc.scene_id));
  assert.equal(parsedCh1.shots.length, 3);
  assert.ok(parsedCh1.shots.every((s) => ch1SceneIds.has(s.scene_id)));

  const jsonCh2 = buildFlowAllShotsExport(multiChSample, 'json', 'CH_002');
  assert.equal(jsonCh2.totalShots, 1);
});

test('editing an approved part preserves previous approved version and re-locks screenplay conversion until re-approved', () => {
  const sample = createCompleteSampleStudioProject('PROJECT_EDIT_LOCK');
  const ch1 = sample.chapters[0];
  const part1 = ch1.parts[0];
  assert.equal(part1.approval_status, 'approved');
  assert.equal(canConvertChapterToScreenplay(sample, 'CH_001').allowed, true);

  const edited = applyPartDraft(
    sample,
    'CH_001',
    {
      part_number: part1.part_number,
      title: part1.title,
      narrative_objective: part1.narrative_objective,
      estimated_length: part1.estimated_length,
      novel_text: `${part1.novel_text}\n\n[ပြင်ဆင်ဖြည့်စွက်ချက်]`,
      opening_state: part1.opening_state,
      ending_state: part1.ending_state,
      part_summary: part1.part_summary,
      continuity_report: { status: 'pending', checked_at: null, issues: [] },
      quality_report: part1.quality_report,
      memory_update_proposal: part1.memory_update_proposal,
    },
    'edited',
    'Author manual edit on approved part',
    true
  );

  const editedPart = edited.chapters[0].parts[0];
  assert.equal(editedPart.versions.length, 2);
  assert.equal(editedPart.versions[0].status, 'approved');
  assert.equal(editedPart.approval_status, 'pending_user_approval');
  assert.equal(edited.chapters[0].approval_status, 'pending_user_approval');
  assert.equal(canConvertChapterToScreenplay(edited, 'CH_001').allowed, false);

  const reApprovedPart = approvePartTransaction(edited, 'CH_001', editedPart.part_id);
  const reApprovedChapter = approveChapterTransaction(reApprovedPart, 'CH_001');
  // Re-approving Chapter 1 immediately unlocks Process 02 for Chapter 1 without requiring Complete Novel Approval!
  assert.equal(canConvertChapterToScreenplay(reApprovedChapter, 'CH_001').allowed, true);
  const reApprovedCompleteNovel = approveCompleteNovelTransaction(
    reApprovedChapter,
    'Re-approved complete novel after part edit'
  );
  assert.equal(canConvertChapterToScreenplay(reApprovedCompleteNovel, 'CH_001').allowed, true);
});

test('Phase 6A standardized status labels and reject transactions work properly', () => {
  assert.equal(getDisplayApprovalStatus('not_required', false), 'Not Started');
  assert.equal(getDisplayApprovalStatus('generated', true), 'Generated');
  assert.equal(getDisplayApprovalStatus('pending_user_approval', true), 'Under Review');
  assert.equal(getDisplayApprovalStatus('needs_revision', true), 'Revision Requested');
  assert.equal(getDisplayApprovalStatus('rejected', true), 'Revision Requested');
  assert.equal(getDisplayApprovalStatus('approved', true), 'Approved');

  const ready = approveStoryArchitecture(seedArchitectProject(), 'all');
  const rejectedBible = rejectStoryArchitecture(ready, 'story_bible', 'Adjust tone');
  assert.equal(rejectedBible.workflow.architecture_approved, false);
  assert.equal(rejectedBible.workflow.outline_approved, false);

  const sample = createCompleteSampleStudioProject('PROJECT_CH_REJ');
  const rejectedCh = rejectChapterTransaction(sample, 'CH_002', 'Strengthen ending dialogue');
  assert.equal(rejectedCh.chapters[1].approval_status, 'needs_revision');
  // Rejected chapter is locked in Process 02 while still-approved CH_001 remains accessible
  assert.equal(canConvertChapterToScreenplay(rejectedCh, 'CH_002').allowed, false);
  assert.equal(canConvertChapterToScreenplay(rejectedCh, 'CH_001').allowed, true);
  assert.equal(canApproveCompleteNovel(rejectedCh).allowed, false);
});

test('Mock AI Engine generates Story Ideas without user input and drives full offline pipeline', () => {
  const emptyProj = createEmptyProject('PROJECT_MOCK', 'Untitled Story');
  const ideas = generateMockStoryIdeas(emptyProj, '', 0);
  assert.equal(ideas.length, 2);
  for (const idea of ideas) {
    assert.equal(idea.source_tag, 'DEMO / MOCK DATA');
    assert.ok(idea.title.length > 0);
    assert.ok(idea.core_premise.length > 0);
    assert.ok(idea.central_conflict.length > 0);
    assert.ok(idea.cinematic_appeal.length > 0);
  }

  const withIdea = structuredClone(emptyProj);
  withIdea.novel_ideas = ideas;
  withIdea.selected_idea_id = ideas[0].idea_id;
  const concept = generateMockStoryConcept(withIdea, ideas[0]);
  assert.equal(concept.source_tag, 'DEMO / MOCK DATA');
  assert.equal(concept.approval_status, 'pending_user_approval');
  assert.ok(concept.logline.length > 10);

  withIdea.story_concept = { ...concept, approval_status: 'approved' };
  withIdea.story_input = {
    ...withIdea.story_input,
    title: ideas[0].title,
    raw_idea: ideas[0].core_premise,
    genre: ideas[0].genre,
    setting_and_era: ideas[0].setting_and_era,
    theme: ideas[0].main_theme,
    main_characters: ideas[0].main_character_concept,
    central_conflict: ideas[0].central_conflict,
    planned_ending: ideas[0].planned_ending,
    target_chapters: 2,
  };

  const profile = interpretMockStoryInput(withIdea.story_input);
  assert.equal(profile.extracted_title, ideas[0].title);

  const arch = buildMockStoryArchitecture(withIdea, '');
  assert.ok(arch.story_bible.premise.length > 0);
  assert.ok(arch.characters.length >= 2);
  assert.equal(arch.chapter_outline.length, 2);

  withIdea.project.title = arch.title;
  withIdea.story_bible = { ...withIdea.story_bible, ...arch.story_bible };
  withIdea.characters = arch.characters;
  withIdea.world = { ...withIdea.world, ...arch.world };
  withIdea.chapter_outline = arch.chapter_outline;

  const approvedArch = approveStoryArchitecture(withIdea, 'all');
  const part1Payload = generateMockNovelPartWithValidation(approvedArch, 'CH_001', 1, 'generate', '');
  assert.ok(part1Payload.novel_text.length > 100);
  assert.equal(part1Payload.continuity_report.status, 'passed');

  const withPart1 = approvePartTransaction(
    applyPartDraft(approvedArch, 'CH_001', part1Payload, 'generated'),
    'CH_001',
    'CH_001_PART_001'
  );
  const part2Payload = generateMockNovelPartWithValidation(withPart1, 'CH_001', 2, 'generate', '');
  const withCh1 = approveChapterTransaction(
    approvePartTransaction(
      applyPartDraft(withPart1, 'CH_001', part2Payload, 'generated'),
      'CH_001',
      'CH_001_PART_002'
    ),
    'CH_001'
  );

  // Complete remaining chapter 2 parts
  const ch2p1 = generateMockNovelPartWithValidation(withCh1, 'CH_002', 1, 'generate', '');
  const withCh2p1 = approvePartTransaction(
    applyPartDraft(withCh1, 'CH_002', ch2p1, 'generated'),
    'CH_002',
    'CH_002_PART_001'
  );
  const ch2p2 = generateMockNovelPartWithValidation(withCh2p1, 'CH_002', 2, 'generate', '');
  const withCh2 = approveChapterTransaction(
    approvePartTransaction(
      applyPartDraft(withCh2p1, 'CH_002', ch2p2, 'generated'),
      'CH_002',
      'CH_002_PART_002'
    ),
    'CH_002'
  );

  assert.equal(areAllChaptersApproved(withCh2), true);
  // Approved individual chapters immediately unlock Process 02 without requiring Complete Novel Approval
  assert.equal(canConvertChapterToScreenplay(withCh2, 'CH_001').allowed, true);
  assert.equal(canConvertChapterToScreenplay(withCh2, 'CH_002').allowed, true);

  const novelApproved = approveCompleteNovelTransaction(withCh2, 'All chapters ready');
  assert.equal(canConvertChapterToScreenplay(novelApproved, 'CH_001').allowed, true);

  const scenes = convertMockChapterToScenes(novelApproved, 'CH_001');
  assert.ok(scenes.length >= 1);
  assert.equal(scenes[0].source_tag, 'DEMO / MOCK DATA');

  const shots = generateMockShotsForScene(novelApproved, scenes[0]);
  assert.equal(shots.length, 3);
  assert.ok(shots[0].first_frame_prompt.includes('DEMO / MOCK DATA'));
  assert.ok(shots[0].last_frame_prompt.length > 20);
  assert.ok(shots[0].motion_prompt.length > 20);
});


import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyNovelOutlineDraftToProject,
  buildInitialNovelOutlineDraft,
  createEmptyChapterOutlineDraft,
  createEmptyPlotThreadDraft,
  finalizeApprovedOutlineForPage02,
  mergePage01OptionsIntoProject,
  removeChapterOutlineItem,
  reorderChapterOutlineItems,
  resolveNovelOutlineGateState,
  validateNovelOutlineDraft,
} from './novelOutlineEngine';
import { deriveNovelDashboardSummary } from './novelDashboardViewModel';
import { createEmptyProject } from './studioEngine';
import { buildStoryAuthoringPromptContext } from './storyStudioConfig';

test('buildStoryAuthoringPromptContext keeps canonical inputs while removing duplicated full profile/config payloads', () => {
  const project = createEmptyProject('P_PROMPT_CONTEXT', 'Prompt Context');
  project.story_input.title = 'အလင်းမဲ့မြို့';
  project.novel_ideas = [
    {
      idea_id: 'IDEA_001',
      title: 'အလင်းမဲ့မြို့',
      genre: 'Mystery',
      main_theme: 'အမှန်တရား',
      core_premise: 'မီးမရှိသောမြို့တစ်မြို့၏ လျှို့ဝှက်ချက်',
      main_character_concept: 'သုတေသီတစ်ဦး',
      central_conflict: 'မြို့၏အမှန်တရားကို ဖုံးကွယ်သူများနှင့် ရင်ဆိုင်ရခြင်း',
      unique_hook: 'မြို့သူမြို့သားများသည် အလင်းကို မမှတ်မိကြတော့ခြင်း',
      short_synopsis: 'အလင်းပျောက်ဆုံးမှု၏ အကြောင်းရင်းကို ရှာဖွေခြင်း',
      cinematic_appeal: 'အလင်းနှင့်အမှောင် ဆန့်ကျင်ဘက်',
      setting_and_era: 'စိတ်ကူးယဉ်မြို့',
      planned_ending: 'အမှန်တရားကို ဖော်ထုတ်ခြင်း',
      is_favorite: false,
      approval_status: 'approved',
      source_tag: 'USER INPUT',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  project.selected_idea_id = 'IDEA_001';

  const context = buildStoryAuthoringPromptContext(project);
  assert.equal(context.authorInput.title, 'အလင်းမဲ့မြို့');
  assert.equal(context.selectedIdea?.title, 'အလင်းမဲ့မြို့');
  assert.ok(context.writingPreferences);
  assert.ok(context.authorSpecificDetails?.character_configuration);
  assert.ok(context.authorSpecificDetails?.world_building);
  assert.equal('foundation' in (context.authorSpecificDetails ?? {}), false);
  assert.equal('writing_structure' in (context.authorSpecificDetails ?? {}), false);
  assert.equal('extracted_title' in (context.inputProfile ?? {}), false);
  assert.equal('premise' in context.confirmedCanon, false);

  const withoutIdea = buildStoryAuthoringPromptContext(project, null);
  assert.equal(withoutIdea.selectedIdea, null);
});

test('buildInitialNovelOutlineDraft seeds Story Arc and Chapter cards from project story_input', () => {
  const project = createEmptyProject('P_OUTLINE_1', 'မြူနှင်းကြားက အိပ်မက်');
  project.story_input.title = 'မြူနှင်းကြားက အိပ်မက်';
  project.story_input.raw_idea = 'ပုဂံရှေးဟောင်းမြို့တော်တွင် ပျောက်ဆုံးနေသော ပေစာတစ်စောင်ကို ရှာဖွေသည့် ဇာတ်လမ်း';
  project.story_input.central_conflict = 'လျှို့ဝှက်အဖွဲ့အစည်းနှင့် အချိန်မီ ယှဉ်ပြိုင်ရခြင်း';
  project.story_input.planned_ending = 'ပေစာ၏ အမှန်တရားကို ဖော်ထုတ်နိုင်ပြီး ငြိမ်းချမ်းစွာ ပြီးဆုံးခြင်း';
  project.story_input.main_characters = 'မောင်မင်းသူ, မေသူဇာ';
  project.story_input.setting_and_era = 'ပုဂံ';
  project.story_input.target_chapters = 4;

  const draft = buildInitialNovelOutlineDraft(project);
  assert.equal(draft.title, 'မြူနှင်းကြားက အိပ်မက်');
  assert.equal(draft.premise, project.story_input.raw_idea);
  assert.equal(draft.planned_ending, project.story_input.planned_ending);
  assert.equal(draft.chapters.length, 4);
  assert.equal(draft.chapters[0].chapter_id, 'CH_001');
  assert.equal(draft.chapters[0].chapter_number, 1);
  assert.equal(draft.chapters[0].location, 'ပုဂံ');
  assert.deepEqual(draft.chapters[0].characters_involved, ['မောင်မင်းသူ', 'မေသူဇာ']);
  assert.equal(draft.plot_threads.length, 1);
});

test('reorderChapterOutlineItems and removeChapterOutlineItem preserve stable IDs and renumber sequentially', () => {
  const project = createEmptyProject('P_OUTLINE_2', 'Test');
  project.story_input.raw_idea = 'A test premise';
  project.story_input.central_conflict = 'A test conflict';
  project.story_input.planned_ending = 'A test ending';
  project.story_input.target_chapters = 3;

  const draft = buildInitialNovelOutlineDraft(project);
  const reordered = reorderChapterOutlineItems(draft.chapters, 0, 2);
  assert.deepEqual(
    reordered.map((c) => [c.chapter_id, c.chapter_number]),
    [
      ['CH_002', 1],
      ['CH_003', 2],
      ['CH_001', 3],
    ]
  );

  const afterRemove = removeChapterOutlineItem(reordered, 'CH_003');
  assert.deepEqual(
    afterRemove.map((c) => [c.chapter_id, c.chapter_number]),
    [
      ['CH_002', 1],
      ['CH_001', 2],
    ]
  );

  const added = createEmptyChapterOutlineDraft(afterRemove, { location: 'ရန်ကုန်' });
  assert.equal(added.chapter_id, 'CH_003');
  assert.equal(added.chapter_number, 3);
  assert.equal(added.location, 'ရန်ကုန်');
  assert.equal(added.planned_parts.length, 2);

  const newThread = createEmptyPlotThreadDraft(draft.plot_threads);
  assert.equal(newThread.thread_id, 'THREAD_002');
});

test('validateNovelOutlineDraft rejects missing premise, ending, or empty chapter fields', () => {
  const project = createEmptyProject('P_OUTLINE_3', 'Validation Test');
  const emptyDraft = buildInitialNovelOutlineDraft(project);
  emptyDraft.premise = '';
  emptyDraft.planned_ending = '';
  emptyDraft.chapters[0].title = '';
  emptyDraft.chapters[0].objective = '';
  emptyDraft.chapters[0].chapter_summary = '';

  const result = validateNovelOutlineDraft(emptyDraft);
  assert.equal(result.valid, false);
  assert.ok(result.errors.length >= 3);
});

test('validateNovelOutlineDraft allows custom chapter counts beyond twelve while enforcing safe bounds', () => {
  const project = createEmptyProject('P_OUTLINE_CHAPTER_LIMITS', 'Chapter Limits');
  project.story_input.target_chapters = 2;
  const validDraft = buildInitialNovelOutlineDraft(project);

  const oneChapter = { ...validDraft, chapters: validDraft.chapters.slice(0, 1) };
  assert.equal(validateNovelOutlineDraft(oneChapter).valid, false);
  assert.ok(validateNovelOutlineDraft(oneChapter).errors.some((e) => e.includes('အနည်းဆုံး အခန်း (၂)')));

  const twoHundredOneChapters = {
    ...validDraft,
    chapters: Array.from({ length: 201 }, (_, index) => ({
      ...validDraft.chapters[index % validDraft.chapters.length],
      chapter_id: `CH_${String(index + 1).padStart(3, '0')}`,
      chapter_number: index + 1,
    })),
  };
  assert.equal(validateNovelOutlineDraft(twoHundredOneChapters).valid, false);
  assert.ok(validateNovelOutlineDraft(twoHundredOneChapters).errors.some((e) => e.includes('အများဆုံး (၂၀၀)')));
});

test('applyNovelOutlineDraftToProject commits approved Story Arc, Plot Threads, Blueprint, and unlocks Chapter 1', () => {
  const project = createEmptyProject('P_OUTLINE_4', 'Approved Outline Test');
  project.story_input.title = 'နွေဦးမိုးစက်';
  project.story_input.raw_idea = 'မြို့ငယ်လေးတစ်မြို့က စာကြည့်တိုက်မှူး၏ လျှို့ဝှက်ဒိုင်ယာရီ';
  project.story_input.planned_ending = 'အတိတ်က အမှားများကို ခွင့်လွှတ်နိုင်ခြင်း';
  project.story_input.target_chapters = 2;

  const draft = buildInitialNovelOutlineDraft(project);
  draft.beginning_arc = 'ဒိုင်ယာရီဟောင်းတစ်အုပ် တွေ့ရှိခြင်း';
  draft.development_arc = 'စာကြည့်တိုက်နောက်ကွယ်က အတိတ်ကို စုံစမ်းခြင်း';
  draft.climax_arc = 'မိသားစုလျှို့ဝှက်ချက် ပေါ်ပေါက်ခြင်း';
  draft.chapters[0].title = 'အခန်း (၁) - စာအုပ်စင်နောက်က ဒိုင်ယာရီ';
  draft.chapters[0].objective = 'မေသူဇာက စာကြည့်တိုက်ထဲတွင် ဒိုင်ယာရီကို စတင်တွေ့ရှိသည်။';
  draft.chapters[1].title = 'အခန်း (၂) - အဖြေရှာတွေ့ခြင်း';
  draft.chapters[1].objective = 'အမှန်တရားကို ဖော်ထုတ်ပြီး ဇာတ်သိမ်းသည်။';

  const approved = applyNovelOutlineDraftToProject(project, draft, {
    approve: true,
    sourceTag: 'USER INPUT',
  });

  assert.equal(approved.story_bible.status, 'approved');
  assert.equal(approved.story_bible.beginning_arc, draft.beginning_arc);
  assert.equal(approved.story_bible.development_arc, draft.development_arc);
  assert.equal(approved.story_bible.climax_arc, draft.climax_arc);
  assert.equal(approved.workflow.architecture_approved, true);
  assert.equal(approved.workflow.outline_approved, true);
  assert.equal(approved.story_blueprint?.status, 'approved');
  assert.equal(approved.chapter_outline.length, 2);
  assert.equal(approved.chapter_outline[0].title, 'အခန်း (၁) - စာအုပ်စင်နောက်က ဒိုင်ယာရီ');
  assert.equal(approved.chapters.length, 2);
  assert.equal(approved.chapters[0].chapter_lifecycle_status, 'READY_TO_GENERATE');
  assert.equal(approved.chapters[1].chapter_lifecycle_status, 'PLANNED');
  assert.ok(approved.characters.length >= 1);
  assert.ok((approved.story_memory.character_memory?.length ?? 0) >= 1);
});

test('mergePage01OptionsIntoProject & finalizeApprovedOutlineForPage02 prepare Page 02 for Chapter 1 generation', () => {
  const project = createEmptyProject('P_OUTLINE_5', 'Page01-02 Transition');
  const merged = mergePage01OptionsIntoProject(project, {
    inputMode: 'generate_ideas',
    storyInput: {
      ...project.story_input,
      title: 'ရွှေတိဂုံ မြူခိုး',
      genre: 'Mystery, Drama',
      raw_idea: 'ရန်ကုန်မြို့ဟောင်းထဲက ပျောက်ဆုံးနေသော ဓာတ်ပုံဟောင်းတစ်ပုံ',
      planned_ending: 'မိသားစုပြန်လည်ဆုံဆည်းခြင်း',
      target_chapters: 3,
    },
  });

  assert.equal(merged.project.title, 'ရွှေတိဂုံ မြူခိုး');
  assert.deepEqual(merged.project.genre, ['Mystery', 'Drama']);

  const draft = buildInitialNovelOutlineDraft(merged);
  const approved = applyNovelOutlineDraftToProject(merged, draft, { approve: true });
  const ready = finalizeApprovedOutlineForPage02(approved);

  const summary = deriveNovelDashboardSummary(ready);
  assert.equal(summary.blueprintApproved, true);
  assert.equal(summary.isBlueprintReviewReady, false);
  assert.equal(summary.isComplete, false);
  assert.equal(summary.completedChapters, 0);
  assert.equal(summary.progressPercent, 40);
  assert.equal(summary.status, 'IDLE');
  assert.equal(ready.process_architecture?.process_01_run?.current_stage_id, 'building_story_structure');
});

test('Step 1.5 unapproved draft save preserves existing approved BVER_* canon and promotes Page 01 preferences', () => {
  const project = createEmptyProject('P_OUTLINE_CANON', 'Canon Isolation Test');
  const merged = mergePage01OptionsIntoProject(project, {
    inputMode: 'manual_story',
    storyInput: {
      ...project.story_input,
      title: 'မူလအတည်ပြုခေါင်းစဉ်',
      genre: 'Mystery',
      raw_idea: 'မူလအတည်ပြု ဇာတ်အိမ်',
      planned_ending: 'မူလဇာတ်သိမ်း',
      target_chapters: 3,
    },
    myOwnStoryConfig: {
      ...project.my_own_story_config!,
      writing_structure: {
        ...project.my_own_story_config!.writing_structure,
        chapter_word_count: 1800,
      },
    },
  });

  assert.deepEqual(merged.writing_preferences?.genres, ['Mystery']);
  assert.equal(merged.generation_budget_settings?.target_chapter_length_words, 1800);

  const initialDraft = buildInitialNovelOutlineDraft(merged);
  const approvedProject = applyNovelOutlineDraftToProject(merged, initialDraft, { approve: true });
  const approvedVerId = approvedProject.story_blueprint?.approved_version_id;
  const approvedHash = approvedProject.story_blueprint?.approved_content_hash;
  assert.ok(approvedVerId);
  assert.ok(approvedHash);

  // Now edit Step 1.5 outline as unapproved draft (approve: false)
  const editedDraft = buildInitialNovelOutlineDraft(approvedProject);
  editedDraft.chapters = editedDraft.chapters.slice(0, 2);
  editedDraft.title = 'မူကြမ်းခေါင်းစဉ်အသစ်';
  editedDraft.premise = 'မူကြမ်း ဇာတ်အိမ်အသစ်';

  const afterDraftSave = applyNovelOutlineDraftToProject(approvedProject, editedDraft, {
    approve: false,
  });
  assert.equal(afterDraftSave.story_input.target_chapters, 2);

  // Approved canon pointer and immutable BVER_* version MUST stay intact
  assert.equal(afterDraftSave.story_blueprint?.approved_version_id, approvedVerId);
  assert.equal(afterDraftSave.story_blueprint?.approved_content_hash, approvedHash);
  const canonEntry = afterDraftSave.story_blueprint?.versions?.find(
    (v) => v.version_id === approvedVerId
  );
  assert.equal(canonEntry?.main_story_info.title, 'မူလအတည်ပြုခေါင်းစဉ်');
  assert.equal(canonEntry?.status, 'approved');

  // Unapproved draft is recorded as a needs_revision revision entry without overwriting canon
  const latestDraftVer =
    afterDraftSave.story_blueprint?.versions?.[afterDraftSave.story_blueprint.versions.length - 1];
  assert.equal(latestDraftVer?.status, 'needs_revision');
  assert.equal(latestDraftVer?.main_story_info.title, 'မူကြမ်းခေါင်းစဉ်အသစ်');
});

test('resolveNovelOutlineGateState keeps Step 1.5 strictly locked until AI outline generation (or Canon/migration) unlocks it', () => {
  const fresh = createEmptyProject('P_OUTLINE_GATE', 'Gate Test');
  fresh.story_input.raw_idea = 'ပုဂံမြို့ဟောင်းထဲက ပျောက်ဆုံးနေသော ပေစာ';
  const initialGate = resolveNovelOutlineGateState(fresh);
  assert.equal(initialGate.isLockedBeforeAiGenerate, true);
  assert.equal(initialGate.isUnlocked, false);
  assert.equal(initialGate.hasAiGenerated, false);

  const manualDraft = buildInitialNovelOutlineDraft(fresh);
  const manualSaved = applyNovelOutlineDraftToProject(fresh, manualDraft, {
    approve: false,
    sourceTag: 'USER INPUT',
  });
  assert.equal(resolveNovelOutlineGateState(manualSaved).isLockedBeforeAiGenerate, true);
  assert.equal(
    manualSaved.revision_history?.some((r) => r.action === 'OUTLINE_GENERATED') ?? false,
    false
  );

  const aiGenerated = applyNovelOutlineDraftToProject(manualSaved, manualDraft, {
    approve: false,
    sourceTag: 'AI GENERATED',
    aiGenerated: true,
  });
  const afterAiGate = resolveNovelOutlineGateState(aiGenerated);
  assert.equal(afterAiGate.isUnlocked, true);
  assert.equal(afterAiGate.isLockedBeforeAiGenerate, false);
  assert.equal(afterAiGate.hasAiGenerated, true);
  assert.ok(
    aiGenerated.revision_history?.some(
      (r) => r.target_type === 'chapter_outline' && r.action === 'OUTLINE_GENERATED'
    )
  );
});



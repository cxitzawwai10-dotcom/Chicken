import {
  approveStoryBlueprintTransaction,
} from './blueprintEngine';
import {
  approveSingleChapterTransaction,
} from './chapterGenerationEngine';
import {
  runNovelCreationPipeline,
  runSingleChapterPipeline,
  type AutomatedPipelineOptions,
  type AutomatedPipelineResult,
} from './autoPipeline';
import { createEmptyProject } from './studioEngine';
import { createDefaultProcessExecutionState } from './notificationStages';
import type { NovelProject, SceneRecord, ShotRecord } from './types';

/**
 * Test-only helper that drives the full V5 Process 01 lifecycle explicitly step by step:
 * 1. Generate Full Story Blueprint & All Chapter Outlines (stops with 0 prose).
 * 2. Explicitly approve the Story Blueprint.
 * 3. Generate & explicitly approve each chapter ONE at a time in order.
 */
export async function runV5BlueprintAndChaptersSequentially(
  initialProject: NovelProject,
  options: AutomatedPipelineOptions = {}
): Promise<AutomatedPipelineResult> {
  const bpRes = await runNovelCreationPipeline(initialProject, options);
  if (!bpRes.awaitingBlueprintApproval && !bpRes.awaitingUserApproval) {
    return bpRes;
  }

  let current = approveStoryBlueprintTransaction(bpRes.project);
  const outlines = (
    current.story_blueprint?.chapter_outlines ?? current.chapter_outline
  )
    .slice()
    .sort((a, b) => a.chapter_number - b.chapter_number);

  for (const outline of outlines) {
    const chRes = await runSingleChapterPipeline(current, {
      ...options,
      chapterId: outline.chapter_id,
      mode: 'generate',
    });
    current = chRes.project;
    if (!chRes.completed) {
      return {
        ...chRes,
        project: current,
      };
    }
    current = approveSingleChapterTransaction(current, outline.chapter_id);
  }

  return {
    project: current,
    completed: false,
    awaitingUserApproval: true,
    paused: false,
    cancelled: false,
    checkpoint: current.process_architecture?.process_01_run?.checkpoint ?? null,
  };
}

/**
 * Deterministic test fixture using the production workspace factory.
 * All generated records are explicitly marked as AI-generated or approved;
 * no demo/mock store or fallback execution is involved.
 */
export function createProductionSampleStudioProject(projectId = 'PROJECT_TEST'): NovelProject {
  const project = createEmptyProject(projectId, 'မိုးနှောင်းရွာသော ရန်ကုန်ည');
  const timestamp = '2026-11-20T12:00:00.000Z';
  project.story_input.raw_idea = '၁၉၉၈ ရန်ကုန်မြို့တွင် ဖလင်လိပ်ဟောင်းတစ်ခု၏ လျှို့ဝှက်ချက်ကို ဖော်ထုတ်သည့် ဇာတ်လမ်း။';
  project.story_bible.premise = project.story_input.raw_idea;
  project.story_bible.status = 'approved';
  project.complete_novel_review.approval_status = 'approved';
  project.workflow.architecture_approved = true;
  project.workflow.outline_approved = true;
  project.automation_run.status = 'completed';
  project.automation_run.completed_at = timestamp;

  project.chapters = [{
    chapter_id: 'CH_001',
    chapter_number: 1,
    title: 'မိုးစက်ကြားက ဖလင်ဘူးဟောင်း',
    objective: 'ဖလင်လိပ်ဟောင်း၏ အမှန်တရားကို ရှာဖွေခြင်း',
    status: 'completed',
    approval_status: 'approved',
    parts: [{
      part_id: 'CH_001_PART_001',
      part_number: 1,
      title: 'ပန်းဆိုးတန်း စာအုပ်ဆိုင်',
      narrative_objective: 'ဖလင်ဘူးကို စစ်ဆေးခြင်း',
      version_id: 'VER_001',
      version_number: 1,
      status: 'approved',
      approval_status: 'approved',
      novel_text: 'ကိုသက်နိုင်သည် ဖလင်လိပ်ဟောင်းကို အလင်းစားပွဲပေါ်တွင် စစ်ဆေးလိုက်သည်။',
      opening_state: 'မိုးရွာနေသော ရန်ကုန်ည',
      ending_state: 'ဖလင်ထဲမှ သဲလွန်စကို တွေ့ရှိသည်',
      part_summary: 'ဖလင်လိပ်ဟောင်းမှ သဲလွန်စတစ်ခုကို တွေ့ရှိသည်',
      estimated_length: '100 words',
      continuity_report: { status: 'passed', checked_at: timestamp, issues: [] },
      quality_report: {
        score: 88, status: 'evaluated', overall_result: 'GOOD',
        strengths: ['Clear pacing'], weaknesses: [],
        required_corrections: [], optional_improvements: [],
      },
      memory_update_proposal: {
        new_facts: [], character_changes: [], timeline_events: [],
        plot_thread_changes: [], location_changes: [], object_changes: [],
      },
      approved_at: timestamp,
      versions: [],
    }],
    chapter_summary: 'ဖလင်လိပ်ဟောင်းမှ သဲလွန်စကို တွေ့ရှိသည်',
    chapter_ending: 'အမှန်တရားကို ဆက်လက်ရှာဖွေရန် ဆုံးဖြတ်သည်',
    approved_version_id: 'VER_001',
    approved_at: timestamp,
    versions: [],
  }];

  const scene = (sceneId: string, sceneNumber: number, title: string): SceneRecord => ({
    scene_id: sceneId,
    scene_number: sceneNumber,
    source_chapter_id: 'CH_001',
    source_part_id: 'CH_001_PART_001',
    scene_title: title,
    location: 'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်',
    interior_or_exterior: 'INT',
    day_or_night: 'NIGHT',
    characters: ['ကိုသက်နိုင်'],
    action: 'ကိုသက်နိုင်သည် ဖလင်ဘူးကို ကိုင်၍ အလင်းစားပွဲသို့ လှမ်းသွားသည်။',
    dialogue: [],
    emotional_tone: 'သတိထားစူးစမ်းမှု',
    scene_description: '၁၉၉၈ ရန်ကုန်မြို့ မိုးညတွင် ဖလင်ပြုပြင်ခန်းအတွင်း ဖြစ်ပွားသည်။',
    approval_status: 'approved',
    created_at: timestamp,
    updated_at: timestamp,
  });
  project.scenes = [
    scene('SCENE_001', 1, 'ဖလင်ဘူးဟောင်း'),
    scene('SCENE_002', 2, 'အလင်းစားပွဲ'),
  ];

  const shot = (shotId: string, sceneId: string, shotNumber: number, action: string): ShotRecord => ({
    shot_id: shotId,
    scene_id: sceneId,
    shot_number: shotNumber,
    shot_duration: '4s',
    shot_type: 'Medium Shot',
    camera_angle: 'Eye-level',
    camera_movement: 'Slow dolly',
    lens: '35mm',
    composition: 'Balanced cinematic frame',
    character_position: 'Center frame',
    character_action: action,
    facial_expression: 'Focused and cautious',
    environment: '1998 Yangon film archive, rain on window, old film canister',
    lighting: 'Warm amber lamp in a dark room',
    color_palette: 'Muted amber and deep brown',
    first_frame_prompt: '1998 Yangon, old film canister, warm amber lamp, rain-streaked window',
    last_frame_prompt: '1998 Yangon, the same film canister held steadily under amber light',
    motion_prompt: 'The archivist slowly lifts the film canister and turns it toward the lamp',
    dialogue: '',
    voice_direction: '',
    sound_effects: 'Soft metal canister movement',
    ambient_sound: 'Rain falling outside',
    background_music: 'Low restrained strings',
    negative_prompt: 'smartphone, modern digital device, bright midday sunlight',
    continuity_notes: 'Preserve the same film canister, wardrobe, and amber lighting',
    approval_status: 'approved',
    updated_at: timestamp,
  });
  project.shots = [
    shot('SHOT_001', 'SCENE_001', 1, 'Reaches for the old film canister'),
    shot('SHOT_002', 'SCENE_001', 2, 'Lifts and inspects the film canister'),
    shot('SHOT_003', 'SCENE_002', 3, 'Turns the canister toward the amber lamp'),
  ];

  project.process_architecture!.process_01_run = {
    ...createDefaultProcessExecutionState('process_01'),
    status: 'COMPLETED',
  };
  project.process_architecture!.process_02_run = {
    ...createDefaultProcessExecutionState('process_02'),
    status: 'COMPLETED',
  };
  return project;
}


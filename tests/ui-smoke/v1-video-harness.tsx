import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createEmptyProject } from '../../src/core/studioEngine';
import type { NovelProject } from '../../src/core/types';
import { LocalSessionProvider } from '../../src/contexts/LocalSessionContext';
import '../../src/index.css';
import { StoryInputPanel } from '../../src/components/StoryInputPanel';
import { NovelOutlinePanel } from '../../src/components/NovelOutlinePanel';
import { StoryBlueprintPanel } from '../../src/components/StoryBlueprintPanel';
import { NovelCreationDashboard } from '../../src/components/NovelCreationDashboard';
import { FullNovelReviewView } from '../../src/components/FullNovelReviewView';
import { CinematicProductionDashboard } from '../../src/components/CinematicProductionDashboard';
import { FlowExportPanel } from '../../src/components/FlowExportPanel';
import { ProjectLibraryPanel } from '../../src/components/ProjectLibraryPanel';
import { ProjectSettingsPanel } from '../../src/components/ProjectSettingsPanel';
import { ApiManagerPanel } from '../../src/components/ApiManagerPanel';

const noop = () => undefined;
const asyncNoop = async () => undefined;
const base = createEmptyProject('V1_VIDEO_FIXTURE', 'မီးအိမ်အောက်က စာ');
const chapterId = 'CH_001';
const sceneId = 'SC_001';
const characterA = {
  character_id: 'CHAR_001', character_name: 'မေ', localized_name_my: 'မေ',
  identity: { age: '၂၈', role: 'စာကြည့်တိုက်မှူး', appearance: 'အနက်ရောင်ဆံပင်၊ အညိုရောင်မျက်လုံး', personality: 'တည်ငြိမ်', backstory: 'မြို့ဟောင်းတွင် ကြီးပြင်း', speech_pattern: 'နူးညံ့', arc_goal: 'အမှန်တရားကို ရှာဖွေ' },
  current_state: { location_id: 'LOC_001', location_name: 'မြစ်ကမ်းစာကြည့်တိုက်', physical_condition: 'ကောင်း', emotional_condition: 'စူးစမ်းလိုစိတ်', knowledge: [], relationships: [], possessions: ['စာအိတ်'], clothing: 'အပြာရောင်အင်္ကျီ' }, state_history: [],
};
const characterB = {
  ...characterA, character_id: 'CHAR_002', character_name: 'အောင်', localized_name_my: 'အောင်',
  identity: { ...characterA.identity, role: 'ဓာတ်ပုံဆရာ', appearance: 'တိုတောင်းသောဆံပင်၊ မျက်မှန်', arc_goal: 'မိသားစုလျှို့ဝှက်ချက်ကို ဖော်ထုတ်' },
  current_state: { ...characterA.current_state, emotional_condition: 'စိုးရိမ်', possessions: ['မီးအိမ်'] },
};
const scene = {
  scene_id: sceneId, scene_number: 1, source_chapter_id: chapterId, source_part_id: null,
  scene_title: 'မိုးညစာကြည့်တိုက်', location: 'မြစ်ကမ်းစာကြည့်တိုက်', interior_or_exterior: 'INT',
  day_or_night: 'NIGHT', characters: ['မေ', 'အောင်'], character_ids: ['CHAR_001', 'CHAR_002'],
  action: 'မေက စာအိတ်ကို ဖွင့်ပြီး အောင်က မီးအိမ်ကို ကိုင်ထားသည်။', dialogue: [],
  emotional_tone: 'တင်းမာမှုနှင့် မျှော်လင့်ချက်', scene_description: 'မိုးသံကြားမှ စာကြည့်တိုက်အတွင်း',
  approval_status: 'approved', created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
};
const shot = {
  shot_id: 'SHOT_001', scene_id: sceneId, shot_number: 1, shot_duration: '8 seconds',
  shot_type: 'Medium two-shot', camera_angle: 'Eye level', camera_movement: 'Slow dolly in',
  lens: '35mm', composition: 'မေနှင့်အောင်ကို frame အလယ်တွင်ထား', character_position: 'မေ ဘယ်ဘက်၊ အောင် ညာဘက်',
  character_action: 'မေက စာအိတ်ကို ဖြည်းညင်းစွာ ဖွင့်သည်', facial_expression: 'စူးစမ်းမှု',
  environment: 'စာအုပ်စင်များနှင့် ပြတင်းပေါက်မိုးစက်များ', lighting: 'မီးအိမ်၏ နွေးထွေးသောအလင်း',
  color_palette: 'amber, deep brown, muted teal',
  first_frame_prompt: 'Start: မေက စာအိတ်ပိတ်ကို ကိုင်ထားပြီး အောင်က မီးအိမ်ကို ကိုင်ထားသည်။',
  motion_prompt: 'Motion: မေက စာအိတ်ကို ဖြည်းညင်းစွာ ဖွင့်ပြီး အောင်က အနည်းငယ် ရှေ့တိုးသည်။',
  last_frame_prompt: 'End: စာအိတ်အတွင်းရှိ ဓာတ်ပုံကို နှစ်ဦးစလုံး ကြည့်နေသည်။',
  dialogue: '', voice_direction: 'တိုးညင်းပြီး သဘာဝကျ', sound_effects: 'စာရွက်လှုပ်သံ',
  ambient_sound: 'မိုးရွာသံ', background_music: 'တိတ်ဆိတ်သော piano',
  negative_prompt: 'identity drift, extra fingers, text overlay', continuity_notes: 'ဆံပင်၊ အဝတ်အစားနှင့် မီးအိမ်တည်နေရာ မပြောင်းရ',
  character_ids: ['CHAR_001', 'CHAR_002'], dialogue_character_ids: [], updated_at: new Date().toISOString(),
};
const project = {
  ...base,
  characters: [characterA, characterB],
  chapter_outline: [{ chapter_id: chapterId, chapter_number: 1, title: 'စာအိတ်', objective: 'လျှို့ဝှက်ချက် စတင်ဖော်ထုတ်', key_turning_point: 'ဓာတ်ပုံတွေ့ရှိ', estimated_parts_count: 1, planned_parts: [], status: 'completed', approval_status: 'approved', characters_involved: ['မေ', 'အောင်'] }],
  chapters: [{ chapter_id: chapterId, chapter_number: 1, title: 'စာအိတ်', objective: 'လျှို့ဝှက်ချက် စတင်ဖော်ထုတ်', status: 'completed', approval_status: 'approved', parts: [{ part_id: 'PART_001', part_number: 1, title: 'မိုးည', narrative_objective: 'ဓာတ်ပုံကို ရှာဖွေတွေ့ရှိရန်', version_id: 'PARTVER_001', version_number: 1, novel_text: 'မိုးညတွင် မေသည် စာအိတ်ကို ဖွင့်လိုက်သည်။ အောင်က မီးအိမ်ကို ကိုင်ထားသည်။', opening_state: 'မိုးရွာနေသော စာကြည့်တိုက်', ending_state: 'ဓာတ်ပုံကို တွေ့ရှိ', part_summary: 'မေ နှင့် အောင် စာအိတ်ကို ဖွင့်သည်။', estimated_length: 'short', continuity_report: { status: 'passed', checked_at: null, issues: [] }, quality_report: { score: 100, status: 'evaluated', overall_result: 'Fixture quality checks passed.', strengths: [], weaknesses: [], required_corrections: [], optional_improvements: [] }, memory_update_proposal: { new_facts: [], character_changes: [], timeline_events: [], plot_thread_changes: [], location_changes: [], object_changes: [] }, approved_at: new Date().toISOString(), versions: [], status: 'approved', approval_status: 'approved' }], chapter_summary: 'မေ နှင့် အောင်တို့ လျှို့ဝှက်ဓာတ်ပုံကို တွေ့ရှိသည်။', chapter_ending: 'ဓာတ်ပုံနောက်ကျောတွင် နာမည်တစ်ခု ရေးထားသည်။', approved_version_id: null, approved_at: null }],
  scenes: [scene], shots: [shot],
  chapter_cinematic_jobs: [{ cinematic_job_id: 'JOB_001', source_chapter_id: chapterId, source_chapter_number: 1, source_chapter_title: 'စာအိတ်', approved_chapter_version: 1, approved_chapter_version_id: 'CHVER_001', source_blueprint_version: 1, process_02_execution_id: null, status: 'completed', stale_reason: null, scene_ids: [sceneId], shot_ids: ['SHOT_001'], final_output_reference: 'fixture://final-output', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }],
  story_input: { ...base.story_input, title: 'မီးအိမ်အောက်က စာ', genre: 'Drama', premise: 'မေ နှင့် အောင်တို့ မိသားစုလျှို့ဝှက်ချက်ကို ရှာဖွေသည်။' },
  story_bible: { ...base.story_bible, premise: 'မေ နှင့် အောင်တို့ မိသားစုလျှို့ဝှက်ချက်ကို ရှာဖွေသည်။', tone: 'Cinematic mystery' },
} satisfies NovelProject;

const nav = [
  ['01', '01'], ['1.5', '1.5'], ['1.6', '1.6'], ['02', '02'], ['03', '03'],
  ['04', '04'], ['05', '05'], ['Library', 'Library'], ['Settings', 'Settings'], ['API Manager', 'API Manager'],
] as const;
function Harness() {
  const [screen, setScreen] = useState('01');
  const noops = {
    project, isBusy: false, isControlPending: false, onDirtyChange: noop,
    onSaveInput: asyncNoop, onLoadSample: asyncNoop, onLoadFullSample: asyncNoop,
    onLoadDemo400: asyncNoop, onGenerateIdeas: asyncNoop, onIdeaAction: asyncNoop,
    onConceptAction: asyncNoop, onInterpret: asyncNoop, onBuildArchitecture: asyncNoop,
    onGoToArchitecture: noop, onRunAutomatedPipeline: asyncNoop, onProceedToOutline: asyncNoop,
    onUpdateProject: asyncNoop, onSaveVisualStyle: asyncNoop, onGoToNovelDashboard: noop,
    onNavigateSection: noop, onSaveOutlineDraft: asyncNoop, onAiGenerateOutline: asyncNoop,
    onApproveAndStart02: asyncNoop, onSkipAndAuto: asyncNoop, onBackToInput: asyncNoop,
    onSaveBlueprintDraft: asyncNoop, onAiGenerateBlueprint: asyncNoop, onRejectBlueprint: asyncNoop,
    onBackToOutline: asyncNoop, onNavigate: noop, onStartProcess01: asyncNoop,
    onStartChapter1: asyncNoop, onPauseProcess01: asyncNoop, onResumeProcess01: asyncNoop,
    onRequestCancelProcess01: noop, onGoToScreenplay: noop, onGoToProcess02: noop,
    onStartProcess02: noop, onCompleteNovelAction: asyncNoop, onSingleChapterAction: asyncNoop,
    onGenerateSingleChapter: asyncNoop, onCancelSingleChapter: asyncNoop,
    onBack: noop, onSelectAnotherChapter: noop, onPauseProcess02: asyncNoop,
    onResumeProcess02: asyncNoop, onRetryProcess02: asyncNoop, onExportNovel: asyncNoop,
    onFullOutputVisibilityChange: noop, onOpenSettings: noop, onCreateProject: asyncNoop,
    onOpenProject: asyncNoop, onConfirmResumeProject: asyncNoop, projects: [],
    activeProjectId: project.project.project_id, initialScrollTop: 0, onScrollPositionChange: noop,
    onRestoreBackupDatabase: noop, onOpenWorkspace: noop, onNavigateToFinding: noop,
    appUpdate: null, installedAndroidVersion: null, updateProgress: null, updateError: null,
    isDownloadingUpdate: false, isUpdateReadyToInstall: false, isInstallingUpdate: false,
    isCheckingForUpdate: false, updateCheckStatus: null, onCheckForUpdate: noop,
    onDownloadUpdate: noop, onCancelUpdateDownload: noop, onInstallUpdate: noop,
  };
  const view = (() => {
    switch (screen) {
      case '01': return <StoryInputPanel {...noops as any} />;
      case '1.5': return <NovelOutlinePanel {...noops as any} />;
      case '1.6': return <StoryBlueprintPanel {...noops as any} />;
      case '02': return <NovelCreationDashboard {...noops as any} />;
      case '03': return <FullNovelReviewView {...noops as any} />;
      case '04': return <CinematicProductionDashboard {...noops as any} />;
      case '05': return <FlowExportPanel {...noops as any} />;
      case 'Library': return <ProjectLibraryPanel {...noops as any} />;
      case 'Settings': return <ProjectSettingsPanel {...noops as any} />;
      default: return <ApiManagerPanel project={project} />;
    }
  })();
  return <main className="min-h-screen bg-[#100A07] text-[#F6F1E7] p-3 pb-24">
    <header className="mb-3 space-y-2"><p className="text-xs text-[#C9A24D]">V1 UI VIDEO HARNESS · MOCK ONLY</p>
      <nav aria-label="V1 screens" className="flex flex-wrap gap-1">
        {nav.map(([label, value]) => <button key={value} type="button" onClick={() => setScreen(value)}
          aria-pressed={screen === value} className="rounded border border-[#C9A24D]/40 px-2 py-2 text-xs">{label}</button>)}
      </nav>
    </header>
    <section data-testid="v1-video-active-screen" data-screen={screen}>{view}</section>
  </main>;
}
createRoot(document.getElementById('root')!).render(<LocalSessionProvider><Harness /></LocalSessionProvider>);

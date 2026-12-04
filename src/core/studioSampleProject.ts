import { createEmptyProject, nowIso } from './studioEngine';
import type { NovelProject, StoryInputForm, PartRecord } from './types';
import {
  applyCinematicIntelligenceToScenesAndShots,
  buildCinematicIntelligenceFromProject,
} from './cinematicIntelligence';
import { analyzeAndApplyShotSequenceTransitions } from './shotTransitionEngine';
import { buildApprovedNovelSnapshotFromProject } from './twoStageProcess';
import { createDefaultProcessExecutionState } from './notificationStages';
import { buildBlueprintFromProjectFields } from './blueprintEngine';
import { computeBlueprintContentHash } from './blueprintHash';


export function createBurmeseSampleInput(): StoryInputForm {
  return {
    raw_idea:
      '၁၉၉၈ ခုနှစ် ရန်ကုန်မြို့ မိုးနှောင်းကာလတွင် ရုပ်ရှင်ဟောင်းများ ပြန်လည်ပြုပြင်ထိန်းသိမ်းသူ ကိုသက်နိုင်သည် မီးလောင်ပျက်စီးခဲ့သည်ဟု ယူဆရသော ၁၉၇၂ ခုနှစ် ဖလင်လိပ်တစ်ခုကို မြို့လယ်ကောင် စာအုပ်အဟောင်းဆိုင်တစ်ခု၌ တွေ့ရှိခဲ့သည်။ ထိုဖလင်လိပ်ထဲတွင် ရန်ကုန်မြစ်ကမ်းနား၌ ဖြစ်ပွားခဲ့သော ပျောက်ဆုံးမှုတစ်ခု၏ သဲလွန်စများ ပါဝင်နေပြီး ဖလင်ပိုင်ရှင်ဟောင်း၏ မြေးဖြစ်သူ မေသူဇာနှင့်အတူ အမှန်တရားကို ရှာဖွေရင်း အတိတ်က လျှို့ဝှက်ချက်များနှင့် ရင်ဆိုင်ရသည့် ဝတ္ထု။',
    title: 'မိုးနှောင်းရွာသော ရန်ကုန်ည',
    genre: 'Literary Mystery, Noir Drama',
    setting_and_era: '၁၉၉၈ ခုနှစ်၊ ရန်ကုန်မြို့လယ်ကောင်၊ ဗိုလ်တထောင်ဆိပ်ကမ်းနှင့် ပန်းဆိုးတန်း',
    theme: 'အမှတ်တရနှင့် သမိုင်းဖျောက်ဖျက်မှု၊ အနုပညာ၏ သစ္စာတရား',
    main_characters:
      'ကိုသက်နိုင် (အသက် ၃၄၊ ဖလင်ပြုပြင်သူ), မေသူဇာ (အသက် ၂၇၊ သတင်းစာတိုက်သုတေသီ), ဦးဘမြင့် (အသက် ၆၈၊ အငြိမ်းစား ရုပ်ရှင်စက်ခန်းမှူး)',
    central_conflict:
      'ပျောက်ဆုံးနေသော ၁၉၇၂ ဖလင်လိပ်ကို ဖျက်ဆီးလိုသူများနှင့် အမှန်တရားကို ဖော်ထုတ်လိုသူများကြားက အားပြိုင်မှု',
    tone_and_pov: 'တတိယပုဂ္ဂိုလ်အမြင် (Third-person limited), မိုးသံနှင့် မီးရောင်မှိန်မှိန် ခံစားမှုရသ',
    target_audience: 'မြန်မာစာပေနှင့် ရုပ်ရှင်အနုပညာ နှစ်သက်သူများ',
    language: 'myanmar',
    planned_ending:
      'ဖလင်လိပ်ကို ရုံဟောင်းတစ်ခုတွင် အောင်မြင်စွာ ပြသနိုင်ပြီး နှစ်ပေါင်းနှစ်ဆယ်ကျော် ဖုံးကွယ်ထားသော အမှန်တရား ပေါ်ပေါက်သွားခြင်း',
    target_chapters: 4,
  };
}

export function createCompleteSampleStudioProject(projectId = 'PROJECT_001'): NovelProject {
  const ts = nowIso();
  const sampleInput = createBurmeseSampleInput();
  const project = createEmptyProject(projectId, sampleInput.title);
  project.project.genre = ['Literary Mystery', 'Noir Drama'];
  project.story_input = sampleInput;
  project.input_profile = {
    extracted_title: sampleInput.title,
    extracted_genres: ['Literary Mystery', 'Noir Drama'],
    extracted_setting: sampleInput.setting_and_era,
    extracted_themes: ['အမှတ်တရနှင့် သမိုင်း', 'အနုပညာ၏ သစ္စာတရား'],
    extracted_characters: ['ကိုသက်နိုင်', 'မေသူဇာ', 'ဦးဘမြင့်'],
    extracted_conflict: sampleInput.central_conflict,
    extracted_ending: sampleInput.planned_ending,
    user_defined_facts: [
      '၁၉၉၈ ခုနှစ် ရန်ကုန်မြို့ မိုးနှောင်းကာလတွင် ဇာတ်အိမ်တည်သည်။',
      'ကိုသက်နိုင်သည် ၁၉၇၂ ခုနှစ် ဖလင်လိပ်ကို စာအုပ်အဟောင်းဆိုင်၌ တွေ့ရှိသည်။',
    ],
    ai_suggestions: ['ရုပ်ရှင်ရုံဟောင်း၏ မီးစက်သံနှင့် မိုးရေစက်များကို Motif အဖြစ် သုံးစွဲရန်။'],
    contradictions_detected: [],
    initial_story_concept:
      '၁၉၉၈ ရန်ကုန်မြို့၏ မိုးနှောင်းညများတွင် ပျောက်ဆုံးနေသော ၁၉၇၂ ဖလင်လိပ်မှတစ်ဆင့် အတိတ်က အမှန်တရားကို ပြန်လည်ဖော်ထုတ်သည့် Literary Noir Mystery ဝတ္ထုဖြစ်သည်။',
    missing_information_report: [],
    validated_at: ts,
  };

  project.story_bible = {
    status: 'approved',
    premise: sampleInput.raw_idea,
    theme: ['အမှတ်တရနှင့် သမိုင်းဖျောက်ဖျက်မှု', 'အနုပညာ၏ သစ္စာတရား'],
    tone: 'Noir Literary Atmospheric',
    point_of_view: 'Third-person limited',
    writing_style: 'မြန်မာဝတ္ထုစာပေဟန်နှင့် ရုပ်ရှင်မြင်ကွင်းဆန်သော အရေးအသား',
    central_conflict: sampleInput.central_conflict,
    beginning_arc: 'ကိုသက်နိုင်သည် ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်၌ ၁၉၇၂ ဖလင်ဘူးကို တွေ့ရှိပြီး စတင်စစ်ဆေးခြင်း။',
    development_arc: 'မေသူဇာနှင့် ပူးပေါင်း၍ ဦးဘမြင့်ကို ရှာဖွေကာ ရန်ကုန်ဆိပ်ကမ်းသဲလွန်စများကို ဖော်ထုတ်ခြင်း။',
    climax_arc: 'ဝဇီရာရုံဟောင်းတွင် ဖလင်လိပ်ကို ဖျက်ဆီးလိုသူများနှင့် ရင်ဆိုင်ပြီး စက်ဖွင့်ပြသခြင်း။',
    planned_ending: sampleInput.planned_ending,
    major_revelations: ['၁၉၇၂ ဖလင်လိပ်ထဲတွင် ဦးဘမြင့်ကိုယ်တိုင် ရိုက်ကူးခဲ့သော ဆိပ်ကမ်းမြင်ကွင်း ပါဝင်နေခြင်း။'],
    confirmed_facts: [],
    approved_at: ts,
  };

  project.characters = [
    {
      character_id: 'CHAR_001',
      character_name: 'ကိုသက်နိုင်',
      identity: {
        age: '34',
        role: 'Protagonist · Film Archivist',
        appearance: 'အသားညို၊ မျက်မှန်ဘောင်မဲတပ်ဆင်ထားသူ၊ လက်ချောင်းများတွင် ဖလင်ဆေးရည်အစွန်းအထင်းရှိသူ',
        personality: 'စူးစမ်းလိုစိတ်ပြင်းထန်ပြီး စကားနည်းသော်လည်း မဟုတ်မခံတတ်သူ',
        backstory: 'ရုပ်ရှင်ရုံဟောင်းတစ်ခုတွင် ကြီးပြင်းခဲ့ပြီး ပျက်စီးနေသော ဖလင်ဟောင်းများကို ပြုပြင်ထိန်းသိမ်းသူ',
        speech_pattern: 'တည်ငြိမ်၍ တိုတိုတုတ်တုတ် ပြောဆိုတတ်သူ',
        arc_goal: '၁၉၇၂ ဖလင်လိပ်၏ အမှန်တရားကို မပျက်စီးမီ ပြန်လည်ဖော်ထုတ်ရန်',
      },
      current_state: {
        location_id: 'LOC_001',
        location_name: 'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်',
        physical_condition: 'မိုးစိုနေသော်လည်း ကျန်းမာ',
        emotional_condition: 'သိလိုစိတ်ပြင်းပြ',
        knowledge: ['ဖလင်ဘူးပေါ်တွင် ၁၉၇၂ ခုနှစ် ရက်စွဲပါသည်'],
        relationships: [
          {
            target_character_id: 'CHAR_002',
            target_character_name: 'မေသူဇာ',
            relation_type: 'Investigative Partner',
            dynamic_notes: 'စတင်သိကျွမ်းကာစ ယုံကြည်မှုတည်ဆောက်နေဆဲ',
          },
        ],
        possessions: ['၁၉၇၂ ဖလင်ဘူးဟောင်း', 'အိတ်ဆောင်မှန်ဘီလူး'],
        clothing: 'မိုးကာအင်္ကျီအညိုရင့်နှင့် လုံချည်ကွက်စိပ်',
      },
      state_history: [],
    },
    {
      character_id: 'CHAR_002',
      character_name: 'မေသူဇာ',
      identity: {
        age: '27',
        role: 'Deuteragonist · Archival Researcher',
        appearance: 'ဆံပင်တို ဂုတ်ဝဲ၊ မျက်ဝန်းစူးရှပြီး ပိတ်ချောအင်္ကျီနှင့် ထဘီရိုးရိုး ဝတ်ဆင်တတ်သူ',
        personality: 'ထက်မြက်ပြီး အချက်အလက်တိကျမှုကို တန်ဖိုးထားသူ',
        backstory: '၁၉၇၂ ခုနှစ်တွင် ပျောက်ဆုံးခဲ့သော ရုပ်ရှင်ဒါရိုက်တာကြီး၏ မြေးဖြစ်သူ',
        speech_pattern: 'မေးခွန်းများကို အစီအစဉ်တကျ မေးမြန်းတတ်သူ',
        arc_goal: 'အဘိုးဖြစ်သူ၏ နောက်ဆုံးရိုက်ကူးမှု အမှန်တရားကို ရှာဖွေရန်',
      },
      current_state: {
        location_id: 'LOC_002',
        location_name: 'ဗိုလ်တထောင် သတင်းစာတိုက်ဟောင်း',
        physical_condition: 'ကျန်းမာ',
        emotional_condition: 'သတိဝီရိယရှိ',
        knowledge: ['အဘိုး၏ မှတ်စုစာအုပ်တွင် ဖလင်နံပါတ် R-72 ဟု ရေးထားသည်'],
        relationships: [],
        possessions: ['အဘိုး၏ သားရေဖုံးမှတ်စုစာအုပ်'],
        clothing: 'နံ့သာရောင် ပိတ်အင်္ကျီနှင့် နက်ပြာရောင်ထဘီ',
      },
      state_history: [],
    },
  ];

  project.world = {
    status: 'approved',
    era_and_geography: '၁၉၉၈ ခုနှစ် အောက်တိုဘာလ၊ ရန်ကုန်မြို့လယ်ကောင်နှင့် ဆိပ်ကမ်းဧရိယာ',
    social_context: 'မိုးနှောင်းရာသီ ညနေခင်းများ၊ လမ်းမီးတိုင်ဝါများ၊ စက္ကူနှင့် ဖလင်ခေတ်',
    rules: [
      {
        rule_id: 'RULE_001',
        title: '၁၉၉၈ နည်းပညာကန့်သတ်ချက်',
        description: 'စမတ်ဖုန်း၊ ဒစ်ဂျစ်တယ်ကင်မရာနှင့် မြန်နှုန်းမြင့်အင်တာနက် မရှိသေးပါ။ ကြိုးဖုန်းနှင့် Analog ဖလင်စက်များသာ ရှိသည်။',
        scope: 'technology',
      },
    ],
    locations: [
      {
        location_id: 'LOC_001',
        name: 'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်',
        atmosphere: 'စာရွက်ဟောင်းနံ့၊ မိုးရေစက်သံနှင့် အဝါရောင်မီးသီးအလင်း',
        visual_details: 'မျက်နှာကြက်မြင့် သစ်သားစင်များ၊ သံချေးတက်နေသော ဖလင်ဘူးများ၊ မိုးရေစိုနေသော ပြတင်းပေါက်',
        story_significance: '၁၉၇၂ ဖလင်လိပ် စတင်တွေ့ရှိရာနေရာ',
      },
      {
        location_id: 'LOC_002',
        name: 'ကိုသက်နိုင်၏ ဖလင်ပြုပြင်ခန်း',
        atmosphere: 'မှောင်မိုက်ခန်းမီးနီနှင့် ဓာတုဆေးရည်နံ့',
        visual_details: 'Light table အလင်းစားပွဲ၊ Loupe မှန်ဘီလူး၊ နံရံတွင် ချိတ်ထားသော ၃၅ မီလီမီတာ ဖလင်ကွင်းများ',
        story_significance: 'ဖလင်ပေါ်က ပုံရိပ်များကို ပထမဆုံး စစ်ဆေးသည့်နေရာ',
      },
    ],
    important_objects: [
      {
        object_id: 'OBJ_001',
        name: '၁၉၇၂ ခုနှစ် ၃၅ မီလီမီတာ ဖလင်လိပ် (Reel R-72)',
        description: 'သံချေးတက်နေသော အဝိုင်းပုံ သတ္တုဘူးထဲမှ ၁၉၇၂ ရက်စွဲတပ် ဖလင်လိပ်',
        current_owner_id: 'CHAR_001',
        current_location_id: 'LOC_001',
        narrative_role: 'ဇာတ်လမ်းတစ်ခုလုံး၏ အဓိက သက်သေခံပစ္စည်း',
      },
    ],
  };

  project.chapter_outline = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'မိုးစက်ကြားက ဖလင်ဘူးဟောင်း',
      objective: 'ကိုသက်နိုင် ၁၉၇၂ ဖလင်ဘူးကို တွေ့ရှိပြီး အလုပ်ခန်း၌ ပထမဆုံး စစ်ဆေးခြင်း',
      key_turning_point: 'ဖလင်ပေါ်တွင် မေသူဇာ၏ အဘိုးလက်မှတ်ပါ မြင်ကွင်းကို တွေ့မြင်ခြင်း',
      estimated_parts_count: 1,
      planned_parts: [
        {
          part_number: 1,
          title: 'ပန်းဆိုးတန်း စာအုပ်ဆိုင်နှင့် အလင်းစားပွဲ',
          narrative_objective: 'ဖလင်ဘူးဝယ်ယူခြင်းနှင့် Light table ပေါ်တွင် ပထမဆုံး ပုံရိပ်စစ်ဆေးခြင်း',
          expected_characters: ['ကိုသက်နိုင်'],
          location_id: 'LOC_001',
        },
      ],
      status: 'completed',
      approval_status: 'approved',
    },
    {
      chapter_id: 'CH_002',
      chapter_number: 2,
      title: 'ဗိုလ်တထောင်ဆိပ်ကမ်း၏ မှတ်စုစာအုပ်',
      objective: 'ကိုသက်နိုင်နှင့် မေသူဇာတို့ ပထမဆုံး တွေ့ဆုံခြင်း',
      key_turning_point: 'ဖလင်ကို လိုက်လံရှာဖွေနေသော အရိပ်မည်းတစ်ခုကို သတိထားမိခြင်း',
      estimated_parts_count: 1,
      planned_parts: [
        {
          part_number: 1,
          title: 'သတင်းစာတိုက်ရှေ့ မိုးရေထဲ',
          narrative_objective: 'မေသူဇာနှင့် စကားပြောဆိုခြင်း',
          expected_characters: ['ကိုသက်နိုင်', 'မေသူဇာ'],
          location_id: 'LOC_002',
        },
      ],
      status: 'not_started',
      approval_status: 'not_required',
    },
  ];

  const approvedPart1: PartRecord = {
    part_id: 'CH_001_PART_001',
    part_number: 1,
    title: 'ပန်းဆိုးတန်း စာအုပ်ဆိုင်နှင့် အလင်းစားပွဲ',
    narrative_objective: 'ဖလင်ဘူးဝယ်ယူခြင်းနှင့် Light table ပေါ်တွင် ပထမဆုံး ပုံရိပ်စစ်ဆေးခြင်း',
    version_id: 'VER_001',
    version_number: 1,
    status: 'approved',
    approval_status: 'approved',
    novel_text:
      'အောက်တိုဘာလ၏ မိုးနှောင်းစက်များသည် ပန်းဆိုးတန်းလမ်းမပေါ်ရှိ ကိုလိုနီခေတ် အုတ်နံရံဟောင်းများပေါ်သို့ မဆိုင်းမတွ ကျဆင်းနေသည်။ ကိုသက်နိုင်သည် စိုစွတ်နေသော မိုးကာအင်္ကျီအညိုရင့်ကို ခါချရင်း စာအုပ်အဟောင်းဆိုင်၏ သစ်သားတံခါးကို တွန်းဖွင့်လိုက်သည်။\n\nဆိုင်အတွင်း၌ စာရွက်ဟောင်းနံ့နှင့် ဖုန်နံ့တို့က မိုးအေးအေးနှင့် ရောနှောနေသည်။ ထောင့်ကျကျ စင်အောက်ဆုံးတန်းရှိ သတ္တုဘူးဝိုင်းတစ်ခုပေါ်တွင် သူ၏ အကြည့်ရပ်တန့်သွားသည်။ သံချေးတက်နေသော အဖုံးထောင့်၌ "R-72 · ၁၉၇၂" ဟု မင်အနက်ဖြင့် ရေးထိုးထားသည်။\n\n"ဒီဖလင်ဘူး ဘယ်က ရောက်လာတာလဲ ဦးလေး" ဟု ကိုသက်နိုင်က ဆိုင်ရှင်အဘိုးအိုကို မေးလိုက်သည်။ အဘိုးအိုက မျက်မှန်ကို နှာတံပေါ်သို့ ပင့်တင်ရင်း "မနေ့က ဆိပ်ကမ်းဘက်က အိမ်ဟောင်းတစ်အိမ် ရှင်းရင်း ပါလာတာကွဲ့" ဟု ဖြေသည်။\n\nညသန်းခေါင်ယံသို့ ရောက်သော် ကိုသက်နိုင်သည် မိမိ၏ ဖလင်ပြုပြင်ခန်းအတွင်းရှိ အလင်းစားပွဲ (Light Table) ပေါ်သို့ ထိုဖလင်လိပ်ကို ဖြန့်ချလိုက်သည်။ မှန်ဘီလူးမှတစ်ဆင့် ကြည့်လိုက်သောအခါ ၁၉၇၂ ခုနှစ် ရန်ကုန်မြစ်ကမ်းနား၌ ရပ်နေသည့် လူသုံးဦး၏ ပုံရိပ်နှင့်အတူ နောက်ခံတွင် မီးခိုးလုံးများ ထွက်ပေါ်နေသည်ကို ထိတ်လန့်ဖွယ် တွေ့မြင်လိုက်ရတော့သည်။',
    opening_state: '၁၉၉၈ အောက်တိုဘာ ညနေခင်း၊ ကိုသက်နိုင် ပန်းဆိုးတန်း စာအုပ်ဆိုင်ရှေ့သို့ ရောက်ရှိနေသည်။',
    ending_state: 'ကိုသက်နိုင်သည် အလင်းစားပွဲပေါ်၌ ၁၉၇၂ ဆိပ်ကမ်းမီးလောင်မှု ပုံရိပ်ပါ ဖလင်ကွက်ကို တွေ့ရှိပြီး မှင်တက်နေသည်။',
    part_summary: 'ကိုသက်နိုင်သည် ပန်းဆိုးတန်းစာအုပ်ဆိုင်မှ R-72 ဖလင်ဘူးကို ဝယ်ယူခဲ့ပြီး အလုပ်ခန်း၌ စစ်ဆေးရာ ၁၉၇၂ ဆိပ်ကမ်းပျောက်ဆုံးမှု သဲလွန်စကို တွေ့ရှိခဲ့သည်။',
    estimated_length: '420 words',
    continuity_report: { status: 'passed', checked_at: ts, issues: [] },
    quality_report: {
      score: 92,
      status: 'evaluated',
      overall_result: 'EXCELLENT',
      strengths: ['၁၉၉၈ ရန်ကုန်မြို့ မိုးရာသီလေထု ပေါ်လွင်ခြင်း', 'မြန်မာစကားပြေ စီးဆင်းမှု ချောမွေ့ခြင်း'],
      weaknesses: [],
      required_corrections: [],
      optional_improvements: [],
    },
    memory_update_proposal: {
      new_facts: ['R-72 ဖလင်လိပ်သည် ဆိပ်ကမ်းဘက်မှ အိမ်ဟောင်းတစ်အိမ်မှ ထွက်ပေါ်လာခြင်းဖြစ်သည်။'],
      character_changes: [],
      timeline_events: [],
      plot_thread_changes: [],
      location_changes: [],
      object_changes: [],
    },
    approved_at: ts,
    versions: [
      {
        version_id: 'VER_001',
        version_number: 1,
        created_at: ts,
        action_type: 'generated',
        revision_reason: null,
        status: 'approved',
        title: 'ပန်းဆိုးတန်း စာအုပ်ဆိုင်နှင့် အလင်းစားပွဲ',
        narrative_objective: 'ဖလင်ဘူးဝယ်ယူခြင်းနှင့် Light table ပေါ်တွင် ပထမဆုံး ပုံရိပ်စစ်ဆေးခြင်း',
        estimated_length: '420 words',
        novel_text:
          'အောက်တိုဘာလ၏ မိုးနှောင်းစက်များသည် ပန်းဆိုးတန်းလမ်းမပေါ်ရှိ ကိုလိုနီခေတ် အုတ်နံရံဟောင်းများပေါ်သို့ မဆိုင်းမတွ ကျဆင်းနေသည်။ ကိုသက်နိုင်သည် စိုစွတ်နေသော မိုးကာအင်္ကျီအညိုရင့်ကို ခါချရင်း စာအုပ်အဟောင်းဆိုင်၏ သစ်သားတံခါးကို တွန်းဖွင့်လိုက်သည်။...',
        opening_state: '၁၉၉၈ အောက်တိုဘာ ညနေခင်း',
        ending_state: 'ကိုသက်နိုင်သည် အလင်းစားပွဲပေါ်၌ ၁၉၇၂ ဆိပ်ကမ်းမီးလောင်မှု ပုံရိပ်ပါ ဖလင်ကွက်ကို တွေ့ရှိပြီး မှင်တက်နေသည်။',
        part_summary: 'R-72 ဖလင်ဘူး တွေ့ရှိမှု',
        continuity_report: { status: 'passed', checked_at: ts, issues: [] },
        quality_report: {
          score: 92,
          status: 'evaluated',
          overall_result: 'EXCELLENT',
          strengths: ['လေထုပေါ်လွင်ခြင်း'],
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
      },
    ],
  };

  const approvedPart2: PartRecord = {
    part_id: 'CH_002_PART_001',
    part_number: 1,
    title: 'သတင်းစာတိုက်ရှေ့ မိုးရေထဲ',
    narrative_objective: 'ကိုသက်နိုင်နှင့် မေသူဇာတို့ ပထမဆုံး တွေ့ဆုံပြီး မှတ်စုစာအုပ်နှင့် R-72 ဖလင်လိပ်ကို တိုက်ဆိုင်စစ်ဆေးခြင်း',
    version_id: 'VER_002',
    version_number: 1,
    status: 'approved',
    approval_status: 'approved',
    novel_text:
      'နံနက်ခင်း မိုးဖွဲဖွဲကြားတွင် ဗိုလ်တထောင်ဆိပ်ကမ်းအနီးရှိ သတင်းစာတိုက်ဟောင်းရှေ့၌ ကိုသက်နိုင် ရပ်စောင့်နေသည်။ မေသူဇာသည် နံ့သာရောင် ပိတ်အင်္ကျီနှင့် နက်ပြာရောင် ထဘီပေါ်တွင် မိုးစက်များ မစင်မီ ထီးအနက်ကို ပိတ်၍ အုတ်လှေကားအောက်သို့ ဝင်ရောက်လာခဲ့သည်။\n\n"ကိုသက်နိုင် ထင်ပါတယ်" ဟု မေသူဇာက အသံတိုးတိုးဖြင့် မေးလိုက်ပြီး လက်ထဲမှ သားရေဖုံး မှတ်စုစာအုပ်အဟောင်းကို တင်းတင်းဆုပ်ကိုင်ထားသည်။ ကိုသက်နိုင်က အညိုရင့်မိုးကာအင်္ကျီအိတ်ထဲမှ R-72 ဖလင်ဘူးပေါ်က အမှတ်အသားဓာတ်ပုံကို ထုတ်ပြလိုက်သည်။\n\nမေသူဇာ၏ မျက်ဝန်းများ တစ်ခဏမျှ ပြူးကျယ်သွားပြီး "ဒါ... အဘိုးရဲ့ နောက်ဆုံးရိုက်ကူးမှု နံပါတ်ပဲ" ဟု တုန်ယင်စွာ ရေရွတ်လိုက်သည်။ ထိုစဉ် လမ်းတစ်ဖက်မှ ကုတ်အင်္ကျီအမည်းဝတ် လူတစ်ဦးက သူတို့နှစ်ဦးကို စောင့်ကြည့်နေသည်ကို ကိုသက်နိုင်၏ မျက်မှန်မှန်ဘောင်ထောင့်မှ သတိထားမိလိုက်တော့သည်။',
    opening_state: 'ကိုသက်နိုင် ၁၉၇၂ ဖလင်ကွက်ကို တွေ့ရှိပြီးနောက် မေသူဇာနှင့် ဆက်သွယ်ချိန်းဆိုထားသည်။',
    ending_state: 'ကိုသက်နိုင်နှင့် မေသူဇာတို့ ပူးပေါင်းရန် သဘောတူညီကြပြီး လမ်းတစ်ဖက်မှ အရိပ်မည်း စောင့်ကြည့်သူကို သတိထားမိသွားသည်။',
    part_summary: 'ကိုသက်နိုင်နှင့် မေသူဇာတို့ တွေ့ဆုံ၍ R-72 ဖလင်နှင့် မှတ်စုစာအုပ်ကို တိုက်ဆိုင်စစ်ဆေးနိုင်ခဲ့ပြီး နောက်ယောင်ခံသူတစ်ဦးကို စတင်သတိပြုမိခဲ့သည်။',
    estimated_length: '380 words',
    continuity_report: { status: 'passed', checked_at: ts, issues: [] },
    quality_report: {
      score: 91,
      status: 'evaluated',
      overall_result: 'EXCELLENT (DEMO / MOCK DATA)',
      strengths: ['ဇာတ်ကောင်နှစ်ဦး တွေ့ဆုံခန်း သဘာဝကျခြင်း', '၁၉၉၈ ရန်ကုန်မြို့ ဝတ်စားဆင်ယင်မှု တိကျခြင်း'],
      weaknesses: [],
      required_corrections: [],
      optional_improvements: [],
    },
    memory_update_proposal: {
      new_facts: ['မေသူဇာ၏ အဘိုးမှတ်စုစာအုပ်ထဲမှ နံပါတ်သည် R-72 ဖလင်လိပ်နှင့် ကိုက်ညီသည်။'],
      character_changes: [],
      timeline_events: [],
      plot_thread_changes: [],
      location_changes: [],
      object_changes: [],
    },
    approved_at: ts,
    versions: [
      {
        version_id: 'VER_002',
        version_number: 1,
        created_at: ts,
        action_type: 'generated',
        revision_reason: null,
        status: 'approved',
        title: 'သတင်းစာတိုက်ရှေ့ မိုးရေထဲ',
        narrative_objective: 'မေသူဇာနှင့် စကားပြောဆိုခြင်း',
        estimated_length: '380 words',
        novel_text: 'မေသူဇာနှင့် ကိုသက်နိုင်တို့ ဗိုလ်တထောင်သတင်းစာတိုက်ရှေ့၌ တွေ့ဆုံခန်း။',
        opening_state: 'ကိုသက်နိုင် ၁၉၇၂ ဖလင်ကွက်ကို တွေ့ရှိပြီးနောက်',
        ending_state: 'လမ်းတစ်ဖက်မှ စောင့်ကြည့်သူကို သတိထားမိသွားသည်။',
        part_summary: 'R-72 နှင့် မှတ်စုစာအုပ် တိုက်ဆိုင်မှု',
        continuity_report: { status: 'passed', checked_at: ts, issues: [] },
        quality_report: {
          score: 91,
          status: 'evaluated',
          overall_result: 'EXCELLENT (DEMO / MOCK DATA)',
          strengths: ['ဇာတ်ကောင်တွေ့ဆုံခန်း ပေါ်လွင်ခြင်း'],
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
      },
    ],
  };

  project.chapter_outline[1].status = 'completed';
  project.chapter_outline[1].approval_status = 'approved';

  project.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'မိုးစက်ကြားက ဖလင်ဘူးဟောင်း',
      objective: 'ကိုသက်နိုင် ၁၉၇၂ ဖလင်ဘူးကို တွေ့ရှိပြီး အလုပ်ခန်း၌ ပထမဆုံး စစ်ဆေးခြင်း',
      status: 'completed',
      approval_status: 'approved',
      parts: [approvedPart1],
      chapter_summary: approvedPart1.part_summary,
      chapter_ending: approvedPart1.ending_state,
      approved_version_id: 'CHVER_001',
      approved_at: ts,
    },
    {
      chapter_id: 'CH_002',
      chapter_number: 2,
      title: 'ဗိုလ်တထောင်ဆိပ်ကမ်း၏ မှတ်စုစာအုပ်',
      objective: 'ကိုသက်နိုင်နှင့် မေသူဇာတို့ ပထမဆုံး တွေ့ဆုံခြင်း',
      status: 'completed',
      approval_status: 'approved',
      parts: [approvedPart2],
      chapter_summary: approvedPart2.part_summary,
      chapter_ending: approvedPart2.ending_state,
      approved_version_id: 'CHVER_002',
      approved_at: ts,
    },
  ];

  project.novel_ideas = [
    {
      idea_id: 'IDEA_001',
      title: sampleInput.title,
      genre: sampleInput.genre,
      main_theme: sampleInput.theme,
      core_premise: sampleInput.raw_idea,
      main_character_concept: sampleInput.main_characters,
      central_conflict: sampleInput.central_conflict,
      unique_hook: 'မီးလောင်ပျောက်ဆုံးသွားပြီဟု ထင်မှတ်ထားသော ၁၉၇၂ ဖလင်လိပ် R-72 ကို စာအုပ်အဟောင်းဆိုင်၌ ပြန်လည်တွေ့ရှိခြင်း။',
      short_synopsis: sampleInput.raw_idea,
      cinematic_appeal: '၁၉၉၈ ရန်ကုန် မိုးနှောင်းည အလင်းမှောင် Noir ရသနှင့် 35mm ဖလင်ပြုပြင်ခန်း မီးနီပတ်ဝန်းကျင်တို့သည် Google Flow AI ရုပ်ရှင်မြင်ကွင်းများအတွက် အထူးဆွဲဆောင်မှုရှိသည်။',
      setting_and_era: sampleInput.setting_and_era,
      planned_ending: sampleInput.planned_ending,
      is_favorite: true,
      approval_status: 'approved',
      source_tag: 'DEMO / MOCK DATA',
      created_at: ts,
      updated_at: ts,
    },
  ];
  project.selected_idea_id = 'IDEA_001';
  project.story_concept = {
    concept_summary: project.input_profile.initial_story_concept,
    logline: '၁၉၉၈ ရန်ကုန်မိုးနှောင်းညတွင် ဖလင်ပြုပြင်သူတစ်ဦးသည် ၁၉၇၂ ခုနှစ်က ပျောက်ဆုံးမှုသက်သေပါ ဖလင်လိပ်ဟောင်းကို တွေ့ရှိရာမှ အမှန်တရားကို စွန့်စားဖော်ထုတ်ရသည့် ဇာတ်လမ်း။',
    target_tone: 'Noir Literary Atmospheric',
    visual_direction: '35mm anamorphic grain, warm tungsten interiors against cool slate monsoon exteriors',
    approval_status: 'approved',
    rejection_reason: null,
    source_tag: 'DEMO / MOCK DATA',
    updated_at: ts,
  };
  project.complete_novel_review = {
    approval_status: 'approved',
    review_notes: 'အခန်း (၁) နှင့် အခန်း (၂) စာပေအရည်အသွေးနှင့် Continuity ကို စစ်ဆေးအတည်ပြုပြီးဖြစ်သည်။',
    approved_at: ts,
    rejected_reason: null,
  };

  project.scenes = [
    {
      scene_id: 'SCENE_001',
      scene_number: 1,
      source_chapter_id: 'CH_001',
      source_part_id: 'CH_001_PART_001',
      scene_title: 'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင် တွေ့ရှိမှု',
      location: 'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်',
      interior_or_exterior: 'INT',
      day_or_night: 'DUSK',
      characters: ['ကိုသက်နိုင်', 'ဆိုင်ရှင်အဘိုးအို'],
      action:
        'မိုးစိုနေသော မိုးကာအင်္ကျီကို ခါချရင်း ကိုသက်နိုင် ဆိုင်ထဲဝင်လာသည်။ စာအုပ်စင်အောက်ဆုံးတန်းမှ R-72 ဟု ရေးထားသော သံချေးတက် ဖလင်ဘူးဝိုင်းကို တွေ့ရှိပြီး ကောက်ယူစစ်ဆေးသည်။',
      dialogue: [
        { character: 'ကိုသက်နိုင်', parenthetical: 'စိတ်ဝင်တစား', line: 'ဒီဖလင်ဘူး ဘယ်က ရောက်လာတာလဲ ဦးလေး' },
        { character: 'ဆိုင်ရှင်အဘိုးအို', line: 'မနေ့က ဆိပ်ကမ်းဘက်က အိမ်ဟောင်းတစ်အိမ် ရှင်းရင်း ပါလာတာကွဲ့' },
      ],
      emotional_tone: 'Mysterious, quiet curiosity',
      scene_description: '1998 Yangon late monsoon dusk inside a dusty colonial-era secondhand bookstore lit by a single warm tungsten bulb.',
      approval_status: 'approved',
      source_tag: 'DEMO / MOCK DATA',
      created_at: ts,
      updated_at: ts,
    },
    {
      scene_id: 'SCENE_002',
      scene_number: 2,
      source_chapter_id: 'CH_001',
      source_part_id: 'CH_001_PART_001',
      scene_title: 'အလင်းစားပွဲပေါ်က ၁၉၇၂ ပုံရိပ်',
      location: 'ကိုသက်နိုင်၏ ဖလင်ပြုပြင်ခန်း',
      interior_or_exterior: 'INT',
      day_or_night: 'NIGHT',
      characters: ['ကိုသက်နိုင်'],
      action:
        'သန်းခေါင်ယံအချိန် ကိုသက်နိုင်သည် 35mm ဖလင်လိပ်ကို Light table ပေါ်ဖြန့်ချ၍ Loupe မှန်ဘီလူးဖြင့် ကြည့်ရှုစစ်ဆေးစဉ် မီးခိုးလုံးများကြားမှ လူသုံးဦးပုံရိပ်ကို တွေ့မြင်ပြီး မှင်တက်သွားသည်။',
      dialogue: [],
      emotional_tone: 'Tense revelation, noir solitude',
      scene_description: 'Midnight film restoration darkroom lit solely by the cool glow of a light table and dim red safelight.',
      approval_status: 'approved',
      source_tag: 'DEMO / MOCK DATA',
      created_at: ts,
      updated_at: ts,
    },
  ];

  project.shots = [
    {
      shot_id: 'SHOT_001',
      scene_id: 'SCENE_001',
      shot_number: 1,
      shot_duration: '5s',
      shot_type: 'Wide Establishing Shot',
      camera_angle: 'Eye-level',
      camera_movement: 'Slow push-in through wooden doorway',
      lens: '35mm anamorphic f/2.0',
      composition: 'Symmetrical wooden bookshelves framing Ko Thet Naing in damp brown raincoat entering from rain-streaked glass door',
      character_position: 'Center-left doorway stepping inward',
      character_action: 'Pushes open heavy teak door, shakes monsoon rain droplets off dark brown raincoat collar',
      facial_expression: 'Weary, observant focus behind black-rimmed glasses',
      environment: '1998 Yangon colonial-era secondhand bookstore, towering stacked Burmese paperbacks, warm hanging tungsten bulb',
      lighting: 'Single overhead warm tungsten pendant contrasting cool blue monsoon twilight outside doorway',
      color_palette: 'Deep teak brown, warm amber #D4AF37, slate rain blue',
      first_frame_prompt:
        'Cinematic 35mm film still, 1998 Yangon colonial secondhand bookstore interior at monsoon dusk, tall teak bookshelves packed with aged Burmese books, Burmese man mid-30s in wet brown raincoat and black-rimmed glasses standing at open wooden doorway shaking off rain, warm tungsten overhead bulb against cool blue rain outside, atmospheric dust motes, shallow depth of field, Leica cinema look, photorealistic, no text.',
      last_frame_prompt:
        'Cinematic 35mm film still, same 1998 Yangon secondhand bookstore interior, the Burmese man in wet brown raincoat and black-rimmed glasses now stepped three paces inside toward the lower bookshelf corner, warm tungsten light catching rain droplets on his shoulders, shallow depth of field, photorealistic.',
      motion_prompt:
        '0.0s-2.0s: Camera slowly pushes forward as Ko Thet Naing pushes the wooden door shut behind him, rain droplets sliding down his brown raincoat sleeves. 2.0s-3.5s: He exhales, adjusts his black-rimmed glasses with his right hand, and scans the lower wooden shelves. 3.5s-5.0s: His gaze locks onto a rusted circular metal film canister resting beneath stacked books.',
      dialogue: '',
      voice_direction: 'Silent atmospheric beat',
      sound_effects: 'Heavy wooden door creak, soft latch click, wet coat rustle',
      ambient_sound: 'Steady monsoon rain hitting tin roof outside',
      background_music: 'Low sustained cello note fading in softly',
      negative_prompt: 'modern smartphones, LED neon lights, plastic chairs, distorted hands, extra fingers, text overlays, watermark',
      continuity_notes: 'Ko Thet Naing wears wet brown raincoat, striped longyi, black-rimmed glasses.',
      approval_status: 'approved',
      source_tag: 'DEMO / MOCK DATA',
      updated_at: ts,
    },
    {
      shot_id: 'SHOT_002',
      scene_id: 'SCENE_001',
      shot_number: 2,
      shot_duration: '4s',
      shot_type: 'Close-Up (CU)',
      camera_angle: 'High-angle 45-degree',
      camera_movement: 'Subtle handheld drift',
      lens: '50mm macro',
      composition: 'Rusted round 35mm film tin centered in lower third, weathered fingers entering from right edge',
      character_position: 'Crouching beside bottom bookshelf',
      character_action: 'Reaches out and brushes dust off rusted film tin lid marked R-72',
      facial_expression: 'Hands only visible in frame',
      environment: 'Dusty bottom teak shelf of 1998 Yangon bookstore',
      lighting: 'Soft directional tungsten spill casting textured shadows across rusted tin',
      color_palette: 'Rust orange, aged brass, dark charcoal shadow',
      first_frame_prompt:
        'Macro 35mm cinematic close-up of a weathered rusted round metal 35mm film canister resting on a dusty wooden bookshelf in dim warm tungsten light, Burmese man fingers with faint darkroom chemical stains reaching toward the lid, fine dust particles, shallow depth of field, photorealistic.',
      last_frame_prompt:
        'Macro 35mm cinematic close-up, the same weathered Burmese man fingers wiping a streak of dust away from the rusted metal film canister lid revealing faint black ink markings R-72, warm amber rim lighting, photorealistic.',
      motion_prompt:
        '0.0s-1.5s: Camera drifts slightly closer as weathered fingers enter from frame right and touch the rusted film tin. 1.5s-3.2s: Thumb sweeps dust off the metal lid in a slow deliberate arc. 3.2s-4.0s: Fingers grip the edge of the canister to lift it from the shelf.',
      dialogue: 'ဒီဖလင်ဘူး ဘယ်က ရောက်လာတာလဲ ဦးလေး',
      voice_direction: 'Quiet, measured Burmese voice, slight curiosity',
      sound_effects: 'Dry dust brush, metallic tin scrape against wood',
      ambient_sound: 'Muffled rain on street outside',
      background_music: 'Subtle analog tape hum',
      negative_prompt: 'clean shiny modern metal, glossy CGI, blurry fingers, modern labels, watermark',
      continuity_notes: 'Matches brown coat sleeve cuff and faint film developer stains on Ko Thet Naing fingers.',
      approval_status: 'approved',
      source_tag: 'DEMO / MOCK DATA',
      updated_at: ts,
    },
    {
      shot_id: 'SHOT_003',
      scene_id: 'SCENE_002',
      shot_number: 1,
      shot_duration: '6s',
      shot_type: 'Medium Close-Up (MCU)',
      camera_angle: 'Low eye-level across light table',
      camera_movement: 'Slow orbital arc right-to-left',
      lens: '40mm anamorphic',
      composition: 'Ko Thet Naing leaning over glowing frosted-glass light table holding jewelers loupe to 35mm film strip',
      character_position: 'Seated leaning forward over restoration desk',
      character_action: 'Slides 35mm film strip across light table, presses loupe to eye, freezes in sudden shock',
      facial_expression: 'Calm focus shifting sharply to tense recognition',
      environment: 'Midnight film restoration darkroom, hanging 35mm reels in soft bokeh behind, red safelight accent',
      lighting: 'Cool daylight-balanced glow from light table illuminating face from below, dim crimson safelight behind',
      color_palette: 'Frosted white underlight, deep noir charcoal, muted crimson accent',
      first_frame_prompt:
        'Cinematic 35mm noir film still, midnight film restoration darkroom, Burmese man mid-30s with black-rimmed glasses leaning over an illuminated frosted-glass light table holding a 35mm film strip and small metal loupe magnifier, upward light table glow on his focused face, dim red safelight in background darkroom, hanging film strips in bokeh, photorealistic.',
      last_frame_prompt:
        'Cinematic 35mm noir film still, same darkroom and light table setup, Ko Thet Naing frozen motionless with the loupe lowered slightly from his eye, eyes widened in quiet shock staring at the illuminated 35mm film frame, cool light table glow on his face, photorealistic.',
      motion_prompt:
        '0.0s-2.5s: Camera orbits slowly left across the glowing light table while Ko Thet Naing slides the 35mm film strip frame by frame under his loupe. 2.5s-4.0s: His fingers stop abruptly on a frame. 4.0s-6.0s: He slowly lowers the loupe two inches, staring intensely at the glowing celluloid image without blinking.',
      dialogue: '',
      voice_direction: 'Silent tense realization',
      sound_effects: 'Soft celluloid film slide on glass, tiny mechanical clock tick',
      ambient_sound: 'Quiet midnight room tone, distant thunder rumble',
      background_music: 'Low tense piano chord resonating with slow decay',
      negative_prompt: 'digital monitor, computer screen, modern LED ring light, extra fingers, watermark',
      continuity_notes: 'Continues from Scene 001 with R-72 film strip unspooled onto the light table.',
      approval_status: 'approved',
      source_tag: 'DEMO / MOCK DATA',
      updated_at: ts,
    },
  ];

  project.shots = analyzeAndApplyShotSequenceTransitions(
    project,
    project.shots,
    project.scenes
  );

  project.story_memory = {
    permanent_facts: [
      {
        fact_id: 'FACT_001',
        fact: '၁၉၉၈ ခုနှစ်ဖြစ်သဖြင့် စမတ်ဖုန်းနှင့် ဒစ်ဂျစ်တယ်နည်းပညာ မရှိသေးပါ။',
        source_stage: 'STORY_BIBLE_APPROVAL',
        confirmed_at: ts,
        provenance: 'approved_architecture',
      },
      {
        fact_id: 'FACT_002',
        fact: 'R-72 ဖလင်လိပ်ထဲတွင် ၁၉၇၂ ဆိပ်ကမ်းမီးလောင်မှု ပုံရိပ်များ ပါဝင်သည်။',
        source_stage: 'CH_001:CH_001_PART_001',
        confirmed_at: ts,
        provenance: 'approved_part',
      },
      {
        fact_id: 'FACT_003',
        fact: 'မေသူဇာ၏ အဘိုးမှတ်စုစာအုပ်ထဲမှ နံပါတ်သည် R-72 ဖလင်လိပ်နှင့် ကိုက်ညီသည်။',
        source_stage: 'CH_002:CH_002_PART_001',
        confirmed_at: ts,
        provenance: 'approved_part',
      },
    ],
    character_states: structuredClone(project.characters),
    timeline: [
      {
        event_id: 'EVENT_001',
        event_description: 'ကိုသက်နိုင် ပန်းဆိုးတန်း စာအုပ်ဆိုင်၌ R-72 ဖလင်ဘူးကို တွေ့ရှိဝယ်ယူခြင်း',
        story_time: '၁၉၉၈ အောက်တိုဘာ ညနေ ၅:၃၀',
        location_id: 'LOC_001',
        involved_characters: ['CHAR_001'],
        chapter_id: 'CH_001',
        part_id: 'CH_001_PART_001',
        event_status: 'confirmed',
      },
      {
        event_id: 'EVENT_002',
        event_description: 'ကိုသက်နိုင်နှင့် မေသူဇာ ဗိုလ်တထောင်သတင်းစာတိုက်ရှေ့၌ တွေ့ဆုံခြင်း',
        story_time: '၁၉၉၈ အောက်တိုဘာ နောက်တစ်နေ့ နံနက် ၈:၁၅',
        location_id: 'LOC_002',
        involved_characters: ['CHAR_001', 'CHAR_002'],
        chapter_id: 'CH_002',
        part_id: 'CH_002_PART_001',
        event_status: 'confirmed',
      },
    ],
    active_plot_threads: [
      {
        thread_id: 'THREAD_001',
        title: '၁၉၇၂ ဆိပ်ကမ်းမီးလောင်မှုနှင့် R-72 ဖလင်လိပ်',
        description: 'ဖလင်ပေါ်က လူသုံးဦး မည်သူဖြစ်ကြောင်းနှင့် စောင့်ကြည့်နေသော အရိပ်မည်း မည်သူနည်း',
        introduced_in: { chapter_id: 'CH_001', part_id: 'CH_001_PART_001' },
        status: 'active',
        last_updated_at: ts,
        planned_resolution: 'အခန်း ၄ တွင် ဖော်ထုတ်မည်',
        resolution_reference: null,
      },
    ],
    resolved_plot_threads: [],
    visual_continuity: [
      {
        visual_id: 'VIS_001',
        subject_type: 'character',
        subject_id: 'CHAR_001',
        subject_name: 'ကိုသက်နိုင်',
        description: 'မျက်မှန်ဘောင်မဲ၊ မိုးကာအင်္ကျီအညိုရင့်၊ လက်ချောင်းများတွင် ဖလင်ဆေးရည်အစွန်းအထင်း',
        source_chapter_id: 'CH_001',
        source_part_id: 'CH_001_PART_001',
        updated_at: ts,
      },
    ],
    approved_part_summaries: [
      {
        chapter_id: 'CH_001',
        part_id: 'CH_001_PART_001',
        part_number: 1,
        title: approvedPart1.title,
        summary: approvedPart1.part_summary,
        ending_state: approvedPart1.ending_state,
      },
      {
        chapter_id: 'CH_002',
        part_id: 'CH_002_PART_001',
        part_number: 1,
        title: approvedPart2.title,
        summary: approvedPart2.part_summary,
        ending_state: approvedPart2.ending_state,
      },
    ],
    approved_chapter_summaries: [
      {
        chapter_id: 'CH_001',
        chapter_number: 1,
        title: 'မိုးစက်ကြားက ဖလင်ဘူးဟောင်း',
        summary: approvedPart1.part_summary,
        chapter_ending: approvedPart1.ending_state,
      },
      {
        chapter_id: 'CH_002',
        chapter_number: 2,
        title: 'ဗိုလ်တထောင်ဆိပ်ကမ်း၏ မှတ်စုစာအုပ်',
        summary: approvedPart2.part_summary,
        chapter_ending: approvedPart2.ending_state,
      },
    ],
    memory_version: 3,
  };

  project.complete_novel_review = {
    approval_status: 'approved',
    review_notes: 'အခန်း (၁) နှင့် အခန်း (၂) စာပေအရည်အသွေးနှင့် Continuity ကို စစ်ဆေးအတည်ပြုပြီးဖြစ်သည်။',
    approved_at: ts,
    rejected_reason: null,
    approved_version_id: 'NVER_001',
    draft_revision: 1,
  };

  project.workflow = {
    current_stage: 'ready_for_screenplay',
    current_chapter_id: 'CH_002',
    current_part_id: null,
    approval_status: 'approved',
    generation_status: 'idle',
    architecture_approved: true,
    outline_approved: true,
    bible_rejection_reason: null,
    outline_rejection_reason: null,
    screenplay_approval_status: 'approved',
    screenplay_rejection_reason: null,
  };

  const ciSample = applyCinematicIntelligenceToScenesAndShots(
    project,
    project.scenes,
    project.shots,
    buildCinematicIntelligenceFromProject(project)
  );
  project.cinematic_intelligence = ciSample.cinematicIntelligence;
  project.scenes = ciSample.scenes;
  project.shots = ciSample.shots;

  const sampleSnapshot = buildApprovedNovelSnapshotFromProject(
    project,
    project.complete_novel_review.review_notes,
    ts,
    'NVER_001',
    1
  );
  const sampleP1Run = createDefaultProcessExecutionState('process_01', ts);
  sampleP1Run.run_id = 'P1_SAMPLE_001';
  sampleP1Run.status = 'COMPLETED';
  sampleP1Run.progress_percent = 100;
  sampleP1Run.started_at = ts;
  sampleP1Run.completed_at = ts;
  sampleP1Run.current_stage_id = 'creating_story_bible';
  sampleP1Run.current_stage_number = 6;
  sampleP1Run.last_completed_stage_id = 'creating_story_bible';
  sampleP1Run.current_task = 'Novel Creation & Story Bible approved by user (NVER_001)';
  sampleP1Run.stages = sampleP1Run.stages.map((s) => ({
    ...s,
    status: 'completed',
    detail: 'Completed in Process 01 sample project',
  }));

  const sampleP2Run = createDefaultProcessExecutionState('process_02', ts);
  sampleP2Run.run_id = 'P2_SAMPLE_001';
  sampleP2Run.status = 'COMPLETED';
  sampleP2Run.progress_percent = 100;
  sampleP2Run.started_at = ts;
  sampleP2Run.completed_at = ts;
  sampleP2Run.current_stage_id = 'final_output_ready';
  sampleP2Run.current_stage_number = 16;
  sampleP2Run.last_completed_stage_id = 'final_output_ready';
  sampleP2Run.current_shot_number = project.shots.length;
  sampleP2Run.source_novel_snapshot_id = sampleSnapshot.snapshot_id;
  sampleP2Run.source_novel_version_id = sampleSnapshot.version_id ?? 'NVER_001';
  sampleP2Run.current_task = `Final Output Ready (${project.shots.length} shots × 3 prompt boxes)`;
  sampleP2Run.stages = sampleP2Run.stages.map((s) => ({
    ...s,
    status: 'completed',
    detail: 'Completed in Process 02 sample project',
  }));

  project.process_architecture = {
    process_01_status: 'user_approved',
    process_01_approved_at: ts,
    process_02_entry_mode: 'linked_process_01',
    process_02_source_snapshot: sampleSnapshot,
    process_02_unlocked_at: ts,
    last_synced_at: ts,
    process_01_run: sampleP1Run,
    process_02_run: sampleP2Run,
  };

  project.used_ids = [
    'IDEA_001',
    'BVER_001',
    'FACT_001',
    'FACT_002',
    'FACT_003',
    'EVENT_001',
    'EVENT_002',
    'THREAD_001',
    'VIS_001',
    'VER_001',
    'VER_002',
    'CHVER_001',
    'CHVER_002',
    'NVER_001',
    'SCENE_001',
    'SCENE_002',
    'SHOT_001',
    'SHOT_002',
    'SHOT_003',
  ];

  const sampleBp = buildBlueprintFromProjectFields(project, { source_tag: 'DEMO / MOCK DATA' });
  const sampleBpHash = computeBlueprintContentHash({
    main_story_info: sampleBp.main_story_info,
    story_structure: sampleBp.story_structure,
    character_architecture: sampleBp.character_architecture,
    world_building: sampleBp.world_building,
    plot_architecture: sampleBp.plot_architecture,
    ending_architecture: sampleBp.ending_architecture,
    chapter_outlines: sampleBp.chapter_outlines,
  });
  sampleBp.status = 'approved';
  sampleBp.current_version_number = 1;
  sampleBp.approved_version_number = 1;
  sampleBp.approved_version_id = 'BVER_001';
  sampleBp.approved_content_hash = sampleBpHash;
  sampleBp.migration_review_required = false;
  sampleBp.approved_at = ts;
  sampleBp.versions = [
    {
      version_id: 'BVER_001',
      version_number: 1,
      created_at: ts,
      action: 'approved',
      reason: 'Sample Studio Project Approved Canon',
      status: 'approved',
      content_hash: sampleBpHash,
      main_story_info: structuredClone(sampleBp.main_story_info),
      story_structure: structuredClone(sampleBp.story_structure),
      character_architecture: structuredClone(sampleBp.character_architecture),
      world_building: structuredClone(sampleBp.world_building),
      plot_architecture: structuredClone(sampleBp.plot_architecture),
      ending_architecture: structuredClone(sampleBp.ending_architecture),
      chapter_outlines: structuredClone(sampleBp.chapter_outlines),
    },
  ];
  project.story_blueprint = sampleBp;
  project.chapters = project.chapters.map((ch) => ({
    ...ch,
    source_blueprint_version: 1,
    source_blueprint_version_id: 'BVER_001',
    source_blueprint_hash: sampleBpHash,
    stale_against_blueprint: false,
    stale_reason: null,
  }));
  project.scenes = project.scenes.map((sc) => ({
    ...sc,
    source_blueprint_version: 1,
    source_blueprint_version_id: 'BVER_001',
    source_blueprint_hash: sampleBpHash,
    stale_against_blueprint: false,
    stale_reason: null,
  }));
  project.shots = project.shots.map((sh) => ({
    ...sh,
    source_blueprint_version: 1,
    source_blueprint_version_id: 'BVER_001',
    source_blueprint_hash: sampleBpHash,
    stale_against_blueprint: false,
    stale_reason: null,
  }));

  return project;
}

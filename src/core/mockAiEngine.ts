import { buildCharacterIdentityLock, normalizeSceneCharacterReferences, resolveShotDialogueSpeakerIds } from './characterIdentity';
import {
  allocateId,
  applyPartDraft,
  approveChapterTransaction,
  approveCompleteNovelTransaction,
  approvePartTransaction,
  approveStoryArchitecture,
  createEmptyProject,
  getPreviousApprovedEnding,
  nowIso,
} from './studioEngine';
import {
  applyCinematicIntelligenceToScenesAndShots,
  buildCinematicIntelligenceFromProject,
} from './cinematicIntelligence';
import { createDefaultProcessExecutionState } from './notificationStages';
import {
  buildBlueprintFromProjectFields,
  type BlueprintPayloadInput,
} from './blueprintEngine';
import type { PartPayload } from './studioEngine';
import type {
  BlueprintSectionKey,
  ChapterOutlineItem,
  CharacterRecord,
  ContinuityIssue,
  ContinuityReport,
  LocationRecord,
  NovelProject,
  PartRecord,
  QualityReport,
  SceneRecord,
  ShotRecord,
  StoryBible,
  StoryBlueprintRecord,
  StoryConceptState,
  StoryIdeaItem,
  StoryInputForm,
  StoryInputProfile,
  WorldBible,
  WorldRule,
} from './types';
import { createDefaultMyOwnStoryConfig } from './storyStudioConfig';
import {
  applyVisualStyleToShotRecord,
  buildCompactFrameStyleClause,
  buildGlobalVisualDirectionPrompt,
  normalizeVisualStyleConfig,
  resolveEffectiveVisualStyle,
} from './visualStyleConfig';

interface MockIdeaTemplate {
  title: string;
  genre: string;
  main_theme: string;
  core_premise: string;
  main_character_concept: string;
  central_conflict: string;
  unique_hook: string;
  short_synopsis: string;
  cinematic_appeal: string;
  setting_and_era: string;
  planned_ending: string;
  characters: Array<{
    name: string;
    age: string;
    role: string;
    appearance: string;
    personality: string;
    backstory: string;
    speech_pattern: string;
    arc_goal: string;
    clothing: string;
    possessions: string[];
  }>;
  locations: Array<{
    name: string;
    atmosphere: string;
    visual_details: string;
    story_significance: string;
  }>;
  world_era: string;
  world_social: string;
  world_rule_title: string;
  world_rule_desc: string;
  prop_name: string;
  prop_desc: string;
  authored_chapters?: Array<{
    title: string;
    objective: string;
    key_turning_point: string;
    part_title: string;
    part_objective: string;
    novel_text: string;
  }>;
}

const MOCK_IDEA_LIBRARY: MockIdeaTemplate[] = [
  {
    title: 'မိုးနှောင်းရွာသော ရန်ကုန်ည',
    genre: 'Literary Mystery · Noir Drama',
    main_theme: 'အမှတ်တရနှင့် သမိုင်းဖျောက်ဖျက်မှု၊ အနုပညာ၏ သစ္စာတရား',
    core_premise:
      '၁၉၉၈ ခုနှစ် ရန်ကုန်မြို့ မိုးနှောင်းကာလတွင် ရုပ်ရှင်ဟောင်းပြုပြင်သူ ကိုသက်နိုင်သည် မီးလောင်ပျက်စီးခဲ့သည်ဟု ယူဆရသော ၁၉၇၂ ခုနှစ် ၃၅ မီလီမီတာ ဖလင်လိပ် R-72 ကို စာအုပ်အဟောင်းဆိုင်၌ တွေ့ရှိရာမှ နှစ်ပေါင်းနှစ်ဆယ်ကျော် ဖုံးကွယ်ထားသော ဆိပ်ကမ်းပျောက်ဆုံးမှု အမှန်တရားကို ဖော်ထုတ်ရသည်။',
    main_character_concept:
      'ကိုသက်နိုင် (၃၄ နှစ်၊ ဖလင်ပြုပြင်သူ — မျက်မှန်ဘောင်မဲနှင့် မိုးကာအင်္ကျီအညိုရင့်) နှင့် မေသူဇာ (၂၇ နှစ်၊ သတင်းစာတိုက် သုတေသီ — ဆံပင်တိုဂုတ်ဝဲနှင့် နံ့သာရောင်ပိတ်အင်္ကျီ)',
    central_conflict:
      'သမိုင်းသက်သေပါ R-72 ဖလင်လိပ်ကို ထာဝရဖျက်ဆီးလိုသော အင်အားစုနှင့် ရုပ်ရှင်ရုံဟောင်း၌ အများရှေ့ ပြသလိုသူ ကိုသက်နိုင်တို့ကြားက အားပြိုင်မှု။',
    unique_hook:
      'ဖလင်ကွက်တစ်ခုချင်းစီပေါ်တွင် ရိုက်ကူးသူ ဦးဘမြင့်က ကုဒ်နံပါတ်ဖြင့် ချန်ထားခဲ့သော ၁၉၇၂ ဆိပ်ကမ်းမီးလောင်မှု သက်သေပုံရိပ်။',
    short_synopsis:
      'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်မှ ဝယ်ယူလာသော သံချေးတက် ဖလင်ဘူးဟောင်းထဲတွင် ၁၉၇၂ ခုနှစ် ရန်ကုန်ဆိပ်ကမ်း ပျောက်ဆုံးမှု၏ သဲလွန်စများ ပါဝင်နေသည်။ ကိုသက်နိုင်သည် ဖလင်ဒါရိုက်တာကြီး၏ မြေးဖြစ်သူ မေသူဇာနှင့် ပူးပေါင်း၍ မိုးရေစက်များကြားမှ ရန်ကုန်မြို့ဟောင်း၏ လျှို့ဝှက်တံခါးများကို ဖွင့်လှစ်ရတော့သည်။',
    cinematic_appeal:
      'ကိုလိုနီခေတ် အုတ်တိုက်ဟောင်းများ၊ မီးသီးဝါအလင်းရောင်၊ မှောင်မိုက်ခန်း Light Table အလင်းပြန်မှုနှင့် 35mm Noir ရသတို့ကြောင့် Flow AI ရုပ်ရှင်မြင်ကွင်းများအဖြစ် ပြောင်းလဲရာတွင် အထူးထင်ရှားသည်။',
    setting_and_era: '၁၉၉၈ ခုနှစ် အောက်တိုဘာလ၊ ရန်ကုန်မြို့ — ပန်းဆိုးတန်း၊ ဗိုလ်တထောင်ဆိပ်ကမ်းနှင့် ဝဇီရာရုံဟောင်း',
    planned_ending: 'မုန်တိုင်းညတွင် ဝဇီရာရုံဟောင်း၏ ၃၅ မီလီမီတာ စက်ခန်းမှ R-72 ဖလင်လိပ်ကို အောင်မြင်စွာ ဖွင့်လှစ်ပြသနိုင်ပြီး အမှန်တရား ပေါ်ပေါက်သွားခြင်း။',
    characters: [
      {
        name: 'ကိုသက်နိုင်',
        age: '34',
        role: 'Protagonist · Film Archivist',
        appearance: 'အသားညို၊ မျက်မှန်ဘောင်မဲတပ်ဆင်ထားသူ၊ လက်ချောင်းများတွင် ဖလင်ဆေးရည်အစွန်းအထင်းရှိသူ',
        personality: 'စူးစမ်းလိုစိတ်ပြင်းထန်ပြီး စကားနည်းသော်လည်း မဟုတ်မခံတတ်သူ',
        backstory: 'ရုပ်ရှင်ရုံဟောင်းတစ်ခုတွင် ကြီးပြင်းခဲ့ပြီး ပျက်စီးနေသော ဖလင်ဟောင်းများကို ပြုပြင်ထိန်းသိမ်းသူ',
        speech_pattern: 'တည်ငြိမ်၍ တိုတိုတုတ်တုတ် ပြောဆိုတတ်သူ',
        arc_goal: '၁၉၇၂ ဖလင်လိပ် R-72 ၏ အမှန်တရားကို မပျက်စီးမီ ပြန်လည်ဖော်ထုတ်ရန်',
        clothing: 'မိုးကာအင်္ကျီအညိုရင့်နှင့် လုံချည်ကွက်စိပ်',
        possessions: ['၁၉၇၂ ဖလင်ဘူးဟောင်း R-72', 'အိတ်ဆောင် Loupe မှန်ဘီလူး'],
      },
      {
        name: 'မေသူဇာ',
        age: '27',
        role: 'Deuteragonist · Archival Researcher',
        appearance: 'ဆံပင်တို ဂုတ်ဝဲ၊ မျက်ဝန်းစူးရှပြီး ပိတ်ချောအင်္ကျီနှင့် ထဘီရိုးရိုး ဝတ်ဆင်တတ်သူ',
        personality: 'ထက်မြက်ပြီး အချက်အလက်တိကျမှုကို တန်ဖိုးထားသူ',
        backstory: '၁၉၇၂ ခုနှစ်တွင် ပျောက်ဆုံးခဲ့သော ရုပ်ရှင်ဒါရိုက်တာကြီး၏ မြေးဖြစ်သူ',
        speech_pattern: 'မေးခွန်းများကို အစီအစဉ်တကျ မေးမြန်းတတ်သူ',
        arc_goal: 'အဘိုးဖြစ်သူ၏ နောက်ဆုံးရိုက်ကူးမှု အမှန်တရားကို ရှာဖွေရန်',
        clothing: 'နံ့သာရောင် ပိတ်အင်္ကျီနှင့် နက်ပြာရောင်ထဘီ',
        possessions: ['အဘိုး၏ သားရေဖုံးမှတ်စုစာအုပ်'],
      },
    ],
    locations: [
      {
        name: 'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်',
        atmosphere: 'စာရွက်ဟောင်းနံ့၊ မိုးရေစက်သံနှင့် အဝါရောင်မီးသီးအလင်း',
        visual_details: 'မျက်နှာကြက်မြင့် သစ်သားစင်များ၊ သံချေးတက်နေသော ဖလင်ဘူးများ၊ မိုးစိုနေသော ပြတင်းပေါက်',
        story_significance: 'R-72 ဖလင်လိပ် စတင်တွေ့ရှိရာနေရာ',
      },
      {
        name: 'ကိုသက်နိုင်၏ ဖလင်ပြုပြင်ခန်း',
        atmosphere: 'မှောင်မိုက်ခန်းမီးနီနှင့် ဓာတုဆေးရည်နံ့',
        visual_details: 'Light table အလင်းစားပွဲ၊ Loupe မှန်ဘီလူး၊ နံရံတွင် ချိတ်ထားသော ၃၅ မီလီမီတာ ဖလင်ကွင်းများ',
        story_significance: 'ဖလင်ပေါ်က ၁၉၇၂ ပုံရိပ်များကို ပထမဆုံး စစ်ဆေးသည့်နေရာ',
      },
    ],
    world_era: '၁၉၉၈ ခုနှစ် အောက်တိုဘာလ၊ ရန်ကုန်မြို့လယ်ကောင်နှင့် ဆိပ်ကမ်းဧရိယာ',
    world_social: 'မိုးနှောင်းရာသီ ညနေခင်းများ၊ လမ်းမီးတိုင်ဝါများ၊ စက္ကူနှင့် ဖလင်ခေတ်',
    world_rule_title: '၁၉၉၈ နည်းပညာကန့်သတ်ချက်',
    world_rule_desc: 'စမတ်ဖုန်း၊ ဒစ်ဂျစ်တယ်ကင်မရာနှင့် မြန်နှုန်းမြင့်အင်တာနက် မရှိသေးပါ။ ကြိုးဖုန်းနှင့် Analog ဖလင်စက်များသာ ရှိသည်။',
    prop_name: '၁၉၇၂ ခုနှစ် ၃၅ မီလီမီတာ ဖလင်လိပ် (Reel R-72)',
    prop_desc: 'သံချေးတက်နေသော အဝိုင်းပုံ သတ္တုဘူးထဲမှ ၁၉၇၂ ရက်စွဲတပ် ဖလင်လိပ်',
  },
  {
    title: 'ဧရာဝတီမြစ်ဆုံမှ နာရီစင်',
    genre: 'Historical Sci-Fi · Folklore Thriller',
    main_theme: 'အချိန်ကာလ၏ အကြွေးနှင့် မျိုးဆက်သစ်တို့၏ ကတိသစ္စာ',
    core_premise:
      'မြစ်ကြီးနားမြို့အထက်ပိုင်း ဧရာဝတီမြစ်ကမ်းရှိ ရေအောက်မြုပ်နေသော ကိုလိုနီခေတ် နာရီစင်ဟောင်းသည် ဆယ်စုနှစ်သုံးခုလျှင် တစ်ကြိမ် ရေစစ်ချိန်၌ ပေါ်ထွက်လာတတ်ပြီး မြစ်ကြောင်းတိုင်းတာရေး အင်ဂျင်နီယာ မင်းသုတ သည် ထိုနာရီစင်ထဲမှ ၁၉၄၅ ခုနှစ် သံသေတ္တာတစ်လုံးကို တွေ့ရှိရာမှ မြို့လူထု ဖုံးကွယ်ထားသော အတိတ်နှင့် ရင်ဆိုင်ရသည်။',
    main_character_concept:
      'မင်းသုတ (၃၁ နှစ်၊ မြစ်ကြောင်းတိုင်းတာရေး အင်ဂျင်နီယာ — ရေစိုခံ ဂျာကင်အစိမ်းရင့်နှင့် မြေပုံအိတ်) နှင့် ခင်စန္ဒာ (၂၈ နှစ်၊ ဒေသခံသမိုင်းပြတိုက်မှူး)',
    central_conflict:
      'မြစ်ရေပြန်တက်မလာမီ ၁၉၄၅ သံသေတ္တာထဲက ရွာဟောင်းပြောင်းရွှေ့မှု စာချုပ်အစစ်ကို ကယ်တင်လိုသူများနှင့် မြစ်ကမ်းစီမံကိန်းအတွက် ဖျောက်ဖျက်လိုသူများကြားက အချိန်လုပြိုင်ပွဲ။',
    unique_hook:
      'ရေအောက်မှ ပြန်ပေါ်လာသော ကြေးနီနာရီစင်၏ ချိန်သီးသည် ရေစစ်ချိန် ၇၂ နာရီအတွင်းသာ လည်ပတ်နေပြီး မြစ်ရေပြန်တက်လာသည်နှင့် ရပ်တန့်သွားခြင်း။',
    short_synopsis:
      'နွေဦးကာလ ဧရာဝတီမြစ်ရေစစ်ချိန်တွင် မြစ်လယ်ကျွန်းစပ်၌ ကြေးနီနာရီစင်ထိပ်ဖျား ပေါ်ထွက်လာသည်။ မင်းသုတနှင့် ခင်စန္ဒာတို့သည် နာရီစင်အတွင်းမှ သံချေးကိုက်သော့ခလောက်ကို ဖွင့်လိုက်သောအခါ မျိုးဆက်သုံးဆက်စာ ဖုံးကွယ်ထားသော မိသားစုရာဇဝင်နှင့် မြစ်ကြောင်းလျှို့ဝှက်ချက်ကို တွေ့ရှိကြသည်။',
    cinematic_appeal:
      'မြစ်မြူခိုးများ၊ ရေအောက်မှ ထွက်ပေါ်လာသော ရေညှိတက် ကြေးနီနာရီစင်၊ မီးအိမ်အလင်းနှင့် ဧရာဝတီကမ်းပါး နေဝင်ဆည်းဆာတို့သည် Epic Visual Shots များ ဖန်တီးရန် အကောင်းဆုံးဖြစ်သည်။',
    setting_and_era: '၂၀၀၄ ခုနှစ် နွေဦး၊ ဧရာဝတီမြစ်အထက်ပိုင်းနှင့် မြစ်ဆုံကျေးရွာဟောင်း',
    planned_ending: 'နာရီစင် ရေအောက်ပြန်မမြုပ်မီ သမိုင်းဝင်စာချုပ်နှင့် ဓာတ်ပုံများကို ရွာသူရွာသားများရှေ့၌ တရားဝင် ဖော်ထုတ်နိုင်ခြင်း။',
    characters: [
      {
        name: 'မင်းသုတ',
        age: '31',
        role: 'Protagonist · Hydrological Engineer',
        appearance: 'အသားလတ်၊ မုတ်ဆိတ်မွေးပါးပါး၊ ရေစိုခံ ကင်းဗတ်ဂျာကင်အစိမ်းရင့်နှင့် လည်သာမြေပုံအိတ်လွယ်ထားသူ',
        personality: 'လက်တွေ့ဆန်သော်လည်း ရှေးဟောင်းသမိုင်းအပေါ် ရိုသေတန်ဖိုးထားသူ',
        backstory: 'ဧရာဝတီမြစ်ကြောင်း တိုင်းတာရေးစီမံကိန်းအတွက် ပထမဆုံးအကြိမ် တာဝန်ကျလာသူ',
        speech_pattern: 'ရှင်းလင်းပြတ်သားပြီး နည်းပညာအသုံးအနှုန်းများ ရောနှောပြောတတ်သူ',
        arc_goal: 'ရေအောက်နာရီစင်ထဲမှ သံသေတ္တာလျှို့ဝှက်ချက်ကို အချိန်မီ ဖော်ထုတ်ရန်',
        clothing: 'ကင်းဗတ်ဂျာကင်အစိမ်းရင့်နှင့် ဂျင်းဘောင်းဘီအနက်',
        possessions: ['ကြေးနီသံလိုက်အိမ်မြှောင်', 'ရေစိုခံမြေပုံဘူး'],
      },
      {
        name: 'ခင်စန္ဒာ',
        age: '28',
        role: 'Deuteragonist · Local Historian',
        appearance: 'ဆံထုံးရိုးရိုး၊ ကချင်ရိုးရာလွယ်အိတ်နှင့် ရှမ်းဘောင်းဘီအနက် ဝတ်ဆင်တတ်သူ',
        personality: 'သတ္တိရှိပြီး ရပ်ရွာသမိုင်းကို စောင့်ရှောက်လိုသူ',
        backstory: '၁၉၄၅ ခုနှစ်က နာရီစင်စောင့်ကြီး၏ မြစ်မဖြစ်သူ',
        speech_pattern: 'နွေးထွေးသော်လည်း မေးခွန်းထုတ်ရာတွင် စူးရှသူ',
        arc_goal: 'ရွာဟောင်းမြေစာချုပ်အစစ်ကို ပြန်လည်ရရှိရန်',
        clothing: 'မီးခိုးရောင် သိုးမွေးအင်္ကျီနှင့် ကချင်ရိုးရာလုံချည်',
        possessions: ['၁၉၄၅ ကြေးနီသော့ချောင်း'],
      },
    ],
    locations: [
      {
        name: 'ရေစစ်ချိန် ကြေးနီနာရီစင်',
        atmosphere: 'မြစ်မြူခိုးအေး၊ ရေညှိနံ့နှင့် ကြေးနီချိန်သီးသံ',
        visual_details: 'မြစ်လယ်သဲသောင်ပေါ် ထိုးထွက်နေသော ရေညှိတက် ၁၉၃၀ ခုနှစ် ကိုလိုနီအုတ်နာရီစင်',
        story_significance: '၁၉၄၅ သံသေတ္တာ သိမ်းဆည်းထားရာ ဗဟိုနေရာ',
      },
      {
        name: 'မြစ်ဆုံသမိုင်းပြတိုက်ငယ်',
        atmosphere: 'သစ်သားကြမ်းခင်းသံနှင့် မီးအိမ်ဝါရောင်',
        visual_details: 'မြစ်ကြောင်းမြေပုံဟောင်းများ၊ ဖန်ဘောင်သွင်း အဖြူအမည်းဓာတ်ပုံများ',
        story_significance: 'သမိုင်းအထောက်အထားများ တိုက်ဆိုင်စစ်ဆေးရာ နေရာ',
      },
    ],
    world_era: '၂၀၀၄ ခုနှစ် မတ်လ၊ မြစ်ကြီးနားအထက်ပိုင်း ဧရာဝတီမြစ်ဝှမ်း',
    world_social: 'မြစ်ရိုးတစ်လျှောက် ရေလုပ်သားများနှင့် ရိုးရာသမိုင်းထိန်းသိမ်းသူများ',
    world_rule_title: '၇၂ နာရီ ရေစစ်ချိန်ကန့်သတ်ချက်',
    world_rule_desc: 'နာရီစင်အောက်ခြေခန်းသည် နွေဦးရေစစ်ချိန် ၇၂ နာရီအတွင်းသာ ရေမဝင်ဘဲ ဝင်ရောက်နိုင်သည်။',
    prop_name: '၁၉၄၅ ကြေးနီသော့နှင့် သံသေတ္တာ',
    prop_desc: 'နာရီစင်နံပါတ် ၁၂ အောက်တွင် ဝှက်ထားသော ရေလုံကြေးနီသေတ္တာ',
  },
  {
    title: 'ရှမ်းတောင်တန်း လက်ဖက်ခြံ၏ မြူခိုးည',
    genre: 'Gothic Suspense · Family Drama',
    main_theme: 'မိသားစုဂုဏ်သိက္ခာ၊ အတိတ်၏အပြစ်ကြွေးနှင့် ခွင့်လွှတ်ခြင်း',
    core_premise:
      'ကလောမြို့အနီးရှိ နှစ်တစ်ရာသက်တမ်းရှိသော ထင်းရှူးဝိုင်း လက်ဖက်ခြံစံအိမ်ကြီးသို့ အမွေခွဲဝေရန် ပြန်လည်ရောက်ရှိလာသော မြေးမလေး နှင်းဝေသည် မီးဖိုဆောင်အောက်ထပ်ရှိ အလုံပိတ် လက်ဖက်ခြောက်သိုလှောင်ခန်းထဲမှ ပဟေဠိဆန်သော ဒိုင်ယာရီတစ်အုပ်ကို တွေ့ရှိပြီးနောက် မိသားစုဝင်တိုင်း၏ ဖုံးကွယ်ထားမှုများကို ဖော်ထုတ်မိသည်။',
    main_character_concept:
      'နှင်းဝေ (၂၆ နှစ်၊ ဗိသုကာပညာရှင် — မိုးပြာရောင်မာဖလာနှင့် မှတ်စုစာအုပ်) နှင့် ဦးထွန်းလင်း (၅၈ နှစ်၊ စံအိမ်ထိန်းသိမ်းသူ)',
    central_conflict:
      'စံအိမ်ကြီးကို ရောင်းချပြီး အတိတ်ကို မြေမြှုပ်လိုသော ဦးလေးဖြစ်သူများနှင့် အဘွား၏ နောက်ဆုံးဆန္ဒနှင့် ပျောက်ဆုံးခဲ့သော မိသားစုအမှန်တရားကို ဖော်ထုတ်လိုသူ နှင်းဝေတို့ကြားက ပဋိပက္ခ။',
    unique_hook:
      'ညသန်းခေါင်တိုင်း စံအိမ်အနောက်ဘက် ထင်းရှူးတောစပ်၌ မှိတ်တုတ်မှိတ်တုတ် ပေါ်လာတတ်သော မီးအိမ်အဝါရောင်နှင့် လက်ဖက်ခြောက်ဘူးထဲက စာရွက်ပိုင်းများ။',
    short_synopsis:
      'မြူခိုးများ ပိန်းပိတ်နေသော ကလောတောင်ပေါ်စံအိမ်ကြီးတွင် မိသားစုအမွေဆက်ခံပွဲည၌ လျှပ်စစ်မီးများ ပြတ်တောက်သွားသည်။ နှင်းဝေသည် ဖယောင်းတိုင်အလင်းဖြင့် စံအိမ်၏ ဗိသုကာပုံစံဟောင်းကို လိုက်လံစစ်ဆေးရာ နံရံနှစ်ထပ်ကြားမှ လျှို့ဝှက်ခန်းတစ်ခုကို ရှာဖွေတွေ့ရှိတော့သည်။',
    cinematic_appeal:
      'ထင်းရှူးတောမြူခိုး၊ ကိုလိုနီခေတ် ကျောက်သားမီးလင်းဖို၊ ဖယောင်းတိုင်အလင်းနှင့် နံရံလျှို့ဝှက်ခန်းတို့သည် Suspense Cinematography အတွက် အထူးသင့်လျော်သည်။',
    setting_and_era: '၁၉၉၅ ခုနှစ် ဒီဇင်ဘာ ဆောင်းရာသီ၊ ရှမ်းပြည်နယ် ကလောမြို့ တောင်ကုန်းစံအိမ်',
    planned_ending: 'လျှို့ဝှက်ခန်းထဲမှ အဘွား၏ မူရင်းသေတမ်းစာနှင့် မိသားစုအမှန်တရား ပေါ်ပေါက်ကာ လက်ဖက်ခြံကို ရပ်ရွာပညာရေးခြံအဖြစ် ထိန်းသိမ်းနိုင်ခြင်း။',
    characters: [
      {
        name: 'နှင်းဝေ',
        age: '26',
        role: 'Protagonist · Heritage Architect',
        appearance: 'ဆံပင်ရှည်စုစည်းထားသူ၊ သိုးမွေးအင်္ကျီအဖြူနှင့် မိုးပြာရောင်မာဖလာပတ်ထားသူ',
        personality: 'စိတ်ရှည်သည်းခံတတ်ပြီး ဗိသုကာအသေးစိတ်များကို မျက်စိလျင်သူ',
        backstory: 'ရန်ကုန်တွင် ဗိသုကာပညာသင်ကြားခဲ့ပြီး အဘွားဆုံးပါးပြီးမှ တောင်ပေါ်စံအိမ်သို့ ပြန်လာသူ',
        speech_pattern: 'ယဉ်ကျေးသိမ်မွေ့သော်လည်း အမှန်တရားမေးမြန်းရာတွင် မယိမ်းယိုင်သူ',
        arc_goal: 'စံအိမ်ကြီး၏ လျှို့ဝှက်ခန်းနှင့် အဘွား၏ သေတမ်းစာအစစ်ကို ရှာဖွေရန်',
        clothing: 'သိုးမွေးအင်္ကျီအဖြူ၊ မာဖလာအပြာနုနှင့် ထဘီအညိုရင့်',
        possessions: ['စံအိမ်ဗိသုကာပုံကြမ်းစာလိပ်', 'ကြေးနီဓာတ်မီး'],
      },
      {
        name: 'ဦးထွန်းလင်း',
        age: '58',
        role: 'Supporting · Estate Caretaker',
        appearance: 'ဦးထုပ်အညိုဆောင်းထားပြီး မျက်နှာပေါ်တွင် နေလောင်ဒဏ်ရာအမာရွတ်ရှိသူ',
        personality: 'သစ္စာရှိသော်လည်း အတိတ်က အဖြစ်အပျက်ကို ထုတ်ဖော်ပြောဆိုရန် တွန့်ဆုတ်နေသူ',
        backstory: 'နှစ်ပေါင်းလေးဆယ်ကြာ လက်ဖက်ခြံစံအိမ်ကို စောင့်ရှောက်လာသူ',
        speech_pattern: 'တောင်ပေါ်လေသံဖြင့် ညင်သာစွာ ပြောဆိုသူ',
        arc_goal: 'နှင်းဝေကို ဘေးအန္တရာယ်မှ ကာကွယ်ပေးရန်',
        clothing: 'သက္ကလပ်ကုတ်အင်္ကျီမီးခိုးရောင်နှင့် ရှမ်းဘောင်းဘီ',
        possessions: ['သိုလှောင်ခန်းသော့တွဲ'],
      },
    ],
    locations: [
      {
        name: 'ထင်းရှူးဝိုင်း လက်ဖက်ခြံစံအိမ်',
        atmosphere: 'မြူခိုးအေး၊ ထင်းရှူးရနံ့နှင့် မီးလင်းဖိုမီးခိုးနံ့',
        visual_details: 'ကျောက်သားအုတ်နံရံ၊ ကျွန်းလှေကားကွေ့နှင့် နှင်းခဲနေသော မှန်ပြတင်းပေါက်များ',
        story_significance: 'မိသားစုပဋိပက္ခနှင့် လျှို့ဝှက်ခန်း တည်ရှိရာနေရာ',
      },
      {
        name: 'အောက်ထပ် လက်ဖက်ခြောက်သိုလှောင်ခန်း',
        atmosphere: 'လက်ဖက်ခြောက်ရနံ့သင်းပြီး အေးစက်မှောင်မိုက်နေသည်',
        visual_details: 'သစ်သားလက်ဖက်သေတ္တာစင်များနှင့် နံရံနောက်ကွယ်မှ လျှို့ဝှက်တံခါး',
        story_significance: 'အဘွား၏ ဒိုင်ယာရီနှင့် သေတမ်းစာ တွေ့ရှိရာနေရာ',
      },
    ],
    world_era: '၁၉၉၅ ခုနှစ် ဒီဇင်ဘာလ၊ ရှမ်းပြည်နယ် ကလောမြို့',
    world_social: 'တောင်ပေါ်စိုက်ပျိုးရေးမိသားစုကြီးများနှင့် ရိုးရာအမွေဆက်ခံမှုဓလေ့',
    world_rule_title: 'ဆောင်းရာသီ မြူခိုးနှင့် မီးပြတ်တောက်မှု',
    world_rule_desc: 'မုန်တိုင်းတိုက်ခတ်ချိန်တွင် တောင်ပေါ်လျှပ်စစ်မီး ပြတ်တောက်လေ့ရှိပြီး ဖယောင်းတိုင်နှင့် မီးအိမ်သာ အားကိုးရသည်။',
    prop_name: '၁၉၆၈ ခုနှစ် သားရေဖုံး ဒိုင်ယာရီနှင့် ဗိသုကာပုံကြမ်း',
    prop_desc: 'နံရံနှစ်ထပ်ကြား လျှို့ဝှက်ခန်းတည်နေရာ ညွှန်ပြထားသော စာအုပ်',
  },
  {
    title: 'ပုဂံညချမ်း၏ ကြေးမုံဟောင်း',
    genre: 'Historical Mystery · Poetic Drama',
    main_theme: 'သမိုင်းအမွေအနှစ်နှင့် သစ္စာတရား',
    core_premise:
      'ပုဂံနေဝင်ဆည်းဆာအောက်တွင် ရှေးဟောင်းသုတေသီ သုတသည် အုတ်ဇရပ်ဟောင်းထဲမှ ကြေးမုံတစ်ချပ်ကို တွေ့ရှိပြီး ပြတိုက်မှူး ကြည်ပြာနှင့် ပူးပေါင်း၍ မြို့တည်သမိုင်းအမှန်ကို ဖော်ထုတ်တင်ပြနိုင်ခဲ့သည့် သမိုင်းလျှို့ဝှက်ဆန်းကြယ် ဝတ္ထုဖြစ်သည်။',
    main_character_concept:
      'သုတ (၂၉ နှစ်၊ ရှေးဟောင်းသုတေသီ — ဝါညိုရောင်ချည်အင်္ကျီ) နှင့် ကြည်ပြာ (၂၆ နှစ်၊ ပုဂံပြတိုက်မှူး — နံ့သာရောင်ပိတ်အင်္ကျီနှင့် ကြေးမီးအိမ်)',
    central_conflict:
      'နှစ်ရာချီ ကွယ်ပျောက်နေသော ကြေးမုံနောက်ကျောမှ ကမ္ပည်းစာသားနှင့် ကျောက်စာအပိုင်းအစကို မုန်တိုင်းမတိုင်မီ ဆက်စပ်ဖော်ထုတ်ရန် ကြိုးပမ်းမှု။',
    unique_hook:
      'ရာစုနှစ်ပေါင်းများစွာ ကွယ်ပျောက်နေသော ကြေးမုံနောက်ကျောမှ ကမ္ပည်းစာသားနှင့် ကျောက်စာအပိုင်းအစ နှစ်ခုဆုံစည်းမှသာ ပုဂံမြို့တည်သမိုင်းအမှန် ပေါ်ထွက်လာခြင်း။',
    short_synopsis:
      'ပုဂံနေဝင်ဆည်းဆာအောက်တွင် တွေ့ရှိသော ကြေးမုံဟောင်းနှင့် ကျောက်စာအပိုင်းအစကို မီးအိမ်ရောင်အောက်၌ ဆက်စပ်ဖော်ထုတ်ကာ မြို့တည်သမိုင်းအမှန်ကို အများရှေ့တင်ပြနိုင်ခဲ့ပုံ။',
    cinematic_appeal:
      'ပုဂံနေဝင်ဆည်းဆာအလင်း၊ အုတ်ဇရပ်ဟောင်း၊ ကြေးမုံအလင်းပြန်မှုနှင့် ကြေးမီးအိမ်ဝါရောင်တို့ဖြင့် ဖွဲ့စည်းထားသည်။',
    setting_and_era: 'ပုဂံရှေးဟောင်းယဉ်ကျေးမှုနယ်မြေ — အုတ်ဇရပ်ဟောင်းနှင့် ပုဂံပြတိုက်',
    planned_ending:
      'မုန်တိုင်းလွန်နံနက်ခင်း၌ ထိုသမိုင်းအမွေအနှစ်ကို အများရှေ့တင်ပြနိုင်ခဲ့ခြင်း။',
    characters: [
      {
        name: 'သုတ',
        age: '29',
        role: 'Protagonist · Archaeologist',
        appearance: 'အသားလတ်၊ ဝါညိုရောင်ချည်အင်္ကျီနှင့် မှတ်စုစာအုပ်ကိုင်ဆောင်ထားသူ',
        personality: 'စိတ်ရှည်တည်ငြိမ်ပြီး သမိုင်းအထောက်အထားကို မြတ်နိုးသူ',
        backstory: 'ပုဂံရှေးဟောင်းသုတေသနလုပ်ငန်းတွင် တာဝန်ထမ်းဆောင်နေသူ',
        speech_pattern: 'တည်ငြိမ်သိမ်မွေ့စွာ ပြောဆိုတတ်သူ',
        arc_goal: 'ကြေးမုံဟောင်းပေါ်က ကမ္ပည်းစာသားအဓိပ္ပာယ်ကို ဖော်ထုတ်ရန်',
        clothing: 'ဝါညိုရောင်ချည်အင်္ကျီနှင့် ယောပုဆိုး',
        possessions: ['ကြေးမုံဟောင်း', 'မှတ်စုစာအုပ်'],
      },
      {
        name: 'ကြည်ပြာ',
        age: '26',
        role: 'Deuteragonist · Museum Curator',
        appearance: 'နံ့သာရောင်ပိတ်အင်္ကျီနှင့် ကြေးမီးအိမ်ကိုင်ဆောင်ထားသူ',
        personality: 'ထက်မြက်၍ ကျောက်စာပညာတွင် ကျွမ်းကျင်သူ',
        backstory: 'ပုဂံပန်းချီနှင့် ကျောက်စာပြတိုက်မှူးအဖြစ် တာဝန်ယူထားသူ',
        speech_pattern: 'ရှင်းလင်းပြတ်သားစွာ ရှင်းပြတတ်သူ',
        arc_goal: 'ကျောက်စာအပိုင်းအစနှင့် ကြေးမုံသမိုင်းကို ဆက်စပ်အတည်ပြုရန်',
        clothing: 'နံ့သာရောင်ပိတ်အင်္ကျီနှင့် နီညိုရောင်ထဘီ',
        possessions: ['ကြေးမီးအိမ်', 'ကျောက်စာအပိုင်းအစ'],
      },
    ],
    locations: [
      {
        name: 'ဧရာဝတီကမ်းနား အုတ်ဇရပ်ဟောင်း',
        atmosphere: 'နေဝင်ဆည်းဆာအလင်းနွေးနှင့် အုတ်နံရံဟောင်းအငွေ့အသက်',
        visual_details: 'ပုဂံအုတ်တိုင်ဟောင်းများ၊ ကြေးမုံပြန်အလင်းနှင့် သဲလမ်းကြောင်း',
        story_significance: 'ကြေးမုံဟောင်း စတင်တွေ့ရှိရာနေရာ',
      },
      {
        name: 'ပုဂံရှေးဟောင်းစာကြည့်တိုက်',
        atmosphere: 'မီးအိမ်ဝါရောင်နှင့် ကျောက်စာမင်ကူးစာရွက်နံ့',
        visual_details: 'သစ်သားစားပွဲရှည်၊ ကြေးမီးအိမ်နှင့် ကျောက်စာအပိုင်းအစများ',
        story_significance: 'သမိုင်းအမှန်ကို ဆက်စပ်ဖော်ထုတ်ရာနေရာ',
      },
    ],
    world_era: 'ပုဂံရှေးဟောင်းယဉ်ကျေးမှုနယ်မြေ၊ ညချမ်းနှင့် မုန်တိုင်းလွန်နံနက်ခင်း',
    world_social: 'ရှေးဟောင်းသုတေသီများနှင့် ဒေသခံအမွေအနှစ်ထိန်းသိမ်းသူများ',
    world_rule_title: 'သမိုင်းအထောက်အထား တိကျမှုစည်းမျဉ်း',
    world_rule_desc: 'ကြေးမုံနောက်ကျောကမ္ပည်းနှင့် ကျောက်စာအပိုင်းအစ နှစ်ခုဆုံမှသာ မြို့တည်သမိုင်းကို ဖတ်ရှုနိုင်သည်။',
    prop_name: 'ကြေးမုံဟောင်းနှင့် ကျောက်စာအပိုင်းအစ',
    prop_desc: 'နောက်ကျော၌ ရှေးဟောင်းကမ္ပည်းစာ ရေးထိုးထားသော ကြေးမုံ',
    authored_chapters: [
      {
        title: 'နေဝင်ဆည်းဆာအောက်က ကြေးမုံဟောင်း',
        objective: 'သုတ သည် အုတ်ဇရပ်ဟောင်းထဲမှ ကြေးမုံဟောင်းနှင့် ကမ္ပည်းစာသားကို စတင်တွေ့ရှိခြင်း',
        key_turning_point: 'ကြေးမုံနောက်ကျောရှိ ကွယ်ပျောက်နေသော ကမ္ပည်းစာသားကို တွေ့မြင်ခြင်း',
        part_title: 'အုတ်ဇရပ်ဟောင်းထဲက တွေ့ရှိမှု',
        part_objective: 'ကြေးမုံတစ်ချပ်ကို တွေ့ရှိပြီး ကမ္ပည်းစာသားကို ဖတ်ရှုခြင်း',
        novel_text:
          'ပုဂံနေဝင်ဆည်းဆာအောက်ဝယ် ရှေးဟောင်းသုတေသီသုတသည် အုတ်ဇရပ်ဟောင်းထဲမှ ကြေးမုံတစ်ချပ်ကို တွေ့ရှိခဲ့လေသည်။ ကြေးမုံနောက်ကျောရှိ ကွယ်ပျောက်နေသော ကမ္ပည်းစာသားက နှစ်ရာချီဖုံးကွယ်ထားသည့် သစ္စာတရားကို ညွှန်ပြနေ၏။',
      },
      {
        title: 'အလင်းပြန်သော မြို့တည်သမိုင်း',
        objective: 'ကြည်ပြာနှင့် ပူးပေါင်း၍ ကျောက်စာအပိုင်းအစကို ဆက်စပ်ပြီး အများရှေ့တင်ပြခြင်း',
        key_turning_point: 'မြို့တည်သမိုင်းအမှန် ပြန်လည်ထွန်းလင်းလာခြင်း',
        part_title: 'မုန်တိုင်းလွန်နံနက်ခင်း တင်ပြမှု',
        part_objective: 'ကျောက်စာဆက်စပ်အောင်မြင်ပြီး အများရှေ့တင်ပြခြင်း',
        novel_text:
          'ပြတိုက်မှူးကြည်ပြာနှင့် ပူးပေါင်း၍ မီးအိမ်ရောင်အောက်၌ ကျောက်စာအပိုင်းအစကို ဆက်စပ်လိုက်သော် မြို့တည်သမိုင်းအမှန် ပြန်လည်ထွန်းလင်းလာသည်။ မုန်တိုင်းလွန်နံနက်ခင်း၌ ထိုအမွေအနှစ်ကို အများရှေ့တင်ပြနိုင်ခဲ့၏။',
      },
    ],
  },
];

function selectTemplatesForBatch(batchIndex: number, hint?: string): MockIdeaTemplate[] {
  const cleanHint = (hint || '').trim().toLowerCase();
  const len = MOCK_IDEA_LIBRARY.length;
  const start = ((batchIndex % len) + len) % len;
  const explicitlyRequested = cleanHint
    ? MOCK_IDEA_LIBRARY.find((template) => cleanHint.includes(template.title.toLowerCase()))
    : undefined;
  // Exactly one template is selected for each request. Explicit title hints can select a demo fixture;
  // otherwise Generate Again advances the rotating library.
  const ordered = [
    explicitlyRequested ?? (batchIndex === 0 && len >= 4
      ? MOCK_IDEA_LIBRARY[0]
      : batchIndex === 1 && len >= 4
      ? MOCK_IDEA_LIBRARY[1]
      : MOCK_IDEA_LIBRARY[start]),
  ];

  if (!cleanHint) return ordered;

  // Customize first returned idea subtly to incorporate optional user topic hint while keeping full rich structure
  const cleanDisplayHint = hint!
    .replace(/\b(?:Theme|Genre)\s*:\s*/gi, '')
    .replace(/\s*\|\s*/g, ' · ')
    .trim();
  const first = structuredClone(ordered[0]);
  if (cleanDisplayHint) {
    first.unique_hook = `${first.unique_hook} (${cleanDisplayHint} ကို အဓိကဦးတည်ဖော်ပြထားသည်)`;
    first.short_synopsis = `${first.short_synopsis} — ${cleanDisplayHint} အကြောင်းအရာကို အထူးပေါ်လွင်စေရန် ဖန်တီးထားသည်။`;
  }
  return [first];
}

export function generateMockStoryIdeas(
  project: NovelProject,
  hint?: string,
  batchIndex = 0
): StoryIdeaItem[] {
  const ts = nowIso();
  const templates = selectTemplatesForBatch(batchIndex, hint);
  return templates.map((tpl) => {
    const ideaId = allocateId(project, 'IDEA');
    return {
      idea_id: ideaId,
      title: tpl.title,
      genre: tpl.genre,
      main_theme: tpl.main_theme,
      core_premise: tpl.core_premise,
      main_character_concept: tpl.main_character_concept,
      central_conflict: tpl.central_conflict,
      unique_hook: tpl.unique_hook,
      short_synopsis: tpl.short_synopsis,
      cinematic_appeal: tpl.cinematic_appeal,
      setting_and_era: tpl.setting_and_era,
      planned_ending: tpl.planned_ending,
      is_favorite: false,
      approval_status: 'generated',
      source_tag: 'DEMO / MOCK DATA',
      created_at: ts,
      updated_at: ts,
    };
  });
}

export function generateMockStoryConcept(
  project: NovelProject,
  selectedIdea?: StoryIdeaItem | null
): StoryConceptState {
  const ts = nowIso();
  const idea =
    selectedIdea ??
    project.novel_ideas.find((i) => i.idea_id === project.selected_idea_id) ??
    project.novel_ideas[0] ??
    null;

  const globalVisualDirection = buildGlobalVisualDirectionPrompt(project.visualStyleConfig);

  if (project.chatgpt_import?.confirmation_status === 'confirmed') {
    const ed = project.chatgpt_import.edited_metadata;
    const parsed = project.chatgpt_import.parsed_data;
    const title = ed.title.trim() || parsed.title;
    const synopsis = ed.synopsis.trim() || parsed.synopsis;
    return {
      concept_summary: `${title} (${ed.genre || parsed.genre.join(', ')}) — ${synopsis}\n\n[Imported from ChatGPT (${project.chatgpt_import.original_filename})]\nOriginal Story Length: ${project.chatgpt_import.original_story_immutable.length} characters`,
      logline: `${ed.setting_and_era || parsed.setting_and_era} · ${ed.central_conflict || parsed.central_conflict}`,
      target_tone: [ed.story_tone, ed.narrative_perspective].filter(Boolean).join(' · ') || 'Cinematic Atmospheric',
      visual_direction: `${globalVisualDirection}${ed.custom_style_instructions ? ` · ${ed.custom_style_instructions}` : ''}`,
      approval_status: 'pending_user_approval',
      rejection_reason: null,
      source_tag: 'USER INPUT',
      updated_at: ts,
    };
  }

  if (idea) {
    return {
      concept_summary: `${idea.title} (${idea.genre}) — ${idea.core_premise}\n\nအဓိကဇာတ်ကောင်များ: ${idea.main_character_concept}\nပင်မပဋိပက္ခ: ${idea.central_conflict}\nထူးခြားဆွဲဆောင်မှု: ${idea.unique_hook}`,
      logline: `${idea.setting_and_era} တွင် ${idea.central_conflict} ကို ရင်ဆိုင်ဖြေရှင်းရင်း ${idea.main_theme} ကို ဖော်ကျူးသည့် မြန်မာရုပ်ရှင်ဝတ္ထုရှည်။`,
      target_tone: project.story_input.tone_and_pov || 'Literary Cinematic Atmospheric · Third-person limited',
      visual_direction: `${globalVisualDirection} — ${idea.cinematic_appeal} [DEMO / MOCK DATA]`,
      approval_status: 'pending_user_approval',
      rejection_reason: null,
      source_tag: 'DEMO / MOCK DATA',
      updated_at: ts,
    };
  }

  const raw = project.story_input.raw_idea.trim() || MOCK_IDEA_LIBRARY[0].core_premise;
  const title = project.story_input.title.trim() || project.project.title || 'မိုးနှောင်းရွာသော ရန်ကုန်ည';
  return {
    concept_summary: `${title} — ${raw}\n\n[DEMO / MOCK DATA: Local Mock Engine မှ ဖန်တီးထားသော ဇာတ်လမ်းသဘောတရား ဖြစ်ပါသည်။]`,
    logline: `${title}: ${project.story_input.central_conflict || 'အတိတ်က လျှို့ဝှက်ချက်နှင့် အမှန်တရား ရှာဖွေမှု'}`,
    target_tone: project.story_input.tone_and_pov || 'Literary Atmospheric',
    visual_direction: `${globalVisualDirection} · Rich Burmese period textures [DEMO / MOCK DATA]`,
    approval_status: 'pending_user_approval',
    rejection_reason: null,
    source_tag: project.story_input.raw_idea.trim() ? 'USER INPUT' : 'DEMO / MOCK DATA',
    updated_at: ts,
  };
}

export function interpretMockStoryInput(input: StoryInputForm): StoryInputProfile {
  const ts = nowIso();
  const title = input.title.trim() || 'မိုးနှောင်းရွာသော ရန်ကုန်ည';
  const genres = input.genre
    ? input.genre.split(',').map((g) => g.trim()).filter(Boolean)
    : ['Literary Mystery', 'Drama'];
  const chars = input.main_characters
    ? input.main_characters.split(',').map((c) => c.trim()).filter(Boolean)
    : ['ကိုသက်နိုင်', 'မေသူဇာ'];

  const missing: StoryInputProfile['missing_information_report'] = [];
  if (!input.setting_and_era.trim()) {
    missing.push({
      field: 'setting_and_era',
      question_my: 'ဇာတ်လမ်းဖြစ်ပွားသည့် ခေတ်ကာလနှင့် မြို့/ဒေသကို တိကျစွာ သတ်မှတ်လိုပါသလား။',
      importance: 'recommended',
      status: 'missing',
      user_answer: null,
    });
  }
  if (!input.planned_ending.trim()) {
    missing.push({
      field: 'planned_ending',
      question_my: 'ဝတ္ထုအဆုံးသတ်တွင် မည်သို့ ဇာတ်သိမ်းစေလိုပါသနည်း။',
      importance: 'recommended',
      status: 'missing',
      user_answer: null,
    });
  }

  return {
    extracted_title: title,
    extracted_genres: genres,
    extracted_setting: input.setting_and_era.trim() || '၁၉၉၈ ခုနှစ်၊ ရန်ကုန်မြို့',
    extracted_themes: input.theme
      ? input.theme.split(',').map((t) => t.trim()).filter(Boolean)
      : ['အမှတ်တရနှင့် အမှန်တရား'],
    extracted_characters: chars,
    extracted_conflict:
      input.central_conflict.trim() || 'အတိတ်က လျှို့ဝှက်ချက်ကို ဖော်ထုတ်လိုသူနှင့် ဖုံးကွယ်လိုသူကြားက ပဋိပက္ခ',
    extracted_ending:
      input.planned_ending.trim() || 'အမှန်တရား ပေါ်ပေါက်၍ ဇာတ်ကောင်များ ငြိမ်းချမ်းမှုရရှိခြင်း',
    user_defined_facts: [
      `ဇာတ်လမ်းခေါင်းစဉ်: ${title}`,
      `အဓိကစိတ်ကူး: ${input.raw_idea.slice(0, 140)}`,
    ],
    ai_suggestions: [
      '[DEMO / MOCK DATA] ခေတ်ကာလနှင့် ဝတ်စားဆင်ယင်မှု Visual Continuity ကို Story Bible တွင် တိကျစွာ သတ်မှတ်ရန်။',
      '[DEMO / MOCK DATA] အခန်းတစ်ခန်းလျှင် အပိုင်း ၂ ပိုင်းဖြင့် စိတ်ဝင်စားဖွယ် Cliffhanger အဆုံးသတ်များ ထည့်သွင်းရန်။',
    ],
    contradictions_detected: [],
    initial_story_concept:
      `${title} သည် ${genres.join(', ')} အမျိုးအစား မြန်မာဝတ္ထုရှည်ဖြစ်ပြီး ${chars.join(' နှင့် ')} တို့၏ ဇာတ်ကြောင်းကို ရုပ်ရှင်ဆန်သော မြင်ကွင်းများဖြင့် ဖန်တီးထားသည်။ [DEMO / MOCK DATA]`,
    missing_information_report: missing,
    validated_at: ts,
  };
}

function findMatchingTemplate(project: NovelProject): MockIdeaTemplate {
  const selectedIdeaTitle = project.novel_ideas
    .find((i) => i.idea_id === project.selected_idea_id)
    ?.title.trim();
  const candidates = [
    project.story_input.title.trim(),
    selectedIdeaTitle || '',
    project.project.title.trim(),
  ].filter(Boolean);
  for (const candidate of candidates) {
    const matched = MOCK_IDEA_LIBRARY.find((tpl) => tpl.title === candidate);
    if (matched) return matched;
  }
  return MOCK_IDEA_LIBRARY[0];
}

export function buildMockStoryArchitecture(
  project: NovelProject,
  notes?: string
): {
  title: string;
  genre: string[];
  story_bible: Omit<StoryBible, 'status' | 'confirmed_facts' | 'approved_at'>;
  characters: CharacterRecord[];
  world: Omit<WorldBible, 'status'>;
  chapter_outline: ChapterOutlineItem[];
  initial_plot_threads: Array<{
    thread_id: string;
    title: string;
    description: string;
    planned_resolution: string;
  }>;
} {
  const cfg = project.my_own_story_config ?? createDefaultMyOwnStoryConfig(project.story_input);
  const tpl = findMatchingTemplate(project);
  const title =
    project.story_input.title.trim() ||
    (project.project.title !== 'Untitled Story' && !project.project.title.startsWith('ဝတ္ထုသစ်')
      ? project.project.title
      : tpl.title);
  const prefs = project.writing_preferences;
  const genreList =
    prefs?.genres && prefs.genres.length > 0
      ? prefs.genres
      : cfg.foundation.genres.length > 0
      ? cfg.foundation.genres
      : project.story_input.genre.trim()
      ? project.story_input.genre.split(',').map((g) => g.trim()).filter(Boolean)
      : tpl.genre.split('·').map((g) => g.trim());

  const premise =
    project.story_concept.concept_summary.trim() ||
    project.story_input.raw_idea.trim() ||
    tpl.core_premise;

  const targetChapters = Math.max(
    2,
    Math.min(
      200,
      Number(project.story_input.target_chapters) ||
        cfg.writing_structure.custom_chapter_count ||
        3
    )
  );

  const configuredLocations = cfg.world_building.locations.filter((l) => l.name.trim());
  const locations: LocationRecord[] =
    configuredLocations.length > 0
      ? configuredLocations.map((loc, idx) => {
          const regionLabel = [loc.city_town_village, loc.country].filter(Boolean).join(', ');
          return {
            location_id: `LOC_${String(idx + 1).padStart(3, '0')}`,
            name: loc.name.trim(),
            atmosphere: [
              regionLabel,
              loc.is_fictional
                ? 'Fictional cinematic world atmosphere'
                : 'Authentic grounded regional atmosphere',
            ]
              .filter(Boolean)
              .join(' — '),
            visual_details: loc.description.trim() || tpl.locations[0].visual_details,
            story_significance: loc.is_main_location
              ? 'Main Story Location'
              : 'Important Story Location',
          };
        })
      : tpl.locations.map((loc, idx) => ({
          location_id: `LOC_${String(idx + 1).padStart(3, '0')}`,
          name: loc.name,
          atmosphere: loc.atmosphere,
          visual_details: loc.visual_details,
          story_significance: loc.story_significance,
        }));

  const configuredChars = cfg.characters_config.profiles.filter((c) => c.name.trim());
  const characters: CharacterRecord[] =
    configuredChars.length > 0
      ? configuredChars.map((c, idx) => ({
          character_id: `CHAR_${String(idx + 1).padStart(3, '0')}`,
          character_name: c.name.trim(),
          identity: {
            age: c.age.trim() || null,
            role: idx === 0 ? 'Protagonist (User Defined)' : 'Key Character (User Defined)',
            appearance: c.appearance.trim() || tpl.characters[idx % tpl.characters.length].appearance,
            personality:
              c.personality.trim() || tpl.characters[idx % tpl.characters.length].personality,
            backstory: c.background.trim() || tpl.characters[idx % tpl.characters.length].backstory,
            speech_pattern:
              [c.skills_abilities, c.strengths_weaknesses].filter(Boolean).join(' · ') ||
              tpl.characters[idx % tpl.characters.length].speech_pattern,
            arc_goal:
              [c.goals_motivations, c.character_arc, c.personal_goals].filter(Boolean).join(' — ') ||
              tpl.characters[idx % tpl.characters.length].arc_goal,
          },
          current_state: {
            location_id: locations[idx % locations.length]?.location_id ?? 'LOC_001',
            location_name: locations[idx % locations.length]?.name ?? 'Main Location',
            physical_condition: 'ကျန်းမာ',
            emotional_condition: c.inner_fears.trim() || 'စိတ်အားထက်သန်',
            knowledge: [
              c.fears_secrets.trim(),
              c.character_secrets.trim(),
              `${tpl.prop_name} နှင့် ပတ်သက်သော ကနဦးသဲလွန်စ`,
            ].filter(Boolean),
            relationships: c.relationships.trim()
              ? [
                  {
                    target_character_id: configuredChars[idx === 0 ? 1 : 0]
                      ? `CHAR_${String((idx === 0 ? 2 : 1)).padStart(3, '0')}`
                      : 'CHAR_REL',
                    target_character_name:
                      configuredChars[idx === 0 ? 1 : 0]?.name.trim() || 'Key Relation',
                    relation_type: c.rivalries.trim() ? 'Dynamic / Rivalry' : 'Story Relationship',
                    dynamic_notes: [c.relationships.trim(), c.rivalries.trim()]
                      .filter(Boolean)
                      .join(' · '),
                  },
                ]
              : [],
            possessions: [c.skills_abilities.trim() || tpl.prop_name].filter(Boolean),
            clothing:
              c.appearance.trim() || tpl.characters[idx % tpl.characters.length].clothing,
          },
          state_history: [],
        }))
      : tpl.characters.map((c, idx) => ({
          character_id: `CHAR_${String(idx + 1).padStart(3, '0')}`,
          character_name: c.name,
          identity: {
            age: c.age,
            role: c.role,
            appearance: c.appearance,
            personality: c.personality,
            backstory: c.backstory,
            speech_pattern: c.speech_pattern,
            arc_goal: c.arc_goal,
          },
          current_state: {
            location_id: locations[idx % locations.length]?.location_id ?? 'LOC_001',
            location_name: locations[idx % locations.length]?.name ?? 'Main Location',
            physical_condition: 'ကျန်းမာ',
            emotional_condition: 'သိလိုစိတ်ပြင်းပြ',
            knowledge: [`${tpl.prop_name} နှင့် ပတ်သက်သော ကနဦးသဲလွန်စ`],
            relationships:
              idx === 0 && tpl.characters[1]
                ? [
                    {
                      target_character_id: 'CHAR_002',
                      target_character_name: tpl.characters[1].name,
                      relation_type: 'Investigative Partner',
                      dynamic_notes: 'ယုံကြည်မှု စတင်တည်ဆောက်နေဆဲ',
                    },
                  ]
                : [],
            possessions: c.possessions,
            clothing: c.clothing,
          },
          state_history: [],
        }));

  const chapterThemes = [
    {
      title: 'မိုးစက်ကြားက ပထမသဲလွန်စ',
      obj: `${characters[0].character_name} သည် ${locations[0].name} ၌ ${tpl.prop_name} ကို စတင်တွေ့ရှိစစ်ဆေးခြင်း`,
      tp: `${tpl.prop_name} ပေါ်မှ လျှို့ဝှက်ကုဒ်ကို တွေ့မြင်ခြင်း`,
      p1Title: 'တံခါးခေါက်သံနှင့် တွေ့ရှိမှု',
      p1Obj: `${locations[0].name} သို့ ရောက်ရှိပြီး ပစ္စည်းကို တွေ့ရှိခြင်း`,
      p2Title: 'အလင်းအောက်က အတိတ်ပုံရိပ်',
      p2Obj: `${locations[1]?.name || locations[0].name} ၌ အသေးစိတ်စစ်ဆေးရာမှ ထိတ်လန့်ဖွယ်ရာ တွေ့ရှိခြင်း`,
    },
    {
      title: 'လျှို့ဝှက်မဟာမိတ်နှင့် နောက်ယောင်ခံသူ',
      obj: `${characters[0].character_name} နှင့် ${characters[1]?.character_name || 'မဟာမိတ်'} တို့ ပထမဆုံး တွေ့ဆုံပူးပေါင်းခြင်း`,
      tp: 'သဲလွန်စကို လုယူလိုသူ အရိပ်မည်းတစ်ခု ပေါ်ထွက်လာခြင်း',
      p1Title: 'မိုးရေထဲက ချိန်းဆိုမှု',
      p1Obj: 'သဲလွန်စနှစ်ခုကို တိုက်ဆိုင်စစ်ဆေးခြင်း',
      p2Title: 'လမ်းတစ်ဖက်က ခြေသံ',
      p2Obj: 'နောက်ယောင်ခံသူကို သတိထားမိပြီး တိမ်းရှောင်ခြင်း',
    },
    {
      title: 'အမှန်တရား၏ နောက်ဆုံးတံခါး',
      obj: 'ပဋိပက္ခ၏ အထွတ်အထိပ်သို့ ရောက်ရှိပြီး အဓိကလျှို့ဝှက်ချက်ကို ဖော်ထုတ်ခြင်း',
      tp: 'မူရင်းသက်သေကို အများရှေ့၌ အောင်မြင်စွာ ဖော်ပြနိုင်ခြင်း',
      p1Title: 'အမှောင်ထုထဲက ရင်ဆိုင်မှု',
      p1Obj: 'အတားအဆီးများကြားမှ သက်သေကို ကာကွယ်ခြင်း',
      p2Title: 'အလင်းပြန်သော နံနက်ခင်း',
      p2Obj: tpl.planned_ending,
    },
  ];

  const useAuthoredChapters = Boolean(
    tpl.authored_chapters &&
      tpl.authored_chapters.length > 0 &&
      cfg.field_sources['writing_structure.novel_length'] !== 'user'
  );

  const chapter_outline: ChapterOutlineItem[] = useAuthoredChapters
    ? tpl.authored_chapters!.map((authored, idx) => {
        const chNum = idx + 1;
        return {
          chapter_id: `CH_${String(chNum).padStart(3, '0')}`,
          chapter_number: chNum,
          title: authored.title,
          objective: authored.objective,
          key_turning_point: authored.key_turning_point,
          estimated_parts_count: 1,
          planned_parts: [
            {
              part_number: 1,
              title: authored.part_title,
              narrative_objective: authored.part_objective,
              expected_characters: characters.map((c) => c.character_name),
              location_id: locations[idx % locations.length]?.location_id ?? 'LOC_001',
            },
          ],
          status: 'not_started',
          approval_status: 'pending_user_approval',
        };
      })
    : Array.from({ length: targetChapters }).map((_, idx) => {
        const chNum = idx + 1;
        const spec = chapterThemes[idx % chapterThemes.length];
        return {
          chapter_id: `CH_${String(chNum).padStart(3, '0')}`,
          chapter_number: chNum,
          title:
            chNum <= 3
              ? spec.title
              : `အခန်း (${chNum}) — လျှို့ဝှက်ချက် ဖော်ထုတ်ခန်း`,
          objective: spec.obj,
          key_turning_point: spec.tp,
          estimated_parts_count: 2,
          planned_parts: [
            {
              part_number: 1,
              title: spec.p1Title,
              narrative_objective: spec.p1Obj,
              expected_characters: characters.map((c) => c.character_name),
              location_id: locations[0].location_id,
            },
            {
              part_number: 2,
              title: spec.p2Title,
              narrative_objective: spec.p2Obj,
              expected_characters: characters.map((c) => c.character_name),
              location_id: locations[1]?.location_id || locations[0].location_id,
            },
          ],
          status: 'not_started',
          approval_status: 'pending_user_approval',
        };
      });

  const noteBanner = notes?.trim() ? ` (Author Note: ${notes.trim()})` : '';

  const cfgThemes = [
    ...cfg.foundation.themes,
    ...(cfg.foundation.custom_theme.trim() ? [cfg.foundation.custom_theme.trim()] : []),
  ];
  const cfgConflicts = [
    ...cfg.foundation.conflicts,
    ...(cfg.foundation.custom_conflict.trim() ? [cfg.foundation.custom_conflict.trim()] : []),
  ];
  const cfgWorldSetting =
    cfg.world_building.custom_world_setting.trim() || cfg.world_building.world_setting;
  const cfgRulesList: WorldRule[] = [
    ...cfg.world_building.world_rules,
    ...(cfg.world_building.custom_world_rule.trim()
      ? [cfg.world_building.custom_world_rule.trim()]
      : []),
  ].map((ruleTitle, idx) => ({
    rule_id: `RULE_${String(idx + 1).padStart(3, '0')}`,
    title: ruleTitle,
    description: `${ruleTitle} — enforced consistently throughout novel & visual continuity.`,
    scope: 'world_consistency',
  }));
  const cfgHistoryList = [
    ...cfg.world_building.world_history,
    ...(cfg.world_building.custom_world_history.trim()
      ? [cfg.world_building.custom_world_history.trim()]
      : []),
  ];
  const cfgFactionsList = [
    ...cfg.world_building.factions,
    ...(cfg.world_building.custom_faction.trim()
      ? [cfg.world_building.custom_faction.trim()]
      : []),
  ];
  const cfgCultureList = [
    ...cfg.world_building.culture_society,
    ...(cfg.world_building.custom_culture_note.trim()
      ? [cfg.world_building.custom_culture_note.trim()]
      : []),
  ];
  const timelineEraLabel = [
    cfg.writing_structure.custom_timeline.trim() || cfg.writing_structure.timeline_era,
    cfg.writing_structure.chronology_notes.trim(),
  ]
    .filter(Boolean)
    .join(' · ');

  const confirmedImport =
    project.chatgpt_import?.confirmation_status === 'confirmed'
      ? project.chatgpt_import
      : null;

  if (confirmedImport) {
    const ed = confirmedImport.edited_metadata;
    const parsed = confirmedImport.parsed_data;
    const importTitle = ed.title.trim() || parsed.title || title;
    const importGenres = ed.genre
      .split(/,|·|\//)
      .map((g) => g.trim())
      .filter(Boolean);
    const importThemes = ed.themes
      .split(/,|·/)
      .map((t) => t.trim())
      .filter(Boolean);
    const importChaptersCount = Math.max(
      2,
      Math.min(200, parsed.chapters.length || Number(ed.target_chapters) || targetChapters || 3)
    );

    const importedLocations: LocationRecord[] =
      parsed.environments_locations.length > 0
        ? parsed.environments_locations.map((loc, idx) => ({
            location_id: `LOC_${String(idx + 1).padStart(3, '0')}`,
            name: loc.name,
            atmosphere: [loc.region_or_era, loc.atmosphere, loc.lighting_conditions]
              .filter(Boolean)
              .join(' — ') || 'Imported ChatGPT story environment',
            visual_details:
              [loc.visual_details, parsed.environment_visual_direction]
                .filter(Boolean)
                .join(' · ') || tpl.locations[0].visual_details,
            story_significance: loc.story_significance || (idx === 0 ? 'Main Story Location' : 'Key Scene Location'),
          }))
        : locations;

    const importedCharacters: CharacterRecord[] =
      parsed.characters.length > 0
        ? parsed.characters.map((ch, idx) => ({
            character_id: `CHAR_${String(idx + 1).padStart(3, '0')}`,
            character_name: ch.name,
            identity: {
              age: ch.age || null,
              role: ch.role || (idx === 0 ? 'Protagonist' : 'Key Character'),
              appearance:
                [ch.appearance, parsed.character_visual_direction].filter(Boolean).join(' · ') ||
                tpl.characters[idx % tpl.characters.length].appearance,
              personality: ch.personality || tpl.characters[idx % tpl.characters.length].personality,
              backstory: ch.backstory || tpl.characters[idx % tpl.characters.length].backstory,
              speech_pattern: parsed.narrative_perspective || 'Consistent narrative dialogue',
              arc_goal: ch.arc_goal || tpl.characters[idx % tpl.characters.length].arc_goal,
            },
            current_state: {
              location_id: importedLocations[idx % importedLocations.length]?.location_id ?? 'LOC_001',
              location_name: importedLocations[idx % importedLocations.length]?.name ?? 'Main Story Location',
              physical_condition: 'Active',
              emotional_condition: 'Story-aligned state',
              knowledge: [ed.synopsis || parsed.synopsis].filter(Boolean),
              relationships: ch.relationships
                ? [
                    {
                      target_character_id: parsed.characters[idx === 0 ? 1 : 0]
                        ? `CHAR_${String(idx === 0 ? 2 : 1).padStart(3, '0')}`
                        : 'CHAR_REL',
                      target_character_name:
                        parsed.characters[idx === 0 ? 1 : 0]?.name || 'Key Relation',
                      relation_type: 'Imported Story Dynamic',
                      dynamic_notes: ch.relationships,
                    },
                  ]
                : [],
              possessions: ch.possessions.length > 0 ? ch.possessions : [],
              clothing: ch.clothing || ch.appearance || 'Consistent imported wardrobe',
            },
            state_history: [],
          }))
        : characters;

    const importedProps =
      parsed.props.length > 0
        ? parsed.props.map((pr, idx) => {
            const ownerChar = importedCharacters.find((c) =>
              pr.owner && c.character_name.toLowerCase().includes(pr.owner.toLowerCase())
            );
            const locMatch = importedLocations.find((l) =>
              pr.location && l.name.toLowerCase().includes(pr.location.toLowerCase())
            );
            return {
              object_id: `OBJ_${String(idx + 1).padStart(3, '0')}`,
              name: pr.name,
              description: pr.description || pr.name,
              current_owner_id: ownerChar?.character_id ?? importedCharacters[0]?.character_id ?? null,
              current_location_id: locMatch?.location_id ?? importedLocations[0]?.location_id ?? null,
              narrative_role: pr.narrative_role || 'Imported Story Prop',
            };
          })
        : [
            {
              object_id: 'OBJ_001',
              name: tpl.prop_name,
              description: tpl.prop_desc,
              current_owner_id: importedCharacters[0]?.character_id ?? null,
              current_location_id: importedLocations[0]?.location_id ?? null,
              narrative_role: 'Core Narrative Prop',
            },
          ];

    const importedOutline: ChapterOutlineItem[] = Array.from({ length: importChaptersCount }).map(
      (_, idx) => {
        const chNum = idx + 1;
        const srcCh = parsed.chapters[idx];
        return {
          chapter_id: `CH_${String(chNum).padStart(3, '0')}`,
          chapter_number: chNum,
          title: srcCh?.title || `Chapter ${chNum}`,
          objective: srcCh?.objective || `Present Chapter ${chNum} events from imported story`,
          key_turning_point: srcCh?.key_turning_point || `Key shift in Chapter ${chNum}`,
          estimated_parts_count: 1,
          planned_parts: [
            {
              part_number: 1,
              title: srcCh?.title ? `${srcCh.title} — Part 1` : `Chapter ${chNum} — Part 1`,
              narrative_objective:
                srcCh?.summary || srcCh?.objective || `Faithful adaptation of Chapter ${chNum}`,
              expected_characters: importedCharacters.map((c) => c.character_name),
              location_id: importedLocations[idx % importedLocations.length]?.location_id ?? 'LOC_001',
            },
          ],
          status: 'not_started',
          approval_status: 'pending_user_approval',
        };
      }
    );

    const continuityRulesList = [
      ed.story_continuity_notes.trim(),
      parsed.action_motion_continuity.trim(),
    ].filter(Boolean);

    return {
      title: importTitle,
      genre: importGenres.length > 0 ? importGenres : genreList,
      story_bible: {
        premise: `${ed.synopsis.trim() || parsed.synopsis}${noteBanner}`,
        theme: importThemes.length > 0 ? importThemes : ['Imported Theme'],
        tone: ed.story_tone.trim() || parsed.story_tone || 'Cinematic',
        point_of_view: ed.narrative_perspective.trim() || parsed.narrative_perspective,
        writing_style: parsed.writing_style || 'Balanced Cinematic Novel',
        central_conflict: ed.central_conflict.trim() || parsed.central_conflict,
        beginning_arc: importedOutline[0]?.objective || ed.synopsis || parsed.synopsis,
        development_arc:
          importedOutline[Math.floor(importedOutline.length / 2)]?.objective ||
          'Rising dramatic escalation from imported story',
        climax_arc:
          importedOutline[importedOutline.length - 1]?.key_turning_point ||
          ed.central_conflict ||
          'Climax confrontation',
        planned_ending: ed.planned_ending.trim() || parsed.planned_ending,
        major_revelations: [
          parsed.chapters[0]?.key_turning_point || 'Opening revelation',
          importedProps[0]?.narrative_role || 'Key prop progression',
        ].filter(Boolean),
        plot_structure: cfg.foundation.plot_structure || 'Character-Driven',
        ending_style: parsed.ending_style || 'Story-faithful Resolution',
        audience_rating: cfg.story_control.audience_rating || project.story_input.target_audience,
        continuity_rules: continuityRulesList,
        custom_instructions: [
          ed.custom_style_instructions.trim(),
          parsed.character_visual_direction
            ? `Character Visual Direction: ${parsed.character_visual_direction}`
            : '',
          parsed.environment_visual_direction
            ? `Environment Visual Direction: ${parsed.environment_visual_direction}`
            : '',
          parsed.action_motion_continuity
            ? `Action & Motion Continuity: ${parsed.action_motion_continuity}`
            : '',
          `Visual Direction: ${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}`,
        ]
          .filter(Boolean)
          .join(' | '),
        world_setting: ed.setting_and_era.trim() || parsed.setting_and_era,
        world_history_lore: cfgHistoryList,
        factions_and_organizations: cfgFactionsList,
        culture_and_society: cfgCultureList,
        timeline_chronology: ed.setting_and_era.trim() || parsed.setting_and_era,
      },
      characters: importedCharacters,
      world: {
        era_and_geography: ed.setting_and_era.trim() || parsed.setting_and_era,
        social_context: [ed.setting_and_era, parsed.environment_visual_direction]
          .filter(Boolean)
          .join(' · '),
        rules:
          continuityRulesList.length > 0
            ? continuityRulesList.map((txt, idx) => ({
                rule_id: `RULE_${String(idx + 1).padStart(3, '0')}`,
                title: idx === 0 ? 'Story Continuity Rule' : 'Action & Motion Continuity Rule',
                description: txt,
                scope: 'world_consistency',
              }))
            : cfgRulesList,
        locations: importedLocations,
        important_objects: importedProps,
      },
      chapter_outline: importedOutline,
      initial_plot_threads: [
        {
          thread_id: 'THREAD_001',
          title: importedProps[0]?.name || importTitle,
          description: ed.central_conflict.trim() || parsed.central_conflict,
          planned_resolution: ed.planned_ending.trim() || parsed.planned_ending,
        },
      ],
    };
  }

  return {
    title,
    genre: genreList,
    story_bible: {
      premise: `${premise}${noteBanner} [DEMO / MOCK DATA]`,
      theme:
        cfgThemes.length > 0
          ? cfgThemes
          : (project.story_input.theme || tpl.main_theme)
              .split('၊')
              .map((t) => t.trim())
              .filter(Boolean),
      tone:
        cfg.foundation.story_tone ||
        project.story_concept.target_tone ||
        'Noir Literary Atmospheric',
      point_of_view:
        cfg.writing_structure.narrative_perspective || 'Third-person limited',
      writing_style:
        cfg.writing_structure.writing_style ||
        'Balanced Cinematic Novel',
      central_conflict:
        cfgConflicts.join(' · ') ||
        project.story_input.central_conflict.trim() ||
        tpl.central_conflict,
      beginning_arc: `${characters[0].character_name} သည် ${tpl.prop_name} ကို စတင်တွေ့ရှိပြီး ပဟေဠိထဲသို့ ဝင်ရောက်ခြင်း။`,
      development_arc: `${characters[0].character_name} နှင့် ${characters[1]?.character_name || 'မဟာမိတ်'} တို့ ပူးပေါင်း၍ အတိတ်သဲလွန်စများကို ဖော်ထုတ်ခြင်း။`,
      climax_arc: 'အဓိကသက်သေကို ဖျက်ဆီးလိုသူများနှင့် နောက်ဆုံးအကြိမ် ရင်ဆိုင်ဖြေရှင်းခြင်း။',
      planned_ending:
        project.story_input.planned_ending.trim() ||
        cfg.writing_structure.ending_style ||
        tpl.planned_ending,
      major_revelations: [
        `${tpl.prop_name} ၏ နောက်ကွယ်မှ သမိုင်းဝင်အမှန်တရား`,
        'ဇာတ်ကောင်များကြား မထင်မှတ်ထားသော မိသားစုဆက်နွယ်မှု',
      ],
      plot_structure: cfg.foundation.plot_structure || 'Character-Driven',
      ending_style: cfg.writing_structure.ending_style || 'Happy Ending',
      audience_rating:
        cfg.story_control.custom_content_boundaries.trim() ||
        cfg.story_control.audience_rating ||
        project.story_input.target_audience,
      continuity_rules: cfg.story_control.continuity_rules,
      custom_instructions: [
        cfg.story_control.custom_instructions.trim(),
        `Visual Direction: ${buildGlobalVisualDirectionPrompt(project.visualStyleConfig)}`,
      ]
        .filter(Boolean)
        .join(' | '),
      world_setting: cfgWorldSetting || 'Real World',
      world_history_lore: cfgHistoryList,
      factions_and_organizations: cfgFactionsList,
      culture_and_society: cfgCultureList,
      timeline_chronology:
        timelineEraLabel || project.story_input.setting_and_era.trim() || tpl.world_era,
    },
    characters,
    world: {
      era_and_geography:
        timelineEraLabel || project.story_input.setting_and_era.trim() || tpl.world_era,
      social_context:
        [cfgWorldSetting, ...cfgCultureList, ...cfgFactionsList].filter(Boolean).join(' · ') ||
        tpl.world_social,
      rules:
        cfgRulesList.length > 0
          ? cfgRulesList
          : [
              {
                rule_id: 'RULE_001',
                title: tpl.world_rule_title,
                description: tpl.world_rule_desc,
                scope: 'world_consistency',
              },
            ],
      locations,
      important_objects: [
        {
          object_id: 'OBJ_001',
          name: tpl.prop_name,
          description: tpl.prop_desc,
          current_owner_id: characters[0].character_id,
          current_location_id: locations[0].location_id,
          narrative_role: 'ဇာတ်လမ်းတစ်ခုလုံး၏ အဓိက သက်သေခံပစ္စည်း',
        },
      ],
    },
    chapter_outline,
    initial_plot_threads: [
      {
        thread_id: 'THREAD_001',
        title: tpl.prop_name,
        description: tpl.unique_hook,
        planned_resolution: `အခန်း (${targetChapters}) တွင် အပြည့်အစုံ ဖော်ထုတ်မည်`,
      },
    ],
  };
}

export function validateMockPartContent(
  project: NovelProject,
  chapterId: string,
  partNumber: number,
  novelText: string,
  options?: {
    expectedChapterNumber?: number;
  }
): {
  continuity_report: ContinuityReport;
  quality_report: QualityReport;
} {
  const issues: ContinuityIssue[] = [];
  const trimmed = novelText.trim();
  const checkedAt = nowIso();
  const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
  const chapterNumber =
    options?.expectedChapterNumber ?? chapter?.chapter_number ?? 1;

  if (!trimmed) {
    issues.push({
      issue_id: `MOCK_CONT_${chapterId}_P${partNumber}_EMPTY`,
      severity: 'CRITICAL',
      category: 'completeness',
      description: 'Generated novel part prose is empty.',
      suggested_fix: 'Regenerate or write complete literary prose before approval.',
      resolved: false,
    });
  } else if (trimmed.length < 60) {
    issues.push({
      issue_id: `MOCK_CONT_${chapterId}_P${partNumber}_TRUNCATED`,
      severity: 'CRITICAL',
      category: 'completeness',
      description: `Part prose is truncated (${trimmed.length} chars; minimum 60 chars required).`,
      suggested_fix: 'Complete the narrative scene and expand dialogue/action.',
      resolved: false,
    });
  }

  // Detect duplicate prose already present in other parts of this project
  if (trimmed.length >= 60) {
    const normalizedCandidate = trimmed.replace(/\s+/g, ' ');
    for (const ch of project.chapters) {
      for (const pt of ch.parts) {
        if (ch.chapter_id === chapterId && pt.part_number === partNumber) continue;
        const existingNorm = pt.novel_text.trim().replace(/\s+/g, ' ');
        if (existingNorm && existingNorm === normalizedCandidate) {
          issues.push({
            issue_id: `MOCK_CONT_${chapterId}_P${partNumber}_DUP`,
            severity: 'CRITICAL',
            category: 'repetition',
            description: `Part prose duplicates existing content from ${ch.chapter_id} Part ${pt.part_number}.`,
            suggested_fix: 'Rewrite with distinct scene progression for this part.',
            resolved: false,
          });
          break;
        }
      }
    }
  }

  // World rule & era anachronism / conflict check
  const worldEra = `${project.world.era_and_geography} ${project.story_bible.world_setting || ''}`.toLowerCase();
  const rulesText = project.world.rules
    .map((r) => `${r.title} ${r.description}`)
    .join(' ')
    .toLowerCase();
  const isHistoricalOrNoPhone =
    /19\d\d|၁၉[၀-၉]{2}|bagan|ပုဂံ|ရှေးဟောင်း|စမတ်ဖုန်း.*မရှိ|အင်တာနက်.*မရှိ|no smartphone|no modern tech|no internet/.test(
      `${worldEra} ${rulesText}`
    );
  if (
    isHistoricalOrNoPhone &&
    /smartphone|စမတ်ဖုန်း|instagram|wifi|5g|gps tracker/i.test(trimmed)
  ) {
    issues.push({
      issue_id: `MOCK_CONT_${chapterId}_P${partNumber}_WORLDRULE`,
      severity: 'CRITICAL',
      category: 'world_rule',
      description: 'World rule contradiction: modern device or internet reference in restricted/historical era.',
      suggested_fix: 'Replace anachronistic object with an era-appropriate prop from World Bible.',
      resolved: false,
    });
  }

  // Deceased character contradiction check (across both story_memory and character profiles)
  const deceasedNamesSeen = new Set<string>();
  const combinedCharRecords = [
    ...project.characters,
    ...project.story_memory.character_states,
  ];
  for (const chState of combinedCharRecords) {
    const cond = (chState.current_state.physical_condition || '').toLowerCase();
    const isDeceased = /deceased|dead|သေဆုံး|ကွယ်လွန်/.test(cond);
    if (
      isDeceased &&
      chState.character_name &&
      !deceasedNamesSeen.has(chState.character_name) &&
      trimmed.includes(chState.character_name) &&
      !/မှတ်ဉာဏ်|အုတ်ဂူ|ဓာတ်ပုံ|အတိတ်/.test(trimmed)
    ) {
      deceasedNamesSeen.add(chState.character_name);
      issues.push({
        issue_id: `MOCK_CONT_${chapterId}_P${partNumber}_CHAR_DEAD`,
        severity: 'CRITICAL',
        category: 'character_state',
        description: `Character continuity conflict: "${chState.character_name}" is marked deceased in story memory.`,
        suggested_fix: 'Do not depict a deceased character acting alive without flashback context.',
        resolved: false,
      });
    }
  }

  // Explicit continuity-conflict test marker detection
  if (/\[CONTINUITY_CONFLICT:([^\]]+)\]/i.test(trimmed)) {
    const match = trimmed.match(/\[CONTINUITY_CONFLICT:([^\]]+)\]/i);
    issues.push({
      issue_id: `MOCK_CONT_${chapterId}_P${partNumber}_INJECTED`,
      severity: 'CRITICAL',
      category: 'continuity',
      description: match?.[1]?.trim() || 'Injected continuity contradiction detected.',
      suggested_fix: 'Resolve the contradiction before approving this part.',
      resolved: false,
    });
  }

  const hasCritical = issues.some((i) => i.severity === 'CRITICAL' && !i.resolved);
  const hasMajor = issues.some((i) => i.severity === 'MAJOR' && !i.resolved);

  const wordApprox = Math.max(1, trimmed.split(/\s+/).filter(Boolean).length);
  const baseScore = hasCritical ? 42 : hasMajor ? 68 : Math.min(96, 84 + Math.min(10, Math.floor(trimmed.length / 180)) + (chapterNumber % 3));

  return {
    continuity_report: {
      status: hasCritical ? 'needs_revision' : hasMajor ? 'needs_revision' : 'passed',
      checked_at: checkedAt,
      issues,
    },
    quality_report: {
      score: baseScore,
      status: 'evaluated',
      overall_result: hasCritical
        ? 'NEEDS REVISION · CRITICAL CONTINUITY CONFLICT'
        : hasMajor
        ? 'NEEDS REVISION · QUALITY WARNING'
        : 'GOOD · MOCK ENGINE VALIDATED',
      strengths: hasCritical
        ? []
        : [
            'ဇာတ်ကောင်ဝတ်စားဆင်ယင်မှုနှင့် တည်နေရာ Visual Continuity ကိုက်ညီခြင်း',
            'မြန်မာဝတ္ထုစကားပြေ စီးဆင်းမှုနှင့် အခန်းရည်ရွယ်ချက် ညီညွတ်ခြင်း',
          ],
      weaknesses: issues.map((i) => i.description),
      required_corrections: issues
        .filter((i) => i.severity === 'CRITICAL' || i.severity === 'MAJOR')
        .map((i) => i.suggested_fix),
      optional_improvements:
        wordApprox < 60
          ? ['အသေးစိတ် ခံစားချက်နှင့် ပတ်ဝန်းကျင်ဖော်ပြချက် ထပ်မံဖြည့်စွက်နိုင်သည်']
          : ['စာရေးသူ စိတ်ကြိုက် Edit ခလုတ်ဖြင့် ထပ်မံမွမ်းမံနိုင်သည်'],
    },
  };
}

export function generateMockNovelPartWithValidation(
  project: NovelProject,
  chapterId: string,
  partNumber: number,
  mode: 'generate' | 'revise' | 'rewrite',
  instruction?: string,
  existingPart?: PartRecord
): PartPayload {
  const outline = project.chapter_outline.find((o) => o.chapter_id === chapterId);
  const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
  const chapterNumber = outline?.chapter_number ?? chapter?.chapter_number ?? 1;
  const plannedPart = outline?.planned_parts.find((p) => p.part_number === partNumber);

  const partTitle = plannedPart?.title || existingPart?.title || `အပိုင်း (${partNumber})`;
  const partObjective =
    plannedPart?.narrative_objective ||
    existingPart?.narrative_objective ||
    chapter?.objective ||
    'ဇာတ်လမ်းကို သဘာဝကျကျ ဆက်လက်ဖော်ဆောင်ခြင်း';

  const prevEnding = getPreviousApprovedEnding(project, chapterId);
  const openingState =
    prevEnding ||
    `${project.world.era_and_geography || 'ဇာတ်လမ်းကမ္ဘာ'} တွင် ${
      project.characters[0]?.character_name || 'အဓိကဇာတ်ကောင်'
    } စတင်လှုပ်ရှားနေသည်။`;

  const mainChar = project.characters[0];
  const partnerChar = project.characters[1];
  const antagonistChar = project.characters[2];
  const loc =
    project.world.locations.find((l) => l.location_id === plannedPart?.location_id) ||
    project.world.locations[(chapterNumber + partNumber - 2) % Math.max(1, project.world.locations.length)] ||
    project.world.locations[0];
  const prop =
    project.world.important_objects[(chapterNumber + partNumber - 2) % Math.max(1, project.world.important_objects.length)] ||
    project.world.important_objects[0];

  const charName = mainChar?.character_name || 'ကိုသက်နိုင်';
  const partnerName = partnerChar?.character_name || 'မေသူဇာ';
  const rivalName = antagonistChar?.character_name || 'ဦးမင်းခေါင်';
  const locName = loc?.name || 'မြို့လယ်ကောင် နေရာဟောင်း';
  const locAtmosphere = loc?.atmosphere || 'အတိတ်၏ ရနံ့နှင့် မီးရောင်မှိန်မှိန်';
  const locVisual = loc?.visual_details || 'ကျောက်သားလမ်းသွယ်နှင့် အရိပ်ထူထပ်သော နံရံများ';
  const propName = prop?.name || 'လျှို့ဝှက်သက်သေပစ္စည်း';
  const clothing = mainChar?.current_state.clothing || 'မိုးကာအင်္ကျီအညိုရင့်';
  const activeThread = project.story_memory.active_plot_threads[0];
  const writingStyle = project.story_bible.writing_style || 'Balanced Cinematic Novel';

  const timeMoodByStep = [
    'မိုးသောက်ယံ မြူခိုးများ မပြယ်သေးခင် အေးစက်သော နံနက်ခင်း',
    'နေရောင်စောင်းလာသည့် မွန်းလွဲနှောင်းပိုင်း အရိပ်ရှည်များကြား',
    'မီးရောင်ဝါဖျော့ဖျော့ လင်းနေသော ညဦးပိုင်း တိတ်ဆိတ်မှု',
    'သန်းခေါင်ယံ လေပြင်းနှင့်အတူ မိုးစက်များ ကျဆင်းလာချိန်',
  ];
  const timeMood = timeMoodByStep[(chapterNumber * 2 + partNumber - 3) % timeMoodByStep.length];

  const revNote =
    mode === 'revise' && instruction?.trim()
      ? `\n\n[MOCK REVISE — ပြင်ဆင်မွမ်းမံချက် ထည့်သွင်းပြီး: "${instruction.trim()}"] `
      : mode === 'rewrite'
      ? '\n\n[MOCK REWRITE — ဇာတ်ကွက်အသစ်ဖြင့် ပြန်လည်ရေးသားထားသော ဗားရှင်း] '
      : '';

  const styleSignature =
    writingStyle === 'Fast-Paced'
      ? 'ခြေလှမ်းတိုင်းသည် တိုတောင်းပြတ်သားပြီး အချိန်လုပြိုင်ပွဲကဲ့သို့ စီးဆင်းနေသည်။'
      : writingStyle === 'Dialogue-Rich'
      ? 'စကားလုံးတစ်လုံးချင်းစီ၏ နောက်ကွယ်မှ အဓိပ္ပာယ်ကို အပြန်အလှန် စကားစစ်ထိုးရင်း ဖော်ထုတ်နေကြသည်။'
      : writingStyle === 'Atmospheric'
      ? 'ပတ်ဝန်းကျင်၏ အလင်းအမှောင်နှင့် အသံတိုးတိုးလေးများက ဇာတ်ကောင်များ၏ စိတ်ခံစားမှုကို ထင်ဟပ်နေသည်။'
      : 'ဇာတ်ကြောင်းစီးဆင်းမှုနှင့် မြင်ကွင်းအသေးစိတ်တို့ကို ညီညွတ်စွာ ချိတ်ဆက်တင်ပြထားသည်။';

  const worldRuleNote = project.world.rules[0]?.title
    ? ` (${project.world.rules[0].title} စည်းမျဉ်းနှင့်အညီ)`
    : '';

  // Distinct per-chapter and per-part narrative progression
  const p1 =
    mode === 'rewrite'
      ? `${timeMood} တွင် ${locName} ၏ ${locVisual} ကြား၌ ${charName} သည် ${clothing} ကို တင်းတင်းဆွဲစေ့ကာ ရှေ့သို့ တစ်လှမ်းချင်း တိုးဝင်လာခဲ့သည်။ ${prevEnding ? `ယခင်အပိုင်းအဆုံး — ${prevEnding} — မှတစ်ဆင့် ` : ''}အခန်း (${chapterNumber}) အပိုင်း (${partNumber}) ၏ အဓိကရည်မှန်းချက်ဖြစ်သော "${partObjective}" ကို လက်တွေ့ဖော်ထုတ်ရန် အချိန်ကျရောက်လာပြီဖြစ်သည်။${revNote}`
      : `${prevEnding ? `${prevEnding} ထိုအဆက်မှ တိုက်ရိုက်ဆက်လက်၍ ` : ''}${timeMood} အတွင်း ${locName} သို့ ${charName} သည် ${clothing} ဝတ်ဆင်လျက် ရောက်ရှိလာသည်။ ${locAtmosphere} နှင့် ${locVisual} တို့က ဤအခန်း (${chapterNumber}) အပိုင်း (${partNumber}) — "${partTitle}" — ၏ တင်းမာမှုကို ပိုမိုနက်ရှိုင်းစေသည်။${revNote}`;

  const chapterBeatAction =
    partNumber === 1
      ? `${charName} သည် ${propName} ပေါ်မှ အမှတ်အသားအသစ်ကို အသေအချာ စစ်ဆေးကြည့်ရှုလိုက်ရာ ${
          activeThread ? `"${activeThread.title}" ပဟေဠိ၏` : 'အဓိကပဋိပက္ခ၏'
        } ပထမဆုံးသော အဖြေစတစ်ခု ပေါ်လာသည်။`
      : partNumber === 2
      ? `${charName} သည် ${propName} ကို ကိုင်စွဲထားရင်း ${rivalName} ချန်ထားခဲ့သော လျှို့ဝှက်သဲလွန်စကို အခန်း (${chapterNumber}) ၏ အလှည့်အပြောင်းအဖြစ် ဖော်ထုတ်နိုင်ခဲ့သည်။`
      : `${charName} သည် အပိုင်း (${partNumber}) တွင် ${propName} နှင့် ဆက်စပ်နေသော အတိတ်မှတ်တမ်းကို ပြန်လည်ဆက်စပ်ပြီး နောက်ဆုံးဆုံးဖြတ်ချက် ချမှတ်ရန် ပြင်ဆင်လိုက်သည်။`;

  const dialogueBeat = partnerChar
    ? `${partnerName} က အနီးသို့ ကပ်လာပြီး "အခန်း ${chapterNumber}၊ အပိုင်း ${partNumber} ရဲ့ ဒီအခြေအနေမှာ ငါတို့နောက်ပြန်ဆုတ်လို့ မရတော့ဘူး။ ${partObjective} ကို အပြီးသတ်မှ ဖြစ်မယ်" ဟု ခိုင်မာသော လေသံဖြင့် ပြောလိုက်သည်။`
    : `"${partTitle} — ${partObjective} ကို ယခုပဲ ဖြေရှင်းရမယ်" ဟု ${charName} က တိုးတိုးရေရွတ်ကာ အသက်ပြင်းပြင်း ရှူသွင်းလိုက်သည်။`;

  const p2 = `${chapterBeatAction} ${dialogueBeat}`;

  const endingAnchor =
    partNumber === 1
      ? `${charName} သည် ${locName} အတွင်း၌ ${propName} ၏ သဲလွန်စသစ်ကို ကိုင်စွဲလျက် အခန်း (${chapterNumber}) အပိုင်း (၂) သို့ ဆက်လက်လှုပ်ရှားရန် အသင့်ဖြစ်နေသည်။`
      : `${charName} နှင့် ${partnerName} တို့သည် ${locName} မှ ထွက်ခွာ၍ အခန်း (${chapterNumber}) ၏ အလှည့်အပြောင်းကို အောင်မြင်စွာ ဖြတ်သန်းပြီး နောက်တစ်ဆင့်သို့ ခြေလှမ်းပြင်လိုက်ကြသည်။`;

  const p3 = `ထိုအခိုက် ${locName} ၏ အပြင်ဘက်မှ ခြေသံတစ်ချက်နှင့်အတူ တင်းမာမှုက အထွတ်အထိပ်သို့ ရောက်ရှိသွားသည်။ ${styleSignature} ${endingAnchor}${worldRuleNote}`;

  const confirmedChatGpt =
    project.chatgpt_import?.confirmation_status === 'confirmed'
      ? project.chatgpt_import
      : null;

  const matchedTemplate = findMatchingTemplate(project);
  const authoredChapter =
    !confirmedChatGpt &&
    mode === 'generate' &&
    matchedTemplate.authored_chapters &&
    outline
      ? matchedTemplate.authored_chapters[outline.chapter_number - 1]
      : undefined;

  let novelText = '';
  if (confirmedChatGpt && mode === 'generate') {
    const totalOutlines = Math.max(1, project.chapter_outline.length);
    const chapterIndex = Math.max(0, (outline?.chapter_number ?? 1) - 1);
    const fullStory = confirmedChatGpt.original_story_immutable.trim();
    const paragraphs = fullStory
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    let sliceText = '';
    if (paragraphs.length >= totalOutlines) {
      const start = Math.floor((chapterIndex * paragraphs.length) / totalOutlines);
      const end = Math.floor(((chapterIndex + 1) * paragraphs.length) / totalOutlines);
      sliceText = paragraphs.slice(start, Math.max(start + 1, end)).join('\n\n');
    } else {
      const chunkLen = Math.max(1, Math.ceil(fullStory.length / totalOutlines));
      sliceText = fullStory.slice(chapterIndex * chunkLen, (chapterIndex + 1) * chunkLen).trim();
    }

    if (!sliceText) {
      sliceText = fullStory;
    }

    novelText =
      sliceText.length >= 60
        ? sliceText
        : `${sliceText}\n\n[${partTitle} — ${locName}: ${charName} · ${partObjective}]`;
  } else if (authoredChapter && partNumber === 1) {
    novelText = authoredChapter.novel_text;
  } else {
    novelText = [p1, p2, p3].join('\n\n');
  }

  const validation = validateMockPartContent(project, chapterId, partNumber, novelText, {
    expectedChapterNumber: chapterNumber,
  });

  return {
    part_number: partNumber,
    title: partTitle,
    narrative_objective: partObjective,
    estimated_length: `${novelText.length} chars (MOCK ENGINE)`,
    novel_text: novelText,
    opening_state: openingState,
    ending_state: endingAnchor,
    part_summary: `[MOCK ENGINE] အခန်း (${chapterNumber}) အပိုင်း (${partNumber}) — "${partTitle}": ${charName} သည် ${locName} ၌ ${partObjective} ကို ဆောင်ရွက်ခဲ့သည်။`,
    continuity_report: validation.continuity_report,
    quality_report: validation.quality_report,
    memory_update_proposal: {
      new_facts: [
        `အခန်း (${chapterNumber}) အပိုင်း (${partNumber}): ${locName} ၌ ${propName} နှင့်ဆက်စပ်သော ${partTitle} သဲလွန်စ တွေ့ရှိသည်။`,
      ],
      character_changes: mainChar
        ? [
            {
              character_id: mainChar.character_id,
              character_name: mainChar.character_name,
              location_id: loc?.location_id ?? null,
              location_name: locName,
              physical_condition: 'တက်ကြွသတိရှိ',
              emotional_condition:
                partNumber === 1 ? 'စူးစမ်းစိတ်ပြင်းပြ' : 'ဆုံးဖြတ်ချက်ခိုင်မာ',
              new_knowledge: [`${partTitle} (Ch.${chapterNumber} Pt.${partNumber}) မှ သဲလွန်စ`],
              new_possessions: [],
              removed_possessions: [],
              clothing: null,
              relationship_updates: [],
              visual_change_note: `${clothing} ဝတ်ဆင်လျက် ${locName} ၌ ရှိနေသည်`,
            },
          ]
        : [],
      timeline_events: [
        {
          event_id: '',
          event_description: `${charName} — အခန်း (${chapterNumber}) အပိုင်း (${partNumber}): ${partTitle}`,
          story_time: timeMood,
          location_id: loc?.location_id ?? null,
          involved_characters: project.characters.map((c) => c.character_id),
          chapter_id: chapterId,
          part_id: null,
          event_status: 'proposed',
        },
      ],
      plot_thread_changes: [],
      location_changes: [],
      object_changes: [],
    },
  };
}

export function revalidateMockEditedPart(
  project: NovelProject,
  chapterId: string,
  existingPart: PartRecord,
  editedText: string
) {
  const validation = validateMockPartContent(
    project,
    chapterId,
    existingPart.part_number,
    editedText
  );
  return {
    part_summary:
      existingPart.part_summary || 'စာရေးသူ ကိုယ်တိုင်တည်းဖြတ်ထားသော အပိုင်းအကျဉ်း။',
    ending_state: existingPart.ending_state,
    continuity_report: validation.continuity_report,
    quality_report: {
      ...validation.quality_report,
      overall_result:
        validation.continuity_report.status === 'passed'
          ? 'AUTHOR EDITED · VALIDATED (MOCK ENGINE)'
          : validation.quality_report.overall_result,
    },
  };
}

export function convertMockChapterToScenes(
  project: NovelProject,
  chapterId: string
): SceneRecord[] {
  const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
  const snapshotChapter =
    !chapter && project.process_architecture?.process_02_source_snapshot
      ? project.process_architecture.process_02_source_snapshot.chapters.find(
          (c) => c.chapter_id === chapterId
        )
      : undefined;

  if (!chapter && !snapshotChapter) {
    throw new Error(`Chapter ${chapterId} not found.`);
  }

  const approvedParts = chapter
    ? chapter.parts
        .filter((p) => p.approval_status === 'approved')
        .sort((a, b) => a.part_number - b.part_number)
    : snapshotChapter
    ? [
        {
          part_id: `${snapshotChapter.chapter_id}_PART_001`,
          part_number: 1,
          title: snapshotChapter.title,
          part_summary: snapshotChapter.summary || snapshotChapter.compiled_text.slice(0, 140),
        },
      ]
    : [];

  const ts = nowIso();
  const baseNumber = project.scenes.length;

  return approvedParts.map((part, idx) => {
    const sceneId = allocateId(project, 'SCENE');
    const loc = project.world.locations[idx % Math.max(1, project.world.locations.length)];
    const charNames = project.characters.map((c) => c.character_name);

    const effVisual = resolveEffectiveVisualStyle(project.visualStyleConfig);

    return {
      scene_id: sceneId,
      scene_number: baseNumber + idx + 1,
      source_chapter_id: chapterId,
      source_part_id: part.part_id,
      scene_title: `${part.title} (DEMO / MOCK DATA)`,
      location: loc?.name || 'ရန်ကုန်မြို့ တည်နေရာဟောင်း',
      interior_or_exterior: idx % 2 === 0 ? 'INT' : 'EXT',
      day_or_night: idx % 2 === 0 ? 'DUSK' : 'NIGHT',
      characters: charNames,
      action: `${part.part_summary} — ${charNames.length > 0 ? 'ဇာတ်ကောင်များသည် ' + (loc?.name || 'တည်နေရာ') + ' အတွင်း တင်းမာသော အမူအရာဖြင့် လှုပ်ရှားကြသည်။' : (loc?.name || 'တည်နေရာ') + ' ၏ ပတ်ဝန်းကျင်နှင့် သဲလွန်စများကို အာရုံစိုက်ပြသသည်။'}`,
      dialogue: charNames.length > 0
        ? [
            {
              character: charNames[0],
              parenthetical: 'တည်ငြိမ်သော်လည်း စူးရှစွာ',
              line: 'ဒီသဲလွန်စကို မပျက်စီးခင် ကျွန်တော်တို့ အတည်ပြုရမယ်။',
            },
            ...(charNames[1]
              ? [{
                  character: charNames[1],
                  parenthetical: 'သတိဝီရိယဖြင့်',
                  line: 'အပြင်ဘက်မှာ တစ်ယောက်ယောက် စောင့်ကြည့်နေသလား ကြည့်ပါဦး။',
                }]
              : []),
          ]
        : [],
      emotional_tone: 'Atmospheric suspense, literary drama',
      scene_description: `${loc?.visual_details || 'Colonial-era Burmese interior'} Visual style: ${effVisual.animationTypeLabel} (${effVisual.artStyleLabel})${effVisual.lightingPrompt ? `, lighting: ${effVisual.lightingPrompt}` : ''}. [DEMO / MOCK DATA]`,
      approval_status: 'pending_user_approval',
      source_tag: 'DEMO / MOCK DATA',
      created_at: ts,
      updated_at: ts,
    };
  });
}

function buildContinuitySummary(project: NovelProject, scene: SceneRecord): string {
  const resolved = normalizeSceneCharacterReferences({
    characters: scene.characters,
    character_ids: scene.character_ids,
    dialogue: scene.dialogue,
  }, project.characters);
  const sceneCharacterIds = new Set(resolved.character_ids);
  const chars = project.characters.filter((c) => sceneCharacterIds.has(c.character_id));
  const charDesc = chars
    .map(
      (c) =>
        `${c.character_name}: ${c.identity.appearance}, wearing ${c.current_state.clothing}${
          c.current_state.possessions.length > 0
            ? `, carrying ${c.current_state.possessions.join(' & ')}`
            : ''
        }`
    )
    .join(' | ');
  return charDesc || 'Maintain consistent wardrobe, lighting, and period props across shots.';
}

export function generateMockShotsForScene(
  project: NovelProject,
  scene: SceneRecord,
  count = 3
): ShotRecord[] {
  const ts = nowIso();
  const existingForScene = project.shots.filter((s) => s.scene_id === scene.scene_id).length;
  const resolvedScene = normalizeSceneCharacterReferences({
    characters: scene.characters,
    character_ids: scene.character_ids,
    dialogue: scene.dialogue,
  }, project.characters);
  const sceneCharacterIds = resolvedScene.character_ids;
  const sceneCharacters = sceneCharacterIds
    .map((id) => project.characters.find((character) => character.character_id === id))
    .filter((character): character is CharacterRecord => Boolean(character));
  const continuity = buildContinuitySummary(project, scene);
  const leadChar = sceneCharacters[0];
  const leadVisual = leadChar
    ? `${leadChar.character_name} [${leadChar.character_id}] (${leadChar.identity.appearance}, wearing ${leadChar.current_state.clothing})`
    : 'Environment-only framing; no canonical character assigned';
  const dialogueSpeakerIds = resolvedScene.dialogue
    .map((line) => line.character_id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0 && sceneCharacterIds.includes(id));
  const shotCharacterIds = [
    leadChar ? [leadChar.character_id] : [],
    dialogueSpeakerIds[0]
      ? [...new Set([
          leadChar?.character_id,
          dialogueSpeakerIds[0],
          dialogueSpeakerIds[0] === leadChar?.character_id ? sceneCharacters[1]?.character_id : undefined,
        ].filter((id): id is string => Boolean(id)))]
      : sceneCharacters.slice(0, 2).map((character) => character.character_id),
    dialogueSpeakerIds[1] ? [dialogueSpeakerIds[1]] : leadChar ? [leadChar.character_id] : [],
  ];
  const identityLocks = shotCharacterIds.map((ids) => buildCharacterIdentityLock(project.characters, ids));
  const shotVisuals = shotCharacterIds.map((ids) => ids
    .map((id) => project.characters.find((character) => character.character_id === id))
    .filter((character): character is CharacterRecord => Boolean(character))
    .map((character) => `${character.character_name} [${character.character_id}] (${character.identity.appearance}, wearing ${character.current_state.clothing})`)
    .join(' and ') || 'Environment-only framing; no canonical character assigned');
  const propName = project.world.important_objects[0]?.name || 'aged key story artifact';
  const era = project.world.era_and_geography || 'Period Myanmar setting';
  const locObj = project.world.locations.find((l) => l.name === scene.location);
  const envDesc = `${scene.interior_or_exterior}. ${scene.location} (${scene.day_or_night}) — ${
    locObj?.visual_details || scene.scene_description || 'Atmospheric period Myanmar architecture'
  }`;

  const specs = [
    {
      duration: '5s',
      shotType: 'Wide Establishing Shot (WS)',
      angle: 'Eye-level',
      movement: 'Slow dolly push-in along central axis',
      lens: '35mm anamorphic f/2.0',
      comp: 'Symmetrical architectural framing, protagonist entering lower-left rule of thirds',
      pos: leadChar ? 'Entering threshold of location' : 'Environment establishing frame; no character assigned',
      action: leadChar ? `${leadChar.character_name} steps inside and scans the dimly lit space` : `Camera reveals the empty ${scene.location} and its central clue`,
      expr: leadChar ? 'Observant caution, steady breath' : 'No face shown; atmospheric environment only',
      dialogue: '',
      voiceDir: 'Silent atmospheric opening beat',
      sfx: 'Wooden door creak, soft footsteps on aged timber floor',
      motion: leadChar ? `0.0s-2.0s: Slow dolly push-in as ${leadChar.character_name} crosses the doorway into ${scene.location}. 2.0s-3.8s: Head turns slowly surveying the surroundings in warm practical light. 3.8s-5.0s: Eyes lock onto ${propName}.` : `0.0s-2.0s: Slow dolly push-in through the empty ${scene.location}. 2.0s-3.8s: Camera surveys the room layout and practical light. 3.8s-5.0s: Focus settles on ${propName}.`,
    },
    {
      duration: '5s',
      shotType: sceneCharacters.length > 1 ? 'Medium Two-Shot (MS)' : 'Medium Shot (MS)',
      angle: 'Slightly low eye-level',
      movement: 'Gentle lateral slider track left-to-right',
      lens: '50mm prime f/1.8',
      comp: 'Foreground silhouette framing subject interacting with key prop on desk',
      pos: 'Standing beside central table',
      action: leadChar
        ? scene.dialogue[0]?.line
          ? dialogueSpeakerIds[0] === leadChar.character_id
            ? `${leadChar.character_name} inspects ${propName} and delivers the scene dialogue`
            : `${leadChar.character_name} inspects ${propName} while ${scene.dialogue[0]?.character ?? 'Assigned speaker'} delivers the scene dialogue`
          : `${leadChar.character_name} inspects ${propName} in a quiet clue-focused beat`
        : `Camera studies ${propName} closely in a quiet clue-focused beat`,
      expr: leadChar ? 'Focused intensity, subtle eyebrow tension' : 'No face shown; object detail only',
      dialogue: scene.dialogue[0]?.line || '',
      voiceDir: scene.dialogue[0]?.parenthetical || (scene.dialogue[0]?.line ? 'Low, measured Burmese delivery' : 'Silent clue-focused beat; no assigned speaker'),
      sfx: 'Paper rustle, soft metallic click of prop handling',
      motion: leadChar ? `0.0s-1.8s: Camera tracks laterally as hands lift ${propName} into the warm lamp pool. 1.8s-3.6s: ${scene.dialogue[0]?.line ? 'The assigned speaker delivers the scene dialogue without taking eyes off the clue' : 'Hold on the clue details; no dialogue or speech is performed'}. 3.6s-5.0s: Subtle glance toward the shadowed doorway.` : `0.0s-1.8s: Camera tracks laterally across ${propName} in the warm lamp pool. 1.8s-3.6s: Hold on its surface details. 3.6s-5.0s: Rack focus toward the shadowed doorway`,
    },
    {
      duration: '4s',
      shotType: 'Close-Up (CU)',
      angle: 'High 30-degree detail angle',
      movement: 'Subtle handheld micro-drift forward',
      lens: '85mm macro prime',
      comp: `Tight detail framing on ${propName} and character expression in shallow bokeh`,
      pos: 'Close to focal object',
      action: `Fingers reveal crucial detail on ${propName} as emotional realization lands`,
      expr: 'Widened eyes, quiet realization',
      dialogue: scene.dialogue[1]?.line || '',
      voiceDir: scene.dialogue[1]?.line ? 'Whispered urgency in Burmese' : 'Held breath, silent realization beat',
      sfx: 'Crisp close-up fabric & object tactile foley, distant thunder/clock tick',
      motion: `0.0s-1.5s: Handheld micro-drift toward ${propName} under warm rim light. 1.5s-3.0s: Fingers gently uncover the hidden marking. 3.0s-4.0s: Rack focus subtly to character eyes reacting in quiet shock.`,
    },
  ];

  const effVisual = resolveEffectiveVisualStyle(project.visualStyleConfig);
  const frameStyleClause = buildCompactFrameStyleClause(project.visualStyleConfig);
  const defaultLighting =
    scene.day_or_night === 'NIGHT' || scene.day_or_night === 'DUSK'
      ? 'Warm practical tungsten key light contrasting cool slate-blue shadows'
      : 'Soft diffused overcast daylight through period windows with gentle rim contrast';
  const defaultPalette = 'Charcoal noir shadow, warm amber tungsten #D4AF37, muted teal';

  return specs.slice(0, count).map((sp, idx) => {
    const shotId = allocateId(project, 'SHOT');
    const rawShot: ShotRecord = {
      shot_id: shotId,
      scene_id: scene.scene_id,
      character_ids: shotCharacterIds[idx] ?? [],
      dialogue_character_ids: resolveShotDialogueSpeakerIds(sp.dialogue, { ...scene, character_ids: resolvedScene.character_ids, dialogue: resolvedScene.dialogue }),
      character_identity_lock: identityLocks[idx] ?? '',
      shot_number: existingForScene + idx + 1,
      shot_duration: sp.duration,
      shot_type: sp.shotType,
      camera_angle: sp.angle,
      camera_movement: sp.movement,
      lens: sp.lens,
      composition: sp.comp,
      character_position: sp.pos,
      character_action: sp.action,
      facial_expression: sp.expr,
      environment: envDesc,
      lighting: effVisual.lightingPrompt
        ? `${effVisual.lightingPrompt} (${defaultLighting})`
        : defaultLighting,
      color_palette: effVisual.colorPalettePrompt
        ? `${effVisual.colorPalettePrompt} · ${defaultPalette}`
        : defaultPalette,
      first_frame_prompt: `[DEMO / MOCK DATA] Opening frame (${era}), ${envDesc}, ${shotVisuals[idx] || leadVisual}, ${sp.shotType}, ${sp.comp}, ${frameStyleClause}, no text.`,
      last_frame_prompt: `[DEMO / MOCK DATA] Closing frame (same scene continuity), ${shotVisuals[idx] || leadVisual} after completing action (${sp.action}), ${sp.expr}, consistent wardrobe and lighting at ${scene.location}, ${frameStyleClause}, no text.`,
      motion_prompt: `[DEMO / MOCK DATA] ${sp.motion}`,
      dialogue: sp.dialogue,
      voice_direction: sp.voiceDir,
      sound_effects: sp.sfx,
      ambient_sound: `${scene.location} ${scene.day_or_night.toLowerCase()} atmospheric room tone`,
      background_music: 'Minimalist solo cello & subtle low analog drone',
      negative_prompt:
        'modern smartphones, LED neon lights, blurry faces, distorted hands, extra fingers, text overlays, watermark',
      continuity_notes: continuity,
      approval_status: 'pending_user_approval',
      source_tag: 'DEMO / MOCK DATA',
      updated_at: ts,
    };
    return applyVisualStyleToShotRecord(rawShot, project, scene);
  });
}

export function refineMockShotPrompts(
  project: NovelProject,
  shot: ShotRecord,
  instruction: string
): Partial<ShotRecord> {
  const clean = instruction.trim();
  const cfg = normalizeVisualStyleConfig(project.visualStyleConfig);
  const eff = resolveEffectiveVisualStyle(cfg);
  const frameStyleClause = buildCompactFrameStyleClause(cfg);
  const styleMarker = `[Visual Style: ${eff.animationTypeLabel} · ${eff.artStyleLabel}]`;
  const motionMarker = `[Animation Motion: ${eff.animationStyleLabel}]`;

  const withStyleMarker = (base: string) => {
    const refined = `${base.trim()} [Refined: ${clean}]`;
    return refined.includes('[Visual Style:')
      ? refined
      : `${refined} ${styleMarker} ${frameStyleClause}.`;
  };

  const refinedMotionBase = `${shot.motion_prompt.trim()} [Refined motion cue: ${clean}]`;
  const nextMotion = refinedMotionBase.includes('[Animation Motion:')
    ? refinedMotionBase
    : `${refinedMotionBase} ${motionMarker} Movement timing: ${eff.motionGuidance}.`;

  const nextLighting = eff.lightingPrompt && !shot.lighting.toLowerCase().includes(eff.lightingPrompt.toLowerCase())
    ? `${eff.lightingPrompt} (${shot.lighting}; ${clean})`
    : `${shot.lighting} (${clean})`;

  return {
    first_frame_prompt: withStyleMarker(shot.first_frame_prompt),
    last_frame_prompt: withStyleMarker(shot.last_frame_prompt),
    motion_prompt: nextMotion,
    lighting: nextLighting,
    approval_status: 'pending_user_approval',
    source_tag: 'DEMO / MOCK DATA',
    updated_at: nowIso(),
  };
}

export function regenerateMockSingleShot(
  project: NovelProject,
  scene: SceneRecord,
  existingShot: ShotRecord
): ShotRecord {
  const fresh = generateMockShotsForScene(project, scene, 1)[0];
  return {
    ...fresh,
    shot_id: existingShot.shot_id,
    shot_number: existingShot.shot_number,
    approval_status: 'pending_user_approval',
    source_tag: 'DEMO / MOCK DATA',
    updated_at: nowIso(),
  };
}

export function createBagan400DemoProject(projectId = 'PROJECT_DEMO_400'): NovelProject {
  const ts = nowIso();
  const empty = createEmptyProject(projectId, 'ပုဂံညချမ်း၏ ကြေးမုံဟောင်း');
  const ideas = generateMockStoryIdeas(empty, 'ပုဂံညချမ်း၏ ကြေးမုံဟောင်း', 0);
  const baganIdea =
    ideas.find((i) => i.title === 'ပုဂံညချမ်း၏ ကြေးမုံဟောင်း') ?? ideas[0];

  let proj: NovelProject = {
    ...empty,
    story_creation_mode: 'generate_ideas',
    novel_ideas: ideas.map((i) =>
      i.idea_id === baganIdea.idea_id
        ? { ...i, approval_status: 'approved', is_favorite: true }
        : i
    ),
    selected_idea_id: baganIdea.idea_id,
    story_input: {
      ...empty.story_input,
      title: baganIdea.title,
      raw_idea: baganIdea.core_premise,
      genre: baganIdea.genre,
      setting_and_era: baganIdea.setting_and_era,
      theme: baganIdea.main_theme,
      main_characters: baganIdea.main_character_concept,
      central_conflict: baganIdea.central_conflict,
      planned_ending: baganIdea.planned_ending,
      target_chapters: 2,
    },
  };

  proj.input_profile = interpretMockStoryInput(proj.story_input);
  proj.story_concept = {
    ...generateMockStoryConcept(proj, baganIdea),
    approval_status: 'approved',
  };

  const arch = buildMockStoryArchitecture(proj, '');
  proj.project.title = arch.title;
  proj.project.genre = arch.genre;
  proj.story_bible = { ...proj.story_bible, ...arch.story_bible };
  proj.characters = arch.characters;
  proj.world = { ...proj.world, ...arch.world };
  proj.chapter_outline = arch.chapter_outline;
  proj.story_memory.active_plot_threads = arch.initial_plot_threads.map((t) => ({
    thread_id: t.thread_id,
    title: t.title,
    description: t.description,
    introduced_in: { chapter_id: 'CH_001', part_id: 'CH_001_PART_001' },
    status: 'active' as const,
    last_updated_at: ts,
    planned_resolution: t.planned_resolution,
    resolution_reference: { chapter_id: null, part_id: null },
  }));
  proj = approveStoryArchitecture(proj, 'all');

  for (const chOutline of proj.chapter_outline) {
    for (const plannedPart of chOutline.planned_parts) {
      const payload = generateMockNovelPartWithValidation(
        proj,
        chOutline.chapter_id,
        plannedPart.part_number,
        'generate'
      );
      proj = applyPartDraft(proj, chOutline.chapter_id, payload, 'generated');
      const partId = `${chOutline.chapter_id}_PART_${String(plannedPart.part_number).padStart(3, '0')}`;
      proj = approvePartTransaction(proj, chOutline.chapter_id, partId);
    }
    proj = approveChapterTransaction(proj, chOutline.chapter_id);
  }

  proj.cinematic_intelligence = buildCinematicIntelligenceFromProject(proj);
  proj = approveCompleteNovelTransaction(
    proj,
    'Approved 400-character Bagan demo story (200 + 200 = 400 chars)'
  );

  for (const ch of proj.chapters) {
    const newScenes = convertMockChapterToScenes(proj, ch.chapter_id);
    for (const sc of newScenes) {
      proj.scenes.push(sc);
      const newShots = generateMockShotsForScene(proj, sc, 2).map((sh) => ({
        ...sh,
        approval_status: 'approved' as const,
      }));
      proj.shots.push(...newShots);
    }
  }

  const ciApplied = applyCinematicIntelligenceToScenesAndShots(
    proj,
    proj.scenes,
    proj.shots,
    proj.cinematic_intelligence
  );
  proj.cinematic_intelligence = ciApplied.cinematicIntelligence;
  proj.scenes = ciApplied.scenes.map((sc) => ({ ...sc, approval_status: 'approved' }));
  proj.shots = ciApplied.shots.map((sh) => ({ ...sh, approval_status: 'approved' }));

  const p1Done = createDefaultProcessExecutionState('process_01', ts);
  p1Done.run_id = 'P1_DEMO_400';
  p1Done.status = 'COMPLETED';
  p1Done.progress_percent = 100;
  p1Done.started_at = ts;
  p1Done.completed_at = ts;
  p1Done.current_stage_id = 'creating_story_bible';
  p1Done.current_stage_number = 6;
  p1Done.last_completed_stage_id = 'creating_story_bible';
  p1Done.current_task = '400-character Demo Novel approved (400 chars exact)';
  p1Done.stages = p1Done.stages.map((s) => ({
    ...s,
    status: 'completed',
    detail: 'Completed in 400-character Demo Story',
  }));

  const p2Done = createDefaultProcessExecutionState('process_02', ts);
  p2Done.run_id = 'P2_DEMO_400';
  p2Done.status = 'COMPLETED';
  p2Done.progress_percent = 100;
  p2Done.started_at = ts;
  p2Done.completed_at = ts;
  p2Done.current_stage_id = 'final_output_ready';
  p2Done.current_stage_number = 16;
  p2Done.last_completed_stage_id = 'final_output_ready';
  p2Done.current_task = 'Final Output Ready (400-character Demo Story)';
  p2Done.stages = p2Done.stages.map((s) => ({
    ...s,
    status: 'completed',
    detail: 'Completed in 400-character Demo Story',
  }));

  if (proj.process_architecture) {
    proj.process_architecture.process_01_run = p1Done;
    proj.process_architecture.process_02_run = p2Done;
  }
  proj.workflow.current_stage = 'ready_for_screenplay';
  proj.workflow.screenplay_approval_status = 'approved';
  return proj;
}

export function generateMockFullStoryBlueprint(
  project: NovelProject,
  notes = ''
): BlueprintPayloadInput {
  const arch = buildMockStoryArchitecture(project, notes);
  const working = structuredClone(project);
  working.project.title = arch.title || working.project.title;
  working.project.genre = arch.genre ?? working.project.genre;
  working.story_bible = {
    ...working.story_bible,
    ...arch.story_bible,
  };
  working.characters = arch.characters;
  working.world = {
    ...working.world,
    ...arch.world,
  };
  working.chapter_outline = arch.chapter_outline;
  working.story_memory.active_plot_threads = arch.initial_plot_threads.map((t, idx) => ({
    thread_id: t.thread_id || `THREAD_${String(idx + 1).padStart(3, '0')}`,
    title: t.title,
    description: t.description,
    introduced_in: { chapter_id: null, part_id: null },
    status: 'active',
    last_updated_at: nowIso(),
    planned_resolution: t.planned_resolution,
    resolution_reference: null,
  }));

  const hasRawIdea = Boolean(working.story_input.raw_idea.trim());
  const built = buildBlueprintFromProjectFields(working, {
    source_tag: hasRawIdea ? 'USER INPUT' : 'DEMO / MOCK DATA',
  });
  return {
    main_story_info: built.main_story_info,
    story_structure: built.story_structure,
    character_architecture: built.character_architecture,
    world_building: built.world_building,
    plot_architecture: built.plot_architecture,
    ending_architecture: built.ending_architecture,
    chapter_outlines: built.chapter_outlines,
    source_tag: built.source_tag,
  };
}

export function regenerateMockBlueprintSection<K extends BlueprintSectionKey>(
  project: NovelProject,
  sectionKey: K,
  instruction = ''
): StoryBlueprintRecord[K] {
  const note = instruction.trim();
  const baseBlueprint =
    project.story_blueprint ??
    buildBlueprintFromProjectFields(project, generateMockFullStoryBlueprint(project, note));
  const section = structuredClone(baseBlueprint[sectionKey]);

  if (!note) return section;

  if (sectionKey === 'main_story_info') {
    const info = section as StoryBlueprintRecord['main_story_info'];
    info.premise = `${info.premise}\n[MOCK REFINED: ${note}]`.trim();
    return info as StoryBlueprintRecord[K];
  }
  if (sectionKey === 'story_structure') {
    const struct = section as StoryBlueprintRecord['story_structure'];
    struct.climax = `${struct.climax} — (${note})`;
    struct.midpoint_shift = `${struct.midpoint_shift} · ${note}`;
    return struct as StoryBlueprintRecord[K];
  }
  if (sectionKey === 'character_architecture') {
    const chars = section as StoryBlueprintRecord['character_architecture'];
    if (chars[0]) {
      chars[0].motivation_goal = `${chars[0].motivation_goal} (${note})`;
    }
    return chars as StoryBlueprintRecord[K];
  }
  if (sectionKey === 'world_building') {
    const wb = section as StoryBlueprintRecord['world_building'];
    wb.atmosphere_and_culture = `${wb.atmosphere_and_culture} · ${note}`.trim();
    return wb as StoryBlueprintRecord[K];
  }
  if (sectionKey === 'plot_architecture') {
    const pa = section as StoryBlueprintRecord['plot_architecture'];
    pa.major_twists = [...pa.major_twists, `MOCK TWIST: ${note}`];
    return pa as StoryBlueprintRecord[K];
  }
  if (sectionKey === 'ending_architecture') {
    const ea = section as StoryBlueprintRecord['ending_architecture'];
    ea.planned_ending = `${ea.planned_ending} (${note})`;
    ea.final_scene_direction = `${ea.final_scene_direction} — ${note}`;
    return ea as StoryBlueprintRecord[K];
  }
  if (sectionKey === 'chapter_outlines') {
    const outlines = section as StoryBlueprintRecord['chapter_outlines'];
    return outlines.map((ch) => ({
      ...ch,
      objective: `${ch.objective} (${note})`,
    })) as StoryBlueprintRecord[K];
  }
  return section;
}

export function regenerateMockChapterOutline(
  project: NovelProject,
  chapterId: string,
  instruction = ''
): ChapterOutlineItem {
  const existing =
    project.story_blueprint?.chapter_outlines.find((c) => c.chapter_id === chapterId) ??
    project.chapter_outline.find((c) => c.chapter_id === chapterId);
  if (!existing) {
    throw new Error(`Chapter outline ${chapterId} not found.`);
  }
  const note = instruction.trim() || 'ဇာတ်ရှိန်နှင့် ပဋိပက္ခကို ပိုမိုပြင်းထန်စေခြင်း';
  return {
    ...structuredClone(existing),
    objective: `${existing.objective} · [${note}]`,
    chapter_summary: `${existing.chapter_summary || existing.objective} — ${note}`,
    key_turning_point: `${existing.key_turning_point || existing.title} (${note})`,
    key_events: [
      ...(existing.key_events ?? []),
      `MOCK REVISED EVENT (${existing.chapter_number}): ${note}`,
    ],
    ending_hook_or_transition:
      existing.ending_hook_or_transition || `အခန်း (${existing.chapter_number}) အဆုံးတွင် ${note}`,
  };
}


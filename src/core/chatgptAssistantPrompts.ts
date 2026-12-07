export const CHATGPT_PROMPT_VERSION = '1.0.1';
export const CHATGPT_CONFIGURATION_VERSION = 1;

export const CHATGPT_EXPORT_START_MARKER = 'CINEMATIC_AI_STUDIO_EXPORT_START';
export const CHATGPT_EXPORT_END_MARKER = 'CINEMATIC_AI_STUDIO_EXPORT_END';

export const CHATGPT_WEB_URL = 'https://chatgpt.com/';
export const CHATGPT_ANDROID_PACKAGE = 'com.openai.chatgpt';
export const CHATGPT_ANDROID_INTENT_URL =
  'intent://chatgpt.com/#Intent;scheme=https;package=com.openai.chatgpt;S.browser_fallback_url=https%3A%2F%2Fchatgpt.com%2F;end';

export const SAME_CONVERSATION_GUIDANCE =
  'Use Part 1 and Part 2 in the same ChatGPT conversation to preserve your story context.';

export type ChatGptAnimationTypeId =
  | '2D Animation'
  | '3D Animation'
  | 'Anime'
  | 'Realistic Anime'
  | 'Cartoon'
  | 'Realistic CGI'
  | 'Chinese Donghua';

export interface ChatGptAnimationTypeOption {
  readonly index: number;
  readonly myanmarNumber: string;
  readonly id: ChatGptAnimationTypeId;
  readonly myanmarDescription: string;
  readonly displayLabel: string;
  readonly referenceTypeId: string;
}

export const CHATGPT_ANIMATION_TYPE_OPTIONS: readonly ChatGptAnimationTypeOption[] = [
  {
    index: 1,
    myanmarNumber: '၁။',
    id: '2D Animation',
    myanmarDescription: 'နှစ်ဖက်မြင် ကာတွန်းလှုပ်ရှားမှု',
    displayLabel: '2D Animation — နှစ်ဖက်မြင် ကာတွန်းလှုပ်ရှားမှု',
    referenceTypeId: 'Digital 2D Animation',
  },
  {
    index: 2,
    myanmarNumber: '၂။',
    id: '3D Animation',
    myanmarDescription: 'သုံးဖက်မြင် ကာတွန်းလှုပ်ရှားမှု',
    displayLabel: '3D Animation — သုံးဖက်မြင် ကာတွန်းလှုပ်ရှားမှု',
    referenceTypeId: '3D Animation',
  },
  {
    index: 3,
    myanmarNumber: '၃။',
    id: 'Anime',
    myanmarDescription: 'ဂျပန်အန်နီမေးပုံစံ',
    displayLabel: 'Anime — ဂျပန်အန်နီမေးပုံစံ',
    referenceTypeId: 'Anime',
  },
  {
    index: 4,
    myanmarNumber: '၄။',
    id: 'Realistic Anime',
    myanmarDescription: 'လက်တွေ့ဆန်သော Anime ပုံစံ',
    displayLabel: 'Realistic Anime — လက်တွေ့ဆန်သော Anime ပုံစံ',
    referenceTypeId: 'Realistic Anime',
  },
  {
    index: 5,
    myanmarNumber: '၅။',
    id: 'Cartoon',
    myanmarDescription: 'ကာတွန်းပုံစံ',
    displayLabel: 'Cartoon — ကာတွန်းပုံစံ',
    referenceTypeId: 'Cartoon',
  },
  {
    index: 6,
    myanmarNumber: '၆။',
    id: 'Realistic CGI',
    myanmarDescription: 'လက်တွေ့ဆန်သော ကွန်ပျူတာဖန်တီးရုပ်ပုံပုံစံ',
    displayLabel: 'Realistic CGI — လက်တွေ့ဆန်သော ကွန်ပျူတာဖန်တီးရုပ်ပုံပုံစံ',
    referenceTypeId: 'Realistic CGI',
  },
  {
    index: 7,
    myanmarNumber: '၇။',
    id: 'Chinese Donghua',
    myanmarDescription: 'တရုတ်အန်နီမေးပုံစံ',
    displayLabel: 'Chinese Donghua — တရုတ်အန်နီမေးပုံစံ',
    referenceTypeId: 'Chinese Donghua',
  },
] as const;

export function isChatGptAnimationTypeId(id?: string | null): id is ChatGptAnimationTypeId {
  if (!id || typeof id !== 'string') return false;
  const trimmed = id.trim();
  return CHATGPT_ANIMATION_TYPE_OPTIONS.some((opt) => opt.id === trimmed);
}

export function getChatGptAnimationTypeOption(
  id?: string | null
): ChatGptAnimationTypeOption | null {
  if (!id || typeof id !== 'string') return null;
  const trimmed = id.trim().toLowerCase();
  return (
    CHATGPT_ANIMATION_TYPE_OPTIONS.find(
      (opt) => opt.id.toLowerCase() === trimmed || opt.displayLabel.toLowerCase() === trimmed
    ) ?? null
  );
}

export const CHATGPT_EXPORT_SECTION_NAMES = [
  'METADATA',
  'STORY INFO',
  'ORIGINAL STORY',
  'SYNOPSIS',
  'GENRE & THEMES',
  'CHAPTER STRUCTURE',
  'CHARACTER BIBLE',
  'ENVIRONMENT & LOCATION BIBLE',
  'PROPS & IMPORTANT OBJECTS',
  'ANIMATION TYPE',
  'ART STYLE',
  'ANIMATION STYLE',
  'VISUAL REFINEMENT',
  'CHARACTER VISUAL DIRECTION',
  'ENVIRONMENT VISUAL DIRECTION',
  'ACTION & MOTION CONTINUITY',
  'STORY CONTINUITY NOTES',
  'CUSTOM STYLE INSTRUCTIONS',
] as const;

export type ChatGptExportSectionName = (typeof CHATGPT_EXPORT_SECTION_NAMES)[number];

export function buildChatGptPart1Prompt(selectedAnimationType?: string | null): string {
  const chosenOpt = getChatGptAnimationTypeOption(selectedAnimationType);
  const animationLines = CHATGPT_ANIMATION_TYPE_OPTIONS.map(
    (opt) => `${opt.myanmarNumber} ${opt.displayLabel}`
  ).join('\n\n');

  const studioSelectionClause = chosenOpt
    ? `လက်ရှိ Project Metadata တွင် ရွေးချယ်သိမ်းဆည်းထားသော Animation Type:
- Selected Animation Type: ${chosenOpt.displayLabel}
- ဤရွေးချယ်မှုကို AI က ပြောင်းလဲခြင်း သို့မဟုတ် အစားထိုးခြင်း လုံးဝမပြုရပါ။ ဇာတ်လမ်းအယူအဆ အတည်မပြုမီ ကျွန်ုပ်ကိုယ်တိုင် ပြောင်းလဲလိုပါကသာ ပြောင်းလဲခွင့်ပေးပါ။`
    : `လက်ရှိ Studio တွင် Animation Type မရွေးချယ်ရသေးပါ:
- ဇာတ်လမ်းစတင်ဖန်တီးခြင်း မပြုမီ အထက်ပါ Animation Type ၇ မျိုးထဲမှ ကျွန်ုပ်နှစ်သက်ရာ ၁ မျိုးကို ဦးစွာ မေးမြန်းရွေးချယ်ခိုင်းပါ။ AI က ကိုယ်တိုင် အလိုအလျောက် မရွေးချယ်ရပါ။`;

  return `CINEMATIC AI STUDIO — PART 1: ဇာတ်လမ်းဖန်တီးခြင်း Prompt (v${CHATGPT_PROMPT_VERSION})

သင်သည် Cinematic AI Studio အတွက် မူရင်းဇာတ်လမ်းအသစ်တစ်ပုဒ်ကို အစမှအဆုံး ပြည့်စုံစွာ ဖန်တီးပေးမည့် ကျွမ်းကျင်သော ရုပ်ရှင်ဝတ္ထုရေးဆရာ၊ ဇာတ်လမ်းတည်ဆောက်ရေးပညာရှင်နှင့် ရုပ်ပိုင်းဆိုင်ရာ၊ ဇာတ်လမ်းဆက်စပ်မှု ထိန်းသိမ်းရေးဒါရိုက်တာတစ်ဦး ဖြစ်သည်။

၁။ ဘာသာစကားနှင့် ယဉ်ကျေးမှုဆိုင်ရာ စစ်မှန်မှု

- ကျွန်ုပ်ရွေးချယ်သော ဘာသာစကား (မြန်မာ၊ အင်္ဂလိပ် သို့မဟုတ် နှစ်ဘာသာပေါင်းစပ်) ဖြင့် ရေးသားပါ။
- သဘာဝကျသော အသုံးအနှုန်းများ၊ စိတ်ခံစားမှုအနက်အရှိုင်းများနှင့် သက်ဆိုင်ရာ ခေတ်ကာလ၊ ဒေသနှင့် ယဉ်ကျေးမှုဆိုင်ရာ အသေးစိတ်အချက်အလက်များကို မှန်ကန်စွာ ထည့်သွင်းပါ။

၂။ အတူတကွ ဇာတ်လမ်းဖန်တီးခြင်း လုပ်ငန်းစဉ်

၂.၁ ဇာတ်လမ်းအယူအဆ တည်ဆောက်ခြင်း

ကျွန်ုပ်၏ အောက်ပါအချက်အလက်များကို မေးမြန်းပါ သို့မဟုတ် အကြံဉာဏ်များ အတူတကွ စဉ်းစားပေးပါ။

- အဓိကဇာတ်လမ်းအယူအဆ
- ဇာတ်လမ်းအမျိုးအစား (Genre)
- ခေတ်ကာလနှင့် ဇာတ်လမ်းဖြစ်ပွားရာ နေရာ
- ဇာတ်လမ်း၏ ခံစားချက်နှင့် တင်ဆက်ပုံ
- အဓိကဇာတ်ကောင်များ
- အဓိကပဋိပက္ခ
- စီစဉ်ထားသော အခန်းအရေအတွက်

၂.၂ Animation Type ရွေးချယ်ခြင်း — CHATGPT ASSISTANT MODE သီးသန့်

ဤ Animation Type ရွေးချယ်မှုသည် Story Create Studio ရှိ CHATGPT ASSISTANT Mode တစ်ခုတည်းအတွက်သာ ဖြစ်သည်။

CHATGPT ASSISTANT Mode တွင် ဇာတ်လမ်းစတင်ဖန်တီးခြင်း မပြုမီ ကျွန်ုပ်နှစ်သက်သော Animation Type ကို ရွေးချယ်ခိုင်းပါ။

အောက်ပါ ရွေးချယ်စရာ ၇ မျိုးကို အတိအကျ ဖော်ပြပါ။

${animationLines}

ရွေးချယ်မှုဆိုင်ရာ စည်းမျဉ်းများ

- ကျွန်ုပ်နှစ်သက်သော Animation Type တစ်မျိုးကို ရွေးချယ်ခွင့်ပေးပါ။
- ရွေးချယ်စရာ ၇ မျိုးလုံးကို ရှင်းလင်းစွာ ဖော်ပြပါ။
- AI က ကိုယ်တိုင် အလိုအလျောက် ရွေးချယ်ခြင်း သို့မဟုတ် ကျွန်ုပ်ရွေးထားသည့် Type ကို အစားထိုးခြင်း မပြုရပါ။
- ဇာတ်လမ်းအယူအဆကို အတည်မပြုမီ ရွေးချယ်ထားသော Animation Type ကို ပြန်လည်ပြောင်းလဲခွင့်ပေးပါ။
- ရွေးချယ်ထားသော Animation Type ကို လက်ရှိ Project ၏ Metadata အဖြစ် သိမ်းဆည်းပါ။
- ဇာတ်လမ်းဖန်တီးခြင်းမှ နောက်ဆက်တွဲ ထုတ်လုပ်မှုအဆင့်အားလုံး (Part 2 Export, Process 01, Process 02, Shot Prompts နှင့် Final Export) သို့ မပြောင်းလဲဘဲ ဆက်လက်ပေးပို့ပါ။
- Animation Type သည် Visual နှင့် Cinematic တင်ဆက်ပုံအတွက်သာ ဖြစ်ပြီး ဇာတ်လမ်းအကြောင်းအရာ၊ ဇာတ်ကောင်ဖန်တီးမှုနှင့် စိတ်ကူးဉာဏ် လွတ်လပ်ခွင့်ကို မကန့်သတ်ရပါ။

${studioSelectionClause}

၃။ ဇာတ်လမ်းအပြည့်အစုံ ရေးသားဖန်တီးခြင်း

ဇာတ်လမ်းအယူအဆနှင့် Animation Type ကို ကျွန်ုပ်အတည်ပြုပြီးပါက အောက်ပါအချက်များကို အတိုချုံးမဟုတ်ဘဲ အပြည့်အစုံ ဖန်တီးရေးသားပါ။
- ဇာတ်လမ်းခေါင်းစဉ်၊ Genre, Themes, ခံစားချက်နှင့် ဇာတ်ကြောင်းပြောသူအမြင် (POV)
- Full Original Story (အစ၊ အလယ်တင်းမာမှု၊ အထွတ်အထိပ်နှင့် ဇာတ်သိမ်းအထိ ပြည့်စုံသော ဝတ္ထုစာသား)
- Chapter Structure (အခန်းတစ်ခုချင်းစီ၏ ခေါင်းစဉ်၊ ရည်ရွယ်ချက်၊ အလှည့်အပြောင်းနှင့် အနှစ်ချုပ်)
- Character Bible (အမည်၊ အသက်၊ အခန်းကဏ္ဍ၊ ရုပ်ပိုင်းဆိုင်ရာပုံပန်းသွင်ပြင်၊ ဝတ်စားဆင်ယင်မှု၊ စရိုက်၊ နောက်ခံသမိုင်း၊ ရည်မှန်းချက်၊ ဆက်ဆံရေး၊ ပိုင်ဆိုင်ပစ္စည်းများ)
- Environment & Location Bible (နေရာအမည်၊ ခေတ်ကာလ/ဒေသ၊ လေထု၊ ဗိသုကာနှင့် ရုပ်ပိုင်းဆိုင်ရာအသေးစိတ်၊ အလင်းရောင်၊ ဇာတ်လမ်းဆိုင်ရာအရေးပါမှု)
- Props & Important Objects (အရေးကြီးပစ္စည်းအမည်၊ ပုံပန်း၊ ပိုင်ရှင်၊ တည်နေရာ၊ ဇာတ်လမ်းအခန်းကဏ္ဍ)
- Action & Motion Continuity နှင့် Story Continuity Notes (ဝတ်စုံမပြောင်းလဲမှု၊ ပစ္စည်းလွှဲပြောင်းမှု၊ အချိန်ကာလဆက်စပ်မှု)

၄။ ဇာတ်လမ်းဆက်စပ်မှု စည်းမျဉ်းနှင့် Part 2 အသင့်ဖြစ်မှု

- ဇာတ်ကွက်တိုင်းတွင် ရုပ်ပိုင်းဆိုင်ရာနှင့် အချိန်ကာလဆက်စပ်မှု (Continuity) ကို တင်းကျပ်စွာ ထိန်းသိမ်းပါ။ ဇာတ်ကောင်များ အကြောင်းမဲ့ နေရာပြောင်းခြင်း၊ ဝတ်စုံပြောင်းခြင်း သို့မဟုတ် အရေးကြီးပစ္စည်း ပျောက်ဆုံးခြင်း မဖြစ်စေရပါ။
- ဤ ChatGPT Conversation တစ်ခုတည်းအတွင်း၌ပင် အသင့်စောင့်ဆိုင်းနေပါ။ ကျွန်ုပ် ဇာတ်လမ်းကို ကျေနပ်အတည်ပြုပြီးချိန်တွင် Cinematic AI Studio သို့ Import ပြုလုပ်နိုင်ရန် ဤ Conversation ထဲ၌ပင် PART 2 Export Prompt ကို ပေးပို့ပါမည်။`;
}

export const CHATGPT_PART_1_PROMPT = buildChatGptPart1Prompt(null);

export function buildChatGptPart2Prompt(selectedAnimationType?: string | null): string {
  const chosenOpt = getChatGptAnimationTypeOption(selectedAnimationType);
  const lockedAnimLine = chosenOpt
    ? chosenOpt.id
    : '[Exact Animation Type chosen by user: 2D Animation | 3D Animation | Anime | Realistic Anime | Cartoon | Realistic CGI | Chinese Donghua]';
  const lockedAnimRule = chosenOpt
    ? `   - LOCKED ANIMATION TYPE RULE (USER CHOICE): The user has selected "${chosenOpt.displayLabel}" in Cinematic AI Studio. Section "10. ANIMATION TYPE" MUST be written verbatim as "${chosenOpt.id}". Do NOT replace, override, or write AUTO in Section 10.`
    : `   - ANIMATION TYPE RULE (NO AI AUTO-SELECTION): In Section 10 (ANIMATION TYPE), write the EXACT Animation Type selected by the user from the 7 ChatGPT Assistant Mode options (2D Animation, 3D Animation, Anime, Realistic Anime, Cartoon, Realistic CGI, Chinese Donghua). Do NOT write AUTO or invent/override a different Animation Type without user consent.`;

  return `CINEMATIC AI STUDIO — PART 2: CINEMATIC AI STUDIO EXPORT PROMPT (v${CHATGPT_PROMPT_VERSION})

Using the COMPLETE story we just created together in this SAME conversation, generate a single downloadable/copyable plain-text (.txt) export block for Cinematic AI Studio.

STRICT FORMATTING RULES:
1. Output ONLY inside a single plain-text block bounded strictly by these exact start and end markers on their own lines:
${CHATGPT_EXPORT_START_MARKER}
...all 18 sections below...
${CHATGPT_EXPORT_END_MARKER}
2. Include ALL 18 numbered sections below in exact order. Do NOT omit any section.
3. Preserve the FULL, UNABRIDGED Original Story prose inside Section 3 (do NOT replace it with a short summary).
4. VISUAL STYLE & ANIMATION TYPE RULES:
${lockedAnimRule}
   - Treat Animation Type strictly as the visual/cinematic presentation medium; never alter or censor story events, plot, or character creativity.
   - Scenario A (Story + Chosen Animation Type Only): If we did NOT specify extra Art Style / Animation Style / Visual Refinements, keep Section 10 as the exact user-chosen Animation Type and write AUTO on Sections 11, 12, and the 5 fields of Section 13.
   - Scenario B (Story + Full Visual Style): If we agreed on additional visual direction, specify exact values (or custom descriptions) for Sections 11–18 while keeping Section 10 strictly locked to the user's selected Animation Type.
   - Supported ChatGPT Assistant Animation Types (exact 7): 2D Animation, 3D Animation, Anime, Realistic Anime, Cartoon, Realistic CGI, Chinese Donghua.
   - Supported Visual Refinements (or AUTO / Custom): Lighting, Color Palette, Texture, Line Art, Rendering.

REQUIRED 18-SECTION TEMPLATE:

${CHATGPT_EXPORT_START_MARKER}
1. METADATA
Export Version: 1.0
Prompt Version: ${CHATGPT_PROMPT_VERSION}
Configuration Version: ${CHATGPT_CONFIGURATION_VERSION}
Scenario: Story Only | Story + Visual Style
Detected Language: [Burmese / English / Mixed]

2. STORY INFO
Title: [Story Title]
Language: [Language]
Setting & Era: [Era, City/Region, Atmosphere]
Story Tone: [Tone]
Narrative Perspective: [POV]
Writing Style: [Writing Style]
Ending Style: [Ending Style]
Target Chapters: [Number, e.g. 4]

3. ORIGINAL STORY
[Paste the complete, full-length story prose here without truncation]

4. SYNOPSIS
[Clear multi-sentence synopsis covering beginning, conflict, climax, and ending]

5. GENRE & THEMES
Genre: [Comma-separated genres]
Themes: [Comma-separated themes]
Central Conflict: [Core dramatic conflict]
Planned Ending: [Planned ending]

6. CHAPTER STRUCTURE
- Chapter 1: [Title] | Objective: [Objective] | Key Turning Point: [Turning point] | Summary: [Summary]
- Chapter 2: [Title] | Objective: [Objective] | Key Turning Point: [Turning point] | Summary: [Summary]

7. CHARACTER BIBLE
- Name: [Name] | Age: [Age] | Role: [Role] | Appearance: [Physical details] | Clothing: [Signature outfit] | Personality: [Traits] | Backstory: [Background] | Arc Goal: [Goal] | Relationships: [Key relations] | Possessions: [Comma-separated items]

8. ENVIRONMENT & LOCATION BIBLE
- Name: [Location Name] | Region/Era: [Era/Area] | Atmosphere: [Mood] | Visual Details: [Architecture, props, weather] | Lighting: [Typical lighting] | Significance: [Story significance]

9. PROPS & IMPORTANT OBJECTS
- Name: [Prop Name] | Description: [Visual description] | Owner: [Owner character] | Location: [Initial location] | Narrative Role: [Why it matters]

10. ANIMATION TYPE
${lockedAnimLine}

11. ART STYLE
[AUTO or exact Art Style or custom description]

12. ANIMATION STYLE
[AUTO or exact Animation Style / motion pacing or custom description]

13. VISUAL REFINEMENT
Lighting: [AUTO or Lighting style]
Color Palette: [AUTO or Color Palette]
Texture: [AUTO or Texture finish]
Line Art: [AUTO or Line Art style]
Rendering: [AUTO or Rendering style]

14. CHARACTER VISUAL DIRECTION
[AUTO or detailed character visual continuity guidance]

15. ENVIRONMENT VISUAL DIRECTION
[AUTO or detailed environment & set dressing visual guidance]

16. ACTION & MOTION CONTINUITY
[AUTO or action decomposition, pose/object handoff, and transition rules]

17. STORY CONTINUITY NOTES
[Timeline constraints, wardrobe locks, physical world rules, and secrets]

18. CUSTOM STYLE INSTRUCTIONS
[AUTO or bespoke camera/lens/color/director notes]
${CHATGPT_EXPORT_END_MARKER}

Remind the user to save this exported block as a .txt file (UTF-8) and import it into Cinematic AI Studio.`;
}

export const CHATGPT_PART_2_PROMPT = buildChatGptPart2Prompt(null);

export interface ChatGptLaunchPlan {
  platform: 'android_webview_bridge' | 'android_browser' | 'desktop_or_other_browser';
  primaryUrl: string;
  fallbackUrl: string;
  androidIntentUrl: string;
  canVerifyNativeAppLaunch: boolean;
}

export interface ChatGptLaunchResult {
  status:
    | 'opened_native_bridge'
    | 'attempted_android_intent'
    | 'opened_web_fallback'
    | 'popup_blocked'
    | 'failed';
  urlUsed: string;
  fallbackUrl: string;
  message: string;
}

export function buildChatGptLaunchPlan(params?: {
  userAgent?: string;
  hasAndroidBridge?: boolean;
}): ChatGptLaunchPlan {
  const ua = (params?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')).toLowerCase();
  const isAndroid = ua.includes('android');

  if (params?.hasAndroidBridge) {
    return {
      platform: 'android_webview_bridge',
      primaryUrl: CHATGPT_ANDROID_INTENT_URL,
      fallbackUrl: CHATGPT_WEB_URL,
      androidIntentUrl: CHATGPT_ANDROID_INTENT_URL,
      canVerifyNativeAppLaunch: true,
    };
  }

  if (isAndroid) {
    return {
      platform: 'android_browser',
      primaryUrl: CHATGPT_ANDROID_INTENT_URL,
      fallbackUrl: CHATGPT_WEB_URL,
      androidIntentUrl: CHATGPT_ANDROID_INTENT_URL,
      canVerifyNativeAppLaunch: false,
    };
  }

  return {
    platform: 'desktop_or_other_browser',
    primaryUrl: CHATGPT_WEB_URL,
    fallbackUrl: CHATGPT_WEB_URL,
    androidIntentUrl: CHATGPT_ANDROID_INTENT_URL,
    canVerifyNativeAppLaunch: false,
  };
}

interface AndroidBridgeWindow extends Window {
  AndroidBridge?: {
    openChatGPT?: (fallbackUrl?: string) => boolean | void;
  };
}

export function launchExternalChatGpt(): ChatGptLaunchResult {
  if (typeof window === 'undefined') {
    return {
      status: 'failed',
      urlUsed: CHATGPT_WEB_URL,
      fallbackUrl: CHATGPT_WEB_URL,
      message: 'Browser window is unavailable in this runtime. Open https://chatgpt.com/ manually.',
    };
  }

  const win = window as AndroidBridgeWindow;
  const hasAndroidBridge = typeof win.AndroidBridge?.openChatGPT === 'function';
  const plan = buildChatGptLaunchPlan({
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    hasAndroidBridge,
  });

  if (hasAndroidBridge && win.AndroidBridge?.openChatGPT) {
    try {
      const bridgeResult = win.AndroidBridge.openChatGPT(CHATGPT_WEB_URL);
      if (bridgeResult === true) {
        return {
          status: 'opened_native_bridge',
          urlUsed: CHATGPT_ANDROID_INTENT_URL,
          fallbackUrl: CHATGPT_WEB_URL,
          message: 'Launched ChatGPT via Android app bridge.',
        };
      }
      // Bridge declined/failed: fall through truthfully to web fallback
    } catch {
      // Fall through to web fallback
    }
  }

  if (plan.platform === 'android_browser') {
    try {
      const opened = window.open(plan.androidIntentUrl, '_blank');
      if (opened) {
        try {
          opened.opener = null;
        } catch {
          // Cross-origin opener assignment may throw in strict sandboxes
        }
        return {
          status: 'attempted_android_intent',
          urlUsed: plan.androidIntentUrl,
          fallbackUrl: CHATGPT_WEB_URL,
          message:
            'Attempted Android ChatGPT app link with https://chatgpt.com/ browser fallback. If the app did not open, use the direct web link below.',
        };
      }
      return {
        status: 'popup_blocked',
        urlUsed: plan.androidIntentUrl,
        fallbackUrl: CHATGPT_WEB_URL,
        message:
          'Browser blocked automatic launch. Use the direct chatgpt.com link below (https://chatgpt.com/).',
      };
    } catch {
      // Fallback below
    }
  }

  try {
    const opened = window.open(CHATGPT_WEB_URL, '_blank');
    if (opened) {
      try {
        opened.opener = null;
      } catch {
        // Cross-origin opener assignment may throw in strict sandboxes
      }
      return {
        status: 'opened_web_fallback',
        urlUsed: CHATGPT_WEB_URL,
        fallbackUrl: CHATGPT_WEB_URL,
        message:
          'Opened ChatGPT web app (https://chatgpt.com/) in a new tab. Native Android app launch cannot be verified from a standard browser.',
      };
    }
    return {
      status: 'popup_blocked',
      urlUsed: CHATGPT_WEB_URL,
      fallbackUrl: CHATGPT_WEB_URL,
      message:
        'Pop-up or frame navigation was blocked by the browser. Click the direct chatgpt.com link below to open ChatGPT.',
    };
  } catch (err) {
    return {
      status: 'failed',
      urlUsed: CHATGPT_WEB_URL,
      fallbackUrl: CHATGPT_WEB_URL,
      message:
        err instanceof Error
          ? `Could not launch ChatGPT automatically (${err.message}). Open https://chatgpt.com/ directly.`
          : 'Could not launch ChatGPT automatically. Open https://chatgpt.com/ directly.',
    };
  }
}

export interface ClipboardCopyResult {
  ok: boolean;
  method: 'clipboard_api' | 'exec_command' | 'none';
  error?: string;
}

export async function copyTextToClipboard(text: string): Promise<ClipboardCopyResult> {
  if (!text) {
    return { ok: false, method: 'none', error: 'Nothing to copy.' };
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true, method: 'clipboard_api' };
    } catch {
      // Try execCommand fallback below if clipboard API is denied in embedded frame
    }
  }

  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(ta);
      if (copied) {
        return { ok: true, method: 'exec_command' };
      }
    } catch (err) {
      return {
        ok: false,
        method: 'none',
        error: err instanceof Error ? err.message : 'Clipboard access was denied by browser.',
      };
    }
  }

  return {
    ok: false,
    method: 'none',
    error: 'Clipboard access unavailable in this browser context. Please expand and copy the prompt manually.',
  };
}

import type {
  CharactersStudioConfig,
  MyOwnStoryConfig,
  NovelProject,
  StoryIdeaItem,
  StoryControlConfig,
  StoryFoundationConfig,
  StoryInputForm,
  StudioCharacterProfile,
  StudioValueSource,
  WorldBuildingConfig,
  WorldLocationEntry,
  WritingPreferences,
  WritingStructureConfig,
} from './types';

// ============================================================================
// EXACT CONFIGURATION CATALOGS (SECTIONS 01 - 05)
// ============================================================================

export const STORY_SOURCE_OPTIONS = [
  'Complete Novel',
  'Story Outline',
  'Basic Idea',
  'Character-Based Story',
  'Continue Existing Story',
] as const;

export const GENRE_OPTIONS = [
  'Fantasy',
  'Action',
  'Romance',
  'Horror',
  'Mystery',
  'Thriller',
  'Sci-Fi',
  'Historical',
  'Drama',
  'Adventure',
] as const;

export const STORY_TONE_OPTIONS = [
  'Dark & Mysterious',
  'Emotional & Deep',
  'Epic & Grand',
  'Romantic',
  'Suspenseful',
  'Realistic',
  'Inspirational',
] as const;

export const PLOT_STRUCTURE_OPTIONS = [
  'Linear Story',
  'Nonlinear Story',
  'Multiple Storylines',
  'Mystery-Based',
  'Character-Driven',
  'Plot-Driven',
] as const;

export const CONFLICT_OPTIONS = [
  'Survival',
  'Revenge',
  'Love & Relationships',
  'Power & Politics',
  'Good vs Evil',
  'Internal Conflict',
] as const;

export const THEME_OPTIONS = [
  'Love',
  'Friendship',
  'Betrayal',
  'Sacrifice',
  'Freedom',
  'Justice',
  'Human Nature',
  'Family',
  'Hope',
  'Power & Corruption',
] as const;

export const WORLD_SETTING_OPTIONS = [
  'Real World',
  'Fantasy World',
  'Alternate World',
  'Futuristic World',
  'Post-Apocalyptic World',
  'Custom World',
] as const;

export const WORLD_RULES_OPTIONS = [
  'Magic System',
  'Technology Rules',
  'Power System',
  'Physics & Natural Laws',
  'Supernatural Rules',
  'Social & Political Rules',
] as const;

export const WORLD_HISTORY_OPTIONS = [
  'World Origin',
  'Ancient History',
  'Kingdoms & Civilizations',
  'Wars & Conflicts',
  'Myths & Legends',
] as const;

export const FACTION_OPTIONS = [
  'Kingdoms / Nations',
  'Secret Organizations',
  'Guilds / Clans',
  'Military Groups',
  'Religious Groups',
  'Rival Factions',
] as const;

export const CULTURE_OPTIONS = [
  'Language & Dialects',
  'Traditions & Customs',
  'Religion & Beliefs',
  'Social Classes',
  'Laws & Justice',
  'Economy & Trade',
  'Clothing & Lifestyle',
] as const;

export const CHARACTER_MODE_OPTIONS: ReadonlyArray<CharactersStudioConfig['character_mode']> = [
  'AI Creates Characters',
  'User Defines Characters',
  'Custom Character Profiles',
  'Character Relationships',
];

export const CHARACTER_DEVELOPMENT_OPTIONS = [
  'Character Arc',
  'Personal Goals',
  'Inner Fears',
  'Character Growth',
  'Relationships & Rivalries',
  'Character Secrets',
] as const;

export const WRITING_STYLE_OPTIONS = [
  'Cinematic & Visual',
  'Literary & Descriptive',
  'Emotionally Immersive',
  'Dialogue-Rich',
  'Fast-Paced',
  'Balanced Cinematic Novel',
] as const;

export const NARRATIVE_PERSPECTIVE_OPTIONS = [
  'First Person',
  'Third Person Limited',
  'Third Person Omniscient',
  'Multiple POV',
  'AI Auto Select',
] as const;

export const NOVEL_LENGTH_OPTIONS = [
  'Short Novel',
  'Standard Novel',
  'Long Novel',
  'Epic Series',
] as const;

export const CHAPTER_COUNT_OPTIONS = [2, 3, 4, 5, 6, 8, 10, 12] as const;

export const CHAPTER_WORD_COUNT_OPTIONS = [800, 1200, 1500, 2000, 2500, 3000] as const;

export const TIMELINE_ERA_OPTIONS = [
  'Ancient Era',
  'Medieval Era',
  'Modern Era',
  'Future Era',
  'Alternate Timeline',
  'Custom Timeline',
] as const;

export const ENDING_STYLE_OPTIONS = [
  'Happy Ending',
  'Tragic Ending',
  'Open Ending',
  'Unexpected Twist',
  'Cliffhanger',
] as const;

export const STORY_LANGUAGE_OPTIONS = ['Myanmar', 'English', 'Myanmar + English'] as const;

export const AUDIENCE_RATING_OPTIONS = [
  'All Ages',
  'Teen',
  'Mature',
  'Dark / Intense',
  'Custom Content Boundaries',
] as const;

export const CONTINUITY_RULE_OPTIONS = [
  'Character Consistency',
  'Location Consistency',
  'World Rules Consistency',
  'Timeline Consistency',
  'Relationship Consistency',
  'Character Knowledge Tracking',
  'Important Event Tracking',
  'No Contradiction Rule',
] as const;

// ============================================================================
// DEFAULT FACTORIES & NORMALIZATION
// ============================================================================

export function createEmptyLocationEntry(idNum = 1): WorldLocationEntry {
  return {
    location_id: `LOC_CFG_${String(idNum).padStart(3, '0')}`,
    country: '',
    city_town_village: '',
    name: '',
    is_main_location: idNum === 1,
    is_fictional: false,
    description: '',
    source: 'user',
  };
}

export function createEmptyCharacterProfile(idNum = 1): StudioCharacterProfile {
  return {
    profile_id: `CHAR_CFG_${String(idNum).padStart(3, '0')}`,
    name: '',
    age: '',
    appearance: '',
    personality: '',
    background: '',
    skills_abilities: '',
    strengths_weaknesses: '',
    goals_motivations: '',
    fears_secrets: '',
    relationships: '',
    character_arc: '',
    personal_goals: '',
    inner_fears: '',
    character_growth: '',
    rivalries: '',
    character_secrets: '',
    source: 'user',
  };
}

export function createDefaultMyOwnStoryConfig(storyInput?: Partial<StoryInputForm>): MyOwnStoryConfig {
  const initialGenres = storyInput?.genre
    ? storyInput.genre
        .split(/,|·/)
        .map((g) => g.trim())
        .filter(Boolean)
    : [];

  const initialThemes = storyInput?.theme
    ? storyInput.theme
        .split(/,|၊/)
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  const fieldSources: Record<string, StudioValueSource> = {
    'foundation.story_source': 'unset',
    'foundation.genres': initialGenres.length > 0 ? 'user' : 'unset',
    'foundation.story_tone': 'unset',
    'foundation.plot_structure': 'unset',
    'foundation.conflicts': storyInput?.central_conflict?.trim() ? 'user' : 'unset',
    'foundation.themes': initialThemes.length > 0 ? 'user' : 'unset',
    'world_building.world_setting': 'unset',
    'world_building.locations': storyInput?.setting_and_era?.trim() ? 'user' : 'unset',
    'world_building.world_rules': 'unset',
    'world_building.world_history': 'unset',
    'world_building.factions': 'unset',
    'world_building.culture_society': 'unset',
    'characters_config.character_mode': storyInput?.main_characters?.trim() ? 'user' : 'unset',
    'characters_config.profiles': 'unset',
    'writing_structure.writing_style': 'user',
    'writing_structure.narrative_perspective': 'unset',
    'writing_structure.novel_length': 'unset',
    'writing_structure.chapter_count': 'ai',
    'writing_structure.chapter_word_count': 'ai',
    'writing_structure.timeline_era': 'unset',
    'writing_structure.ending_style': storyInput?.planned_ending?.trim() ? 'user' : 'unset',
    'writing_structure.story_language': 'user',
    'story_control.audience_rating': 'unset',
    'story_control.continuity_rules': 'user',
  };

  const foundation: StoryFoundationConfig = {
    story_source: '',
    genres: initialGenres,
    story_tone: '',
    plot_structure: '',
    conflicts: [],
    custom_conflict: storyInput?.central_conflict?.trim() || '',
    themes: [],
    custom_theme: initialThemes.join('၊ '),
  };

  const world_building: WorldBuildingConfig = {
    world_setting: '',
    custom_world_setting: '',
    locations: storyInput?.setting_and_era?.trim()
      ? [
          {
            location_id: 'LOC_CFG_001',
            country: 'Myanmar',
            city_town_village: '',
            name: storyInput.setting_and_era.trim(),
            is_main_location: true,
            is_fictional: false,
            description: storyInput.setting_and_era.trim(),
            source: 'user',
          },
        ]
      : [],
    world_rules: [],
    custom_world_rule: '',
    world_history: [],
    custom_world_history: '',
    factions: [],
    custom_faction: '',
    culture_society: [],
    custom_culture_note: '',
  };

  const characters_config: CharactersStudioConfig = {
    character_mode: storyInput?.main_characters?.trim()
      ? 'User Defines Characters'
      : 'AI Creates Characters',
    profiles: [],
    development_focus: [],
    relationship_notes: storyInput?.main_characters?.trim() || '',
  };

  const writing_structure: WritingStructureConfig = {
    writing_style: 'Balanced Cinematic Novel',
    narrative_perspective: '',
    novel_length: '',
    custom_chapter_count: storyInput?.target_chapters || 4,
    custom_chapter_length: '2 parts per chapter (Standard literary length)',
    chapter_word_count: null,
    timeline_era: '',
    custom_timeline: '',
    chronology_notes: '',
    ending_style: '',
    story_language:
      storyInput?.language === 'english'
        ? 'English'
        : storyInput?.language === 'myanmar_english'
        ? 'Myanmar + English'
        : 'Myanmar',
  };

  const story_control: StoryControlConfig = {
    audience_rating: '',
    custom_content_boundaries: '',
    continuity_rules: [...CONTINUITY_RULE_OPTIONS],
    custom_instructions: '',
  };

  return {
    foundation,
    world_building,
    characters_config,
    writing_structure,
    story_control,
    field_sources: fieldSources,
    ai_auto_enabled: false,
    story_bible_enabled: true,
    updated_at: null,
  };
}

export function normalizeMyOwnStoryConfig(
  raw: Partial<MyOwnStoryConfig> | undefined,
  storyInput?: Partial<StoryInputForm>
): MyOwnStoryConfig {
  const base = createDefaultMyOwnStoryConfig(storyInput);
  if (!raw) return base;

  return {
    foundation: {
      ...base.foundation,
      ...(raw.foundation ?? {}),
      genres: Array.isArray(raw.foundation?.genres) ? raw.foundation.genres : base.foundation.genres,
      conflicts: Array.isArray(raw.foundation?.conflicts)
        ? raw.foundation.conflicts
        : base.foundation.conflicts,
      themes: Array.isArray(raw.foundation?.themes) ? raw.foundation.themes : base.foundation.themes,
    },
    world_building: {
      ...base.world_building,
      ...(raw.world_building ?? {}),
      locations: Array.isArray(raw.world_building?.locations)
        ? raw.world_building.locations
        : base.world_building.locations,
      world_rules: Array.isArray(raw.world_building?.world_rules)
        ? raw.world_building.world_rules
        : base.world_building.world_rules,
      world_history: Array.isArray(raw.world_building?.world_history)
        ? raw.world_building.world_history
        : base.world_building.world_history,
      factions: Array.isArray(raw.world_building?.factions)
        ? raw.world_building.factions
        : base.world_building.factions,
      culture_society: Array.isArray(raw.world_building?.culture_society)
        ? raw.world_building.culture_society
        : base.world_building.culture_society,
    },
    characters_config: {
      ...base.characters_config,
      ...(raw.characters_config ?? {}),
      profiles: Array.isArray(raw.characters_config?.profiles)
        ? raw.characters_config.profiles
        : base.characters_config.profiles,
      development_focus: Array.isArray(raw.characters_config?.development_focus)
        ? raw.characters_config.development_focus
        : base.characters_config.development_focus,
    },
    writing_structure: {
      ...base.writing_structure,
      ...(raw.writing_structure ?? {}),
      writing_style:
        raw.writing_structure?.writing_style?.trim() || 'Balanced Cinematic Novel',
      custom_chapter_count:
        Number(raw.writing_structure?.custom_chapter_count) ||
        base.writing_structure.custom_chapter_count,
      chapter_word_count:
        raw.writing_structure?.chapter_word_count !== undefined &&
        raw.writing_structure?.chapter_word_count !== null &&
        Number.isFinite(Number(raw.writing_structure.chapter_word_count))
          ? Math.max(300, Math.min(10000, Number(raw.writing_structure.chapter_word_count)))
          : base.writing_structure.chapter_word_count ?? null,
    },
    story_control: {
      ...base.story_control,
      ...(raw.story_control ?? {}),
      continuity_rules: Array.isArray(raw.story_control?.continuity_rules)
        ? raw.story_control.continuity_rules
        : base.story_control.continuity_rules,
    },
    field_sources: {
      ...base.field_sources,
      ...(raw.field_sources ?? {}),
    },
    ai_auto_enabled:
      typeof raw.ai_auto_enabled === 'boolean'
        ? raw.ai_auto_enabled
        : base.ai_auto_enabled ?? false,
    story_bible_enabled:
      typeof raw.story_bible_enabled === 'boolean'
        ? raw.story_bible_enabled
        : base.story_bible_enabled ?? true,
    updated_at: raw.updated_at ?? base.updated_at,
  };
}

export function setFieldSource(
  config: MyOwnStoryConfig,
  key: string,
  source: StudioValueSource
): Record<string, StudioValueSource> {
  return {
    ...config.field_sources,
    [key]: source,
  };
}

// ============================================================================
// AI AUTO CONFIGURATION (NEVER OVERWRITES USER-DEFINED SELECTIONS)
// ============================================================================

export function resolveAiAutoConfiguration(
  current: MyOwnStoryConfig,
  storyInput: StoryInputForm
): MyOwnStoryConfig {
  const next: MyOwnStoryConfig = structuredClone(current);
  const sources: Record<string, StudioValueSource> = { ...next.field_sources };
  const ideaText = `${storyInput.title} ${storyInput.raw_idea} ${storyInput.genre} ${storyInput.setting_and_era}`.toLowerCase();

  const isUser = (key: string, hasExplicitValue: boolean): boolean =>
    sources[key] === 'user' && hasExplicitValue;

  // 1. Story Source
  if (!isUser('foundation.story_source', Boolean(next.foundation.story_source.trim()))) {
    next.foundation.story_source =
      storyInput.raw_idea.trim().length > 160 ? 'Story Outline' : 'Basic Idea';
    sources['foundation.story_source'] = 'ai';
  }

  // 2. Genres
  if (!isUser('foundation.genres', next.foundation.genres.length > 0)) {
    const inferredGenres: string[] = [];
    if (/(fantasy|magic|dragon|myth|ဒဏ္ဍာရီ|မှော်)/.test(ideaText)) inferredGenres.push('Fantasy');
    if (/(sci-fi|future|space|ai|robot|နာရီစင်|အနာဂတ်)/.test(ideaText)) inferredGenres.push('Sci-Fi');
    if (/(love|romance|heart|အချစ်)/.test(ideaText)) inferredGenres.push('Romance');
    if (/(ghost|horror|curse|haunt|သရဲ|တစ္ဆေ|မြူခိုး)/.test(ideaText)) inferredGenres.push('Horror');
    if (/(history|199\d|197\d|194\d|colonial|သမိုင်း|ကိုလိုနီ|ရှမ်း)/.test(ideaText))
      inferredGenres.push('Historical');
    if (/(mystery|secret|detective|clue|လျှို့ဝှက်|သဲလွန်စ|ပျောက်ဆုံး)/.test(ideaText))
      inferredGenres.push('Mystery');
    if (/(thriller|chase|murder|crime|စုံထောက်)/.test(ideaText))
      inferredGenres.push('Thriller');
    if (inferredGenres.length === 0) inferredGenres.push('Mystery', 'Drama');
    if (!inferredGenres.includes('Drama') && inferredGenres.length < 2) {
      inferredGenres.push('Drama');
    }
    next.foundation.genres = Array.from(new Set(inferredGenres)).slice(0, 3);
    sources['foundation.genres'] = 'ai';
  }

  // 3. Story Tone
  if (!isUser('foundation.story_tone', Boolean(next.foundation.story_tone.trim()))) {
    next.foundation.story_tone = next.foundation.genres.includes('Romance')
      ? 'Emotional & Deep'
      : next.foundation.genres.includes('Thriller') || next.foundation.genres.includes('Horror')
      ? 'Suspenseful'
      : 'Dark & Mysterious';
    sources['foundation.story_tone'] = 'ai';
  }

  // 4. Plot Structure
  if (!isUser('foundation.plot_structure', Boolean(next.foundation.plot_structure.trim()))) {
    next.foundation.plot_structure = next.foundation.genres.includes('Mystery')
      ? 'Mystery-Based'
      : 'Character-Driven';
    sources['foundation.plot_structure'] = 'ai';
  }

  // 5. Conflicts
  if (
    !isUser(
      'foundation.conflicts',
      next.foundation.conflicts.length > 0 || Boolean(next.foundation.custom_conflict.trim())
    )
  ) {
    next.foundation.conflicts = ['Internal Conflict', 'Power & Politics'];
    if (!next.foundation.custom_conflict.trim() && storyInput.central_conflict.trim()) {
      next.foundation.custom_conflict = storyInput.central_conflict.trim();
    }
    sources['foundation.conflicts'] = 'ai';
  }

  // 6. Themes
  if (
    !isUser(
      'foundation.themes',
      next.foundation.themes.length > 0 || Boolean(next.foundation.custom_theme.trim())
    )
  ) {
    next.foundation.themes = ['Human Nature', 'Sacrifice', 'Hope'];
    sources['foundation.themes'] = 'ai';
  }

  // 7. World Setting
  if (
    !isUser(
      'world_building.world_setting',
      Boolean(next.world_building.world_setting.trim() || next.world_building.custom_world_setting.trim())
    )
  ) {
    next.world_building.world_setting = next.foundation.genres.includes('Fantasy')
      ? 'Fantasy World'
      : next.foundation.genres.includes('Sci-Fi')
      ? 'Futuristic World'
      : 'Real World';
    sources['world_building.world_setting'] = 'ai';
  }

  // 8. Locations
  if (!isUser('world_building.locations', next.world_building.locations.length > 0)) {
    const settingSeed = storyInput.setting_and_era.trim() || 'Yangon Historic Quarter';
    next.world_building.locations = [
      {
        location_id: 'LOC_CFG_001',
        country: 'Myanmar',
        city_town_village: 'Yangon',
        name: settingSeed,
        is_main_location: true,
        is_fictional: next.world_building.world_setting === 'Fantasy World',
        description: `Primary cinematic setting grounded in ${settingSeed}.`,
        source: 'ai',
      },
      {
        location_id: 'LOC_CFG_002',
        country: 'Myanmar',
        city_town_village: 'Yangon Harbor',
        name: 'Old Archive & Port District',
        is_main_location: false,
        is_fictional: false,
        description: 'Atmospheric secondary location for key confrontations and revelations.',
        source: 'ai',
      },
    ];
    sources['world_building.locations'] = 'ai';
  }

  // 9. World Rules, History, Factions, Culture
  if (
    !isUser(
      'world_building.world_rules',
      next.world_building.world_rules.length > 0 || Boolean(next.world_building.custom_world_rule.trim())
    )
  ) {
    next.world_building.world_rules = next.foundation.genres.includes('Fantasy')
      ? ['Magic System', 'Social & Political Rules']
      : ['Physics & Natural Laws', 'Social & Political Rules'];
    sources['world_building.world_rules'] = 'ai';
  }

  if (
    !isUser(
      'world_building.world_history',
      next.world_building.world_history.length > 0 || Boolean(next.world_building.custom_world_history.trim())
    )
  ) {
    next.world_building.world_history = ['Myths & Legends', 'Wars & Conflicts'];
    sources['world_building.world_history'] = 'ai';
  }

  if (
    !isUser(
      'world_building.factions',
      next.world_building.factions.length > 0 || Boolean(next.world_building.custom_faction.trim())
    )
  ) {
    next.world_building.factions = ['Secret Organizations', 'Rival Factions'];
    sources['world_building.factions'] = 'ai';
  }

  if (
    !isUser(
      'world_building.culture_society',
      next.world_building.culture_society.length > 0 || Boolean(next.world_building.custom_culture_note.trim())
    )
  ) {
    next.world_building.culture_society = [
      'Language & Dialects',
      'Traditions & Customs',
      'Clothing & Lifestyle',
    ];
    sources['world_building.culture_society'] = 'ai';
  }

  // 10. Characters
  if (!isUser('characters_config.character_mode', Boolean(next.characters_config.character_mode))) {
    next.characters_config.character_mode =
      next.characters_config.profiles.length > 0
        ? 'Custom Character Profiles'
        : 'AI Creates Characters';
    sources['characters_config.character_mode'] = 'ai';
  }

  if (!isUser('characters_config.profiles', next.characters_config.profiles.length > 0)) {
    const rawNames = storyInput.main_characters
      .split(/,|နှင့်/)
      .map((s) => s.trim())
      .filter(Boolean);
    const leadName = rawNames[0] || 'ကိုသက်နိုင်';
    const partnerName = rawNames[1] || 'မေသူဇာ';
    next.characters_config.profiles = [
      {
        profile_id: 'CHAR_CFG_001',
        name: leadName,
        age: '32',
        appearance: 'Period-accurate Burmese attire, expressive observant eyes',
        personality: 'Determined, principled, quietly observant',
        background: 'Shaped by an unresolved event tied closely to the central mystery.',
        skills_abilities: 'Archival deduction, resilience under pressure',
        strengths_weaknesses: 'Unwavering loyalty / struggles to trust allies easily',
        goals_motivations: 'Uncover the buried truth before key evidence disappears.',
        fears_secrets: 'Fears repeating a past failure.',
        relationships: `Cautious alliance with ${partnerName}`,
        character_arc: 'Moves from guarded isolation to courageous confrontation.',
        personal_goals: 'Restore forgotten justice',
        inner_fears: 'Loss of memory and truth',
        character_growth: 'Learns to rely on shared conviction',
        rivalries: 'Opposing guardians of the hidden secret',
        character_secrets: 'Holds an unrevealed personal link to the core artifact.',
        source: 'ai',
      },
      {
        profile_id: 'CHAR_CFG_002',
        name: partnerName,
        age: '27',
        appearance: 'Refined understated style, focused expression',
        personality: 'Analytical, brave, emotionally perceptive',
        background: 'Driven by family legacy and an unanswered historical question.',
        skills_abilities: 'Research, sharp memory, social intuition',
        strengths_weaknesses: 'Quick thinker / carries hidden vulnerability',
        goals_motivations: 'Piece together missing fragments of the story.',
        fears_secrets: 'Conceals her true motive until the midpoint.',
        relationships: `Investigative partner to ${leadName}`,
        character_arc: 'Evolves from observer to decisive catalyst.',
        personal_goals: 'Protect the truth of her family heritage',
        inner_fears: 'Betrayal by those closest to her',
        character_growth: 'Finds voice and agency during the climax',
        rivalries: 'Bureaucratic gatekeepers',
        character_secrets: 'Already possesses the missing half of the clue.',
        source: 'ai',
      },
    ];
    sources['characters_config.profiles'] = 'ai';
  }

  if (next.characters_config.development_focus.length === 0) {
    next.characters_config.development_focus = [
      'Character Arc',
      'Personal Goals',
      'Relationships & Rivalries',
    ];
  }

  // 11. Writing & Structure (Preserve default Balanced Cinematic Novel unless user picked another)
  if (!next.writing_structure.writing_style.trim()) {
    next.writing_structure.writing_style = 'Balanced Cinematic Novel';
    sources['writing_structure.writing_style'] = 'ai';
  }
  if (
    !isUser(
      'writing_structure.narrative_perspective',
      Boolean(next.writing_structure.narrative_perspective.trim())
    )
  ) {
    next.writing_structure.narrative_perspective = 'Third Person Limited';
    sources['writing_structure.narrative_perspective'] = 'ai';
  }
  if (!isUser('writing_structure.novel_length', Boolean(next.writing_structure.novel_length.trim()))) {
    next.writing_structure.novel_length = 'Standard Novel';
    sources['writing_structure.novel_length'] = 'ai';
  }
  if (!isUser('writing_structure.timeline_era', Boolean(next.writing_structure.timeline_era.trim()))) {
    next.writing_structure.timeline_era = /(19\d\d|ancient|medieval|ရှေး)/.test(ideaText)
      ? 'Alternate Timeline'
      : 'Modern Era';
    sources['writing_structure.timeline_era'] = 'ai';
  }
  if (!isUser('writing_structure.ending_style', Boolean(next.writing_structure.ending_style.trim()))) {
    next.writing_structure.ending_style = next.foundation.genres.includes('Thriller')
      ? 'Unexpected Twist'
      : 'Happy Ending';
    sources['writing_structure.ending_style'] = 'ai';
  }
  if (!isUser('writing_structure.story_language', Boolean(next.writing_structure.story_language.trim()))) {
    next.writing_structure.story_language = 'Myanmar';
    sources['writing_structure.story_language'] = 'ai';
  }

  // 12. Story Control
  if (
    !isUser('story_control.audience_rating', Boolean(next.story_control.audience_rating.trim()))
  ) {
    next.story_control.audience_rating =
      next.foundation.genres.includes('Horror') || next.foundation.genres.includes('Thriller')
        ? 'Mature'
        : 'Teen';
    sources['story_control.audience_rating'] = 'ai';
  }
  if (
    !isUser('story_control.continuity_rules', next.story_control.continuity_rules.length > 0)
  ) {
    next.story_control.continuity_rules = [...CONTINUITY_RULE_OPTIONS];
    sources['story_control.continuity_rules'] = 'ai';
  }

  if (sources['writing_structure.chapter_count'] !== 'user') {
    sources['writing_structure.chapter_count'] = 'ai';
  }
  if (sources['writing_structure.chapter_word_count'] !== 'user') {
    sources['writing_structure.chapter_word_count'] = 'ai';
  }

  next.field_sources = sources;
  next.ai_auto_enabled = true;
  next.updated_at = new Date().toISOString();
  return next;
}

export function disableAiAutoConfiguration(
  current: MyOwnStoryConfig,
  storyInput: StoryInputForm
): MyOwnStoryConfig {
  const next: MyOwnStoryConfig = structuredClone(current);
  const base = createDefaultMyOwnStoryConfig(storyInput);
  const sources: Record<string, StudioValueSource> = { ...next.field_sources };

  const revertIfAi = (key: string, fallbackSource: StudioValueSource = 'unset'): boolean => {
    if (sources[key] === 'ai') {
      sources[key] = fallbackSource;
      return true;
    }
    return false;
  };

  if (revertIfAi('foundation.story_source')) next.foundation.story_source = base.foundation.story_source;
  if (revertIfAi('foundation.genres')) next.foundation.genres = base.foundation.genres;
  if (revertIfAi('foundation.story_tone')) next.foundation.story_tone = base.foundation.story_tone;
  if (revertIfAi('foundation.plot_structure')) next.foundation.plot_structure = base.foundation.plot_structure;
  if (revertIfAi('foundation.conflicts')) next.foundation.conflicts = base.foundation.conflicts;
  if (revertIfAi('foundation.themes')) next.foundation.themes = base.foundation.themes;

  if (revertIfAi('world_building.world_setting')) {
    next.world_building.world_setting = base.world_building.world_setting;
  }
  if (revertIfAi('world_building.locations')) {
    next.world_building.locations = next.world_building.locations.filter((l) => l.source !== 'ai');
  }
  if (revertIfAi('world_building.world_rules')) next.world_building.world_rules = base.world_building.world_rules;
  if (revertIfAi('world_building.world_history')) next.world_building.world_history = base.world_building.world_history;
  if (revertIfAi('world_building.factions')) next.world_building.factions = base.world_building.factions;
  if (revertIfAi('world_building.culture_society')) {
    next.world_building.culture_society = base.world_building.culture_society;
  }

  if (revertIfAi('characters_config.character_mode')) {
    next.characters_config.character_mode = base.characters_config.character_mode;
  }
  if (revertIfAi('characters_config.profiles')) {
    next.characters_config.profiles = next.characters_config.profiles.filter((p) => p.source !== 'ai');
  }

  if (revertIfAi('writing_structure.writing_style', 'user')) {
    next.writing_structure.writing_style = base.writing_structure.writing_style;
  }
  if (revertIfAi('writing_structure.narrative_perspective')) {
    next.writing_structure.narrative_perspective = base.writing_structure.narrative_perspective;
  }
  if (revertIfAi('writing_structure.novel_length')) {
    next.writing_structure.novel_length = base.writing_structure.novel_length;
  }
  if (revertIfAi('writing_structure.timeline_era')) {
    next.writing_structure.timeline_era = base.writing_structure.timeline_era;
  }
  if (revertIfAi('writing_structure.ending_style')) {
    next.writing_structure.ending_style = base.writing_structure.ending_style;
  }
  if (revertIfAi('writing_structure.story_language', 'user')) {
    next.writing_structure.story_language = base.writing_structure.story_language;
  }

  if (revertIfAi('story_control.audience_rating')) {
    next.story_control.audience_rating = base.story_control.audience_rating;
  }
  if (revertIfAi('story_control.continuity_rules', 'user')) {
    next.story_control.continuity_rules = base.story_control.continuity_rules;
  }

  next.field_sources = sources;
  next.ai_auto_enabled = false;
  next.updated_at = new Date().toISOString();
  return next;
}

// ============================================================================
// PROGRESS CALCULATION & STORY_INPUT SYNC
// ============================================================================

export interface SectionProgressItem {
  id: 'foundation' | 'world' | 'characters' | 'writing' | 'control';
  number: string;
  title: string;
  configured: boolean;
  detailsCount: number;
}

export interface StudioProgressSummary {
  completedCount: number;
  totalSections: 5;
  percent: number;
  sections: SectionProgressItem[];
}

export function computeStudioConfigProgress(
  config: MyOwnStoryConfig,
  storyInput?: StoryInputForm
): StudioProgressSummary {
  const fCount =
    (config.foundation.story_source ? 1 : 0) +
    (config.foundation.genres.length > 0 ? 1 : 0) +
    (config.foundation.story_tone ? 1 : 0) +
    (config.foundation.plot_structure ? 1 : 0) +
    (config.foundation.conflicts.length > 0 || config.foundation.custom_conflict.trim() ? 1 : 0) +
    (config.foundation.themes.length > 0 || config.foundation.custom_theme.trim() ? 1 : 0) +
    (storyInput?.raw_idea?.trim() ? 1 : 0);

  const wCount =
    (config.world_building.world_setting || config.world_building.custom_world_setting.trim()
      ? 1
      : 0) +
    (config.world_building.locations.some((l) => l.name.trim()) ? 1 : 0) +
    (config.world_building.world_rules.length > 0 || config.world_building.custom_world_rule.trim()
      ? 1
      : 0) +
    (config.world_building.world_history.length > 0 ||
    config.world_building.custom_world_history.trim()
      ? 1
      : 0) +
    (config.world_building.factions.length > 0 || config.world_building.custom_faction.trim()
      ? 1
      : 0) +
    (config.world_building.culture_society.length > 0 ||
    config.world_building.custom_culture_note.trim()
      ? 1
      : 0);

  const cCount =
    (config.characters_config.profiles.some((p) => p.name.trim()) ? 1 : 0) +
    (config.characters_config.development_focus.length > 0 ? 1 : 0) +
    (config.characters_config.relationship_notes.trim() ? 1 : 0) +
    (storyInput?.main_characters?.trim() ? 1 : 0);

  const wrCount =
    (config.writing_structure.writing_style ? 1 : 0) +
    (config.writing_structure.narrative_perspective ? 1 : 0) +
    (config.writing_structure.novel_length ? 1 : 0) +
    (config.writing_structure.timeline_era || config.writing_structure.custom_timeline.trim()
      ? 1
      : 0) +
    (config.writing_structure.ending_style ? 1 : 0) +
    (config.writing_structure.story_language ? 1 : 0);

  const ctrlCount =
    (config.story_control.audience_rating ? 1 : 0) +
    (config.story_control.continuity_rules.length > 0 ? 1 : 0) +
    (config.story_control.custom_instructions.trim() ? 1 : 0);

  const sections: SectionProgressItem[] = [
    {
      id: 'foundation',
      number: '01',
      title: 'Story Foundation',
      configured: fCount >= 2,
      detailsCount: fCount,
    },
    {
      id: 'world',
      number: '02',
      title: 'World Building',
      configured: wCount >= 1,
      detailsCount: wCount,
    },
    {
      id: 'characters',
      number: '03',
      title: 'Characters',
      configured:
        cCount >= 1 || config.characters_config.character_mode === 'AI Creates Characters',
      detailsCount: Math.max(cCount, config.characters_config.character_mode ? 1 : 0),
    },
    {
      id: 'writing',
      number: '04',
      title: 'Writing Style & Structure',
      configured: wrCount >= 2,
      detailsCount: wrCount,
    },
    {
      id: 'control',
      number: '05',
      title: 'Creative Control',
      configured: ctrlCount >= 1,
      detailsCount: ctrlCount,
    },
  ];

  const completedCount = sections.filter((s) => s.configured).length;
  return {
    completedCount,
    totalSections: 5,
    percent: Math.round((completedCount / 5) * 100),
    sections,
  };
}

export interface StoryPreferencesProgressSummary {
  completedCount: number;
  totalSections: 3;
  percent: number;
  sections: Array<SectionProgressItem & { id: 'foundation' | 'writing' | 'control' }>;
}

/**
 * Evaluates only the 3 Story Preferences sections shown in Step 01 Input
 * (Foundation, Writing Style & Structure, Creative Control).
 * World & Cast CRUD belong exclusively to Step 1.6 Story Blueprint.
 */
export function computeStoryPreferencesProgress(
  config: MyOwnStoryConfig,
  storyInput?: StoryInputForm
): StoryPreferencesProgressSummary {
  const full = computeStudioConfigProgress(config, storyInput);
  const prefSections = full.sections.filter(
    (s): s is SectionProgressItem & { id: 'foundation' | 'writing' | 'control' } =>
      s.id === 'foundation' || s.id === 'writing' || s.id === 'control'
  );
  const completedCount = prefSections.filter((s) => s.configured).length;
  return {
    completedCount,
    totalSections: 3,
    percent: Math.round((completedCount / 3) * 100),
    sections: prefSections,
  };
}

/**
 * Promotes Step 01 Story Preferences into the canonical top-level `WritingPreferences`
 * structure consumed by Story Blueprint, Chapter Generation, and Canon Context.
 */
export function extractWritingPreferences(
  config: MyOwnStoryConfig,
  storyInput?: StoryInputForm
): WritingPreferences {
  const genres =
    config.foundation.genres.length > 0
      ? [...config.foundation.genres]
      : (storyInput?.genre || '')
          .split(/,|·/)
          .map((g) => g.trim())
          .filter(Boolean);
  const themes = [
    ...config.foundation.themes,
    ...(config.foundation.custom_theme.trim() ? [config.foundation.custom_theme.trim()] : []),
  ];
  const resolvedThemes =
    themes.length > 0
      ? Array.from(new Set(themes))
      : (storyInput?.theme || '')
          .split(/,|·|၊/)
          .map((t) => t.trim())
          .filter(Boolean);
  const conflicts = [
    ...config.foundation.conflicts,
    ...(config.foundation.custom_conflict.trim()
      ? [config.foundation.custom_conflict.trim()]
      : []),
  ];

  return {
    story_source: config.foundation.story_source || 'Basic Idea',
    genres,
    story_tone: config.foundation.story_tone || storyInput?.tone_and_pov || '',
    plot_structure: config.foundation.plot_structure || '',
    conflicts: Array.from(new Set(conflicts)),
    themes: resolvedThemes,
    writing_style: config.writing_structure.writing_style || 'Balanced Cinematic Novel',
    narrative_perspective: config.writing_structure.narrative_perspective || 'Third Person Limited',
    novel_length: config.writing_structure.novel_length || '',
    timeline_era:
      config.writing_structure.custom_timeline.trim() || config.writing_structure.timeline_era || '',
    chronology_notes: config.writing_structure.chronology_notes || '',
    ending_style: config.writing_structure.ending_style || '',
    audience_rating: config.story_control.audience_rating || storyInput?.target_audience || '',
    custom_content_boundaries: config.story_control.custom_content_boundaries || '',
    continuity_rules: [...(config.story_control.continuity_rules ?? [])],
    special_instructions: config.story_control.custom_instructions || '',
  };
}

/**
 * Builds a compact, de-duplicated source context for Page 01 concept,
 * Page 1.5 outline, and Page 1.6 blueprint prompts.
 *
 * StoryInput is the author brief; WritingPreferences is the normalized
 * preference summary; authorSpecificDetails contains only the extra cast,
 * world, chapter-setting, and source metadata not repeated in that summary.
 */
export function buildStoryAuthoringPromptContext(
  project: NovelProject,
  selectedIdea?: StoryIdeaItem | null
) {
  const config = project.my_own_story_config;
  const idea =
    selectedIdea !== undefined
      ? selectedIdea
      : project.novel_ideas.find((item) => item.idea_id === project.selected_idea_id) ?? null;
  const profile = project.input_profile;
  const bible = project.story_bible;

  return {
    authorInput: project.story_input,
    selectedIdea: idea
      ? {
          title: idea.title,
          genre: idea.genre,
          main_theme: idea.main_theme,
          core_premise: idea.core_premise,
          main_character_concept: idea.main_character_concept,
          central_conflict: idea.central_conflict,
          unique_hook: idea.unique_hook,
          short_synopsis: idea.short_synopsis,
          setting_and_era: idea.setting_and_era,
          planned_ending: idea.planned_ending,
        }
      : null,
    storyConcept: {
      concept_summary: project.story_concept?.concept_summary ?? '',
      logline: project.story_concept?.logline ?? '',
      target_tone: project.story_concept?.target_tone ?? '',
      approval_status: project.story_concept?.approval_status ?? 'pending_user_approval',
    },
    inputProfile: profile
      ? {
          user_defined_facts: profile.user_defined_facts ?? [],
          ai_suggestions: profile.ai_suggestions ?? [],
          contradictions_detected: profile.contradictions_detected ?? [],
          missing_information_report: profile.missing_information_report ?? [],
        }
      : null,
    confirmedCanon: {
      status: bible.status,
      confirmed_facts: bible.confirmed_facts ?? [],
      major_revelations: bible.major_revelations ?? [],
    },
    writingPreferences: config
      ? extractWritingPreferences(config, project.story_input)
      : project.writing_preferences ?? null,
    authorSpecificDetails: config
      ? {
          character_configuration: config.characters_config,
          world_building: config.world_building,
          chapter_settings: {
            custom_chapter_count: config.writing_structure.custom_chapter_count,
            custom_chapter_length: config.writing_structure.custom_chapter_length,
            chapter_word_count: config.writing_structure.chapter_word_count ?? null,
          },
          field_sources: config.field_sources,
        }
      : project.characters.length > 0 || project.world.locations.length > 0
      ? {
          existing_project_characters: project.characters,
          existing_project_world: project.world,
        }
      : null,
    blueprintWorkspace: project.story_blueprint
      ? {
          main_story_info: project.story_blueprint.main_story_info,
          story_structure: project.story_blueprint.story_structure,
          character_architecture: project.story_blueprint.character_architecture,
          world_building: project.story_blueprint.world_building,
          plot_architecture: project.story_blueprint.plot_architecture,
          ending_architecture: project.story_blueprint.ending_architecture,
        }
      : null,
  };
}

export function syncConfigToStoryInput(
  config: MyOwnStoryConfig,
  prev: StoryInputForm
): StoryInputForm {
  const genres = config.foundation.genres.join(', ');
  const themes = [
    ...config.foundation.themes,
    ...(config.foundation.custom_theme.trim() ? [config.foundation.custom_theme.trim()] : []),
  ].join(', ');
  const conflicts = [
    ...config.foundation.conflicts,
    ...(config.foundation.custom_conflict.trim()
      ? [config.foundation.custom_conflict.trim()]
      : []),
  ].join(' · ');

  const mainLoc =
    config.world_building.locations.find((l) => l.is_main_location && l.name.trim()) ??
    config.world_building.locations.find((l) => l.name.trim());
  const settingParts = [
    config.world_building.custom_world_setting.trim() || config.world_building.world_setting,
    mainLoc
      ? [mainLoc.name, mainLoc.city_town_village, mainLoc.country].filter(Boolean).join(', ')
      : '',
    config.writing_structure.custom_timeline.trim() || config.writing_structure.timeline_era,
  ].filter(Boolean);

  const charNames = config.characters_config.profiles
    .filter((p) => p.name.trim())
    .map((p) => (p.age ? `${p.name} (${p.age})` : p.name));

  const langCode =
    config.writing_structure.story_language === 'English'
      ? 'english'
      : config.writing_structure.story_language === 'Myanmar + English'
      ? 'myanmar_english'
      : 'myanmar';

  return {
    ...prev,
    genre: genres || prev.genre,
    theme: themes || prev.theme,
    central_conflict: conflicts || prev.central_conflict,
    setting_and_era: settingParts.join(' — ') || prev.setting_and_era,
    main_characters:
      charNames.length > 0
        ? charNames.join(', ')
        : config.characters_config.relationship_notes.trim() || prev.main_characters,
    tone_and_pov: [
      config.foundation.story_tone,
      config.writing_structure.narrative_perspective || 'Third Person Limited',
      config.writing_structure.writing_style || 'Balanced Cinematic Novel',
    ]
      .filter(Boolean)
      .join(' · '),
    target_audience:
      config.story_control.custom_content_boundaries.trim() ||
      config.story_control.audience_rating ||
      prev.target_audience,
    language: langCode,
    planned_ending:
      prev.planned_ending.trim() || config.writing_structure.ending_style || prev.planned_ending,
    target_chapters: Math.max(
      2,
      Math.min(
        200,
        typeof prev.target_chapters === 'number' &&
          Number.isFinite(prev.target_chapters) &&
          prev.target_chapters >= 2
          ? prev.target_chapters
          : config.writing_structure.custom_chapter_count || 4
      )
    ),
  };
}

// ============================================================================
// LIVE STORY BIBLE PREVIEW BUILDER
// ============================================================================

export interface StoryBiblePreviewSummary {
  worldSetting: { value: string; source: StudioValueSource };
  locations: Array<WorldLocationEntry>;
  worldRules: { items: string[]; source: StudioValueSource };
  worldHistory: { items: string[]; source: StudioValueSource };
  factions: { items: string[]; source: StudioValueSource };
  cultureSociety: { items: string[]; source: StudioValueSource };
  characterProfiles: StudioCharacterProfile[];
  timeline: { era: string; notes: string; source: StudioValueSource };
  mainConflicts: { items: string[]; source: StudioValueSource };
  storyThemes: { items: string[]; source: StudioValueSource };
  writingStyle: string;
  narrativePerspective: string;
  language: string;
  audienceRating: string;
  continuityRules: string[];
}

export function buildStoryBiblePreviewData(
  config: MyOwnStoryConfig,
  storyInput?: StoryInputForm
): StoryBiblePreviewSummary {
  const src = (key: string): StudioValueSource => config.field_sources[key] ?? 'unset';

  const worldSettingVal =
    config.world_building.custom_world_setting.trim() ||
    config.world_building.world_setting ||
    storyInput?.setting_and_era.trim() ||
    'Not specified (AI Auto Configure will complete)';

  const rules = [
    ...config.world_building.world_rules,
    ...(config.world_building.custom_world_rule.trim()
      ? [config.world_building.custom_world_rule.trim()]
      : []),
  ];

  const history = [
    ...config.world_building.world_history,
    ...(config.world_building.custom_world_history.trim()
      ? [config.world_building.custom_world_history.trim()]
      : []),
  ];

  const factions = [
    ...config.world_building.factions,
    ...(config.world_building.custom_faction.trim()
      ? [config.world_building.custom_faction.trim()]
      : []),
  ];

  const culture = [
    ...config.world_building.culture_society,
    ...(config.world_building.custom_culture_note.trim()
      ? [config.world_building.custom_culture_note.trim()]
      : []),
  ];

  const conflicts = [
    ...config.foundation.conflicts,
    ...(config.foundation.custom_conflict.trim()
      ? [config.foundation.custom_conflict.trim()]
      : []),
    ...(config.foundation.conflicts.length === 0 &&
    !config.foundation.custom_conflict.trim() &&
    storyInput?.central_conflict.trim()
      ? [storyInput.central_conflict.trim()]
      : []),
  ];

  const themes = [
    ...config.foundation.themes,
    ...(config.foundation.custom_theme.trim() ? [config.foundation.custom_theme.trim()] : []),
    ...(config.foundation.themes.length === 0 &&
    !config.foundation.custom_theme.trim() &&
    storyInput?.theme.trim()
      ? [storyInput.theme.trim()]
      : []),
  ];

  return {
    worldSetting: { value: worldSettingVal, source: src('world_building.world_setting') },
    locations: config.world_building.locations.filter((l) => l.name.trim()),
    worldRules: { items: rules, source: src('world_building.world_rules') },
    worldHistory: { items: history, source: src('world_building.world_history') },
    factions: { items: factions, source: src('world_building.factions') },
    cultureSociety: { items: culture, source: src('world_building.culture_society') },
    characterProfiles: config.characters_config.profiles.filter((p) => p.name.trim()),
    timeline: {
      era:
        config.writing_structure.custom_timeline.trim() ||
        config.writing_structure.timeline_era ||
        storyInput?.setting_and_era.trim() ||
        'Not specified',
      notes: config.writing_structure.chronology_notes.trim(),
      source: src('writing_structure.timeline_era'),
    },
    mainConflicts: { items: conflicts, source: src('foundation.conflicts') },
    storyThemes: { items: themes, source: src('foundation.themes') },
    writingStyle: config.writing_structure.writing_style || 'Balanced Cinematic Novel',
    narrativePerspective:
      config.writing_structure.narrative_perspective || 'AI Auto Select / Third Person Limited',
    language: config.writing_structure.story_language || 'Myanmar',
    audienceRating:
      config.story_control.custom_content_boundaries.trim() ||
      config.story_control.audience_rating ||
      storyInput?.target_audience ||
      'Standard',
    continuityRules: config.story_control.continuity_rules,
  };
}

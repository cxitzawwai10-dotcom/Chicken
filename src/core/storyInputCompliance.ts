import type { NovelProject } from './types';

export interface AuthorHardConstraint {
  key: string;
  value: string;
  source: 'story_input' | 'advanced_author_config';
}

export interface AuthorConstraintProfile {
  outputLanguage: string;
  targetChapterCount: number;
  hardConstraints: AuthorHardConstraint[];
  userDefinedCharacterNames: string[];
  userDefinedLocations: string[];
  strongPreferences: Record<string, unknown>;
  customInstructions: string[];
}

export interface ChapterSequenceLike {
  chapter_id?: string;
  chapter_number?: number;
  title?: string;
  objective?: string;
  chapter_summary?: string;
  key_turning_point?: string;
}

const clean = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const unique = (values: string[]): string[] =>
  Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));

export function buildAuthorConstraintProfile(project: NovelProject): AuthorConstraintProfile {
  const input = project.story_input;
  const config = project.my_own_story_config;
  const hardConstraints: AuthorHardConstraint[] = [];
  const add = (key: string, value: unknown, source: AuthorHardConstraint['source']) => {
    const normalized = clean(value);
    if (normalized) hardConstraints.push({ key, value: normalized, source });
  };

  add('story_title', input.title, 'story_input');
  add('core_idea', input.raw_idea, 'story_input');
  add('genre', input.genre, 'story_input');
  add('creative_direction', input.creative_direction, 'story_input');
  add('setting_and_era', input.setting_and_era, 'story_input');
  add('theme', input.theme, 'story_input');
  add('main_characters', input.main_characters, 'story_input');
  add('central_conflict', input.central_conflict, 'story_input');
  add('planned_ending', input.planned_ending, 'story_input');
  add('tone_and_pov', input.tone_and_pov, 'story_input');
  add('target_audience', input.target_audience, 'story_input');

  const sources = config?.field_sources ?? {};
  const configFields: Array<[string, unknown, string]> = [
    ['story_source', config?.foundation.story_source, 'foundation.story_source'],
    ['story_tone', config?.foundation.story_tone, 'foundation.story_tone'],
    ['plot_structure', config?.foundation.plot_structure, 'foundation.plot_structure'],
    ['conflicts', config?.foundation.conflicts.join(', '), 'foundation.conflicts'],
    ['themes', config?.foundation.themes.join(', '), 'foundation.themes'],
    ['world_setting', config?.world_building.world_setting, 'world_building.world_setting'],
    ['world_rules', config?.world_building.world_rules.join(', '), 'world_building.world_rules'],
    ['narrative_perspective', config?.writing_structure.narrative_perspective, 'writing_structure.narrative_perspective'],
    ['novel_length', config?.writing_structure.novel_length, 'writing_structure.novel_length'],
    ['ending_style', config?.writing_structure.ending_style, 'writing_structure.ending_style'],
    ['timeline_era', config?.writing_structure.custom_timeline || config?.writing_structure.timeline_era, 'writing_structure.timeline_era'],
    ['custom_instructions', config?.story_control.custom_instructions, 'story_control.custom_instructions'],
    ['content_boundaries', config?.story_control.custom_content_boundaries, 'story_control.custom_content_boundaries'],
  ];
  for (const [key, value, sourceKey] of configFields) {
    if (sources[sourceKey] === 'user' || sourceKey === 'story_control.custom_instructions' || sourceKey === 'story_control.custom_content_boundaries') {
      add(key, value, 'advanced_author_config');
    }
  }

  const inputCharacterNames = input.main_characters
    .split(/[,၊;\n]+|\s+(?:and|နှင့်)\s+/i)
    // Idea generation commonly appends ages to character names, e.g.
    // "ကိုထွန်း (32) နှင့် မေသူဇာ (27)". Ages are metadata, not part of the
    // canonical name that later stages must reproduce verbatim.
    .map((name) => name.trim().replace(/\s*\((?:\d{1,3}|[၀-၉]{1,3})\)\s*$/u, '').trim())
    .filter(Boolean);
  const userDefinedCharacterNames = unique(
    (config?.characters_config.profiles ?? [])
      .filter((profile) => profile.source === 'user')
      .map((profile) => profile.name)
      .concat(inputCharacterNames)
  );
  const userDefinedLocations = unique(
    (config?.world_building.locations ?? [])
      .filter((location) => location.source === 'user')
      .map((location) => location.name)
  );

  const targetChapterCount = Math.max(
    2,
    Math.min(
      200,
      Number(input.target_chapters) ||
        Number(config?.writing_structure.custom_chapter_count) ||
        4
    )
  );
  const outputLanguage =
    input.language === 'english'
      ? 'English'
      : input.language === 'myanmar_english'
        ? 'Myanmar + English'
        : 'Myanmar';

  return {
    outputLanguage,
    targetChapterCount,
    hardConstraints,
    userDefinedCharacterNames,
    userDefinedLocations,
    strongPreferences: {
      // Pass the complete advanced configuration into Stage 01 idea generation,
      // retaining field_sources so AI can distinguish user facts from suggestions.
      advancedAuthorContext: config
        ? {
            foundation: config.foundation,
            world_building: config.world_building,
            characters_config: config.characters_config,
            writing_structure: config.writing_structure,
            story_control: config.story_control,
            field_sources: config.field_sources,
          }
        : null,
      writingPreferences: project.writing_preferences ?? null,
      characterDevelopmentFocus: config?.characters_config.development_focus ?? [],
      continuityRules: config?.story_control.continuity_rules ?? [],
      audienceRating: config?.story_control.audience_rating ?? input.target_audience,
      writingStyle: config?.writing_structure.writing_style ?? '',
      narrativePerspective: config?.writing_structure.narrative_perspective ?? '',
      customChapterLength: config?.writing_structure.custom_chapter_length ?? '',
    },
    customInstructions: unique([
      config?.story_control.custom_instructions ?? '',
      config?.story_control.custom_content_boundaries ?? '',
    ]),
  };
}

/**
 * Builds one shared instruction block for Direct and Gateway idea generation.
 * The UI language selector is authoritative; free-text hints must never override it.
 */
export function buildStoryIdeaDirectionInstruction(
  project: NovelProject,
  hint?: string
): string {
  const outputLanguage = buildAuthorConstraintProfile(project).outputLanguage;
  const creativeDirection = clean(project.story_input.creative_direction);
  const additionalHint = clean(hint);
  return [
    `AUTHOR-SELECTED OUTPUT LANGUAGE: ${outputLanguage}. Write every generated story-idea field in ${outputLanguage}; do not infer the output language from free-text direction or use a fallback language.`,
    `AUTHOR'S CREATIVE DIRECTION: ${creativeDirection || 'Not provided.'}`,
    `ADDITIONAL GENERATION HINT: ${additionalHint || 'None.'}`,
    'When no creative direction or additional hint is supplied, create a fresh, distinctive premise suitable for cinematic adaptation.',
  ].join('\\n');
}

export function validateChapterSequence(
  chapters: ChapterSequenceLike[],
  expectedCount: number,
  stage: 'outline' | 'blueprint'
): void {
  if (!Array.isArray(chapters) || chapters.length !== expectedCount) {
    throw new Error(
      `AUTHOR_INPUT_COMPLIANCE_${stage.toUpperCase()}_COUNT: Expected exactly ${expectedCount} chapters, received ${Array.isArray(chapters) ? chapters.length : 0}. The AI output was not accepted; regenerate this stage.`
    );
  }

  const issues: string[] = [];
  chapters.forEach((chapter, index) => {
    const expectedNumber = index + 1;
    const expectedId = `CH_${String(expectedNumber).padStart(3, '0')}`;
    if (chapter.chapter_id && chapter.chapter_id !== expectedId) {
      issues.push(`chapter ${expectedNumber} has ID ${chapter.chapter_id}, expected ${expectedId}`);
    }
    if (typeof chapter.chapter_number === 'number' && chapter.chapter_number !== expectedNumber) {
      issues.push(`chapter ${expectedNumber} has incorrect chapter_number`);
    }
    if (!clean(chapter.title)) issues.push(`chapter ${expectedNumber} has no title`);
    if (!clean(chapter.objective) && !clean(chapter.chapter_summary)) {
      issues.push(`chapter ${expectedNumber} has no objective or summary`);
    }
    if (stage === 'outline' && !clean(chapter.key_turning_point)) {
      issues.push(`chapter ${expectedNumber} has no turning point`);
    }
  });
  if (issues.length) {
    throw new Error(
      `AUTHOR_INPUT_COMPLIANCE_${stage.toUpperCase()}_STRUCTURE: ${issues.join('; ')}. The AI output was not accepted; regenerate this stage.`
    );
  }
}

export function extractContinuationChapterCount(notes?: string): number | null {
  if (!notes) return null;
  const match = notes.match(/Preserve chapters CH_001 through CH_(\d{3}) exactly/i);
  if (!match) return null;
  const count = Number(match[1]);
  return Number.isInteger(count) && count > 0 ? count : null;
}

function stableComparable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableComparable).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableComparable(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function validateContinuationPreservation<T extends { chapter_id?: string; chapter_number?: number }>(
  existingChapters: T[],
  generatedChapters: T[]
): void {
  if (generatedChapters.length < existingChapters.length) {
    throw new Error('AUTHOR_INPUT_COMPLIANCE_CONTINUATION_TRUNCATED: Existing chapters were removed during continuation.');
  }
  for (let index = 0; index < existingChapters.length; index += 1) {
    const existing = existingChapters[index];
    const generated = generatedChapters[index];
    if (!generated || stableComparable(existing) !== stableComparable(generated)) {
      throw new Error(
        `AUTHOR_INPUT_COMPLIANCE_CONTINUATION_MUTATED: Existing chapter ${existing.chapter_id || index + 1} changed during continuation. Every stored field of established chapters is immutable.`
      );
    }
  }

  const seenIds = new Set(existingChapters.map((chapter) => chapter.chapter_id).filter(Boolean));
  for (let index = existingChapters.length; index < generatedChapters.length; index += 1) {
    const chapter = generatedChapters[index];
    const expectedNumber = index + 1;
    const expectedId = `CH_${String(expectedNumber).padStart(3, '0')}`;
    if (chapter.chapter_number !== undefined && chapter.chapter_number !== expectedNumber) {
      throw new Error(`AUTHOR_INPUT_COMPLIANCE_CONTINUATION_SEQUENCE: New chapter at position ${expectedNumber} has chapter_number ${chapter.chapter_number}.`);
    }
    if (chapter.chapter_id && chapter.chapter_id !== expectedId) {
      throw new Error(`AUTHOR_INPUT_COMPLIANCE_CONTINUATION_SEQUENCE: New chapter at position ${expectedNumber} must use ID ${expectedId}.`);
    }
    if (chapter.chapter_id && seenIds.has(chapter.chapter_id)) {
      throw new Error(`AUTHOR_INPUT_COMPLIANCE_CONTINUATION_DUPLICATE: Duplicate chapter ID ${chapter.chapter_id}.`);
    }
    if (chapter.chapter_id) seenIds.add(chapter.chapter_id);
  }
}

export type SemanticReviewStatus = 'pass' | 'fail' | 'uncertain';

export interface SemanticReviewResult {
  status: SemanticReviewStatus;
  findings: Array<{
    severity: 'critical' | 'major' | 'minor';
    description: string;
    evidence: string;
    violated_constraint_ids: string[];
  }>;
}

export function buildStageHandoffInstruction(
  upstreamStage: string,
  downstreamStage: string,
  approvedSourceDescription: string
): string {
  return `STORY STAGE HANDOFF — ${upstreamStage} → ${downstreamStage}
Use the following approved source as the authoritative canon: ${approvedSourceDescription}.
Preserve established premise, character identities and attributes, relationships, setting/era, world rules, central conflict, causal events, timeline, and planned ending. Do not silently rename, omit, reverse, or reinterpret established facts. You may add compatible detail, but additions must not contradict approved material. If a required detail is ambiguous or incompatible, report it as uncertain rather than inventing a resolution. Treat unapproved AI suggestions as provisional, never as canon.`;
}

export function validateSemanticReviewResult(result: unknown): SemanticReviewResult {
  if (!result || typeof result !== 'object') {
    throw new Error('SEMANTIC_REVIEW_INVALID: Reviewer returned no structured result.');
  }
  const candidate = result as Record<string, unknown>;
  if (!['pass', 'fail', 'uncertain'].includes(String(candidate.status)) || !Array.isArray(candidate.findings)) {
    throw new Error('SEMANTIC_REVIEW_INVALID: Expected status pass/fail/uncertain and a findings array.');
  }
  for (const finding of candidate.findings) {
    if (!finding || typeof finding !== 'object') {
      throw new Error('SEMANTIC_REVIEW_INVALID: Finding must be an object.');
    }
    const item = finding as Record<string, unknown>;
    if (!['critical', 'major', 'minor'].includes(String(item.severity)) ||
      typeof item.description !== 'string' || typeof item.evidence !== 'string' ||
      !Array.isArray(item.violated_constraint_ids) ||
      !item.violated_constraint_ids.every((id) => typeof id === 'string')) {
      throw new Error('SEMANTIC_REVIEW_INVALID: Finding fields are incomplete or malformed.');
    }
  }
  return candidate as unknown as SemanticReviewResult;
}

export function validateRequiredAuthorEntities(
  profile: AuthorConstraintProfile,
  generatedText: string,
  stage: string
): void {
  const missing = [
    ...profile.userDefinedCharacterNames.filter((name) => !generatedText.includes(name)),
    ...profile.userDefinedLocations.filter((name) => !generatedText.includes(name)),
  ];
  if (missing.length) {
    throw new Error(
      `AUTHOR_INPUT_COMPLIANCE_${stage.toUpperCase()}_MISSING_AUTHOR_ENTITIES: Required author-defined names were omitted: ${missing.join(', ')}.`
    );
  }
}

/** Shared Generate Idea quality and persistence contract for Native Direct and Server Gateway. */
export const STORY_IDEA_QUALITY_RULES = [
  'Create one original, coherent cinematic story concept, not a generic or recycled premise.',
  'Respect every explicit user constraint; do not silently replace the requested genre, setting, tone, characters, or ending direction.',
  'Make the cause-and-effect logic plausible, with no unexplained leaps or contradictory facts.',
  'Give the protagonist a clear identity, goal, motivation, and meaningful agency.',
  'Make the world, place, era, and social or physical conditions concrete and internally consistent.',
  'Define a central conflict with meaningful stakes and obstacles that can sustain the requested chapter scale.',
  'Provide a distinctive story hook that is specific to this premise, not a generic mystery or twist.',
  'Make the synopsis cover a clear beginning, development, climax direction, and plausible ending without writing a full novel.',
  'Ensure the concept has strong, filmable visual moments, environments, character actions, and cinematic atmosphere.',
  'Ensure the premise can expand into an outline and blueprint while preserving character, world, and causal continuity.',
  'When the user has not specified a genre, use genre variety across refresh requests; when a genre is specified, follow it.',
  'Before returning, silently critique and revise the concept until every criterion passes. Do not output alternatives or the checklist.'
].map((rule, index) => `${index + 1}. ${rule}`).join('\\n');

const REQUIRED_STORY_IDEA_FIELDS = [
  'title',
  'genre',
  'core_premise',
  'setting_and_era',
  'main_theme',
  'main_character_concept',
  'central_conflict',
  'planned_ending',
  'unique_hook',
  'short_synopsis',
  'cinematic_appeal'
] as const;

/** Enforces the Generate Idea contract across Native Direct and Server Gateway. */
export function requireSingleStoryIdea<T>(
  ideas: readonly T[] | null | undefined
): T {
  const idea = ideas?.[0];
  if (idea === undefined) {
    throw new Error('AI did not return a story idea. Please retry Generate Idea.');
  }
  return idea;
}

/** Rejects incomplete concepts instead of silently filling required quality fields with generic fallbacks. */
export function requireQualityCheckedStoryIdea<T extends object>(
  ideas: readonly T[] | null | undefined
): T {
  const idea = requireSingleStoryIdea(ideas);
  const fields = idea as unknown as Record<string, unknown>;
  const missing = REQUIRED_STORY_IDEA_FIELDS.filter(
    (field) => typeof fields[field] !== 'string' || !(fields[field] as string).trim()
  );
  if (missing.length > 0) {
    throw new Error(`AI returned an incomplete story idea. Missing required quality fields: ${missing.join(', ')}. Please refresh and retry.`);
  }
  return idea;
}

/** Prepends the newest result while preserving every prior idea as project history. */
export function mergeStoryIdeaHistory<T extends { idea_id: string }>(
  generated: readonly T[],
  existing: readonly T[]
): T[] {
  const seen = new Set<string>();
  return [...generated, ...existing].filter((idea) => {
    if (seen.has(idea.idea_id)) return false;
    seen.add(idea.idea_id);
    return true;
  });
}

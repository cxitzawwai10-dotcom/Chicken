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

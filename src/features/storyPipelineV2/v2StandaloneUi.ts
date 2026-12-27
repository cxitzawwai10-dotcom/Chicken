export function getChapterActionLabel(gate2Approved: boolean, nextChapter: number | null): string {
  if (!gate2Approved) return 'Gate 2 required';
  if (nextChapter === null) return 'All chapters complete';
  return `Run Ch ${nextChapter}`;
}

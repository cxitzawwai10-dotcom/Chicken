import type { StudioSection } from '../components/DashboardPanel';

export const SWIPE_WORKFLOW_SEQUENCE: readonly StudioSection[] = [
  'new_story',
  'story_outline',
  'story_blueprint',
  'novel_dashboard',
  'novel',
  'cinematic_dashboard',
  'export',
];

export type SwipeDirection = 'next' | 'prev';
export type PageSlideDirection = 'forward' | 'backward' | 'fade';

export interface SwipeGestureInput {
  deltaX: number;
  deltaY: number;
  elapsedMs: number;
  minDistancePx?: number;
  minVelocityPxPerMs?: number;
}

export function resolveSwipeTargetSection(
  current: StudioSection,
  direction: SwipeDirection
): StudioSection | null {
  const idx = SWIPE_WORKFLOW_SEQUENCE.indexOf(current);
  if (idx === -1) {
    if (
      direction === 'prev' &&
      (current === 'project_library' ||
        current === 'settings' ||
        current === 'api_manager')
    ) {
      return 'new_story';
    }
    return null;
  }

  if (direction === 'next') {
    return idx < SWIPE_WORKFLOW_SEQUENCE.length - 1
      ? SWIPE_WORKFLOW_SEQUENCE[idx + 1]
      : null;
  }

  return idx > 0 ? SWIPE_WORKFLOW_SEQUENCE[idx - 1] : null;
}

export function resolveNavigationSlideDirection(
  from: StudioSection,
  to: StudioSection
): PageSlideDirection {
  if (from === to) return 'fade';
  const fromIdx = SWIPE_WORKFLOW_SEQUENCE.indexOf(from);
  const toIdx = SWIPE_WORKFLOW_SEQUENCE.indexOf(to);
  if (fromIdx === -1 || toIdx === -1) {
    return 'fade';
  }
  return toIdx > fromIdx ? 'forward' : 'backward';
}

export function evaluateSwipeGesture(
  input: SwipeGestureInput
): SwipeDirection | null {
  const {
    deltaX,
    deltaY,
    elapsedMs,
    minDistancePx = 58,
    minVelocityPxPerMs = 0.42,
  } = input;

  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);

  if (absX < 28) return null;
  if (absX <= absY * 1.35) return null;

  const safeElapsed = Math.max(1, elapsedMs);
  const velocity = absX / safeElapsed;
  const passed =
    absX >= minDistancePx || (absX >= 32 && velocity >= minVelocityPxPerMs);

  if (!passed) return null;

  return deltaX < 0 ? 'next' : 'prev';
}

export function computeSwipeRubberBandOffset(
  deltaX: number,
  hasTargetInDirection: boolean
): number {
  if (hasTargetInDirection) {
    return Math.max(-132, Math.min(132, Math.round(deltaX * 0.42)));
  }
  return Math.max(-28, Math.min(28, Math.round(deltaX * 0.14)));
}

const INTERACTIVE_SWIPE_BLOCK_TAGS = new Set([
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'OPTION',
]);

export function shouldIgnoreSwipeTarget(target: EventTarget | null): boolean {
  if (!target || typeof Element === 'undefined' || !(target instanceof Element)) {
    return false;
  }

  let current: Element | null = target;
  while (current && current !== document.body) {
    if (INTERACTIVE_SWIPE_BLOCK_TAGS.has(current.tagName)) {
      return true;
    }
    if (
      current.getAttribute('contenteditable') === 'true' ||
      current.getAttribute('role') === 'dialog' ||
      current.getAttribute('aria-modal') === 'true' ||
      current.getAttribute('data-no-swipe') === 'true'
    ) {
      return true;
    }
    if (typeof window !== 'undefined' && current instanceof HTMLElement) {
      if (current.scrollWidth > current.clientWidth + 6) {
        const overflowX = window.getComputedStyle(current).overflowX;
        if (overflowX === 'auto' || overflowX === 'scroll') {
          return true;
        }
      }
    }
    current = current.parentElement;
  }

  return false;
}

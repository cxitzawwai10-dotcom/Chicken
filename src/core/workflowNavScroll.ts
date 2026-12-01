export interface ScrollEdgeState {
  canScrollLeft: boolean;
  canScrollRight: boolean;
}

export interface ScrollEdgeMetrics {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  threshold?: number;
}

export interface CenterTabScrollMetrics {
  tabOffsetLeft: number;
  tabOffsetWidth: number;
  containerClientWidth: number;
  containerScrollWidth: number;
}

export interface StepScrollMetrics {
  direction: 'left' | 'right';
  currentScrollLeft: number;
  containerClientWidth: number;
  containerScrollWidth: number;
  stepRatio?: number;
}

export function computeScrollEdgeState({
  scrollLeft,
  scrollWidth,
  clientWidth,
  threshold = 4,
}: ScrollEdgeMetrics): ScrollEdgeState {
  if (scrollWidth <= clientWidth + threshold) {
    return { canScrollLeft: false, canScrollRight: false };
  }
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  return {
    canScrollLeft: scrollLeft > threshold,
    canScrollRight: scrollLeft < maxScroll - threshold,
  };
}

export function computeCenteredTabScrollLeft({
  tabOffsetLeft,
  tabOffsetWidth,
  containerClientWidth,
  containerScrollWidth,
}: CenterTabScrollMetrics): number {
  const maxScroll = Math.max(0, containerScrollWidth - containerClientWidth);
  if (maxScroll === 0) return 0;
  const targetLeft = tabOffsetLeft - containerClientWidth / 2 + tabOffsetWidth / 2;
  return Math.max(0, Math.min(maxScroll, Math.round(targetLeft)));
}

export function computeStepScrollLeft({
  direction,
  currentScrollLeft,
  containerClientWidth,
  containerScrollWidth,
  stepRatio = 0.65,
}: StepScrollMetrics): number {
  const maxScroll = Math.max(0, containerScrollWidth - containerClientWidth);
  if (maxScroll === 0) return 0;
  const delta = Math.max(80, Math.round(containerClientWidth * stepRatio));
  const rawNext = direction === 'right' ? currentScrollLeft + delta : currentScrollLeft - delta;
  return Math.max(0, Math.min(maxScroll, rawNext));
}

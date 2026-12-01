export interface CustomScrollMetrics {
  canScroll: boolean;
  scrollTop: number;
  maxScrollTop: number;
  thumbHeightPercent: number;
  thumbTopPercent: number;
  atTop: boolean;
  atBottom: boolean;
}

const MIN_THUMB_HEIGHT_PERCENT = 18;
const SCROLL_EDGE_EPSILON_PX = 2;

export function computeCustomScrollMetrics(params: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}): CustomScrollMetrics {
  const clientHeight = Math.max(0, Number.isFinite(params.clientHeight) ? params.clientHeight : 0);
  const scrollHeight = Math.max(0, Number.isFinite(params.scrollHeight) ? params.scrollHeight : 0);
  const maxScrollTop = Math.max(0, scrollHeight - clientHeight);

  if (clientHeight <= 0 || maxScrollTop <= SCROLL_EDGE_EPSILON_PX) {
    return {
      canScroll: false,
      scrollTop: 0,
      maxScrollTop: 0,
      thumbHeightPercent: 100,
      thumbTopPercent: 0,
      atTop: true,
      atBottom: true,
    };
  }

  const clampedScrollTop = Math.min(
    maxScrollTop,
    Math.max(0, Number.isFinite(params.scrollTop) ? params.scrollTop : 0)
  );
  const rawThumbPercent = (clientHeight / scrollHeight) * 100;
  const thumbHeightPercent = Math.min(100, Math.max(MIN_THUMB_HEIGHT_PERCENT, rawThumbPercent));
  const availableTrackPercent = Math.max(0, 100 - thumbHeightPercent);
  const progress = maxScrollTop > 0 ? clampedScrollTop / maxScrollTop : 0;
  const thumbTopPercent = Math.min(availableTrackPercent, Math.max(0, progress * availableTrackPercent));

  return {
    canScroll: true,
    scrollTop: clampedScrollTop,
    maxScrollTop,
    thumbHeightPercent,
    thumbTopPercent,
    atTop: clampedScrollTop <= SCROLL_EDGE_EPSILON_PX,
    atBottom: maxScrollTop - clampedScrollTop <= SCROLL_EDGE_EPSILON_PX,
  };
}

export function computeScrollTopFromTrackRatio(params: {
  pointerRatio: number;
  thumbHeightPercent: number;
  maxScrollTop: number;
}): number {
  const maxScrollTop = Math.max(0, Number.isFinite(params.maxScrollTop) ? params.maxScrollTop : 0);
  if (maxScrollTop <= 0) return 0;

  const thumbFraction = Math.min(1, Math.max(0, params.thumbHeightPercent / 100));
  const movableTrackFraction = Math.max(0.01, 1 - thumbFraction);
  const centeredRatio = params.pointerRatio - thumbFraction / 2;
  const normalized = Math.min(1, Math.max(0, centeredRatio / movableTrackFraction));
  return Math.round(normalized * maxScrollTop);
}

export function computeScrollTopFromThumbDelta(params: {
  startScrollTop: number;
  deltaY: number;
  trackHeightPx: number;
  thumbHeightPercent: number;
  maxScrollTop: number;
}): number {
  const maxScrollTop = Math.max(0, Number.isFinite(params.maxScrollTop) ? params.maxScrollTop : 0);
  if (maxScrollTop <= 0 || params.trackHeightPx <= 0) return 0;

  const thumbPx = (Math.min(100, Math.max(0, params.thumbHeightPercent)) / 100) * params.trackHeightPx;
  const movablePx = Math.max(1, params.trackHeightPx - thumbPx);
  const deltaScroll = (params.deltaY / movablePx) * maxScrollTop;
  return Math.min(maxScrollTop, Math.max(0, Math.round(params.startScrollTop + deltaScroll)));
}

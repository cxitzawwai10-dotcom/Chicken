import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeCustomScrollMetrics,
  computeScrollTopFromThumbDelta,
  computeScrollTopFromTrackRatio,
  type CustomScrollMetrics,
} from '../../core/customScrollMetrics';

export interface StudioScrollBoxProps {
  children: React.ReactNode;
  className?: string;
  viewportClassName?: string;
  ariaLabel?: string;
  fadeFromClass?: string;
  testId?: string;
  scrollbarTestId?: string;
}

const INITIAL_METRICS: CustomScrollMetrics = {
  canScroll: false,
  scrollTop: 0,
  maxScrollTop: 0,
  thumbHeightPercent: 100,
  thumbTopPercent: 0,
  atTop: true,
  atBottom: true,
};

export const StudioScrollBox: React.FC<StudioScrollBoxProps> = ({
  children,
  className = '',
  viewportClassName = '',
  ariaLabel,
  fadeFromClass = 'from-[#1D130D]',
  testId,
  scrollbarTestId,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startY: number;
    startScrollTop: number;
  }>({ active: false, startY: 0, startScrollTop: 0 });

  const [metrics, setMetrics] = useState<CustomScrollMetrics>(INITIAL_METRICS);
  const [isDragging, setIsDragging] = useState(false);

  const measure = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const next = computeCustomScrollMetrics({
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    });
    setMetrics((prev) =>
      prev.canScroll === next.canScroll &&
      Math.abs(prev.scrollTop - next.scrollTop) < 0.5 &&
      prev.maxScrollTop === next.maxScrollTop &&
      Math.abs(prev.thumbHeightPercent - next.thumbHeightPercent) < 0.05 &&
      Math.abs(prev.thumbTopPercent - next.thumbTopPercent) < 0.05 &&
      prev.atTop === next.atTop &&
      prev.atBottom === next.atBottom
        ? prev
        : next
    );
  }, []);

  const scheduleMeasure = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      measure();
    });
  }, [measure]);

  useEffect(() => {
    measure();
    const el = viewportRef.current;
    if (!el) return;

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        scheduleMeasure();
      });
      resizeObserver.observe(el);
      const firstChild = el.firstElementChild;
      if (firstChild) {
        resizeObserver.observe(firstChild);
      }
    }

    return () => {
      resizeObserver?.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [children, measure, scheduleMeasure]);

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!metrics.canScroll) return;
    const track = trackRef.current;
    const viewport = viewportRef.current;
    if (!track || !viewport) return;

    const rect = track.getBoundingClientRect();
    if (rect.height <= 0) return;

    const pointerRatio = (e.clientY - rect.top) / rect.height;
    const targetScrollTop = computeScrollTopFromTrackRatio({
      pointerRatio,
      thumbHeightPercent: metrics.thumbHeightPercent,
      maxScrollTop: metrics.maxScrollTop,
    });
    viewport.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
  };

  const handleThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!metrics.canScroll) return;
    e.stopPropagation();
    const viewport = viewportRef.current;
    if (!viewport) return;

    dragStateRef.current = {
      active: true,
      startY: e.clientY,
      startScrollTop: viewport.scrollTop,
    };
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleThumbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active) return;
    const track = trackRef.current;
    const viewport = viewportRef.current;
    if (!track || !viewport) return;

    const trackHeightPx = track.getBoundingClientRect().height;
    const nextScrollTop = computeScrollTopFromThumbDelta({
      startScrollTop: dragStateRef.current.startScrollTop,
      deltaY: e.clientY - dragStateRef.current.startY,
      trackHeightPx,
      thumbHeightPercent: metrics.thumbHeightPercent,
      maxScrollTop: metrics.maxScrollTop,
    });
    viewport.scrollTop = nextScrollTop;
    measure();
  };

  const handleThumbPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active) return;
    dragStateRef.current.active = false;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div
      data-testid={testId}
      data-scrollable={metrics.canScroll ? 'true' : 'false'}
      className={`relative min-w-0 ${className}`}
    >
      <div
        ref={viewportRef}
        onScroll={scheduleMeasure}
        tabIndex={metrics.canScroll ? 0 : undefined}
        role={metrics.canScroll ? 'region' : undefined}
        aria-label={ariaLabel}
        className={`h-full w-full overflow-y-auto overscroll-y-contain touch-pan-y no-scrollbar focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] rounded-lg ${
          metrics.canScroll ? 'pr-3.5' : ''
        } ${viewportClassName}`}
      >
        {children}
      </div>

      {/* Subtle top/bottom scroll cues when overflowing */}
      {metrics.canScroll && !metrics.atTop && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute top-0 left-0 right-3.5 h-3.5 bg-gradient-to-b ${fadeFromClass} to-transparent`}
        />
      )}
      {metrics.canScroll && !metrics.atBottom && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-0 left-0 right-3.5 h-4 bg-gradient-to-t ${fadeFromClass} to-transparent`}
        />
      )}

      {/* Custom Dark-Luxury Scrollbar Rail & Thumb */}
      {metrics.canScroll && (
        <div
          ref={trackRef}
          data-testid={scrollbarTestId}
          role="scrollbar"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={Math.round(metrics.maxScrollTop)}
          aria-valuenow={Math.round(metrics.scrollTop)}
          onPointerDown={handleTrackPointerDown}
          className="absolute top-0.5 bottom-0.5 right-0 w-1.5 rounded-full bg-[#100906]/90 border border-white/[0.06] cursor-pointer touch-none select-none before:content-[''] before:absolute before:-inset-x-2 before:inset-y-0"
        >
          <div
            onPointerDown={handleThumbPointerDown}
            onPointerMove={handleThumbPointerMove}
            onPointerUp={handleThumbPointerEnd}
            onPointerCancel={handleThumbPointerEnd}
            style={{
              height: `${metrics.thumbHeightPercent}%`,
              top: `${metrics.thumbTopPercent}%`,
            }}
            className={`absolute left-0 right-0 rounded-full transition-colors duration-150 before:content-[''] before:absolute before:-inset-x-2 before:inset-y-0 ${
              isDragging
                ? 'bg-gradient-to-b from-[#F3DA94] to-[#C9A24D] shadow-[0_0_10px_rgba(223,192,112,0.5)] cursor-grabbing'
                : 'bg-gradient-to-b from-[#DFC070]/85 to-[#B89038]/85 hover:from-[#F3DA94] hover:to-[#C9A24D] shadow-[0_0_8px_rgba(201,162,77,0.3)] cursor-grab'
            }`}
          />
        </div>
      )}
    </div>
  );
};

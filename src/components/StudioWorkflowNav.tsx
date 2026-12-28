import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import type { StudioSection } from './DashboardPanel';
import type { NovelProject } from '../core/types';
import {
  computeCenteredTabScrollLeft,
  computeScrollEdgeState,
  computeStepScrollLeft,
  type ScrollEdgeState,
} from '../core/workflowNavScroll';

export interface WorkflowNavPageItem {
  id: StudioSection;
  step: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

interface StudioWorkflowNavProps {
  pages: WorkflowNavPageItem[];
  activeSection: StudioSection;
  project: NovelProject;
  p1Complete: boolean;
  p1Approved: boolean;
  p2Complete: boolean;
  onNavigate: (target: StudioSection) => void;
}

export const StudioWorkflowNav: React.FC<StudioWorkflowNavProps> = ({
  pages,
  activeSection,
  project,
  p1Complete,
  p1Approved,
  p2Complete,
  onNavigate,
}) => {
  const scrollTrackRef = useRef<HTMLDivElement | null>(null);
  const activeTabRef = useRef<HTMLButtonElement | null>(null);
  const [scrollEdges, setScrollEdges] = useState<ScrollEdgeState>({
    canScrollLeft: false,
    canScrollRight: false,
  });

  const syncScrollEdges = useCallback(() => {
    const el = scrollTrackRef.current;
    if (!el) return;
    const next = computeScrollEdgeState({
      scrollLeft: el.scrollLeft,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    });
    setScrollEdges((prev) =>
      prev.canScrollLeft === next.canScrollLeft && prev.canScrollRight === next.canScrollRight
        ? prev
        : next
    );
  }, []);

  useEffect(() => {
    syncScrollEdges();
    const el = scrollTrackRef.current;
    if (!el || typeof window === 'undefined') return;

    const handleResize = () => syncScrollEdges();
    window.addEventListener('resize', handleResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => syncScrollEdges());
      observer.observe(el);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      observer?.disconnect();
    };
  }, [syncScrollEdges, pages.length]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth >= 1024) return;
    const container = scrollTrackRef.current;
    const activeEl = activeTabRef.current;
    if (!container || !activeEl) return;

    const targetLeft = computeCenteredTabScrollLeft({
      tabOffsetLeft: activeEl.offsetLeft,
      tabOffsetWidth: activeEl.offsetWidth,
      containerClientWidth: container.clientWidth,
      containerScrollWidth: container.scrollWidth,
    });
    container.scrollTo({ left: targetLeft, behavior: 'smooth' });
    const timer = window.setTimeout(syncScrollEdges, 260);
    return () => window.clearTimeout(timer);
  }, [activeSection, project.project.project_id, syncScrollEdges]);

  const handleStepScroll = (direction: 'left' | 'right') => {
    const container = scrollTrackRef.current;
    if (!container) return;
    const nextLeft = computeStepScrollLeft({
      direction,
      currentScrollLeft: container.scrollLeft,
      containerClientWidth: container.clientWidth,
      containerScrollWidth: container.scrollWidth,
    });
    container.scrollTo({ left: nextLeft, behavior: 'smooth' });
  };

  const handleWheelScroll = (e: React.WheelEvent<HTMLDivElement>) => {
    if (typeof window === 'undefined' || window.innerWidth >= 1024) return;
    const container = scrollTrackRef.current;
    if (!container || container.scrollWidth <= container.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
      container.scrollLeft += e.deltaY;
    }
  };

  const outlineReady =
    project.chapter_outline.length > 0 &&
    (Boolean(project.story_blueprint) || Boolean(project.workflow.outline_approved));
  const blueprintApproved =
    project.story_blueprint?.status === 'approved' ||
    (Boolean(project.workflow.architecture_approved) &&
      Boolean(project.workflow.outline_approved));

  return (
    <nav
      aria-label="Studio Workflow Navigation"
      data-testid="workflow-5page-nav"
      className={`${pages.length <= 1 ? "hidden lg:block " : ""}fixed bottom-0 inset-x-0 z-30 pb-[env(safe-area-inset-bottom,0px)] lg:static lg:z-20 lg:flex-1 lg:overflow-y-auto border-t lg:border-t-0 border-white/[0.08] bg-[#150D09]/95 lg:bg-transparent lg:px-3 lg:py-3.5 shadow-[0_-8px_24px_rgba(0,0,0,0.45)] lg:shadow-none`}
    >
      <div className="relative lg:contents">
        {scrollEdges.canScrollLeft && (
          <>
            <div
              aria-hidden="true"
              className="lg:hidden pointer-events-none absolute inset-y-0 left-0 w-9 bg-gradient-to-r from-[#150D09] via-[#150D09]/85 to-transparent z-10"
            />
            <button
              type="button"
              data-testid="workflow-nav-scroll-left"
              aria-label="ရှေ့ဘက် Tab များကြည့်ရန်"
              onClick={() => handleStepScroll('left')}
              className="lg:hidden absolute left-1 top-1/2 -translate-y-1/2 z-20 w-6 h-8 rounded-lg bg-[#261811]/95 border border-[#C9A24D]/40 text-[#DFC070] hover:bg-[#342218] flex items-center justify-center shadow-lg transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" strokeWidth={2.25} />
            </button>
          </>
        )}

        <div
          ref={scrollTrackRef}
          data-testid="workflow-mobile-scroll-tabs"
          onScroll={syncScrollEdges}
          onWheel={handleWheelScroll}
          className="flex items-stretch overflow-x-auto no-scrollbar touch-pan-x overscroll-x-contain snap-x snap-proximity scroll-px-3 px-2 gap-1 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-0"
        >
          {pages.map((page) => {
            const active = activeSection === page.id;
            const done =
              (page.id === 'new_story' &&
                (project.chapters.length > 0 || outlineReady || blueprintApproved)) ||
              (page.id === 'story_outline' && (outlineReady || blueprintApproved)) ||
              (page.id === 'story_blueprint' && blueprintApproved) ||
              (page.id === 'novel_dashboard' && p1Complete) ||
              (page.id === 'novel' && p1Approved) ||
              (page.id === 'cinematic_dashboard' && p2Complete) ||
              (page.id === 'export' && p2Complete);

            return (
              <button
                key={page.id}
                ref={active ? activeTabRef : undefined}
                type="button"
                data-testid={`workflow-nav-${page.id}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(page.id)}
                className={`relative shrink-0 min-w-[80px] sm:min-w-[92px] lg:min-w-0 lg:w-full snap-start min-h-[48px] lg:min-h-[42px] px-2 lg:px-2.5 py-1.5 lg:py-2 text-center lg:text-left transition-all flex flex-col lg:flex-row items-center justify-center lg:justify-start gap-0.5 lg:gap-2.5 border-t-2 lg:border-t lg:rounded-xl ${
                  active
                    ? 'bg-[#C9A24D]/[0.14] border-[#DFC070] lg:border-[#C9A24D]/40 text-[#F7E6B0] font-semibold'
                    : 'border-transparent text-[#8E93A2] hover:text-[#F6F1E7] hover:bg-white/[0.03]'
                }`}
              >
                <span
                  className={`font-mono text-[9.5px] lg:text-[10px] lg:w-6 lg:h-6 lg:rounded-lg inline-flex items-center justify-center shrink-0 tabular-nums transition-colors ${
                    active
                      ? 'text-[#DFC070] lg:bg-[#C9A24D] lg:text-[#120A07] font-bold'
                      : done
                      ? 'text-[#4ADE80] lg:bg-[#0F2418] lg:border lg:border-[#4ADE80]/30'
                      : 'text-[#6E7382] lg:bg-[#261811] lg:border lg:border-white/[0.06]'
                  }`}
                >
                  {done && !active ? (
                    <Check className="w-3 h-3" strokeWidth={2.5} />
                  ) : (
                    page.step
                  )}
                </span>
                <span className="text-[10.5px] lg:text-[13px] leading-tight whitespace-nowrap truncate max-w-full">
                  <span className="lg:hidden">{page.shortLabel}</span>
                  <span className="hidden lg:inline">{page.label}</span>
                </span>
              </button>
            );
          })}
        </div>

        {scrollEdges.canScrollRight && (
          <>
            <div
              aria-hidden="true"
              className="lg:hidden pointer-events-none absolute inset-y-0 right-0 w-9 bg-gradient-to-l from-[#150D09] via-[#150D09]/85 to-transparent z-10"
            />
            <button
              type="button"
              data-testid="workflow-nav-scroll-right"
              aria-label="နောက်ထပ် Tab များကြည့်ရန်"
              onClick={() => handleStepScroll('right')}
              className="lg:hidden absolute right-1 top-1/2 -translate-y-1/2 z-20 w-6 h-8 rounded-lg bg-[#261811]/95 border border-[#C9A24D]/40 text-[#DFC070] hover:bg-[#342218] flex items-center justify-center shadow-lg transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" strokeWidth={2.25} />
            </button>
          </>
        )}
      </div>
    </nav>
  );
};

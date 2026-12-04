import React from 'react';
import type { MockFaultMode, MockStreamSpeed } from '../core/mockModeStore';
import type {
  CinematicIntelligenceData,
  NovelProject,
} from '../core/types';
import type { StudioSection } from './DashboardPanel';
import { FullNovelReviewView } from './FullNovelReviewView';

interface WritingStudioPanelProps {
  project: NovelProject;
  isBusy: boolean;
  isMockMode?: boolean;
  onGoToArchitecture: () => void;
  onGoToScreenplay: () => void;
  onNavigateSection?: (section: StudioSection) => void;
  onStartProcess02?: () => void;
  onSaveCinematicIntelligence?: (
    data: CinematicIntelligenceData,
    reason?: string
  ) => Promise<boolean>;
  onInterpret?: (input: NovelProject['story_input']) => Promise<void>;
  onBuildArchitecture?: (notes: string) => Promise<void>;
  onApproveArchitecture?: (scope: 'story_bible' | 'chapter_outline' | 'all') => Promise<void>;
  onRejectArchitecture?: (scope: 'story_bible' | 'chapter_outline', reason: string) => Promise<void>;
  onGeneratePart?: (
    chapterId: string,
    partNumber: number,
    mode: 'generate' | 'revise' | 'rewrite',
    instruction?: string,
    streamHooks?: {
      signal?: AbortSignal;
      speed?: MockStreamSpeed;
      faultMode?: MockFaultMode;
      onChunk?: (chunk: string, accumulated: string, pct: number) => void;
    }
  ) => Promise<void>;
  onPartAction?: (
    chapterId: string,
    partId: string,
    action: 'APPROVE' | 'APPROVE_AND_CONTINUE' | 'REJECT' | 'EDIT' | 'RESOLVE_ISSUE',
    payload?: { reason?: string; edited_text?: string; issue_id?: string }
  ) => Promise<void>;
  onApproveChapter?: (chapterId: string, summary?: string) => Promise<void>;
  onRejectChapter?: (chapterId: string, reason?: string) => Promise<void>;
  onApproveBlueprint?: (notes?: string) => Promise<void>;
  onRejectBlueprint?: (reason?: string) => Promise<void>;
  onGenerateSingleChapter?: (
    chapterId: string,
    mode?: 'generate' | 'revise' | 'rewrite',
    instruction?: string,
    options?: { resumeFromCheckpoint?: boolean; retryChunkIndex?: number }
  ) => Promise<void>;
  onCancelSingleChapter?: (chapterId: string) => Promise<void>;
  onSingleChapterAction?: (
    chapterId: string,
    action: 'APPROVE' | 'REJECT' | 'EDIT' | 'RESOLVE_ISSUE',
    payload?: { summary?: string; reason?: string; edited_text?: string; issue_id?: string }
  ) => Promise<void>;
  onCompleteNovelAction: (
    action: 'APPROVE' | 'REJECT' | 'EDIT_NOTES' | 'EDIT',
    payload?: {
      review_notes?: string;
      reason?: string;
      chapter_edits?: Array<{ chapter_id: string; part_id: string; novel_text: string }>;
    }
  ) => Promise<boolean>;
  onDirtyChange?: (dirty: boolean) => void;
}

export const WritingStudioPanel: React.FC<WritingStudioPanelProps> = ({
  project,
  isBusy,
  isMockMode = false,
  onGoToScreenplay,
  onNavigateSection,
  onStartProcess02,
  onSaveCinematicIntelligence,
  onInterpret,
  onBuildArchitecture,
  onApproveArchitecture,
  onRejectArchitecture,
  onGeneratePart,
  onPartAction,
  onApproveChapter,
  onRejectChapter,
  onApproveBlueprint,
  onRejectBlueprint,
  onGenerateSingleChapter,
  onCancelSingleChapter,
  onSingleChapterAction,
  onCompleteNovelAction,
  onDirtyChange,
}) => {
  return (
    <FullNovelReviewView
      project={project}
      isBusy={isBusy}
      onNavigateSection={(target) => {
        if (onNavigateSection) {
          onNavigateSection(target);
        } else {
          onGoToScreenplay();
        }
      }}
      onGoToScreenplay={onGoToScreenplay}
      onGoToProcess02={onStartProcess02 ?? onGoToScreenplay}
      onStartProcess02={onStartProcess02}
      onSaveCinematicIntelligence={onSaveCinematicIntelligence}
      onApproveBlueprint={onApproveBlueprint}
      onRejectBlueprint={onRejectBlueprint}
      onGenerateSingleChapter={onGenerateSingleChapter}
      onCancelSingleChapter={onCancelSingleChapter}
      onSingleChapterAction={onSingleChapterAction}
      onCompleteNovelAction={onCompleteNovelAction}
      onDirtyChange={onDirtyChange}
    />
  );
};

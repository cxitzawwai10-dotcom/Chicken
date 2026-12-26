import type { NovelProject, V2PipelineRecord } from '../../core/types';
import type { ProcessCheckpointRecord } from '../../core/storage/StorageRepository';
import { V2EntryPage } from './V2EntryPage';
import { StudioCard } from '../../components/ui/StudioPrimitives';
import { STUDIO_PALETTE } from '../../core/uiTokens';

export interface V2StudioShellProps {
  project: NovelProject | null;
  onNavigate: (section: 'story_blueprint') => void;
  onStart: () => void;
  onCancel: () => void;
  isRunning: boolean;
  runStatus: 'idle' | 'running' | 'completed' | 'cancelled' | 'failed';
  error: string | null;
  keyRotations: NonNullable<V2PipelineRecord['keyRotations']>;
  callBudget: V2PipelineRecord['callBudget'] | null;
  latestCheckpoint: ProcessCheckpointRecord | null;
}

export function V2StudioShell({ project, onNavigate, onStart, onCancel, isRunning, runStatus, error, keyRotations, callBudget, latestCheckpoint }: V2StudioShellProps) {
  return (
    <main className="w-full min-w-0 px-3 py-4 sm:px-5 sm:py-6">
      <StudioCard variant="well" className="mx-auto w-full min-w-0 max-w-5xl space-y-5 p-3 sm:p-5">
        <div className="h-1 w-16 rounded-full" style={{ backgroundColor: STUDIO_PALETTE.accentGold }} aria-hidden="true" />
        <V2EntryPage
          storyBlueprint={project?.story_blueprint ?? null}
          onNavigate={onNavigate}
          onStart={onStart}
          onCancel={onCancel}
          isRunning={isRunning}
          runStatus={runStatus}
          error={error}
          keyRotations={keyRotations}
          callBudget={callBudget}
          latestCheckpoint={latestCheckpoint}
        />
      </StudioCard>
    </main>
  );
}

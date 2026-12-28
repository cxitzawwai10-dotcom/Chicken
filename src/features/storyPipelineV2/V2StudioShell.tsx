import type { NovelProject, V2PipelineRecord } from '../../core/types';
import type { ProcessCheckpointRecord } from '../../core/storage/StorageRepository';
import { V2EntryPage } from './V2EntryPage';
import { StudioCard } from '../../components/ui/StudioPrimitives';
import { STUDIO_PALETTE } from '../../core/uiTokens';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import { V2StandaloneWorkspace } from './V2StandaloneWorkspace';
import { useState } from 'react';

export interface V2StudioShellProps {
  developerMode?: boolean;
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
  ownerUid: string;
  byok: StudioByokContext | null;
  repo: StorageRepository;
  getActiveProjectId: () => string | null;
  onProjectUpdated: (project: NovelProject) => void;
  onRunningChange: (running: boolean) => boolean | void;
}

export function V2StudioShell({ developerMode = false, project, onNavigate, onStart, onCancel, isRunning, runStatus, error, keyRotations, callBudget, latestCheckpoint, ownerUid, byok, repo, getActiveProjectId, onProjectUpdated, onRunningChange }: V2StudioShellProps) {
  const [showLegacy, setShowLegacy] = useState(false);
  return (
    <main className="w-full min-w-0 px-3 py-4 sm:px-5 sm:py-6">
      <StudioCard variant="well" className="mx-auto w-full min-w-0 max-w-5xl space-y-5 p-3 sm:p-5">
        <div className="h-1 w-16 rounded-full" style={{ backgroundColor: STUDIO_PALETTE.accentGold }} aria-hidden="true" />
        {developerMode && <div className="flex flex-wrap items-center justify-between gap-2" data-testid="v2-legacy-controls">
          <p className="text-xs text-slate-400">Standalone workspace is the default. Legacy Blueprint flow remains available during device validation.</p>
          <button type="button" className="min-h-[40px] rounded-lg border border-white/20 px-3 py-2 text-xs text-white" disabled={isRunning} onClick={() => setShowLegacy((value) => !value)} aria-expanded={showLegacy}>
            {showLegacy ? 'Show Standalone Studio' : 'Legacy Blueprint'}
          </button>
        </div>}
        {showLegacy ? <V2EntryPage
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
        /> : <V2StandaloneWorkspace developerMode={developerMode} project={project} ownerUid={ownerUid} byok={byok} repo={repo} getActiveProjectId={getActiveProjectId} onProjectUpdated={onProjectUpdated} isRunLocked={isRunning} onRunningChange={onRunningChange} />}
      </StudioCard>
    </main>
  );
}

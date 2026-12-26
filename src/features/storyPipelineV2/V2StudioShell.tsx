import type { NovelProject } from '../../core/types';
import { V2EntryPage } from './V2EntryPage';
import { StudioCard } from '../../components/ui/StudioPrimitives';
import { STUDIO_PALETTE } from '../../core/uiTokens';

export interface V2StudioShellProps {
  project: NovelProject | null;
  onNavigate: (section: 'story_blueprint') => void;
}

export function V2StudioShell({ project, onNavigate }: V2StudioShellProps) {
  return (
    <main className="w-full min-w-0 px-3 py-4 sm:px-5 sm:py-6">
      <StudioCard variant="well" className="mx-auto w-full min-w-0 max-w-5xl space-y-5 p-3 sm:p-5">
        <div className="h-1 w-16 rounded-full" style={{ backgroundColor: STUDIO_PALETTE.accentGold }} aria-hidden="true" />
        <V2EntryPage
          storyBlueprint={project?.story_blueprint ?? null}
          onNavigate={onNavigate}
        />
      </StudioCard>
    </main>
  );
}

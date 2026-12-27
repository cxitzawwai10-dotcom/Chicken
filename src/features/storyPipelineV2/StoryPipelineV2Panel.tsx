import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { PipelineV2ViewData } from './pipelineV2Types';
import type { Stage1IdeaInput } from '../../core/stage1IdeaEngine';
import type { Stage2OutlineInput } from '../../core/stage2OutlineEngine';
import type { Stage3ChapterBeatsInput } from '../../core/stage3ChapterBeatsEngine';
import type { Stage4ChapterBlueprintInput } from '../../core/stage4ChapterBlueprintEngine';
import type { Stage5SceneInputs } from '../../core/stage5ShotPromptEngine';
import { mapV2Stage5ShotToThreeBoxes } from './stage5ThreeBoxAdapter';
import { STUDIO_PALETTE } from '../../core/uiTokens';

export type PipelineV2Stage = 'stage1' | 'stage2' | 'stage3' | 'stage4' | 'stage5';
export type PipelineV2StageInput =
  | Stage1IdeaInput
  | Stage2OutlineInput
  | Stage3ChapterBeatsInput
  | Stage4ChapterBlueprintInput
  | Stage5SceneInputs;
export type PipelineV2StageRunner = (
  stage: PipelineV2Stage,
  input: PipelineV2StageInput,
  signal: AbortSignal,
) => Promise<PipelineV2ViewData>;

export async function invokePipelineV2Stage(
  runner: PipelineV2StageRunner,
  stage: PipelineV2Stage,
  input: PipelineV2StageInput,
  signal: AbortSignal,
): Promise<PipelineV2ViewData> {
  return runner(stage, input, signal);
}

export function cancelPipelineV2Stage(
  controller: AbortController | null,
  onCancel?: () => void,
): void {
  if (controller && !controller.signal.aborted) controller.abort();
  onCancel?.();
}

export function applyPipelineV2StageResult(
  current: PipelineV2ViewData,
  next: PipelineV2ViewData,
  signal: AbortSignal,
  isCurrentRun: boolean,
): PipelineV2ViewData {
  return isCurrentRun && !signal.aborted ? next : current;
}
import type {
  Stage1Idea,
  Stage2Outline,
  Stage3ChapterBeatsResult,
  Stage4ChapterBlueprint,
  Stage5ChapterShots,
} from './pipelineV2Types';

export interface StoryPipelineV2PanelProps {
  initialData?: PipelineV2ViewData;
  title?: string;
  onRunStage?: PipelineV2StageRunner;
  onCancel?: () => void;
  isRunning?: boolean;
}

const panelStyle = {
  width: '100%',
  maxWidth: 920,
  margin: '0 auto',
  padding: 16,
  color: 'var(--color, #e5e7eb)',
  fontFamily: 'inherit',
  boxSizing: 'border-box' as const,
};
const cardStyle = {
  border: `1px solid var(--border, ${STUDIO_PALETTE.borderControl})`,
  borderRadius: 12,
  padding: 12,
  marginTop: 12,
  background: `var(--card, ${STUDIO_PALETTE.bgSurface})`,
};
const mutedStyle = { color: 'var(--muted, #9ca3af)', fontSize: 13 };
const fieldStyle = { margin: '10px 0', overflowWrap: 'anywhere' as const };
const labelStyle = { display: 'block', fontSize: 12, fontWeight: 700 as const, color: 'var(--muted, #9ca3af)', marginBottom: 4 };
const valueStyle = { whiteSpace: 'pre-wrap' as const, overflowWrap: 'anywhere' as const, lineHeight: 1.5, fontSize: 14 };
const buttonStyle = {
  border: `1px solid var(--border, ${STUDIO_PALETTE.borderControl})`,
  borderRadius: 8,
  padding: '8px 12px',
  background: `var(--button, ${STUDIO_PALETTE.bgInteractive})`,
  color: 'inherit',
  fontSize: 13,
  cursor: 'pointer',
};

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function Field({ label, value }: { label: string; value: unknown }) {
  if (value === undefined || value === null) return null;
  const display = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return (
    <div style={fieldStyle}>
      <span style={labelStyle}>{label}</span>
      <div style={valueStyle}>{display}</div>
    </div>
  );
}

function EmptyState({ stage }: { stage: string }) {
  return (
    <p style={mutedStyle}>
      {stage} data မရှိသေးပါ။ Saved E2E artifact JSON ကို အောက်တွင် paste လုပ်ပြီး Load JSON ကိုနှိပ်နိုင်သည်။
    </p>
  );
}

function StageSection({
  stage,
  title,
  value,
  onCopy,
  copied,
  children,
}: {
  stage: string;
  title: string;
  value: unknown;
  onCopy: (stage: string, value: unknown) => void;
  copied: boolean;
  children: ReactNode;
}) {
  const hasValue = value !== undefined && value !== null;
  return (
    <details open={!hasValue} style={cardStyle}>
      <summary style={{ cursor: 'pointer', fontWeight: 700, padding: '4px 0' }}>
        {title}
        <span style={{ ...mutedStyle, marginLeft: 8 }}>{hasValue ? 'Available' : 'Empty'}</span>
      </summary>
      <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '10px 0' }}>
        <button type="button" style={buttonStyle} disabled={!hasValue} onClick={() => onCopy(stage, value)}>
          {copied ? 'Copied JSON' : 'Copy JSON'}
        </button>
      </div>
      {hasValue ? children : <EmptyState stage={title} />}
    </details>
  );
}

function Stage1View({ idea }: { idea: Stage1Idea }) {
  return (
    <div>
      <Field label="title" value={idea.title} />
      <Field label="genre_tone" value={idea.genre_tone} />
      <Field label="setting" value={idea.setting} />
      <Field label="hook" value={idea.hook} />
      <Field label="premise" value={idea.premise} />
      <Field label="stakes" value={idea.stakes} />
    </div>
  );
}

function Stage2View({ outline }: { outline: Stage2Outline }) {
  return (
    <div>
      <Field label="ending_direction" value={outline.ending_direction} />
      <Field label="visual_style" value={outline.visual_style} />
      <Field label="world_rule" value={outline.world_rule} />
      <h4>Characters</h4>
      {outline.characters.map((character) => (
        <div key={character.id} style={cardStyle}>
          <Field label="id" value={character.id} />
          <Field label="name" value={character.name} />
          <Field label="role" value={character.role} />
          <Field label="visual_lock" value={character.visual_lock} />
          <Field label="voice_tone" value={character.voice_tone} />
        </div>
      ))}
      <h4>Locations</h4>
      {outline.locations.map((location) => (
        <div key={location.id} style={cardStyle}>
          <Field label="id" value={location.id} />
          <Field label="name" value={location.name} />
          <Field label="visual_lock" value={location.visual_lock} />
        </div>
      ))}
      <h4>Chapters</h4>
      {outline.chapters.map((chapter) => (
        <div key={chapter.ch} style={cardStyle}>
          <Field label="ch" value={chapter.ch} />
          <Field label="title" value={chapter.title} />
          <Field label="summary" value={chapter.summary} />
          <Field label="turn" value={chapter.turn} />
          <Field label="chars" value={chapter.chars} />
          <Field label="loc" value={chapter.loc} />
        </div>
      ))}
      <Field label="warnings" value={outline.warnings} />
    </div>
  );
}

function Stage3View({ result }: { result: Stage3ChapterBeatsResult }) {
  return (
    <div>
      <Field label="chapterNumber" value={result.chapterNumber} />
      {result.beats.map((beat) => (
        <div key={beat.beatId} style={cardStyle}>
          <Field label="beatId" value={beat.beatId} />
          <Field label="locationId" value={beat.locationId} />
          <Field label="characterIds" value={beat.characterIds} />
          <Field label="visualAction" value={beat.visualAction} />
          <Field label="soundCue" value={beat.soundCue} />
          <Field label="dialogueOrConflict" value={beat.dialogueOrConflict} />
        </div>
      ))}
    </div>
  );
}

function Stage4View({ result }: { result: Stage4ChapterBlueprint }) {
  return (
    <div>
      <Field label="chapterNumber" value={result.chapterNumber} />
      <Field label="state_in" value={result.state_in} />
      {result.scenes.map((scene) => (
        <div key={scene.id} style={cardStyle}>
          <Field label="id" value={scene.id} />
          <Field label="locationId" value={scene.locationId} />
          <Field label="characterIds" value={scene.characterIds} />
          <Field label="action" value={scene.action} />
          <Field label="props" value={scene.props} />
          <Field label="sourceBeatIds" value={scene.sourceBeatIds} />
          <h5>Dialogue</h5>
          {scene.dialogue.map((line, index) => (
            <div key={`${scene.id}-dialogue-${index}`} style={{ borderLeft: `2px solid var(--border, ${STUDIO_PALETTE.borderControl})`, paddingLeft: 10 }}>
              <Field label="speakerId" value={line.speakerId} />
              <Field label="line" value={line.line} />
              <Field label="tone" value={line.tone} />
            </div>
          ))}
        </div>
      ))}
      <Field label="state_out" value={result.state_out} />
    </div>
  );
}

function Stage5View({ result }: { result: Stage5ChapterShots }) {
  return (
    <div>
      <Field label="chapterNumber" value={result.chapterNumber} />
      <Field label="visual_lock_block" value={result.visual_lock_block} />
      {result.shots.map((shot) => {
        const threeBoxes = mapV2Stage5ShotToThreeBoxes(shot);
        return (
          <div key={shot.shotId} style={cardStyle}>
            <Field label="shotId" value={shot.shotId} />
            <Field label="locationId" value={shot.locationId} />
            <Field label="characterIds" value={shot.characterIds} />
            <Field label="camera" value={shot.camera} />
            <Field label="duration_sec" value={shot.duration_sec} />
            <Field label="action" value={shot.action} />
            <h5>Structured dialogue</h5>
            {shot.dialogue.map((line, index) => (
              <div key={`${shot.shotId}-dialogue-${index}`} style={{ borderLeft: `2px solid var(--border, ${STUDIO_PALETTE.borderControl})`, paddingLeft: 10 }}>
                <Field label="speakerId" value={line.speakerId} />
                <Field label="line" value={line.line} />
                <Field label="tone" value={line.tone} />
                <Field label="vocal_delivery" value={line.vocal_delivery} />
                <Field label="gesture_expression" value={line.gesture_expression} />
              </div>
            ))}
            <Field label="sound_cues" value={shot.sound_cues} />
            <Field label="scene_end_state" value={shot.scene_end_state} />
            <section aria-label={`${shot.shotId} Three-Box preview`} style={{ ...cardStyle, marginTop: 16 }}>
              <h4 style={{ marginTop: 0 }}>Production Three-Box Preview</h4>
              <Field label="Box 1 — First Frame" value={threeBoxes.box1FirstFrame} />
              <Field label="Box 2 — Last Frame" value={threeBoxes.box2LastFrame} />
              <Field label="Box 3 — Motion & Cinematic" value={threeBoxes.box3CompleteMotionAndCinematic} />
            </section>
          </div>
        );
      })}
      <Field label="warnings" value={result.warnings} />
    </div>
  );
}

export function StoryPipelineV2Panel({
  initialData,
  title = 'Story Pipeline V2 — Read-only Preview',
  onRunStage,
  onCancel,
  isRunning = false,
}: StoryPipelineV2PanelProps) {
  const [data, setData] = useState<PipelineV2ViewData>(initialData ?? {});
  const [jsonInput, setJsonInput] = useState('');
  const [loadError, setLoadError] = useState('');
  const [copiedStage, setCopiedStage] = useState('');
  const [selectedStage, setSelectedStage] = useState<PipelineV2Stage>('stage1');
  const [runInput, setRunInput] = useState('');
  const [runStatus, setRunStatus] = useState('');
  const [runError, setRunError] = useState('');
  const [localRunning, setLocalRunning] = useState(false);
  const activeRunRef = useRef<{ id: number; controller: AbortController } | null>(null);
  const runSequenceRef = useRef(0);
  const running = isRunning || localRunning;

  useEffect(() => {
    setData(initialData ?? {});
  }, [initialData]);

  useEffect(() => () => {
    runSequenceRef.current += 1;
    activeRunRef.current?.controller.abort();
    activeRunRef.current = null;
  }, []);

  const copyStage = async (stage: string, value: unknown) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(value, null, 2));
      setCopiedStage(stage);
    } catch {
      setCopiedStage('');
      setLoadError('Clipboard access မရပါ။ Browser clipboard permission ကို စစ်ဆေးပါ။');
    }
  };

  const loadJson = () => {
    try {
      const parsed: unknown = JSON.parse(jsonInput);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Root JSON value must be an object.');
      }
      setData(parsed as PipelineV2ViewData);
      setLoadError('');
      setCopiedStage('');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Invalid JSON.');
    }
  };

  const runSelectedStage = async () => {
    if (!onRunStage || running || !runInput.trim()) return;
    let input: PipelineV2StageInput;
    try {
      const parsed: unknown = JSON.parse(runInput);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Stage input JSON root must be an object.');
      }
      input = parsed as PipelineV2StageInput;
    } catch (error) {
      setRunError(error instanceof Error ? error.message : 'Invalid stage input JSON.');
      setRunStatus('Input rejected');
      return;
    }

    const id = ++runSequenceRef.current;
    const controller = new AbortController();
    activeRunRef.current = { id, controller };
    setLocalRunning(true);
    setRunError('');
    setRunStatus(`Running ${selectedStage}…`);
    try {
      const next = await invokePipelineV2Stage(onRunStage, selectedStage, input, controller.signal);
      const isCurrentRun = activeRunRef.current?.id === id && runSequenceRef.current === id;
      const safeNext = applyPipelineV2StageResult(data, next, controller.signal, isCurrentRun);
      if (safeNext !== data) {
        setData(safeNext);
        setRunStatus(`${selectedStage} completed`);
      }
    } catch (error) {
      const isCurrentRun = activeRunRef.current?.id === id && runSequenceRef.current === id;
      if (isCurrentRun && !controller.signal.aborted) {
        setRunError(error instanceof Error ? error.message : 'Stage generation failed.');
        setRunStatus('Stage failed; preview data was preserved.');
      } else if (isCurrentRun) {
        setRunStatus('Stage cancelled; preview data was preserved.');
      }
    } finally {
      if (activeRunRef.current?.id === id) {
        activeRunRef.current = null;
        setLocalRunning(false);
      }
    }
  };

  const cancelSelectedStage = () => {
    const active = activeRunRef.current;
    if (active) {
      runSequenceRef.current += 1;
      activeRunRef.current = null;
      cancelPipelineV2Stage(active.controller, onCancel);
      setLocalRunning(false);
      setRunStatus('Stage cancelled; preview data was preserved.');
      setRunError('');
    } else {
      onCancel?.();
    }
  };

  const stage3 = asArray(data.stage3);
  const stage4 = asArray(data.stage4);
  const stage5 = asArray(data.stage5);

  return (
    <section style={panelStyle} aria-label="Story Pipeline V2 read-only panel">
      <header style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 20, margin: '0 0 6px' }}>{title}</h2>
        <p style={mutedStyle}>Native V2 stage output ကိုသာ ဖော်ပြသည်။ V1 fields သို့ mapping သို့မဟုတ် persistence မလုပ်ပါ။</p>
      </header>

      <StageSection stage="stage1" title="Stage 1 — Idea" value={data.stage1} onCopy={copyStage} copied={copiedStage === 'stage1'}>
        <Stage1View idea={data.stage1!} />
        {data.stage1Hooks && <Field label="stage1Hooks" value={data.stage1Hooks} />}
      </StageSection>

      <StageSection stage="stage2" title="Stage 2 — Outline" value={data.stage2} onCopy={copyStage} copied={copiedStage === 'stage2'}>
        <Stage2View outline={data.stage2!} />
      </StageSection>

      <StageSection stage="stage3" title="Stage 3 — Chapter Beats" value={data.stage3} onCopy={copyStage} copied={copiedStage === 'stage3'}>
        {stage3.map((result) => <div key={result.chapterNumber} style={cardStyle}><Stage3View result={result} /></div>)}
      </StageSection>

      <StageSection stage="stage4" title="Stage 4 — Chapter Blueprint" value={data.stage4} onCopy={copyStage} copied={copiedStage === 'stage4'}>
        {stage4.map((result) => <div key={result.chapterNumber} style={cardStyle}><Stage4View result={result} /></div>)}
      </StageSection>

      <StageSection stage="stage5" title="Stage 5 — Shot Prompts" value={data.stage5} onCopy={copyStage} copied={copiedStage === 'stage5'}>
        {stage5.map((result) => <div key={result.chapterNumber} style={cardStyle}><Stage5View result={result} /></div>)}
      </StageSection>

      {onRunStage && (
        <section style={cardStyle} aria-label="Story Pipeline V2 stage runner">
          <h3 style={{ marginTop: 0 }}>Run a V2 stage</h3>
          <p style={mutedStyle}>Stage input ကို သက်ဆိုင်ရာ typed JSON အဖြစ် ထည့်ပါ။ အခြား V1 project fields များမှ input ကို အလိုအလျောက် မဖြည့်ပါ။</p>
          <label style={labelStyle} htmlFor="v2-stage-select">Stage</label>
          <select id="v2-stage-select" aria-label="Stage to run" value={selectedStage} disabled={running} onChange={(event) => setSelectedStage(event.target.value as PipelineV2Stage)} style={{ ...buttonStyle, width: '100%', marginBottom: 8 }}>
            {(['stage1', 'stage2', 'stage3', 'stage4', 'stage5'] as PipelineV2Stage[]).map((stage) => <option key={stage} value={stage}>{stage}</option>)}
          </select>
          <label style={labelStyle} htmlFor="v2-stage-input">Typed stage input JSON</label>
          <textarea
            id="v2-stage-input"
            aria-label="Typed stage input JSON"
            value={runInput}
            onChange={(event) => setRunInput(event.target.value)}
            placeholder="Paste the complete input object required by the selected stage."
            rows={7}
            disabled={running}
            style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', padding: 10, borderRadius: 8, border: `1px solid var(--border, ${STUDIO_PALETTE.borderControl})`, background: `var(--input, ${STUDIO_PALETTE.bgWell})`, color: 'inherit', fontFamily: 'monospace', fontSize: 12 }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            <button type="button" style={buttonStyle} onClick={cancelSelectedStage} disabled={!running && !activeRunRef.current}>Cancel</button>
            <button type="button" style={buttonStyle} onClick={() => void runSelectedStage()} disabled={running || !runInput.trim()}>Run stage</button>
          </div>
          {runStatus && <p role="status" style={mutedStyle}>{runStatus}</p>}
          {runError && <p role="alert" style={{ color: '#fca5a5', fontSize: 13 }}>{runError}</p>}
        </section>
      )}

      <section style={cardStyle}>
        <h3 style={{ marginTop: 0 }}>Load saved E2E artifact JSON</h3>
        <p style={mutedStyle}>PipelineV2ViewData shape ဖြင့် JSON paste လုပ်ပါ။ ဤ panel သည် local preview state သာ ပြောင်းလဲသည်။</p>
        <textarea
          aria-label="Saved V2 artifact JSON"
          value={jsonInput}
          onChange={(event) => setJsonInput(event.target.value)}
          placeholder='{"stage1": {...}, "stage2": {...}}'
          rows={8}
          style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', padding: 10, borderRadius: 8, border: `1px solid var(--border, ${STUDIO_PALETTE.borderControl})`, background: `var(--input, ${STUDIO_PALETTE.bgWell})`, color: 'inherit', fontFamily: 'monospace', fontSize: 12 }}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
          <button type="button" style={buttonStyle} onClick={loadJson} disabled={!jsonInput.trim()}>Load JSON</button>
        </div>
        {loadError && <p role="alert" style={{ color: '#fca5a5', fontSize: 13 }}>{loadError}</p>}
      </section>
    </section>
  );
}

export default StoryPipelineV2Panel;

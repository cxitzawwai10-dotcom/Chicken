import type {
  NovelProject,
  SceneRecord,
  ShotRecord,
  ShotTransitionContinuity,
  TransitionType,
} from './types';
import {
  buildCompactFrameStyleClause,
  resolveEffectiveVisualStyle,
} from './visualStyleConfig';

export interface SequenceContinuityIssue {
  issue_id: string;
  severity: 'CRITICAL' | 'MAJOR' | 'MINOR';
  shot_id: string;
  neighbor_shot_id: string | null;
  category:
    | 'section_7_incomplete'
    | 'boundary_link'
    | 'identity_wardrobe'
    | 'lighting_time'
    | 'location_geography'
    | 'frame_continuity'
    | 'era_contradiction'
    | 'audio_continuity'
    | 'transition_logic';
  message: string;
  auto_repairable: boolean;
}

export interface SequenceContinuityValidationResult {
  valid: boolean;
  issues: SequenceContinuityIssue[];
  affectedShotIds: string[];
}

export interface SequenceAutoRepairResult {
  passed: boolean;
  shots: ShotRecord[];
  passesExecuted: number;
  repairs: Array<{ shotId: string; reason: string }>;
  remainingIssues: SequenceContinuityIssue[];
}

interface CutDescriptor {
  type: TransitionType;
  timing: string;
  incomingLabel: string;
  outgoingLabel: string;
  visualBridge: string;
  audioBridge: string;
}

const ACTION_VERBS = [
  'push',
  'step',
  'reach',
  'lift',
  'pick',
  'wipe',
  'brush',
  'slide',
  'open',
  'close',
  'turn',
  'look',
  'grip',
  'hold',
  'lean',
  'lower',
  'raise',
  'walk',
  'enter',
  'exit',
  'adjust',
];

const MOTIF_TOKENS = [
  'film',
  'canister',
  'tin',
  'r-72',
  'loupe',
  'rain',
  'window',
  'notebook',
  'door',
  'light',
  'bulb',
  'glasses',
  'shadow',
  'hand',
  'fingers',
];

const HISTORICAL_ERA_PATTERNS = [/19\d\d/, /၁၉\d\d/, /၁၉၉၈/, /၁၉၇၂/, /1998/, /1972/, /analog/i];
const MODERN_ANACHRONISM_TERMS = ['smartphone', 'iphone', 'android phone', 'selfie stick', 'hologram', 'smartwatch'];
const DAYLIGHT_CONFLICT_TERMS = ['bright midday', 'harsh noon sunlight', 'noon sun', 'sunny midday beach', 'broad daylight exterior'];
const MIDNIGHT_CONFLICT_TERMS = ['pitch black midnight safelight', 'midnight darkroom'];
const WARDROBE_CONFLICT_TERMS = ['neon pink', 'sleeveless t-shirt', 'white hoodie', 'futuristic silver jumpsuit', 'bright yellow parka'];

function normalizeLower(value: string | undefined | null): string {
  return (value || '').trim().toLowerCase();
}

function nowStamp(): string {
  return new Date().toISOString();
}

export function sortShotsChronologically(
  shots: ShotRecord[],
  scenes: SceneRecord[]
): ShotRecord[] {
  const sceneOrder = new Map<string, number>();
  scenes.forEach((sc, idx) => {
    sceneOrder.set(sc.scene_id, sc.scene_number || idx + 1);
  });

  return [...shots].sort((a, b) => {
    const scA = sceneOrder.get(a.scene_id) ?? Number.MAX_SAFE_INTEGER;
    const scB = sceneOrder.get(b.scene_id) ?? Number.MAX_SAFE_INTEGER;
    if (scA !== scB) return scA - scB;
    return a.shot_number - b.shot_number;
  });
}

function getCharacterAnchors(project: NovelProject, scene?: SceneRecord): string {
  if (!scene?.character_ids?.length) {
    return 'No canonical character IDs are attached to this scene; do not invent or infer a character identity.';
  }
  const byId = new Map(project.characters.map((character) => [character.character_id, character]));
  const missingIds = scene.character_ids.filter((id) => !byId.has(id));
  if (missingIds.length > 0) {
    return `Canonical character identity unavailable for IDs: ${missingIds.join(', ')}. Do not substitute another character.`;
  }
  return scene.character_ids
    .map((id) => {
      const character = byId.get(id)!;
      return `character_id=${id}; ${character.character_name} (immutable appearance: ${character.identity.appearance || 'not specified'}; current wardrobe: ${character.current_state.clothing || 'not specified'})`;
    })
    .join('; ');
}

function isHistoricalProject(project: NovelProject): boolean {
  const combined = `${project.world.era_and_geography} ${project.story_bible.premise} ${project.story_input.setting_and_era}`;
  return (
    HISTORICAL_ERA_PATTERNS.some((re) => re.test(combined)) ||
    project.world.rules.some((r) => /smartphone|digital|1998|၁၉၉၈|စမတ်ဖုန်း/i.test(`${r.title} ${r.description}`))
  );
}

function hasActionVerb(text: string): boolean {
  const low = normalizeLower(text);
  return ACTION_VERBS.some((v) => low.includes(v));
}

function findSharedMotif(a: string, b: string): string | null {
  const lowA = normalizeLower(a);
  const lowB = normalizeLower(b);
  for (const token of MOTIF_TOKENS) {
    if (lowA.includes(token) && lowB.includes(token)) {
      return token;
    }
  }
  return null;
}

function isTighterOrReverseScale(prevType: string, currType: string): boolean {
  const p = normalizeLower(prevType);
  const c = normalizeLower(currType);
  const prevWideOrMed = p.includes('wide') || p.includes('medium') || p.includes('establishing');
  const currTight = c.includes('close') || c.includes('mcu') || c.includes('cu') || c.includes('insert');
  return prevWideOrMed !== currTight && (prevWideOrMed || currTight);
}

function inferScreenDirectionNote(shot: ShotRecord, neighbor?: ShotRecord): string {
  const comp = `${shot.composition} ${shot.camera_movement} ${shot.character_position}`.toLowerCase();
  if (comp.includes('left-to-right') || comp.includes('screen-left')) {
    return 'subject orientation anchored screen-left looking/moving right (180-degree axis preserved)';
  }
  if (comp.includes('right-to-left') || comp.includes('right edge') || comp.includes('screen-right')) {
    return 'subject action anchored right-to-left maintaining matching screen-right eyeline axis';
  }
  if (neighbor && neighbor.scene_id === shot.scene_id) {
    return `camera geometry stays on the established side of the action line relative to ${neighbor.shot_id}`;
  }
  return 'clean eyeline and 180-degree screen direction maintained';
}

function decideCutBetweenShots(
  prev: ShotRecord,
  prevScene: SceneRecord | undefined,
  curr: ShotRecord,
  currScene: SceneRecord | undefined,
  previousCutType: TransitionType | null
): CutDescriptor {
  const sameScene = Boolean(prevScene && currScene && prevScene.scene_id === currScene.scene_id);
  const prevActionText = `${prev.character_action} ${prev.motion_prompt} ${prev.last_frame_prompt}`;
  const currActionText = `${curr.character_action} ${curr.motion_prompt} ${curr.first_frame_prompt}`;
  const sharedMotif = findSharedMotif(prev.last_frame_prompt, curr.first_frame_prompt);

  // Scene change transitions
  if (!sameScene) {
    const timeChanged =
      prevScene && currScene && prevScene.day_or_night !== currScene.day_or_night;
    const locChanged =
      prevScene && currScene && normalizeLower(prevScene.location) !== normalizeLower(currScene.location);

    if (sharedMotif && previousCutType !== 'Match Cut' && !timeChanged) {
      return {
        type: 'Match Cut',
        timing: '0.2s graphic motif match cut across location boundary',
        incomingLabel: `Match Cut from ${prev.shot_id} via shared "${sharedMotif}" visual motif`,
        outgoingLabel: `Match Cut into ${curr.shot_id} locking focus on "${sharedMotif}" bridge`,
        visualBridge: `carries the "${sharedMotif}" visual anchor cleanly from ${prev.shot_id}'s closing frame into ${curr.shot_id}'s opening setup`,
        audioBridge: `ambient bed morphs smoothly across the "${sharedMotif}" cut while preserving dramatic tension`,
      };
    }

    if ((curr.dialogue.trim() || normalizeLower(curr.ambient_sound).includes('thunder') || normalizeLower(curr.ambient_sound).includes('clock')) && previousCutType !== 'J-Cut') {
      return {
        type: 'J-Cut',
        timing: '0.5s audio pre-lap before picture cut',
        incomingLabel: `J-Cut from ${prev.shot_id} (incoming ambient soundscape/dialogue enters 0.5s early)`,
        outgoingLabel: `J-Cut into ${curr.shot_id} (${currScene?.location || curr.scene_id} audio leads 0.5s ahead of picture)`,
        visualBridge: `${timeChanged ? `transitions from ${prevScene?.day_or_night || 'earlier beat'} into ${currScene?.day_or_night || 'next scene'}` : 'shifts location'} while anchoring character wardrobe and core props`,
        audioBridge: `${curr.ambient_sound || 'new scene room tone'} pre-laps 0.5s under tail of ${prev.shot_id} before cutting to ${curr.shot_id}`,
      };
    }

    if (timeChanged || locChanged) {
      if (previousCutType !== 'Cross Dissolve') {
        return {
          type: 'Cross Dissolve',
          timing: '0.8s smooth optical Cross Dissolve',
          incomingLabel: `Cross Dissolve from ${prev.shot_id} (${prevScene?.location || prev.scene_id} · ${prevScene?.day_or_night || ''}) bridging time/location shift`,
          outgoingLabel: `Cross Dissolve into ${curr.shot_id} (${currScene?.location || curr.scene_id} · ${currScene?.day_or_night || ''}) signaling passage of time`,
          visualBridge: `smoothly blends closing silhouette and lighting of ${prev.shot_id} into ${currScene?.day_or_night || ''} lighting of ${curr.shot_id}`,
          audioBridge: `${prev.ambient_sound || 'previous ambience'} cross-fades across 0.8s into ${curr.ambient_sound || 'target room tone'} as BGM sustains harmonic root`,
        };
      }
      return {
        type: 'Audio Bridge',
        timing: '0.6s Audio Bridge with clean visual cut at beat peak',
        incomingLabel: `Audio Bridge from ${prev.shot_id} carried over shared underscore into ${currScene?.location || curr.scene_id}`,
        outgoingLabel: `Audio Bridge into ${curr.shot_id} using continuous underscore and ambient tail`,
        visualBridge: `links scene transition from ${prevScene?.location || prev.scene_id} to ${currScene?.location || curr.scene_id} with unbroken prop and character identity`,
        audioBridge: `music cue (${prev.background_music || 'underscore'}) and sonic texture carry smoothly across the scene boundary`,
      };
    }

    return {
      type: 'Hard Cut',
      timing: '0.0s crisp editorial cut',
      incomingLabel: `Hard Cut from ${prev.shot_id} establishing ${currScene?.location || curr.scene_id}`,
      outgoingLabel: `Hard Cut into ${curr.shot_id} advancing directly to ${currScene?.location || curr.scene_id}`,
      visualBridge: `clean temporal cut retaining character identity and key story props`,
      audioBridge: `clean ambient handoff between ${prev.shot_id} and ${curr.shot_id} with continuous BGM pulse`,
    };
  }

  // Same-scene editorial cut selection (natural, non-repetitive)
  if (
    hasActionVerb(prevActionText) &&
    (hasActionVerb(currActionText) || isTighterOrReverseScale(prev.shot_type, curr.shot_type)) &&
    previousCutType !== 'Match on Action'
  ) {
    return {
      type: 'Match on Action',
      timing: '0.0s frame cut on peak physical motion',
      incomingLabel: `Match on Action from ${prev.shot_id} (cuts cleanly mid-gesture into ${curr.shot_type})`,
      outgoingLabel: `Match on Action into ${curr.shot_id} (transfers physical motion seamlessly to closer/reverse angle)`,
      visualBridge: `matches hand/body momentum, ${inferScreenDirectionNote(curr, prev)}, lighting, and prop position cleanly across the cut`,
      audioBridge: `continuous footsteps/cloth/prop foley bridges zero-frame cut without pop; room tone remains locked`,
    };
  }

  if (prev.dialogue.trim() && !curr.dialogue.trim() && previousCutType !== 'L-Cut') {
    return {
      type: 'L-Cut',
      timing: '0.4s vocal tail overlap into reaction shot',
      incomingLabel: `L-Cut from ${prev.shot_id} (final spoken syllable carries 0.4s over opening visual reaction)`,
      outgoingLabel: `L-Cut into ${curr.shot_id} (dialogue resonance lingers onto ${curr.shot_id}'s reaction beat)`,
      visualBridge: `preserves exact interior lighting, costume, and reverse-angle eyeline continuity`,
      audioBridge: `dialogue decay and room reverb tail smoothly across cut into unbroken ambient sound bed`,
    };
  }

  if (normalizeLower(prev.camera_movement).includes('whip') && previousCutType !== 'Whip Pan') {
    return {
      type: 'Whip Pan',
      timing: '0.25s directional motion-blur whip cut',
      incomingLabel: `Whip Pan from ${prev.shot_id} sweeping swiftly into ${curr.shot_id}`,
      outgoingLabel: `Whip Pan into ${curr.shot_id} carrying kinetic lateral momentum`,
      visualBridge: `matches directional blur vector and lighting color palette between whip-out and whip-in`,
      audioBridge: `subtle air-whoosh accentuates whip motion over continuous ambient and score tension`,
    };
  }

  return {
    type: 'Hard Cut',
    timing: '0.0s direct clean frame cut',
    incomingLabel: `Hard Cut from ${prev.shot_id} continuing ${currScene?.location || 'same scene'} without jarring jump`,
    outgoingLabel: `Hard Cut into ${curr.shot_id} advancing the dramatic beat inside ${currScene?.location || 'same scene'}`,
    visualBridge: `exact same lighting setup, color palette, character appearance/wardrobe, props, and ${inferScreenDirectionNote(curr, prev)}`,
    audioBridge: `locked continuous ambient bed (${curr.ambient_sound || 'room tone'}) and uninterrupted BGM phrasing`,
  };
}

function buildVisualContinuityNote(
  project: NovelProject,
  prev: ShotRecord | null,
  curr: ShotRecord,
  next: ShotRecord | null,
  currScene: SceneRecord | undefined,
  prevCut: CutDescriptor | null,
  nextCut: CutDescriptor | null
): string {
  const charAnchors = getCharacterAnchors(project, currScene);
  const lightingAnchor = curr.lighting || 'consistent scene key/fill lighting ratio';
  const locAnchor = curr.environment || currScene?.location || 'established story environment';
  const sameAsPrev = prev && prev.scene_id === curr.scene_id;
  const sameAsNext = next && next.scene_id === curr.scene_id;

  const segments: string[] = [
    `Characters & Wardrobe: ${charAnchors}.`,
    `Camera & Screen Direction: ${inferScreenDirectionNote(curr, prev || undefined)}.`,
    `Location & Lighting: ${locAnchor}; ${lightingAnchor}.`,
  ];

  if (prev && prevCut) {
    segments.push(
      `From ${prev.shot_id} Last Frame: ${
        sameAsPrev
          ? 'opening frame directly continues ending body posture, prop placement, rain/dust textures, and warm/cool light balance from previous frame'
          : prevCut.visualBridge
      }.`
    );
  } else {
    segments.push('Opening Visual Anchor: establishes period setting, wardrobe silhouette, and lighting baseline cleanly.');
  }

  if (next && nextCut) {
    segments.push(
      `Into ${next.shot_id} First Frame: ${
        sameAsNext
          ? 'closing frame freezes at clear hand-off posture/prop state so next angle matches physical position cleanly'
          : nextCut.visualBridge
      }.`
    );
  } else {
    segments.push('Closing Visual Anchor: holds final expressive posture, key prop state, and atmospheric light for final beat.');
  }

  if (curr.continuity_notes.trim()) {
    segments.push(`Scene Note: ${curr.continuity_notes.trim()}`);
  }

  return segments.join(' ');
}

function buildAudioContinuityNote(
  prev: ShotRecord | null,
  curr: ShotRecord,
  next: ShotRecord | null,
  prevCut: CutDescriptor | null,
  nextCut: CutDescriptor | null
): string {
  const parts: string[] = [];
  if (prev && prevCut) {
    parts.push(`Incoming Audio (${prevCut.type}): ${prevCut.audioBridge}.`);
  } else {
    parts.push(
      `Opening Audio: ${curr.ambient_sound || 'natural atmosphere'} and ${
        curr.background_music || 'opening underscore'
      } fade in softly before initial action.`
    );
  }

  parts.push(
    `Active Shot Audio: Dialogue="${curr.dialogue?.trim() || 'None'}"; SFX="${
      curr.sound_effects || 'natural foley'
    }"; Ambience="${curr.ambient_sound || 'consistent room tone'}"; BGM="${
      curr.background_music || 'underscore'
    }".`
  );

  if (next && nextCut) {
    parts.push(`Outgoing Audio (${nextCut.type}): ${nextCut.audioBridge}.`);
  } else {
    parts.push(
      `Closing Audio: ${curr.background_music || 'musical underscore'} and ${
        curr.ambient_sound || 'ambient bed'
      } decay gently to silence over ending fade.`
    );
  }

  return parts.join(' ');
}

function harmonizeAdjacentShotFrames(
  project: NovelProject,
  prev: ShotRecord | null,
  curr: ShotRecord,
  currScene: SceneRecord | undefined
): ShotRecord {
  const updated = { ...curr };
  const charAnchors = getCharacterAnchors(project, currScene);
  const effStyle = resolveEffectiveVisualStyle(project.visualStyleConfig);
  const frameStyleClause = buildCompactFrameStyleClause(project.visualStyleConfig);
  const styleMarker = `[Visual Style: ${effStyle.animationTypeLabel} · ${effStyle.artStyleLabel}]`;

  // Cleanly ensure First Frame preserves same-scene lighting & wardrobe anchor and active visual style marker
  if (updated.first_frame_prompt.trim()) {
    const firstLow = updated.first_frame_prompt.toLowerCase();
    const hasFirstStyle =
      firstLow.includes('[visual style:') ||
      firstLow.includes(effStyle.animationTypeLabel.toLowerCase());
    if (prev && prev.scene_id === curr.scene_id) {
      const needsContinuityBridge =
        !firstLow.includes('continuity') &&
        !firstLow.includes('same ') &&
        currScene &&
        !firstLow.includes(normalizeLower(currScene.day_or_night));

      if (needsContinuityBridge) {
        const styleSuffix = hasFirstStyle ? '' : `, ${styleMarker} ${frameStyleClause}`;
        updated.first_frame_prompt = `${updated.first_frame_prompt.trim().replace(/\.$/, '')}. Scene continuity: ${charAnchors}; lighting matches previous shot (${curr.lighting || prev.lighting}); ${currScene?.day_or_night || 'consistent'} atmosphere${styleSuffix}.`;
        updated.updated_at = nowStamp();
      } else if (!hasFirstStyle) {
        updated.first_frame_prompt = `${updated.first_frame_prompt.trim().replace(/\.$/, '')}, ${styleMarker} ${frameStyleClause}.`;
        updated.updated_at = nowStamp();
      }
    } else if (!hasFirstStyle) {
      updated.first_frame_prompt = `${updated.first_frame_prompt.trim().replace(/\.$/, '')}, ${styleMarker} ${frameStyleClause}.`;
      updated.updated_at = nowStamp();
    }
  }

  // Ensure Last Frame references closing beat & active visual style consistently without overriding stylized presets
  if (updated.last_frame_prompt.trim().length > 0) {
    const lastLow = updated.last_frame_prompt.toLowerCase();
    const hasActiveStyle =
      lastLow.includes('[visual style:') ||
      lastLow.includes(effStyle.artStylePrompt.toLowerCase()) ||
      lastLow.includes(effStyle.animationTypeLabel.toLowerCase());
    if (!hasActiveStyle) {
      updated.last_frame_prompt = `${updated.last_frame_prompt.trim().replace(/\.$/, '')}, consistent lighting and character identity, ${styleMarker} ${frameStyleClause}.`;
      updated.updated_at = nowStamp();
    }
  }

  return updated;
}

/**
 * Formats Section 7 ("7. Shot Transition & Continuity") for Box 3 output.
 */
export function formatShotTransitionSectionText(tc?: ShotTransitionContinuity): string {
  const safe: ShotTransitionContinuity = tc ?? {
    incoming_transition: 'Fade In (Opening — smooth visual entrance into scene atmosphere)',
    outgoing_transition: 'Hard Cut (Clean editorial handoff preserving visual and audio continuity)',
    transition_type: 'Hard Cut',
    transition_timing: '0.0s clean cut (or 0.8s opening/closing fade)',
    visual_continuity: 'Preserves consistent character identity, wardrobe, lighting, props, and screen direction.',
    audio_continuity: 'Maintains continuous ambient sound bed, natural SFX, and smooth BGM phrasing.',
    previous_shot_id: null,
    next_shot_id: null,
    validated: true,
  };

  return [
    'SHOT TRANSITION & CONTINUITY',
    `- Incoming Transition: ${safe.incoming_transition}`,
    `- Outgoing Transition: ${safe.outgoing_transition}`,
    `- Transition Type: ${safe.transition_type}`,
    `- Transition Timing: ${safe.transition_timing}`,
    `- Visual Continuity: ${safe.visual_continuity}`,
    `- Audio Continuity: ${safe.audio_continuity}`,
  ].join('\n');
}

/**
 * Analyzes the entire chronological shot sequence before assigning transitions
 * and visual/audio continuity metadata to every shot.
 */
export function analyzeAndApplyShotSequenceTransitions(
  project: NovelProject,
  shots: ShotRecord[],
  scenes: SceneRecord[],
  options: { matchAdjacentFrames?: boolean } = {}
): ShotRecord[] {
  if (shots.length === 0) return [];
  const ordered = sortShotsChronologically(shots, scenes).map((s) => ({ ...s }));
  const sceneMap = new Map<string, SceneRecord>(scenes.map((sc) => [sc.scene_id, sc]));

  // Optional First/Last frame visual harmonization step before deriving cut descriptions
  if (options.matchAdjacentFrames) {
    for (let i = 0; i < ordered.length; i += 1) {
      const prev = i > 0 ? ordered[i - 1] : null;
      const currScene = sceneMap.get(ordered[i].scene_id);
      ordered[i] = harmonizeAdjacentShotFrames(project, prev, ordered[i], currScene);
    }
  }

  // Analyze pairwise cuts across the full sequence first
  const cuts: CutDescriptor[] = [];
  let prevCutType: TransitionType | null = null;
  for (let i = 0; i < ordered.length - 1; i += 1) {
    const prev = ordered[i];
    const curr = ordered[i + 1];
    const cut = decideCutBetweenShots(
      prev,
      sceneMap.get(prev.scene_id),
      curr,
      sceneMap.get(curr.scene_id),
      prevCutType
    );
    cuts.push(cut);
    prevCutType = cut.type;
  }

  // Assign structured Section 7 metadata to every shot
  for (let i = 0; i < ordered.length; i += 1) {
    const prev = i > 0 ? ordered[i - 1] : null;
    const curr = ordered[i];
    const next = i < ordered.length - 1 ? ordered[i + 1] : null;
    const prevCut = i > 0 ? cuts[i - 1] : null;
    const nextCut = i < ordered.length - 1 ? cuts[i] : null;
    const currScene = sceneMap.get(curr.scene_id);

    const isFirst = i === 0;
    const isLast = i === ordered.length - 1;

    const incomingTransition = isFirst
      ? `Fade In (Opening — emerges from black into ${
          currScene ? `${currScene.interior_or_exterior}. ${currScene.location} (${currScene.day_or_night})` : 'opening scene'
        }; no preceding shot)`
      : prevCut!.incomingLabel;

    const outgoingTransition = isLast
      ? 'Fade Out (Closing beat — slow fade to black while ambient sound & BGM resolve gently; no following shot)'
      : nextCut!.outgoingLabel;

    let primaryType: TransitionType = 'Hard Cut';
    if (isFirst && isLast) {
      primaryType = 'Fade In';
    } else if (isFirst) {
      primaryType = 'Fade In';
    } else if (isLast) {
      primaryType = 'Fade Out';
    } else if (nextCut && nextCut.type !== 'Hard Cut') {
      primaryType = nextCut.type;
    } else if (prevCut) {
      primaryType = prevCut.type;
    }

    const transitionTiming =
      isFirst && isLast
        ? '0.8s Fade In at head; 1.2s Fade Out at tail'
        : isFirst
        ? `0.8s Fade In at opening head; ${nextCut!.timing} at outgoing tail`
        : isLast
        ? `${prevCut!.timing} at incoming head; 1.2s Fade Out at closing tail`
        : `Incoming: ${prevCut!.timing} | Outgoing: ${nextCut!.timing}`;

    ordered[i] = {
      ...curr,
      transition_continuity: {
        incoming_transition: incomingTransition,
        outgoing_transition: outgoingTransition,
        transition_type: primaryType,
        transition_timing: transitionTiming,
        visual_continuity: buildVisualContinuityNote(
          project,
          prev,
          curr,
          next,
          currScene,
          prevCut,
          nextCut
        ),
        audio_continuity: buildAudioContinuityNote(prev, curr, next, prevCut, nextCut),
        previous_shot_id: prev ? prev.shot_id : null,
        next_shot_id: next ? next.shot_id : null,
        validated: true,
        continuity_warnings: [],
      },
    };
  }

  return ordered;
}

/**
 * Recomputes sequence metadata for explicitly changed shot IDs only.
 * All other shot records are returned byte-for-byte unchanged, including approved shots.
 */
export function applyShotSequenceTransitionsToTargets(
  project: NovelProject,
  shots: ShotRecord[],
  scenes: SceneRecord[],
  targetShotIds: Iterable<string>
): ShotRecord[] {
  const targets = new Set(targetShotIds);
  if (targets.size === 0) return shots;
  const analyzed = analyzeAndApplyShotSequenceTransitions(project, shots, scenes, {
    matchAdjacentFrames: true,
  });
  const analyzedById = new Map(analyzed.map((shot) => [shot.shot_id, shot]));
  return shots.map((shot) => {
    if (!targets.has(shot.shot_id)) return shot;
    const updated = analyzedById.get(shot.shot_id);
    return updated
      ? {
          ...shot,
          first_frame_prompt: updated.first_frame_prompt,
          last_frame_prompt: updated.last_frame_prompt,
          continuity_notes: updated.continuity_notes,
          transition_continuity: updated.transition_continuity,
        }
      : shot;
  });
}

/**
 * Validates every individual shot and adjacent shot pair across the entire sequence.
 */
export function validateShotSequenceContinuity(
  project: NovelProject,
  shots: ShotRecord[],
  scenes: SceneRecord[]
): SequenceContinuityValidationResult {
  const ordered = sortShotsChronologically(shots, scenes);
  const sceneMap = new Map<string, SceneRecord>(scenes.map((sc) => [sc.scene_id, sc]));
  const issues: SequenceContinuityIssue[] = [];
  const affected = new Set<string>();
  const historicalEra = isHistoricalProject(project);
  let issueCounter = 1;

  const pushIssue = (
    severity: 'CRITICAL' | 'MAJOR' | 'MINOR',
    shotId: string,
    neighborId: string | null,
    category: SequenceContinuityIssue['category'],
    message: string,
    autoRepairable = true
  ) => {
    affected.add(shotId);
    if (neighborId) affected.add(neighborId);
    issues.push({
      issue_id: `SEQ_ISS_${String(issueCounter++).padStart(3, '0')}`,
      severity,
      shot_id: shotId,
      neighbor_shot_id: neighborId,
      category,
      message,
      auto_repairable: autoRepairable,
    });
  };

  let consecutiveFlashyCount = 0;

  for (let i = 0; i < ordered.length; i += 1) {
    const shot = ordered[i];
    const rawPrev = i > 0 ? ordered[i - 1] : null;
    const rawNext = i < ordered.length - 1 ? ordered[i + 1] : null;
    const scene = sceneMap.get(shot.scene_id);
    const prevSceneForBoundary = rawPrev ? sceneMap.get(rawPrev.scene_id) : undefined;
    const nextSceneForBoundary = rawNext ? sceneMap.get(rawNext.scene_id) : undefined;
    const prev = rawPrev && prevSceneForBoundary?.source_chapter_id === scene?.source_chapter_id ? rawPrev : null;
    const next = rawNext && nextSceneForBoundary?.source_chapter_id === scene?.source_chapter_id ? rawNext : null;
    const tc = shot.transition_continuity;

    // 1. Frame prompt completeness check
    if (!shot.first_frame_prompt || shot.first_frame_prompt.trim().length < 25) {
      pushIssue(
        'CRITICAL',
        shot.shot_id,
        prev?.shot_id ?? null,
        'frame_continuity',
        `Shot ${shot.shot_id} First Frame prompt is empty or too incomplete for continuity matching.`,
        true
      );
    }
    if (!shot.last_frame_prompt || shot.last_frame_prompt.trim().length < 25) {
      pushIssue(
        'CRITICAL',
        shot.shot_id,
        next?.shot_id ?? null,
        'frame_continuity',
        `Shot ${shot.shot_id} Last Frame prompt is empty or too incomplete for outgoing handoff.`,
        true
      );
    }

    // 2. Era & World Rules check
    if (historicalEra) {
      const positiveText = `${shot.first_frame_prompt} ${shot.last_frame_prompt} ${shot.motion_prompt} ${shot.environment}`.toLowerCase();
      for (const term of MODERN_ANACHRONISM_TERMS) {
        if (positiveText.includes(term)) {
          pushIssue(
            'CRITICAL',
            shot.shot_id,
            prev?.shot_id ?? null,
            'era_contradiction',
            `Shot ${shot.shot_id} introduces anachronistic "${term}" conflicting with period Story Bible rules.`,
            true
          );
          break;
        }
      }
    }

    // 3. Wardrobe contradiction check
    const combinedFrames = `${shot.first_frame_prompt} ${shot.last_frame_prompt}`.toLowerCase();
    for (const conflictWear of WARDROBE_CONFLICT_TERMS) {
      if (combinedFrames.includes(conflictWear)) {
        pushIssue(
          'CRITICAL',
          shot.shot_id,
          prev?.shot_id ?? null,
          'identity_wardrobe',
          `Shot ${shot.shot_id} contains conflicting wardrobe ("${conflictWear}") inconsistent with approved Character Bible.`,
          true
        );
        break;
      }
    }

    // 4. Lighting / time-of-day vs Scene & Previous Shot
    if (scene) {
      const firstLower = shot.first_frame_prompt.toLowerCase();
      const lastLower = shot.last_frame_prompt.toLowerCase();
      const lightLower = shot.lighting.toLowerCase();
      if (scene.day_or_night === 'NIGHT' || scene.day_or_night === 'DUSK') {
        if (DAYLIGHT_CONFLICT_TERMS.some((t) => firstLower.includes(t) || lastLower.includes(t) || lightLower.includes(t))) {
          pushIssue(
            'CRITICAL',
            shot.shot_id,
            prev?.shot_id ?? null,
            'lighting_time',
            `Shot ${shot.shot_id} uses daylight/midday illumination inside a ${scene.day_or_night} scene (${scene.scene_id}).`,
            true
          );
        }
      } else if (scene.day_or_night === 'DAY') {
        const lightingLower = normalizeLower(shot.lighting);
        if (MIDNIGHT_CONFLICT_TERMS.some((t) => firstLower.includes(t) || lastLower.includes(t) || lightingLower.includes(t))) {
          pushIssue(
            'MAJOR',
            shot.shot_id,
            prev?.shot_id ?? null,
            'lighting_time',
            `Shot ${shot.shot_id} describes midnight darkroom lighting inside a DAY scene (${scene.scene_id}).`,
            true
          );
        }
      }
    }

    // 5. Adjacent pair continuity checks
    if (prev) {
      const prevScene = sceneMap.get(prev.scene_id);
      const sameScene = prevScene && scene && prevScene.scene_id === scene.scene_id;
      if (sameScene) {
        const prevLight = normalizeLower(prev.lighting);
        const currLight = normalizeLower(shot.lighting);
        if (
          (prevLight.includes('tungsten') || prevLight.includes('night') || prevLight.includes('safelight')) &&
          DAYLIGHT_CONFLICT_TERMS.some((t) => currLight.includes(t) || normalizeLower(shot.first_frame_prompt).includes(t))
        ) {
          pushIssue(
            'CRITICAL',
            shot.shot_id,
            prev.shot_id,
            'lighting_time',
            `Adjacent lighting continuity break between ${prev.shot_id} Last Frame and ${shot.shot_id} First Frame within ${scene?.scene_id}.`,
            true
          );
        }

        if (
          normalizeLower(shot.first_frame_prompt).includes('outer space') ||
          normalizeLower(shot.environment).includes('desert canyon')
        ) {
          pushIssue(
            'CRITICAL',
            shot.shot_id,
            prev.shot_id,
            'location_geography',
            `Location continuity mismatch between ${prev.shot_id} and ${shot.shot_id} inside ${scene?.scene_id}.`,
            true
          );
        }
      }
    }

    // 6. Section 7 metadata checks
    if (!tc) {
      pushIssue(
        'CRITICAL',
        shot.shot_id,
        prev?.shot_id ?? null,
        'section_7_incomplete',
        `Shot ${shot.shot_id} is missing Section 7 (Shot Transition & Continuity) metadata.`,
        true
      );
      continue;
    }

    const validTransitionTypes = new Set<string>([
      'Hard Cut',
      'Match Cut',
      'Match on Action',
      'Cross Dissolve',
      'Whip Pan',
      'J-Cut',
      'L-Cut',
      'Fade In',
      'Fade Out',
      'Audio Bridge',
    ]);

    if (!tc.transition_type || !validTransitionTypes.has(tc.transition_type.trim())) {
      pushIssue(
        'MAJOR',
        shot.shot_id,
        prev?.shot_id ?? null,
        'section_7_incomplete',
        `Shot ${shot.shot_id} Section 7 "Transition Type" (${tc.transition_type || 'empty'}) is invalid or missing.`,
        true
      );
    }

    const requiredTextFields: Array<[string, string]> = [
      ['Incoming Transition', tc.incoming_transition],
      ['Outgoing Transition', tc.outgoing_transition],
      ['Transition Timing', tc.transition_timing],
      ['Visual Continuity', tc.visual_continuity],
      ['Audio Continuity', tc.audio_continuity],
    ];

    for (const [label, val] of requiredTextFields) {
      if (!val || val.trim().length < 8) {
        pushIssue(
          'MAJOR',
          shot.shot_id,
          prev?.shot_id ?? null,
          'section_7_incomplete',
          `Shot ${shot.shot_id} Section 7 "${label}" is missing or too brief.`,
          true
        );
      }
    }

    // 7. Boundary links are scoped to the source Chapter, not the whole project.
    const prevScene = prev ? sceneMap.get(prev.scene_id) : undefined;
    const nextScene = next ? sceneMap.get(next.scene_id) : undefined;
    const chapterStart = !prev || prevScene?.source_chapter_id !== scene?.source_chapter_id;
    const chapterEnd = !next || nextScene?.source_chapter_id !== scene?.source_chapter_id;
    const chapterPrev = chapterStart ? null : prev;
    const chapterNext = chapterEnd ? null : next;

    if (chapterStart) {
      if (tc.previous_shot_id !== null || /from SHOT_/i.test(tc.incoming_transition)) {
        pushIssue('CRITICAL', shot.shot_id, null, 'boundary_link',
          `Opening shot ${shot.shot_id} of Chapter ${scene?.source_chapter_id || 'unknown'} must not reference a preceding shot.`, true);
      }
    } else if (tc.previous_shot_id !== chapterPrev!.shot_id) {
      pushIssue('MAJOR', shot.shot_id, chapterPrev!.shot_id, 'boundary_link',
        `Shot ${shot.shot_id} previous_shot_id (${tc.previous_shot_id}) does not match its Chapter neighbor ${chapterPrev!.shot_id}.`, true);
    }

    if (chapterEnd) {
      if (tc.next_shot_id !== null || /into SHOT_/i.test(tc.outgoing_transition)) {
        pushIssue('CRITICAL', shot.shot_id, null, 'boundary_link',
          `Closing shot ${shot.shot_id} of Chapter ${scene?.source_chapter_id || 'unknown'} must not reference a following shot.`, true);
      }
    } else if (tc.next_shot_id !== chapterNext!.shot_id) {
      pushIssue('MAJOR', shot.shot_id, chapterNext!.shot_id, 'boundary_link',
        `Shot ${shot.shot_id} next_shot_id (${tc.next_shot_id}) does not match its Chapter neighbor ${chapterNext!.shot_id}.`, true);
    }

    // 8. Stylized transition anti-spam check
    // 8. Stylized transition anti-spam check
    if (tc.transition_type === 'Whip Pan') {
      consecutiveFlashyCount += 1;
      if (consecutiveFlashyCount >= 3) {
        pushIssue(
          'MINOR',
          shot.shot_id,
          prev?.shot_id ?? null,
          'transition_logic',
          `Excessive consecutive Whip Pan transitions detected ending at ${shot.shot_id}; diversify with clean Hard Cut or Match on Action.`,
          true
        );
      }
    } else {
      consecutiveFlashyCount = 0;
    }

    if ((tc.transition_type === 'J-Cut' || tc.transition_type === 'L-Cut') && normalizeLower(tc.audio_continuity).length < 15) {
      pushIssue(
        'MINOR',
        shot.shot_id,
        prev?.shot_id ?? null,
        'audio_continuity',
        `Shot ${shot.shot_id} specifies ${tc.transition_type} without clear audio overlap guidance in Audio Continuity.`,
        true
      );
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    affectedShotIds: Array.from(affected),
  };
}

function stripConflictingTerms(text: string): string {
  let cleaned = text;
  const allConflicts = [
    ...MODERN_ANACHRONISM_TERMS,
    ...DAYLIGHT_CONFLICT_TERMS,
    ...MIDNIGHT_CONFLICT_TERMS,
    ...WARDROBE_CONFLICT_TERMS,
  ];
  for (const term of allConflicts) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(escaped, 'gi'), '');
  }
  return cleaned.replace(/\s{2,}/g, ' ').replace(/\s+,/g, ',').trim();
}

function repairShotWithSequenceContext(
  project: NovelProject,
  shot: ShotRecord,
  scene: SceneRecord | undefined,
  prev: ShotRecord | null,
  shotIssues: SequenceContinuityIssue[]
): ShotRecord {
  const repaired = { ...shot, updated_at: nowStamp() };
  const charAnchors = getCharacterAnchors(project, scene);
  const era = project.world.era_and_geography || 'Period Myanmar setting';
  const loc = scene?.location || project.world.locations[0]?.name || 'Yangon story location';
  const dayNight = scene?.day_or_night || 'NIGHT';
  const defaultLighting =
    dayNight === 'DAY'
      ? 'Natural overcast daylight balanced with soft interior fill'
      : 'Warm tungsten practical key light against cool monsoon night shadow';

  const hasLightingOrGeoIssue = shotIssues.some(
    (i) => i.category === 'lighting_time' || i.category === 'location_geography' || i.category === 'era_contradiction' || i.category === 'identity_wardrobe'
  );

  // Repair lighting & environment if conflicted
  if (hasLightingOrGeoIssue || !repaired.lighting.trim()) {
    const cleanLight = stripConflictingTerms(repaired.lighting);
    const conflictInLight =
      DAYLIGHT_CONFLICT_TERMS.some((t) => repaired.lighting.toLowerCase().includes(t)) &&
      (dayNight === 'NIGHT' || dayNight === 'DUSK');
    repaired.lighting =
      conflictInLight || cleanLight.length < 10
        ? prev && prev.scene_id === shot.scene_id && prev.lighting.trim()
          ? prev.lighting
          : defaultLighting
        : cleanLight;
  }

  if (!repaired.environment.trim() || shotIssues.some((i) => i.category === 'location_geography')) {
    repaired.environment = `${scene?.interior_or_exterior || 'INT'}. ${loc} (${dayNight})`;
  }

  const effStyle = resolveEffectiveVisualStyle(project.visualStyleConfig);
  const frameStyleClause = buildCompactFrameStyleClause(project.visualStyleConfig);
  const styleMarker = `[Visual Style: ${effStyle.animationTypeLabel} · ${effStyle.artStyleLabel}]`;
  const framePrefix =
    effStyle.animationTypeLabel === 'Auto' ? 'Story-adaptive' : effStyle.animationTypeLabel;

  // Repair first frame prompt cleanly while preserving valid framing details & active VisualStyleConfig
  const cleanedFirst = stripConflictingTerms(repaired.first_frame_prompt);
  if (cleanedFirst.length < 25 || hasLightingOrGeoIssue) {
    repaired.first_frame_prompt = `${framePrefix} opening frame (${era}), ${repaired.environment}, ${charAnchors}, ${repaired.shot_type || 'Medium Shot'}, ${repaired.camera_angle || 'Eye-level'}, ${repaired.lighting}, continuing seamlessly${prev ? ` from ${prev.shot_id}` : ''}, ${styleMarker} ${frameStyleClause}, no text.`;
  } else {
    const hasMarker =
      cleanedFirst.toLowerCase().includes('[visual style:') ||
      (effStyle.animationTypeLabel !== 'Auto' &&
        cleanedFirst.toLowerCase().includes(effStyle.animationTypeLabel.toLowerCase()));
    repaired.first_frame_prompt = hasMarker
      ? cleanedFirst
      : `${cleanedFirst.replace(/\.$/, '')}, ${styleMarker} ${frameStyleClause}.`;
  }

  // Repair last frame prompt cleanly while preserving active VisualStyleConfig
  const cleanedLast = stripConflictingTerms(repaired.last_frame_prompt);
  if (cleanedLast.length < 25 || hasLightingOrGeoIssue) {
    repaired.last_frame_prompt = `${framePrefix} closing frame (${era}), ${repaired.environment}, ${charAnchors}, holding beat after ${repaired.character_action || 'dramatic beat'}, ${repaired.lighting}, ${styleMarker} ${frameStyleClause}, no text.`;
  } else {
    const hasMarker =
      cleanedLast.toLowerCase().includes('[visual style:') ||
      (effStyle.animationTypeLabel !== 'Auto' &&
        cleanedLast.toLowerCase().includes(effStyle.animationTypeLabel.toLowerCase()));
    repaired.last_frame_prompt = hasMarker
      ? cleanedLast
      : `${cleanedLast.replace(/\.$/, '')}, ${styleMarker} ${frameStyleClause}.`;
  }

  repaired.continuity_notes = repaired.continuity_notes.trim() || charAnchors;

  return repaired;
}

/**
 * Automatically repairs affected shots, recalculates sequence-level Section 7 transitions,
 * and re-validates neighboring shots until passing or reaching maxPasses.
 */
export function autoCorrectAndRevalidateShotSequence(
  project: NovelProject,
  shots: ShotRecord[],
  scenes: SceneRecord[],
  options: { maxPasses?: number; unrecoverableShotIds?: Set<string> } = {}
): SequenceAutoRepairResult {
  const maxPasses = options.maxPasses ?? 3;
  const unrecoverable = options.unrecoverableShotIds ?? new Set<string>();
  const sceneMap = new Map<string, SceneRecord>(scenes.map((sc) => [sc.scene_id, sc]));
  const repairs: Array<{ shotId: string; reason: string }> = [];

  let working = analyzeAndApplyShotSequenceTransitions(project, shots, scenes, {
    matchAdjacentFrames: true,
  });

  let validation = validateShotSequenceContinuity(project, working, scenes);
  let passesExecuted = 0;

  while (!validation.valid && passesExecuted < maxPasses) {
    passesExecuted += 1;

    // Check if any affected shot is explicitly marked unrecoverable
    const blockedIssue = validation.issues.find((iss) => unrecoverable.has(iss.shot_id));
    if (blockedIssue) {
      working = working.map((sh) =>
        unrecoverable.has(sh.shot_id)
          ? {
              ...sh,
              transition_continuity: sh.transition_continuity
                ? {
                    ...sh.transition_continuity,
                    validated: false,
                    continuity_warnings: validation.issues
                      .filter((x) => x.shot_id === sh.shot_id)
                      .map((x) => x.message),
                  }
                : undefined,
            }
          : sh
      );
      return {
        passed: false,
        shots: working,
        passesExecuted,
        repairs,
        remainingIssues: validation.issues,
      };
    }

    const ordered = sortShotsChronologically(working, scenes);
    const issuesByShot = new Map<string, SequenceContinuityIssue[]>();
    for (const iss of validation.issues) {
      const list = issuesByShot.get(iss.shot_id) ?? [];
      list.push(iss);
      issuesByShot.set(iss.shot_id, list);
    }

    for (let i = 0; i < ordered.length; i += 1) {
      const shotIssues = issuesByShot.get(ordered[i].shot_id);
      if (!shotIssues || shotIssues.length === 0) continue;

      const prev = i > 0 ? ordered[i - 1] : null;
      ordered[i] = repairShotWithSequenceContext(
        project,
        ordered[i],
        sceneMap.get(ordered[i].scene_id),
        prev,
        shotIssues
      );

      repairs.push({
        shotId: ordered[i].shot_id,
        reason: shotIssues.map((x) => x.message).join(' | '),
      });
    }

    // Re-run sequence analysis across neighbors so adjoining links & visual bridges refresh accurately
    working = analyzeAndApplyShotSequenceTransitions(project, ordered, scenes, {
      matchAdjacentFrames: true,
    });
    validation = validateShotSequenceContinuity(project, working, scenes);
  }

  return {
    passed: validation.valid,
    shots: working,
    passesExecuted,
    repairs,
    remainingIssues: validation.issues,
  };
}

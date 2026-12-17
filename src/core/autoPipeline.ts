import {
  allocateId,
  canApproveArchitecture,
  nowIso,
  validateSelectedChapterForProcess02,
} from './studioEngine';
import {
  applyGeneratedStoryBlueprint,
  buildBlueprintFromProjectFields,
  generateBlueprintDraftWithCanonRepair,
  type BlueprintPayloadInput,
} from './blueprintEngine';
import { resolveApprovedBlueprintVersion } from './blueprintHash';
import {
  stampSceneCanonProvenance,
  stampShotCanonProvenance,
} from './canonContext';
import {
  applySingleChapterDraft,
  canGenerateSingleChapter,
  createEmptyMemoryUpdateProposal,
  markChapterGenerationInterruptedOrFailed,
  planChapterChunks,
  upsertChapterCinematicJobRecord,
  type SingleChapterDraftPayload,
} from './chapterGenerationEngine';
import { AiClientError, createMissingApiKeyError } from './ai/errors';
import { assertStoryInputQualityGate } from './ai/studioAiClient';
import {
  applyCinematicIntelligenceToScenesAndShots,
  buildCinematicIntelligenceFromProject,
  validateCinematicContinuity,
} from './cinematicIntelligence';
import type {
  AutomationIssueRecord,
  BlueprintSectionKey,
  CanonicalProcessStatus,
  ChapterChunkState,
  ChapterOutlineItem,
  ChatGptImportRecord,
  MyOwnStoryConfig,
  NotificationStageId,
  NotificationStatus,
  NovelProject,
  PartRecord,
  ProcessExecutionState,
  ProcessKind,
  ProductionCheckpoint,
  ProductionPauseRecord,
  SceneRecord,
  ShotRecord,
  StoryBible,
  StoryBlueprintRecord,
  StoryConceptState,
  StoryCreationMode,
  StoryIdeaItem,
  StoryInputForm,
  StoryInputProfile,
  VisualStyleConfig,
  WorldBible,
  WorkflowNotificationEvent,
} from './types';
import { isChatGptAnimationTypeId } from './chatgptAssistantPrompts';
import {
  applyVisualStyleToShotRecord,
  buildBuiltinAnimationReferenceBinding,
  buildCompactFrameStyleClause,
  normalizeVisualStyleConfig,
  resolveEffectiveVisualStyle,
} from './visualStyleConfig';

import {
  NOTIFICATION_STAGES,
  PROCESS_01_STAGES,
  PROCESS_02_STAGES,
  createDefaultAutomationRun,
  createDefaultProcessExecutionState,
  getStageDefinitionsForProcess,
  isValidProcessStatusTransition,
  mapCanonicalStatusToLegacyRunStatus,
  type NotificationStageDefinition,
} from './notificationStages';
import {
  analyzeAndApplyShotSequenceTransitions,
  autoCorrectAndRevalidateShotSequence,
  validateShotSequenceContinuity,
} from './shotTransitionEngine';
import { buildStudioProductionSnapshot } from './studioProductionMapper';
import {
  normalizeMyOwnStoryConfig,
  resolveAiAutoConfiguration,
  syncConfigToStoryInput,
} from './storyStudioConfig';
import {
  normalizeTwoStageProcessRecord,
  validateApprovedNovelSnapshotForProcess02,
} from './twoStageProcess';
import { formatShotThreeBoxes } from './shotPromptFormatter';
export {
  formatShotBox1FirstFrame,
  formatShotBox2LastFrame,
  formatShotBox3CompleteCinematic,
  formatShotThreeBoxes,
  type ThreeBoxShotOutput,
} from './shotPromptFormatter';

export {
  NOTIFICATION_STAGES,
  PROCESS_01_STAGES,
  PROCESS_02_STAGES,
  createDefaultAutomationRun,
  type NotificationStageDefinition,
};

// ============================================================================
// INTERNAL VALIDATION & AUTO-REPAIR RULES
// ============================================================================

export interface ValidationOutcome {
  valid: boolean;
  reasons: string[];
}


export function validateNovelPartForAutomation(part: PartRecord): ValidationOutcome {
  const reasons: string[] = [];
  if (!part.novel_text || part.novel_text.trim().length < 60) {
    reasons.push(`Part ${part.part_id} prose text is empty or incomplete.`);
  }
  if (!part.part_summary || part.part_summary.trim().length < 10) {
    reasons.push(`Part ${part.part_id} summary is missing.`);
  }
  if (!part.ending_state || part.ending_state.trim().length < 10) {
    reasons.push(`Part ${part.part_id} ending state is missing.`);
  }
  if (
    part.continuity_report.status === 'blocked_critical' ||
    part.continuity_report.issues.some((i) => i.severity === 'CRITICAL' && !i.resolved)
  ) {
    reasons.push(`Part ${part.part_id} has unresolved CRITICAL continuity conflict.`);
  }
  if ((part.quality_report.score ?? 0) < 70) {
    reasons.push(`Part ${part.part_id} quality score below threshold (${part.quality_report.score ?? 0}/100).`);
  }
  return { valid: reasons.length === 0, reasons };
}

export function validateSceneForAutomation(scene: SceneRecord, project?: NovelProject): ValidationOutcome {
  const reasons: string[] = [];
  if (!scene.scene_id?.trim()) reasons.push('Scene is missing its structural scene ID.');
  if (!scene.scene_title.trim()) reasons.push(`Scene ${scene.scene_id} is missing title.`);
  if (!scene.location.trim()) reasons.push(`Scene ${scene.scene_id} is missing location.`);
  if (!scene.action.trim() && !scene.scene_description.trim()) {
    reasons.push(`Scene ${scene.scene_id} is missing visual action or description.`);
  }
  if (!Array.isArray(scene.characters) || scene.characters.length === 0) {
    reasons.push(`Scene ${scene.scene_id} has no characters assigned.`);
  }
  if (project && project.characters.length > 0 && scene.character_ids?.length) {
    const knownCharacterIds = new Set(project.characters.map((character) => character.character_id));
    const unresolvedIds = scene.character_ids.filter((id) => !knownCharacterIds.has(id));
    if (unresolvedIds.length) reasons.push(`Scene ${scene.scene_id} references unknown Character ID(s): ${unresolvedIds.join(', ')}.`);
  }
  return { valid: reasons.length === 0, reasons };
}

function stateMarkers(value: string, kind: 'physical' | 'clothing' | 'emotion'): Set<string> {
  const markers = new Set<string>();
  // Remove explicit Burmese negation phrases before matching positive state vocabulary.
  // Burmese negation is commonly attached directly to the verb (မကြောက်, မငို)
  // or follows a state noun (ဒဏ်ရာမရှိ, သွေးမထွက်).
  const positiveStateText = value.replace(
    /(?:ဒဏ်ရာ\s*မရှိ(?:ဘူး)?|သွေး\s*မထွက်(?:ဘူး)?|စိတ်\s*မဆိုး(?:ဘူး)?|မ(?:ကြောက်(?:လန့်)?|ပျော်(?:ရွှင်)?|ငို(?:ကြွေး|ယို)?|ထိခိုက်|မော(?:ပန်း)?))(?:\s|[၊,။.!?]*)/gu,
    ' '
  );
  const patterns: Record<typeof kind, Array<[string, RegExp]>> = {
    physical: [
      ['injury', /injur|wound|bleed|blood|bruise|bruis|cut |lacerat|swollen|bandage|ဒဏ်ရာ|သွေး|ထိခိုက်|ဖူးရောင်|ပတ်တီး/i],
      ['fatigue', /tired|exhaust|fatigue|weary|weak|ပင်ပန်း|နွမ်းနယ်|အားနည်း|မော(?:ပန်း|ဟိုက်|နေ)/i],
    ],
    clothing: [
      ['wet', /wet|soak|damp|rain.?soaked|စိုစွတ်|ရေစို|စိုနေ/i],
      ['damaged', /torn|ripped|damaged|ragged|စုတ်ပြဲ|ပျက်စီး|စုတ်/i],
    ],
    emotion: [
      ['fear', /fear|afraid|terrifi|fright|scared|ကြောက်(?:လန့်)?|ထိတ်လန့်/i],
      ['anger', /angry|anger|furious|rage|ဒေါသ|စိတ်ဆိုး/i],
      ['sadness', /sad|grief|sorrow|mourn|ဝမ်းနည်း|ပူဆွေး/i],
      ['happiness', /happy|joy|delight|smil|ပျော်ရွှင်|ပျော်|ဝမ်းသာ/i],
      ['crying', /cry|weep|sob|ငို(?:ကြွေး|ယို)?/i],
      ['calm', /calm|peaceful|serene|တည်ငြိမ်|အေးဆေး/i],
      ['distress', /distress|panic|desperate|anxious|စိုးရိမ်|ထိတ်လန့်/i],
    ],
  };
  for (const [name, pattern] of patterns[kind]) if (pattern.test(positiveStateText)) markers.add(name);
  return markers;
}

function validateShotCharacterStateContinuity(project: NovelProject, shot: ShotRecord): string[] {
  const scene = project.scenes.find((item) => item.scene_id === shot.scene_id);
  if (!scene) return [];
  const chapterOrder = new Map(project.chapters.map((chapter) => [chapter.chapter_id, chapter.chapter_number]));
  const targetChapter = chapterOrder.get(scene.source_chapter_id);
  const targetOrder = [targetChapter ?? 0, scene.scene_number, shot.shot_number];
  const priorShots = project.shots.flatMap((candidate) => {
    if (candidate.shot_id === shot.shot_id) return [];
    const candidateScene = project.scenes.find((item) => item.scene_id === candidate.scene_id);
    if (!candidateScene) return [];
    const candidateChapter = chapterOrder.get(candidateScene.source_chapter_id);
    const candidateOrder = [candidateChapter ?? 0, candidateScene.scene_number, candidate.shot_number];
    const isEarlier = candidateOrder[0] < targetOrder[0] ||
      (candidateOrder[0] === targetOrder[0] && candidateOrder[1] < targetOrder[1]) ||
      (candidateOrder[0] === targetOrder[0] && candidateOrder[1] === targetOrder[1] && candidateOrder[2] < targetOrder[2]);
    if (!isEarlier) return [];
    const sameChapter = candidateScene.source_chapter_id === scene.source_chapter_id;
    if (!sameChapter && candidate.approval_status !== 'approved') return [];
    if (candidate.approval_status === 'rejected' || candidate.approval_status === 'needs_revision') return [];
    return [{ shot: candidate, order: candidateOrder }];
  }).sort((a, b) =>
    b.order[0] - a.order[0] || b.order[1] - a.order[1] || b.order[2] - a.order[2]
  );
  const previousShot = priorShots[0]?.shot;
  if (!previousShot) return [];
  const frames = project.cinematic_intelligence?.frame_states ?? [];
  const previousEnd = frames.find((frame) => frame.shot_id === previousShot.shot_id && frame.frame_role === 'end');
  const currentStart = frames.find((frame) => frame.shot_id === shot.shot_id && frame.frame_role === 'start');
  if (!previousEnd || !currentStart) return [];

  const targetCharacterIds = new Set(shot.character_ids ?? []);
  const reasons: string[] = [];
  for (const previousState of previousEnd.character_states) {
    if (targetCharacterIds.size && !targetCharacterIds.has(previousState.character_id)) continue;
    const currentState = currentStart.character_states.find((state) => state.character_id === previousState.character_id);
    if (!currentState) {
      reasons.push(`Character state continuity: ${previousState.character_id} has no target start-frame state despite appearing in the Shot character IDs.`);
      continue;
    }
    const changed: string[] = [];
    const checks = [
      { label: 'physical injury/fatigue', kind: 'physical' as const, before: previousState.physical_condition, after: currentState.physical_condition },
      { label: 'clothing wetness/damage', kind: 'clothing' as const, before: previousState.clothing, after: currentState.clothing },
      { label: 'emotional state', kind: 'emotion' as const, before: previousState.facial_expression, after: currentState.facial_expression },
    ];
    for (const check of checks) {
      const before = stateMarkers(check.before, check.kind);
      const after = stateMarkers(check.after, check.kind);
      const reset = [...before].some((marker) => !after.has(marker));
      const newState = [...after].some((marker) => !before.has(marker));
      const emotionChanged = check.kind === 'emotion' && before.size > 0 && after.size > 0 &&
        ![...before].some((marker) => after.has(marker));
      if (reset || newState || emotionChanged) changed.push(check.label);
    }
    const beats = (project.cinematic_intelligence?.action_beats ?? []).filter(
      (beat) => beat.shot_id === shot.shot_id && beat.character_id === previousState.character_id
    );
    const justification = [
      currentStart.justified_transition_note ?? '',
      ...beats.flatMap((beat) => [beat.action_description, beat.starting_state, beat.ending_state]),
    ].join(' ').trim();
    if (changed.length && justification.length < 16) {
      reasons.push(
        `Character state continuity: ${previousState.character_id} has unexplained ${changed.join(', ')} change from Shot ${previousShot.shot_id} to ${shot.shot_id}; preserve the previous state or provide a specific visible transition reason.`
      );
    }
  }
  return reasons;
}

function containsMyanmarScript(value: string): boolean {
  return /[\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF]/u.test(value);
}

function normalizeDialogueForQualityGate(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, ' ').trim();
}

function normalizeSpokenDialogueForComparison(value: string): string {
  return normalizeDialogueForQualityGate(
    value
      .replace(/ကျွန်ုပ်/gu, 'ငါ')
      .replace(/သင့်အား/gu, 'နင့်ကို')
      .replace(/သင့်ကို/gu, 'နင့်ကို')
      .replace(/ဖြစ်ပွားခဲ့သည်။?/gu, 'ဖြစ်သွားတယ်')
      .replace(/၎င်း၏/gu, 'သူ့ရဲ့')
  );
}

function stripNonVisualIdentityMetadata(prompt: string): string {
  return prompt
    .replace(/\[State:[^\]]*\]/giu, ' ')
    .replace(/\[APPROVED VOICE IDENTITY LOCK\][\s\S]*?\[\/APPROVED VOICE IDENTITY LOCK\]/giu, ' ')
    .replace(/\[APPROVED ENVIRONMENT IDENTITY LOCK\][\s\S]*?\[\/APPROVED ENVIRONMENT IDENTITY LOCK\]/giu, ' ')
    .replace(/\[CANONICAL CHARACTER IDENTITY LOCK[^\]]*\][\s\S]*$/iu, ' ');
}

function validateSceneDialoguePreservation(project: NovelProject, shot: ShotRecord): string[] {
  const scene = project.scenes.find((item) => item.scene_id === shot.scene_id);
  const sceneDialogue = (scene?.dialogue ?? []).filter((line) => line.line.trim().length > 0);
  if (!scene || sceneDialogue.length === 0) return [];
  const sceneShots = project.shots.filter((item) => item.scene_id === scene.scene_id);
  if (!sceneShots.some((item) => item.shot_id === shot.shot_id)) sceneShots.push(shot);
  const combined = sceneShots.map((item) => item.dialogue || '').join('\n');
  const normalizedCombined = normalizeSpokenDialogueForComparison(combined);
  const speakerIds = new Set(sceneShots.flatMap((item) => item.dialogue_character_ids ?? []));
  return sceneDialogue.flatMap((line) => {
    const normalizedLine = normalizeSpokenDialogueForComparison(line.line);
    const speaker = normalizeDialogueForQualityGate(line.character);
    const hasLine = normalizedLine.length > 0 && normalizedCombined.includes(normalizedLine);
    const normalizedVoiceDirection = normalizeDialogueForQualityGate(
      sceneShots.map((item) => item.voice_direction || '').join(' ')
    );
    const hasSpeaker = Boolean(line.character_id && (
      speakerIds.has(line.character_id) ||
      normalizedVoiceDirection.includes(normalizeDialogueForQualityGate(line.character_id))
    )) || (speaker.length > 0 && (
      normalizedCombined.includes(speaker) || normalizedVoiceDirection.includes(speaker)
    ));
    return hasLine && hasSpeaker ? [] : [
      `Scene dialogue preservation: Shot outputs for Scene ${scene.scene_id} do not preserve the spoken line and speaker "${line.character}".`,
    ];
  });
}

export function stripNonEnglishAtomicActionSequence(shot: ShotRecord, project: NovelProject): ShotRecord {
  const match = /\s*\|\s*Atomic Action Sequence:([\s\S]*)$/iu.exec(shot.motion_prompt ?? '');
  if (!match) return shot;
  const scene = project.scenes.find((item) => item.scene_id === shot.scene_id);
  const identityLabels = [
    ...project.characters.flatMap((character) => [character.character_name, character.localized_name_my ?? '']),
    ...(scene?.characters ?? []),
    ...(scene?.dialogue ?? []).map((line) => line.character),
  ].filter((label) => containsMyanmarScript(label));
  const sequenceText = identityLabels.reduce((text, label) => text.split(label).join(' '), match[1]);
  if (!containsMyanmarScript(sequenceText)) return shot;
  // Atomic beats remain in structured cinematic intelligence; Burmese prose is
  // not allowed to leak into the external visual motion prompt.
  return { ...shot, motion_prompt: shot.motion_prompt.slice(0, match.index).trim() };
}

function validateFlowAiEnglishVisualPrompts(shot: ShotRecord, project?: NovelProject): string[] {
  const scene = project?.scenes.find((item) => item.scene_id === shot.scene_id);
  // Burmese proper names are identity labels, not visual instructions. Keep the
  // language gate strict for the remaining prompt text.
  const identityLabels = [
    ...(project?.characters ?? []).flatMap((character) => [
      character.character_name,
      character.localized_name_my ?? '',
    ]),
    ...(scene?.characters ?? []),
    ...(scene?.dialogue ?? []).map((line) => line.character),
  ].filter((label) => containsMyanmarScript(label));
  const fields: Array<[string, string]> = [
    ['First Frame', shot.first_frame_prompt], ['Last Frame', shot.last_frame_prompt], ['Motion', shot.motion_prompt],
    ['Environment', shot.environment], ['Lighting', shot.lighting], ['Camera Angle', shot.camera_angle],
    ['Camera Movement', shot.camera_movement], ['Lens', shot.lens], ['Composition', shot.composition],
    ['Character Position', shot.character_position], ['Character Action', shot.character_action],
    ['Facial Expression', shot.facial_expression], ['Color Palette', shot.color_palette],
    ['Negative Prompt', shot.negative_prompt], ['Continuity Notes', shot.continuity_notes],
  ];
  return fields.flatMap(([label, prompt]) => {
    const visualText = identityLabels.reduce(
      (text, labelValue) => text.split(labelValue).join(' '),
      stripNonVisualIdentityMetadata(prompt ?? '')
    );
    if (containsMyanmarScript(visualText)) {
      return [`Flow AI English visual prompt: Shot ${shot.shot_id} ${label} prompt contains Burmese script; keep visual instructions in English.`];
    }
    return [];
  });
}

function validateBurmeseSpokenDialogue(project: NovelProject, shot: ShotRecord): string[] {
  const language = project.story_input.language?.trim().toLocaleLowerCase() ?? '';
  if (!/^(myanmar|burmese|မြန်မာ)(?:\b|$)/iu.test(language)) return [];
  const dialogue = shot.dialogue ?? '';
  if (!dialogue.trim()) return [];
  if (!containsMyanmarScript(dialogue)) {
    return [`Burmese spoken dialogue: Shot ${shot.shot_id} must retain spoken lines in natural Burmese script.`];
  }
  const stiffLiteraryPhrasing = /ကျွန်ုပ်|သင့်အား|ဖြစ်ပွားခဲ့သည်|၎င်း၏/u.test(dialogue);
  return stiffLiteraryPhrasing
    ? [`Burmese spoken dialogue: Shot ${shot.shot_id} contains stiff literary phrasing; use natural spoken Burmese.`]
    : [];
}

export function validateShotForAutomation(shot: ShotRecord, project?: NovelProject): ValidationOutcome {
  const blockingReasons: string[] = [];
  const softPassReasons: string[] = [];
  if (!shot.shot_id?.trim()) blockingReasons.push('Shot is missing its structural shot ID.');
  if (!shot.scene_id?.trim()) blockingReasons.push(`Shot ${shot.shot_id || '(unknown)'} is missing its structural scene ID.`);
  if (project) {
    if (!project.scenes.some((scene) => scene.scene_id === shot.scene_id)) {
      blockingReasons.push(`Shot ${shot.shot_id} references unknown Scene ID ${shot.scene_id}.`);
    }
    if (shot.character_ids?.length && project.characters.length) {
      const knownCharacterIds = new Set(project.characters.map((character) => character.character_id));
      const unresolvedIds = shot.character_ids.filter((id) => !knownCharacterIds.has(id));
      if (unresolvedIds.length) blockingReasons.push(`Shot ${shot.shot_id} references unknown Character ID(s): ${unresolvedIds.join(', ')}.`);
    }
    blockingReasons.push(...validateShotCharacterStateContinuity(project, shot));
    blockingReasons.push(...validateSceneDialoguePreservation(project, shot));
    softPassReasons.push(...validateBurmeseSpokenDialogue(project, shot));
  }
  softPassReasons.push(...validateFlowAiEnglishVisualPrompts(shot, project));
  const promptFields: Array<[string, string]> = [
    ['Box 1 (First Frame Prompt)', shot.first_frame_prompt],
    ['Box 2 (Last Frame Prompt)', shot.last_frame_prompt],
    ['Box 3 Motion Prompt', shot.motion_prompt],
  ];
  for (const [label, prompt] of promptFields) {
    if (!prompt?.trim()) {
      blockingReasons.push(`Shot ${shot.shot_id} ${label} is missing.`);
    } else if (prompt.trim().length < 20) {
      softPassReasons.push(`Shot ${shot.shot_id} ${label} is shorter than the recommended prompt length; retained for review.`);
    }
  }
  if (!shot.voice_direction.trim()) {
    blockingReasons.push(`Shot ${shot.shot_id} Voice Direction is missing.`);
  }
  if (!shot.shot_type.trim() || !shot.camera_angle.trim() || !shot.camera_movement.trim() || !shot.lens.trim()) {
    blockingReasons.push(`Shot ${shot.shot_id} Camera & Cinematography details are incomplete.`);
  }
  if (!shot.lighting.trim() || !shot.environment.trim()) {
    blockingReasons.push(`Shot ${shot.shot_id} Lighting & Environment details are incomplete.`);
  }
  if (!shot.sound_effects.trim() || !shot.ambient_sound.trim()) {
    blockingReasons.push(`Shot ${shot.shot_id} Sound Effects & Ambient Sound are incomplete.`);
  }
  if (!shot.background_music.trim()) {
    blockingReasons.push(`Shot ${shot.shot_id} Background Music is missing.`);
  }
  if (
    !shot.transition_continuity ||
    !shot.transition_continuity.incoming_transition.trim() ||
    !shot.transition_continuity.outgoing_transition.trim() ||
    !shot.transition_continuity.transition_type.trim() ||
    !shot.transition_continuity.transition_timing.trim() ||
    !shot.transition_continuity.visual_continuity.trim() ||
    !shot.transition_continuity.audio_continuity.trim()
  ) {
    blockingReasons.push(`Shot ${shot.shot_id} Section 7 (Shot Transition & Continuity) is incomplete.`);
  }
  if (!shot.negative_prompt.trim()) {
    blockingReasons.push(`Shot ${shot.shot_id} Negative Prompt is missing.`);
  }
  return {
    valid: blockingReasons.length === 0,
    reasons: [...blockingReasons, ...softPassReasons],
  };
}

/** Keep bounded sequence-audit findings attached to their Shots without blocking Process 02. */
export function carryForwardSequenceContinuityIssues<T extends ShotRecord>(
  shots: T[],
  issues: Array<{ shot_id: string; message: string }>
): T[] {
  const warningsByShot = new Map<string, string[]>();
  for (const issue of issues) {
    const warnings = warningsByShot.get(issue.shot_id) ?? [];
    warnings.push(issue.message);
    warningsByShot.set(issue.shot_id, warnings);
  }
  return shots.map((shot) => {
    const warnings = warningsByShot.get(shot.shot_id);
    if (!warnings?.length || !shot.transition_continuity) return shot;
    return {
      ...shot,
      transition_continuity: {
        ...shot.transition_continuity,
        continuity_warnings: [...new Set([
          ...(shot.transition_continuity.continuity_warnings ?? []),
          ...warnings,
        ])],
      },
    };
  });
}

/** Semantic/cinematic findings remain reviewable but are not technical pipeline blockers. */
export function carryForwardCinematicContinuityFindings<T extends {
  severity: 'CRITICAL' | 'MAJOR' | 'MINOR' | 'AMBIGUITY';
}>(findings: T[]): T[] {
  return findings.map((finding) => finding.severity === 'CRITICAL'
    ? { ...finding, severity: 'MAJOR' as const } as T
    : finding);
}

export function buildVisualContinuityDescriptor(project: NovelProject, scene?: SceneRecord): string {
  let activeChars = project.characters;

  if (scene) {
    if (scene.character_ids && scene.character_ids.length > 0) {
      const charactersById = new Map<string, typeof project.characters>();
      for (const character of project.characters) {
        const matches = charactersById.get(character.character_id) ?? [];
        matches.push(character);
        charactersById.set(character.character_id, matches);
      }
      activeChars = scene.character_ids.flatMap((characterId) => {
        const matches = charactersById.get(characterId) ?? [];
        return matches.length === 1 ? matches : [];
      });
    } else {
      const charactersByName = new Map<string, typeof project.characters>();
      for (const character of project.characters) {
        const matches = charactersByName.get(character.character_name) ?? [];
        matches.push(character);
        charactersByName.set(character.character_name, matches);
      }
      activeChars = scene.characters.flatMap((characterName) => {
        const matches = charactersByName.get(characterName) ?? [];
        return matches.length === 1 ? matches : [];
      });
    }
  }

  if (activeChars.length === 0) {
    return scene
      ? 'No verified scene character profile; preserve identity only from explicit scene and shot details'
      : 'Consistent Burmese lead character and period costume';
  }

  return activeChars
    .map((c) => `${c.character_name} (${c.identity.appearance}; wearing ${c.current_state.clothing})`)
    .join('; ');
}

export function ensureFramePromptCharacterContinuity(prompt: string, characterDescriptor: string): string {
  const descriptor = characterDescriptor.trim();
  if (
    !descriptor ||
    descriptor.startsWith('No verified scene character profile') ||
    prompt.toLowerCase().includes(descriptor.toLowerCase())
  ) {
    return prompt;
  }
  return `${prompt.trim()} Visual continuity: ${descriptor}.`;
}

function ensureFirstFramePrompt(project: NovelProject, shot: ShotRecord, scene?: SceneRecord): ShotRecord {
  const charDesc = buildVisualContinuityDescriptor(project, scene);
  const era = project.world.era_and_geography || 'Period Myanmar setting';
  const loc = shot.environment || scene?.location || 'Atmospheric Myanmar location';
  const frameStyleClause = buildCompactFrameStyleClause(project.visualStyleConfig);
  const base = shot.first_frame_prompt.trim();
  if (base.length >= 30 && base.includes(scene?.location || loc.slice(0, 8))) {
    const withCharacterContinuity = ensureFramePromptCharacterContinuity(base, charDesc);
    return applyVisualStyleToShotRecord(
      withCharacterContinuity === base
        ? shot
        : { ...shot, first_frame_prompt: withCharacterContinuity, updated_at: nowIso() },
      project,
      scene
    );
  }
  const enriched =
    base.length >= 20
      ? `${base} Visual continuity: ${charDesc}, ${era}, ${shot.lighting}.`
      : `Cinematic opening film frame (${era}), ${loc}, ${charDesc}, ${shot.shot_type}, ${shot.camera_angle}, ${shot.composition}, ${shot.lighting}, ${frameStyleClause}, no text.`;
  return applyVisualStyleToShotRecord(
    { ...shot, first_frame_prompt: enriched, updated_at: nowIso() },
    project,
    scene
  );
}

function ensureLastFramePrompt(project: NovelProject, shot: ShotRecord, scene?: SceneRecord): ShotRecord {
  const charDesc = buildVisualContinuityDescriptor(project, scene);
  const loc = shot.environment || scene?.location || 'Atmospheric Myanmar location';
  const frameStyleClause = buildCompactFrameStyleClause(project.visualStyleConfig);
  const base = shot.last_frame_prompt.trim();
  if (base.length >= 30) {
    const withCharacterContinuity = ensureFramePromptCharacterContinuity(base, charDesc);
    return applyVisualStyleToShotRecord(
      withCharacterContinuity === base
        ? shot
        : { ...shot, last_frame_prompt: withCharacterContinuity, updated_at: nowIso() },
      project,
      scene
    );
  }
  const enriched = `Cinematic closing film frame (preserving exact scene continuity at ${loc}), ${charDesc}, after ${shot.character_action || 'completing beat'}, expression: ${shot.facial_expression || 'focused emotion'}, ${shot.lighting}, ${frameStyleClause}, no text.`;
  return applyVisualStyleToShotRecord(
    { ...shot, last_frame_prompt: enriched, updated_at: nowIso() },
    project,
    scene
  );
}

function ensureBox3Fields(project: NovelProject, shot: ShotRecord, scene?: SceneRecord): ShotRecord {
  const charDesc = buildVisualContinuityDescriptor(project, scene);
  const loc = scene?.location || project.world.locations[0]?.name || 'Story location';
  const effVisual = resolveEffectiveVisualStyle(project.visualStyleConfig);
  const prepared: ShotRecord = {
    ...shot,
    motion_prompt:
      shot.motion_prompt.trim().length >= 20
        ? shot.motion_prompt.trim()
        : `0.0s-2.0s: ${shot.camera_movement || 'Slow cinematic push-in'} capturing ${shot.character_action || 'focused movement'} at ${loc}. 2.0s-4.0s: Character holds beat with ${shot.facial_expression || 'measured emotional tension'}.`,
    voice_direction: shot.voice_direction.trim() || 'Natural measured Burmese dramatic delivery',
    shot_type: shot.shot_type.trim() || 'Medium Shot (MS)',
    camera_angle: shot.camera_angle.trim() || 'Eye-level',
    camera_movement: shot.camera_movement.trim() || 'Slow dolly push-in',
    lens: shot.lens.trim() || '35mm anamorphic f/2.0',
    composition: shot.composition.trim() || 'Rule-of-thirds cinematic framing with foreground depth',
    lighting:
      shot.lighting.trim() ||
      effVisual.lightingPrompt ||
      'Warm practical tungsten key light contrasting cool ambient shadows',
    color_palette:
      shot.color_palette.trim() ||
      effVisual.colorPalettePrompt ||
      'Deep charcoal, warm amber #D4AF37, slate teal',
    environment: shot.environment.trim() || `${scene?.interior_or_exterior || 'INT'}. ${loc}`,
    sound_effects: shot.sound_effects.trim() || 'Subtle footsteps and tactile prop foley',
    ambient_sound: shot.ambient_sound.trim() || `${loc} quiet atmospheric room tone`,
    background_music: shot.background_music.trim() || 'Low atmospheric strings & subtle underscore',
    negative_prompt:
      shot.negative_prompt.trim() ||
      'blurry faces, extra fingers, distorted hands, modern anachronisms, text overlays, watermark',
    continuity_notes: shot.continuity_notes.trim() || charDesc,
    updated_at: nowIso(),
  };
  return applyVisualStyleToShotRecord(prepared, project, scene);
}

export function resolveStoryConceptFallback(
  project: NovelProject,
  selectedIdea?: StoryIdeaItem | null
): string {
  return (
    project.story_input.raw_idea.trim() ||
    project.input_profile?.initial_story_concept?.trim() ||
    selectedIdea?.core_premise?.trim() ||
    ''
  );
}

// ============================================================================
// AUTOMATED END-TO-END WORKFLOW ORCHESTRATOR (PAUSE / RESUME / CANCEL SAFE)
// ============================================================================

export type ProductionControlAction = 'none' | 'pause' | 'cancel';

export interface ProductionControlSignal {
  getRequestedAction: () => ProductionControlAction;
  subscribeInterrupt?: (listener: () => void) => () => void;
}

export interface SingleChapterStreamProgress {
  chunkIndex: number;
  totalChunks: number;
  textDelta?: string;
  accumulatedText: string;
  chunks: ChapterChunkState[];
}

export interface PipelineAiGenerators {
  generateStoryIdeas?: (
    project: NovelProject,
    hint?: string,
    batchIndex?: number
  ) => Promise<StoryIdeaItem[]> | StoryIdeaItem[];
  interpretStoryInput?: (
    input: StoryInputForm
  ) => Promise<StoryInputProfile> | StoryInputProfile;
  generateStoryConcept?: (
    project: NovelProject,
    selectedIdea?: StoryIdeaItem | null
  ) => Promise<StoryConceptState> | StoryConceptState;
  generateFullStoryBlueprint?: (
    project: NovelProject,
    notes?: string,
    repairFeedback?: string
  ) => Promise<BlueprintPayloadInput> | BlueprintPayloadInput;
  regenerateBlueprintSection?: <K extends BlueprintSectionKey>(
    project: NovelProject,
    sectionKey: K,
    instruction?: string
  ) => Promise<StoryBlueprintRecord[K]> | StoryBlueprintRecord[K];
  regenerateChapterOutline?: (
    project: NovelProject,
    chapterId: string,
    instruction?: string
  ) => Promise<ChapterOutlineItem> | ChapterOutlineItem;
  generateSingleChapterStreamed?: (
    project: NovelProject,
    chapterId: string,
    mode: 'generate' | 'revise' | 'rewrite' | 'regenerate',
    options?: {
      userInstruction?: string;
      existingChunks?: ChapterChunkState[];
      retryChunkIndex?: number;
      onChunkProgress?: (update: SingleChapterStreamProgress) => void | Promise<void>;
      onRetryWait?: (info: {
        chunkIndex: number;
        retryAfterMs: number;
        message: string;
        attempt: number;
      }) => void;
    }
  ) => Promise<SingleChapterDraftPayload> | SingleChapterDraftPayload;
  buildStoryArchitecture?: (
    project: NovelProject,
    notes?: string
  ) =>
    | Promise<{
        title: string;
        genre: string[];
        story_bible: Omit<StoryBible, 'status' | 'confirmed_facts' | 'approved_at'>;
        characters: NovelProject['characters'];
        world: Omit<WorldBible, 'status'>;
        chapter_outline: NovelProject['chapter_outline'];
        initial_plot_threads: Array<{
          thread_id: string;
          title: string;
          description: string;
          planned_resolution: string;
        }>;
      }>
    | {
        title: string;
        genre: string[];
        story_bible: Omit<StoryBible, 'status' | 'confirmed_facts' | 'approved_at'>;
        characters: NovelProject['characters'];
        world: Omit<WorldBible, 'status'>;
        chapter_outline: NovelProject['chapter_outline'];
        initial_plot_threads: Array<{
          thread_id: string;
          title: string;
          description: string;
          planned_resolution: string;
        }>;
      };
  generateNovelPartWithValidation?: (
    project: NovelProject,
    chapterId: string,
    partNumber: number,
    mode: 'generate' | 'revise' | 'rewrite',
    userInstruction?: string,
    existingPart?: PartRecord
  ) => Promise<{
    part_number: number;
    title: string;
    narrative_objective: string;
    estimated_length: string;
    novel_text: string;
    opening_state: string;
    ending_state: string;
    part_summary: string;
    continuity_report: PartRecord['continuity_report'];
    quality_report: PartRecord['quality_report'];
    memory_update_proposal: PartRecord['memory_update_proposal'];
  }> | {
    part_number: number;
    title: string;
    narrative_objective: string;
    estimated_length: string;
    novel_text: string;
    opening_state: string;
    ending_state: string;
    part_summary: string;
    continuity_report: PartRecord['continuity_report'];
    quality_report: PartRecord['quality_report'];
    memory_update_proposal: PartRecord['memory_update_proposal'];
  };
  convertChapterToScenes?: (
    project: NovelProject,
    chapterId: string
  ) => Promise<SceneRecord[]> | SceneRecord[];
  generateShotsForScene?: (
    project: NovelProject,
    scene: SceneRecord
  ) => Promise<ShotRecord[]> | ShotRecord[];
}

export interface AutomatedPipelineOptions {
  chapterId?: string | null;
  mode?: 'generate' | 'revise' | 'rewrite' | 'regenerate';
  userInstruction?: string;
  retryChunkIndex?: number;
  topicHint?: string;
  inputMode?: StoryCreationMode;
  selectedIdeaId?: string;
  storyInput?: Partial<StoryInputForm>;
  myOwnStoryConfig?: Partial<MyOwnStoryConfig>;
  visualStyleConfig?: Partial<VisualStyleConfig>;
  chatgptImport?: ChatGptImportRecord | null;
  stepDelayMs?: number;
  resumeFromCheckpoint?: boolean;
  controlSignal?: ProductionControlSignal;
  aiGenerators?: Partial<PipelineAiGenerators>;
  onStageExecute?: (stageId: NotificationStageId, itemKey?: string) => void;
  onProgress?: (
    event: WorkflowNotificationEvent,
    snapshot: NovelProject
  ) => Promise<void> | void;
  onChapterChunkProgress?: (update: SingleChapterStreamProgress) => void | Promise<void>;
  onRetryWait?: (info: {
    chunkIndex: number;
    retryAfterMs: number;
    message: string;
    attempt: number;
  }) => void;
  /** Optional fault-injection hook solely for unit testing repair & blocked/failed safety behavior. */
  faultInjector?: {
    corruptStage?: NotificationStageId;
    unrecoverable?: boolean;
  };
}

function resolveBlueprintVisualDirectionHandoff(project: NovelProject): string {
  const directions: string[] = [];
  const effective = resolveEffectiveVisualStyle(project.visualStyleConfig);
  if (effective.animationTypeLabel !== 'Auto') directions.push(`Medium: ${effective.animationTypeLabel} (${effective.animationTypePrompt})`);
  if (effective.artStyleLabel !== 'Auto') directions.push(`Art style: ${effective.artStyleLabel} (${effective.artStylePrompt})`);
  if (effective.animationStyleLabel !== 'Auto') directions.push(`Animation style: ${effective.animationStyleLabel} (${effective.motionGuidance})`);
  directions.push(...[
    effective.lightingPrompt ? `Lighting: ${effective.lightingPrompt}` : '',
    effective.colorPalettePrompt ? `Color palette: ${effective.colorPalettePrompt}` : '',
    effective.texturePrompt ? `Texture: ${effective.texturePrompt}` : '',
    effective.lineArtPrompt ? `Line art: ${effective.lineArtPrompt}` : '',
    effective.renderingPrompt ? `Rendering: ${effective.renderingPrompt}` : '',
    effective.customInstructions ?? '',
    effective.referenceStylePrompt ?? '',
  ].filter(Boolean));

  const confirmedImport = project.chatgpt_import?.confirmation_status === 'confirmed' ? project.chatgpt_import : null;
  if (confirmedImport) directions.push(
    confirmedImport.parsed_data.character_visual_direction,
    confirmedImport.parsed_data.environment_visual_direction,
    confirmedImport.parsed_data.custom_style_instructions,
    confirmedImport.edited_metadata.custom_style_instructions
  );

  const approvedBlueprint = resolveApprovedBlueprintVersion(project.story_blueprint);
  const blueprintInfo = (approvedBlueprint ?? project.story_blueprint)?.main_story_info as
    | (StoryBlueprintRecord['main_story_info'] & {
        art_visual_style?: string; visual_style?: string; art_style?: string; animation_style?: string;
      })
    | undefined;
  if (blueprintInfo) directions.push(
    blueprintInfo.art_visual_style ?? '',
    blueprintInfo.visual_style ?? '',
    blueprintInfo.art_style ?? '',
    blueprintInfo.animation_style ?? ''
  );
  return [...new Set(directions.map((value) => value.trim()).filter(Boolean))].join('\n');
}

function requireLiveGenerator<T>(liveGenerator: T | undefined, stageLabel?: string): T {
  if (liveGenerator) return liveGenerator;
  throw createMissingApiKeyError({
    message: `No active API key or live AI generator configured${stageLabel ? ` for ${stageLabel}` : ''}. Open API Manager to add or select an API key.`,
  });
}

function isAbortOrCancellationError(err: unknown): boolean {
  if (err instanceof AiClientError && err.code === 'REQUEST_ABORTED') return true;
  if (err instanceof Error) {
    if (err.name === 'AbortError') return true;
    const errWithCode = err as { code?: unknown };
    if (errWithCode.code === 'REQUEST_ABORTED') return true;
  }
  return false;
}

export interface AutomatedPipelineResult {
  project: NovelProject;
  completed: boolean;
  awaitingUserApproval?: boolean;
  awaitingBlueprintApproval?: boolean;
  paused?: boolean;
  cancelled?: boolean;
  checkpoint?: ProductionCheckpoint | null;
  blockedReason?: string;
}

const wait = (ms: number, controlSignal?: ProductionControlSignal): Promise<void> => {
  if (ms <= 0) return Promise.resolve();
  if (controlSignal && controlSignal.getRequestedAction() !== 'none') {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      resolve();
    };
    const timer = setTimeout(finish, ms);
    if (controlSignal?.subscribeInterrupt) {
      unsubscribe = controlSignal.subscribeInterrupt(finish);
      if (controlSignal.getRequestedAction() !== 'none') {
        finish();
      }
    }
  });
};

export interface CheckpointTrackingContext {
  currentStageId: NotificationStageId | null;
  currentShotNumber: number | null;
  currentShotId: string | null;
  currentTask: string;
  completedStageIds: NotificationStageId[];
  completedPartKeys: string[];
  completedScreenplayChapterIds: string[];
  completedShotSceneIds: string[];
  completedFirstFrameShotIds: string[];
  completedLastFrameShotIds: string[];
  completedMotionShotIds: string[];
  pausedAt?: string | null;
  cancelledAt?: string | null;
  selectedChapterId?: string | null;
  selectedChapterNumber?: number | null;
  selectedChapterTitle?: string | null;
}

export function buildProductionCheckpoint(
  project: NovelProject,
  ctx: CheckpointTrackingContext
): ProductionCheckpoint {
  const savedAt = nowIso();
  const stageDef = ctx.currentStageId
    ? NOTIFICATION_STAGES.find((s) => s.stage_id === ctx.currentStageId)
    : undefined;

  const completedDefs = ctx.completedStageIds
    .map((id) => NOTIFICATION_STAGES.find((s) => s.stage_id === id))
    .filter((d): d is NotificationStageDefinition => Boolean(d));
  const lastCompletedDef =
    completedDefs.length > 0 ? completedDefs[completedDefs.length - 1] : null;

  const snapshot = buildStudioProductionSnapshot(project.automation_run, project);
  const scopedScenes = ctx.selectedChapterId
    ? project.scenes.filter((sc) => sc.source_chapter_id === ctx.selectedChapterId)
    : project.scenes;
  const scopedSceneIdSet = new Set(scopedScenes.map((sc) => sc.scene_id));
  const scopedShots = ctx.selectedChapterId
    ? project.shots.filter((sh) => scopedSceneIdSet.has(sh.scene_id))
    : project.shots;

  const promptSnapshots = scopedShots.map((sh) => ({
    shot_id: sh.shot_id,
    shot_number: sh.shot_number,
    has_first_frame: Boolean(sh.first_frame_prompt?.trim()),
    has_last_frame: Boolean(sh.last_frame_prompt?.trim()),
    has_motion_prompt: Boolean(sh.motion_prompt?.trim()),
  }));

  const generatedPromptsCount = promptSnapshots.reduce(
    (sum, item) =>
      sum +
      (item.has_first_frame ? 1 : 0) +
      (item.has_last_frame ? 1 : 0) +
      (item.has_motion_prompt ? 1 : 0),
    0
  );

  return {
    checkpoint_id: allocateId(project, 'CHK'),
    saved_at: savedAt,
    paused_at: ctx.pausedAt ?? null,
    cancelled_at: ctx.cancelledAt ?? null,
    progress_percent: snapshot.progressPercent,
    current_stage_id: ctx.currentStageId,
    current_stage_number: stageDef?.stage_number ?? project.automation_run.current_stage_number ?? 1,
    current_stage_label: stageDef?.label ?? 'Production Pipeline',
    current_shot_number: ctx.currentShotNumber,
    current_shot_id: ctx.currentShotId,
    current_task: ctx.currentTask,
    last_completed_stage_id: lastCompletedDef?.stage_id ?? null,
    last_completed_stage_number: lastCompletedDef?.stage_number ?? 0,
    last_completed_stage_label: lastCompletedDef?.label ?? null,
    completed_stage_ids: [...ctx.completedStageIds],
    completed_part_keys: [...ctx.completedPartKeys],
    completed_screenplay_chapter_ids: [...ctx.completedScreenplayChapterIds],
    completed_shot_scene_ids: [...ctx.completedShotSceneIds],
    completed_first_frame_shot_ids: [...ctx.completedFirstFrameShotIds],
    completed_last_frame_shot_ids: [...ctx.completedLastFrameShotIds],
    completed_motion_shot_ids: [...ctx.completedMotionShotIds],
    chapters_count: project.chapters.length,
    scenes_count: scopedScenes.length,
    shots_count: scopedShots.length,
    generated_prompts_count: generatedPromptsCount,
    story_title: project.project.title,
    selected_chapter_id: ctx.selectedChapterId ?? null,
    selected_chapter_number: ctx.selectedChapterNumber ?? null,
    selected_chapter_title: ctx.selectedChapterTitle ?? null,
    prompt_snapshots: promptSnapshots,
  };
}

function computeProcessProgressPercent(
  kind: ProcessKind,
  completedStageIds: NotificationStageId[],
  status: CanonicalProcessStatus,
  activeStageId?: NotificationStageId | null
): number {
  if (status === 'COMPLETED' || status === 'AWAITING_USER_APPROVAL') return 100;
  const defs = getStageDefinitionsForProcess(kind);
  const completedCount = defs.filter((d) => completedStageIds.includes(d.stage_id)).length;
  const inProgressBoost =
    activeStageId && !completedStageIds.includes(activeStageId) && status === 'RUNNING' ? 0.45 : 0;
  return Math.min(99, Math.round(((completedCount + inProgressBoost) / defs.length) * 100));
}

function buildProcessCheckpoint(
  project: NovelProject,
  kind: ProcessKind,
  ctx: CheckpointTrackingContext,
  status: CanonicalProcessStatus
): ProductionCheckpoint {
  const base = buildProductionCheckpoint(project, ctx);
  const defs = getStageDefinitionsForProcess(kind);
  const stageDef = ctx.currentStageId ? defs.find((d) => d.stage_id === ctx.currentStageId) : undefined;
  const completedScopedDefs = ctx.completedStageIds
    .map((id) => defs.find((d) => d.stage_id === id))
    .filter((d): d is NotificationStageDefinition => Boolean(d));
  const lastCompletedDef =
    completedScopedDefs.length > 0 ? completedScopedDefs[completedScopedDefs.length - 1] : null;

  return {
    ...base,
    progress_percent: computeProcessProgressPercent(
      kind,
      ctx.completedStageIds,
      status,
      ctx.currentStageId
    ),
    current_stage_number: stageDef?.stage_number ?? base.current_stage_number,
    current_stage_label: stageDef?.label ?? base.current_stage_label,
    last_completed_stage_id: lastCompletedDef?.stage_id ?? null,
    last_completed_stage_number: lastCompletedDef?.stage_number ?? 0,
    last_completed_stage_label: lastCompletedDef?.label ?? null,
    completed_stage_ids: completedScopedDefs.map((d) => d.stage_id),
  };
}

function syncLegacyAutomationRunFromProcesses(
  project: NovelProject,
  activeKind: ProcessKind
): void {
  const arch = normalizeTwoStageProcessRecord(project.process_architecture, project);
  const p1 = arch.process_01_run ?? createDefaultProcessExecutionState('process_01');
  const p2 = arch.process_02_run ?? createDefaultProcessExecutionState('process_02');
  const activeRun = activeKind === 'process_01' ? p1 : p2;

  const mergedStages = NOTIFICATION_STAGES.map((def) => {
    const fromP1 = p1.stages.find((s) => s.stage_id === def.stage_id);
    const fromP2 = p2.stages.find((s) => s.stage_id === def.stage_id);
    return (
      fromP1 ??
      fromP2 ??
      project.automation_run.stages.find((s) => s.stage_id === def.stage_id) ??
      createDefaultAutomationRun().stages.find((s) => s.stage_id === def.stage_id)!
    );
  });

  project.automation_run = {
    ...project.automation_run,
    run_id: activeRun.run_id ?? project.automation_run.run_id,
    status: mapCanonicalStatusToLegacyRunStatus(activeRun.status),
    started_at: p1.started_at ?? activeRun.started_at ?? project.automation_run.started_at,
    completed_at: p2.status === 'COMPLETED' ? p2.completed_at : null,
    paused_at: activeRun.paused_at,
    resumed_at: activeRun.resumed_at,
    cancelled_at: activeRun.cancelled_at,
    current_stage_id: activeRun.current_stage_id,
    current_stage_number: activeRun.current_stage_number,
    current_shot_number: activeRun.current_shot_number,
    current_task: activeRun.current_task,
    last_completed_stage_id: activeRun.last_completed_stage_id,
    total_stages: NOTIFICATION_STAGES.length,
    stages: mergedStages,
    issues: [...p1.issues, ...p2.issues],
    auto_repairs_count: p1.auto_repairs_count + p2.auto_repairs_count,
    pause_history: activeRun.pause_history,
    production_checkpoint: activeRun.checkpoint,
  };
}

function appendProcessHistory(
  project: NovelProject,
  run: ProcessExecutionState,
  action: string,
  fromStatus: CanonicalProcessStatus,
  toStatus: CanonicalProcessStatus,
  stageId: NotificationStageId | null,
  message: string
): void {
  const prefix = run.process_kind === 'process_01' ? 'P1H' : 'P2H';
  run.execution_history = [
    ...(run.execution_history ?? []),
    {
      entry_id: allocateId(project, prefix),
      timestamp: nowIso(),
      run_id: run.run_id,
      action,
      from_status: fromStatus,
      to_status: toStatus,
      stage_id: stageId,
      message,
    },
  ];
}

export function pauseProcessRunInProject(
  project: NovelProject,
  processKind: ProcessKind,
  overrides?: Partial<CheckpointTrackingContext>
): NovelProject {
  const next = structuredClone(project);
  const ts = nowIso();
  const arch = normalizeTwoStageProcessRecord(next.process_architecture, next);
  const run =
    processKind === 'process_01'
      ? structuredClone(arch.process_01_run ?? createDefaultProcessExecutionState('process_01', ts))
      : structuredClone(arch.process_02_run ?? createDefaultProcessExecutionState('process_02', ts));

  if (run.status !== 'RUNNING') {
    throw new Error(
      `Cannot pause ${processKind === 'process_01' ? 'Process 01' : 'Process 02'} while status is ${run.status}.`
    );
  }
  if (!isValidProcessStatusTransition(run.status, 'PAUSED')) {
    throw new Error(`Invalid status transition from ${run.status} to PAUSED.`);
  }

  const prevCp = run.checkpoint;
  const completedStages = run.stages
    .filter((s) => s.status === 'completed')
    .map((s) => s.stage_id);
  const defaultStageId =
    processKind === 'process_01' ? 'analyzing_user_input' : 'converting_novel_into_screenplay';

  const currentStageId =
    overrides?.currentStageId ?? run.current_stage_id ?? prevCp?.current_stage_id ?? defaultStageId;
  const currentTask =
    overrides?.currentTask ?? run.current_task ?? prevCp?.current_task ?? 'Paused by user';
  const currentShotNumber =
    overrides?.currentShotNumber !== undefined
      ? overrides.currentShotNumber
      : run.current_shot_number ?? prevCp?.current_shot_number ?? null;
  const currentShotId =
    overrides?.currentShotId !== undefined
      ? overrides.currentShotId
      : prevCp?.current_shot_id ?? null;

  const fromStatus = run.status;
  run.status = 'PAUSED';
  run.paused_at = ts;
  run.current_stage_id = currentStageId;
  run.current_shot_number = currentShotNumber;
  run.current_task = currentTask;
  run.stages = run.stages.map((st) =>
    st.stage_id === currentStageId && st.status !== 'completed'
      ? { ...st, status: 'paused', detail: `Paused: ${currentTask}`, timestamp: ts }
      : st
  );

  const completedStageIds =
    overrides?.completedStageIds ?? prevCp?.completed_stage_ids ?? completedStages;
  const checkpoint = buildProcessCheckpoint(
    next,
    processKind,
    {
      currentStageId,
      currentShotNumber,
      currentShotId,
      currentTask,
      completedStageIds,
      completedPartKeys: overrides?.completedPartKeys ?? prevCp?.completed_part_keys ?? [],
      completedScreenplayChapterIds:
        overrides?.completedScreenplayChapterIds ?? prevCp?.completed_screenplay_chapter_ids ?? [],
      completedShotSceneIds:
        overrides?.completedShotSceneIds ?? prevCp?.completed_shot_scene_ids ?? [],
      completedFirstFrameShotIds:
        overrides?.completedFirstFrameShotIds ?? prevCp?.completed_first_frame_shot_ids ?? [],
      completedLastFrameShotIds:
        overrides?.completedLastFrameShotIds ?? prevCp?.completed_last_frame_shot_ids ?? [],
      completedMotionShotIds:
        overrides?.completedMotionShotIds ?? prevCp?.completed_motion_shot_ids ?? [],
      pausedAt: ts,
      cancelledAt: null,
      selectedChapterId:
        overrides?.selectedChapterId ?? run.selected_chapter_id ?? prevCp?.selected_chapter_id ?? null,
      selectedChapterNumber:
        overrides?.selectedChapterNumber ??
        run.selected_chapter_number ??
        prevCp?.selected_chapter_number ??
        null,
      selectedChapterTitle:
        overrides?.selectedChapterTitle ??
        run.selected_chapter_title ??
        prevCp?.selected_chapter_title ??
        null,
    },
    'PAUSED'
  );

  run.progress_percent = checkpoint.progress_percent;
  run.last_completed_stage_id = checkpoint.last_completed_stage_id;
  run.checkpoint = checkpoint;

  const pauseRecord: ProductionPauseRecord = {
    pause_id: allocateId(next, 'PAUSE'),
    paused_at: ts,
    resumed_at: null,
    progress_percent: checkpoint.progress_percent,
    stage_id: checkpoint.current_stage_id,
    stage_number: checkpoint.current_stage_number,
    current_shot_number: checkpoint.current_shot_number,
    current_task: checkpoint.current_task,
    checkpoint_id: checkpoint.checkpoint_id,
  };
  run.pause_history = [...(run.pause_history ?? []), pauseRecord];
  appendProcessHistory(
    next,
    run,
    'PAUSED',
    fromStatus,
    'PAUSED',
    currentStageId,
    `Paused at checkpoint ${checkpoint.checkpoint_id}: ${currentTask}`
  );

  next.process_architecture = {
    ...arch,
    last_synced_at: ts,
    ...(processKind === 'process_01' ? { process_01_run: run } : { process_02_run: run }),
  };
  syncLegacyAutomationRunFromProcesses(next, processKind);
  next.workflow.generation_status = 'interrupted';
  next.project.updated_at = ts;
  return next;
}

export function cancelProcessRunInProject(
  project: NovelProject,
  processKind: ProcessKind,
  overrides?: Partial<CheckpointTrackingContext>
): NovelProject {
  const next = structuredClone(project);
  const ts = nowIso();
  const arch = normalizeTwoStageProcessRecord(next.process_architecture, next);
  const run =
    processKind === 'process_01'
      ? structuredClone(arch.process_01_run ?? createDefaultProcessExecutionState('process_01', ts))
      : structuredClone(arch.process_02_run ?? createDefaultProcessExecutionState('process_02', ts));

  if (
    run.status !== 'RUNNING' &&
    run.status !== 'PAUSED' &&
    run.status !== 'AWAITING_USER_APPROVAL'
  ) {
    throw new Error(
      `Cannot cancel ${processKind === 'process_01' ? 'Process 01' : 'Process 02'} while status is ${run.status}.`
    );
  }
  if (!isValidProcessStatusTransition(run.status, 'CANCELLED')) {
    throw new Error(`Invalid status transition from ${run.status} to CANCELLED.`);
  }

  const prevCp = run.checkpoint;
  const completedStages = run.stages
    .filter((s) => s.status === 'completed')
    .map((s) => s.stage_id);

  const currentStageId =
    overrides?.currentStageId ?? run.current_stage_id ?? prevCp?.current_stage_id ?? null;
  const currentTask =
    overrides?.currentTask ?? 'Cancelled safely by user — completed results preserved';
  const currentShotNumber =
    overrides?.currentShotNumber !== undefined
      ? overrides.currentShotNumber
      : run.current_shot_number ?? prevCp?.current_shot_number ?? null;
  const currentShotId =
    overrides?.currentShotId !== undefined
      ? overrides.currentShotId
      : prevCp?.current_shot_id ?? null;

  const fromStatus = run.status;
  run.status = 'CANCELLED';
  run.cancelled_at = ts;
  run.completed_at = ts;
  run.current_task = currentTask;
  run.stages = run.stages.map((st) =>
    st.stage_id === currentStageId && st.status !== 'completed'
      ? { ...st, status: 'cancelled', detail: currentTask, timestamp: ts }
      : st
  );

  const checkpoint = buildProcessCheckpoint(
    next,
    processKind,
    {
      currentStageId,
      currentShotNumber,
      currentShotId,
      currentTask,
      completedStageIds:
        overrides?.completedStageIds ?? prevCp?.completed_stage_ids ?? completedStages,
      completedPartKeys: overrides?.completedPartKeys ?? prevCp?.completed_part_keys ?? [],
      completedScreenplayChapterIds:
        overrides?.completedScreenplayChapterIds ?? prevCp?.completed_screenplay_chapter_ids ?? [],
      completedShotSceneIds:
        overrides?.completedShotSceneIds ?? prevCp?.completed_shot_scene_ids ?? [],
      completedFirstFrameShotIds:
        overrides?.completedFirstFrameShotIds ?? prevCp?.completed_first_frame_shot_ids ?? [],
      completedLastFrameShotIds:
        overrides?.completedLastFrameShotIds ?? prevCp?.completed_last_frame_shot_ids ?? [],
      completedMotionShotIds:
        overrides?.completedMotionShotIds ?? prevCp?.completed_motion_shot_ids ?? [],
      pausedAt: run.paused_at ?? prevCp?.paused_at ?? null,
      cancelledAt: ts,
      selectedChapterId:
        overrides?.selectedChapterId ?? run.selected_chapter_id ?? prevCp?.selected_chapter_id ?? null,
      selectedChapterNumber:
        overrides?.selectedChapterNumber ??
        run.selected_chapter_number ??
        prevCp?.selected_chapter_number ??
        null,
      selectedChapterTitle:
        overrides?.selectedChapterTitle ??
        run.selected_chapter_title ??
        prevCp?.selected_chapter_title ??
        null,
    },
    'CANCELLED'
  );

  run.last_completed_stage_id = checkpoint.last_completed_stage_id;
  run.checkpoint = checkpoint;
  appendProcessHistory(
    next,
    run,
    'CANCELLED',
    fromStatus,
    'CANCELLED',
    currentStageId,
    currentTask
  );

  next.process_architecture = {
    ...arch,
    last_synced_at: ts,
    ...(processKind === 'process_01' ? { process_01_run: run } : { process_02_run: run }),
  };
  syncLegacyAutomationRunFromProcesses(next, processKind);
  next.workflow.generation_status = 'idle';
  next.active_job = null;
  next.project.updated_at = ts;
  return next;
}

export function pauseAutomationRunInProject(
  project: NovelProject,
  overrides?: Partial<CheckpointTrackingContext>
): NovelProject {
  const arch = normalizeTwoStageProcessRecord(project.process_architecture, project);
  const p2Status = arch.process_02_run?.status;
  const p1Status = arch.process_01_run?.status;
  if (p2Status === 'RUNNING') {
    return pauseProcessRunInProject(project, 'process_02', overrides);
  }
  if (p1Status === 'RUNNING') {
    return pauseProcessRunInProject(project, 'process_01', overrides);
  }
  // Legacy direct test fallback when automation_run was seeded without process_0X_run
  const next = structuredClone(project);
  const ts = nowIso();
  const prevCp = next.automation_run.production_checkpoint;
  const completedStages = next.automation_run.stages
    .filter((s) => s.status === 'completed')
    .map((s) => s.stage_id);
  const currentStageId =
    overrides?.currentStageId ??
    next.automation_run.current_stage_id ??
    prevCp?.current_stage_id ??
    'analyzing_user_input';
  const currentTask =
    overrides?.currentTask ??
    next.automation_run.current_task ??
    prevCp?.current_task ??
    'Paused during automated production';
  next.automation_run.status = 'paused';
  next.automation_run.paused_at = ts;
  next.automation_run.current_stage_id = currentStageId;
  next.automation_run.current_task = currentTask;
  next.automation_run.production_checkpoint = buildProductionCheckpoint(next, {
    currentStageId,
    currentShotNumber: overrides?.currentShotNumber ?? null,
    currentShotId: overrides?.currentShotId ?? null,
    currentTask,
    completedStageIds: overrides?.completedStageIds ?? completedStages,
    completedPartKeys: overrides?.completedPartKeys ?? prevCp?.completed_part_keys ?? [],
    completedScreenplayChapterIds:
      overrides?.completedScreenplayChapterIds ?? prevCp?.completed_screenplay_chapter_ids ?? [],
    completedShotSceneIds:
      overrides?.completedShotSceneIds ?? prevCp?.completed_shot_scene_ids ?? [],
    completedFirstFrameShotIds:
      overrides?.completedFirstFrameShotIds ?? prevCp?.completed_first_frame_shot_ids ?? [],
    completedLastFrameShotIds:
      overrides?.completedLastFrameShotIds ?? prevCp?.completed_last_frame_shot_ids ?? [],
    completedMotionShotIds:
      overrides?.completedMotionShotIds ?? prevCp?.completed_motion_shot_ids ?? [],
    pausedAt: ts,
    cancelledAt: null,
  });
  return next;
}

export function cancelAutomationRunInProject(
  project: NovelProject,
  overrides?: Partial<CheckpointTrackingContext>
): NovelProject {
  const arch = normalizeTwoStageProcessRecord(project.process_architecture, project);
  const p2Status = arch.process_02_run?.status;
  const p1Status = arch.process_01_run?.status;
  if (p2Status === 'RUNNING' || p2Status === 'PAUSED') {
    return cancelProcessRunInProject(project, 'process_02', overrides);
  }
  if (p1Status === 'RUNNING' || p1Status === 'PAUSED' || p1Status === 'AWAITING_USER_APPROVAL') {
    return cancelProcessRunInProject(project, 'process_01', overrides);
  }
  const next = structuredClone(project);
  const ts = nowIso();
  next.automation_run.status = 'cancelled';
  next.automation_run.cancelled_at = ts;
  next.automation_run.completed_at = ts;
  return next;
}

// ============================================================================
// PROCESS 01 — NOVEL CREATION PIPELINE (STAGES 1–6 ONLY, STOPS FOR APPROVAL)
// ============================================================================

export async function runNovelCreationPipeline(
  initialProject: NovelProject,
  options: AutomatedPipelineOptions = {}
): Promise<AutomatedPipelineResult> {
  const stepDelayMs = options.stepDelayMs ?? 0;
  const subStepDelayMs = stepDelayMs > 0 ? Math.max(30, Math.round(stepDelayMs / 3)) : 0;
  let project: NovelProject = structuredClone(initialProject);
  const arch0 = normalizeTwoStageProcessRecord(project.process_architecture, project);
  let p1Run: ProcessExecutionState = structuredClone(
    arch0.process_01_run ?? createDefaultProcessExecutionState('process_01')
  );
  const isResuming = Boolean(options.resumeFromCheckpoint);

  if (p1Run.status === 'RUNNING') {
    throw new Error('Process 01 — Novel Creation is already running.');
  }

  if (isResuming) {
    if (p1Run.status === 'CANCELLED') {
      throw new Error('Cancelled Process 01 runs cannot be resumed. Start a fresh run instead.');
    }
    if (p1Run.status === 'AWAITING_USER_APPROVAL') {
      return {
        project,
        completed: false,
        awaitingUserApproval: true,
        paused: false,
        cancelled: false,
        checkpoint: p1Run.checkpoint ?? null,
      };
    }
    if (p1Run.status === 'COMPLETED') {
      return {
        project,
        completed: true,
        paused: false,
        cancelled: false,
        checkpoint: p1Run.checkpoint ?? null,
      };
    }
    if (!p1Run.checkpoint) {
      throw new Error('Cannot resume Process 01 without a saved checkpoint.');
    }
  }

  const fromStatus = p1Run.status;
  if (!isValidProcessStatusTransition(fromStatus, 'RUNNING')) {
    throw new Error(`Invalid Process 01 state transition from ${fromStatus} to RUNNING.`);
  }

  const existingCp = isResuming ? p1Run.checkpoint ?? null : null;
  const runId =
    isResuming && p1Run.run_id ? p1Run.run_id : `P1_${Date.now().toString().slice(-6)}`;
  const startedAt = isResuming && p1Run.started_at ? p1Run.started_at : nowIso();
  const resumeTimestamp = nowIso();

  project.configuration = {
    ...project.configuration,
    approval_mode: 'automated',
    auto_continue: true,
  };

  if (isResuming) {
    const updatedPauseHistory = [...(p1Run.pause_history ?? [])];
    for (let i = updatedPauseHistory.length - 1; i >= 0; i -= 1) {
      if (!updatedPauseHistory[i].resumed_at) {
        updatedPauseHistory[i] = { ...updatedPauseHistory[i], resumed_at: resumeTimestamp };
        break;
      }
    }
    p1Run = {
      ...p1Run,
      run_id: runId,
      status: 'RUNNING',
      started_at: startedAt,
      completed_at: null,
      resumed_at: resumeTimestamp,
      cancelled_at: null,
      error_message: null,
      pause_history: updatedPauseHistory,
      stages: p1Run.stages.map((st) =>
        st.status === 'paused' || st.status === 'cancelled' || st.status === 'failed'
          ? { ...st, status: 'processing' }
          : st
      ),
    };
    appendProcessHistory(
      project,
      p1Run,
      'RESUMED',
      fromStatus,
      'RUNNING',
      p1Run.current_stage_id,
      `Resumed Process 01 from checkpoint ${existingCp?.checkpoint_id ?? 'latest'}`
    );
  } else {
    p1Run = {
      ...createDefaultProcessExecutionState('process_01', startedAt),
      run_id: runId,
      status: 'RUNNING',
      started_at: startedAt,
      current_stage_id: 'analyzing_user_input',
      current_stage_number: 1,
      current_task: 'Initializing Process 01 — Novel Creation pipeline',
    };
    appendProcessHistory(
      project,
      p1Run,
      'STARTED',
      fromStatus,
      'RUNNING',
      'analyzing_user_input',
      'Started Process 01 — Novel Creation pipeline'
    );
    project.process_architecture = {
      ...arch0,
      process_01_status: 'in_progress',
      process_01_approved_at: null,
      // Explicitly keep Process 02 state & snapshot completely isolated!
      process_01_run: p1Run,
    };
  }

  const persistP1RunToProject = () => {
    const wordsCount = project.chapters.reduce(
      (sum, ch) =>
        sum +
        ch.parts.reduce((ps, p) => ps + p.novel_text.trim().split(/\s+/).filter(Boolean).length, 0),
      0
    );
    p1Run.intermediate_results = {
      chapters_count: project.chapters.length,
      parts_count: project.chapters.reduce((sum, ch) => sum + ch.parts.length, 0),
      words_count: wordsCount,
      story_bible_facts_count: project.story_memory.permanent_facts.length,
      cinematic_environments_count: project.cinematic_intelligence?.environments.length ?? 0,
      cinematic_beats_count: project.cinematic_intelligence?.action_beats.length ?? 0,
      continuity_findings_count: project.cinematic_intelligence?.continuity_findings.length ?? 0,
    };
    const latestArch = normalizeTwoStageProcessRecord(project.process_architecture, project);
    project.process_architecture = {
      ...latestArch,
      last_synced_at: nowIso(),
      process_01_run: p1Run,
    };
    syncLegacyAutomationRunFromProcesses(project, 'process_01');
  };

  persistP1RunToProject();

  const completedStages = new Set<NotificationStageId>(
    isResuming
      ? [
          ...(existingCp?.completed_stage_ids ?? []),
          ...p1Run.stages.filter((s) => s.status === 'completed').map((s) => s.stage_id),
        ]
      : []
  );

  const completedPartKeys = new Set<string>(
    isResuming ? existingCp?.completed_part_keys ?? [] : []
  );
  if (isResuming) {
    for (const ch of project.chapters) {
      for (const pt of ch.parts) {
        completedPartKeys.add(`${ch.chapter_id}:${pt.part_number}`);
      }
    }
  }

  const trackingCtx: CheckpointTrackingContext = {
    currentStageId: p1Run.current_stage_id ?? 'analyzing_user_input',
    currentShotNumber: null,
    currentShotId: null,
    currentTask: existingCp?.current_task ?? 'Initializing Process 01...',
    completedStageIds: Array.from(completedStages),
    completedPartKeys: Array.from(completedPartKeys),
    completedScreenplayChapterIds: [],
    completedShotSceneIds: [],
    completedFirstFrameShotIds: [],
    completedLastFrameShotIds: [],
    completedMotionShotIds: [],
  };

  const syncTrackingArrays = () => {
    trackingCtx.completedStageIds = Array.from(completedStages);
    trackingCtx.completedPartKeys = Array.from(completedPartKeys);
  };

  if (!isResuming && options.inputMode) {
    project.story_creation_mode = options.inputMode;
  }

  if (!isResuming && options.chatgptImport) {
    project.chatgpt_import = options.chatgptImport;
  }

  if (!isResuming && options.storyInput) {
    project.story_input = {
      ...project.story_input,
      ...options.storyInput,
    };
  }

  if (!isResuming && options.visualStyleConfig) {
    project.visualStyleConfig = normalizeVisualStyleConfig({
      ...project.visualStyleConfig,
      ...options.visualStyleConfig,
      visualRefinement: {
        ...normalizeVisualStyleConfig(project.visualStyleConfig).visualRefinement,
        ...(options.visualStyleConfig.visualRefinement ?? {}),
      },
      customStyleValues: {
        ...normalizeVisualStyleConfig(project.visualStyleConfig).customStyleValues,
        ...(options.visualStyleConfig.customStyleValues ?? {}),
      },
      continuitySettings: {
        ...normalizeVisualStyleConfig(project.visualStyleConfig).continuitySettings,
        ...(options.visualStyleConfig.continuitySettings ?? {}),
      },
      updated_at: nowIso(),
    });
  } else {
    project.visualStyleConfig = normalizeVisualStyleConfig(project.visualStyleConfig);
  }

  const lockedChatGptAnimType =
    project.story_creation_mode === 'chatgpt_assistant'
      ? isChatGptAnimationTypeId(project.chatgpt_assistant_animation_type)
        ? project.chatgpt_assistant_animation_type
        : isChatGptAnimationTypeId(project.chatgpt_import?.selected_animation_type)
        ? project.chatgpt_import!.selected_animation_type!
        : null
      : null;

  if (lockedChatGptAnimType) {
    project.chatgpt_assistant_animation_type = lockedChatGptAnimType;
    if (project.visualStyleConfig.animationType !== lockedChatGptAnimType) {
      project.visualStyleConfig = normalizeVisualStyleConfig({
        ...project.visualStyleConfig,
        animationType: lockedChatGptAnimType,
        activeAnimationReference: buildBuiltinAnimationReferenceBinding(lockedChatGptAnimType),
      });
    }
  }

  if (!isResuming && (options.myOwnStoryConfig || options.inputMode === 'manual_story')) {
    const normalizedCfg = normalizeMyOwnStoryConfig(
      options.myOwnStoryConfig ?? project.my_own_story_config,
      project.story_input
    );
    const resolvedCfg = resolveAiAutoConfiguration(normalizedCfg, project.story_input);
    project.my_own_story_config = resolvedCfg;
    project.story_input = syncConfigToStoryInput(resolvedCfg, project.story_input);
  }

  const recordIssue = (
    stageId: NotificationStageId,
    severity: 'CRITICAL' | 'MAJOR' | 'MINOR',
    message: string,
    repaired: boolean
  ) => {
    const issue: AutomationIssueRecord = {
      issue_id: allocateId(project, 'ISSUE'),
      stage_id: stageId,
      severity,
      message,
      repaired,
      recorded_at: nowIso(),
    };
    p1Run.issues.push(issue);
    if (repaired) {
      p1Run.auto_repairs_count += 1;
    }
  };

  const emitStage = async (
    stageId: NotificationStageId,
    status: NotificationStatus,
    detail: string,
    meta?: { task?: string }
  ) => {
    const def = PROCESS_01_STAGES.find((s) => s.stage_id === stageId)!;
    const ts = nowIso();
    const taskLabel = meta?.task ?? detail;

    trackingCtx.currentStageId = stageId;
    trackingCtx.currentTask = taskLabel;
    if (status === 'completed') {
      completedStages.add(stageId);
      p1Run.last_completed_stage_id = stageId;
    }
    syncTrackingArrays();

    const event: WorkflowNotificationEvent = {
      id: `${runId}_S${String(def.stage_number).padStart(2, '0')}_${status}`,
      stage_id: stageId,
      stage_number: def.stage_number,
      label: def.label,
      status,
      detail,
      timestamp: ts,
      acknowledged: false,
    };

    p1Run.current_stage_id = stageId;
    p1Run.current_stage_number = def.stage_number;
    p1Run.current_task = taskLabel;
    p1Run.stages = p1Run.stages.map((st) =>
      st.stage_id === stageId ? { ...st, status, detail, timestamp: ts } : st
    );

    if (status === 'failed' || status === 'blocked') {
      p1Run.status = 'ERROR';
      p1Run.error_message = detail;
    }

    p1Run.progress_percent = computeProcessProgressPercent(
      'process_01',
      trackingCtx.completedStageIds,
      p1Run.status,
      stageId
    );

    if (status === 'completed' || status === 'processing') {
      p1Run.checkpoint = buildProcessCheckpoint(project, 'process_01', trackingCtx, p1Run.status);
    }

    persistP1RunToProject();

    const existingIdx = project.workflow_activity.findIndex((item) => item.stage_id === stageId);
    if (existingIdx >= 0) {
      project.workflow_activity[existingIdx] = event;
    } else {
      project.workflow_activity.push(event);
    }

    project.project.updated_at = ts;
    if (options.onProgress) {
      await options.onProgress(event, structuredClone(project));
    }
  };

  const checkControlInterrupt = async (
    stageId: NotificationStageId,
    currentTask: string
  ): Promise<AutomatedPipelineResult | null> => {
    const requested = options.controlSignal?.getRequestedAction() ?? 'none';
    if (requested === 'none') return null;

    syncTrackingArrays();
    trackingCtx.currentStageId = stageId;
    trackingCtx.currentTask = currentTask;
    const def = PROCESS_01_STAGES.find((s) => s.stage_id === stageId)!;

    if (requested === 'cancel') {
      project = cancelProcessRunInProject(project, 'process_01', trackingCtx);
      const cancelEvent: WorkflowNotificationEvent = {
        id: `${runId}_S${String(def.stage_number).padStart(2, '0')}_cancelled`,
        stage_id: stageId,
        stage_number: def.stage_number,
        label: def.label,
        status: 'cancelled',
        detail: `Process 01 cancelled at Stage ${def.stage_number}: ${currentTask}`,
        timestamp: nowIso(),
        acknowledged: false,
      };
      if (options.onProgress) {
        await options.onProgress(cancelEvent, structuredClone(project));
      }
      return {
        project,
        completed: false,
        paused: false,
        cancelled: true,
        checkpoint: project.process_architecture?.process_01_run?.checkpoint ?? null,
      };
    }

    project = pauseProcessRunInProject(project, 'process_01', trackingCtx);
    const pauseEvent: WorkflowNotificationEvent = {
      id: `${runId}_S${String(def.stage_number).padStart(2, '0')}_paused`,
      stage_id: stageId,
      stage_number: def.stage_number,
      label: def.label,
      status: 'paused',
      detail: `Process 01 paused at Stage ${def.stage_number}: ${currentTask}`,
      timestamp: nowIso(),
      acknowledged: false,
    };
    if (options.onProgress) {
      await options.onProgress(pauseEvent, structuredClone(project));
    }
    return {
      project,
      completed: false,
      paused: true,
      cancelled: false,
      checkpoint: project.process_architecture?.process_01_run?.checkpoint ?? null,
    };
  };

  const failStage = async (
    stageId: NotificationStageId,
    status: 'failed' | 'blocked',
    reason: string
  ): Promise<AutomatedPipelineResult> => {
    recordIssue(stageId, 'CRITICAL', reason, false);
    const prevSt = p1Run.status;
    p1Run.status = 'ERROR';
    p1Run.error_message = reason;
    appendProcessHistory(project, p1Run, 'ERROR', prevSt, 'ERROR', stageId, reason);
    project.workflow.generation_status = 'failed';
    project.workflow.approval_status = 'needs_revision';
    await emitStage(stageId, status, reason);
    return {
      project,
      completed: false,
      paused: false,
      cancelled: false,
      checkpoint: p1Run.checkpoint ?? null,
      blockedReason: reason,
    };
  };

  let storyInputGatePassed = false;
  try {
    const hasRawIdeaAtStart = Boolean(project.story_input.raw_idea.trim());
    const customHint = options.topicHint?.trim();
    const isGenerateIdeasMode = options.inputMode === 'generate_ideas';
    let stage1ReplacedStorySeed = Boolean(
      !isResuming &&
        ((options.inputMode &&
          initialProject.story_creation_mode &&
          options.inputMode !== initialProject.story_creation_mode) ||
          (options.selectedIdeaId && options.selectedIdeaId !== initialProject.selected_idea_id) ||
          (options.storyInput &&
            ((options.storyInput.raw_idea !== undefined &&
              options.storyInput.raw_idea.trim() !== initialProject.story_input.raw_idea.trim()) ||
              (options.storyInput.title !== undefined &&
                options.storyInput.title.trim() !== initialProject.story_input.title.trim()))))
    );

    // STAGE 1: Analyzing User Input
    if (!completedStages.has('analyzing_user_input')) {
      const preCheck = await checkControlInterrupt(
        'analyzing_user_input',
        'Analyzing story prompt, genre, era, and character seeds'
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('analyzing_user_input');
      await emitStage(
        'analyzing_user_input',
        'processing',
        'Analyzing story prompt, genre, era, character seeds, and narrative intent'
      );
      await wait(stepDelayMs, options.controlSignal);

      const postWaitCheck = await checkControlInterrupt(
        'analyzing_user_input',
        'Analyzing story prompt and creative intent'
      );
      if (postWaitCheck) return postWaitCheck;

      let selectedIdeaApplied = false;
      if (isGenerateIdeasMode && options.selectedIdeaId) {
        const targetIdea = project.novel_ideas.find((i) => i.idea_id === options.selectedIdeaId);
        if (targetIdea) {
          project.novel_ideas = project.novel_ideas.map((idea) =>
            idea.idea_id === targetIdea.idea_id
              ? { ...idea, approval_status: 'approved', is_favorite: true }
              : idea
          );
          project.selected_idea_id = targetIdea.idea_id;
          project.story_input = {
            ...project.story_input,
            title: targetIdea.title,
            raw_idea: targetIdea.core_premise,
            genre: targetIdea.genre,
            setting_and_era: targetIdea.setting_and_era,
            theme: targetIdea.main_theme,
            main_characters: targetIdea.main_character_concept,
            central_conflict: targetIdea.central_conflict,
            planned_ending: targetIdea.planned_ending,
            target_chapters: project.story_input.target_chapters || 3,
          };
          selectedIdeaApplied = true;
          stage1ReplacedStorySeed = true;
        }
      }

      const hint =
        customHint || project.story_input.raw_idea.trim() || project.story_input.title.trim();

      const isChatGptAssistantMode =
        options.inputMode === 'chatgpt_assistant' ||
        (project.story_creation_mode === 'chatgpt_assistant' &&
          project.chatgpt_import?.confirmation_status === 'confirmed');
      const confirmedChatGpt =
        project.chatgpt_import?.confirmation_status === 'confirmed'
          ? project.chatgpt_import
          : null;

      if (isChatGptAssistantMode && !confirmedChatGpt) {
        return await failStage(
          'analyzing_user_input',
          'blocked',
          'ChatGPT Assistant import must be uploaded and confirmed before starting Process 01.'
        );
      }

      if (confirmedChatGpt && isChatGptAssistantMode) {
        const ed = confirmedChatGpt.edited_metadata;
        const parsed = confirmedChatGpt.parsed_data;
        const seedIdeaId = allocateId(project, 'IDEA');
        const tsSeed = nowIso();
        project.story_input = {
          ...project.story_input,
          title: ed.title.trim() || parsed.title,
          raw_idea: `${ed.synopsis.trim() || parsed.synopsis}\n\n${confirmedChatGpt.original_story_immutable}`,
          genre: ed.genre.trim() || parsed.genre.join(', '),
          setting_and_era: ed.setting_and_era.trim() || parsed.setting_and_era,
          theme: ed.themes.trim() || parsed.themes.join(', '),
          main_characters: parsed.characters.map((c) => c.name).join(', '),
          central_conflict: ed.central_conflict.trim() || parsed.central_conflict,
          tone_and_pov: [ed.story_tone, ed.narrative_perspective].filter(Boolean).join(' · '),
          planned_ending: ed.planned_ending.trim() || parsed.planned_ending,
          target_chapters: Math.max(
            2,
            Math.min(12, Number(ed.target_chapters) || parsed.target_chapters || 3)
          ),
        };
        project.novel_ideas = [
          {
            idea_id: seedIdeaId,
            title: project.story_input.title,
            genre: project.story_input.genre || 'Cinematic Drama',
            main_theme: project.story_input.theme || 'Imported Narrative Theme',
            core_premise: confirmedChatGpt.original_story_immutable,
            main_character_concept:
              parsed.characters
                .map((c) => `${c.name}${c.role ? ` (${c.role})` : ''}`)
                .join(' · ') || 'Imported ChatGPT Characters',
            central_conflict: project.story_input.central_conflict,
            unique_hook: ed.synopsis.trim() || parsed.synopsis,
            short_synopsis: ed.synopsis.trim() || parsed.synopsis,
            cinematic_appeal:
              ed.custom_style_instructions ||
              parsed.environment_visual_direction ||
              '',
            setting_and_era: project.story_input.setting_and_era,
            planned_ending: project.story_input.planned_ending,
            is_favorite: true,
            approval_status: 'approved',
            source_tag: 'USER INPUT',
            created_at: tsSeed,
            updated_at: tsSeed,
          },
        ];
        project.selected_idea_id = seedIdeaId;
      } else if (
        !selectedIdeaApplied &&
        ((isGenerateIdeasMode && !options.selectedIdeaId && !options.storyInput?.raw_idea?.trim()) ||
          !hasRawIdeaAtStart)
      ) {
        const genIdeas = requireLiveGenerator(options.aiGenerators?.generateStoryIdeas, 'generating story ideas');
        const ideas = await genIdeas(project, customHint || hint, 0);
        const afterIdeasCheck = await checkControlInterrupt(
          'analyzing_user_input',
          'Analyzing generated story ideas'
        );
        if (afterIdeasCheck) return afterIdeasCheck;
        const generatedIdeas = isGenerateIdeasMode ? ideas.slice(0, 1) : ideas;
        project.novel_ideas = generatedIdeas.map((idea, idx) =>
          idx === 0 ? { ...idea, approval_status: 'approved', is_favorite: true } : idea
        );
        const chosen = project.novel_ideas[0];
        project.selected_idea_id = chosen.idea_id;
        project.story_input = {
          ...project.story_input,
          title: isGenerateIdeasMode
            ? customHint && customHint.length <= 80
              ? customHint
              : chosen.title
            : project.story_input.title.trim() ||
              (customHint && customHint.length <= 80 ? customHint : chosen.title),
          raw_idea: customHint ? `${customHint} — ${chosen.core_premise}` : chosen.core_premise,
          genre: isGenerateIdeasMode ? chosen.genre : project.story_input.genre.trim() || chosen.genre,
          setting_and_era: isGenerateIdeasMode
            ? chosen.setting_and_era
            : project.story_input.setting_and_era.trim() || chosen.setting_and_era,
          theme: isGenerateIdeasMode
            ? chosen.main_theme
            : project.story_input.theme.trim() || chosen.main_theme,
          main_characters: isGenerateIdeasMode
            ? chosen.main_character_concept
            : project.story_input.main_characters.trim() || chosen.main_character_concept,
          central_conflict: isGenerateIdeasMode
            ? chosen.central_conflict
            : project.story_input.central_conflict.trim() || chosen.central_conflict,
          planned_ending: isGenerateIdeasMode
            ? chosen.planned_ending
            : project.story_input.planned_ending.trim() || chosen.planned_ending,
          target_chapters: project.story_input.target_chapters || 3,
        };
        stage1ReplacedStorySeed = true;
      } else if (
        project.novel_ideas.length === 0 ||
        options.inputMode === 'manual_story' ||
        (isGenerateIdeasMode && !options.selectedIdeaId && Boolean(options.storyInput?.raw_idea?.trim()))
      ) {
        const genIdeas = requireLiveGenerator(options.aiGenerators?.generateStoryIdeas, 'generating story ideas');
        const ideas = await genIdeas(project, hint, 0);
        const afterIdeasCheck = await checkControlInterrupt(
          'analyzing_user_input',
          'Analyzing story idea profile'
        );
        if (afterIdeasCheck) return afterIdeasCheck;
        const generatedIdeas = isGenerateIdeasMode ? ideas.slice(0, 1) : ideas;
        project.novel_ideas = generatedIdeas.map((idea, idx) =>
          idx === 0
            ? {
                ...idea,
                title: project.story_input.title.trim() || idea.title,
                core_premise: project.story_input.raw_idea.trim(),
                genre: project.story_input.genre.trim() || idea.genre,
                approval_status: 'approved',
                source_tag: 'USER INPUT',
              }
            : idea
        );
        project.selected_idea_id = project.novel_ideas[0].idea_id;
      }

      const interpretInput = requireLiveGenerator(options.aiGenerators?.interpretStoryInput, 'interpreting story input');
      const profile = await interpretInput(project.story_input);
      const afterInterpretCheck = await checkControlInterrupt(
        'analyzing_user_input',
        'Applying story input profile'
      );
      if (afterInterpretCheck) return afterInterpretCheck;
      project.input_profile = profile;
      try {
        assertStoryInputQualityGate(profile);
        storyInputGatePassed = true;
      } catch (error) {
        return await failStage('analyzing_user_input', 'blocked',
          error instanceof Error ? error.message : 'Story Input quality gate blocked before Concept/Outline.');
      }
      project.project.title = profile.extracted_title || project.project.title;
      project.project.genre = profile.extracted_genres;
      project.workflow.current_stage = 'input_validation';
      if (stage1ReplacedStorySeed) {
        project.workflow.outline_approved = false;
        project.workflow.architecture_approved = false;
      }

      if (
        options.faultInjector?.corruptStage === 'analyzing_user_input' &&
        options.faultInjector.unrecoverable
      ) {
        return await failStage(
          'analyzing_user_input',
          'blocked',
          'Input interpretation failed validation: core premise could not be resolved.'
        );
      }

      await emitStage(
        'analyzing_user_input',
        'completed',
        `Analyzed "${project.project.title}" (${profile.extracted_genres.join(', ') || 'Literary Drama'})`
      );
    }

    if (!storyInputGatePassed) {
      try {
        if (!project.input_profile) throw new Error('Story Input quality gate blocked: saved input profile is unavailable.');
        assertStoryInputQualityGate(project.input_profile);
        storyInputGatePassed = true;
      } catch (error) {
        return await failStage('analyzing_user_input', 'blocked',
          error instanceof Error ? error.message : 'Story Input quality gate blocked before Concept/Outline.');
      }
    }
    const hasRawIdea = Boolean(project.story_input.raw_idea.trim());

    // STAGE 2: Developing Story Concept
    if (!completedStages.has('developing_story_concept')) {
      const preCheck = await checkControlInterrupt(
        'developing_story_concept',
        'Developing Burmese story concept and dramatic logline'
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('developing_story_concept');
      await emitStage(
        'developing_story_concept',
        'processing',
        'Developing Burmese story concept, dramatic logline, and visual tone'
      );
      await wait(stepDelayMs, options.controlSignal);

      const postWaitCheck = await checkControlInterrupt(
        'developing_story_concept',
        'Finalizing Burmese story concept'
      );
      if (postWaitCheck) return postWaitCheck;

      const selectedIdea =
        project.novel_ideas.find((i) => i.idea_id === project.selected_idea_id) ??
        project.novel_ideas[0];
      const genConcept = requireLiveGenerator(options.aiGenerators?.generateStoryConcept, 'developing story concept');
      let concept = await genConcept(project, selectedIdea);
      const afterConceptCheck = await checkControlInterrupt(
        'developing_story_concept',
        'Applying generated story concept'
      );
      if (afterConceptCheck) return afterConceptCheck;
      if (!concept.concept_summary.trim() || !concept.logline.trim()) {
        const conceptFallback = resolveStoryConceptFallback(project, selectedIdea);
        concept = {
          ...concept,
          logline: concept.logline.trim() || (conceptFallback ? conceptFallback.slice(0, 140) : ''),
          concept_summary: concept.concept_summary.trim() || conceptFallback,
        };
      }
      project.story_concept = {
        ...concept,
        approval_status: 'approved',
        source_tag: hasRawIdea ? 'USER INPUT' : 'AI GENERATED',
        updated_at: nowIso(),
      };
      project.workflow.current_stage = 'story_concept';

      await emitStage(
        'developing_story_concept',
        'completed',
        `Story concept validated & approved (${project.story_concept.target_tone})`
      );
    }

    // STAGE 3: Building Full Story Blueprint & All Chapter Outlines -> STOP AND WAIT FOR HUMAN BLUEPRINT APPROVAL!
    if (!completedStages.has('building_story_structure')) {
      const preCheck = await checkControlInterrupt(
        'building_story_structure',
        'Designing Full Story Blueprint, character arcs, world rules, and all chapter outlines'
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('building_story_structure');
      await emitStage(
        'building_story_structure',
        'processing',
        'Designing complete Full Story Blueprint, character arcs, world rules, and all chapter outlines (no chapter prose generated yet)'
      );
      await wait(stepDelayMs, options.controlSignal);

      const postWaitCheck = await checkControlInterrupt(
        'building_story_structure',
        'Validating complete Story Blueprint'
      );
      if (postWaitCheck) return postWaitCheck;

      const verifiedBpCanon = !project.story_blueprint?.migration_review_required
        ? resolveApprovedBlueprintVersion(project.story_blueprint)
        : null;
      const hasApprovedOutline =
        !stage1ReplacedStorySeed &&
        project.workflow.outline_approved &&
        Boolean(verifiedBpCanon) &&
        project.chapter_outline.length > 0;

      if (!hasApprovedOutline) {
        if (options.aiGenerators?.generateFullStoryBlueprint) {
          const generateBlueprint = options.aiGenerators.generateFullStoryBlueprint;
          let interruptedResult: Awaited<ReturnType<typeof checkControlInterrupt>> = null;
          try {
            const repairedProject = await generateBlueprintDraftWithCanonRepair(
              project,
              async (repairFeedback) => {
                const visualDirectionHandoff = resolveBlueprintVisualDirectionHandoff(project);
                const generated = await generateBlueprint(project, visualDirectionHandoff, repairFeedback);
                const afterGenerationCheck = await checkControlInterrupt(
                  'building_story_structure',
                  'Applying generated Full Story Blueprint'
                );
                if (afterGenerationCheck) {
                  interruptedResult = afterGenerationCheck;
                  throw new Error('Blueprint generation interrupted by production control.');
                }
                return generated;
              },
              'Generated complete Full Story Blueprint & all chapter outlines for manual user review',
              async () => {
                const beforeRepairCheck = await checkControlInterrupt(
                  'building_story_structure',
                  'Preparing one bounded Blueprint canon repair'
                );
                if (beforeRepairCheck) {
                  interruptedResult = beforeRepairCheck;
                  return false;
                }
                return true;
              }
            );
            if (interruptedResult) return interruptedResult;
            if (!repairedProject) return await failStage(
              'building_story_structure',
              'blocked',
              'Blueprint canon repair was interrupted before the bounded retry.'
            );
            project = repairedProject;
          } catch (error) {
            if (interruptedResult) return interruptedResult;
            throw error;
          }
        } else if (options.aiGenerators?.buildStoryArchitecture) {
          const buildArch = requireLiveGenerator(options.aiGenerators?.buildStoryArchitecture, 'building full story blueprint');
          const arch = await buildArch(project, resolveBlueprintVisualDirectionHandoff(project));
          const afterArchCheck = await checkControlInterrupt(
            'building_story_structure',
            'Applying generated Full Story Blueprint'
          );
          if (afterArchCheck) return afterArchCheck;

          project.project.title = arch.title || project.project.title;
          project.project.genre = arch.genre ?? project.project.genre;
          project.story_bible = {
            ...project.story_bible,
            ...arch.story_bible,
          };
          project.characters = arch.characters;
          project.world = {
            ...project.world,
            ...arch.world,
          };
          project.chapter_outline = arch.chapter_outline.map((ch) => ({
            ...ch,
            planned_parts: ch.planned_parts.slice(0, 2),
            estimated_parts_count: Math.min(2, ch.planned_parts.length),
          }));
          const bp = buildBlueprintFromProjectFields(project, {
            source_tag: hasRawIdea ? 'USER INPUT' : 'AI GENERATED',
          });
          const blueprintPayload: BlueprintPayloadInput = {
            main_story_info: bp.main_story_info,
            story_structure: bp.story_structure,
            character_architecture: bp.character_architecture,
            world_building: bp.world_building,
            plot_architecture: bp.plot_architecture,
            ending_architecture: bp.ending_architecture,
            chapter_outlines: bp.chapter_outlines,
            source_tag: hasRawIdea ? 'USER INPUT' : 'AI GENERATED',
          };
          project = applyGeneratedStoryBlueprint(
            project,
            blueprintPayload,
            'Generated complete Full Story Blueprint & all chapter outlines for manual user review'
          );
        } else {
          throw createMissingApiKeyError({
            message:
              'No active API key or live AI generator configured for building full story blueprint. Open API Manager to add or select an API key.',
          });
        }
      }
      if (
        !project.cinematic_intelligence ||
        (project.cinematic_intelligence.environments.length === 0 &&
          project.cinematic_intelligence.initial_character_states.length === 0)
      ) {
        project.cinematic_intelligence = buildCinematicIntelligenceFromProject(project);
      }
      p1Run.intermediate_results = {
        ...p1Run.intermediate_results,
        cinematic_environments_count: project.cinematic_intelligence?.environments.length ?? 0,
        cinematic_beats_count: project.cinematic_intelligence?.action_beats.length ?? 0,
      };

      const archCheck = canApproveArchitecture(project);
      if (!archCheck.allowed) {
        return await failStage(
          'building_story_structure',
          'blocked',
          `Story Blueprint validation failed: ${archCheck.reason}`
        );
      }

      if (hasApprovedOutline) {
        project.workflow.current_stage = 'ready_to_write';
        project.workflow.approval_status = 'approved';
        project.workflow.architecture_approved = true;
        project.workflow.outline_approved = true;
        project.workflow.generation_status = 'idle';
        project.active_job = null;

        p1Run.status = 'IDLE';
        p1Run.current_stage_id = 'building_story_structure';
        p1Run.current_stage_number = 3;
        p1Run.last_completed_stage_id = 'building_story_structure';
        p1Run.current_task =
          'Approved Novel Outline & Story Blueprint preserved — ready to write Chapter 1';
        p1Run.completed_at = null;
        p1Run.error_message = null;

        persistP1RunToProject();
        const latestArch = normalizeTwoStageProcessRecord(project.process_architecture, project);
        project.process_architecture = {
          ...latestArch,
          process_01_status: 'in_progress',
          process_01_approved_at: null,
          process_01_run: p1Run,
        };

        await emitStage(
          'building_story_structure',
          'completed',
          `Preserved approved Novel Outline (${project.chapter_outline.length} chapter outlines) — ready to write Chapter 1`
        );

        return {
          project,
          completed: false,
          awaitingUserApproval: false,
          awaitingBlueprintApproval: false,
          paused: false,
          cancelled: false,
          checkpoint: project.process_architecture?.process_01_run?.checkpoint ?? null,
        };
      }

      // CRITICAL V5 RULE: Never auto-approve Story Blueprint and never generate all chapters in one call!
      project.workflow.current_stage = 'story_blueprint_review';
      project.workflow.approval_status = 'pending_user_approval';
      project.workflow.architecture_approved = false;
      project.workflow.outline_approved = false;
      project.workflow.generation_status = 'idle';
      project.active_job = null;

      p1Run.status = 'AWAITING_USER_APPROVAL';
      p1Run.current_stage_id = 'building_story_structure';
      p1Run.current_stage_number = 3;
      p1Run.last_completed_stage_id = 'building_story_structure';
      p1Run.current_task =
        'Full Story Blueprint & all Chapter Outlines ready — review and explicitly approve Blueprint before writing Chapter 1';
      p1Run.completed_at = null;
      p1Run.error_message = null;

      appendProcessHistory(
        project,
        p1Run,
        'STAGE_3_BLUEPRINT_AWAITING_USER_APPROVAL',
        'RUNNING',
        'AWAITING_USER_APPROVAL',
        'building_story_structure',
        'Generated Full Story Blueprint & all Chapter Outlines. Waiting for explicit user approval before chapter-by-chapter writing.'
      );

      persistP1RunToProject();
      const latestArch = normalizeTwoStageProcessRecord(project.process_architecture, project);
      project.process_architecture = {
        ...latestArch,
        process_01_status: 'awaiting_approval',
        process_01_approved_at: null,
        process_01_run: p1Run,
      };

      await emitStage(
        'building_story_structure',
        'completed',
        `Built Full Story Blueprint v${project.story_blueprint?.current_version_number ?? 1} with ${project.chapter_outline.length} chapter outlines — Awaiting User Blueprint Approval`
      );
    }

    return {
      project,
      completed: false,
      awaitingUserApproval: true,
      awaitingBlueprintApproval: true,
      paused: false,
      cancelled: false,
      checkpoint: project.process_architecture?.process_01_run?.checkpoint ?? null,
    };
  } catch (err) {
    if (err instanceof AiClientError && err.code === 'MISSING_API_KEY') {
      throw err;
    }
    const requestedAction = options.controlSignal?.getRequestedAction() ?? 'none';
    const currentStage = p1Run.current_stage_id || 'analyzing_user_input';
    if (requestedAction === 'cancel' || requestedAction === 'pause' || isAbortOrCancellationError(err)) {
      syncTrackingArrays();
      trackingCtx.currentStageId = currentStage;
      if (requestedAction === 'pause') {
        project = pauseProcessRunInProject(project, 'process_01', trackingCtx);
        return {
          project,
          completed: false,
          paused: true,
          cancelled: false,
          checkpoint: project.process_architecture?.process_01_run?.checkpoint ?? null,
        };
      }
      project = cancelProcessRunInProject(project, 'process_01', trackingCtx);
      return {
        project,
        completed: false,
        paused: false,
        cancelled: true,
        checkpoint: project.process_architecture?.process_01_run?.checkpoint ?? null,
      };
    }
    const message = err instanceof Error ? err.message : 'Process 01 Blueprint generation failed.';
    return await failStage(currentStage, 'failed', message);
  }
}

// ============================================================================
// V5 SINGLE-CHAPTER NOVEL GENERATION PIPELINE (STRICTLY 1 CHAPTER PER CALL)
// ============================================================================

export async function runSingleChapterPipeline(
  initialProject: NovelProject,
  options: AutomatedPipelineOptions = {}
): Promise<AutomatedPipelineResult> {
  let project: NovelProject = structuredClone(initialProject);
  const chapterId = options.chapterId?.trim() || '';
  if (!chapterId) {
    throw new Error('chapterId is required for single-chapter generation.');
  }
  const mode = options.mode ?? 'generate';
  const gate = canGenerateSingleChapter(project, chapterId, mode);
  if (!gate.allowed) {
    throw new Error(gate.reason || 'Single-chapter generation is currently locked.');
  }

  const ts = nowIso();
  const existingChapter = project.chapters.find((c) => c.chapter_id === chapterId);
  const outline =
    project.story_blueprint?.chapter_outlines.find((c) => c.chapter_id === chapterId) ??
    project.chapter_outline.find((c) => c.chapter_id === chapterId);

  const existingChunks =
    (options.resumeFromCheckpoint || typeof options.retryChunkIndex === 'number') &&
    existingChapter?.chunks &&
    existingChapter.chunks.length > 0
      ? structuredClone(existingChapter.chunks)
      : planChapterChunks(project, chapterId);

  let latestChunks: ChapterChunkState[] = structuredClone(existingChunks);
  const jobId = `CHJOB_${chapterId}_${Date.now().toString(36).slice(-5)}`;

  // Mark chapter as GENERATING in project state without touching any approved version
  if (existingChapter) {
    existingChapter.chapter_lifecycle_status = 'GENERATING';
    existingChapter.last_generation_error = null;
    existingChapter.chunks = structuredClone(existingChunks);
  }
  project.active_job = {
    job_id: jobId,
    job_type: 'generate_chapter',
    chapter_id: chapterId,
    part_number: 1,
    status: 'running',
    started_at: ts,
    updated_at: ts,
    error_message: null,
    partial_text: null,
    total_chunks: existingChunks.length,
    checkpoint_chunk_index: 0,
  };
  project.workflow.current_stage = 'chapter_writing';
  project.workflow.current_chapter_id = chapterId;
  project.workflow.generation_status = 'generating';

  const emitChapterProgress = async (
    status: NotificationStatus,
    detail: string,
    checkpointChunkIndex?: number
  ) => {
    if (project.active_job) {
      if (typeof checkpointChunkIndex === 'number') {
        project.active_job.checkpoint_chunk_index = checkpointChunkIndex;
      }
      project.active_job.updated_at = nowIso();
    }
    const event: WorkflowNotificationEvent = {
      id: `${jobId}_${status}_${Date.now().toString(36).slice(-3)}`,
      stage_id: 'generating_novel',
      stage_number: 4,
      label: `Chapter ${outline?.chapter_number ?? ''}: ${outline?.title ?? chapterId}`,
      status,
      detail,
      timestamp: nowIso(),
      acknowledged: false,
    };
    if (options.onProgress) {
      await options.onProgress(event, structuredClone(project));
    }
  };

  await emitChapterProgress(
    'processing',
    `Generating Chapter ${outline?.chapter_number ?? ''} (${existingChunks.length} chunk${existingChunks.length > 1 ? 's' : ''})`,
    0
  );

  try {
    let draftPayload: SingleChapterDraftPayload;
    const handleChunkProgress: AutomatedPipelineOptions['onChapterChunkProgress'] = async (update) => {
      latestChunks = structuredClone(update.chunks);
      const targetCh = project.chapters.find((c) => c.chapter_id === chapterId);
      if (targetCh) {
        targetCh.chunks = structuredClone(latestChunks);
      }
      if (project.active_job) {
        project.active_job.checkpoint_chunk_index = update.chunkIndex;
        project.active_job.total_chunks = update.totalChunks;
        project.active_job.partial_text = update.accumulatedText;
        project.active_job.updated_at = nowIso();
      }
      await options.onChapterChunkProgress?.(update);
    };

    if (options.aiGenerators?.generateSingleChapterStreamed) {
      draftPayload = await options.aiGenerators.generateSingleChapterStreamed(
        project,
        chapterId,
        mode,
        {
          userInstruction: options.userInstruction,
          existingChunks,
          retryChunkIndex: options.retryChunkIndex,
          onChunkProgress: handleChunkProgress,
          onRetryWait: options.onRetryWait,
        }
      );
    } else {
      throw createMissingApiKeyError({
        message: `No active API key or live AI generator configured for Chapter ${outline?.chapter_number ?? chapterId}. Open API Manager to add or select an API key.`,
      });
    }

    if (options.controlSignal?.getRequestedAction() === 'pause') {
      project = markChapterGenerationInterruptedOrFailed(
        project,
        chapterId,
        'PAUSED',
        'Chapter generation paused by user. Partial chunks preserved.',
        latestChunks
      );
      await emitChapterProgress('paused', 'Chapter generation paused — partial chunks preserved.');
      return { project, completed: false, paused: true, cancelled: false };
    }
    if (options.controlSignal?.getRequestedAction() === 'cancel') {
      project = markChapterGenerationInterruptedOrFailed(
        project,
        chapterId,
        'CANCELLED',
        'Chapter generation cancelled by user. Approved state preserved.',
        latestChunks
      );
      await emitChapterProgress('cancelled', 'Chapter generation cancelled — approved state preserved.');
      return { project, completed: false, paused: false, cancelled: true };
    }

    // Save draft awaiting explicit human review & approval (NEVER auto-approves, NEVER commits memory!)
    project = applySingleChapterDraft(project, draftPayload);

    const authoredChaptersCount = project.chapters.filter((c) => c.parts.length > 0).length;
    if (
      !project.cinematic_intelligence ||
      project.cinematic_intelligence.environments.length === 0 ||
      project.cinematic_intelligence.action_beats.length < authoredChaptersCount
    ) {
      project.cinematic_intelligence = buildCinematicIntelligenceFromProject(project);
    }

    // Sync Process 01 run metadata safely without marking Complete Novel approved
    const archAfter = normalizeTwoStageProcessRecord(project.process_architecture, project);
    const p1Run = structuredClone(
      archAfter.process_01_run ?? createDefaultProcessExecutionState('process_01')
    );
    p1Run.status = 'AWAITING_USER_APPROVAL';
    p1Run.current_stage_id = 'generating_novel';
    p1Run.current_stage_number = 4;
    p1Run.current_task = `Chapter ${outline?.chapter_number ?? ''} draft ready for review and manual approval`;
    p1Run.intermediate_results = {
      ...p1Run.intermediate_results,
      chapters_count: project.chapters.length,
      cinematic_environments_count: project.cinematic_intelligence?.environments.length ?? 0,
      cinematic_beats_count: project.cinematic_intelligence?.action_beats.length ?? 0,
    };
    project.process_architecture = {
      ...archAfter,
      process_01_status: 'awaiting_approval',
      last_synced_at: nowIso(),
      process_01_run: p1Run,
    };
    syncLegacyAutomationRunFromProcesses(project, 'process_01');

    await emitChapterProgress(
      'completed',
      `Chapter ${outline?.chapter_number ?? ''} draft generated and awaiting user approval.`,
      100
    );

    return {
      project,
      completed: true,
      awaitingUserApproval: true,
      paused: false,
      cancelled: false,
    };
  } catch (err) {
    if (err instanceof AiClientError && err.code === 'MISSING_API_KEY') {
      throw err;
    }
    const requested = options.controlSignal?.getRequestedAction() ?? 'none';
    if (requested === 'pause') {
      project = markChapterGenerationInterruptedOrFailed(
        project,
        chapterId,
        'PAUSED',
        'Chapter generation paused by user. Partial chunks preserved.',
        latestChunks
      );
      await emitChapterProgress('paused', 'Chapter generation paused — partial chunks preserved.');
      return { project, completed: false, paused: true, cancelled: false };
    }
    if (requested === 'cancel' || isAbortOrCancellationError(err)) {
      project = markChapterGenerationInterruptedOrFailed(
        project,
        chapterId,
        'CANCELLED',
        'Chapter generation cancelled by user.',
        latestChunks
      );
      await emitChapterProgress('cancelled', 'Chapter generation cancelled.');
      return { project, completed: false, paused: false, cancelled: true };
    }

    const message = err instanceof Error ? err.message : 'Single-chapter generation failed.';
    project = markChapterGenerationInterruptedOrFailed(
      project,
      chapterId,
      'FAILED',
      message,
      latestChunks
    );
    await emitChapterProgress('failed', message);
    return {
      project,
      completed: false,
      paused: false,
      cancelled: false,
      blockedReason: message,
    };
  }
}

// ============================================================================
// PROCESS 02 — CINEMATIC PRODUCTION PIPELINE (STAGES 7–16 ONLY)
// ============================================================================

export async function runCinematicProductionPipeline(
  initialProject: NovelProject,
  options: AutomatedPipelineOptions = {}
): Promise<AutomatedPipelineResult> {
  const stepDelayMs = options.stepDelayMs ?? 0;
  const subStepDelayMs = stepDelayMs > 0 ? Math.max(30, Math.round(stepDelayMs / 3)) : 0;
  let project: NovelProject = structuredClone(initialProject);
  const arch0 = normalizeTwoStageProcessRecord(project.process_architecture, project);
  let p2Run: ProcessExecutionState = structuredClone(
    arch0.process_02_run ?? createDefaultProcessExecutionState('process_02')
  );
  const isResuming = Boolean(options.resumeFromCheckpoint);

  if (p2Run.status === 'RUNNING') {
    throw new Error('Process 02 — Cinematic Production is already running.');
  }

  // Engine-level gate: MUST validate Approved Novel Snapshot AND a single selected chapterId before executing Process 02!
  const snapshotValidation = await validateApprovedNovelSnapshotForProcess02(project);
  if (snapshotValidation.valid && snapshotValidation.snapshot.source_mode !== 'direct_blueprint' && project.process_architecture?.process_02_source_snapshot) {
    project.process_architecture.process_02_source_snapshot.content_digest = snapshotValidation.snapshot.content_digest;
  }
  if (
    snapshotValidation.valid &&
    snapshotValidation.snapshot.source_mode === 'process_01_approval' &&
    project.complete_novel_review?.approval_status === 'approved'
  ) {
    project.complete_novel_review.content_digest = snapshotValidation.snapshot.content_digest;
  }
  if (!snapshotValidation.valid) {
    const prevSt = p2Run.status;
    p2Run.status = 'ERROR';
    p2Run.error_message = snapshotValidation.reason;
    appendProcessHistory(
      project,
      p2Run,
      'START_REJECTED_NO_APPROVED_SNAPSHOT',
      prevSt,
      'ERROR',
      p2Run.current_stage_id,
      snapshotValidation.reason
    );
    project.process_architecture = {
      ...arch0,
      last_synced_at: nowIso(),
      process_02_run: p2Run,
    };
    throw new Error(snapshotValidation.reason);
  }

  const targetChapterId =
    options.chapterId?.trim() ||
    (isResuming
      ? p2Run.selected_chapter_id?.trim() || p2Run.checkpoint?.selected_chapter_id?.trim() || ''
      : '');
  const chapterValidation = validateSelectedChapterForProcess02(project, targetChapterId);
  if (!chapterValidation.valid) {
    const prevSt = p2Run.status;
    p2Run.status = 'ERROR';
    p2Run.error_message = chapterValidation.reason;
    appendProcessHistory(
      project,
      p2Run,
      'START_REJECTED_INVALID_CHAPTER',
      prevSt,
      'ERROR',
      p2Run.current_stage_id,
      chapterValidation.reason
    );
    project.process_architecture = {
      ...arch0,
      last_synced_at: nowIso(),
      process_02_run: p2Run,
    };
    throw new Error(chapterValidation.reason);
  }

  const approvedSnapshot = chapterValidation.snapshot;
  const selectedSnapCh = chapterValidation.chapter;

  if (isResuming) {
    if (p2Run.status === 'CANCELLED') {
      throw new Error('Cancelled Process 02 runs cannot be resumed. Start a fresh run instead.');
    }
    if (p2Run.status === 'COMPLETED') {
      return {
        project,
        completed: true,
        paused: false,
        cancelled: false,
        checkpoint: p2Run.checkpoint ?? null,
      };
    }
    if (!p2Run.checkpoint) {
      throw new Error('Cannot resume Process 02 without a saved checkpoint.');
    }
  }

  const fromStatus = p2Run.status;
  if (!isValidProcessStatusTransition(fromStatus, 'RUNNING')) {
    throw new Error(`Invalid Process 02 state transition from ${fromStatus} to RUNNING.`);
  }

  const existingCp = isResuming ? p2Run.checkpoint ?? null : null;
  const runId =
    isResuming && p2Run.run_id ? p2Run.run_id : `P2_${Date.now().toString().slice(-6)}`;
  const startedAt = isResuming && p2Run.started_at ? p2Run.started_at : nowIso();
  const resumeTimestamp = nowIso();

  if (isResuming) {
    const updatedPauseHistory = [...(p2Run.pause_history ?? [])];
    for (let i = updatedPauseHistory.length - 1; i >= 0; i -= 1) {
      if (!updatedPauseHistory[i].resumed_at) {
        updatedPauseHistory[i] = { ...updatedPauseHistory[i], resumed_at: resumeTimestamp };
        break;
      }
    }
    p2Run = {
      ...p2Run,
      run_id: runId,
      status: 'RUNNING',
      started_at: startedAt,
      completed_at: null,
      resumed_at: resumeTimestamp,
      cancelled_at: null,
      error_message: null,
      source_novel_snapshot_id: approvedSnapshot.snapshot_id,
      source_novel_version_id: approvedSnapshot.version_id ?? null,
      selected_chapter_id: selectedSnapCh.chapter_id,
      selected_chapter_number: selectedSnapCh.chapter_number,
      selected_chapter_title: selectedSnapCh.title,
      pause_history: updatedPauseHistory,
      stages: p2Run.stages.map((st) =>
        st.status === 'paused' || st.status === 'cancelled' || st.status === 'failed'
          ? { ...st, status: 'processing' }
          : st
      ),
    };
    appendProcessHistory(
      project,
      p2Run,
      'RESUMED',
      fromStatus,
      'RUNNING',
      p2Run.current_stage_id,
      `Resumed Process 02 for Chapter ${selectedSnapCh.chapter_number} (${selectedSnapCh.chapter_id}) from checkpoint ${existingCp?.checkpoint_id ?? 'latest'}`
    );
  } else {
    p2Run = {
      ...createDefaultProcessExecutionState('process_02', startedAt),
      run_id: runId,
      status: 'RUNNING',
      started_at: startedAt,
      current_stage_id: 'converting_novel_into_screenplay',
      current_stage_number: 7,
      current_task: `Converting Selected Chapter ${selectedSnapCh.chapter_number} (${selectedSnapCh.chapter_id}) into Screenplay`,
      source_novel_snapshot_id: approvedSnapshot.snapshot_id,
      source_novel_version_id: approvedSnapshot.version_id ?? null,
      selected_chapter_id: selectedSnapCh.chapter_id,
      selected_chapter_number: selectedSnapCh.chapter_number,
      selected_chapter_title: selectedSnapCh.title,
    };
    appendProcessHistory(
      project,
      p2Run,
      'STARTED',
      fromStatus,
      'RUNNING',
      'converting_novel_into_screenplay',
      `Started Process 02 exclusively for Chapter ${selectedSnapCh.chapter_number} (${selectedSnapCh.chapter_id}) from snapshot ${approvedSnapshot.snapshot_id}`
    );
  }

  const getChapterScenes = (): SceneRecord[] =>
    project.scenes.filter((sc) => sc.source_chapter_id === selectedSnapCh.chapter_id);

  const getChapterSceneIds = (): Set<string> =>
    new Set(getChapterScenes().map((sc) => sc.scene_id));

  const getChapterShots = (): ShotRecord[] => {
    const sIds = getChapterSceneIds();
    return project.shots.filter((sh) => sIds.has(sh.scene_id));
  };

  const replaceChapterScenes = (updatedChapterScenes: SceneRecord[]) => {
    const otherScenes = project.scenes.filter(
      (sc) => sc.source_chapter_id !== selectedSnapCh.chapter_id
    );
    const chapterOrder = new Map(
      project.chapters.map((chapter) => [chapter.chapter_id, chapter.chapter_number])
    );
    const originalOrder = new Map(
      [...otherScenes, ...updatedChapterScenes].map((scene, index) => [scene.scene_id, index])
    );
    project.scenes = [...otherScenes, ...updatedChapterScenes]
      .sort((left, right) => {
        const leftChapter = chapterOrder.get(left.source_chapter_id) ?? Number.MAX_SAFE_INTEGER;
        const rightChapter = chapterOrder.get(right.source_chapter_id) ?? Number.MAX_SAFE_INTEGER;
        if (leftChapter !== rightChapter) return leftChapter - rightChapter;
        if (left.scene_number !== right.scene_number) return left.scene_number - right.scene_number;
        return (originalOrder.get(left.scene_id) ?? 0) - (originalOrder.get(right.scene_id) ?? 0);
      })
      .map((scene, index) => ({ ...scene, scene_number: index + 1 }));
  };

  const replaceChapterShots = (updatedChapterShots: ShotRecord[]) => {
    const sIds = getChapterSceneIds();
    const otherShots = project.shots.filter((sh) => !sIds.has(sh.scene_id));
    project.shots = [...otherShots, ...updatedChapterShots];
  };

  const persistP2RunToProject = () => {
    const chScenes = getChapterScenes();
    const chShots = getChapterShots();
    p2Run.intermediate_results = {
      scenes_count: chScenes.length,
      shots_count: chShots.length,
      prompts_count: chShots.reduce(
        (acc, sh) =>
          acc +
          (sh.first_frame_prompt.trim() ? 1 : 0) +
          (sh.last_frame_prompt.trim() ? 1 : 0) +
          (sh.motion_prompt.trim() ? 1 : 0),
        0
      ),
      cinematic_environments_count: project.cinematic_intelligence?.environments.length ?? 0,
      cinematic_beats_count: project.cinematic_intelligence?.action_beats.length ?? 0,
      continuity_findings_count: project.cinematic_intelligence?.continuity_findings.length ?? 0,
    };
    const latestArch = normalizeTwoStageProcessRecord(project.process_architecture, project);
    project.process_architecture = {
      ...latestArch,
      last_synced_at: nowIso(),
      process_02_run: p2Run,
    };
    syncLegacyAutomationRunFromProcesses(project, 'process_02');
  };

  persistP2RunToProject();

  const completedStages = new Set<NotificationStageId>(
    isResuming
      ? [
          ...(existingCp?.completed_stage_ids ?? []),
          ...p2Run.stages.filter((s) => s.status === 'completed').map((s) => s.stage_id),
        ]
      : []
  );
  const completedScreenplayChapterIds = new Set<string>(
    isResuming ? existingCp?.completed_screenplay_chapter_ids ?? [] : []
  );
  const completedShotSceneIds = new Set<string>(
    isResuming ? existingCp?.completed_shot_scene_ids ?? [] : []
  );
  const completedFirstFrameShotIds = new Set<string>(
    isResuming ? existingCp?.completed_first_frame_shot_ids ?? [] : []
  );
  const completedLastFrameShotIds = new Set<string>(
    isResuming ? existingCp?.completed_last_frame_shot_ids ?? [] : []
  );
  const completedMotionShotIds = new Set<string>(
    isResuming ? existingCp?.completed_motion_shot_ids ?? [] : []
  );

  const trackingCtx: CheckpointTrackingContext = {
    currentStageId: p2Run.current_stage_id ?? 'converting_novel_into_screenplay',
    currentShotNumber: existingCp?.current_shot_number ?? null,
    currentShotId: existingCp?.current_shot_id ?? null,
    currentTask: existingCp?.current_task ?? 'Initializing Process 02...',
    completedStageIds: Array.from(completedStages),
    completedPartKeys: [],
    completedScreenplayChapterIds: Array.from(completedScreenplayChapterIds),
    completedShotSceneIds: Array.from(completedShotSceneIds),
    completedFirstFrameShotIds: Array.from(completedFirstFrameShotIds),
    completedLastFrameShotIds: Array.from(completedLastFrameShotIds),
    completedMotionShotIds: Array.from(completedMotionShotIds),
    selectedChapterId: selectedSnapCh.chapter_id,
    selectedChapterNumber: selectedSnapCh.chapter_number,
    selectedChapterTitle: selectedSnapCh.title,
  };

  const syncTrackingArrays = () => {
    trackingCtx.completedStageIds = Array.from(completedStages);
    trackingCtx.completedScreenplayChapterIds = Array.from(completedScreenplayChapterIds);
    trackingCtx.completedShotSceneIds = Array.from(completedShotSceneIds);
    trackingCtx.completedFirstFrameShotIds = Array.from(completedFirstFrameShotIds);
    trackingCtx.completedLastFrameShotIds = Array.from(completedLastFrameShotIds);
    trackingCtx.completedMotionShotIds = Array.from(completedMotionShotIds);
  };

  const recordIssue = (
    stageId: NotificationStageId,
    severity: 'CRITICAL' | 'MAJOR' | 'MINOR',
    message: string,
    repaired: boolean
  ) => {
    const issue: AutomationIssueRecord = {
      issue_id: allocateId(project, 'ISSUE'),
      stage_id: stageId,
      severity,
      message,
      repaired,
      recorded_at: nowIso(),
    };
    p2Run.issues.push(issue);
    if (repaired) {
      p2Run.auto_repairs_count += 1;
    }
  };

  const emitStage = async (
    stageId: NotificationStageId,
    status: NotificationStatus,
    detail: string,
    shotMeta?: { shotNumber?: number | null; shotId?: string | null; task?: string }
  ) => {
    const def = PROCESS_02_STAGES.find((s) => s.stage_id === stageId)!;
    const ts = nowIso();
    const taskLabel = shotMeta?.task ?? detail;

    trackingCtx.currentStageId = stageId;
    trackingCtx.currentTask = taskLabel;
    if (shotMeta && shotMeta.shotNumber !== undefined) {
      trackingCtx.currentShotNumber = shotMeta.shotNumber;
    }
    if (shotMeta && shotMeta.shotId !== undefined) {
      trackingCtx.currentShotId = shotMeta.shotId;
    }
    if (status === 'completed') {
      completedStages.add(stageId);
      p2Run.last_completed_stage_id = stageId;
    }
    syncTrackingArrays();

    const event: WorkflowNotificationEvent = {
      id: `${runId}_S${String(def.stage_number).padStart(2, '0')}_${status}`,
      stage_id: stageId,
      stage_number: def.stage_number,
      label: def.label,
      status,
      detail,
      timestamp: ts,
      acknowledged: false,
    };

    p2Run.current_stage_id = stageId;
    p2Run.current_stage_number = def.stage_number;
    p2Run.current_shot_number = trackingCtx.currentShotNumber;
    p2Run.current_task = taskLabel;
    p2Run.stages = p2Run.stages.map((st) =>
      st.stage_id === stageId ? { ...st, status, detail, timestamp: ts } : st
    );

    if (status === 'failed' || status === 'blocked') {
      p2Run.status = 'ERROR';
      p2Run.error_message = detail;
    } else if (stageId === 'final_output_ready' && status === 'completed') {
      p2Run.status = 'COMPLETED';
      p2Run.completed_at = ts;
    }

    p2Run.progress_percent = computeProcessProgressPercent(
      'process_02',
      trackingCtx.completedStageIds,
      p2Run.status,
      stageId
    );

    if (status === 'completed' || status === 'processing') {
      p2Run.checkpoint = buildProcessCheckpoint(project, 'process_02', trackingCtx, p2Run.status);
    }

    persistP2RunToProject();

    const existingIdx = project.workflow_activity.findIndex((item) => item.stage_id === stageId);
    if (existingIdx >= 0) {
      project.workflow_activity[existingIdx] = event;
    } else {
      project.workflow_activity.push(event);
    }

    project.project.updated_at = ts;
    if (options.onProgress) {
      await options.onProgress(event, structuredClone(project));
    }
  };

  const checkControlInterrupt = async (
    stageId: NotificationStageId,
    currentTask: string,
    shotNumber: number | null = trackingCtx.currentShotNumber,
    shotId: string | null = trackingCtx.currentShotId
  ): Promise<AutomatedPipelineResult | null> => {
    const requested = options.controlSignal?.getRequestedAction() ?? 'none';
    if (requested === 'none') return null;

    syncTrackingArrays();
    trackingCtx.currentStageId = stageId;
    trackingCtx.currentTask = currentTask;
    trackingCtx.currentShotNumber = shotNumber;
    trackingCtx.currentShotId = shotId;
    const def = PROCESS_02_STAGES.find((s) => s.stage_id === stageId)!;

    if (requested === 'cancel') {
      project = cancelProcessRunInProject(project, 'process_02', trackingCtx);
      const cancelEvent: WorkflowNotificationEvent = {
        id: `${runId}_S${String(def.stage_number).padStart(2, '0')}_cancelled`,
        stage_id: stageId,
        stage_number: def.stage_number,
        label: def.label,
        status: 'cancelled',
        detail: `Process 02 cancelled at Stage ${def.stage_number}: ${currentTask}`,
        timestamp: nowIso(),
        acknowledged: false,
      };
      if (options.onProgress) {
        await options.onProgress(cancelEvent, structuredClone(project));
      }
      return {
        project,
        completed: false,
        paused: false,
        cancelled: true,
        checkpoint: project.process_architecture?.process_02_run?.checkpoint ?? null,
      };
    }

    project = pauseProcessRunInProject(project, 'process_02', trackingCtx);
    const pauseEvent: WorkflowNotificationEvent = {
      id: `${runId}_S${String(def.stage_number).padStart(2, '0')}_paused`,
      stage_id: stageId,
      stage_number: def.stage_number,
      label: def.label,
      status: 'paused',
      detail: `Process 02 paused at Stage ${def.stage_number}: ${currentTask}`,
      timestamp: nowIso(),
      acknowledged: false,
    };
    if (options.onProgress) {
      await options.onProgress(pauseEvent, structuredClone(project));
    }
    return {
      project,
      completed: false,
      paused: true,
      cancelled: false,
      checkpoint: project.process_architecture?.process_02_run?.checkpoint ?? null,
    };
  };

  const failStage = async (
    stageId: NotificationStageId,
    status: 'failed' | 'blocked',
    reason: string
  ): Promise<AutomatedPipelineResult> => {
    recordIssue(stageId, 'CRITICAL', reason, false);
    const prevSt = p2Run.status;
    p2Run.status = 'ERROR';
    p2Run.error_message = reason;
    appendProcessHistory(project, p2Run, 'ERROR', prevSt, 'ERROR', stageId, reason);
    project.workflow.generation_status = 'failed';
    await emitStage(stageId, status, reason);
    return {
      project,
      completed: false,
      paused: false,
      cancelled: false,
      checkpoint: p2Run.checkpoint ?? null,
      blockedReason: reason,
    };
  };

  try {
    const hasRawIdea = Boolean(project.story_input.raw_idea.trim());

    // Build an adaptation view backed strictly by the IMMUTABLE ApprovedNovelSnapshot chapters & frozen visualStyleConfig
    const effectiveVisualStyle = normalizeVisualStyleConfig(
      options.visualStyleConfig ?? approvedSnapshot.visualStyleConfig ?? project.visualStyleConfig
    );
    const snapshotAdapterProject: NovelProject = structuredClone(project);
    snapshotAdapterProject.visualStyleConfig = effectiveVisualStyle;
    const styledProjectView: NovelProject = {
      ...project,
      visualStyleConfig: effectiveVisualStyle,
    };
    snapshotAdapterProject.chapters = approvedSnapshot.chapters.map((snapCh) => {
      const existingCh = project.chapters.find((c) => c.chapter_id === snapCh.chapter_id);
      return {
        chapter_id: snapCh.chapter_id,
        chapter_number: snapCh.chapter_number,
        title: snapCh.title,
        objective: existingCh?.objective || snapCh.summary || snapCh.title,
        status: 'completed',
        approval_status: 'approved',
        chapter_summary: snapCh.summary,
        chapter_ending: existingCh?.chapter_ending || snapCh.summary,
        approved_version_id: approvedSnapshot.version_id ?? 'NVER_001',
        approved_at: approvedSnapshot.approved_at,
        parts: [
          {
            part_id: `${snapCh.chapter_id}_PART_001`,
            part_number: 1,
            title: snapCh.title,
            narrative_objective: snapCh.summary,
            version_id: approvedSnapshot.version_id ?? 'NVER_001',
            version_number: 1,
            status: 'approved',
            approval_status: 'approved',
            novel_text: project.production_mode === 'direct_video' ? '' : snapCh.compiled_text,
            opening_state: existingCh?.parts[0]?.opening_state || '',
            ending_state: existingCh?.parts[existingCh.parts.length - 1]?.ending_state || snapCh.summary,
            part_summary: snapCh.summary,
            estimated_length: `${snapCh.word_count} words`,
            continuity_report: { status: 'passed', checked_at: approvedSnapshot.approved_at, issues: [] },
            quality_report: {
              score: 92,
              status: 'evaluated',
              overall_result: 'EXCELLENT',
              strengths: [],
              weaknesses: [],
              required_corrections: [],
              optional_improvements: [],
            },
            memory_update_proposal: {
              new_facts: [],
              character_changes: [],
              timeline_events: [],
              plot_thread_changes: [],
              location_changes: [],
              object_changes: [],
            },
            approved_at: approvedSnapshot.approved_at,
            versions: [],
          },
        ],
      };
    });

    // STAGE 7: Converting Selected Chapter into Screenplay (using complete novel as read-only context)
    if (!completedStages.has('converting_novel_into_screenplay')) {
      const preCheck = await checkControlInterrupt(
        'converting_novel_into_screenplay',
        `Adapting selected Chapter ${selectedSnapCh.chapter_number} (${selectedSnapCh.chapter_id}) into screenplay`
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('converting_novel_into_screenplay');
      await emitStage(
        'converting_novel_into_screenplay',
        'processing',
        `Adapting selected Chapter ${selectedSnapCh.chapter_number} (${selectedSnapCh.title}) into screenplay with full novel context`
      );

      if (!completedScreenplayChapterIds.has(selectedSnapCh.chapter_id)) {
        const taskDesc = `Adapting Approved Chapter ${selectedSnapCh.chapter_number} into Screenplay`;
        const chCheck = await checkControlInterrupt('converting_novel_into_screenplay', taskDesc);
        if (chCheck) return chCheck;

        options.onStageExecute?.('converting_novel_into_screenplay', selectedSnapCh.chapter_id);
        await wait(subStepDelayMs, options.controlSignal);

        const postChCheck = await checkControlInterrupt('converting_novel_into_screenplay', taskDesc);
        if (postChCheck) return postChCheck;

        snapshotAdapterProject.scenes = isResuming
          ? project.scenes
          : project.scenes.filter((sc) => sc.source_chapter_id !== selectedSnapCh.chapter_id);
        snapshotAdapterProject.used_ids = project.used_ids;
        const convertScenes = requireLiveGenerator(options.aiGenerators?.convertChapterToScenes, `adapting Chapter ${selectedSnapCh.chapter_number} into scenes`);
        const rawScenes = await convertScenes(
          snapshotAdapterProject,
          selectedSnapCh.chapter_id
        );
        const afterScenesCheck = await checkControlInterrupt('converting_novel_into_screenplay', taskDesc);
        if (afterScenesCheck) return afterScenesCheck;

        if (!Array.isArray(rawScenes) || rawScenes.length === 0) {
          return await failStage(
            'converting_novel_into_screenplay',
            'failed',
            `Scene conversion returned no valid scenes for Chapter "${selectedSnapCh.chapter_id}". Existing Chapter scenes were preserved.`
          );
        }


        const invalidChapterScene = rawScenes.find(
          (scene) => scene.source_chapter_id?.trim() !== selectedSnapCh.chapter_id
        );
        if (invalidChapterScene) {
          return await failStage(
            'converting_novel_into_screenplay',
            'failed',
            `Scene ${invalidChapterScene.scene_id || '(missing ID)'} references Chapter "${invalidChapterScene.source_chapter_id || '(missing)'}" instead of selected Chapter "${selectedSnapCh.chapter_id}". Existing Chapter scenes were preserved.`
          );
        }

        if (!isResuming) {
          const oldTargetSceneIds = new Set(
            project.scenes
              .filter((sc) => sc.source_chapter_id === selectedSnapCh.chapter_id)
              .map((sc) => sc.scene_id)
          );
          project.scenes = project.scenes.filter(
            (sc) => sc.source_chapter_id !== selectedSnapCh.chapter_id
          );
          project.shots = project.shots.filter((sh) => !oldTargetSceneIds.has(sh.scene_id));
        }

        const approvedBpVer = !project.story_blueprint?.migration_review_required
          ? resolveApprovedBlueprintVersion(project.story_blueprint)
          : null;
        const bpProvenance = approvedBpVer
          ? {
              blueprint_version_number: approvedBpVer.version_number,
              blueprint_version_id: approvedBpVer.version_id,
              blueprint_content_hash: approvedBpVer.content_hash,
              recorded_at: project.story_blueprint?.approved_at || nowIso(),
            }
          : null;
        const converted = rawScenes.map((sc) =>
          stampSceneCanonProvenance(
            {
              ...sc,
              source_tag: (hasRawIdea ? 'USER INPUT' : 'AI GENERATED') as
                | 'USER INPUT'
                | 'AI GENERATED',
            },
            bpProvenance
          )
        );
        project.used_ids = snapshotAdapterProject.used_ids;
        replaceChapterScenes(converted);
        completedScreenplayChapterIds.add(selectedSnapCh.chapter_id);
        await emitStage('converting_novel_into_screenplay', 'processing', taskDesc, {
          task: taskDesc,
        });
      }

      project.workflow.current_stage = 'ready_for_screenplay';

      await emitStage(
        'converting_novel_into_screenplay',
        'completed',
        `Converted Chapter ${selectedSnapCh.chapter_number} (${selectedSnapCh.chapter_id}) into ${getChapterScenes().length} screenplay sequences`
      );
    }

    // STAGE 8: Breaking Down Scenes
    if (!completedStages.has('breaking_down_scenes')) {
      const preCheck = await checkControlInterrupt(
        'breaking_down_scenes',
        `Validating scenes for Chapter ${selectedSnapCh.chapter_number}`
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('breaking_down_scenes');
      await emitStage(
        'breaking_down_scenes',
        'processing',
        `Validating scene locations, time-of-day, and character presence for Chapter ${selectedSnapCh.chapter_number}`
      );
      await wait(stepDelayMs, options.controlSignal);

      const postWaitCheck = await checkControlInterrupt(
        'breaking_down_scenes',
        'Structuring production scenes'
      );
      if (postWaitCheck) return postWaitCheck;

      const chapterScenes = getChapterScenes();
      if (chapterScenes.length === 0) {
        return await failStage(
          'breaking_down_scenes',
          'failed',
          `Scene breakdown produced 0 scenes for Chapter ${selectedSnapCh.chapter_id}.`
        );
      }

      const updatedChapterScenes = chapterScenes.map((sc) => {
        const scCheck = validateSceneForAutomation(sc, project);
        if (scCheck.valid) return sc;
        recordIssue(
          'breaking_down_scenes',
          'MINOR',
          `Repaired missing scene metadata on ${sc.scene_id}.`,
          true
        );
        return {
          ...sc,
          location: sc.location.trim() || project.world.locations[0]?.name || 'Yangon Location',
          characters:
            sc.characters.length > 0
              ? sc.characters
              : approvedSnapshot.character_names.length > 0
              ? approvedSnapshot.character_names
              : project.characters.map((c) => c.character_name),
          action: sc.action.trim() || sc.scene_description.trim() || 'Character advances key dramatic beat.',
          updated_at: nowIso(),
        };
      });
      replaceChapterScenes(updatedChapterScenes);
      // Keep the styled generator view aligned with the newly committed Stage 8 scene array.
      styledProjectView.scenes = project.scenes;
      styledProjectView.shots = project.shots;
      styledProjectView.used_ids = project.used_ids;

      await emitStage(
        'breaking_down_scenes',
        'completed',
        `Structured & validated ${updatedChapterScenes.length} production scenes for Chapter ${selectedSnapCh.chapter_number}`
      );
    }

    // STAGE 9: Breaking Down Shots
    if (!completedStages.has('breaking_down_shots')) {
      const preCheck = await checkControlInterrupt(
        'breaking_down_shots',
        `Designing shot-by-shot visual breakdown for Chapter ${selectedSnapCh.chapter_number}`
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('breaking_down_shots');
      await emitStage(
        'breaking_down_shots',
        'processing',
        `Designing shot-by-shot visual breakdown with camera coverage for Chapter ${selectedSnapCh.chapter_number}`
      );

      const chapterScenes = getChapterScenes();
      const invalidChapterScene = chapterScenes.find(
        (scene) =>
          scene.source_chapter_id !== selectedSnapCh.chapter_id ||
          typeof scene.scene_id !== 'string' ||
          !scene.scene_id.trim()
      );
      const eligibleScenes = chapterScenes.filter(
        (scene) => !completedShotSceneIds.has(scene.scene_id)
      );
      const skippedScenes = chapterScenes.length - eligibleScenes.length;
      let generatedShotCount = 0;

      if (invalidChapterScene) {
        return await failStage(
          'breaking_down_shots',
          'failed',
          `Stage 9 Scene ownership pre-check failed: chapterScenes=${chapterScenes.length}, eligibleScenes=${eligibleScenes.length}, skippedScenes=${skippedScenes}; invalidSceneId=${invalidChapterScene.scene_id || '(missing)'}, sourceChapterId=${invalidChapterScene.source_chapter_id || '(missing)'}, expectedChapterId=${selectedSnapCh.chapter_id}.`
        );
      }

      for (const sc of eligibleScenes) {
        const taskDesc = `Designing shots for Scene ${sc.scene_number}: ${sc.scene_title}`;
        const currentChShots = getChapterShots();
        const scCheck = await checkControlInterrupt(
          'breaking_down_shots',
          taskDesc,
          currentChShots.length > 0 ? currentChShots.length : 1
        );
        if (scCheck) return scCheck;

        options.onStageExecute?.('breaking_down_shots', sc.scene_id);
        await wait(subStepDelayMs, options.controlSignal);

        const postScCheck = await checkControlInterrupt(
          'breaking_down_shots',
          taskDesc,
          currentChShots.length > 0 ? currentChShots.length : 1
        );
        if (postScCheck) return postScCheck;

        let rawGeneratedShots: ShotRecord[];
        try {
          const genShots = requireLiveGenerator(
            options.aiGenerators?.generateShotsForScene,
            `designing shots for Scene ${sc.scene_number}`
          );
          // Stage 7/8 replace project.scenes; the original shallow view predates that handoff.
          styledProjectView.scenes = project.scenes;
          styledProjectView.shots = project.shots;
          styledProjectView.used_ids = project.used_ids;
          rawGeneratedShots = await genShots(styledProjectView, sc);
        } catch (error) {
          if (isAbortOrCancellationError(error)) throw error;
          const generatorReason = error instanceof Error ? error.message : String(error);
          return await failStage(
            'breaking_down_shots',
            'failed',
            `Stage 9 shot generator failed for Scene ${sc.scene_id}: chapterScenes=${chapterScenes.length}, eligibleScenes=${eligibleScenes.length}, skippedScenes=${skippedScenes}; generatorError=${generatorReason}`
          );
        }

        const afterShotsCheck = await checkControlInterrupt(
          'breaking_down_shots',
          taskDesc,
          currentChShots.length > 0 ? currentChShots.length : 1
        );
        if (afterShotsCheck) return afterShotsCheck;

        if (!Array.isArray(rawGeneratedShots) || rawGeneratedShots.length === 0) {
          return await failStage(
            'breaking_down_shots',
            'failed',
            `Stage 9 shot generator returned 0 shots for Scene ${sc.scene_id}: chapterScenes=${chapterScenes.length}, eligibleScenes=${eligibleScenes.length}, skippedScenes=${skippedScenes}, generatedShots=0; existing chapter shots were preserved.`
          );
        }

        const invalidSceneShot = rawGeneratedShots.find(
          (shot) => shot.scene_id !== sc.scene_id
        );
        if (invalidSceneShot) {
          return await failStage(
            'breaking_down_shots',
            'failed',
            `Stage 9 rejected Shot ${invalidSceneShot.shot_id || '(missing ID)'} because scene_id=${invalidSceneShot.scene_id || '(missing)'} does not match owning Scene ${sc.scene_id}: chapterScenes=${chapterScenes.length}, eligibleScenes=${eligibleScenes.length}, skippedScenes=${skippedScenes}. No generated Shots were committed.`
          );
        }

        const approvedBpVerForShots = !project.story_blueprint?.migration_review_required
          ? resolveApprovedBlueprintVersion(project.story_blueprint)
          : null;
        const shotBpProvenance = approvedBpVerForShots
          ? {
              blueprint_version_number: approvedBpVerForShots.version_number,
              blueprint_version_id: approvedBpVerForShots.version_id,
              blueprint_content_hash: approvedBpVerForShots.content_hash,
              recorded_at: project.story_blueprint?.approved_at || nowIso(),
            }
          : null;
        const generatedShots = rawGeneratedShots.map((shot) =>
          stampShotCanonProvenance(
            {
              ...shot,
              source_tag: (hasRawIdea ? 'USER INPUT' : 'AI GENERATED') as
                | 'USER INPUT'
                | 'AI GENERATED',
            },
            shotBpProvenance
          )
        );
        const existingOtherShots = project.shots.filter((shot) => shot.scene_id !== sc.scene_id);
        project.shots = [...existingOtherShots, ...generatedShots];
        styledProjectView.shots = project.shots;
        completedShotSceneIds.add(sc.scene_id);
        generatedShotCount += generatedShots.length;

        const lastShot = generatedShots[generatedShots.length - 1];
        await emitStage('breaking_down_shots', 'processing', taskDesc, {
          shotNumber: lastShot?.shot_number ?? getChapterShots().length,
          shotId: lastShot?.shot_id ?? null,
          task: taskDesc,
        });
      }

      const chapterShotsAfterStage9 = getChapterShots();
      if (chapterShotsAfterStage9.length === 0) {
        const noShotReason = chapterScenes.length === 0
          ? 'no Chapter-owned Scenes reached Stage 9'
          : eligibleScenes.length === 0
            ? 'all Chapter Scenes were already marked completed in the Process 02 checkpoint, but no Chapter-owned Shots are present'
            : 'eligible Scene processing completed without persisting a Chapter-owned Shot';
        return await failStage(
          'breaking_down_shots',
          'failed',
          `Stage 9 produced 0 Chapter-owned Shots for Chapter ${selectedSnapCh.chapter_id}: chapterScenes=${chapterScenes.length}, eligibleScenes=${eligibleScenes.length}, skippedScenes=${skippedScenes}, generatedShots=${generatedShotCount}; reason=${noShotReason}.`
        );
      }

      await emitStage(
        'breaking_down_shots',
        'completed',
        `Planned ${chapterShotsAfterStage9.length} individual cinematic shots across ${chapterScenes.length} scenes (eligible=${eligibleScenes.length}, skipped=${skippedScenes})`
      );
    }

    // STAGE 10: Generating First Frame Prompts
    if (!completedStages.has('generating_first_frame_prompts')) {
      const preCheck = await checkControlInterrupt(
        'generating_first_frame_prompts',
        'Generating Box 1 First Frame image prompts'
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('generating_first_frame_prompts');
      await emitStage(
        'generating_first_frame_prompts',
        'processing',
        'Generating Box 1 First Frame image prompts with locked character & wardrobe identity'
      );

      const chapterShots = getChapterShots();
      for (let i = 0; i < chapterShots.length; i += 1) {
        const sh = chapterShots[i];
        if (completedFirstFrameShotIds.has(sh.shot_id)) continue;
        const taskDesc = `Generating First Frame Prompt · Shot ${i + 1} of ${chapterShots.length} (${sh.shot_id})`;
        const shCheck = await checkControlInterrupt(
          'generating_first_frame_prompts',
          taskDesc,
          sh.shot_number,
          sh.shot_id
        );
        if (shCheck) return shCheck;

        options.onStageExecute?.('generating_first_frame_prompts', sh.shot_id);
        await wait(subStepDelayMs, options.controlSignal);

        const postShCheck = await checkControlInterrupt(
          'generating_first_frame_prompts',
          taskDesc,
          sh.shot_number,
          sh.shot_id
        );
        if (postShCheck) return postShCheck;

        const scene = project.scenes.find((s) => s.scene_id === sh.scene_id);
        const updatedShot = ensureFirstFramePrompt(styledProjectView, sh, scene);
        const globalIdx = project.shots.findIndex((s) => s.shot_id === sh.shot_id);
        if (globalIdx >= 0) project.shots[globalIdx] = updatedShot;
        completedFirstFrameShotIds.add(sh.shot_id);

        await emitStage('generating_first_frame_prompts', 'processing', taskDesc, {
          shotNumber: sh.shot_number,
          shotId: sh.shot_id,
          task: taskDesc,
        });
      }

      await emitStage(
        'generating_first_frame_prompts',
        'completed',
        `Generated First Frame image prompts for ${getChapterShots().length} shots`
      );
    }

    // STAGE 11: Generating Last Frame Prompts
    if (!completedStages.has('generating_last_frame_prompts')) {
      const preCheck = await checkControlInterrupt(
        'generating_last_frame_prompts',
        'Generating Box 2 Last Frame image prompts'
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('generating_last_frame_prompts');
      await emitStage(
        'generating_last_frame_prompts',
        'processing',
        'Generating Box 2 Last Frame image prompts preserving end-of-action continuity'
      );

      const chapterShots = getChapterShots();
      for (let i = 0; i < chapterShots.length; i += 1) {
        const sh = chapterShots[i];
        if (completedLastFrameShotIds.has(sh.shot_id)) continue;
        const taskDesc = `Generating Last Frame Prompt · Shot ${i + 1} of ${chapterShots.length} (${sh.shot_id})`;
        const shCheck = await checkControlInterrupt(
          'generating_last_frame_prompts',
          taskDesc,
          sh.shot_number,
          sh.shot_id
        );
        if (shCheck) return shCheck;

        options.onStageExecute?.('generating_last_frame_prompts', sh.shot_id);
        await wait(subStepDelayMs, options.controlSignal);

        const postShCheck = await checkControlInterrupt(
          'generating_last_frame_prompts',
          taskDesc,
          sh.shot_number,
          sh.shot_id
        );
        if (postShCheck) return postShCheck;

        const scene = project.scenes.find((s) => s.scene_id === sh.scene_id);
        const updatedShot = ensureLastFramePrompt(styledProjectView, sh, scene);
        const globalIdx = project.shots.findIndex((s) => s.shot_id === sh.shot_id);
        if (globalIdx >= 0) project.shots[globalIdx] = updatedShot;
        completedLastFrameShotIds.add(sh.shot_id);

        await emitStage('generating_last_frame_prompts', 'processing', taskDesc, {
          shotNumber: sh.shot_number,
          shotId: sh.shot_id,
          task: taskDesc,
        });
      }

      await emitStage(
        'generating_last_frame_prompts',
        'completed',
        `Generated Last Frame image prompts for ${getChapterShots().length} shots`
      );
    }

    // STAGE 12: Generating Motion & Cinematic Prompts
    if (!completedStages.has('generating_motion_cinematic_prompts')) {
      const preCheck = await checkControlInterrupt(
        'generating_motion_cinematic_prompts',
        'Assembling Box 3 Complete Motion & Cinematic Prompts'
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('generating_motion_cinematic_prompts');
      await emitStage(
        'generating_motion_cinematic_prompts',
        'processing',
        'Assembling Box 3 Complete Motion & Cinematic Prompts (timed actions, audio, camera & lighting)'
      );

      const chapterShots = getChapterShots();
      for (let i = 0; i < chapterShots.length; i += 1) {
        const sh = chapterShots[i];
        if (completedMotionShotIds.has(sh.shot_id)) continue;
        const taskDesc = `Generating Motion & Cinematic Prompt · Shot ${i + 1} of ${chapterShots.length} (${sh.shot_id})`;
        const shCheck = await checkControlInterrupt(
          'generating_motion_cinematic_prompts',
          taskDesc,
          sh.shot_number,
          sh.shot_id
        );
        if (shCheck) return shCheck;

        options.onStageExecute?.('generating_motion_cinematic_prompts', sh.shot_id);
        await wait(subStepDelayMs, options.controlSignal);

        const postShCheck = await checkControlInterrupt(
          'generating_motion_cinematic_prompts',
          taskDesc,
          sh.shot_number,
          sh.shot_id
        );
        if (postShCheck) return postShCheck;

        const scene = project.scenes.find((s) => s.scene_id === sh.scene_id);
        const updatedShot = ensureBox3Fields(styledProjectView, sh, scene);
        const globalIdx = project.shots.findIndex((s) => s.shot_id === sh.shot_id);
        if (globalIdx >= 0) project.shots[globalIdx] = updatedShot;
        completedMotionShotIds.add(sh.shot_id);

        await emitStage('generating_motion_cinematic_prompts', 'processing', taskDesc, {
          shotNumber: sh.shot_number,
          shotId: sh.shot_id,
          task: taskDesc,
        });
      }

      // Ground ONLY selected chapter's scenes & shots with Cinematic Intelligence while preserving other chapters' CI entries
      const scopedScenesBeforeCi = getChapterScenes();
      const scopedShotsBeforeCi = getChapterShots();
      const ciApplied = applyCinematicIntelligenceToScenesAndShots(
        snapshotAdapterProject,
        scopedScenesBeforeCi,
        scopedShotsBeforeCi,
        approvedSnapshot.cinematic_intelligence ?? project.cinematic_intelligence
      );
      const prevCi = project.cinematic_intelligence;
      if (prevCi && (project.scenes.length > scopedScenesBeforeCi.length || project.shots.length > scopedShotsBeforeCi.length)) {
        const chapterSceneIds = new Set(scopedScenesBeforeCi.map((s) => s.scene_id));
        const chapterShotIds = new Set(scopedShotsBeforeCi.map((s) => s.shot_id));
        const otherEnvs = prevCi.environments.filter((e) => !chapterSceneIds.has(e.scene_id ?? ''));
        const otherProps = prevCi.prop_changes.filter((p) => !chapterShotIds.has(p.shot_id ?? ''));
        const otherSeqs = prevCi.action_sequences.filter((seq) => !chapterSceneIds.has(seq.scene_id ?? ''));
        const otherBeats = prevCi.action_beats.filter((b) => !chapterShotIds.has(b.shot_id ?? '') && !chapterSceneIds.has(b.scene_id ?? ''));
        const otherFrames = prevCi.frame_states.filter((f) => !chapterShotIds.has(f.shot_id));
        const otherFindings = prevCi.continuity_findings.filter(
          (cf) => !chapterShotIds.has(cf.affected_shot_id ?? '') && !chapterSceneIds.has(cf.affected_scene_id ?? '')
        );
        const envById = new Map<string, (typeof prevCi.environments)[number]>();
        for (const e of otherEnvs) envById.set(e.environment_id, e);
        for (const e of ciApplied.cinematicIntelligence.environments) envById.set(e.environment_id, e);
        project.cinematic_intelligence = {
          ...ciApplied.cinematicIntelligence,
          environments: Array.from(envById.values()),
          prop_changes: [...otherProps, ...ciApplied.cinematicIntelligence.prop_changes],
          action_sequences: [...otherSeqs, ...ciApplied.cinematicIntelligence.action_sequences],
          action_beats: [...otherBeats, ...ciApplied.cinematicIntelligence.action_beats],
          frame_states: [...otherFrames, ...ciApplied.cinematicIntelligence.frame_states],
          continuity_findings: [
            ...otherFindings,
            ...ciApplied.cinematicIntelligence.continuity_findings,
          ],
        };
      } else {
        project.cinematic_intelligence = ciApplied.cinematicIntelligence;
      }
      replaceChapterScenes(ciApplied.scenes);
      replaceChapterShots(
        analyzeAndApplyShotSequenceTransitions(
          styledProjectView,
          ciApplied.shots,
          ciApplied.scenes,
          { matchAdjacentFrames: true }
        )
      );

      await emitStage(
        'generating_motion_cinematic_prompts',
        'completed',
        `Compiled all 8 cinematic, audio, Frame State & shot-transition sections for ${getChapterShots().length} shots`
      );
    }

    // STAGE 13: Running AI Quality Validation
    if (!completedStages.has('running_ai_quality_validation')) {
      const preCheck = await checkControlInterrupt(
        'running_ai_quality_validation',
        'Validating scenes, 3-box shots, and sequence continuity'
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('running_ai_quality_validation');
      await emitStage(
        'running_ai_quality_validation',
        'processing',
        `Validating scenes, 3-box shot outputs, and sequence continuity for Chapter ${selectedSnapCh.chapter_number}`
      );
      await wait(stepDelayMs, options.controlSignal);

      const postWaitCheck = await checkControlInterrupt(
        'running_ai_quality_validation',
        'Auditing shot-to-shot sequence continuity'
      );
      if (postWaitCheck) return postWaitCheck;

      const invalidShotIds = new Set<string>();
      const unrecoverableShotIds = new Set<string>();
      const validatedShots: ShotRecord[] = [];
      const chapterScenes = getChapterScenes();
      const chapterShots = getChapterShots();

      for (const sh of chapterShots) {
        let shotCandidate = stripNonEnglishAtomicActionSequence(sh, project);
        if (
          options.faultInjector?.corruptStage === 'running_ai_quality_validation' &&
          sh.shot_number === chapterShots[0]?.shot_number
        ) {
          shotCandidate = { ...shotCandidate, first_frame_prompt: '', motion_prompt: '' };
          if (options.faultInjector.unrecoverable) {
            unrecoverableShotIds.add(sh.shot_id);
          }
        }

        let shotCheck = validateShotForAutomation(shotCandidate, project);
        if (!shotCheck.valid) {
          if (
            options.faultInjector?.corruptStage === 'running_ai_quality_validation' &&
            options.faultInjector.unrecoverable
          ) {
            invalidShotIds.add(shotCandidate.shot_id);
            validatedShots.push({ ...shotCandidate, approval_status: 'needs_revision' });
            recordIssue(
              'running_ai_quality_validation',
              'CRITICAL',
              `Shot ${shotCandidate.shot_id} failed validation: ${shotCheck.reasons.join(' ')}`,
              false
            );
            continue;
          }

          const scene = chapterScenes.find((s) => s.scene_id === shotCandidate.scene_id);
          shotCandidate = ensureBox3Fields(
            styledProjectView,
            ensureLastFramePrompt(
              styledProjectView,
              ensureFirstFramePrompt(styledProjectView, shotCandidate, scene),
              scene
            ),
            scene
          );
          shotCandidate = {
            ...shotCandidate,
            transition_continuity: shotCandidate.transition_continuity ?? sh.transition_continuity,
          };
          shotCheck = validateShotForAutomation(shotCandidate, project);
          if (!shotCheck.valid) {
            invalidShotIds.add(shotCandidate.shot_id);
            validatedShots.push({ ...shotCandidate, approval_status: 'needs_revision' });
            recordIssue(
              'running_ai_quality_validation',
              'CRITICAL',
              `Shot ${shotCandidate.shot_id} remained invalid after repair.`,
              false
            );
            continue;
          }
          recordIssue(
            'running_ai_quality_validation',
            'MAJOR',
            `Auto-repaired incomplete prompts on ${shotCandidate.shot_id}.`,
            true
          );
        }
        if (shotCheck.valid && shotCheck.reasons.length > 0) {
          for (const reason of shotCheck.reasons) {
            recordIssue(
              'running_ai_quality_validation',
              'MINOR',
              `[Soft-pass validation] ${reason}`,
              false
            );
          }
        }
        validatedShots.push(shotCandidate);
      }

      replaceChapterShots(validatedShots);

      if (invalidShotIds.size > 0) {
        return await failStage(
          'running_ai_quality_validation',
          'blocked',
          `${invalidShotIds.size} shot(s) failed quality validation and could not be repaired.`
        );
      }

      const sequenceAudit = autoCorrectAndRevalidateShotSequence(
        styledProjectView,
        getChapterShots(),
        chapterScenes,
        { maxPasses: 3, unrecoverableShotIds }
      );
      const sequenceCarriedShots = carryForwardSequenceContinuityIssues(
        sequenceAudit.shots,
        sequenceAudit.remainingIssues
      );
      replaceChapterShots(sequenceCarriedShots);

      for (const repair of sequenceAudit.repairs) {
        recordIssue(
          'running_ai_quality_validation',
          'MAJOR',
          `Sequence continuity repair on ${repair.shotId}: ${repair.reason}`,
          true
        );
      }

      if (!sequenceAudit.passed) {
        for (const rem of sequenceAudit.remainingIssues) {
          recordIssue(
            'running_ai_quality_validation',
            'MAJOR',
            `[Non-blocking sequence continuity] ${rem.message}`,
            false
          );
        }
      }

      if (project.cinematic_intelligence) {
        const chapterSceneIds = new Set(chapterScenes.map((s) => s.scene_id));
        const finalChapterShots = getChapterShots();
        const chapterShotIds = new Set(finalChapterShots.map((s) => s.shot_id));
        const chapterScopedCi = {
          ...project.cinematic_intelligence,
          action_sequences: project.cinematic_intelligence.action_sequences.filter(
            (seq) =>
              !seq.shot_id ||
              chapterShotIds.has(seq.shot_id) ||
              (seq.scene_id !== null && chapterSceneIds.has(seq.scene_id))
          ),
          action_beats: project.cinematic_intelligence.action_beats.filter(
            (b) =>
              !b.shot_id ||
              chapterShotIds.has(b.shot_id) ||
              (b.scene_id !== null && chapterSceneIds.has(b.scene_id))
          ),
          frame_states: project.cinematic_intelligence.frame_states.filter(
            (f) => chapterShotIds.has(f.shot_id) || chapterSceneIds.has(f.scene_id)
          ),
          prop_changes: project.cinematic_intelligence.prop_changes.filter((p) =>
            Boolean(p.shot_id && chapterShotIds.has(p.shot_id))
          ),
        };
        const ciFindings = carryForwardCinematicContinuityFindings(
          effectiveVisualStyle.continuitySettings.enabled
            ? validateCinematicContinuity(
                chapterScopedCi,
                {
                  shots: finalChapterShots,
                  scenes: chapterScenes,
                },
                effectiveVisualStyle.continuitySettings
              )
            : []
        );
        const otherFindings = project.cinematic_intelligence.continuity_findings.filter((cf) => {
          if (cf.affected_shot_id && chapterShotIds.has(cf.affected_shot_id)) return false;
          if (cf.affected_scene_id && chapterSceneIds.has(cf.affected_scene_id)) return false;
          if (!cf.affected_shot_id && !cf.affected_scene_id) return false;
          return true;
        });
        const mergedFindings = [...otherFindings, ...ciFindings];
        project.cinematic_intelligence = {
          ...project.cinematic_intelligence,
          continuity_findings: mergedFindings,
          unresolved_ambiguities_count: mergedFindings.filter(
            (f) => f.requires_user_review && !f.resolved
          ).length,
          last_validated_at: nowIso(),
        };
        for (const cf of ciFindings) {
          if (!cf.resolved) {
            recordIssue(
              'running_ai_quality_validation',
              'MAJOR',
              `[Non-blocking cinematic continuity] ${cf.message}`,
              false
            );
          }
        }
      }

      await emitStage(
        'running_ai_quality_validation',
        'completed',
        `Quality & shot-to-shot continuity audit passed across ${chapterScenes.length} scenes and ${getChapterShots().length} shots`
      );
    }

    // STAGE 14: Automatically Finalizing Valid Outputs (no second user approval gate)
    if (!completedStages.has('automatically_approving_valid_outputs')) {
      const preCheck = await checkControlInterrupt(
        'automatically_approving_valid_outputs',
        'Finalizing validated scenes, screenplay, and shots'
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('automatically_approving_valid_outputs');
      await emitStage(
        'automatically_approving_valid_outputs',
        'processing',
        `Finalizing validated screenplay, scenes, and shots for Chapter ${selectedSnapCh.chapter_number}`
      );
      await wait(stepDelayMs, options.controlSignal);

      const postWaitCheck = await checkControlInterrupt(
        'automatically_approving_valid_outputs',
        'Finalizing validated production outputs'
      );
      if (postWaitCheck) return postWaitCheck;

      const tsApprove = nowIso();
      let approvedShotsCount = 0;
      let blockedApprovalCount = 0;
      let blockedSceneCount = 0;

      const chapterScenes = getChapterScenes();
      const chapterShots = getChapterShots();
      const finalSequenceCheck = validateShotSequenceContinuity(
        styledProjectView,
        chapterShots,
        chapterScenes
      );
      const finalSequenceShots = carryForwardSequenceContinuityIssues(
        chapterShots,
        finalSequenceCheck.issues
      );
      replaceChapterShots(finalSequenceShots);
      for (const issue of finalSequenceCheck.issues) {
        recordIssue(
          'automatically_approving_valid_outputs',
          'MAJOR',
          `[Non-blocking final sequence review] ${issue.message}`,
          false
        );
      }

      replaceChapterScenes(
        chapterScenes.map((sc) => {
          if (validateSceneForAutomation(sc, project).valid) {
            return { ...sc, approval_status: 'approved', updated_at: tsApprove };
          }
          blockedSceneCount += 1;
          return { ...sc, approval_status: 'needs_revision', updated_at: tsApprove };
        })
      );

      replaceChapterShots(
        finalSequenceShots.map((sh) => {
          if (validateShotForAutomation(sh, project).valid) {
            approvedShotsCount += 1;
            return { ...sh, approval_status: 'approved', updated_at: tsApprove };
          }
          blockedApprovalCount += 1;
          return { ...sh, approval_status: 'needs_revision', updated_at: tsApprove };
        })
      );

      if (blockedApprovalCount > 0 || blockedSceneCount > 0) {
        return await failStage(
          'automatically_approving_valid_outputs',
          'blocked',
          `Refused to finalize ${blockedSceneCount} scene(s) and ${blockedApprovalCount} shot(s) with unresolved structural or canon validation issues.`
        );
      }

      project.workflow.screenplay_approval_status = 'approved';
      project.revision_history.push({
        revision_id: allocateId(project, 'REV'),
        timestamp: tsApprove,
        target_type: 'shot',
        target_id: selectedSnapCh.chapter_id,
        version_id: approvedSnapshot.version_id ?? null,
        action: 'AUTOMATED_CHAPTER_FINAL_OUTPUT_READY',
        reason: `Validated Chapter ${selectedSnapCh.chapter_number} (${selectedSnapCh.chapter_id}): ${chapterScenes.length} scenes and ${approvedShotsCount} shots from snapshot ${approvedSnapshot.snapshot_id}.`,
      });

      await emitStage(
        'automatically_approving_valid_outputs',
        'completed',
        `Finalized ${chapterScenes.length} scenes and ${approvedShotsCount} validated shots for Chapter ${selectedSnapCh.chapter_number}`
      );
    }

    // STAGE 15: Preparing Final Production Package
    if (!completedStages.has('preparing_final_production_package')) {
      const preCheck = await checkControlInterrupt(
        'preparing_final_production_package',
        'Packaging strict 3-box Flow AI prompts for selected chapter'
      );
      if (preCheck) return preCheck;

      options.onStageExecute?.('preparing_final_production_package');
      await emitStage(
        'preparing_final_production_package',
        'processing',
        `Packaging strict 3-box Flow AI prompts for Chapter ${selectedSnapCh.chapter_number}`
      );
      await wait(stepDelayMs, options.controlSignal);

      const postWaitCheck = await checkControlInterrupt(
        'preparing_final_production_package',
        'Verifying 3-box Flow AI package'
      );
      if (postWaitCheck) return postWaitCheck;

      const chapterScenes = getChapterScenes();
      const chapterShots = getChapterShots();
      for (const sh of chapterShots) {
        const scene = chapterScenes.find((s) => s.scene_id === sh.scene_id);
        const boxes = formatShotThreeBoxes(sh, scene);
        if (
          !boxes.box1FirstFrame ||
          !boxes.box2LastFrame ||
          !boxes.box3CompleteMotionAndCinematic
        ) {
          return await failStage(
            'preparing_final_production_package',
            'failed',
            `Shot ${sh.shot_id} failed final 3-box package assembly.`
          );
        }
      }

      await emitStage(
        'preparing_final_production_package',
        'completed',
        `Assembled ${chapterShots.length} 3-box shot packages for Chapter ${selectedSnapCh.chapter_number}`
      );
    }

    // STAGE 16: Final Output Ready (STOP HERE — no second approval gate)
    if (!completedStages.has('final_output_ready')) {
      options.onStageExecute?.('final_output_ready');
      project.workflow.generation_status = 'idle';
      project.active_job = null;
      p2Run.status = 'COMPLETED';
      p2Run.completed_at = nowIso();
      const chapterScenes = getChapterScenes();
      const chapterShots = getChapterShots();
      project = upsertChapterCinematicJobRecord(project, {
        chapterId: selectedSnapCh.chapter_id,
        executionId: p2Run.run_id,
        sceneIds: chapterScenes.map((s) => s.scene_id),
        shotIds: chapterShots.map((s) => s.shot_id),
        status: 'completed',
      });
      appendProcessHistory(
        project,
        p2Run,
        'COMPLETED',
        'RUNNING',
        'COMPLETED',
        'final_output_ready',
        `Process 02 completed for Chapter ${selectedSnapCh.chapter_number} (${selectedSnapCh.chapter_id}): ${chapterScenes.length} scenes, ${chapterShots.length} shots ready in Final Output.`
      );

      await emitStage(
        'final_output_ready',
        'completed',
        `Final production ready for Chapter ${selectedSnapCh.chapter_number}: ${chapterScenes.length} scenes, ${chapterShots.length} shots × 3 prompt boxes`,
        { task: 'Final production package ready', shotNumber: chapterShots.length }
      );

      syncTrackingArrays();
      p2Run.progress_percent = 100;
      p2Run.checkpoint = {
        ...buildProcessCheckpoint(project, 'process_02', trackingCtx, 'COMPLETED'),
        progress_percent: 100,
      };
      persistP2RunToProject();
    }

    return {
      project,
      completed: true,
      paused: false,
      cancelled: false,
      checkpoint: p2Run.checkpoint ?? null,
    };
  } catch (err) {
    if (err instanceof AiClientError && err.code === 'MISSING_API_KEY') {
      throw err;
    }
    const requestedAction = options.controlSignal?.getRequestedAction() ?? 'none';
    const currentStage = p2Run.current_stage_id || 'converting_novel_into_screenplay';
    if (requestedAction === 'cancel' || requestedAction === 'pause' || isAbortOrCancellationError(err)) {
      syncTrackingArrays();
      trackingCtx.currentStageId = currentStage;
      if (requestedAction === 'pause') {
        project = pauseProcessRunInProject(project, 'process_02', trackingCtx);
        return {
          project,
          completed: false,
          paused: true,
          cancelled: false,
          checkpoint: project.process_architecture?.process_02_run?.checkpoint ?? null,
        };
      }
      project = cancelProcessRunInProject(project, 'process_02', trackingCtx);
      return {
        project,
        completed: false,
        paused: false,
        cancelled: true,
        checkpoint: project.process_architecture?.process_02_run?.checkpoint ?? null,
      };
    }
    const message = err instanceof Error ? err.message : 'Process 02 workflow execution failed.';
    return await failStage(currentStage, 'failed', message);
  }
}

/**
 * Legacy entrypoint maintained for backward API callers:
 * Executes Process 01 (Stages 1–6) ONLY and stops at AWAITING_USER_APPROVAL.
 * Never auto-approves the novel and never triggers Process 02.
 */
export async function runAutomatedProductionPipeline(
  initialProject: NovelProject,
  options: AutomatedPipelineOptions = {}
): Promise<AutomatedPipelineResult> {
  return runNovelCreationPipeline(initialProject, options);
}


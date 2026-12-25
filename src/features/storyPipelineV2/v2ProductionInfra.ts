import {
  buildBurmeseCharacterEnglishCoreInstruction,
  buildBurmeseSpokenDialogueInstruction,
  loadSpokenDialogueLanguagePack,
  naturalizeBurmeseDialogueLine,
} from '../../core/ai/studioAiClient';
import {
  resolveApprovedCanonContext,
  resolveShotProductionContext,
  stampShotCanonProvenance,
  stampShotCharacterIdentityLock,
} from '../../core/canonContext';
import { formatShotThreeBoxes, type ThreeBoxShotOutput } from '../../core/shotPromptFormatter';
import type { NovelProject, SceneRecord, ShotRecord } from '../../core/types';

export interface V2BurmesePromptInstructions {
  characterEnglishCore: string;
  spokenDialogue: string;
}

/** Reuses the app's curated Burmese language pack and canonical English-core contract. */
export async function buildV2BurmesePromptInstructions(): Promise<V2BurmesePromptInstructions> {
  const pack = await loadSpokenDialogueLanguagePack();
  return {
    characterEnglishCore: buildBurmeseCharacterEnglishCoreInstruction(),
    spokenDialogue: buildBurmeseSpokenDialogueInstruction(pack),
  };
}

/** Naturalizes only an unapproved dialogue line; callers must not use this on approved Stage 4 dialogue. */
export async function naturalizeV2DialogueLine(line: string): Promise<string> {
  const pack = await loadSpokenDialogueLanguagePack();
  return naturalizeBurmeseDialogueLine(line, pack);
}

/** Resolves immutable Blueprint canon, then applies the main pipeline's character/voice/provenance locks. */
export function applyV2ApprovedCanonShotLocks(
  project: NovelProject,
  scene: SceneRecord,
  shot: ShotRecord,
): ShotRecord {
  const canon = resolveApprovedCanonContext(project);
  const context = resolveShotProductionContext(project, scene, shot.shot_id);
  if (
    context.provenance?.blueprint_version_id !== canon.provenance.blueprint_version_id ||
    context.provenance?.blueprint_content_hash !== canon.provenance.blueprint_content_hash
  ) {
    throw new Error('V2 Shot canon context does not match the immutable Approved Blueprint provenance.');
  }
  const identityLocked = stampShotCharacterIdentityLock(shot, context);
  return stampShotCanonProvenance(identityLocked, canon.provenance);
}

/** Keeps V2 final prompt formatting identical to the production three-box formatter. */
export function formatV2ShotThreeBoxes(
  shot: ShotRecord,
  scene?: SceneRecord,
): ThreeBoxShotOutput {
  return formatShotThreeBoxes(shot, scene);
}

import type { CharacterRecord, SceneDialogueLine, SceneRecord } from './types';

export interface CharacterReferenceIssue {
  code: 'UNKNOWN_CHARACTER' | 'AMBIGUOUS_CHARACTER' | 'UNKNOWN_CHARACTER_ID' | 'NAME_ID_MISMATCH' | 'UNKNOWN_DIALOGUE_SPEAKER';
  message: string;
  value: string;
}

/** Resolve only exact normalized names. Substring matching is deliberately forbidden. */
function normalizeCharacterName(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

export function resolveCharacterIdByExactName(
  name: string,
  characters: CharacterRecord[]
): { characterId: string | null; issue?: CharacterReferenceIssue } {
  const normalized = normalizeCharacterName(name);
  const matches = characters.filter((c) => normalizeCharacterName(c.character_name) === normalized);
  if (matches.length === 1) return { characterId: matches[0].character_id };
  if (matches.length > 1) return { characterId: null, issue: { code: 'AMBIGUOUS_CHARACTER', value: name, message: `Character name "${name}" matches multiple canonical records; use an explicit character ID.` } };
  return { characterId: null, issue: { code: 'UNKNOWN_CHARACTER', value: name, message: `Character "${name}" does not match any canonical character exactly.` } };
}

export function normalizeSceneCharacterReferences(
  scene: Pick<SceneRecord, 'characters' | 'character_ids' | 'dialogue'>,
  characters: CharacterRecord[]
): { character_ids: string[]; dialogue: SceneDialogueLine[]; issues: CharacterReferenceIssue[] } {
  const issues: CharacterReferenceIssue[] = [];
  const known = new Map(characters.map((c) => [c.character_id, c]));
  const ids: string[] = [];
  const sceneNameToId = new Map<string, string>();

  for (let i = 0; i < scene.characters.length; i += 1) {
    const name = scene.characters[i];
    const normalizedName = normalizeCharacterName(name);
    const suppliedId = scene.character_ids?.[i];
    let resolvedId: string | null = null;

    if (suppliedId) {
      const record = known.get(suppliedId);
      if (!record) {
        issues.push({ code: 'UNKNOWN_CHARACTER_ID', value: suppliedId, message: `Unknown character ID "${suppliedId}" in scene.` });
        continue;
      }
      if (normalizeCharacterName(record.character_name) !== normalizedName) {
        issues.push({ code: 'NAME_ID_MISMATCH', value: `${suppliedId} / ${name}`, message: `Character ID "${suppliedId}" does not belong to "${name}".` });
        continue;
      }
      resolvedId = suppliedId;
    } else {
      const resolved = resolveCharacterIdByExactName(name, characters);
      if (resolved.characterId) resolvedId = resolved.characterId;
      if (resolved.issue) issues.push(resolved.issue);
    }

    if (!resolvedId) continue;
    const existingNameId = sceneNameToId.get(normalizedName);
    if (existingNameId && existingNameId !== resolvedId) {
      issues.push({ code: 'AMBIGUOUS_CHARACTER', value: name, message: `Scene character name "${name}" resolves to conflicting canonical IDs.` });
      continue;
    }
    if (ids.includes(resolvedId) && existingNameId !== resolvedId) {
      issues.push({ code: 'NAME_ID_MISMATCH', value: resolvedId, message: `Canonical character ID "${resolvedId}" is assigned to more than one scene character.` });
      continue;
    }
    sceneNameToId.set(normalizedName, resolvedId);
    if (!ids.includes(resolvedId)) ids.push(resolvedId);
  }

  if ((scene.character_ids?.length ?? 0) > scene.characters.length) {
    for (const extraId of scene.character_ids!.slice(scene.characters.length)) {
      issues.push({ code: 'NAME_ID_MISMATCH', value: extraId, message: `Scene contains an extra character ID "${extraId}" without a matching character name.` });
    }
  }

  const dialogue = scene.dialogue.map((line) => {
    const normalizedSpeaker = normalizeCharacterName(line.character);
    const sceneSpeakerId = sceneNameToId.get(normalizedSpeaker);
    if (line.character_id) {
      const record = known.get(line.character_id);
      if (!record || normalizeCharacterName(record.character_name) !== normalizedSpeaker) {
        issues.push({ code: record ? 'NAME_ID_MISMATCH' : 'UNKNOWN_CHARACTER_ID', value: line.character_id, message: `Dialogue speaker ID "${line.character_id}" does not resolve to "${line.character}".` });
        return { ...line, character_id: null };
      }
      if (!sceneSpeakerId || sceneSpeakerId !== line.character_id) {
        issues.push({ code: 'UNKNOWN_DIALOGUE_SPEAKER', value: line.character, message: `Dialogue speaker "${line.character}" is not assigned to this scene with canonical ID "${line.character_id}".` });
        return { ...line, character_id: null };
      }
      return line;
    }

    if (sceneSpeakerId) return { ...line, character_id: sceneSpeakerId };
    const resolved = resolveCharacterIdByExactName(line.character, characters);
    issues.push({
      ...(resolved.issue ?? { code: 'UNKNOWN_DIALOGUE_SPEAKER' as const, value: line.character, message: `Unknown dialogue speaker "${line.character}".` }),
      code: 'UNKNOWN_DIALOGUE_SPEAKER',
    });
    return { ...line, character_id: null };
  });

  return { character_ids: ids, dialogue, issues };
}

export function buildCharacterIdentityLock(characters: CharacterRecord[], characterIds: string[]): string {
  const byId = new Map(characters.map((c) => [c.character_id, c]));
  return characterIds.map((id) => {
    const c = byId.get(id);
    if (!c) return `[UNKNOWN ID ${id}] DO NOT GENERATE THIS CHARACTER.`;
    const v = c.identity.voice_profile;
    const voiceFields = v
      ? [v.pitch, v.timbre, v.resonance, v.speaking_pace, v.accent_and_dialect, v.articulation, v.emotional_baseline, v.vocal_signature]
      : [];
    const hasConfiguredVoice = voiceFields.some((value) => Boolean(value?.trim())) ||
      Boolean(v?.consistency_constraints?.some((value) => value.trim()));
    const voice = hasConfiguredVoice && v
      ? `pitch ${v.pitch?.trim() || 'not specified'}; timbre ${v.timbre?.trim() || 'not specified'}; resonance ${v.resonance?.trim() || 'not specified'}; pace ${v.speaking_pace?.trim() || 'not specified'}; accent ${v.accent_and_dialect?.trim() || 'not specified'}; articulation ${v.articulation?.trim() || 'not specified'}; baseline ${v.emotional_baseline?.trim() || 'not specified'}; signature ${v.vocal_signature?.trim() || 'not specified'}; constraints ${v.consistency_constraints?.filter((value) => value.trim()).join('; ') || 'none specified'}`
      : `voice remains consistent with speech pattern: ${c.identity.speech_pattern || 'not specified'}`;
    return `[${id}] ${c.character_name}: age ${c.identity.age || 'not specified'}; role ${c.identity.role || 'not specified'}; face/body/appearance ${c.identity.appearance || 'not specified'}; clothing ${c.current_state.clothing || 'not specified'}; personality ${c.identity.personality || 'not specified'}; speech ${c.identity.speech_pattern || 'not specified'}; VOICE LOCK: ${voice}`;
  }).join('\n');
}


/** Validate shot-level IDs against the scene's canonical cast; never silently add or swap IDs. */
export function validateShotCharacterIds(
  shotCharacterIds: string[] | undefined,
  sceneCharacterIds: string[],
  characters: CharacterRecord[]
): CharacterReferenceIssue[] {
  const issues: CharacterReferenceIssue[] = [];
  const known = new Set(characters.map((character) => character.character_id));
  const sceneIds = new Set(sceneCharacterIds);
  if (!Array.isArray(shotCharacterIds)) {
    return [{ code: 'UNKNOWN_CHARACTER_ID', value: '', message: 'Shot is missing its required character_ids array.' }];
  }
  const seen = new Set<string>();
  for (const id of shotCharacterIds) {
    if (seen.has(id)) {
      issues.push({ code: 'NAME_ID_MISMATCH', value: id, message: `Shot repeats canonical character ID "${id}".` });
      continue;
    }
    seen.add(id);
    if (!known.has(id)) {
      issues.push({ code: 'UNKNOWN_CHARACTER_ID', value: id, message: `Shot references unknown character ID "${id}".` });
    } else if (!sceneIds.has(id)) {
      issues.push({ code: 'NAME_ID_MISMATCH', value: id, message: `Shot character ID "${id}" is not assigned to its parent scene.` });
    }
  }
  return issues;
}


const normalizeDialogueText = (value: string) =>
  value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/** Resolve exact scene dialogue lines to canonical IDs; never infer from substring overlap. */
export function resolveShotDialogueSpeakerIds(
  shotDialogue: string,
  scene: Pick<SceneRecord, 'characters' | 'character_ids' | 'dialogue'>
): string[] {
  if (!shotDialogue.trim()) return [];
  const parts = shotDialogue.split(/\r?\n/).map(normalizeDialogueText).filter(Boolean);
  const matched = scene.dialogue.filter((line) => parts.includes(normalizeDialogueText(line.line)));
  const ids = matched.map((line) => {
    const index = scene.characters.findIndex((name) =>
      normalizeDialogueText(name) === normalizeDialogueText(line.character)
    );
    return line.character_id || (index >= 0 ? scene.character_ids?.[index] : undefined) || null;
  });
  if (matched.length === 0) {
    const speakers = new Map(scene.dialogue.map((line) => [
      line.character_id || normalizeDialogueText(line.character),
      line,
    ]));
    if (speakers.size === 1) {
      const line = [...speakers.values()][0];
      const index = scene.characters.findIndex((name) =>
        normalizeDialogueText(name) === normalizeDialogueText(line.character)
      );
      const id = line.character_id || (index >= 0 ? scene.character_ids?.[index] : undefined);
      return id ? [id] : [];
    }
  }
  return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}

/** Ensure every spoken line is attributed to a canonical scene speaker included in the shot. */
export function validateShotDialogueSpeakerIds(
  shotDialogue: string,
  scene: Pick<SceneRecord, 'characters' | 'character_ids' | 'dialogue'>,
  shotCharacterIds: string[] | undefined
): CharacterReferenceIssue[] {
  if (!shotDialogue.trim()) return [];
  const parts = shotDialogue.split(/\r?\n/).map(normalizeDialogueText).filter(Boolean);
  const matched = scene.dialogue.filter((line) => parts.includes(normalizeDialogueText(line.line)));
  const speakerIds = resolveShotDialogueSpeakerIds(shotDialogue, scene);
  if (matched.length === 0 && speakerIds.length === 0) {
    return [{
      code: 'UNKNOWN_DIALOGUE_SPEAKER',
      value: shotDialogue,
      message: 'Shot dialogue does not exactly match a canonical scene dialogue line; speaker identity cannot be guessed.',
    }];
  }
  const issues: CharacterReferenceIssue[] = [];
  for (const line of matched) {
    const index = scene.characters.findIndex((name) =>
      normalizeDialogueText(name) === normalizeDialogueText(line.character)
    );
    const speakerId = line.character_id || (index >= 0 ? scene.character_ids?.[index] : undefined);
    if (!speakerId) {
      issues.push({
        code: 'UNKNOWN_DIALOGUE_SPEAKER',
        value: line.character,
        message: `Dialogue speaker "${line.character}" has no canonical character ID.`,
      });
    } else if (!(shotCharacterIds ?? []).includes(speakerId)) {
      issues.push({
        code: 'UNKNOWN_DIALOGUE_SPEAKER',
        value: speakerId,
        message: `Dialogue speaker "${line.character}" (${speakerId}) is missing from this shot's character_ids.`,
      });
    }
  }
  return issues;
}

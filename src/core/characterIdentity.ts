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
  for (let i = 0; i < scene.characters.length; i += 1) {
    const name = scene.characters[i];
    const suppliedId = scene.character_ids?.[i];
    if (suppliedId) {
      const record = known.get(suppliedId);
      if (!record) {
        issues.push({ code: 'UNKNOWN_CHARACTER_ID', value: suppliedId, message: `Unknown character ID "${suppliedId}" in scene.` });
        continue;
      }
      if (normalizeCharacterName(record.character_name) !== normalizeCharacterName(name)) {
        issues.push({ code: 'NAME_ID_MISMATCH', value: `${suppliedId} / ${name}`, message: `Character ID "${suppliedId}" does not belong to "${name}".` });
        continue;
      }
      if (!ids.includes(suppliedId)) ids.push(suppliedId);
      continue;
    }
    const resolved = resolveCharacterIdByExactName(name, characters);
    if (resolved.characterId && !ids.includes(resolved.characterId)) ids.push(resolved.characterId);
    if (resolved.issue) issues.push(resolved.issue);
  }
  const dialogue = scene.dialogue.map((line) => {
    if (line.character_id) {
      const record = known.get(line.character_id);
      if (!record || normalizeCharacterName(record.character_name) !== normalizeCharacterName(line.character)) {
        issues.push({ code: record ? 'NAME_ID_MISMATCH' : 'UNKNOWN_CHARACTER_ID', value: line.character_id, message: `Dialogue speaker ID "${line.character_id}" does not resolve to "${line.character}".` });
        return { ...line, character_id: null };
      }
      if (!ids.includes(line.character_id)) ids.push(line.character_id);
      return line;
    }
    const resolved = resolveCharacterIdByExactName(line.character, characters);
    if (resolved.characterId) {
      if (!ids.includes(resolved.characterId)) ids.push(resolved.characterId);
      return { ...line, character_id: resolved.characterId };
    }
    issues.push({ ...(resolved.issue ?? { code: 'UNKNOWN_DIALOGUE_SPEAKER' as const, value: line.character, message: `Unknown dialogue speaker "${line.character}".` }), code: 'UNKNOWN_DIALOGUE_SPEAKER' });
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
    const voice = v
      ? `pitch ${v.pitch}; timbre ${v.timbre}; resonance ${v.resonance}; pace ${v.speaking_pace}; accent ${v.accent_and_dialect}; articulation ${v.articulation}; baseline ${v.emotional_baseline}; signature ${v.vocal_signature}; constraints ${v.consistency_constraints.join('; ')}`
      : `voice remains consistent with speech pattern: ${c.identity.speech_pattern || 'not specified'}`;
    return `[${id}] ${c.character_name}: face/body/appearance ${c.identity.appearance || 'not specified'}; clothing ${c.current_state.clothing || 'not specified'}; personality ${c.identity.personality || 'not specified'}; speech ${c.identity.speech_pattern || 'not specified'}; VOICE LOCK: ${voice}`;
  }).join('\\n');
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
  for (const id of shotCharacterIds) {
    if (!known.has(id)) {
      issues.push({ code: 'UNKNOWN_CHARACTER_ID', value: id, message: `Shot references unknown character ID "${id}".` });
    } else if (!sceneIds.has(id)) {
      issues.push({ code: 'NAME_ID_MISMATCH', value: id, message: `Shot character ID "${id}" is not assigned to its parent scene.` });
    }
  }
  return issues;
}

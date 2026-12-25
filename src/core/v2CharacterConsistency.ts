export type ExplicitCharacterGender = 'female' | 'male' | 'nonbinary';

export interface LockedCharacterIdentity {
  id: string;
  name: string;
  gender?: ExplicitCharacterGender;
}

const GENDER_CUES: Record<ExplicitCharacterGender, RegExp> = {
  female: /\b(?:female|woman|women|girl|mother|mom|wife|sister|daughter|she|her|hers|herself|queen|princess)\b|မိန်းကလေး|အမျိုးသမီး|မိခင်/iu,
  male: /\b(?:male|man|men|boy|father|dad|husband|brother|son|he|him|his|himself|king|prince)\b|ယောက်ျားလေး|အမျိုးသား|ဖခင်/iu,
  nonbinary: /\b(?:nonbinary|non-binary|genderqueer)\b/iu,
};

export function normalizeExplicitCharacterGender(value: unknown): ExplicitCharacterGender | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return normalized === 'female' || normalized === 'male' || normalized === 'nonbinary'
    ? normalized
    : null;
}

/** Returns a gender only when the supplied text contains one unambiguous explicit cue. */
export function detectExplicitCharacterGender(text: string): ExplicitCharacterGender | null {
  const matches = (Object.keys(GENDER_CUES) as ExplicitCharacterGender[])
    .filter((gender) => GENDER_CUES[gender].test(text));
  return matches.length === 1 ? matches[0] : null;
}

export function findLockedGenderMismatch(
  text: string,
  locked: LockedCharacterIdentity,
): ExplicitCharacterGender | null {
  if (!locked.gender || !text.trim()) return null;
  const detected = detectExplicitCharacterGender(text);
  return detected && detected !== locked.gender ? detected : null;
}

function containsName(text: string, name: string): boolean {
  const haystack = text.toLocaleLowerCase();
  const needle = name.trim().toLocaleLowerCase();
  if (!needle) return false;
  let offset = 0;
  while (offset < haystack.length) {
    const index = haystack.indexOf(needle, offset);
    if (index < 0) return false;
    const before = index > 0 ? Array.from(haystack.slice(0, index)).at(-1) ?? '' : '';
    const after = Array.from(haystack.slice(index + needle.length))[0] ?? '';
    if ((!before || !/[\p{L}\p{N}]/u.test(before)) && (!after || !/[\p{L}\p{N}]/u.test(after))) {
      return true;
    }
    offset = index + needle.length;
  }
  return false;
}

export function findUnassignedCharacterNames(
  text: string,
  lockedCharacters: LockedCharacterIdentity[],
  activeCharacterIds: string[],
): string[] {
  const active = new Set(activeCharacterIds);
  return lockedCharacters
    .filter((character) => !active.has(character.id) && containsName(text, character.name))
    .map((character) => character.name);
}

import type {
  BlueprintCharacterArchitectureEntry,
  BlueprintEndingArchitecture,
  BlueprintMainStoryInfo,
  BlueprintPlotArchitecture,
  BlueprintStoryStructure,
  BlueprintVersionRecord,
  BlueprintWorldBuilding,
  ChapterOutlineItem,
  StoryBlueprintRecord,
} from './types';

export interface BlueprintCanonHashPayload {
  main_story_info: BlueprintMainStoryInfo;
  story_structure: BlueprintStoryStructure;
  character_architecture: BlueprintCharacterArchitectureEntry[];
  world_building: BlueprintWorldBuilding;
  plot_architecture: BlueprintPlotArchitecture;
  ending_architecture: BlueprintEndingArchitecture;
  chapter_outlines: ChapterOutlineItem[];
}

// ============================================================================
// DETERMINISTIC PURE-JS SHA-256 (BROWSER + NODE + ANDROID WEBVIEW SAFE)
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256HexSync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  view.setUint32(paddedLen - 8, hi, false);
  view.setUint32(paddedLen - 4, lo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 =
        ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 =
        ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const v = obj[key];
    if (v !== undefined) {
      sorted[key] = canonicalizeValue(v);
    }
  }
  return sorted;
}

export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

/**
 * Strips mutable runtime execution metadata (chapter completion status, approval_status,
 * blueprint_version wrapper tag) from chapter_outlines so approving a chapter does NOT
 * alter the approved Blueprint's immutable content hash.
 */
export function extractCanonicalBlueprintPayload(
  payload: BlueprintCanonHashPayload
): Record<string, unknown> {
  const normalizedOutlines = (payload.chapter_outlines ?? []).map((co) => ({
    chapter_id: co.chapter_id,
    chapter_number: co.chapter_number,
    title: co.title,
    objective: co.objective,
    key_turning_point: co.key_turning_point,
    estimated_parts_count: co.estimated_parts_count,
    planned_parts: co.planned_parts ?? [],
    chapter_summary: co.chapter_summary ?? '',
    purpose_in_story: co.purpose_in_story ?? '',
    key_events: co.key_events ?? [],
    important_scenes: co.important_scenes ?? [],
    characters_involved: co.characters_involved ?? [],
    location: co.location ?? '',
    locations_used: co.locations_used ?? [],
    conflict: co.conflict ?? '',
    emotional_arc: co.emotional_arc ?? '',
    new_information_revealed: co.new_information_revealed ?? [],
    foreshadowing: co.foreshadowing ?? [],
    continuity_dependencies: co.continuity_dependencies ?? [],
    ending_hook_or_transition: co.ending_hook_or_transition ?? '',
    expected_connection_to_next: co.expected_connection_to_next ?? '',
    estimated_word_length: co.estimated_word_length ?? null,
    estimated_chunks: co.estimated_chunks ?? null,
  }));

  return {
    main_story_info: payload.main_story_info,
    story_structure: payload.story_structure,
    character_architecture: payload.character_architecture ?? [],
    world_building: payload.world_building,
    plot_architecture: payload.plot_architecture,
    ending_architecture: payload.ending_architecture,
    chapter_outlines: normalizedOutlines,
  };
}

export function computeBlueprintContentHash(payload: BlueprintCanonHashPayload): string {
  const serialized = canonicalJsonStringify(extractCanonicalBlueprintPayload(payload));
  return `bph_${sha256HexSync(serialized)}`;
}

/** Verifies persisted v1 hashes without weakening newly generated full-length hashes. */
export function computeLegacyBlueprintContentHash(payload: BlueprintCanonHashPayload): string {
  const serialized = canonicalJsonStringify(extractCanonicalBlueprintPayload(payload));
  return `bph_${sha256HexSync(serialized).slice(0, 24)}`;
}

function isValidBlueprintContentHash(payload: BlueprintCanonHashPayload, storedHash: string): boolean {
  if (/^bph_[0-9a-f]{64}$/.test(storedHash)) {
    return storedHash === computeBlueprintContentHash(payload);
  }
  if (/^bph_[0-9a-f]{24}$/.test(storedHash)) {
    return storedHash === computeLegacyBlueprintContentHash(payload);
  }
  return false;
}

export interface BlueprintPointerIntegrityResult {
  ok: boolean;
  hasApprovedCanon: boolean;
  corrupted: boolean;
  reason?: string;
  resolvedVersion: BlueprintVersionRecord | null;
}

/**
 * Enforces all 5 Blueprint Canon Pointer integrity invariants:
 * 1. When approved_version_id !== null, it must exist in versions[].
 * 2. approved_version_number === targetVersion.version_number.
 * 3. approved_content_hash === targetVersion.content_hash === computeBlueprintContentHash(targetVersion).
 * 4. targetVersion.status === 'approved'.
 * 5. When approved_version_id === null, approved_version_number and approved_content_hash must be null
 *    and bp.status must NOT be 'approved'.
 */
export function validateBlueprintPointerIntegrity(
  storyBlueprint: StoryBlueprintRecord | null | undefined
): BlueprintPointerIntegrityResult {
  if (!storyBlueprint) {
    return {
      ok: false,
      hasApprovedCanon: false,
      corrupted: false,
      reason: 'Story Blueprint has not been created yet.',
      resolvedVersion: null,
    };
  }

  const pointerId = storyBlueprint.approved_version_id ?? null;
  const pointerNumber = storyBlueprint.approved_version_number ?? null;
  const pointerHash = storyBlueprint.approved_content_hash ?? null;

  if (!pointerId) {
    if (
      pointerNumber !== null ||
      pointerHash !== null ||
      storyBlueprint.status === 'approved'
    ) {
      return {
        ok: false,
        hasApprovedCanon: false,
        corrupted: true,
        reason:
          'Blueprint canon pointer mismatch: approved_version_id is null while approved metadata/status is set.',
        resolvedVersion: null,
      };
    }
    return {
      ok: true,
      hasApprovedCanon: false,
      corrupted: false,
      reason: 'Story Blueprint has no approved canon version yet.',
      resolvedVersion: null,
    };
  }

  const versions = Array.isArray(storyBlueprint.versions) ? storyBlueprint.versions : [];
  const targetVersion = versions.find((v) => v.version_id === pointerId) ?? null;
  if (!targetVersion) {
    return {
      ok: false,
      hasApprovedCanon: false,
      corrupted: true,
      reason: `Blueprint canon pointer target "${pointerId}" does not exist in versions[].`,
      resolvedVersion: null,
    };
  }

  if (pointerNumber !== targetVersion.version_number) {
    return {
      ok: false,
      hasApprovedCanon: false,
      corrupted: true,
      reason: `Blueprint pointer version mismatch: approved_version_number=${String(pointerNumber)} vs version ${targetVersion.version_number}.`,
      resolvedVersion: null,
    };
  }

  const recomputedHash = computeBlueprintContentHash(targetVersion);
  if (!targetVersion.content_hash || targetVersion.content_hash !== recomputedHash) {
    return {
      ok: false,
      hasApprovedCanon: false,
      corrupted: true,
      reason: `Blueprint version "${pointerId}" failed content hash verification.`,
      resolvedVersion: null,
    };
  }

  if (!pointerHash || pointerHash !== targetVersion.content_hash) {
    return {
      ok: false,
      hasApprovedCanon: false,
      corrupted: true,
      reason: `Blueprint pointer hash mismatch for "${pointerId}".`,
      resolvedVersion: null,
    };
  }

  if (targetVersion.status !== 'approved') {
    return {
      ok: false,
      hasApprovedCanon: false,
      corrupted: true,
      reason: `Blueprint pointer target "${pointerId}" status is "${targetVersion.status}" instead of "approved".`,
      resolvedVersion: null,
    };
  }

  return {
    ok: true,
    hasApprovedCanon: true,
    corrupted: false,
    resolvedVersion: targetVersion,
  };
}

/**
 * Resolves the verified immutable approved canon version in O(1) via approved_version_id.
 * Fail-closed: returns null if no approved canon exists or if any 5-field integrity check fails.
 */
export function resolveApprovedBlueprintVersion(
  storyBlueprint: StoryBlueprintRecord | null | undefined
): BlueprintVersionRecord | null {
  const result = validateBlueprintPointerIntegrity(storyBlueprint);
  if (!result.ok || !result.hasApprovedCanon) {
    return null;
  }
  return result.resolvedVersion;
}

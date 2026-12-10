import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBlueprintFromProjectFields } from './blueprintEngine';
import { createEmptyProject } from './studioEngine';
import {
  BLUEPRINT_SCHEMA_VERSION,
  BlueprintSchemaValidationError,
  UNKNOWN_BLUEPRINT_PROPERTY_POLICY,
  assertBlueprintSchema,
  validateBlueprintSchema,
} from './blueprintSchemaValidation';

function validBlueprint() {
  const blueprint = buildBlueprintFromProjectFields(createEmptyProject('BP_SCHEMA_TEST', 'Schema test'));
  blueprint.character_architecture.push({
    character_id: 'CHAR_SCHEMA_001',
    name: 'Schema Character',
    role: 'protagonist',
    personality: 'curious',
    motivation_goal: 'discover the truth',
    internal_conflict: 'doubt',
    character_arc: 'growth',
    relationships: [],
    visual_identity_notes: 'blue coat',
  });
  blueprint.chapter_outlines.push({
    chapter_id: 'CH_SCHEMA_001',
    chapter_number: 1,
    title: 'First Chapter',
    objective: 'introduce the mystery',
    key_turning_point: 'a clue appears',
    estimated_parts_count: 0,
    planned_parts: [],
    status: 'not_started',
    approval_status: 'not_required',
  });
  return blueprint;
}

test('Blueprint runtime schema accepts production data and legacy records without a schema marker', () => {
  const legacy = validBlueprint();
  delete legacy.blueprint_schema_version;
  const result = validateBlueprintSchema(legacy);
  assert.equal(result.valid, true, JSON.stringify(result.issues));
  assert.equal(result.compatibility, 'legacy');
  assert.equal(result.schemaVersion, 0);
});

test('Legacy records can omit fields for compatibility but remain in the legacy review path', () => {
  const legacy = validBlueprint() as unknown as Record<string, unknown>;
  delete legacy.blueprint_schema_version;
  delete legacy.main_story_info;
  const result = validateBlueprintSchema(legacy);
  assert.equal(result.valid, true);
  assert.equal(result.compatibility, 'legacy');
  assert.equal(validateBlueprintSchema(legacy, { requireComplete: true }).valid, false);
});

test('Blueprint runtime schema accepts the explicit current schema version', () => {
  const blueprint = { ...validBlueprint(), blueprint_schema_version: BLUEPRINT_SCHEMA_VERSION };
  assert.equal(validateBlueprintSchema(blueprint).valid, true);
});

test('Blueprint runtime schema rejects missing sections, invalid types and malformed array elements', () => {
  const missing = validBlueprint() as unknown as Record<string, unknown>;
  missing.blueprint_schema_version = BLUEPRINT_SCHEMA_VERSION;
  delete missing.main_story_info;
  delete missing.world_building;
  delete missing.chapter_outlines;
  const result = validateBlueprintSchema(missing);
  assert.equal(result.valid, false);
  for (const field of ['main_story_info', 'world_building', 'chapter_outlines']) {
    assert.ok(result.issues.some((issue) => issue.path === 'blueprint.' + field));
  }
  const malformed = validBlueprint() as unknown as Record<string, any>;
  malformed.main_story_info.title = 42;
  malformed.chapter_outlines[0].chapter_number = 'one';
  malformed.character_architecture.push(null);
  const invalid = validateBlueprintSchema(malformed);
  assert.equal(invalid.valid, false);
  assert.ok(invalid.issues.some((issue) => issue.path.endsWith('main_story_info.title')));
  assert.ok(invalid.issues.some((issue) => issue.path.includes('chapter_number')));
  assert.ok(invalid.issues.some((issue) => issue.path.includes('character_architecture[')));
});

test('Blueprint runtime schema rejects invalid enums, nested objects and unsupported schema versions', () => {
  const malformed = validBlueprint() as unknown as Record<string, any>;
  malformed.status = 'published';
  malformed.source_tag = 'AUTOMATIC';
  malformed.character_architecture[0].relationships = {};
  malformed.versions[0].action = 'imported';
  malformed.blueprint_schema_version = 99;
  const result = validateBlueprintSchema(malformed);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) => issue.code === 'enum'));
  assert.ok(result.issues.some((issue) => issue.path.endsWith('relationships')));
  assert.ok(result.issues.some((issue) => issue.code === 'version'));
  assert.ok(result.issues.some((issue) => issue.path.endsWith('action')));
});

test('Blueprint runtime schema enforces nullability and preserves unknown fields without mutation', () => {
  const blueprint = validBlueprint() as unknown as Record<string, any>;
  blueprint.character_architecture[0].age = null;
  blueprint.future_extension = { retained: true };
  const before = structuredClone(blueprint);
  const result = validateBlueprintSchema(blueprint);
  assert.equal(result.valid, true, JSON.stringify(result.issues));
  assert.equal(UNKNOWN_BLUEPRINT_PROPERTY_POLICY, 'preserve');
  assert.deepEqual(blueprint, before);
  blueprint.main_story_info.title = null;
  assert.equal(validateBlueprintSchema(blueprint).valid, false);
});

test('assertBlueprintSchema throws the stable typed error code', () => {
  const invalid = validBlueprint() as unknown as Record<string, unknown>;
  delete invalid.main_story_info;
  assert.throws(() => assertBlueprintSchema(invalid), (error: unknown) =>
    error instanceof BlueprintSchemaValidationError && error.code === 'BLUEPRINT_SCHEMA_INVALID' && error.issues.length > 0
  );
});

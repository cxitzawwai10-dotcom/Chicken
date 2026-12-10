
import type { BlueprintSectionKey } from './types';

export const BLUEPRINT_SCHEMA_VERSION = 1 as const;
export const UNKNOWN_BLUEPRINT_PROPERTY_POLICY = 'preserve' as const;

export interface BlueprintSchemaIssue {
  path: string;
  code: 'required' | 'type' | 'enum' | 'version';
  expected?: string;
  actual?: string;
  message: string;
}
export interface BlueprintSchemaValidationResult {
  valid: boolean;
  schemaVersion: number;
  compatibility: 'current' | 'legacy';
  issues: BlueprintSchemaIssue[];
}
type Rule = {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';
  optional?: boolean;
  nullable?: boolean;
  enum?: readonly (string | number)[];
  min?: number;
  properties?: Record<string, Rule>;
  required?: readonly string[];
  items?: Rule;
};
const str = (options: Partial<Rule> = {}): Rule => ({ type: 'string', ...options });
const num = (options: Partial<Rule> = {}): Rule => ({ type: 'number', ...options });
const int = (options: Partial<Rule> = {}): Rule => ({ type: 'integer', ...options });
const bool = (options: Partial<Rule> = {}): Rule => ({ type: 'boolean', ...options });
const arr = (items: Rule, options: Partial<Rule> = {}): Rule => ({ type: 'array', items, ...options });
const obj = (properties: Record<string, Rule>, required: readonly string[]): Rule => ({ type: 'object', properties, required });
const nullableString = str({ nullable: true });
const stringArray = arr(str());
const optionalStringArray = arr(str(), { optional: true });
const approvalStatus = str({ enum: ['not_required', 'generated', 'pending_user_approval', 'approved', 'needs_revision', 'rejected'] });
const blueprintStatus = str({ enum: ['not_started', 'draft', 'under_review', 'approved', 'needs_revision', 'rejected'] });

const plannedPart = obj({
  part_number: int({ min: 1 }), title: str(), narrative_objective: str(),
  expected_characters: stringArray, location_id: nullableString,
}, ['part_number', 'title', 'narrative_objective', 'expected_characters', 'location_id']);

const chapterOutline = obj({
  chapter_id: str(), chapter_number: int({ min: 1 }), title: str(), objective: str(),
  key_turning_point: str(), estimated_parts_count: int({ min: 0 }),
  planned_parts: arr(plannedPart), status: str({ enum: ['not_started', 'in_progress', 'completed'] }),
  approval_status: approvalStatus, chapter_summary: str({ optional: true }),
  purpose_in_story: str({ optional: true }), key_events: optionalStringArray,
  important_scenes: optionalStringArray, characters_involved: optionalStringArray,
  location: str({ optional: true }), locations_used: optionalStringArray,
  conflict: str({ optional: true }), emotional_arc: str({ optional: true }),
  new_information_revealed: optionalStringArray, foreshadowing: optionalStringArray,
  continuity_dependencies: optionalStringArray, ending_hook_or_transition: str({ optional: true }),
  expected_connection_to_next: str({ optional: true }), estimated_word_length: num({ optional: true, min: 0 }),
  estimated_chunks: int({ optional: true, min: 0 }), blueprint_version: int({ optional: true, min: 1 }),
}, ['chapter_id', 'chapter_number', 'title', 'objective', 'key_turning_point', 'estimated_parts_count', 'planned_parts', 'status', 'approval_status']);

const mainStoryInfo = obj({
  title: str(), genre: stringArray, subgenres: optionalStringArray, theme: stringArray,
  premise: str(), story_setting: str({ optional: true }), tone: str(), writing_style: str(),
  point_of_view: str(), tense: str({ optional: true }), language: str(), target_audience: str(),
  plot_structure: str({ optional: true }), narrative_perspective: str({ optional: true }),
  chronology_notes: str({ optional: true }), ending_style_preference: str({ optional: true }),
  continuity_rules: optionalStringArray, special_instructions: str({ optional: true }),
}, ['title', 'genre', 'theme', 'premise', 'tone', 'writing_style', 'point_of_view', 'language', 'target_audience']);

const storyStructure = obj({
  opening_hook: str(), inciting_incident: str(), first_turning_point: str(), rising_action: str(),
  midpoint_shift: str(), complications_escalation: str(), crisis: str({ optional: true }),
  dark_night_all_is_lost: str(), climax: str(), falling_action: str(), resolution: str(), ending_impact: str(),
}, ['opening_hook', 'inciting_incident', 'first_turning_point', 'rising_action', 'midpoint_shift', 'complications_escalation', 'dark_night_all_is_lost', 'climax', 'falling_action', 'resolution', 'ending_impact']);

const character = obj({
  character_id: str(), name: str(), role: str(), age: str({ optional: true, nullable: true }),
  appearance: str({ optional: true }), clothing: str({ optional: true }), speech_pattern: str({ optional: true }),
  background: str({ optional: true }), personality: str(), motivation_goal: str(),
  strengths: str({ optional: true }), weaknesses: str({ optional: true }), internal_conflict: str(),
  character_arc: str(), status: str({ optional: true }),
  relationships: arr(obj({ target_character_id: str(), target_name: str(), dynamic: str() }, ['target_character_id', 'target_name', 'dynamic'])),
  visual_identity_notes: str(),
}, ['character_id', 'name', 'role', 'personality', 'motivation_goal', 'internal_conflict', 'character_arc', 'relationships', 'visual_identity_notes']);

const location = obj({
  location_id: str(), name: str(), atmosphere: str(), visual_details: str(), story_significance: str(),
}, ['location_id', 'name', 'atmosphere', 'visual_details', 'story_significance']);
const worldRule = obj({ rule_id: str(), title: str(), description: str(), scope: str() }, ['rule_id', 'title', 'description', 'scope']);
const importantObject = obj({
  object_id: str(), name: str(), description: str(), current_owner_id: str({ optional: true, nullable: true }),
  current_location_id: str({ optional: true, nullable: true }), narrative_role: str(),
}, ['object_id', 'name', 'description', 'narrative_role', 'current_owner_id', 'current_location_id']);

const worldBuilding = obj({
  setting_and_era: str(), historical_period: str({ optional: true }), geography: str({ optional: true }),
  cultures: str({ optional: true }), political_structures: str({ optional: true }),
  technology_or_magic_rules: str({ optional: true }), limitations_and_consequences: str({ optional: true }),
  locations: arr(location), rules_and_constraints: arr(worldRule), atmosphere_and_culture: str(),
  important_objects: arr(importantObject),
}, ['setting_and_era', 'locations', 'rules_and_constraints', 'atmosphere_and_culture', 'important_objects']);

const plotArchitecture = obj({
  central_conflict: str(), main_plot: str(),
  subplots: arr(obj({ subplot_id: str(), title: str(), description: str(), resolution_target: str() }, ['subplot_id', 'title', 'description', 'resolution_target'])),
  major_twists: stringArray, foreshadowing_seeds: stringArray, mystery_payoffs: stringArray,
  unresolved_questions: optionalStringArray, planned_resolutions: optionalStringArray,
}, ['central_conflict', 'main_plot', 'subplots', 'major_twists', 'foreshadowing_seeds', 'mystery_payoffs']);

const endingArchitecture = obj({
  ending_type: str(), planned_ending: str(), climax_payoff: str(),
  final_character_states: arr(obj({ character_id: str(), character_name: str(), final_state: str() }, ['character_id', 'character_name', 'final_state'])),
  final_emotional_resonance: str(), final_scene_direction: str({ optional: true }),
}, ['ending_type', 'planned_ending', 'climax_payoff', 'final_character_states', 'final_emotional_resonance']);

const payloadProperties = {
  main_story_info: mainStoryInfo, story_structure: storyStructure,
  character_architecture: arr(character), world_building: worldBuilding,
  plot_architecture: plotArchitecture, ending_architecture: endingArchitecture,
  chapter_outlines: arr(chapterOutline),
};
const payloadRequired = Object.keys(payloadProperties);
const payloadSchema = obj(payloadProperties, payloadRequired);
const versionRecord = obj({
  version_id: str(), version_number: int({ min: 1 }), content_hash: str(),
  migrated_from_legacy: bool({ optional: true }), created_at: str(),
  action: str({ enum: ['generated', 'edited', 'regenerated_section', 'regenerated_chapter_outline', 'approved', 'rejected'] }),
  reason: nullableString, status: blueprintStatus, ...payloadProperties,
}, ['version_id', 'version_number', 'content_hash', 'created_at', 'action', 'reason', 'status', ...payloadRequired]);
const blueprintSchema = obj({
  blueprint_schema_version: int({ optional: true, enum: [BLUEPRINT_SCHEMA_VERSION] }),
  blueprint_id: str(), current_version_number: int({ min: 1 }),
  approved_version_number: int({ optional: true, nullable: true }),
  approved_version_id: nullableString, approved_content_hash: nullableString,
  migration_review_required: bool({ optional: true }), status: blueprintStatus,
  approved_at: nullableString, rejection_reason: nullableString, updated_at: nullableString,
  source_tag: str({ enum: ['USER INPUT', 'AI GENERATED'] }), ...payloadProperties,
  versions: arr(versionRecord), affected_approved_chapter_ids: stringArray,
}, ['blueprint_id', 'current_version_number', 'approved_version_number', 'approved_version_id', 'approved_content_hash', 'status', 'approved_at', 'rejection_reason', 'updated_at', 'source_tag', ...payloadRequired, 'versions', 'affected_approved_chapter_ids']);

function actualType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
function validateNode(value: unknown, rule: Rule, path: string, issues: BlueprintSchemaIssue[], allowMissingRequired = false): void {
  if (value === null && rule.nullable) return;
  if (value === undefined) {
    if (!rule.optional && !allowMissingRequired) issues.push({ path, code: 'required', expected: rule.type, actual: 'undefined', message: 'Required property "' + path + '" is missing.' });
    return;
  }
  const validType = rule.type === 'object'
    ? typeof value === 'object' && value !== null && !Array.isArray(value)
    : rule.type === 'array' ? Array.isArray(value)
    : rule.type === 'integer' ? typeof value === 'number' && Number.isInteger(value)
    : typeof value === rule.type && (rule.type !== 'number' || Number.isFinite(value as number));
  if (!validType) {
    issues.push({ path, code: 'type', expected: rule.type, actual: actualType(value), message: 'Expected ' + rule.type + ' at "' + path + '", received ' + actualType(value) + '.' });
    return;
  }
  if ((rule.type === 'integer' || rule.type === 'number') && rule.min !== undefined && (value as number) < rule.min) {
    issues.push({ path, code: 'type', expected: rule.type + ' >= ' + rule.min, actual: String(value), message: 'Value at "' + path + '" must be at least ' + rule.min + '.' });
  }
  if (rule.enum && !rule.enum.includes(value as string | number)) {
    issues.push({ path, code: 'enum', expected: rule.enum.join(' | '), actual: String(value), message: 'Unsupported value at "' + path + '": ' + String(value) + '.' });
  }
  if (rule.type === 'object' && rule.properties) {
    const record = value as Record<string, unknown>;
    for (const key of rule.required ?? []) {
      if (!Object.prototype.hasOwnProperty.call(record, key)) {
        const child = rule.properties[key];
        if (child && !child.optional && !allowMissingRequired) validateNode(undefined, child, path ? path + '.' + key : key, issues, allowMissingRequired);
      }
    }
    for (const [key, child] of Object.entries(rule.properties)) {
      if (Object.prototype.hasOwnProperty.call(record, key)) validateNode(record[key], child, path ? path + '.' + key : key, issues, allowMissingRequired);
    }
    // Unknown properties are preserved intentionally; validation never mutates or strips input.
  }
  if (rule.type === 'array' && rule.items) {
    (value as unknown[]).forEach((item, index) => validateNode(item, rule.items!, path + '[' + index + ']', issues, allowMissingRequired));
  }
}
export function validateBlueprintPayloadSchema(value: unknown): BlueprintSchemaValidationResult {
  const issues: BlueprintSchemaIssue[] = [];
  validateNode(value, payloadSchema, 'blueprint', issues);
  return { valid: issues.length === 0, schemaVersion: BLUEPRINT_SCHEMA_VERSION, compatibility: 'current', issues };
}
export function assertBlueprintPayloadSchema(value: unknown, context = 'Blueprint payload'): void {
  const result = validateBlueprintPayloadSchema(value);
  if (!result.valid) throw new BlueprintSchemaValidationError(result.issues, context);
}
export function validateBlueprintSectionSchema(section: BlueprintSectionKey, value: unknown): BlueprintSchemaValidationResult {
  const rule = payloadProperties[section as keyof typeof payloadProperties];
  if (!rule) return { valid: false, schemaVersion: BLUEPRINT_SCHEMA_VERSION, compatibility: 'current', issues: [{ path: section, code: 'type', message: 'Unknown Blueprint section "' + section + '".' }] };
  const issues: BlueprintSchemaIssue[] = [];
  validateNode(value, rule, section, issues);
  return { valid: issues.length === 0, schemaVersion: BLUEPRINT_SCHEMA_VERSION, compatibility: 'current', issues };
}
export function assertBlueprintSectionSchema(section: BlueprintSectionKey, value: unknown, context = 'Blueprint section ' + section): void {
  const result = validateBlueprintSectionSchema(section, value);
  if (!result.valid) throw new BlueprintSchemaValidationError(result.issues, context);
}
export function validateBlueprintSchema(value: unknown, options: { requireComplete?: boolean } = {}): BlueprintSchemaValidationResult {
  if (value === null || value === undefined) return { valid: true, schemaVersion: 0, compatibility: 'legacy', issues: [] };
  const issues: BlueprintSchemaIssue[] = [];
  const schemaVersion = typeof value === 'object' && value !== null && 'blueprint_schema_version' in value
    ? (value as { blueprint_schema_version?: unknown }).blueprint_schema_version
    : undefined;
  const legacyCompatibility = schemaVersion === undefined && !options.requireComplete;
  validateNode(value, blueprintSchema, 'blueprint', issues, legacyCompatibility);
  if (schemaVersion !== undefined && schemaVersion !== BLUEPRINT_SCHEMA_VERSION) {
    issues.push({ path: 'blueprint.blueprint_schema_version', code: 'version', expected: String(BLUEPRINT_SCHEMA_VERSION), actual: String(schemaVersion), message: 'Unsupported Blueprint schema version: ' + String(schemaVersion) + '.' });
  }
  return { valid: issues.length === 0, schemaVersion: schemaVersion === undefined ? 0 : Number(schemaVersion), compatibility: schemaVersion === undefined ? 'legacy' : 'current', issues };
}
export function assertBlueprintSchema(value: unknown, context = 'Blueprint', options: { requireComplete?: boolean } = {}): void {
  const result = validateBlueprintSchema(value, options);
  if (!result.valid) throw new BlueprintSchemaValidationError(result.issues, context);
}
export class BlueprintSchemaValidationError extends Error {
  readonly code = 'BLUEPRINT_SCHEMA_INVALID' as const;
  constructor(readonly issues: BlueprintSchemaIssue[], context = 'Blueprint') {
    super(context + ' rejected because its runtime schema is invalid:\n' + issues.map((issue) => '- ' + issue.path + ': ' + issue.message).join('\n'));
    this.name = 'BlueprintSchemaValidationError';
  }
}

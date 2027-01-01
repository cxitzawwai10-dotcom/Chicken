export type WorkflowStage =
  | 'story_idea'
  | 'story_concept'
  | 'story_input'
  | 'input_validation'
  | 'story_architecture'
  | 'story_bible_review'
  | 'chapter_outline_review'
  | 'ready_to_write'
  | 'chapter_writing'
  | 'part_generation'
  | 'part_validation'
  | 'part_pending_approval'
  | 'part_approved'
  | 'chapter_review'
  | 'chapter_pending_approval'
  | 'chapter_approved'
  | 'story_blueprint_generating'
  | 'story_blueprint_review'
  | 'story_blueprint_approved'
  | 'novel_completed'
  | 'novel_assembly_review'
  | 'complete_novel_approved'
  | 'ready_for_screenplay';

export type ApprovalStatus =
  | 'not_required'
  | 'generated'
  | 'pending_user_approval'
  | 'approved'
  | 'needs_revision'
  | 'rejected';

export type StageDisplayStatus =
  | 'Not Started'
  | 'Generated'
  | 'Under Review'
  | 'Revision Requested'
  | 'Approved';

export type GenerationStatus = 'idle' | 'generating' | 'interrupted' | 'failed';

export interface StoryIdeaItem {
  idea_id: string;
  character_id?: string;
  character_name?: string;
  localized_name_my?: string;
  character_architecture?: CharacterNameIdentity[];
  title: string;
  genre: string;
  main_theme: string;
  core_premise: string;
  main_character_concept: string;
  central_conflict: string;
  unique_hook: string;
  short_synopsis: string;
  cinematic_appeal: string;
  setting_and_era: string;
  planned_ending: string;
  is_favorite: boolean;
  approval_status: ApprovalStatus;
  source_tag: 'USER INPUT';
  created_at: string;
  updated_at: string;
}

export interface StoryConceptState {
  concept_summary: string;
  character_architecture?: CharacterNameIdentity[];
  logline: string;
  target_tone: string;
  visual_direction: string;
  approval_status: ApprovalStatus;
  rejection_reason: string | null;
  source_tag: 'USER INPUT' | 'AI GENERATED';
  updated_at: string | null;
}

export interface CompleteNovelReview {
  approval_status: ApprovalStatus;
  review_notes: string;
  approved_at: string | null;
  rejected_reason: string | null;
  approved_version_id?: string | null;
  draft_revision?: number;
  content_digest?: string | null;
  compiled_word_count?: number;
  compiled_char_count?: number;
}

export type ContinuitySeverity = 'CRITICAL' | 'MAJOR' | 'MINOR' | 'INFO';

export type StudioValueSource = 'user' | 'ai' | 'unset';

export interface WorldLocationEntry {
  location_id: string;
  country: string;
  city_town_village: string;
  name: string;
  is_main_location: boolean;
  is_fictional: boolean;
  description: string;
  source?: StudioValueSource;
}

export interface StudioCharacterProfile {
  profile_id: string;
  character_id?: string;
  name: string;
  localized_name_my?: string;
  age: string;
  appearance: string;
  personality: string;
  background: string;
  skills_abilities: string;
  strengths_weaknesses: string;
  goals_motivations: string;
  fears_secrets: string;
  relationships: string;
  character_arc: string;
  personal_goals: string;
  inner_fears: string;
  character_growth: string;
  rivalries: string;
  character_secrets: string;
  source?: StudioValueSource;
}

export interface StoryFoundationConfig {
  story_source: string;
  genres: string[];
  story_tone: string;
  plot_structure: string;
  conflicts: string[];
  custom_conflict: string;
  themes: string[];
  custom_theme: string;
}

export interface WorldBuildingConfig {
  world_setting: string;
  custom_world_setting: string;
  locations: WorldLocationEntry[];
  world_rules: string[];
  custom_world_rule: string;
  world_history: string[];
  custom_world_history: string;
  factions: string[];
  custom_faction: string;
  culture_society: string[];
  custom_culture_note: string;
}

export interface CharactersStudioConfig {
  character_mode:
    | 'AI Creates Characters'
    | 'User Defines Characters'
    | 'Custom Character Profiles'
    | 'Character Relationships';
  profiles: StudioCharacterProfile[];
  development_focus: string[];
  relationship_notes: string;
}

export interface WritingStructureConfig {
  writing_style: string;
  narrative_perspective: string;
  novel_length: string;
  custom_chapter_count: number;
  custom_chapter_length: string;
  chapter_word_count?: number | null;
  timeline_era: string;
  custom_timeline: string;
  chronology_notes: string;
  ending_style: string;
  story_language: string;
}

export interface StoryControlConfig {
  audience_rating: string;
  custom_content_boundaries: string;
  continuity_rules: string[];
  custom_instructions: string;
}

export interface WritingPreferences {
  story_source: string;
  genres: string[];
  story_tone: string;
  plot_structure: string;
  conflicts: string[];
  themes: string[];
  writing_style: string;
  narrative_perspective: string;
  novel_length: string;
  timeline_era: string;
  chronology_notes: string;
  ending_style: string;
  audience_rating: string;
  custom_content_boundaries: string;
  continuity_rules: string[];
  special_instructions: string;
}

export interface MyOwnStoryConfig {
  foundation: StoryFoundationConfig;
  world_building: WorldBuildingConfig;
  characters_config: CharactersStudioConfig;
  writing_structure: WritingStructureConfig;
  story_control: StoryControlConfig;
  field_sources: Record<string, StudioValueSource>;
  ai_auto_enabled?: boolean;
  story_bible_enabled?: boolean;
  updated_at: string | null;
}

export interface VisualRefinementConfig {
  lighting: string;
  colorPalette: string;
  texture: string;
  lineArt: string;
  rendering: string;
}

export interface VisualStyleCustomValues {
  animationType?: string;
  artStyle?: string;
  animationStyle?: string;
  lighting?: string;
  colorPalette?: string;
  texture?: string;
  lineArt?: string;
  rendering?: string;
}

export interface ActionMotionContinuitySettings {
  enabled: boolean;
  actionDecomposition: boolean;
  characterStateTracking: boolean;
  objectStateTracking: boolean;
  environmentStateTracking: boolean;
  shotToShotInheritance: boolean;
  startEndFrameValidation: boolean;
  autoRepairMissingSteps: boolean;
}

export type AnimationTypeClassificationStatus =
  | 'Successfully Classified'
  | 'Needs Review'
  | 'Unmatched'
  | 'Missing Reference';

export interface AnimationReferenceStyleProfile {
  artAndRenderingStyle: string;
  lineArtAndOutline: string;
  colorPalette: string;
  lightingAndShading: string;
  textureAndMaterial: string;
  characterDesign: string;
  dimensionalityAndDepth: string;
  animationCharacteristics: string;
}

export interface UploadedReferenceImageRecord {
  image_id: string;
  original_filename: string;
  stored_filename: string;
  mime_type: string;
  file_size_bytes: number;
  sha256: string;
  image_url: string;
  uploaded_at: string;
  source_kind: 'user_upload' | 'studio_attached_batch';
}

export interface AnimationCategoryCandidateScore {
  animationTypeId: string;
  score: number;
  reason: string;
}

export interface ImageAnalysisResult {
  image_id: string;
  usable: boolean;
  unusable_reason: string | null;
  primary_prediction: string;
  confidence_score: number;
  candidate_rankings: AnimationCategoryCandidateScore[];
  visual_characteristics: string[];
  classification_explanation: string;
  custom_style_label: string | null;
  style_profile: AnimationReferenceStyleProfile;
  is_ambiguous: boolean;
  ambiguity_notes: string | null;
}

export interface AnimationTypeReferenceSlot {
  slot_number: number;
  animation_type_id: string;
  animation_type_label: string;
  status: AnimationTypeClassificationStatus;
  assigned_image: UploadedReferenceImageRecord | null;
  confidence_score: number | null;
  visual_characteristics: string[];
  classification_explanation: string;
  custom_style_label: string | null;
  style_profile: AnimationReferenceStyleProfile | null;
  needs_review_reason: string | null;
  candidate_alternatives: AnimationCategoryCandidateScore[];
  assignment_source: 'ai_auto' | 'user_corrected' | 'unassigned';
  approved: boolean;
  approved_at: string | null;
  updated_at: string | null;
}

export interface UnassignedReferenceImage {
  image: UploadedReferenceImageRecord;
  analysis: ImageAnalysisResult;
  status: 'Needs Review' | 'Unmatched';
  reason: string;
}

export interface AnimationReferenceLibraryState {
  schema_version: '1.0';
  workflow_step: number;
  last_run_id: string | null;
  last_analyzed_at: string | null;
  usable_image_count: number;
  total_uploaded_count: number;
  model_used: string | null;
  slots: AnimationTypeReferenceSlot[];
  unassigned_images: UnassignedReferenceImage[];
  approved_at: string | null;
  updated_at: string | null;
}

export interface ActiveAnimationReferenceBinding {
  animationTypeId: string;
  imageUrl: string | null;
  originalFilename?: string | null;
  customStyleLabel?: string | null;
  visualCharacteristics: string[];
  styleProfile: AnimationReferenceStyleProfile | null;
  approvedAt?: string | null;
}

export interface VisualStyleConfig {
  animationType: string;
  artStyle: string;
  animationStyle: string;
  visualRefinementEnabled?: boolean;
  visualRefinement: VisualRefinementConfig;
  customStyleValues: VisualStyleCustomValues;
  continuitySettings: ActionMotionContinuitySettings;
  activeAnimationReference?: ActiveAnimationReferenceBinding | null;
  lighting?: string;
  colorPalette?: string;
  rendering?: string;
  textureAndDetail?: string;
  customInstructions?: string;
  configurationVersion: number;
  updated_at?: string | null;
}

export interface StoryInputForm {
  raw_idea: string;
  /** User direction kept separate from the AI-generated premise. */
  creative_direction?: string;
  title: string;
  genre: string;
  setting_and_era: string;
  theme: string;
  main_characters: string;
  central_conflict: string;
  tone_and_pov: string;
  target_audience: string;
  language: string;
  planned_ending: string;
  target_chapters: number;
}

export interface MissingInfoItem {
  field: string;
  question_my: string;
  importance: 'required' | 'recommended';
  status: 'missing' | 'resolved' | 'unknown';
  user_answer: string | null;
}

export interface StoryInputProfile {
  extracted_title: string;
  extracted_genres: string[];
  extracted_setting: string | null;
  extracted_themes: string[];
  extracted_characters: string[];
  extracted_conflict: string | null;
  extracted_ending: string | null;
  user_defined_facts: string[];
  ai_suggestions: string[];
  /** Intentional Act 1 mysteries that must receive causal payoffs. */
  open_plot_hooks?: string[];
  /** Explicit narrative questions raised by the user's premise. */
  narrative_questions?: string[];
  contradictions_detected: string[];
  initial_story_concept: string;
  missing_information_report: MissingInfoItem[];
  validated_at: string | null;
}

export interface ProjectMeta {
  project_id: string;
  title: string;
  language: 'myanmar';
  genre: string[];
  created_at: string;
  updated_at: string;
}

export interface ProjectConfiguration {
  writing_mode: 'chapter_by_chapter';
  chapter_generation_mode: 'part_by_part';
  approval_mode: 'manual' | 'automated';
  auto_continue: boolean;
  default_output_language: 'myanmar';
}

export interface ConfirmedFact {
  fact_id: string;
  fact: string;
  source_stage: string;
  confirmed_at: string;
  provenance: 'user_defined' | 'approved_architecture' | 'approved_part';
}

export interface StoryBible {
  status: 'draft' | 'approved';
  premise: string;
  theme: string[];
  tone: string;
  point_of_view: string;
  writing_style: string;
  central_conflict: string;
  beginning_arc: string;
  development_arc: string;
  climax_arc: string;
  planned_ending: string;
  major_revelations: string[];
  confirmed_facts: ConfirmedFact[];
  approved_at: string | null;
  plot_structure?: string;
  ending_style?: string;
  audience_rating?: string;
  continuity_rules?: string[];
  custom_instructions?: string;
  world_setting?: string;
  world_history_lore?: string[];
  factions_and_organizations?: string[];
  culture_and_society?: string[];
  timeline_chronology?: string;
}

export interface RelationshipRecord {
  target_character_id: string;
  target_character_name: string;
  relation_type: string;
  dynamic_notes: string;
}

export interface CharacterIdentity {
  age: string | null;
  role: string;
  appearance: string;
  personality: string;
  backstory: string;
  speech_pattern: string;
  /** Stable acoustic identity used by voice/video generation; optional for legacy projects. */
  voice_profile?: {
    pitch: string;
    timbre: string;
    resonance: string;
    speaking_pace: string;
    accent_and_dialect: string;
    articulation: string;
    emotional_baseline: string;
    vocal_signature: string;
    consistency_constraints: string[];
  };
  arc_goal: string;
}

export interface CharacterDynamicState {
  location_id: string | null;
  location_name: string;
  physical_condition: string;
  emotional_condition: string;
  knowledge: string[];
  relationships: RelationshipRecord[];
  possessions: string[];
  clothing: string;
}

export interface CharacterStateSnapshot {
  snapshot_id: string;
  chapter_id: string | null;
  part_id: string | null;
  recorded_at: string;
  reason: string;
  state: CharacterDynamicState;
}

export interface CharacterNameIdentity {
  character_id: string;
  character_name: string;
  localized_name_my?: string;
}

export function resolveCharacterDisplayName(
  character: Pick<CharacterRecord, 'character_name' | 'localized_name_my'> | Pick<CharacterNameIdentity, 'character_name' | 'localized_name_my'>
): string {
  return character.localized_name_my?.trim() || character.character_name?.trim() || '';
}

export interface CharacterRecord {
  character_id: string;
  character_name: string;
  localized_name_my?: string;
  identity: CharacterIdentity;
  current_state: CharacterDynamicState;
  state_history: CharacterStateSnapshot[];
}

export interface WorldRule {
  rule_id: string;
  title: string;
  description: string;
  scope: string;
}

export interface LocationRecord {
  location_id: string;
  name: string;
  atmosphere: string;
  visual_details: string;
  story_significance: string;
}

export interface ImportantObject {
  object_id: string;
  name: string;
  description: string;
  current_owner_id: string | null;
  current_location_id: string | null;
  narrative_role: string;
}

export interface WorldBible {
  status: 'draft' | 'approved';
  era_and_geography: string;
  social_context: string;
  rules: WorldRule[];
  locations: LocationRecord[];
  important_objects: ImportantObject[];
}

export interface PlannedPartBlueprint {
  part_number: number;
  title: string;
  narrative_objective: string;
  expected_characters: string[];
  location_id: string | null;
}

export interface ChapterOutlineItem {
  chapter_id: string;
  character_identities?: CharacterNameIdentity[];
  chapter_number: number;
  title: string;
  objective: string;
  key_turning_point: string;
  estimated_parts_count: number;
  planned_parts: PlannedPartBlueprint[];
  status: 'not_started' | 'in_progress' | 'completed';
  approval_status: ApprovalStatus;
  /** Rich Blueprint Outline Metadata */
  chapter_summary?: string;
  purpose_in_story?: string;
  key_events?: string[];
  important_scenes?: string[];
  characters_involved?: string[];
  location?: string;
  locations_used?: string[];
  conflict?: string;
  emotional_arc?: string;
  new_information_revealed?: string[];
  foreshadowing?: string[];
  continuity_dependencies?: string[];
  ending_hook_or_transition?: string;
  expected_connection_to_next?: string;
  estimated_word_length?: number;
  estimated_chunks?: number;
  blueprint_version?: number;
}

// ============================================================================
// STORY BLUEPRINT & VERSIONING ARCHITECTURE (V5 REDESIGN)
// ============================================================================

export type BlueprintSectionKey =
  | 'main_story_info'
  | 'story_structure'
  | 'character_architecture'
  | 'world_building'
  | 'plot_architecture'
  | 'ending_architecture'
  | 'chapter_outlines';

export interface CanonProvenance {
  blueprint_version_number: number;
  blueprint_version_id: string;
  blueprint_content_hash: string;
  recorded_at: string;
}

export interface BlueprintMainStoryInfo {
  title: string;
  genre: string[];
  subgenres?: string[];
  theme: string[];
  premise: string;
  story_setting?: string;
  tone: string;
  writing_style: string;
  point_of_view: string;
  tense?: string;
  language: string;
  target_audience: string;
  plot_structure?: string;
  narrative_perspective?: string;
  chronology_notes?: string;
  ending_style_preference?: string;
  continuity_rules?: string[];
  special_instructions?: string;
}

export interface BlueprintStoryStructure {
  opening_hook: string;
  inciting_incident: string;
  first_turning_point: string;
  rising_action: string;
  midpoint_shift: string;
  complications_escalation: string;
  crisis?: string;
  dark_night_all_is_lost: string;
  climax: string;
  falling_action: string;
  resolution: string;
  ending_impact: string;
}

export interface BlueprintCharacterArchitectureEntry {
  character_id: string;
  name: string;
  localized_name_my?: string;
  role: string;
  age?: string | null;
  appearance?: string;
  clothing?: string;
  speech_pattern?: string;
  background?: string;
  personality: string;
  motivation_goal: string;
  strengths?: string;
  weaknesses?: string;
  internal_conflict: string;
  character_arc: string;
  status?: string;
  relationships: Array<{
    target_character_id: string;
    target_name: string;
    dynamic: string;
  }>;
  visual_identity_notes: string;
}

export interface BlueprintWorldBuilding {
  setting_and_era: string;
  historical_period?: string;
  geography?: string;
  cultures?: string;
  political_structures?: string;
  technology_or_magic_rules?: string;
  limitations_and_consequences?: string;
  locations: LocationRecord[];
  rules_and_constraints: WorldRule[];
  atmosphere_and_culture: string;
  important_objects: ImportantObject[];
}

export interface BlueprintPlotArchitecture {
  central_conflict: string;
  main_plot: string;
  subplots: Array<{
    subplot_id: string;
    title: string;
    description: string;
    resolution_target: string;
  }>;
  major_twists: string[];
  foreshadowing_seeds: string[];
  mystery_payoffs: string[];
  unresolved_questions?: string[];
  planned_resolutions?: string[];
}

export interface BlueprintEndingArchitecture {
  ending_type: string;
  planned_ending: string;
  climax_payoff: string;
  final_character_states: Array<{
    character_id: string;
    character_name: string;
    final_state: string;
  }>;
  final_emotional_resonance: string;
  final_scene_direction?: string;
}

export type BlueprintApprovalState =
  | 'not_started'
  | 'draft'
  | 'under_review'
  | 'approved'
  | 'needs_revision'
  | 'rejected';

export interface BlueprintVersionRecord {
  version_id: string;
  version_number: number;
  content_hash: string;
  migrated_from_legacy?: boolean;
  created_at: string;
  action: 'generated' | 'edited' | 'regenerated_section' | 'regenerated_chapter_outline' | 'approved' | 'rejected';
  reason: string | null;
  status: BlueprintApprovalState;
  main_story_info: BlueprintMainStoryInfo;
  story_structure: BlueprintStoryStructure;
  character_architecture: BlueprintCharacterArchitectureEntry[];
  world_building: BlueprintWorldBuilding;
  plot_architecture: BlueprintPlotArchitecture;
  ending_architecture: BlueprintEndingArchitecture;
  chapter_outlines: ChapterOutlineItem[];
}

export interface StoryBlueprintRecord {
  /** Absent is interpreted as the supported legacy schema v0. */
  blueprint_schema_version?: 1;
  blueprint_id: string;
  current_version_number: number;
  approved_version_number: number | null;
  approved_version_id: string | null;
  approved_content_hash: string | null;
  migration_review_required?: boolean;
  status: BlueprintApprovalState;
  approved_at: string | null;
  rejection_reason: string | null;
  updated_at: string | null;
  source_tag: 'USER INPUT' | 'AI GENERATED';
  main_story_info: BlueprintMainStoryInfo;
  story_structure: BlueprintStoryStructure;
  character_architecture: BlueprintCharacterArchitectureEntry[];
  world_building: BlueprintWorldBuilding;
  plot_architecture: BlueprintPlotArchitecture;
  ending_architecture: BlueprintEndingArchitecture;
  chapter_outlines: ChapterOutlineItem[];
  versions: BlueprintVersionRecord[];
  affected_approved_chapter_ids: string[];
}

export interface ContinuityIssue {
  issue_id: string;
  severity: ContinuitySeverity;
  category: string;
  description: string;
  suggested_fix: string;
  resolved: boolean;
}

export interface ContinuityReport {
  status: 'pending' | 'passed' | 'needs_revision' | 'blocked_critical';
  checked_at: string | null;
  issues: ContinuityIssue[];
}

export interface QualityReport {
  score: number | null;
  status: 'pending' | 'evaluated';
  overall_result: string;
  strengths: string[];
  weaknesses: string[];
  required_corrections: string[];
  optional_improvements: string[];
}

export interface CharacterChangeProposal {
  character_id: string;
  character_name: string;
  location_id: string | null;
  location_name: string | null;
  physical_condition: string | null;
  emotional_condition: string | null;
  new_knowledge: string[];
  new_possessions: string[];
  removed_possessions: string[];
  clothing: string | null;
  relationship_updates: RelationshipRecord[];
  visual_change_note: string | null;
}

export interface TimelineEvent {
  event_id: string;
  event_description: string;
  story_time: string;
  location_id: string | null;
  involved_characters: string[];
  chapter_id: string | null;
  part_id: string | null;
  event_status: 'proposed' | 'confirmed';
}

export interface PlotThreadChangeProposal {
  action: 'introduce' | 'advance' | 'resolve';
  thread_id: string | null;
  title: string;
  description: string;
  planned_resolution: string | null;
}

export interface LocationChangeProposal {
  location_id: string | null;
  name: string;
  visual_details: string;
  atmosphere: string;
}

export interface ObjectChangeProposal {
  object_id: string | null;
  name: string;
  new_owner_id: string | null;
  new_location_id: string | null;
  note: string;
}

export interface MemoryUpdateProposal {
  new_facts: string[];
  character_changes: CharacterChangeProposal[];
  timeline_events: TimelineEvent[];
  plot_thread_changes: PlotThreadChangeProposal[];
  location_changes: LocationChangeProposal[];
  object_changes: ObjectChangeProposal[];
}

export interface PartVersion {
  version_id: string;
  version_number: number;
  created_at: string;
  action_type: 'generated' | 'revised' | 'rewritten' | 'edited';
  revision_reason: string | null;
  status: 'generated' | 'approved' | 'rejected' | 'superseded';
  title: string;
  narrative_objective: string;
  estimated_length: string;
  novel_text: string;
  opening_state: string;
  ending_state: string;
  part_summary: string;
  continuity_report: ContinuityReport;
  quality_report: QualityReport;
  memory_update_proposal: MemoryUpdateProposal;
}

export interface PartRecord {
  part_id: string;
  part_number: number;
  title: string;
  narrative_objective: string;
  version_id: string;
  version_number: number;
  status: 'generated' | 'approved' | 'rejected';
  approval_status: ApprovalStatus;
  novel_text: string;
  opening_state: string;
  ending_state: string;
  part_summary: string;
  estimated_length: string;
  continuity_report: ContinuityReport;
  quality_report: QualityReport;
  memory_update_proposal: MemoryUpdateProposal;
  approved_at: string | null;
  versions: PartVersion[];
}

export type ChapterLifecycleStatus =
  | 'PLANNED'
  | 'READY_TO_GENERATE'
  | 'GENERATING'
  | 'DRAFT'
  | 'VALIDATING'
  | 'REVIEW_REQUIRED'
  | 'APPROVED'
  | 'REJECTED'
  | 'FAILED'
  | 'CANCELLED'
  | 'PAUSED';

export interface ChapterChunkState {
  chunk_index: number;
  total_chunks: number;
  title: string;
  narrative_focus: string;
  status: 'pending' | 'generating' | 'completed' | 'failed';
  prose_text: string;
  summary: string;
  ending_state: string;
  estimated_tokens: number;
  output_tokens: number | null;
  error_message: string | null;
  updated_at: string;
}

export interface ChapterVersionRecord {
  version_id: string;
  version_number: number;
  created_at: string;
  source: 'generated' | 'chunked_generated' | 'revised' | 'rewritten' | 'edited' | 'restored';
  revision_reason: string | null;
  blueprint_version_number: number | null;
  blueprint_version_id?: string | null;
  blueprint_content_hash?: string | null;
  status: ChapterLifecycleStatus;
  title: string;
  compiled_prose: string;
  chapter_summary: string;
  chapter_ending: string;
  word_count: number;
  char_count: number;
  continuity_report: ContinuityReport;
  quality_report: QualityReport;
  memory_update_proposal: MemoryUpdateProposal;
  chunks: ChapterChunkState[];
}

export interface ChapterRecord {
  chapter_id: string;
  chapter_number: number;
  title: string;
  objective: string;
  status: 'not_started' | 'in_progress' | 'completed';
  approval_status: ApprovalStatus;
  parts: PartRecord[];
  chapter_summary: string;
  chapter_ending: string;
  approved_version_id: string | null;
  approved_at: string | null;
  /** V5 Chapter-by-Chapter Lifecycle, Versioning & Blueprint Provenance */
  chapter_lifecycle_status?: ChapterLifecycleStatus;
  explicitly_approved_by_user?: boolean;
  current_version_number?: number;
  approved_version_number?: number | null;
  source_blueprint_version?: number | null;
  source_blueprint_version_id?: string | null;
  source_blueprint_hash?: string | null;
  stale_against_blueprint?: boolean;
  stale_reason?: string | null;
  versions?: ChapterVersionRecord[];
  chunks?: ChapterChunkState[];
  last_generation_error?: string | null;
  rejection_reason?: string | null;
  token_usage_summary?: {
    estimated_input_tokens: number;
    actual_input_tokens: number | null;
    actual_output_tokens: number | null;
    total_tokens: number | null;
  } | null;
}

export interface PlotThread {
  thread_id: string;
  title: string;
  description: string;
  introduced_in: {
    chapter_id: string | null;
    part_id: string | null;
  };
  status: 'active' | 'resolved';
  last_updated_at: string | null;
  /** Chapter/part provenance for the most recently committed thread state; optional for legacy projects. */
  last_updated_chapter_id?: string | null;
  last_updated_part_id?: string | null;
  planned_resolution: string;
  resolution_reference: {
    chapter_id: string | null;
    part_id: string | null;
  } | null;
}

export interface VisualContinuityEntry {
  visual_id: string;
  subject_type: 'character' | 'location' | 'prop';
  subject_id: string;
  subject_name: string;
  description: string;
  source_chapter_id: string | null;
  source_part_id: string | null;
  updated_at: string;
}

export interface CharacterMemoryStateEntry {
  character_id: string;
  name: string;
  status: 'alive' | 'deceased' | 'missing' | 'unknown';
  current_location: string;
  emotional_state: string;
  physical_state: string;
  known_secrets_facts: string[];
  possessions: string[];
  relationships_state: RelationshipRecord[];
  last_updated_chapter_id: string | null;
  last_updated_chapter_number: number | null;
}

export interface TimelineMemoryEntry {
  timeline_id: string;
  chapter_id: string | null;
  chapter_number: number | null;
  day_time_marker: string;
  elapsed_duration: string;
  event_summary: string;
  recorded_at: string;
}

export interface LocationMemoryEntry {
  location_id: string;
  name: string;
  current_condition: string;
  discovered_clues: string[];
  last_visited_chapter_id: string | null;
}

export interface ObjectMemoryEntry {
  object_id: string;
  name: string;
  current_owner: string | null;
  current_location: string | null;
  status: 'intact' | 'damaged' | 'destroyed' | 'lost' | 'discovered' | 'transferred';
  last_updated_chapter_id: string | null;
}

export interface ContinuityMemorySnapshot {
  snapshot_id: string;
  memory_version: number;
  committed_at: string;
  source_chapter_id: string;
  source_chapter_number: number;
  source_chapter_version: number | null;
  character_memory: CharacterMemoryStateEntry[];
  timeline_memory: TimelineMemoryEntry[];
  location_memory: LocationMemoryEntry[];
  object_memory: ObjectMemoryEntry[];
  unresolved_threads_count: number;
  resolved_threads_count: number;
}

export interface StoryMemory {
  permanent_facts: ConfirmedFact[];
  character_states: CharacterRecord[];
  timeline: TimelineEvent[];
  active_plot_threads: PlotThread[];
  resolved_plot_threads: PlotThread[];
  visual_continuity: VisualContinuityEntry[];
  approved_part_summaries: Array<{
    chapter_id: string;
    part_id: string;
    part_number: number;
    title: string;
    summary: string;
    ending_state: string;
  }>;
  approved_chapter_summaries: Array<{
    chapter_id: string;
    chapter_number: number;
    title: string;
    summary: string;
    chapter_ending: string;
  }>;
  memory_version: number;
  /** Structured V5 Continuity Memory Layers + Immutable Approval Snapshots */
  character_memory?: CharacterMemoryStateEntry[];
  timeline_memory?: TimelineMemoryEntry[];
  location_memory?: LocationMemoryEntry[];
  object_memory?: ObjectMemoryEntry[];
  continuity_snapshots?: ContinuityMemorySnapshot[];
}

export interface WorkflowState {
  current_stage: WorkflowStage;
  current_chapter_id: string | null;
  current_part_id: string | null;
  approval_status: ApprovalStatus;
  generation_status: GenerationStatus;
  architecture_approved: boolean;
  outline_approved: boolean;
  bible_rejection_reason?: string | null;
  outline_rejection_reason?: string | null;
  screenplay_approval_status?: ApprovalStatus;
  screenplay_rejection_reason?: string | null;
}

export interface RevisionHistoryEntry {
  revision_id: string;
  timestamp: string;
  target_type:
    | 'story_idea'
    | 'story_concept'
    | 'story_blueprint'
    | 'story_bible'
    | 'chapter_outline'
    | 'part'
    | 'chapter'
    | 'complete_novel'
    | 'screenplay'
    | 'scene'
    | 'shot'
    | 'continuity_memory';
  target_id: string;
  version_id: string | null;
  action: string;
  reason: string;
}

export interface ExportHistoryEntry {
  export_id: string;
  exported_at: string;
  format: 'json' | 'txt' | 'markdown';
  approved_chapters_count: number;
  approved_parts_count: number;
}

export interface GenerationBudgetSettings {
  target_chapter_length_words: number;
  output_token_budget: number;
  context_budget_tokens: number;
  streaming_speed: 'instant' | 'fast' | 'normal' | 'slow';
  retry_policy: 'standard' | 'conservative' | 'no_retry';
  auto_chunk_long_chapters: boolean;
}

export interface GenerationJob {
  job_id: string;
  job_type:
    | 'ideas'
    | 'concept'
    | 'interpret'
    | 'architect'
    | 'blueprint'
    | 'blueprint_section'
    | 'generate_chapter'
    | 'generate_chapter_chunk'
    | 'generate_part'
    | 'revise_part'
    | 'rewrite_part'
    | 'revise_chapter'
    | 'rewrite_chapter'
    | 'screenplay'
    | 'shots';
  chapter_id: string | null;
  part_number: number | null;
  chunk_index?: number | null;
  total_chunks?: number | null;
  status: 'running' | 'paused' | 'cancelled' | 'completed' | 'interrupted' | 'failed';
  started_at: string;
  updated_at?: string | null;
  error_message: string | null;
  partial_text: string | null;
  provider_id?: string | null;
  model_id?: string | null;
  estimated_input_tokens?: number | null;
  estimated_output_tokens?: number | null;
  actual_input_tokens?: number | null;
  actual_output_tokens?: number | null;
  retry_count?: number;
  checkpoint_chunk_index?: number | null;
}

export interface ChapterCinematicJobRecord {
  cinematic_job_id: string;
  source_chapter_id: string;
  source_chapter_number: number;
  source_chapter_title: string;
  approved_chapter_version: number;
  approved_chapter_version_id: string | null;
  source_blueprint_version: number | null;
  source_blueprint_version_id?: string | null;
  source_blueprint_hash?: string | null;
  process_02_execution_id: string | null;
  status: 'completed' | 'running' | 'failed' | 'stale_chapter_revised';
  stale_reason: string | null;
  scene_ids: string[];
  shot_ids: string[];
  final_output_reference: string;
  created_at: string;
  updated_at: string;
}

// PHASE 4 & 6A — SCREENPLAY, SCENE MANAGER, SHOT WORKSPACE & FLOW AI EXPORT
export interface SceneDialogueLine {
  character: string;
  /** Canonical speaker reference; character remains as a legacy display label. */
  character_id?: string | null;
  parenthetical?: string;
  line: string;
}

export interface SceneRecord {
  scene_id: string;
  scene_number: number;
  source_chapter_id: string;
  source_part_id: string | null;
  scene_title: string;
  location: string;
  interior_or_exterior: 'INT' | 'EXT' | 'INT/EXT';
  day_or_night: 'DAY' | 'NIGHT' | 'DUSK' | 'DAWN';
  characters: string[];
  /** Canonical IDs corresponding to characters; optional for legacy saved scenes. */
  character_ids?: string[];
  action: string;
  dialogue: SceneDialogueLine[];
  emotional_tone: string;
  scene_description: string;
  approval_status: 'draft' | 'generated' | 'pending_user_approval' | 'needs_revision' | 'rejected' | 'approved';
  source_tag?: 'USER INPUT' | 'AI GENERATED';
  source_blueprint_version?: number | null;
  source_blueprint_version_id?: string | null;
  source_blueprint_hash?: string | null;
  stale_against_blueprint?: boolean;
  stale_reason?: string | null;
  created_at: string;
  updated_at: string;
}

export type TransitionType =
  | 'Hard Cut'
  | 'Match Cut'
  | 'Match on Action'
  | 'Cross Dissolve'
  | 'Whip Pan'
  | 'J-Cut'
  | 'L-Cut'
  | 'Fade In'
  | 'Fade Out'
  | 'Audio Bridge';

export interface ShotTransitionContinuity {
  incoming_transition: string;
  outgoing_transition: string;
  transition_type: TransitionType;
  transition_timing: string;
  visual_continuity: string;
  audio_continuity: string;
  previous_shot_id: string | null;
  next_shot_id: string | null;
  validated: boolean;
  continuity_warnings?: string[];
}

export interface ShotRecord {
  shot_id: string;
  scene_id: string;
  shot_number: number;
  shot_duration: string;
  shot_type: string;
  camera_angle: string;
  camera_movement: string;
  lens: string;
  composition: string;
  character_position: string;
  character_action: string;
  facial_expression: string;
  environment: string;
  lighting: string;
  color_palette: string;
  /** Optional V2 P5.3 frame-state persistence; absent on legacy shots. */
  first_frame_state?: string;
  last_frame_state?: string;
  scene_end_state?: string;
  first_frame_prompt: string;
  last_frame_prompt: string;
  motion_prompt: string;
  dialogue: string;
  voice_direction: string;
  sound_effects: string;
  ambient_sound: string;
  background_music: string;
  negative_prompt: string;
  continuity_notes: string;
  transition_continuity?: ShotTransitionContinuity;
  start_frame_state_id?: string | null;
  end_frame_state_id?: string | null;
  action_sequence_ids?: string[];
  approval_status?: ApprovalStatus;
  source_tag?: 'USER INPUT' | 'AI GENERATED';
  /** Canonical character IDs actually visible/audible in this shot. */
  character_ids?: string[];
  /** Canonical speaker IDs for the dialogue spoken in this shot, in dialogue order. */
  dialogue_character_ids?: string[];
  /** Fully expanded, immutable identity/voice anchors embedded in every video prompt box. */
  character_identity_lock?: string;
  source_blueprint_version?: number | null;
  source_blueprint_version_id?: string | null;
  source_blueprint_hash?: string | null;
  stale_against_blueprint?: boolean;
  stale_reason?: string | null;
  updated_at: string;
}

// ============================================================================
// CINEMATIC INTELLIGENCE ARCHITECTURE (TASK 05)
// ============================================================================

export type ContinuityRuleCode =
  | 'CHARACTER_TELEPORTATION'
  | 'SUDDEN_POSE_CHANGE'
  | 'MISSING_ACTION_STEP'
  | 'UNEXPECTED_PROP_PRESENCE'
  | 'UNEXPLAINED_PROP_OWNERSHIP_CHANGE'
  | 'CLOTHING_APPEARANCE_INCONSISTENCY'
  | 'ENVIRONMENT_STATE_INCONSISTENCY'
  | 'INVALID_FRAME_TRANSITION'
  | 'CONFLICTING_SHOT_DESCRIPTION'
  | 'UNRESOLVED_AMBIGUITY';

export interface EnvironmentSetDressing {
  environment_id: string;
  location_id: string | null;
  scene_id: string | null;
  name: string;
  room_layout: string;
  furniture: string[];
  background_objects: string[];
  lighting_conditions: string;
  weather_conditions?: string;
  lighting_changes?: string;
  environmental_details: string;
  must_remain_present_objects: string[];
  door_states: Record<string, 'open' | 'closed' | 'locked'>;
}

export interface CharacterVisualState {
  state_id: string;
  character_id: string;
  character_name: string;
  environment_id: string;
  position: string;
  body_orientation: string;
  pose: string;
  hand_body_position?: string;
  movement_direction?: string;
  current_action?: string;
  previous_action?: string | null;
  next_expected_action?: string | null;
  clothing: string;
  appearance: string;
  facial_expression: string;
  held_prop_ids: string[];
  physical_condition: string;
  present_in_environment: boolean;
}

export type PropStateValue =
  | 'held'
  | 'placed'
  | 'moved'
  | 'opened'
  | 'closed'
  | 'consumed'
  | 'removed'
  | 'in_environment';

export interface PropContinuityItem {
  prop_id: string;
  name: string;
  appearance: string;
  initial_location: string;
  current_location: string;
  environment_id: string;
  owner_character_id: string | null;
  state: PropStateValue;
  object_condition?: string;
  object_orientation?: string;
  must_remain_present?: boolean;
}

export interface PropStateChange {
  change_id: string;
  prop_id: string;
  shot_id: string | null;
  beat_id: string | null;
  from_state: PropStateValue;
  to_state: PropStateValue;
  from_location: string;
  to_location: string;
  from_owner_character_id: string | null;
  to_owner_character_id: string | null;
  action_reason: string;
}

export interface PropTransitionEffect {
  prop_id: string;
  to_state: PropStateValue;
  to_location: string;
  to_owner_character_id: string | null;
}

export interface AtomicActionBeat {
  beat_id: string;
  action_id: string;
  order_index: number;
  scene_id: string | null;
  shot_id: string | null;
  character_id: string;
  action_description: string;
  starting_state: string;
  ending_state: string;
  required_previous_action_id: string | null;
  duration_guidance: string;
  environment_id: string;
  prop_ids: string[];
  character_post_state?: {
    position?: string;
    body_orientation?: string;
    pose?: string;
    facial_expression?: string;
    environment_id?: string;
    present_in_environment?: boolean;
    clothing?: string;
    appearance?: string;
  };
  prop_transitions?: PropTransitionEffect[];
  door_state_change?: {
    door_id: string;
    to_state: 'open' | 'closed' | 'locked';
  };
  requires_open_door_id?: string | null;
  requires_held_prop_id?: string | null;
  requires_starting_pose?: string | null;
}

export interface ActionSequence {
  action_id: string;
  scene_id: string | null;
  shot_id: string | null;
  source_prose: string;
  summary: string;
  beat_ids: string[];
}

export interface FramePropSnapshot {
  prop_id: string;
  name: string;
  location: string;
  owner_character_id: string | null;
  state: PropStateValue;
}

export interface FrameVisualState {
  frame_state_id: string;
  shot_id: string;
  scene_id: string;
  frame_role: 'start' | 'end';
  environment_id: string;
  lighting_conditions: string;
  camera_framing: string;
  character_states: CharacterVisualState[];
  prop_states: FramePropSnapshot[];
  door_states: Record<string, 'open' | 'closed' | 'locked'>;
  must_remain_present_objects: string[];
  inherited_from_frame_state_id?: string | null;
  justified_transition_note?: string | null;
}

export interface CinematicContinuityFinding {
  finding_id: string;
  rule_code: ContinuityRuleCode;
  severity: 'CRITICAL' | 'MAJOR' | 'MINOR' | 'AMBIGUITY';
  category: string;
  message: string;
  affected_scene_id: string | null;
  affected_shot_id: string | null;
  affected_character_id: string | null;
  affected_prop_id: string | null;
  requires_user_review: boolean;
  resolved: boolean;
  suggested_fix: string;
}

export interface CinematicIntelligenceData {
  schema_version: '1.0';
  generated_at: string;
  updated_at: string;
  environments: EnvironmentSetDressing[];
  initial_character_states: CharacterVisualState[];
  props: PropContinuityItem[];
  prop_changes: PropStateChange[];
  action_sequences: ActionSequence[];
  action_beats: AtomicActionBeat[];
  frame_states: FrameVisualState[];
  continuity_findings: CinematicContinuityFinding[];
  unresolved_ambiguities_count: number;
  last_validated_at: string | null;
}

export interface ScreenplaySceneBridge {
  scene_number: number;
  chapter_id: string;
  part_id: string;
  slugline: string;
  characters_present: string[];
  visual_continuity_notes: string[];
  dialogue_cues: string[];
  suggested_shots: string[];
  sfx_and_bgm_notes: string;
}

export type NotificationStageId =
  | 'analyzing_user_input'
  | 'developing_story_concept'
  | 'building_story_structure'
  | 'generating_novel'
  | 'checking_story_continuity'
  | 'creating_story_bible'
  | 'converting_novel_into_screenplay'
  | 'breaking_down_scenes'
  | 'breaking_down_shots'
  | 'generating_first_frame_prompts'
  | 'generating_last_frame_prompts'
  | 'generating_motion_cinematic_prompts'
  | 'running_ai_quality_validation'
  | 'automatically_approving_valid_outputs'
  | 'preparing_final_production_package'
  | 'final_output_ready';

export type NotificationStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'paused'
  | 'cancelled'
  | 'failed'
  | 'blocked';

export type ProductionRunStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'blocked';

export interface ProductionPauseRecord {
  pause_id: string;
  paused_at: string;
  resumed_at: string | null;
  progress_percent: number;
  stage_id: NotificationStageId | null;
  stage_number: number;
  current_shot_number: number | null;
  current_task: string;
  checkpoint_id: string;
}

export interface ProductionCheckpoint {
  checkpoint_id: string;
  saved_at: string;
  paused_at: string | null;
  cancelled_at: string | null;
  progress_percent: number;
  current_stage_id: NotificationStageId | null;
  current_stage_number: number;
  current_stage_label: string;
  current_shot_number: number | null;
  current_shot_id: string | null;
  current_task: string;
  last_completed_stage_id: NotificationStageId | null;
  last_completed_stage_number: number;
  last_completed_stage_label: string | null;
  completed_stage_ids: NotificationStageId[];
  completed_part_keys: string[];
  completed_screenplay_chapter_ids: string[];
  completed_shot_scene_ids: string[];
  completed_first_frame_shot_ids: string[];
  completed_last_frame_shot_ids: string[];
  completed_motion_shot_ids: string[];
  chapters_count: number;
  scenes_count: number;
  shots_count: number;
  generated_prompts_count: number;
  story_title: string;
  selected_chapter_id?: string | null;
  selected_chapter_number?: number | null;
  selected_chapter_title?: string | null;
  prompt_snapshots: Array<{
    shot_id: string;
    shot_number: number;
    has_first_frame: boolean;
    has_last_frame: boolean;
    has_motion_prompt: boolean;
  }>;
}

export interface WorkflowNotificationEvent {
  id: string;
  stage_id: NotificationStageId;
  stage_number: number;
  label: string;
  status: NotificationStatus;
  detail: string;
  timestamp: string;
  acknowledged?: boolean;
}

export interface AutomationIssueRecord {
  issue_id: string;
  stage_id: NotificationStageId;
  severity: 'CRITICAL' | 'MAJOR' | 'MINOR';
  message: string;
  repaired: boolean;
  recorded_at: string;
}

export interface AutomationRunState {
  run_id: string | null;
  status: ProductionRunStatus;
  started_at: string | null;
  completed_at: string | null;
  paused_at?: string | null;
  resumed_at?: string | null;
  cancelled_at?: string | null;
  current_stage_id: NotificationStageId | null;
  current_stage_number: number;
  current_shot_number?: number | null;
  current_task?: string | null;
  last_completed_stage_id?: NotificationStageId | null;
  total_stages: number;
  stages: WorkflowNotificationEvent[];
  issues: AutomationIssueRecord[];
  auto_repairs_count: number;
  pause_history?: ProductionPauseRecord[];
  production_checkpoint?: ProductionCheckpoint | null;
}

export type ProcessId = 'PROCESS_01_NOVEL_CREATION' | 'PROCESS_02_CINEMATIC_PRODUCTION';

export type Process01StepId =
  | 'novel_input'
  | 'novel_creation_dashboard'
  | 'full_novel_review'
  | 'user_approved';

export type Process02StepId =
  | 'approved_novel'
  | 'cinematic_dashboard'
  | 'final_output';

export type ProcessKind = 'process_01' | 'process_02';

export type CanonicalProcessStatus =
  | 'IDLE'
  | 'RUNNING'
  | 'PAUSED'
  | 'AWAITING_USER_APPROVAL'
  | 'CANCELLED'
  | 'COMPLETED'
  | 'ERROR';

export interface ProcessExecutionHistoryEntry {
  entry_id: string;
  timestamp: string;
  run_id: string | null;
  action: string;
  from_status: CanonicalProcessStatus;
  to_status: CanonicalProcessStatus;
  stage_id: NotificationStageId | null;
  message: string;
}

export interface ProcessIntermediateResults {
  chapters_count?: number;
  parts_count?: number;
  words_count?: number;
  story_bible_facts_count?: number;
  cinematic_environments_count?: number;
  cinematic_beats_count?: number;
  continuity_findings_count?: number;
  scenes_count?: number;
  shots_count?: number;
  prompts_count?: number;
}

export interface ProcessExecutionState {
  process_kind: ProcessKind;
  run_id: string | null;
  status: CanonicalProcessStatus;
  progress_percent: number;
  current_stage_id: NotificationStageId | null;
  current_stage_number: number;
  current_shot_number: number | null;
  current_task: string | null;
  last_completed_stage_id: NotificationStageId | null;
  total_stages: number;
  stages: WorkflowNotificationEvent[];
  issues: AutomationIssueRecord[];
  auto_repairs_count: number;
  started_at: string | null;
  paused_at: string | null;
  resumed_at: string | null;
  cancelled_at: string | null;
  completed_at: string | null;
  error_message: string | null;
  checkpoint: ProductionCheckpoint | null;
  pause_history: ProductionPauseRecord[];
  execution_history: ProcessExecutionHistoryEntry[];
  intermediate_results?: ProcessIntermediateResults;
  source_novel_snapshot_id?: string | null;
  source_novel_version_id?: string | null;
  selected_chapter_id?: string | null;
  selected_chapter_number?: number | null;
  selected_chapter_title?: string | null;
}

export interface ApprovedNovelChapterSnapshot {
  chapter_id: string;
  chapter_number: number;
  title: string;
  summary: string;
  compiled_text: string;
  word_count: number;
  /** Approval transaction identity for Process 02 enforcement; optional for legacy snapshots. */
  approval_version_id?: string | null;
  approved_at?: string | null;
}

export interface ApprovedNovelSnapshot {
  snapshot_id: string;
  version_id?: string;
  draft_revision?: number;
  content_digest?: string;
  source_project_id: string;
  source_mode: 'process_01_approval' | 'standalone_approved_import' | 'direct_blueprint';
  novel_title: string;
  genre: string[];
  approved_at: string;
  approval_notes: string;
  chapters_count: number;
  parts_count: number;
  word_count: number;
  char_count: number;
  story_bible_summary: string;
  character_names: string[];
  chapters: ApprovedNovelChapterSnapshot[];
  cinematic_intelligence?: CinematicIntelligenceData | null;
  visualStyleConfig?: VisualStyleConfig | null;
}

export interface TwoStageProcessRecord {
  process_01_status: 'in_progress' | 'awaiting_approval' | 'user_approved' | 'needs_revision';
  process_01_approved_at: string | null;
  process_02_entry_mode: 'awaiting_approved_novel' | 'linked_process_01' | 'standalone_import' | 'direct_blueprint';
  process_02_source_snapshot: ApprovedNovelSnapshot | null;
  process_02_unlocked_at: string | null;
  last_synced_at: string | null;
  process_01_run?: ProcessExecutionState;
  process_02_run?: ProcessExecutionState;
}

/** Legacy modes remain readable; the active creation UI exposes the two AI modes. */
export type StoryCreationMode = 'generate_ideas' | 'ai_novel_creation' | 'manual_story' | 'chatgpt_assistant';

export type ChatGptFieldSource = 'IMPORTED' | 'AUTO_DETECTED' | 'MANUAL' | 'AUTO';

export interface ChatGptChapterEntry {
  chapter_number: number;
  title: string;
  objective: string;
  key_turning_point: string;
  summary: string;
}

export interface ChatGptCharacterEntry {
  name: string;
  age: string;
  role: string;
  appearance: string;
  clothing: string;
  personality: string;
  backstory: string;
  arc_goal: string;
  relationships: string;
  possessions: string[];
}

export interface ChatGptLocationEntry {
  name: string;
  region_or_era: string;
  atmosphere: string;
  visual_details: string;
  lighting_conditions: string;
  story_significance: string;
}

export interface ChatGptPropEntry {
  name: string;
  description: string;
  owner: string;
  location: string;
  narrative_role: string;
}

export interface ChatGptParsedStoryData {
  export_scenario: 'story_only' | 'story_with_style' | 'unstructured';
  detected_language: string;
  title: string;
  genre: string[];
  themes: string[];
  story_tone: string;
  narrative_perspective: string;
  writing_style: string;
  ending_style: string;
  setting_and_era: string;
  central_conflict: string;
  planned_ending: string;
  target_chapters: number;
  synopsis: string;
  original_story: string;
  chapters: ChatGptChapterEntry[];
  characters: ChatGptCharacterEntry[];
  environments_locations: ChatGptLocationEntry[];
  props: ChatGptPropEntry[];
  character_visual_direction: string;
  environment_visual_direction: string;
  action_motion_continuity: string;
  story_continuity_notes: string;
  custom_style_instructions: string;
  unrecognized_sections: Array<{ heading: string; content: string }>;
}

export interface ChatGptEditableMetadata {
  title: string;
  genre: string;
  themes: string;
  setting_and_era: string;
  story_tone: string;
  narrative_perspective: string;
  central_conflict: string;
  planned_ending: string;
  target_chapters: number;
  synopsis: string;
  story_continuity_notes: string;
  custom_style_instructions: string;
}

export interface ChatGptImportRecord {
  import_id: string;
  source_type: 'chatgpt_txt' | 'unstructured_txt';
  parse_confidence: 'high' | 'partial' | 'low';
  original_filename: string;
  file_size_bytes: number;
  original_text: string;
  original_story_immutable: string;
  has_export_markers: boolean;
  recognized_sections: string[];
  missing_sections: string[];
  parsed_data: ChatGptParsedStoryData;
  edited_metadata: ChatGptEditableMetadata;
  imported_visual_style: VisualStyleConfig;
  selected_animation_type?: string | null;
  field_sources: Record<string, ChatGptFieldSource>;
  confirmation_status: 'pending_review' | 'confirmed' | 'cancelled';
  confirmed_at: string | null;
  imported_at: string;
  prompt_version: string;
  configuration_version: number;
  warnings: string[];
}

export type ProductionMode = 'novel' | 'direct_video';

/** Additive V2 S1-S5 output namespace. Never replaces approved Blueprint or V1 records. */
export interface V2PipelineShotRecord {
  shot_id: string;
  chapter_number: number;
  shot_number: number;
  first_frame_state?: string;
  last_frame_state?: string;
  scene_end_state?: string;
  standalone_provenance?: {
    canon_id: string;
    canon_content_hash: string;
  };
  three_boxes: {
    box1FirstFrame: string;
    box2LastFrame: string;
    box3CompleteMotionAndCinematic: string;
    standalone_provenance?: {
      canon_id: string;
      canon_content_hash: string;
    };
  };
  stage5_output: Record<string, unknown>;
}
export interface V2PipelineStage5SceneCheckpointRecord {
  scene_id: string;
  scene_index: number;
  input_digest: string;
  output_digest: string;
  shots: Array<Record<string, unknown>>;
  visual_lock_block: string;
  warnings: string[];
  normalizationEvents: Array<{ sceneId: string; shotId: string; field: string; before: string; after: string }>;
  retryEvents: Array<{ sceneId: string; attempt: number; reason: string }>;
  scene_end_state: string;
}
export interface V2PipelineChapterRecord {
  chapter_number: number;
  status?: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  stale?: boolean;
  prevChapterDigest?: string | null;
  completedSceneIds?: string[];
  /** Incremental Stage 5 scene checkpoints; absent on legacy schema-v1 records. */
  stage5SceneCheckpoints?: V2PipelineStage5SceneCheckpointRecord[];
  /** Owner token prevents a cancelled/superseded run from overwriting a newer run. */
  stage5RunId?: string;
  stage3?: Record<string, unknown>;
  stage4?: Record<string, unknown>;
  stage5?: Record<string, unknown>;
  shots: V2PipelineShotRecord[];
}
export interface V2PipelineCheckpoint {
  stage: 1 | 2 | 3 | 4 | 5;
  chapter_number: number | null;
  completed_stages: Array<1 | 2 | 3 | 4 | 5>;
  updated_at: string;
}
export interface V2StandaloneCanonProvenance {
  canon_id: string;
  canon_content_hash: string;
  stage1_approved_hash: string;
  stage2_approved_hash: string;
  recorded_at: string;
}

export interface V2PipelineRecord {
  schema_version: 1;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  /** Absent for Blueprint-free standalone runs; retained for legacy Blueprint records. */
  blueprint_provenance?: CanonProvenance;
  mode?: 'blueprint' | 'standalone';
  standalone_provenance?: V2StandaloneCanonProvenance;
  stage1ApprovedHash?: string;
  stage2ApprovedHash?: string;
  visualStyleId?: 'realistic_film' | 'dark_2d_anime' | 'stylized_3d';
  targetChapters?: number;
  stage1?: Record<string, string>;
  stage2?: Record<string, unknown>;
  chapters: V2PipelineChapterRecord[];
  warnings: string[];
  /** Sanitized key labels only; never persist key IDs, raw keys, or secret material. */
  keyRotations?: Array<{
    fromLabel: string;
    toLabel: string;
    reason: string;
    stage?: 1 | 2 | 3 | 4 | 5;
    timestamp: string;
  }>;
  /** Shared S1-S5 provider dispatch budget snapshot. */
  callBudget?: {
    used: number;
    limit?: number;
    remaining?: number;
  };
  checkpoint: V2PipelineCheckpoint;
  updated_at: string;
}

export interface NovelProject {
  schema_version: '1.0';
  project: ProjectMeta;
  configuration: ProjectConfiguration;
  story_creation_mode?: StoryCreationMode;
  /** Selects novel prose production or direct Blueprint-to-video production. */
  production_mode?: ProductionMode;
  chatgpt_assistant_animation_type?: string | null;
  chatgpt_import?: ChatGptImportRecord | null;
  novel_ideas: StoryIdeaItem[];
  selected_idea_id: string | null;
  story_concept: StoryConceptState;
  story_input: StoryInputForm;
  writing_preferences?: WritingPreferences;
  my_own_story_config?: MyOwnStoryConfig;
  visualStyleConfig?: VisualStyleConfig;
  input_profile: StoryInputProfile | null;
  story_bible: StoryBible;
  characters: CharacterRecord[];
  world: WorldBible;
  chapter_outline: ChapterOutlineItem[];
  story_memory: StoryMemory;
  chapters: ChapterRecord[];
  complete_novel_review: CompleteNovelReview;
  cinematic_intelligence?: CinematicIntelligenceData;
  scenes: SceneRecord[];
  shots: ShotRecord[];
  workflow: WorkflowState;
  automation_run: AutomationRunState;
  workflow_activity: WorkflowNotificationEvent[];
  revision_history: RevisionHistoryEntry[];
  export_history: ExportHistoryEntry[];
  active_job: GenerationJob | null;
  used_ids: string[];
  process_architecture?: TwoStageProcessRecord;
  /** V5 Redesign Top-Level Structures */
  story_blueprint?: StoryBlueprintRecord | null;
  /** V2 S1-S5 generated data is isolated from legacy V1 screenplay records. */
  v2Pipeline?: V2PipelineRecord;
  generation_budget_settings?: GenerationBudgetSettings;
  chapter_cinematic_jobs?: ChapterCinematicJobRecord[];
  project_mode?: 'production';
  owner_uid?: string | null;
  migrated_at?: string | null;
}

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  createdAt: string;
  updatedAt: string;
}

export interface LegacyMigrationStatus {
  unclaimedCount: number;
  unclaimedTitles: string[];
  claimedByUid: string | null;
  claimedAt: string | null;
  availableToClaim: boolean;
}

/** Production-only execution and diagnostics contracts. */
export type StudioExecutionMode = 'production';

export type StudioLogPageScope =
  | 'page_01'
  | 'page_1_5'
  | 'page_1_6'
  | 'page_02'
  | 'page_03'
  | 'page_04'
  | 'page_05';

export interface ApiProcessResultRecord {
  id: string;
  timestamp: string;
  scenarioCode?: string;
  processScope?: 'process_01' | 'process_02' | 'shared';
  pageScope?: StudioLogPageScope;
  keyId?: string | null;
  keyName?: string | null;
  keyTrail?: string[];
  provider?: string | null;
  modelId?: string | null;
  tokens?: number | null;
  operation: string;
  stage: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED' | 'CANCELLED' | 'RUNNING';
  durationMs: number;
  summary: string;
  details?: string;
}

export interface TestingResultRecord {
  id: string;
  timestamp: string;
  testCode?: string;
  processScope?: 'process_01' | 'process_02' | 'shared';
  testName: string;
  category: string;
  status: 'PASS' | 'FAIL' | 'WARN' | 'RUNNING';
  durationMs: number;
  summary: string;
  details?: string;
}

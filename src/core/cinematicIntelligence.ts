import type {
  ActionMotionContinuitySettings,
  ActionSequence,
  AtomicActionBeat,
  CharacterVisualState,
  CinematicContinuityFinding,
  CinematicIntelligenceData,
  EnvironmentSetDressing,
  FramePropSnapshot,
  FrameVisualState,
  NovelProject,
  PropContinuityItem,
  PropStateChange,
  PropStateValue,
  SceneRecord,
  ShotRecord,
} from './types';
import {
  buildGlobalVisualDirectionPrompt,
  normalizeVisualStyleConfig,
} from './visualStyleConfig';
import { resolveApprovedBlueprintVersion } from './blueprintHash';

function isoNow(): string {
  return new Date().toISOString();
}

export function createEmptyCinematicIntelligence(timestamp = isoNow()): CinematicIntelligenceData {
  return {
    schema_version: '1.0',
    generated_at: timestamp,
    updated_at: timestamp,
    environments: [],
    initial_character_states: [],
    props: [],
    prop_changes: [],
    action_sequences: [],
    action_beats: [],
    frame_states: [],
    continuity_findings: [],
    unresolved_ambiguities_count: 0,
    last_validated_at: null,
  };
}

export interface DecomposeActionOptions {
  actionId: string;
  characterId: string;
  characterName?: string;
  environmentId: string;
  sceneId?: string | null;
  shotId?: string | null;
  initialPose?: string;
  initialPosition?: string;
  doorId?: string;
  propIds?: string[];
  propNameMap?: Record<string, string>;
  targetCharacterId?: string | null;
  targetCharacterName?: string;
  targetEnvironmentId?: string | null;
  targetEnvironmentName?: string;
}

/**
 * Splits compound prose descriptions into ordered atomic physical beats with explicit
 * sequential dependencies (required_previous_action_id) and state preconditions.
 */
export function decomposeProseActionToAtomicBeats(
  prose: string,
  options: DecomposeActionOptions
): { sequence: ActionSequence; beats: AtomicActionBeat[] } {
  const cleanProse = prose.trim() || 'Character performs measured physical beat in place';
  const charLabel = options.characterName || options.characterId;
  const doorId = options.doorId || 'main_door';
  const primaryPropId = options.propIds?.[0] ?? null;
  const primaryPropName =
    (primaryPropId && options.propNameMap?.[primaryPropId]) || primaryPropId || 'prop';

  // Split by sequential narrative connectors: commas, "and then", "then", "and", semicolons, periods
  const rawClauses = cleanProse
    .replace(/\band\s+then\b/gi, '|')
    .replace(/\bthen\b/gi, '|')
    .replace(/\s*,\s*(?:and\s+)?/gi, '|')
    .replace(/\s+and\s+/gi, '|')
    .replace(/[.;]+/g, '|')
    .split('|')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const clauses = rawClauses.length > 0 ? rawClauses : [cleanProse];
  const beats: AtomicActionBeat[] = [];
  let runningPose = (options.initialPose || 'standing').toLowerCase();
  let runningPos = options.initialPosition || 'center_room';
  let runningEnvId = options.environmentId;
  let runningDoorState: 'open' | 'closed' = 'closed';
  let runningHandleStage: 'none' | 'reached' | 'grasped' | 'turned' = 'none';
  let prevBeatId: string | null = null;

  clauses.forEach((clause, idx) => {
    const low = clause.toLowerCase();
    const beatId = `${options.actionId}_BEAT_${String(idx + 1).padStart(2, '0')}`;
    const startDescParts: string[] = [`pose=${runningPose}`, `pos=${runningPos}`];
    const endDescParts: string[] = [];

    const beat: AtomicActionBeat = {
      beat_id: beatId,
      action_id: options.actionId,
      order_index: idx + 1,
      scene_id: options.sceneId ?? null,
      shot_id: options.shotId ?? null,
      character_id: options.characterId,
      action_description: clause,
      starting_state: '',
      ending_state: '',
      required_previous_action_id: prevBeatId,
      duration_guidance: '1.2s',
      environment_id: runningEnvId,
      prop_ids: [],
    };

    // Detect posture transitions
    if (/\bstand(s|ing)?\s+up\b|\brise(s|n)?\b|\bgets?\s+up\b/i.test(low)) {
      beat.requires_starting_pose = runningPose === 'seated' ? 'seated' : undefined;
      runningPose = 'standing';
      beat.character_post_state = {
        ...beat.character_post_state,
        pose: 'standing',
        position: runningPos,
        body_orientation: 'upright_forward',
      };
      beat.duration_guidance = '1.2s';
      endDescParts.push('pose=standing');
    } else if (/\bsit(s|ting)?(\s+down)?\b|\btake(s)?\s+a\s+seat\b|\bseated\b/i.test(low)) {
      runningPose = 'seated';
      beat.character_post_state = {
        ...beat.character_post_state,
        pose: 'seated',
        position: runningPos,
      };
      beat.duration_guidance = '1.5s';
      endDescParts.push('pose=seated');
    }

    // Detect walking/approaching movement (excluding "walks through")
    if (
      (/\bwalk(s|ing)?\b|\bmove(s|ing)?\b|\bstep(s|ping)?\b|\bapproach(es|ing)?\b/i.test(low)) &&
      !/\bwalk(s|ing)?\s+through\b|\bstep(s|ping)?\s+through\b/i.test(low)
    ) {
      if (low.includes('door')) {
        runningPos = 'at_doorway';
      } else if (low.includes('table') || low.includes('desk')) {
        runningPos = 'beside_table';
      } else if (low.includes('window')) {
        runningPos = 'at_window';
      } else {
        runningPos = `moved_step_${idx + 1}`;
      }
      if (runningPose === 'seated') {
        beat.requires_starting_pose = 'standing';
      }
      runningPose = 'walking';
      beat.character_post_state = {
        ...beat.character_post_state,
        pose: 'walking',
        position: runningPos,
        body_orientation: low.includes('door') ? 'facing_door' : 'facing_target',
      };
      beat.duration_guidance = '1.8s';
      endDescParts.push(`pos=${runningPos}`, 'pose=walking');
    }

    // Detect granular door-handle actions: reaches -> grasps -> turns handle
    if (/\breach(es|ing)?\b.*\b(handle|knob|latch|door)\b/i.test(low)) {
      runningHandleStage = 'reached';
      runningPos = 'at_doorway';
      runningPose = 'reaching_standing';
      beat.character_post_state = {
        ...beat.character_post_state,
        pose: 'reaching_standing',
        position: 'at_doorway',
        body_orientation: 'facing_door',
      };
      beat.duration_guidance = '0.8s';
      endDescParts.push('hand=reaching_handle', 'pos=at_doorway');
    } else if (/\b(grasp|grasps|grasping|grip|grips|gripping|hold|holds|holding|touch|touches|touching)\b.*\b(handle|knob|latch)\b/i.test(low)) {
      runningHandleStage = 'grasped';
      runningPos = 'at_doorway';
      runningPose = 'holding_handle';
      beat.character_post_state = {
        ...beat.character_post_state,
        pose: 'holding_handle',
        position: 'at_doorway',
        body_orientation: 'facing_door',
      };
      beat.duration_guidance = '0.7s';
      endDescParts.push('hand=grasped_handle', 'pos=at_doorway');
    } else if (/\b(turn|turns|turning|twist|twists|twisting|rotate|rotates|unlatch|unlatches)\b.*\b(handle|knob|latch)\b/i.test(low)) {
      runningHandleStage = 'turned';
      runningPos = 'at_doorway';
      runningPose = 'turning_handle';
      beat.character_post_state = {
        ...beat.character_post_state,
        pose: 'turning_handle',
        position: 'at_doorway',
        body_orientation: 'facing_door',
      };
      beat.duration_guidance = '0.8s';
      endDescParts.push('hand=turned_handle', 'latch=disengaged');
    }

    // Detect opening/closing doors (pushes door open / pulls door open / opens door)
    if (
      (/\bopen(s|ing)?\b|\bpush(es|ing)?\b.*\bdoor\b|\bpull(s|ing)?\b.*\bdoor\b/i.test(low)) &&
      (low.includes('door') || /\bit\b/.test(low))
    ) {
      runningDoorState = 'open';
      beat.door_state_change = { door_id: doorId, to_state: 'open' };
      beat.character_post_state = {
        ...beat.character_post_state,
        pose: 'standing',
        position: 'at_doorway',
        body_orientation: 'facing_door',
      };
      runningPose = 'standing';
      runningPos = 'at_doorway';
      beat.duration_guidance = '1.0s';
      endDescParts.push(`door[${doorId}]=open`);
    } else if (/\bclose(s|ing)?\b|\bshut(s|ting)?\b/i.test(low) && (low.includes('door') || /\bit\b/.test(low))) {
      runningDoorState = 'closed';
      runningHandleStage = 'none';
      beat.door_state_change = { door_id: doorId, to_state: 'closed' };
      beat.duration_guidance = '1.0s';
      endDescParts.push(`door[${doorId}]=closed`);
    }

    // Detect walking through doorway / exiting / entering
    if (
      /\bleave(s|ing)?\b|\bexit(s|ing)?\b|\bwalk(s|ing)?\s+through\b|\bstep(s|ping)?\s+through\b|\bmove(s|ing)?\s+through\b/i.test(
        low
      )
    ) {
      const mentionsDoor =
        low.includes('door') ||
        low.includes('doorway') ||
        runningPos === 'at_doorway' ||
        low.includes('through') ||
        low.includes('room');
      if (mentionsDoor) {
        beat.requires_open_door_id = doorId;
      }
      if (options.targetEnvironmentId) {
        runningEnvId = options.targetEnvironmentId;
        runningPos = 'threshold_entered';
        beat.character_post_state = {
          ...beat.character_post_state,
          environment_id: options.targetEnvironmentId,
          position: 'threshold_entered',
          pose: 'walking',
          present_in_environment: true,
        };
        endDescParts.push(`env=${options.targetEnvironmentName || options.targetEnvironmentId}`);
      } else {
        runningPos = 'outside_exited';
        beat.character_post_state = {
          ...beat.character_post_state,
          position: 'outside_exited',
          pose: 'walking',
          present_in_environment: false,
        };
        endDescParts.push('present_in_environment=false');
      }
      beat.duration_guidance = '1.5s';
    }

    // Detect prop interactions (pick up / drink / put back / hand over)
    if (primaryPropId) {
      if (/\bpick(s|ing)?\s+up\b|\blift(s|ing)?\b|\bgrab(s|bing)?\b|\btake(s|ing)?\b/i.test(low)) {
        beat.prop_ids = [primaryPropId];
        beat.prop_transitions = [
          {
            prop_id: primaryPropId,
            to_state: 'held',
            to_location: `held_by_${options.characterId}`,
            to_owner_character_id: options.characterId,
          },
        ];
        beat.duration_guidance = '1.0s';
        endDescParts.push(`prop[${primaryPropName}]=held_by_${charLabel}`);
      } else if (/\bdrink(s|ing)?\b|\bsip(s|ping)?\b/i.test(low)) {
        beat.prop_ids = [primaryPropId];
        beat.requires_held_prop_id = primaryPropId;
        beat.prop_transitions = [
          {
            prop_id: primaryPropId,
            to_state: 'held',
            to_location: `held_by_${options.characterId}`,
            to_owner_character_id: options.characterId,
          },
        ];
        beat.character_post_state = {
          ...beat.character_post_state,
          facial_expression: 'paused_sipping',
        };
        beat.duration_guidance = '1.5s';
        endDescParts.push(`consumed_sip(${primaryPropName})`);
      } else if (
        /\bput(s|ting)?\s+(?:it\s+)?back\b|\bset(s|ting)?\s+(?:it\s+)?down\b|\bplace(s|ing)?\b/i.test(low)
      ) {
        beat.prop_ids = [primaryPropId];
        beat.requires_held_prop_id = primaryPropId;
        beat.prop_transitions = [
          {
            prop_id: primaryPropId,
            to_state: 'placed',
            to_location: 'surface_table',
            to_owner_character_id: null,
          },
        ];
        beat.duration_guidance = '1.0s';
        endDescParts.push(`prop[${primaryPropName}]=placed_on_table`);
      } else if (
        /\bhand(s|ing)?\b|\bgive(s|ing)?\b|\bpass(es|ing)?\b|\btransfer(s|ring)?\b/i.test(low)
      ) {
        const nextOwner = options.targetCharacterId ?? null;
        beat.prop_ids = [primaryPropId];
        beat.requires_held_prop_id = primaryPropId;
        beat.prop_transitions = [
          {
            prop_id: primaryPropId,
            to_state: 'held',
            to_location: nextOwner ? `held_by_${nextOwner}` : 'handed_off',
            to_owner_character_id: nextOwner,
          },
        ];
        beat.duration_guidance = '1.3s';
        endDescParts.push(
          `prop[${primaryPropName}]=held_by_${options.targetCharacterName || nextOwner || 'recipient'}`
        );
      }
    }

    if (endDescParts.length === 0) {
      endDescParts.push(`completed(${clause.slice(0, 48)})`);
    }

    beat.starting_state = startDescParts.join(', ');
    beat.ending_state = endDescParts.join(', ');
    beats.push(beat);
    prevBeatId = beatId;
  });

  const sequence: ActionSequence = {
    action_id: options.actionId,
    scene_id: options.sceneId ?? null,
    shot_id: options.shotId ?? null,
    source_prose: cleanProse,
    summary: `${charLabel}: ${beats.map((b) => b.action_description).join(' -> ')}`,
    beat_ids: beats.map((b) => b.beat_id),
  };

  return { sequence, beats };
}

/**
 * Generates initial structured Cinematic Intelligence Data directly from Process 01
 * Story Bible, Characters, World, Locations, and Chapters without polluting literary prose.
 */
export function buildCinematicIntelligenceFromProject(
  project: NovelProject
): CinematicIntelligenceData {
  const ts = isoNow();
  const approvedBp = !project.story_blueprint?.migration_review_required
    ? resolveApprovedBlueprintVersion(project.story_blueprint)
    : null;
  const sourceLocations = approvedBp?.world_building.locations ?? project.world.locations;
  const sourceObjects =
    approvedBp?.world_building.important_objects ?? project.world.important_objects;
  const sourceEraGeography =
    approvedBp?.world_building.setting_and_era ||
    approvedBp?.world_building.geography ||
    project.world.era_and_geography;

  const baseEnvList: EnvironmentSetDressing[] = (
    sourceLocations.length > 0
      ? sourceLocations
      : [
          {
            location_id: 'LOC_001',
            name: project.story_input.setting_and_era.trim() || 'Primary Story Room',
            atmosphere: 'Naturalistic atmospheric interior',
            visual_details: 'Wooden desk, chair, framed window, main doorway',
            story_significance: 'Opening story environment',
          },
        ]
  ).map((loc, idx) => ({
    environment_id: `ENV_${String(idx + 1).padStart(3, '0')}`,
    location_id: loc.location_id,
    scene_id: null,
    name: loc.name,
    room_layout: `Structured set derived from ${loc.name}: entry doorway at rear-left, focal table center, window right.`,
    furniture: ['Wooden table', 'Single chair', 'Wall shelf'],
    background_objects: [
      loc.visual_details || 'Period ambient furnishings',
      'Practical brass lamp',
    ],
    lighting_conditions:
      loc.atmosphere || 'Warm practical key light balanced with cool exterior shadow',
    weather_conditions: sourceEraGeography.includes('မိုး') ? 'Monsoon rain atmosphere' : 'Clear ambient weather',
    lighting_changes: buildGlobalVisualDirectionPrompt(project.visualStyleConfig),
    environmental_details: loc.story_significance || sourceEraGeography,
    must_remain_present_objects: ['Wooden table', 'Main doorway', 'Practical brass lamp'],
    door_states: { main_door: 'closed' },
  }));

  const envByLocId = new Map<string, EnvironmentSetDressing>(
    baseEnvList
      .filter((e) => e.location_id)
      .map((e) => [e.location_id as string, e])
  );
  const defaultEnv = baseEnvList[0];

  const props: PropContinuityItem[] = [];
  const addedPropNames = new Set<string>();

  for (const obj of sourceObjects) {
    const env = (obj.current_location_id && envByLocId.get(obj.current_location_id)) || defaultEnv;
    const owner = obj.current_owner_id || null;
    props.push({
      prop_id: `PROP_${obj.object_id || String(props.length + 1).padStart(3, '0')}`,
      name: obj.name,
      appearance: obj.description || 'Consistent period artifact',
      initial_location: owner ? `held_by_${owner}` : 'surface_table',
      current_location: owner ? `held_by_${owner}` : 'surface_table',
      environment_id: env.environment_id,
      owner_character_id: owner,
      state: owner ? 'held' : 'placed',
      object_condition: 'intact',
      object_orientation: 'upright_resting',
      must_remain_present: true,
    });
    addedPropNames.add(obj.name.toLowerCase());
  }

  const dynamicStatesMap = new Map(
    (project.story_memory.character_states.length > 0
      ? project.story_memory.character_states
      : project.characters
    ).map((c) => [c.character_id, c])
  );

  const canonCharList =
    approvedBp && approvedBp.character_architecture.length > 0
      ? approvedBp.character_architecture.map((archChar) => {
          const dyn = dynamicStatesMap.get(archChar.character_id);
          return {
            character_id: archChar.character_id,
            character_name: archChar.name,
            location_id: dyn?.current_state.location_id ?? null,
            possessions: dyn?.current_state.possessions ?? [],
            clothing: dyn?.current_state.clothing || archChar.clothing || '',
            appearance: archChar.appearance || dyn?.identity.appearance || '',
            emotional_condition: dyn?.current_state.emotional_condition || '',
            physical_condition: dyn?.current_state.physical_condition || 'Steady',
          };
        })
      : project.characters.map((ch) => ({
          character_id: ch.character_id,
          character_name: ch.character_name,
          location_id: ch.current_state.location_id,
          possessions: ch.current_state.possessions ?? [],
          clothing: ch.current_state.clothing || '',
          appearance: ch.identity.appearance || '',
          emotional_condition: ch.current_state.emotional_condition || '',
          physical_condition: ch.current_state.physical_condition || 'Steady',
        }));

  for (const ch of canonCharList) {
    for (const poss of ch.possessions) {
      if (!poss.trim() || addedPropNames.has(poss.trim().toLowerCase())) continue;
      const env =
        (ch.location_id && envByLocId.get(ch.location_id)) ||
        defaultEnv;
      props.push({
        prop_id: `PROP_CHAR_${String(props.length + 1).padStart(3, '0')}`,
        name: poss.trim(),
        appearance: `${poss.trim()} carried by ${ch.character_name}`,
        initial_location: `held_by_${ch.character_id}`,
        current_location: `held_by_${ch.character_id}`,
        environment_id: env.environment_id,
        owner_character_id: ch.character_id,
        state: 'held',
        object_condition: 'intact',
        object_orientation: 'carried_in_hand',
        must_remain_present: false,
      });
      addedPropNames.add(poss.trim().toLowerCase());
    }
  }

  const initialCharacterStates: CharacterVisualState[] = canonCharList.map((ch, idx) => {
    const env =
      (ch.location_id && envByLocId.get(ch.location_id)) ||
      defaultEnv;
    const heldIds = props
      .filter((p) => p.owner_character_id === ch.character_id && p.state === 'held')
      .map((p) => p.prop_id);

    return {
      state_id: `CSTATE_INIT_${String(idx + 1).padStart(3, '0')}`,
      character_id: ch.character_id,
      character_name: ch.character_name,
      environment_id: env.environment_id,
      position: idx === 0 ? 'center_left_beside_table' : 'near_doorway',
      body_orientation: idx === 0 ? 'facing_table' : 'facing_center',
      pose: 'standing',
      hand_body_position: heldIds.length > 0 ? 'hands_holding_assigned_prop' : 'hands_relaxed_at_sides',
      movement_direction: 'stationary',
      current_action: 'Standing in initial scene blocking',
      previous_action: null,
      next_expected_action: 'Responds to opening scene beat',
      clothing: ch.clothing || 'Consistent story wardrobe (unspecified details)',
      appearance: ch.appearance || 'Consistent facial appearance',
      facial_expression: ch.emotional_condition || 'Composed alert focus',
      held_prop_ids: heldIds,
      physical_condition: ch.physical_condition || 'Steady',
      present_in_environment: true,
    };
  });

  const styleCfg = normalizeVisualStyleConfig(project.visualStyleConfig);
  const cs = styleCfg.continuitySettings;

  // Extract chapter-part narrative actions into ordered Atomic Action Sequences without altering novel prose
  const actionSequences: ActionSequence[] = [];
  const actionBeats: AtomicActionBeat[] = [];
  const leadChar = initialCharacterStates[0];
  const propMap: Record<string, string> = Object.fromEntries(props.map((p) => [p.prop_id, p.name]));

  if (leadChar && cs.enabled) {
    let seqCounter = 1;
    for (const ch of project.chapters) {
      for (const part of ch.parts) {
        const sourceText = part.part_summary || part.narrative_objective;
        if (!sourceText.trim()) continue;
        const actionId = `ACT_P1_${String(seqCounter++).padStart(3, '0')}`;
        if (cs.actionDecomposition) {
          const { sequence, beats } = decomposeProseActionToAtomicBeats(sourceText, {
            actionId,
            characterId: leadChar.character_id,
            characterName: leadChar.character_name,
            environmentId: leadChar.environment_id,
            initialPose: 'standing',
            initialPosition: leadChar.position,
            propIds: props.length > 0 ? [props[0].prop_id] : [],
            propNameMap: propMap,
          });
          actionSequences.push(sequence);
          actionBeats.push(...beats);
        } else {
          const singleBeatId = `${actionId}_BEAT_01`;
          actionBeats.push({
            beat_id: singleBeatId,
            action_id: actionId,
            order_index: 1,
            scene_id: null,
            shot_id: null,
            character_id: leadChar.character_id,
            action_description: sourceText.trim(),
            starting_state: `pose=${leadChar.pose}, pos=${leadChar.position}`,
            ending_state: `completed(${sourceText.trim().slice(0, 48)})`,
            required_previous_action_id: null,
            duration_guidance: '2.0s',
            environment_id: leadChar.environment_id,
            prop_ids: [],
          });
          actionSequences.push({
            action_id: actionId,
            scene_id: null,
            shot_id: null,
            source_prose: sourceText.trim(),
            summary: `${leadChar.character_name}: ${sourceText.trim()}`,
            beat_ids: [singleBeatId],
          });
        }
      }
    }
  }

  // Flag real essential ambiguities instead of inventing silent assumptions
  const continuityFindings: CinematicContinuityFinding[] = [];
  if (cs.enabled && cs.characterStateTracking) {
    project.characters.forEach((ch) => {
      if (!ch.current_state.clothing || !ch.current_state.clothing.trim()) {
        continuityFindings.push({
          finding_id: `AMB_WARDROBE_${ch.character_id}`,
          rule_code: 'UNRESOLVED_AMBIGUITY',
          severity: 'AMBIGUITY',
          category: 'Wardrobe Specification',
          message: `Character "${ch.character_name}" has no explicit wardrobe specified for visual continuity.`,
          affected_scene_id: null,
          affected_shot_id: null,
          affected_character_id: ch.character_id,
          affected_prop_id: null,
          requires_user_review: true,
          resolved: false,
          suggested_fix: `Specify "${ch.character_name}" clothing in Character Profile or Cinematic Intelligence before Process 02.`,
        });
      }
    });
  }

  const data: CinematicIntelligenceData = {
    schema_version: '1.0',
    generated_at: project.cinematic_intelligence?.generated_at || ts,
    updated_at: ts,
    environments: baseEnvList,
    initial_character_states: initialCharacterStates,
    props,
    prop_changes: [],
    action_sequences: actionSequences,
    action_beats: actionBeats,
    frame_states: [],
    continuity_findings: continuityFindings,
    unresolved_ambiguities_count: continuityFindings.filter((f) => f.requires_user_review && !f.resolved)
      .length,
    last_validated_at: ts,
  };

  return data;
}

function cloneCharStates(list: CharacterVisualState[]): CharacterVisualState[] {
  return list.map((c) => ({ ...c, held_prop_ids: [...c.held_prop_ids] }));
}

function clonePropSnapshots(list: FramePropSnapshot[]): FramePropSnapshot[] {
  return list.map((p) => ({ ...p }));
}

/**
 * Links Process 02 scenes and shots directly to Environments, Character States, Props,
 * Ordered Action Beats, and chained Start/End Frame Visual States, enriching Box 1/2/3 prompts.
 */
export function applyCinematicIntelligenceToScenesAndShots(
  project: NovelProject,
  scenes: SceneRecord[],
  shots: ShotRecord[],
  baseIntelligence?: CinematicIntelligenceData | null
): {
  cinematicIntelligence: CinematicIntelligenceData;
  scenes: SceneRecord[];
  shots: ShotRecord[];
} {
  const ts = isoNow();
  const baseData = structuredClone(
    baseIntelligence || project.cinematic_intelligence || buildCinematicIntelligenceFromProject(project)
  );

  const styleCfg = normalizeVisualStyleConfig(project.visualStyleConfig);
  const cs = styleCfg.continuitySettings;

  // Optional continuity features may be disabled, but critical frame-pair integrity is never bypassed.
  if (!cs.enabled) {
    const criticalFrameFindings = validateCinematicContinuity(
      baseData,
      { shots, scenes },
      { enabled: false, startEndFrameValidation: false }
    );
    return {
      cinematicIntelligence: {
        ...baseData,
        updated_at: ts,
        continuity_findings: criticalFrameFindings,
        unresolved_ambiguities_count: criticalFrameFindings.filter(
          (finding) => finding.requires_user_review && !finding.resolved
        ).length,
        last_validated_at: ts,
      },
      scenes,
      shots,
    };
  }

  // Ensure every scene has a linked environment
  const environments = [...baseData.environments];
  const envBySceneId = new Map<string, EnvironmentSetDressing>();
  for (const sc of scenes) {
    let matched =
      environments.find((e) => e.scene_id === sc.scene_id) ||
      environments.find((e) => e.name.toLowerCase() === sc.location.toLowerCase());
    if (!matched) {
      matched = {
        environment_id: `ENV_SC_${sc.scene_id}`,
        location_id: null,
        scene_id: sc.scene_id,
        name: sc.location,
        room_layout: `${sc.interior_or_exterior}. ${sc.location} structured set`,
        furniture: ['Focal table', 'Doorway threshold', 'Room seating'],
        background_objects: [sc.scene_description || 'Atmospheric background props'],
        lighting_conditions: `${sc.day_or_night} cinematic lighting`,
        environmental_details: sc.emotional_tone || 'Dramatic atmosphere',
        must_remain_present_objects: ['Focal table', 'Doorway threshold'],
        door_states: { main_door: 'closed' },
      };
      environments.push(matched);
    }
    envBySceneId.set(sc.scene_id, matched);
  }

  const sceneOrder = new Map<string, number>(
    scenes.map((sc, idx) => [sc.scene_id, sc.scene_number || idx + 1])
  );
  const sortedShots = [...shots].sort((a, b) => {
    const sA = sceneOrder.get(a.scene_id) ?? 9999;
    const sB = sceneOrder.get(b.scene_id) ?? 9999;
    if (sA !== sB) return sA - sB;
    return a.shot_number - b.shot_number;
  });

  const propMap: Record<string, string> = Object.fromEntries(
    baseData.props.map((p) => [p.prop_id, p.name])
  );

  let runningChars: CharacterVisualState[] =
    baseData.initial_character_states.length > 0
      ? cloneCharStates(baseData.initial_character_states)
      : [
          {
            state_id: 'CSTATE_INIT_001',
            character_id: 'CHAR_001',
            character_name: project.characters[0]?.character_name || 'Protagonist',
            environment_id: environments[0]?.environment_id || 'ENV_001',
            position: 'center_room',
            body_orientation: 'facing_forward',
            pose: 'standing',
            clothing: project.characters[0]?.current_state.clothing || 'Period coat',
            appearance: project.characters[0]?.identity.appearance || 'Consistent appearance',
            facial_expression: 'Alert',
            held_prop_ids: [],
            physical_condition: 'Steady',
            present_in_environment: true,
          },
        ];

  let runningProps: FramePropSnapshot[] = baseData.props.map((p) => ({
    prop_id: p.prop_id,
    name: p.name,
    location: p.current_location,
    owner_character_id: p.owner_character_id,
    state: p.state,
  }));

  const frameStates: FrameVisualState[] = [];
  const propChanges: PropStateChange[] = [];
  const shotSequences: ActionSequence[] = [];
  const shotBeats: AtomicActionBeat[] = [];
  const enrichedShots: ShotRecord[] = [];
  let prevEndState: FrameVisualState | null = null;
  let prevSceneId: string | null = null;

  const formatCharAnchor = (c: CharacterVisualState, includeExpr: boolean) =>
    `character_id=${c.character_id}; ${c.character_name} (${c.appearance}; ${c.clothing}; ${c.pose} at ${c.position}${
      includeExpr ? `; expression: ${c.facial_expression}` : ''
    }${
      c.held_prop_ids.length > 0
        ? `, holding ${c.held_prop_ids.map((id) => propMap[id] || id).join(', ')}`
        : ''
    })`;

  const formatBeatTimeline = (beats: AtomicActionBeat[]) =>
    beats
      .map(
        (b, bIdx) =>
          `Beat ${bIdx + 1} (${b.duration_guidance}): ${b.action_description} [${b.starting_state} -> ${b.ending_state}]`
      )
      .join(' | ');

  const resolveActiveCharacterIds = (
    shot: ShotRecord,
    scene: SceneRecord | undefined
  ): Set<string> | null => {
    if (shot.character_ids?.length) return new Set(shot.character_ids);
    if (scene?.character_ids?.length) return new Set(scene.character_ids);
    const sceneNames = scene?.characters ?? [];
    if (sceneNames.length === 0) return null;
    const resolvedIds: string[] = [];
    for (const name of sceneNames) {
      const match = project.characters.find(
        (character) =>
          character.character_name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase()
      );
      if (!match) return null;
      resolvedIds.push(match.character_id);
    }
    return new Set(resolvedIds);
  };

  for (let i = 0; i < sortedShots.length; i += 1) {
    const shot = sortedShots[i];
    const scene = scenes.find((s) => s.scene_id === shot.scene_id);
    const env = envBySceneId.get(shot.scene_id) || environments[0];
    const sameSceneAsPrev = prevSceneId === shot.scene_id && prevEndState !== null;

    // Next shot inherits previous shot's End Frame State when shotToShotInheritance is active
    const useInheritance = cs.shotToShotInheritance && prevEndState !== null;
    const startChars = useInheritance && prevEndState
      ? cloneCharStates(prevEndState.character_states)
      : cloneCharStates(runningChars);
    const startProps =
      useInheritance && cs.objectStateTracking && prevEndState
        ? clonePropSnapshots(prevEndState.prop_states)
        : clonePropSnapshots(runningProps);
    const startDoors =
      useInheritance && cs.objectStateTracking && prevEndState
        ? { ...prevEndState.door_states }
        : { ...env.door_states };

    let justifiedTransitionNote: string | null = null;
    if (!sameSceneAsPrev && useInheritance && prevEndState) {
      justifiedTransitionNote = `Scene transition from ${prevSceneId} to ${shot.scene_id} (${env.name}; ${scene?.day_or_night || 'NIGHT'})`;
    } else if (useInheritance && prevEndState) {
      justifiedTransitionNote = `Directly inherits ${prevEndState.frame_state_id} visual state`;
    }

    const activeCharacterIds = resolveActiveCharacterIds(shot, scene);
    if (activeCharacterIds) {
      const missingCharacterIds = [...activeCharacterIds].filter(
        (id) => !startChars.some((character) => character.character_id === id)
      );
      if (missingCharacterIds.length > 0) {
        throw new Error(
          `Shot ${shot.shot_id} references character IDs without cinematic state: ${missingCharacterIds.join(', ')}.`
        );
      }
      for (const character of startChars) {
        const isActive = activeCharacterIds.has(character.character_id);
        character.present_in_environment = isActive;
        if (isActive) {
          character.environment_id = env.environment_id;
          if (!sameSceneAsPrev) {
            character.position = shot.character_position || character.position;
          }
        }
      }
    } else if (!sameSceneAsPrev && useInheritance && prevEndState) {
      // Preserve legacy scene behavior when no canonical cast metadata is available.
      for (const character of startChars) {
        character.environment_id = env.environment_id;
        character.position = shot.character_position || character.position;
        character.present_in_environment = true;
      }
    }

    const startStateId = `FSTATE_${shot.shot_id}_START`;
    const startFrameState: FrameVisualState = {
      frame_state_id: startStateId,
      shot_id: shot.shot_id,
      scene_id: shot.scene_id,
      frame_role: 'start',
      environment_id: env.environment_id,
      lighting_conditions: shot.lighting || env.lighting_conditions,
      camera_framing: `${shot.shot_type} (${shot.camera_angle})`,
      character_states: startChars,
      prop_states: startProps,
      door_states: startDoors,
      must_remain_present_objects: cs.environmentStateTracking
        ? [...env.must_remain_present_objects]
        : [],
      inherited_from_frame_state_id: useInheritance ? (prevEndState?.frame_state_id ?? null) : null,
      justified_transition_note: justifiedTransitionNote,
    };
    frameStates.push(startFrameState);

    // Decompose shot action using the first character actually present in this shot.
    const activeStartChars = startChars.filter((character) => character.present_in_environment);
    const leadChar = activeStartChars[0] || startChars[0];
    const actionId = `ACT_SHOT_${shot.shot_id}`;
    const rawActionProse =
      shot.character_action || shot.motion_prompt || 'Advances dramatic beat steadily';
    const { sequence, beats } = cs.actionDecomposition
      ? decomposeProseActionToAtomicBeats(rawActionProse, {
          actionId,
          characterId: leadChar.character_id,
          characterName: leadChar.character_name,
          environmentId: env.environment_id,
          sceneId: shot.scene_id,
          shotId: shot.shot_id,
          initialPose: leadChar.pose,
          initialPosition: leadChar.position,
          propIds: baseData.props.map((p) => p.prop_id),
          propNameMap: propMap,
          targetCharacterId: activeStartChars[1]?.character_id ?? null,
          targetCharacterName: activeStartChars[1]?.character_name,
        })
      : {
          sequence: {
            action_id: actionId,
            scene_id: shot.scene_id,
            shot_id: shot.shot_id,
            source_prose: rawActionProse,
            summary: `${leadChar.character_name}: ${rawActionProse}`,
            beat_ids: [`${actionId}_BEAT_01`],
          },
          beats: [
            {
              beat_id: `${actionId}_BEAT_01`,
              action_id: actionId,
              order_index: 1,
              scene_id: shot.scene_id,
              shot_id: shot.shot_id,
              character_id: leadChar.character_id,
              action_description: rawActionProse,
              starting_state: `pose=${leadChar.pose}, pos=${leadChar.position}`,
              ending_state: `completed(${rawActionProse.slice(0, 48)})`,
              required_previous_action_id: null,
              duration_guidance: shot.shot_duration || '4s',
              environment_id: env.environment_id,
              prop_ids: [],
            } satisfies AtomicActionBeat,
          ],
        };
    shotSequences.push(sequence);
    shotBeats.push(...beats);

    // Apply beat transitions deterministically to compute End Frame Visual State
    const endChars = cloneCharStates(startChars);
    const endProps = clonePropSnapshots(startProps);
    const endDoors = { ...startDoors };

    for (const beat of beats) {
      if (cs.characterStateTracking) {
        const targetChar = endChars.find((c) => c.character_id === beat.character_id);
        if (targetChar && beat.character_post_state) {
          if (beat.character_post_state.position) targetChar.position = beat.character_post_state.position;
          if (beat.character_post_state.pose) targetChar.pose = beat.character_post_state.pose;
          if (beat.character_post_state.body_orientation) {
            targetChar.body_orientation = beat.character_post_state.body_orientation;
          }
          if (beat.character_post_state.facial_expression) {
            targetChar.facial_expression = beat.character_post_state.facial_expression;
          }
          if (beat.character_post_state.environment_id) {
            targetChar.environment_id = beat.character_post_state.environment_id;
          }
          if (beat.character_post_state.present_in_environment !== undefined) {
            targetChar.present_in_environment = beat.character_post_state.present_in_environment;
          }
        }
      }
      if (cs.objectStateTracking) {
        if (beat.door_state_change) {
          endDoors[beat.door_state_change.door_id] = beat.door_state_change.to_state;
        }
        if (beat.prop_transitions) {
          for (const pt of beat.prop_transitions) {
            const pSnap = endProps.find((p) => p.prop_id === pt.prop_id);
            if (pSnap) {
              propChanges.push({
                change_id: `PCHG_${shot.shot_id}_${propChanges.length + 1}`,
                prop_id: pt.prop_id,
                shot_id: shot.shot_id,
                beat_id: beat.beat_id,
                from_state: pSnap.state,
                to_state: pt.to_state,
                from_location: pSnap.location,
                to_location: pt.to_location,
                from_owner_character_id: pSnap.owner_character_id,
                to_owner_character_id: pt.to_owner_character_id,
                action_reason: beat.action_description,
              });
              pSnap.state = pt.to_state;
              pSnap.location = pt.to_location;
              pSnap.owner_character_id = pt.to_owner_character_id;
            }
          }
        }
      }
    }

    // Sync held_prop_ids cleanly with prop snapshots
    for (const cState of endChars) {
      if (cs.objectStateTracking) {
        cState.held_prop_ids = endProps
          .filter((p) => p.owner_character_id === cState.character_id && p.state === 'held')
          .map((p) => p.prop_id);
      }
      if (
        cs.characterStateTracking &&
        cState.present_in_environment &&
        shot.facial_expression.trim()
      ) {
        cState.facial_expression = shot.facial_expression.trim();
      }
    }

    const endStateId = `FSTATE_${shot.shot_id}_END`;
    const endFrameState: FrameVisualState = {
      frame_state_id: endStateId,
      shot_id: shot.shot_id,
      scene_id: shot.scene_id,
      frame_role: 'end',
      environment_id: env.environment_id,
      lighting_conditions: shot.lighting || env.lighting_conditions,
      camera_framing: `${shot.shot_type} (${shot.camera_angle})`,
      character_states: endChars,
      prop_states: endProps,
      door_states: endDoors,
      must_remain_present_objects: cs.environmentStateTracking
        ? [...env.must_remain_present_objects]
        : [],
      inherited_from_frame_state_id: startStateId,
      justified_transition_note: `Closing visual state after ${beats.length} atomic beat(s)`,
    };
    frameStates.push(endFrameState);

    // Enrich shot prompts using grounded frame states & atomic beats cleanly
    const startCharAnchor = startChars
      .filter((c) => c.present_in_environment)
      .map((c) => formatCharAnchor(c, false))
      .join('; ');
    const endCharAnchor = endChars
      .filter((c) => c.present_in_environment)
      .map((c) => formatCharAnchor(c, true))
      .join('; ');

    const mustKeepText = env.must_remain_present_objects.join(', ');
    const beatTimelineText = formatBeatTimeline(beats);

    const firstPrompt = shot.first_frame_prompt.includes('[State:')
      ? shot.first_frame_prompt
      : `${shot.first_frame_prompt.trim()} [State:${startStateId} · ${startCharAnchor || 'Set frame'} · Set objects: ${mustKeepText}]`;
    const lastPrompt = shot.last_frame_prompt.includes('[State:')
      ? shot.last_frame_prompt
      : `${shot.last_frame_prompt.trim()} [State:${endStateId} · ${endCharAnchor || 'Closing beat'} · Set objects: ${mustKeepText}]`;
    const motionPrompt = shot.motion_prompt.includes('Beat 1')
      ? shot.motion_prompt
      : `${shot.motion_prompt.trim()} | Atomic Action Sequence: ${beatTimelineText}`;

    enrichedShots.push({
      ...shot,
      start_frame_state_id: startStateId,
      end_frame_state_id: endStateId,
      action_sequence_ids: [actionId],
      first_frame_prompt: firstPrompt,
      last_frame_prompt: lastPrompt,
      motion_prompt: motionPrompt,
    });

    runningChars = endChars;
    runningProps = endProps;
    prevEndState = endFrameState;
    prevSceneId = shot.scene_id;
  }

  let finalIntelligence: CinematicIntelligenceData = {
    ...baseData,
    updated_at: ts,
    environments,
    prop_changes: propChanges,
    action_sequences: [...baseData.action_sequences.filter((s) => !s.shot_id), ...shotSequences],
    action_beats: [...baseData.action_beats.filter((b) => !b.shot_id), ...shotBeats],
    frame_states: frameStates,
  };

  if (cs.autoRepairMissingSteps) {
    const repaired = autoRepairCinematicContinuity(
      finalIntelligence,
      {
        shots: enrichedShots,
        scenes,
      },
      { inheritBoundaries: cs.shotToShotInheritance }
    );
    finalIntelligence = repaired.data;

    // Synchronize auto-repaired intermediate action beats & repaired frame states back into Shot prompts
    if (repaired.repairsApplied.length > 0) {
      const frameMap = new Map(
        finalIntelligence.frame_states.map((f) => [f.frame_state_id, f])
      );
      for (let i = 0; i < enrichedShots.length; i += 1) {
        const sh = enrichedShots[i];
        const finalShotBeats = finalIntelligence.action_beats
          .filter((b) => b.shot_id === sh.shot_id)
          .sort((a, b) => a.order_index - b.order_index);

        let nextMotion = sh.motion_prompt;
        if (finalShotBeats.length > 0) {
          const updatedTimeline = formatBeatTimeline(finalShotBeats);
          if (nextMotion.includes('Atomic Action Sequence:')) {
            nextMotion = nextMotion.replace(
              /Atomic Action Sequence:[^[]*/i,
              `Atomic Action Sequence: ${updatedTimeline} `
            ).trim();
          } else {
            nextMotion = `${nextMotion.trim()} | Atomic Action Sequence: ${updatedTimeline}`;
          }
        }

        let nextFirst = sh.first_frame_prompt;
        const repairedStart = sh.start_frame_state_id
          ? frameMap.get(sh.start_frame_state_id)
          : undefined;
        if (repairedStart) {
          const env = environments.find((e) => e.environment_id === repairedStart.environment_id);
          const mustKeepText = env?.must_remain_present_objects.join(', ') || '';
          const anchor = repairedStart.character_states
            .filter((c) => c.present_in_environment)
            .map((c) => formatCharAnchor(c, false))
            .join('; ');
          const stateTag = `[State:${repairedStart.frame_state_id} · ${anchor || 'Set frame'} · Set objects: ${mustKeepText}]`;
          nextFirst = nextFirst.includes(`[State:${repairedStart.frame_state_id}`)
            ? nextFirst.replace(
                new RegExp(`\\[State:${repairedStart.frame_state_id}[^\\]]*\\]`),
                stateTag
              )
            : `${nextFirst.trim()} ${stateTag}`;
        }

        enrichedShots[i] = {
          ...sh,
          first_frame_prompt: nextFirst,
          motion_prompt: nextMotion,
        };
      }
    }
  }

  finalIntelligence.continuity_findings = validateCinematicContinuity(
    finalIntelligence,
    {
      shots: enrichedShots,
      scenes,
    },
    cs
  );

  finalIntelligence.unresolved_ambiguities_count = finalIntelligence.continuity_findings.filter(
    (f) => f.requires_user_review && !f.resolved
  ).length;
  finalIntelligence.last_validated_at = ts;

  return {
    cinematicIntelligence: finalIntelligence,
    scenes,
    shots: enrichedShots,
  };
}

/**
 * Automatically repairs missing intermediate physical steps (e.g., sitting -> stands up ->
 * walks toward door -> reaches for handle -> grasps handle -> turns handle -> pushes door open
 * -> walks through doorway) and boundary pose/door inheritance when unambiguous information exists.
 */
export function autoRepairCinematicContinuity(
  data: CinematicIntelligenceData,
  context: { shots?: ShotRecord[]; scenes?: SceneRecord[] } = {},
  options: { inheritBoundaries?: boolean } = {}
): { data: CinematicIntelligenceData; repairsApplied: string[] } {
  const next = structuredClone(data);
  const repairsApplied: string[] = [];

  const charPoseMap = new Map<string, string>(
    next.initial_character_states.map((c) => [c.character_id, c.pose.toLowerCase()])
  );
  const charPosMap = new Map<string, string>(
    next.initial_character_states.map((c) => [c.character_id, c.position])
  );
  const doorStateMap = new Map<string, 'open' | 'closed' | 'locked'>();
  for (const env of next.environments) {
    for (const [dKey, dVal] of Object.entries(env.door_states)) {
      doorStateMap.set(`${env.environment_id}:${dKey}`, dVal);
    }
  }

  const beatsByAction = new Map<string, AtomicActionBeat[]>();
  for (const b of next.action_beats) {
    const arr = beatsByAction.get(b.action_id) ?? [];
    arr.push(b);
    beatsByAction.set(b.action_id, arr);
  }

  const repairedBeats: AtomicActionBeat[] = [];

  for (const [actionId, group] of beatsByAction.entries()) {
    const ordered = [...group].sort((a, b) => a.order_index - b.order_index);
    const expanded: AtomicActionBeat[] = [];
    let autoCounter = 1;

    const pushIntermediateBeat = (
      template: AtomicActionBeat,
      desc: string,
      startState: string,
      endState: string,
      patch: Partial<AtomicActionBeat>
    ): AtomicActionBeat => {
      const prev = expanded[expanded.length - 1];
      const newBeat: AtomicActionBeat = {
        beat_id: `${actionId}_AUTO_${String(autoCounter++).padStart(2, '0')}`,
        action_id: actionId,
        order_index: expanded.length + 1,
        scene_id: template.scene_id,
        shot_id: template.shot_id,
        character_id: template.character_id,
        action_description: desc,
        starting_state: startState,
        ending_state: endState,
        required_previous_action_id: prev ? prev.beat_id : null,
        duration_guidance: '0.8s',
        environment_id: template.environment_id,
        prop_ids: [],
        ...patch,
      };
      expanded.push(newBeat);
      repairsApplied.push(`Inserted intermediate beat "${desc}" before "${template.action_description}"`);
      return newBeat;
    };

    for (const beat of ordered) {
      const curPose = charPoseMap.get(beat.character_id) || 'standing';
      const curPos = charPosMap.get(beat.character_id) || 'center_room';

      // 1) Missing stand-up before walking/door actions while seated
      if (
        (beat.requires_starting_pose === 'standing' || beat.door_state_change || beat.requires_open_door_id) &&
        curPose === 'seated'
      ) {
        pushIntermediateBeat(
          beat,
          'Stands up from seat',
          'pose=seated',
          'pose=standing',
          {
            requires_starting_pose: 'seated',
            character_post_state: {
              pose: 'standing',
              position: curPos,
              body_orientation: 'upright_forward',
            },
          }
        );
        charPoseMap.set(beat.character_id, 'standing');
      }

      // 2) Missing walk toward door or handle grasp/turn before opening door
      if (beat.door_state_change?.to_state === 'open') {
        const doorKey = `${beat.environment_id}:${beat.door_state_change.door_id}`;
        if ((charPosMap.get(beat.character_id) || curPos) !== 'at_doorway') {
          pushIntermediateBeat(
            beat,
            'Walks toward door',
            `pos=${charPosMap.get(beat.character_id) || curPos}`,
            'pos=at_doorway, pose=walking',
            {
              character_post_state: {
                pose: 'walking',
                position: 'at_doorway',
                body_orientation: 'facing_door',
              },
            }
          );
          charPoseMap.set(beat.character_id, 'walking');
          charPosMap.set(beat.character_id, 'at_doorway');
        }
        const hasReach = expanded.some((b) => /\breach/i.test(b.action_description));
        if (!hasReach) {
          pushIntermediateBeat(
            beat,
            'Reaches for door handle',
            'pos=at_doorway',
            'hand=reaching_handle',
            {
              character_post_state: {
                pose: 'reaching_standing',
                position: 'at_doorway',
                body_orientation: 'facing_door',
              },
            }
          );
        }
        const hasGrasp = expanded.some((b) => /\b(grasp|grip|hold)/i.test(b.action_description));
        if (!hasGrasp) {
          pushIntermediateBeat(
            beat,
            'Grasps door handle',
            'hand=reaching_handle',
            'hand=grasped_handle',
            {
              character_post_state: {
                pose: 'holding_handle',
                position: 'at_doorway',
                body_orientation: 'facing_door',
              },
            }
          );
        }
        const hasTurn = expanded.some((b) => /\b(turn|twist|unlatch)/i.test(b.action_description));
        if (!hasTurn) {
          pushIntermediateBeat(
            beat,
            'Turns door handle',
            'hand=grasped_handle',
            'hand=turned_handle, latch=disengaged',
            {
              character_post_state: {
                pose: 'turning_handle',
                position: 'at_doorway',
                body_orientation: 'facing_door',
              },
            }
          );
          charPoseMap.set(beat.character_id, 'turning_handle');
        }
        doorStateMap.set(doorKey, 'open');
      }

      // 3) Missing open-door chain before walking through closed doorway
      if (beat.requires_open_door_id) {
        const doorKey = `${beat.environment_id}:${beat.requires_open_door_id}`;
        const dState = doorStateMap.get(doorKey) || 'closed';
        if (dState !== 'open') {
          if ((charPosMap.get(beat.character_id) || curPos) !== 'at_doorway') {
            pushIntermediateBeat(
              beat,
              'Walks toward door',
              `pos=${charPosMap.get(beat.character_id) || curPos}`,
              'pos=at_doorway',
              {
                character_post_state: {
                  pose: 'walking',
                  position: 'at_doorway',
                  body_orientation: 'facing_door',
                },
              }
            );
            charPosMap.set(beat.character_id, 'at_doorway');
          }
          pushIntermediateBeat(
            beat,
            'Reaches for door handle',
            'pos=at_doorway',
            'hand=reaching_handle',
            {
              character_post_state: {
                pose: 'reaching_standing',
                position: 'at_doorway',
                body_orientation: 'facing_door',
              },
            }
          );
          pushIntermediateBeat(
            beat,
            'Grasps door handle',
            'hand=reaching_handle',
            'hand=grasped_handle',
            {
              character_post_state: {
                pose: 'holding_handle',
                position: 'at_doorway',
                body_orientation: 'facing_door',
              },
            }
          );
          pushIntermediateBeat(
            beat,
            'Turns door handle',
            'hand=grasped_handle',
            'hand=turned_handle',
            {
              character_post_state: {
                pose: 'turning_handle',
                position: 'at_doorway',
                body_orientation: 'facing_door',
              },
            }
          );
          pushIntermediateBeat(
            beat,
            'Pushes door open',
            `door[${beat.requires_open_door_id}]=closed`,
            `door[${beat.requires_open_door_id}]=open`,
            {
              door_state_change: { door_id: beat.requires_open_door_id, to_state: 'open' },
              character_post_state: {
                pose: 'standing',
                position: 'at_doorway',
                body_orientation: 'facing_door',
              },
            }
          );
          doorStateMap.set(doorKey, 'open');
          charPoseMap.set(beat.character_id, 'standing');
        }
      }

      const prevExpanded = expanded[expanded.length - 1];
      const chainedBeat: AtomicActionBeat = {
        ...beat,
        order_index: expanded.length + 1,
        required_previous_action_id: prevExpanded ? prevExpanded.beat_id : null,
      };
      expanded.push(chainedBeat);

      if (chainedBeat.character_post_state?.pose) {
        charPoseMap.set(chainedBeat.character_id, chainedBeat.character_post_state.pose.toLowerCase());
      }
      if (chainedBeat.character_post_state?.position) {
        charPosMap.set(chainedBeat.character_id, chainedBeat.character_post_state.position);
      }
      if (chainedBeat.door_state_change) {
        doorStateMap.set(
          `${chainedBeat.environment_id}:${chainedBeat.door_state_change.door_id}`,
          chainedBeat.door_state_change.to_state
        );
      }
    }

    repairedBeats.push(...expanded);
    const seq = next.action_sequences.find((s) => s.action_id === actionId);
    if (seq) {
      seq.beat_ids = expanded.map((b) => b.beat_id);
      seq.summary = expanded.map((b) => b.action_description).join(' -> ');
    }
  }

  next.action_beats = repairedBeats;

  // 4) Auto-repair shot-to-shot Start Frame inheritance inside same environment
  if (options.inheritBoundaries !== false) {
    for (let i = 1; i < next.frame_states.length; i += 1) {
      const prev = next.frame_states[i - 1];
      const curr = next.frame_states[i];
      if (
        curr.frame_role === 'start' &&
        prev.frame_role === 'end' &&
        prev.environment_id === curr.environment_id &&
        prev.scene_id === curr.scene_id
      ) {
        for (const [dKey, dVal] of Object.entries(prev.door_states)) {
          if (curr.door_states[dKey] && curr.door_states[dKey] !== dVal) {
            curr.door_states[dKey] = dVal;
            repairsApplied.push(`Inherited End Frame door state ${dKey}=${dVal} into ${curr.shot_id} Start Frame`);
          }
        }
        for (const cChar of curr.character_states) {
          const pChar = prev.character_states.find((c) => c.character_id === cChar.character_id);
          if (!pChar) continue;
          if (cChar.position !== pChar.position) {
            cChar.position = pChar.position;
            repairsApplied.push(`Inherited End Frame position ${pChar.position} for ${cChar.character_name} in ${curr.shot_id}`);
          }
          if (cChar.pose !== pChar.pose) {
            cChar.pose = pChar.pose;
            repairsApplied.push(`Inherited End Frame pose ${pChar.pose} for ${cChar.character_name} in ${curr.shot_id}`);
          }
        }
      }
    }
  }

  next.continuity_findings = validateCinematicContinuity(next, context);
  next.unresolved_ambiguities_count = next.continuity_findings.filter(
    (f) => f.requires_user_review && !f.resolved
  ).length;
  next.last_validated_at = isoNow();
  next.updated_at = isoNow();

  return { data: next, repairsApplied };
}

/**
 * Validates Temporal, Physical, Prop, Character State, Frame-to-Frame, and Environment
 * Continuity across all 9 required rules + unresolved ambiguity checks.
 */
export function validateCinematicContinuity(
  data: CinematicIntelligenceData,
  context: { shots?: ShotRecord[]; scenes?: SceneRecord[] } = {},
  settings?: Partial<ActionMotionContinuitySettings>
): CinematicContinuityFinding[] {
  // Frame State Integrity is a production-critical gate. User settings may disable
  // optional continuity analysis, but never the existence, identity, or completeness of
  // a Shot's actual First/Last Frame records.
  const checkAction = settings?.enabled === false || settings?.actionDecomposition === false
    ? false
    : true;
  const optionalChecksEnabled = settings?.enabled !== false;
  const checkChar = optionalChecksEnabled && settings?.characterStateTracking !== false;
  const checkObj = optionalChecksEnabled && settings?.objectStateTracking !== false;
  const checkEnv = optionalChecksEnabled && settings?.environmentStateTracking !== false;
  const checkFrames = settings?.enabled !== false && settings?.startEndFrameValidation !== false;
  const checkInheritance = optionalChecksEnabled && settings?.shotToShotInheritance !== false;

  const findings: CinematicContinuityFinding[] = [];
  let counter = 1;

  const pushFinding = (
    rule_code: CinematicContinuityFinding['rule_code'],
    severity: CinematicContinuityFinding['severity'],
    category: string,
    message: string,
    refs: {
      sceneId?: string | null;
      shotId?: string | null;
      charId?: string | null;
      propId?: string | null;
      requiresUserReview?: boolean;
      suggestedFix: string;
    }
  ) => {
    findings.push({
      finding_id: `CINT_${String(counter++).padStart(3, '0')}`,
      rule_code,
      severity,
      category,
      message,
      affected_scene_id: refs.sceneId ?? null,
      affected_shot_id: refs.shotId ?? null,
      affected_character_id: refs.charId ?? null,
      affected_prop_id: refs.propId ?? null,
      requires_user_review: Boolean(refs.requiresUserReview),
      resolved: false,
      suggested_fix: refs.suggestedFix,
    });
  };

  const envMap = new Map(data.environments.map((e) => [e.environment_id, e]));
  const shotMap = new Map((context.shots ?? []).map((s) => [s.shot_id, s]));

  // P5.3 critical gate: resolve real records, not merely non-empty Shot ID strings.
  const frameStateCounts = new Map<string, number>();
  const frameStateById = new Map<string, FrameVisualState>();
  for (const frame of data.frame_states) {
    frameStateCounts.set(frame.frame_state_id, (frameStateCounts.get(frame.frame_state_id) ?? 0) + 1);
    if (!frameStateById.has(frame.frame_state_id)) frameStateById.set(frame.frame_state_id, frame);
  }
  const referencedFrameIds = new Map<string, string[]>();
  const addFrameReference = (frameId: string | null | undefined, shotId: string) => {
    if (!frameId) return;
    const refs = referencedFrameIds.get(frameId) ?? [];
    refs.push(shotId);
    referencedFrameIds.set(frameId, refs);
  };
  for (const shot of context.shots ?? []) {
    addFrameReference(shot.start_frame_state_id, shot.shot_id);
    addFrameReference(shot.end_frame_state_id, shot.shot_id);
  }

  const criticalFrameFinding = (
    shotId: string,
    sceneId: string | null,
    message: string,
    suggestedFix: string
  ) => pushFinding('INVALID_FRAME_TRANSITION', 'CRITICAL', 'First/Last Frame State Integrity', message, {
    sceneId,
    shotId,
    suggestedFix,
    requiresUserReview: true,
  });

  for (const [frameId, count] of frameStateCounts) {
    if (count > 1) {
      criticalFrameFinding(
        frameStateById.get(frameId)?.shot_id ?? 'UNKNOWN_SHOT',
        frameStateById.get(frameId)?.scene_id ?? null,
        `Frame State ID "${frameId}" is duplicated across ${count} records.`,
        'Assign a unique Frame State ID to each actual First/Last Frame record and update its Shot reference.'
      );
    }
  }
  for (const [frameId, shotIds] of referencedFrameIds) {
    if (shotIds.length > 1) {
      for (const shotId of new Set(shotIds)) {
        const shot = shotMap.get(shotId);
        criticalFrameFinding(
          shotId,
          shot?.scene_id ?? '',
          `Frame State ID "${frameId}" is reused by multiple Shot boundaries.`,
          'Give each Shot boundary its own Frame State record and unique ID.'
        );
      }
    }
  }

  for (const shot of context.shots ?? []) {
    const pair: Array<{ role: 'start' | 'end'; id: string | null | undefined }> = [
      { role: 'start', id: shot.start_frame_state_id },
      { role: 'end', id: shot.end_frame_state_id },
    ];
    for (const boundary of pair) {
      if (!boundary.id) {
        criticalFrameFinding(
          shot.shot_id,
          shot.scene_id,
          `Shot "${shot.shot_id}" is missing its ${boundary.role} Frame State reference.`,
          `Create and link an actual ${boundary.role === 'start' ? 'First' : 'Last'} Frame State record for this Shot.`
        );
        continue;
      }
      const frame = frameStateById.get(boundary.id);
      if (!frame) {
        criticalFrameFinding(
          shot.shot_id,
          shot.scene_id,
          `Shot "${shot.shot_id}" references missing/dangling ${boundary.role} Frame State ID "${boundary.id}".`,
          'Restore the referenced Frame State record or relink the Shot to an existing record from the same Shot and Scene.'
        );
        continue;
      }
      if (frame.shot_id !== shot.shot_id || frame.scene_id !== shot.scene_id || frame.frame_role !== boundary.role) {
        criticalFrameFinding(
          shot.shot_id,
          shot.scene_id,
          `${boundary.role} Frame State "${boundary.id}" must match shot_id "${shot.shot_id}", scene_id "${shot.scene_id}", and frame_role "${boundary.role}" (actual: "${frame.shot_id}", "${frame.scene_id}", "${frame.frame_role}").`,
          'Relink the boundary to a record whose Shot ID, Scene ID, and frame role exactly match this Shot.'
        );
      }
      const missing: string[] = [];
      if (!frame.environment_id?.trim()) missing.push('environment_id');
      if (!frame.lighting_conditions?.trim()) missing.push('lighting_conditions');
      if (!frame.camera_framing?.trim()) missing.push('camera_framing');
      if (frame.character_states.length === 0) missing.push('character_states');
      for (const character of frame.character_states) {
        if (!character.position?.trim()) missing.push(`character ${character.character_id} position`);
        if (!character.pose?.trim()) missing.push(`character ${character.character_id} pose`);
        if (!character.facial_expression?.trim()) missing.push(`character ${character.character_id} facial_expression`);
        if (!Array.isArray(character.held_prop_ids)) missing.push(`character ${character.character_id} held_prop_ids`);
        if (!character.hand_body_position?.trim() && character.held_prop_ids.length === 0) {
          missing.push(`character ${character.character_id} hand_body_position or explicit held props`);
        }
      }
      if (missing.length > 0) {
        criticalFrameFinding(
          shot.shot_id,
          shot.scene_id,
          `${boundary.role} Frame State "${boundary.id}" is missing essential visual state: ${missing.join(', ')}.`,
          'Complete the approved character position, pose, facial expression, hand/prop ownership, lighting, environment, and camera framing fields; do not substitute generic values.'
        );
      }
    }
  }

  // Check A: Essential Environment & Initial Character Ambiguities (Rule: UNRESOLVED_AMBIGUITY)
  if (checkChar) {
    for (const ch of data.initial_character_states) {
      if (!ch.clothing.trim() || ch.clothing.toLowerCase().includes('unspecified')) {
        pushFinding(
          'UNRESOLVED_AMBIGUITY',
          'AMBIGUITY',
          'Ambiguous Character Wardrobe',
          `Character "${ch.character_name}" lacks clear clothing details needed for consistent visual frames.`,
          {
            charId: ch.character_id,
            requiresUserReview: true,
            suggestedFix: `Confirm wardrobe for ${ch.character_name} in Full Novel Review before Process 02.`,
          }
        );
      }
    }
  }

  // Check B: Ordered Action Beats Validation (Rules 2, 3, 5)
  const sortedBeats = [...data.action_beats].sort((a, b) => {
    if (a.action_id !== b.action_id) return a.action_id.localeCompare(b.action_id);
    return a.order_index - b.order_index;
  });

  // Track running state by action sequence or shot
  const charPoseMap = new Map<string, string>(
    data.initial_character_states.map((c) => [c.character_id, c.pose.toLowerCase()])
  );
  const doorStateMap = new Map<string, 'open' | 'closed' | 'locked'>();
  for (const env of data.environments) {
    for (const [dKey, dVal] of Object.entries(env.door_states)) {
      doorStateMap.set(`${env.environment_id}:${dKey}`, dVal);
    }
  }
  const propOwnerMap = new Map<string, string | null>(
    data.props.map((p) => [p.prop_id, p.owner_character_id])
  );
  const beatIdSet = new Set(sortedBeats.map((b) => b.beat_id));

  for (const beat of sortedBeats) {
    if (checkAction && beat.required_previous_action_id && !beatIdSet.has(beat.required_previous_action_id)) {
      pushFinding(
        'MISSING_ACTION_STEP',
        'CRITICAL',
        'Broken Action Dependency Chain',
        `Action beat "${beat.action_description}" requires missing previous beat "${beat.required_previous_action_id}".`,
        {
          sceneId: beat.scene_id,
          shotId: beat.shot_id,
          charId: beat.character_id,
          suggestedFix: 'Restore or reorder the preceding atomic physical beat.',
        }
      );
    }

    const currentPose = charPoseMap.get(beat.character_id) || 'standing';
    if (
      checkChar &&
      checkAction &&
      beat.requires_starting_pose &&
      currentPose !== beat.requires_starting_pose.toLowerCase()
    ) {
      pushFinding(
        'SUDDEN_POSE_CHANGE',
        'CRITICAL',
        'Pose Transition Violation',
        `Beat "${beat.action_description}" requires character ${beat.character_id} to be "${beat.requires_starting_pose}" first, but current pose is "${currentPose}".`,
        {
          sceneId: beat.scene_id,
          shotId: beat.shot_id,
          charId: beat.character_id,
          suggestedFix: `Insert intermediate stand-up or posture transition beat before "${beat.action_description}".`,
        }
      );
    }

    if (checkObj && checkAction && beat.requires_open_door_id) {
      const key = `${beat.environment_id}:${beat.requires_open_door_id}`;
      const doorState = doorStateMap.get(key) || 'closed';
      if (doorState !== 'open') {
        pushFinding(
          'MISSING_ACTION_STEP',
          'CRITICAL',
          'Closed Door Traversal',
          `Character ${beat.character_id} attempts "${beat.action_description}" while door "${beat.requires_open_door_id}" is "${doorState}".`,
          {
            sceneId: beat.scene_id,
            shotId: beat.shot_id,
            charId: beat.character_id,
            suggestedFix: `Add an atomic "opens ${beat.requires_open_door_id}" beat before passing through.`,
          }
        );
      }
    }

    if (checkObj && checkAction && beat.requires_held_prop_id) {
      const owner = propOwnerMap.get(beat.requires_held_prop_id) ?? null;
      if (owner !== beat.character_id) {
        pushFinding(
          'MISSING_ACTION_STEP',
          'CRITICAL',
          'Prop Interaction Without Pick-Up',
          `Beat "${beat.action_description}" requires ${beat.character_id} to hold prop "${beat.requires_held_prop_id}", currently held by "${owner ?? 'no one'}".`,
          {
            sceneId: beat.scene_id,
            shotId: beat.shot_id,
            charId: beat.character_id,
            propId: beat.requires_held_prop_id,
            suggestedFix: `Insert explicit pick-up or hand-off beat for prop "${beat.requires_held_prop_id}" first.`,
          }
        );
      }
    }

    // Apply beat post-effects when validating sequence
    if (beat.character_post_state?.pose) {
      charPoseMap.set(beat.character_id, beat.character_post_state.pose.toLowerCase());
    }
    if (beat.door_state_change) {
      doorStateMap.set(
        `${beat.environment_id}:${beat.door_state_change.door_id}`,
        beat.door_state_change.to_state
      );
    }
    if (beat.prop_transitions) {
      for (const pt of beat.prop_transitions) {
        propOwnerMap.set(pt.prop_id, pt.to_owner_character_id);
      }
    }
  }

  if (!checkFrames) {
    return findings;
  }

  // Check C: Frame-to-Frame Visual State Continuity (Rules 1, 2, 4, 5, 6, 7, 8, 9)
  const frameStates = data.frame_states;
  for (let i = 0; i < frameStates.length; i += 1) {
    const curr = frameStates[i];
    const prev = i > 0 ? frameStates[i - 1] : null;
    const isIntraShot = curr.frame_role === 'end' && prev?.shot_id === curr.shot_id;
    const isShotBoundary = curr.frame_role === 'start' && prev?.frame_role === 'end';
    const shotBeats = sortedBeats.filter((b) => b.shot_id === curr.shot_id);

    // Environment consistency: must_remain_present_objects check
    const env = envMap.get(curr.environment_id);
    if (checkEnv && env) {
      for (const requiredObj of env.must_remain_present_objects) {
        if (
          curr.must_remain_present_objects.length > 0 &&
          !curr.must_remain_present_objects.includes(requiredObj)
        ) {
          pushFinding(
            'ENVIRONMENT_STATE_INCONSISTENCY',
            'MAJOR',
            'Missing Required Set Object',
            `Required environment object "${requiredObj}" disappeared in frame ${curr.frame_state_id}.`,
            {
              sceneId: curr.scene_id,
              shotId: curr.shot_id,
              suggestedFix: `Preserve "${requiredObj}" in ${env.environment_id} set dressing for shot ${curr.shot_id}.`,
            }
          );
        }
      }
    }

    if (prev) {
      const sameEnvironment = prev.environment_id === curr.environment_id;

      // Cross-shot Start Frame MUST honor previous Shot's End Frame unless justified transition
      if (isShotBoundary && checkInheritance) {
        const hasJustifiedTransition = Boolean(
          curr.justified_transition_note &&
            (curr.scene_id !== prev.scene_id || !sameEnvironment)
        );

        // Door state check at boundary
        if (checkObj && sameEnvironment && !hasJustifiedTransition) {
          for (const [doorId, prevDoorVal] of Object.entries(prev.door_states)) {
            const currDoorVal = curr.door_states[doorId];
            if (currDoorVal && currDoorVal !== prevDoorVal) {
              pushFinding(
                'ENVIRONMENT_STATE_INCONSISTENCY',
                'CRITICAL',
                'Door State Reset Across Cut',
                `Door "${doorId}" changed from "${prevDoorVal}" (${prev.shot_id} End) to "${currDoorVal}" (${curr.shot_id} Start) without an action beat.`,
                {
                  sceneId: curr.scene_id,
                  shotId: curr.shot_id,
                  suggestedFix: `Match Start Frame door "${doorId}" to "${prevDoorVal}" or add a door transition beat.`,
                }
              );
            }
          }
        }

        // Character boundary checks
        if (checkChar) {
          for (const currChar of curr.character_states) {
            const prevChar = prev.character_states.find((c) => c.character_id === currChar.character_id);
            if (!prevChar) continue;

            if (
              !hasJustifiedTransition &&
              sameEnvironment &&
              currChar.position !== prevChar.position
            ) {
              pushFinding(
                'CHARACTER_TELEPORTATION',
                'CRITICAL',
                'Character Teleportation Between Shots',
                `Character "${currChar.character_name}" jumped position from "${prevChar.position}" (${prev.shot_id} End) to "${currChar.position}" (${curr.shot_id} Start) without movement.`,
                {
                  sceneId: curr.scene_id,
                  shotId: curr.shot_id,
                  charId: currChar.character_id,
                  suggestedFix: `Inherit End Frame position "${prevChar.position}" in Start Frame or insert a movement shot/beat.`,
                }
              );
            }

            if (
              !hasJustifiedTransition &&
              !sameEnvironment &&
              prev.scene_id === curr.scene_id
            ) {
              pushFinding(
                'CHARACTER_TELEPORTATION',
                'CRITICAL',
                'Unjustified Location Jump',
                `Character "${currChar.character_name}" changed environment from "${prev.environment_id}" to "${curr.environment_id}" within the same scene without transition beat.`,
                {
                  sceneId: curr.scene_id,
                  shotId: curr.shot_id,
                  charId: currChar.character_id,
                  suggestedFix: 'Insert an exit/travel beat or start a new scene for the location shift.',
                }
              );
            }

            if (!hasJustifiedTransition && sameEnvironment && currChar.pose !== prevChar.pose) {
              pushFinding(
                'INVALID_FRAME_TRANSITION',
                'CRITICAL',
                'Invalid Start/End Frame Pose Handoff',
                `Shot ${curr.shot_id} Start Frame pose ("${currChar.pose}") contradicts previous shot ${prev.shot_id} End Frame pose ("${prevChar.pose}").`,
                {
                  sceneId: curr.scene_id,
                  shotId: curr.shot_id,
                  charId: currChar.character_id,
                  suggestedFix: `Align ${curr.shot_id} Start Frame pose with ${prev.shot_id} End Frame ("${prevChar.pose}").`,
                }
              );
            }

            if (
              sameEnvironment &&
              prevChar.clothing.trim() &&
              currChar.clothing.trim() &&
              prevChar.clothing.trim().toLowerCase() !== currChar.clothing.trim().toLowerCase()
            ) {
              pushFinding(
                'CLOTHING_APPEARANCE_INCONSISTENCY',
                'CRITICAL',
                'Wardrobe Contradiction',
                `Character "${currChar.character_name}" wardrobe changed from "${prevChar.clothing}" to "${currChar.clothing}" across continuous shots.`,
                {
                  sceneId: curr.scene_id,
                  shotId: curr.shot_id,
                  charId: currChar.character_id,
                  suggestedFix: `Keep wardrobe locked to "${prevChar.clothing}" in same environment.`,
                }
              );
            }
          }
        }

        // Prop continuity at shot boundary
        if (checkObj) {
          for (const currProp of curr.prop_states) {
            const prevProp = prev.prop_states.find((p) => p.prop_id === currProp.prop_id);
            if (!prevProp) {
              pushFinding(
                'UNEXPECTED_PROP_PRESENCE',
                'CRITICAL',
                'Unexplained Prop Appearance',
                `Prop "${currProp.name}" appeared unexpectedly in ${curr.shot_id} Start Frame.`,
                {
                  sceneId: curr.scene_id,
                  shotId: curr.shot_id,
                  propId: currProp.prop_id,
                  suggestedFix: 'Introduce prop explicitly in an earlier environment/action beat.',
                }
              );
              continue;
            }
            if (!hasJustifiedTransition && prevProp.owner_character_id !== currProp.owner_character_id) {
              pushFinding(
                'UNEXPLAINED_PROP_OWNERSHIP_CHANGE',
                'CRITICAL',
                'Unexplained Prop Ownership Transfer',
                `Prop "${currProp.name}" owner changed from "${prevProp.owner_character_id ?? 'unheld'}" (${prev.shot_id} End) to "${currProp.owner_character_id ?? 'unheld'}" (${curr.shot_id} Start) with no hand-off beat.`,
                {
                  sceneId: curr.scene_id,
                  shotId: curr.shot_id,
                  propId: currProp.prop_id,
                  suggestedFix: 'Add a pick-up or transfer beat explaining ownership change.',
                }
              );
            }
            if (!hasJustifiedTransition && sameEnvironment && prevProp.location !== currProp.location) {
              pushFinding(
                'UNEXPECTED_PROP_PRESENCE',
                'MAJOR',
                'Unexpected Prop Relocation',
                `Prop "${currProp.name}" moved from "${prevProp.location}" to "${currProp.location}" between cuts without an action beat.`,
                {
                  sceneId: curr.scene_id,
                  shotId: curr.shot_id,
                  propId: currProp.prop_id,
                  suggestedFix: `Keep prop at "${prevProp.location}" in ${curr.shot_id} Start Frame.`,
                }
              );
            }
          }

          for (const prevProp of prev.prop_states) {
            if (!curr.prop_states.some((p) => p.prop_id === prevProp.prop_id)) {
              pushFinding(
                'UNEXPECTED_PROP_PRESENCE',
                'CRITICAL',
                'Unexplained Prop Disappearance',
                `Prop "${prevProp.name}" disappeared between ${prev.shot_id} End Frame and ${curr.shot_id} Start Frame.`,
                {
                  sceneId: curr.scene_id,
                  shotId: curr.shot_id,
                  propId: prevProp.prop_id,
                  suggestedFix: `Carry prop forward into ${curr.shot_id} or record an explicit removal beat.`,
                }
              );
            }
          }
        }
      }

      // Intra-shot Start -> End transition checks
      if (isIntraShot) {
        if (checkChar) {
          for (const endChar of curr.character_states) {
            const startChar = prev.character_states.find(
              (c) => c.character_id === endChar.character_id
            );
            if (!startChar) continue;

            // Rule: seated cannot jump straight to walking without stand-up beat
            if (startChar.pose === 'seated' && (endChar.pose === 'walking' || endChar.pose === 'standing')) {
              const hasStandBeat = shotBeats.some(
                (b) =>
                  b.character_id === endChar.character_id &&
                  (b.character_post_state?.pose === 'standing' ||
                    /\bstand/i.test(b.action_description))
              );
              if (!hasStandBeat) {
                pushFinding(
                  'SUDDEN_POSE_CHANGE',
                  'CRITICAL',
                  'Missing Stand-Up Intermediate Beat',
                  `Character "${endChar.character_name}" transitions from seated to ${endChar.pose} inside ${curr.shot_id} without a stand-up beat.`,
                  {
                    sceneId: curr.scene_id,
                    shotId: curr.shot_id,
                    charId: endChar.character_id,
                    suggestedFix: 'Insert an atomic stand-up beat before walking/standing.',
                  }
                );
              }
            }
          }
        }

        // Intra-shot prop ownership must match prop_transitions inside shot beats
        if (checkObj) {
          for (const endProp of curr.prop_states) {
            const startProp = prev.prop_states.find((p) => p.prop_id === endProp.prop_id);
            if (startProp && startProp.owner_character_id !== endProp.owner_character_id) {
              const hasTransferBeat = shotBeats.some((b) =>
                b.prop_transitions?.some(
                  (pt) =>
                    pt.prop_id === endProp.prop_id &&
                    pt.to_owner_character_id === endProp.owner_character_id
                )
              );
              if (!hasTransferBeat) {
                pushFinding(
                  'UNEXPLAINED_PROP_OWNERSHIP_CHANGE',
                  'CRITICAL',
                  'Unexplained Prop Ownership Change Inside Shot',
                  `Prop "${endProp.name}" changed owner in ${curr.shot_id} without a matching pick-up, place, or transfer beat.`,
                  {
                    sceneId: curr.scene_id,
                    shotId: curr.shot_id,
                    propId: endProp.prop_id,
                    suggestedFix: 'Record an explicit prop transfer or pick-up beat inside the shot.',
                  }
                );
              }
            }
          }
        }
      }
    }

    // Rule 9: Conflicting Shot Description vs Frame Visual State
    const linkedShot = shotMap.get(curr.shot_id);
    if (linkedShot) {
      const descLow = `${linkedShot.character_action} ${linkedShot.first_frame_prompt} ${linkedShot.last_frame_prompt}`.toLowerCase();
      for (const cs of curr.character_states) {
        if (!cs.present_in_environment && curr.frame_role === 'start') {
          if (descLow.includes(cs.character_name.toLowerCase()) && !descLow.includes('outside')) {
            pushFinding(
              'CONFLICTING_SHOT_DESCRIPTION',
              'MAJOR',
              'Shot Description Contradicts Character Presence',
              `Shot ${linkedShot.shot_id} prompt references "${cs.character_name}", who is marked exited/absent in Start Frame ${curr.frame_state_id}.`,
              {
                sceneId: curr.scene_id,
                shotId: linkedShot.shot_id,
                charId: cs.character_id,
                suggestedFix: 'Align shot description with Start Frame character presence or move shot to destination environment.',
              }
            );
          }
        }
      }
      if (curr.door_states.main_door === 'closed' && curr.frame_role === 'end' && /\bwalks?\s+through\s+(?:the\s+)?door\b/i.test(linkedShot.character_action)) {
        pushFinding(
          'CONFLICTING_SHOT_DESCRIPTION',
          'CRITICAL',
          'Shot Action Contradicts Closed Door State',
          `Shot ${linkedShot.shot_id} describes walking through the door while End Frame door state remains closed.`,
          {
            sceneId: curr.scene_id,
            shotId: linkedShot.shot_id,
            suggestedFix: 'Add an open-door beat updating door state to open.',
          }
        );
      }
    }
  }

  return findings;
}

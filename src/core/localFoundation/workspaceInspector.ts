import { getProcessExecutionState } from '../twoStageProcess';
import type {
  DownstreamEditImpact,
  InternalWorkspaceId,
  InternalWorkspaceSummary,
  NovelProject,
} from './types';

/**
 * Evaluates all 6 Internal Stage Workspaces for a project, clearly distinguishing
 * read-only records (e.g. sealed snapshots, running pipelines, audit/revision history)
 * from editable intermediate records.
 */
export function buildInternalStageWorkspaces(
  project: NovelProject
): InternalWorkspaceSummary[] {
  const p1Run = getProcessExecutionState(project, 'process_01');
  const p2Run = getProcessExecutionState(project, 'process_02');
  const hasSnapshot = Boolean(project.process_architecture?.process_02_source_snapshot);
  const hasDownstreamScenesOrShots = project.scenes.length > 0 || project.shots.length > 0;
  const isP1Running = p1Run.status === 'RUNNING';
  const isP2Running = p2Run.status === 'RUNNING';

  return [
    {
      id: 'architect',
      title: 'Story Architect',
      shortDescription: 'Inspect story structure, planning, and architecture records.',
      recordCountLabel: `${project.chapter_outline.length} Outlines · ${project.story_memory.active_plot_threads.length} Plot Threads`,
      totalRecords: project.chapter_outline.length + project.story_memory.active_plot_threads.length,
      editPermission: isP1Running
        ? 'read_only'
        : hasSnapshot || hasDownstreamScenesOrShots
        ? 'guarded_editable'
        : 'editable',
      editPermissionReason: isP1Running
        ? 'Read-only while Process 01 is actively running.'
        : hasSnapshot || hasDownstreamScenesOrShots
        ? 'Editable with downstream confirmation (chapters/scenes/shots already exist).'
        : 'Editable planning & outline records.',
      readOnlyFields: ['Architecture approval timestamps', 'Active Process 01 Run ID'],
      editableFields: ['Premise', 'Story arcs', 'Chapter outline items & objectives'],
      previews: [
        {
          id: 'arch_premise',
          label: 'Premise & Central Conflict',
          detail:
            project.story_bible.premise.trim() ||
            project.story_bible.central_conflict.trim() ||
            'No story architecture premise recorded yet.',
          readOnly: isP1Running,
        },
        ...project.chapter_outline.slice(0, 3).map((ch) => ({
          id: ch.chapter_id,
          label: `Chapter ${ch.chapter_number}: ${ch.title}`,
          detail: `${ch.objective} (${ch.approval_status})`,
          readOnly: isP1Running || ch.approval_status === 'approved',
        })),
      ],
    },
    {
      id: 'novel',
      title: 'Novel Workspace',
      shortDescription: 'Inspect and edit novel content, chapters, and writing records.',
      recordCountLabel: `${project.chapters.length} Chapters · ${project.chapters.reduce((s, c) => s + c.parts.length, 0)} Parts`,
      totalRecords: project.chapters.length,
      editPermission: isP1Running
        ? 'read_only'
        : hasSnapshot || hasDownstreamScenesOrShots
        ? 'guarded_editable'
        : 'editable',
      editPermissionReason: isP1Running
        ? 'Read-only while Process 01 is writing chapters.'
        : hasSnapshot
        ? 'Editable via revision workflow; sealed Process 02 snapshot stays isolated until re-approved.'
        : 'Editable Burmese chapter & part prose records.',
      readOnlyFields: [
        'Sealed Process 02 Snapshot manuscript',
        'Historical part versions & approval timestamps',
      ],
      editableFields: ['Draft/revision part prose', 'Complete novel review edits'],
      previews: project.chapters.slice(0, 4).map((ch) => ({
        id: ch.chapter_id,
        label: `Ch ${ch.chapter_number}: ${ch.title}`,
        detail: `${ch.parts.length} part(s) · ${ch.approval_status}`,
        readOnly: isP1Running,
      })),
    },
    {
      id: 'bible',
      title: 'Story Bible',
      shortDescription: 'Inspect characters, world-building, lore, relationships, and story rules.',
      recordCountLabel: `${project.characters.length} Characters · ${project.world.locations.length} Locations · ${project.story_memory.permanent_facts.length} Facts`,
      totalRecords:
        project.characters.length +
        project.world.locations.length +
        project.world.important_objects.length +
        project.story_memory.permanent_facts.length,
      editPermission:
        isP1Running || isP2Running
          ? 'read_only'
          : hasSnapshot || hasDownstreamScenesOrShots
          ? 'guarded_editable'
          : 'editable',
      editPermissionReason:
        isP1Running || isP2Running
          ? 'Read-only while active production run is executing.'
          : hasSnapshot || hasDownstreamScenesOrShots
          ? 'Editable with confirmation — changes may affect downstream scene/shot continuity.'
          : 'Editable characters, locations, objects, and world lore.',
      readOnlyFields: ['Character state_history snapshots', 'Confirmed fact provenance metadata'],
      editableFields: ['Character profiles', 'Locations & props', 'World rules & permanent facts'],
      previews: [
        ...project.characters.slice(0, 2).map((c) => ({
          id: c.character_id,
          label: `${c.character_name} (${c.identity.role || 'Character'})`,
          detail: `${c.current_state.location_name || 'Unassigned location'} · ${c.current_state.emotional_condition || 'Neutral'}`,
          readOnly: isP1Running || isP2Running,
        })),
        ...project.world.locations.slice(0, 2).map((loc) => ({
          id: loc.location_id,
          label: `Location: ${loc.name}`,
          detail: loc.atmosphere || loc.visual_details || 'World location record',
          readOnly: isP1Running || isP2Running,
        })),
      ],
    },
    {
      id: 'screenplay',
      title: 'Screenplay',
      shortDescription: 'Inspect scenes, screenplay structure, dialogue, and script records.',
      recordCountLabel: `${project.scenes.length} Script Scenes · ${project.scenes.reduce((s, sc) => s + sc.dialogue.length, 0)} Dialogue Lines`,
      totalRecords: project.scenes.length,
      editPermission: isP2Running
        ? 'read_only'
        : project.shots.length > 0
        ? 'guarded_editable'
        : 'editable',
      editPermissionReason: isP2Running
        ? 'Read-only while Process 02 is generating screenplay/shots.'
        : project.shots.length > 0
        ? 'Editable with downstream confirmation — shots already exist from these script scenes.'
        : 'Editable screenplay scene headers, action, and dialogue.',
      readOnlyFields: ['Locked Process 02 source snapshot text', 'Scene source_chapter_id provenance'],
      editableFields: ['Scene action', 'Dialogue lines', 'Screenplay approval state'],
      previews: project.scenes.slice(0, 4).map((sc) => ({
        id: sc.scene_id,
        label: `Scene ${sc.scene_number}: ${sc.scene_title}`,
        detail: `${sc.interior_or_exterior}. ${sc.location} · ${sc.day_or_night} (${sc.dialogue.length} lines)`,
        readOnly: isP2Running,
      })),
    },
    {
      id: 'scenes',
      title: 'Scene Manager',
      shortDescription: 'Inspect scene organization, scene descriptions, and scene continuity records.',
      recordCountLabel: `${project.scenes.length} Scenes (${project.scenes.filter((s) => s.approval_status === 'approved').length} Approved)`,
      totalRecords: project.scenes.length,
      editPermission: isP2Running
        ? 'read_only'
        : project.shots.length > 0
        ? 'guarded_editable'
        : 'editable',
      editPermissionReason: isP2Running
        ? 'Read-only while Process 02 is executing.'
        : project.shots.length > 0
        ? 'Editable with confirmation — modifying scene organization affects linked shots.'
        : 'Editable scene descriptions, characters, and locations.',
      readOnlyFields: ['Scene IDs & creation timestamps'],
      editableFields: ['Scene title', 'Location', 'Characters list', 'Scene description'],
      previews: project.scenes.slice(0, 4).map((sc) => ({
        id: sc.scene_id,
        label: `#${sc.scene_number} ${sc.scene_title}`,
        detail: `${sc.location || 'No location'} · ${sc.characters.join(', ') || 'No characters'} · ${sc.approval_status}`,
        readOnly: isP2Running,
      })),
    },
    {
      id: 'shots',
      title: 'Shot Workspace',
      shortDescription:
        'Inspect individual shot records, visual descriptions, camera angles, character positions, motion instructions, and generation prompts.',
      recordCountLabel: `${project.shots.length} Shots · ${project.shots.length * 3} Flow Prompts`,
      totalRecords: project.shots.length,
      editPermission: isP2Running
        ? 'read_only'
        : project.export_history.length > 0 || p2Run.status === 'COMPLETED'
        ? 'guarded_editable'
        : 'editable',
      editPermissionReason: isP2Running
        ? 'Read-only while Process 02 is generating shots.'
        : project.export_history.length > 0 || p2Run.status === 'COMPLETED'
        ? 'Editable with confirmation — Process 02 output / exports already recorded.'
        : 'Editable camera, character position, action, and 3-box Flow AI prompts.',
      readOnlyFields: ['Shot ID & transition validator telemetry'],
      editableFields: [
        'Camera angle & movement',
        'Character position & action',
        'Box 1 / Box 2 / Box 3 Flow AI prompts',
      ],
      previews: project.shots.slice(0, 4).map((sh) => ({
        id: sh.shot_id,
        label: `Shot #${sh.shot_number} (${sh.shot_id}) · ${sh.camera_angle}`,
        detail: `${sh.character_position || 'Position unset'} · ${sh.camera_movement} · ${sh.shot_duration}`,
        readOnly: isP2Running,
      })),
    },
  ];
}

export function evaluateDownstreamEditImpact(
  project: NovelProject,
  workspaceId: InternalWorkspaceId,
  patch?: Partial<NovelProject>
): DownstreamEditImpact {
  const p1Running = getProcessExecutionState(project, 'process_01').status === 'RUNNING';
  const p2Running = getProcessExecutionState(project, 'process_02').status === 'RUNNING';
  const hasSnapshot = Boolean(project.process_architecture?.process_02_source_snapshot);
  const p2Completed =
    getProcessExecutionState(project, 'process_02').status === 'COMPLETED' ||
    project.automation_run.status === 'completed';

  if ((workspaceId === 'architect' || workspaceId === 'novel') && p1Running) {
    return {
      requiresConfirmation: false,
      blockedReadOnly: true,
      blockReason: 'This workspace is read-only while Process 01 is actively running.',
      impactSummary: '',
      affectedRecords: [],
    };
  }

  if ((workspaceId === 'screenplay' || workspaceId === 'scenes' || workspaceId === 'shots') && p2Running) {
    return {
      requiresConfirmation: false,
      blockedReadOnly: true,
      blockReason: 'This workspace is read-only while Process 02 is actively running.',
      impactSummary: '',
      affectedRecords: [],
    };
  }

  const affectedRecords: string[] = [];

  if (workspaceId === 'architect' || workspaceId === 'bible' || workspaceId === 'novel') {
    if (hasSnapshot) {
      affectedRecords.push(
        `Process 02 Approved Snapshot (${project.process_architecture?.process_02_source_snapshot?.snapshot_id})`
      );
    }
    if (project.scenes.length > 0) {
      affectedRecords.push(`${project.scenes.length} Downstream Screenplay Scene(s)`);
    }
    if (project.shots.length > 0) {
      affectedRecords.push(`${project.shots.length} Downstream Flow AI Shot(s)`);
    }
  } else if (workspaceId === 'screenplay' || workspaceId === 'scenes') {
    if (project.shots.length > 0) {
      affectedRecords.push(`${project.shots.length} Linked Shot Record(s)`);
    }
    if (project.export_history.length > 0 || p2Completed) {
      affectedRecords.push('Completed Cinematic Output Package');
    }
  } else if (workspaceId === 'shots') {
    if (project.export_history.length > 0 || p2Completed) {
      affectedRecords.push(
        `Completed Flow AI Export Package (${project.export_history.length} export record(s))`
      );
    }
  }

  // Only skip confirmation if patch is purely metadata/visualStyleConfig without downstream structural impact
  const touchesNarrativeOrProduction =
    !patch ||
    Boolean(
      patch.story_bible ||
        patch.chapter_outline ||
        patch.characters ||
        patch.world ||
        patch.story_memory ||
        patch.chapters ||
        patch.scenes ||
        patch.shots
    );

  const requiresConfirmation =
    touchesNarrativeOrProduction && affectedRecords.length > 0;

  return {
    requiresConfirmation,
    blockedReadOnly: false,
    blockReason: null,
    impactSummary: requiresConfirmation
      ? `Saving edits in ${workspaceId.toUpperCase()} may put downstream records out of sync until revalidated or regenerated.`
      : 'No downstream production records are affected.',
    affectedRecords,
  };
}

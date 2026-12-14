import { validateShotSequenceContinuity } from '../shotTransitionEngine';
import {
  computeLegacyNovelChaptersDigest,
  computeLegacyProjectCurrentNovelDigest,
  computeNovelChaptersDigest,
  computeProjectCurrentNovelDigest,
  normalizeTwoStageProcessRecord,
} from '../twoStageProcess';
import type {
  ContinuityAuditFinding,
  ContinuityAuditReport,
  NovelProject,
} from './types';

function normalizeNameKey(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Pure, non-destructive rule-based continuity auditor.
 * Inspects character references, locations, timeline sequences, shot ordering/transitions,
 * prompt completeness, and snapshot integrity WITHOUT silently mutating user data.
 */
export class RuleBasedContinuityChecker {
  auditProject(project: NovelProject): ContinuityAuditReport {
    const findings: ContinuityAuditFinding[] = [];
    let findingCounter = 0;

    const addFinding = (
      item: Omit<ContinuityAuditFinding, 'findingId'>
    ): void => {
      findingCounter += 1;
      findings.push({
        findingId: `CF_${String(findingCounter).padStart(4, '0')}`,
        ...item,
      });
    };

    // 1. Character consistency checks
    const knownCharacterNames = new Set<string>();
    const seenCharacterIds = new Set<string>();
    for (const ch of project.characters) {
      if (seenCharacterIds.has(ch.character_id)) {
        addFinding({
          category: 'character_consistency',
          severity: 'CRITICAL',
          code: 'DUPLICATE_CHARACTER_ID',
          targetId: ch.character_id,
          message: `Duplicate character_id "${ch.character_id}" detected.`,
          suggestion: 'Assign unique character_id identifiers to every character record.',
          navigationSection: 'bible',
        });
      }
      seenCharacterIds.add(ch.character_id);

      const cleanName = ch.character_name?.trim() || '';
      if (!cleanName) {
        addFinding({
          category: 'character_consistency',
          severity: 'CRITICAL',
          code: 'MISSING_CHARACTER_NAME',
          targetId: ch.character_id,
          message: `Character "${ch.character_id}" is missing a name.`,
          suggestion: 'Provide a clear character_name in Story Bible / Characters.',
          navigationSection: 'bible',
        });
      } else {
        knownCharacterNames.add(normalizeNameKey(cleanName));
      }

      if (!ch.identity?.appearance?.trim() && !ch.current_state?.clothing?.trim()) {
        addFinding({
          category: 'character_consistency',
          severity: 'WARNING',
          code: 'UNDERSPECIFIED_CHARACTER_VISUALS',
          targetId: ch.character_id,
          message: `Character "${cleanName || ch.character_id}" lacks visual appearance or wardrobe notes.`,
          suggestion: 'Add appearance and wardrobe details so 3-box keyframes stay visually consistent.',
          navigationSection: 'bible',
        });
      }
    }

    // 2. Story World & Location / Object / Character Position checks
    const knownLocationNames = new Set<string>();
    const knownLocationIds = new Set<string>();
    for (const loc of project.world.locations) {
      if (loc.location_id) knownLocationIds.add(loc.location_id);
      if (loc.name?.trim()) {
        knownLocationNames.add(normalizeNameKey(loc.name));
      } else {
        addFinding({
          category: 'world_consistency',
          severity: 'WARNING',
          code: 'INCOMPLETE_WORLD_LOCATION',
          targetId: loc.location_id,
          message: `World location "${loc.location_id}" is missing a name.`,
          suggestion: 'Name every World Bible location so scenes and characters can reference it reliably.',
          navigationSection: 'bible',
        });
      }
    }
    for (const env of project.cinematic_intelligence?.environments ?? []) {
      if (env.name?.trim()) {
        knownLocationNames.add(normalizeNameKey(env.name));
      }
    }

    if (
      (project.chapters.length > 0 || project.scenes.length > 0) &&
      project.world.rules.length === 0 &&
      project.world.locations.length === 0
    ) {
      addFinding({
        category: 'world_consistency',
        severity: 'WARNING',
        code: 'EMPTY_STORY_WORLD_BIBLE',
        targetId: project.project.project_id,
        message: 'Story World has no registered rules or locations for active narrative records.',
        suggestion: 'Define core locations and world rules in Story Bible or Story Architect.',
        navigationSection: 'bible',
      });
    }

    for (const obj of project.world.important_objects) {
      if (
        obj.current_owner_id &&
        !seenCharacterIds.has(obj.current_owner_id)
      ) {
        addFinding({
          category: 'world_consistency',
          severity: 'WARNING',
          code: 'DANGLING_OBJECT_OWNER',
          targetId: obj.object_id,
          message: `Important object "${obj.name}" references missing owner "${obj.current_owner_id}".`,
          suggestion: 'Reassign object owner to a valid character in Story Bible.',
          navigationSection: 'bible',
        });
      }
      if (
        obj.current_location_id &&
        knownLocationIds.size > 0 &&
        !knownLocationIds.has(obj.current_location_id)
      ) {
        addFinding({
          category: 'world_consistency',
          severity: 'WARNING',
          code: 'DANGLING_OBJECT_LOCATION',
          targetId: obj.object_id,
          message: `Important object "${obj.name}" references unknown location "${obj.current_location_id}".`,
          suggestion: 'Link object location to a registered World Location.',
          navigationSection: 'bible',
        });
      }
    }

    for (const ch of project.characters) {
      if (
        ch.current_state?.location_id &&
        knownLocationIds.size > 0 &&
        !knownLocationIds.has(ch.current_state.location_id)
      ) {
        addFinding({
          category: 'character_position',
          severity: 'WARNING',
          code: 'INVALID_CHARACTER_POSITION_LOCATION',
          targetId: ch.character_id,
          message: `Character "${ch.character_name || ch.character_id}" position references missing location "${ch.current_state.location_id}".`,
          suggestion: 'Update character current location in Story Bible.',
          navigationSection: 'bible',
        });
      }
    }

    const chapterIds = new Set(project.chapters.map((c) => c.chapter_id));
    const sceneById = new Map(project.scenes.map((s) => [s.scene_id, s]));

    for (const scene of project.scenes) {
      if (!scene.location?.trim()) {
        addFinding({
          category: 'scene_location',
          severity: 'CRITICAL',
          code: 'MISSING_SCENE_LOCATION',
          targetId: scene.scene_id,
          message: `Scene ${scene.scene_number} ("${scene.scene_title}") has no location.`,
          suggestion: 'Assign a location matching World Bible or Environments.',
          navigationSection: 'scenes',
          sceneId: scene.scene_id,
        });
      } else if (
        knownLocationNames.size > 0 &&
        !knownLocationNames.has(normalizeNameKey(scene.location))
      ) {
        // Soft substring check in case scene location expands upon a World location name
        const sceneLocLower = normalizeNameKey(scene.location);
        const fuzzyMatched = Array.from(knownLocationNames).some(
          (loc) => sceneLocLower.includes(loc) || loc.includes(sceneLocLower)
        );
        if (!fuzzyMatched) {
          addFinding({
            category: 'scene_location',
            severity: 'WARNING',
            code: 'UNREGISTERED_SCENE_LOCATION',
            targetId: scene.scene_id,
            message: `Scene ${scene.scene_number} references location "${scene.location}" which is not registered in World Locations or Cinematic Environments.`,
            suggestion: 'Register the location in World Bible / Environments to anchor lighting and set dressing.',
            navigationSection: 'scenes',
            sceneId: scene.scene_id,
          });
        }
      }

      const sourceChapterId = scene.source_chapter_id.trim();
      if (!sourceChapterId) {
        addFinding({
          category: 'timeline_sequence',
          severity: 'WARNING',
          code: 'MISSING_SCENE_CHAPTER_REF',
          targetId: scene.scene_id,
          message: `Scene ${scene.scene_number} has no source chapter reference.`,
          suggestion: 'Link the scene to a valid chapter or use an explicit STANDALONE_ chapter ID for standalone production.',
          navigationSection: 'scenes',
          sceneId: scene.scene_id,
        });
      } else if (
        !sourceChapterId.startsWith('STANDALONE_') &&
        !chapterIds.has(sourceChapterId)
      ) {
        addFinding({
          category: 'timeline_sequence',
          severity: 'WARNING',
          code: 'DANGLING_SCENE_CHAPTER_REF',
          targetId: scene.scene_id,
          message: `Scene ${scene.scene_number} references missing chapter "${sourceChapterId}".`,
          suggestion: 'Link scene source_chapter_id to a valid chapter.',
          navigationSection: 'scenes',
          sceneId: scene.scene_id,
        });
      }

      if (!Array.isArray(scene.characters) || scene.characters.length === 0) {
        addFinding({
          category: 'character_consistency',
          severity: 'WARNING',
          code: 'SCENE_MISSING_CHARACTERS',
          targetId: scene.scene_id,
          message: `Scene ${scene.scene_number} has no assigned characters.`,
          suggestion: 'Assign participating characters to maintain visual continuity.',
          navigationSection: 'scenes',
          sceneId: scene.scene_id,
        });
      } else if (knownCharacterNames.size > 0) {
        for (const charName of scene.characters) {
          const key = normalizeNameKey(charName);
          const matched = Array.from(knownCharacterNames).some(
            (known) => known === key || known.includes(key) || key.includes(known)
          );
          if (!matched) {
            addFinding({
              category: 'character_consistency',
              severity: 'CRITICAL',
              code: 'UNKNOWN_SCENE_CHARACTER',
              targetId: scene.scene_id,
              message: `Scene ${scene.scene_number} references character "${charName}" not found in Project Characters.`,
              suggestion: `Add "${charName}" to Project Characters or fix spelling mismatch.`,
              navigationSection: 'scenes',
              sceneId: scene.scene_id,
            });
          }
        }
      }
    }

    // 3. Chapter & Part Sequence Consistency
    const sortedChapters = [...project.chapters].sort(
      (a, b) => a.chapter_number - b.chapter_number
    );
    for (let i = 0; i < sortedChapters.length; i += 1) {
      const ch = sortedChapters[i];
      if (ch.chapter_number !== i + 1) {
        addFinding({
          category: 'timeline_sequence',
          severity: 'WARNING',
          code: 'CHAPTER_SEQUENCE_GAP',
          targetId: ch.chapter_id,
          message: `Chapter sequence mismatch: expected Chapter ${i + 1}, found Chapter ${ch.chapter_number}.`,
          suggestion: 'Renumber chapters sequentially before final compilation.',
          navigationSection: 'novel',
        });
      }
      const sortedParts = [...ch.parts].sort((a, b) => a.part_number - b.part_number);
      for (let j = 0; j < sortedParts.length; j += 1) {
        const pt = sortedParts[j];
        if (pt.part_number !== j + 1) {
          addFinding({
            category: 'timeline_sequence',
            severity: 'WARNING',
            code: 'PART_SEQUENCE_GAP',
            targetId: pt.part_id,
            message: `Chapter ${ch.chapter_number} part sequence mismatch: expected Part ${j + 1}, found Part ${pt.part_number}.`,
            suggestion: 'Ensure chapter parts are ordered continuously.',
            navigationSection: 'novel',
          });
        }
        const unresolvedCritical = pt.continuity_report.issues.filter(
          (iss) => iss.severity === 'CRITICAL' && !iss.resolved
        );
        for (const iss of unresolvedCritical) {
          addFinding({
            category: 'timeline_sequence',
            severity: 'CRITICAL',
            code: 'UNRESOLVED_PART_CONTINUITY',
            targetId: pt.part_id,
            message: `Unresolved critical issue in Chapter ${ch.chapter_number} Part ${pt.part_number}: ${iss.description}`,
            suggestion: iss.suggested_fix || 'Revise part prose and revalidate.',
            navigationSection: 'novel',
          });
        }
      }
    }

    // Timeline event sanity check
    for (const evt of project.story_memory.timeline) {
      if (evt.chapter_id && chapterIds.size > 0 && !chapterIds.has(evt.chapter_id)) {
        addFinding({
          category: 'timeline_sequence',
          severity: 'WARNING',
          code: 'DANGLING_TIMELINE_CHAPTER',
          targetId: evt.event_id,
          message: `Timeline event "${evt.event_description}" references missing chapter "${evt.chapter_id}".`,
          suggestion: 'Reconcile timeline event chapter reference.',
          navigationSection: 'architect',
        });
      }
    }

    // 4. Shot sequence, Character Positions, Actions, Camera & Transitions
    const shotsByScene = new Map<string, typeof project.shots>();
    for (const shot of project.shots) {
      const validScene = sceneById.has(shot.scene_id);
      if (!validScene) {
        addFinding({
          category: 'shot_sequence',
          severity: 'CRITICAL',
          code: 'DANGLING_SHOT_SCENE_REF',
          targetId: shot.shot_id,
          message: `Shot ${shot.shot_number} (${shot.shot_id}) references missing scene "${shot.scene_id}".`,
          suggestion: 'Attach shot to a valid scene record.',
          navigationSection: 'shots',
        });
      }
      if (!shot.character_position?.trim()) {
        addFinding({
          category: 'character_position',
          severity: 'WARNING',
          code: 'MISSING_SHOT_CHARACTER_POSITION',
          targetId: shot.shot_id,
          message: `Shot ${shot.shot_number} (${shot.shot_id}) lacks explicit character position framing.`,
          suggestion: 'Specify spatial character position in Shot Workspace.',
          navigationSection: 'shots',
          sceneId: validScene ? shot.scene_id : undefined,
        });
      }
      if (!shot.character_action?.trim()) {
        addFinding({
          category: 'action_continuity',
          severity: 'WARNING',
          code: 'MISSING_SHOT_ACTION',
          targetId: shot.shot_id,
          message: `Shot ${shot.shot_number} (${shot.shot_id}) has no character action cue.`,
          suggestion: 'Define clear physical action for Box 3 motion continuity.',
          navigationSection: 'shots',
          sceneId: validScene ? shot.scene_id : undefined,
        });
      }
      if (!shot.camera_angle?.trim() || !shot.camera_movement?.trim()) {
        addFinding({
          category: 'camera_transition',
          severity: 'WARNING',
          code: 'MISSING_SHOT_CAMERA_SETUP',
          targetId: shot.shot_id,
          message: `Shot ${shot.shot_number} (${shot.shot_id}) is missing camera angle or movement direction.`,
          suggestion: 'Set camera angle and movement in Shot Workspace.',
          navigationSection: 'shots',
          sceneId: validScene ? shot.scene_id : undefined,
        });
      }
      if (!shot.first_frame_prompt?.trim() || !shot.last_frame_prompt?.trim() || !shot.motion_prompt?.trim()) {
        addFinding({
          category: 'prompt_completeness',
          severity: 'CRITICAL',
          code: 'INCOMPLETE_THREE_BOX_PROMPT',
          targetId: shot.shot_id,
          message: `Shot ${shot.shot_number} (${shot.shot_id}) is missing one or more required Box 1 / Box 2 / Box 3 prompts.`,
          suggestion: 'Run PromptAssemblyEngine or regenerate shot prompts before export.',
          navigationSection: 'shots',
          sceneId: validScene ? shot.scene_id : undefined,
        });
      }
      const list = shotsByScene.get(shot.scene_id) ?? [];
      list.push(shot);
      shotsByScene.set(shot.scene_id, list);
    }

    for (const [sceneId, sceneShots] of shotsByScene.entries()) {
      const sortedSceneShots = [...sceneShots].sort((a, b) => a.shot_number - b.shot_number);
      for (let i = 0; i < sortedSceneShots.length; i += 1) {
        const shot = sortedSceneShots[i];
        if (shot.shot_number !== i + 1) {
          addFinding({
            category: 'shot_sequence',
            severity: 'WARNING',
            code: 'SHOT_SEQUENCE_GAP',
            targetId: shot.shot_id,
            message: `Shot ordering gap in ${sceneId}: expected Shot #${i + 1}, found #${shot.shot_number}.`,
            suggestion: 'Normalize sequential shot numbering within the scene.',
            navigationSection: 'shots',
            sceneId: sceneById.has(sceneId) ? sceneId : undefined,
          });
        }
      }
    }

    if (project.shots.length > 1) {
      const transitionCheck = validateShotSequenceContinuity(
        project,
        project.shots,
        project.scenes
      );
      if (!transitionCheck.valid) {
        for (const seqIssue of transitionCheck.issues) {
          const matchedShot = project.shots.find((s) => s.shot_id === seqIssue.shot_id);
          addFinding({
            category: 'camera_transition',
            severity: seqIssue.severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
            code: 'SHOT_TRANSITION_DISCONTINUITY',
            targetId: seqIssue.shot_id || project.project.project_id,
            message: seqIssue.message,
            suggestion: 'Run shot transition continuity repair pass in Shot Workspace.',
            navigationSection: 'shots',
            sceneId: matchedShot?.scene_id,
          });
        }
      }
    }

    // 5. Approved Snapshot digest alignment
    const arch = normalizeTwoStageProcessRecord(project.process_architecture, project);
    const snapshot = arch.process_02_source_snapshot;
    if (snapshot) {
      const recomputed = computeNovelChaptersDigest(snapshot.chapters);
      const legacyDigest = computeLegacyNovelChaptersDigest(snapshot.chapters);
      if (snapshot.content_digest && snapshot.content_digest !== recomputed && snapshot.content_digest !== legacyDigest) {
        addFinding({
          category: 'snapshot_integrity',
          severity: 'CRITICAL',
          code: 'SNAPSHOT_DIGEST_TAMPERED',
          targetId: snapshot.snapshot_id,
          message: `Process 02 Approved Novel Snapshot "${snapshot.snapshot_id}" checksum does not match its chapter payloads.`,
          suggestion: 'Re-approve the novel in Process 01 or re-import the approved manuscript.',
          navigationSection: 'novel',
        });
      }
      const currentDigest = computeProjectCurrentNovelDigest(project);
      const legacyCurrentDigest = computeLegacyProjectCurrentNovelDigest(project);
      if (
        snapshot.source_mode === 'process_01_approval' &&
        project.chapters.length > 0 &&
        snapshot.content_digest &&
        snapshot.content_digest !== currentDigest &&
        snapshot.content_digest !== legacyCurrentDigest
      ) {
        addFinding({
          category: 'snapshot_integrity',
          severity: 'INFO',
          code: 'PROCESS_01_EDITED_SINCE_SNAPSHOT',
          targetId: snapshot.snapshot_id,
          message: 'Process 01 chapters have been modified since the locked Process 02 snapshot was approved. Process 02 remains safely isolated on the approved snapshot.',
          suggestion: 'Re-approve and sync Process 01 when ready to propagate edits to Process 02.',
          navigationSection: 'novel',
        });
      }
    }

    const criticalCount = findings.filter((f) => f.severity === 'CRITICAL').length;
    const warningCount = findings.filter((f) => f.severity === 'WARNING').length;
    const infoCount = findings.filter((f) => f.severity === 'INFO').length;
    const score = Math.max(0, 100 - criticalCount * 20 - warningCount * 5);

    return {
      projectId: project.project.project_id,
      auditedAt: new Date().toISOString(),
      passed: criticalCount === 0,
      score,
      criticalCount,
      warningCount,
      infoCount,
      findings,
    };
  }
}

import {
  buildCinematicIntelligenceFromProject,
  validateCinematicContinuity,
} from './cinematicIntelligence';
import type {
  CinematicIntelligenceData,
  NovelProject,
  ShotRecord,
} from './types';
import { normalizeVisualStyleConfig } from './visualStyleConfig';

export interface LocalContinuityAuditResult {
  data: CinematicIntelligenceData;
  unresolved: number;
}

/**
 * Runs the continuity engine entirely in-process. This function deliberately has
 * no network, API client, native-plugin, or backend dependency.
 */
export function runLocalContinuityAudit(
  project: NovelProject,
  shots: ShotRecord[] = project.shots
): LocalContinuityAuditResult {
  const baseData = project.cinematic_intelligence
    ? structuredClone(project.cinematic_intelligence)
    : buildCinematicIntelligenceFromProject(project);
  const findings = validateCinematicContinuity(
    baseData,
    { scenes: project.scenes, shots },
    normalizeVisualStyleConfig(project.visualStyleConfig).continuitySettings
  );
  const unresolved = findings.filter(
    (finding) => finding.requires_user_review && !finding.resolved
  ).length;
  const timestamp = new Date().toISOString();

  return {
    data: {
      ...baseData,
      continuity_findings: findings,
      unresolved_ambiguities_count: unresolved,
      last_validated_at: timestamp,
      updated_at: timestamp,
    },
    unresolved,
  };
}

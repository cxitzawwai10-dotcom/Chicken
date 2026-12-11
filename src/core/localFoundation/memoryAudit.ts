import { computeLegacyNovelChaptersDigest, computeNovelChaptersDigest, normalizeTwoStageProcessRecord } from '../twoStageProcess';
import type {
  MemoryLayerAuditItem,
  MemoryLayerAuditStatus,
  MemoryLayerIssue,
  NovelProject,
  SixLayerMemoryAuditReport,
} from './types';

function deriveLayerStatus(issues: MemoryLayerIssue[]): MemoryLayerAuditStatus {
  if (issues.some((i) => i.severity === 'CRITICAL')) return 'failed';
  if (issues.some((i) => i.severity === 'WARNING')) return 'warning';
  return 'pass';
}

/**
 * Pure, non-destructive inspector and auditor for the existing 6-Layer Story Memory architecture.
 * Does not invent new memory layers or mutate project data.
 */
export function auditSixLayerStoryMemory(project: NovelProject): SixLayerMemoryAuditReport {
  const mem = project.story_memory;
  const hasNarrativeProgress =
    project.chapters.length > 0 ||
    project.scenes.length > 0 ||
    project.workflow.architecture_approved;

  // LAYER 1 — PROJECT MEMORY
  const l1Issues: MemoryLayerIssue[] = [];
  if (!project.project.title?.trim()) {
    l1Issues.push({
      code: 'L1_MISSING_TITLE',
      severity: 'CRITICAL',
      message: 'Project title is empty.',
    });
  }
  if (hasNarrativeProgress && !project.story_bible.premise?.trim()) {
    l1Issues.push({
      code: 'L1_MISSING_PREMISE',
      severity: 'WARNING',
      message: 'Story Bible premise is missing for an active project.',
    });
  }
  if (hasNarrativeProgress && !project.story_bible.planned_ending?.trim()) {
    l1Issues.push({
      code: 'L1_MISSING_PLANNED_ENDING',
      severity: 'WARNING',
      message: 'Planned ending is unset in Project Memory.',
    });
  }
  const layer1: MemoryLayerAuditItem = {
    layerNumber: 1,
    layerKey: 'project_memory',
    title: 'Layer 1 · Project Memory',
    status: deriveLayerStatus(l1Issues),
    recordCount: 1,
    summary: `${project.project.title || 'Untitled'} · ${project.project.genre.join(', ') || 'No genre'} · ${project.story_bible.writing_style || 'Default style'}`,
    highlights: [
      `ID: ${project.project.project_id}`,
      `Tone / POV: ${project.story_bible.tone || 'Unset'} / ${project.story_bible.point_of_view || 'Unset'}`,
      `Planned Ending: ${project.story_bible.planned_ending || 'Not defined yet'}`,
    ],
    issues: l1Issues,
  };

  // LAYER 2 — PERMANENT STORY MEMORY
  const l2Issues: MemoryLayerIssue[] = [];
  if (hasNarrativeProgress && mem.permanent_facts.length === 0) {
    l2Issues.push({
      code: 'L2_NO_PERMANENT_FACTS',
      severity: 'WARNING',
      message: 'No permanent facts committed in Layer 2 Story Memory.',
    });
  }
  const confirmedFactIds = new Set(project.story_bible.confirmed_facts.map((f) => f.fact_id));
  const missingInBible = mem.permanent_facts.filter(
    (f) => confirmedFactIds.size > 0 && !confirmedFactIds.has(f.fact_id)
  );
  if (missingInBible.length > 0 && project.story_bible.confirmed_facts.length > 0) {
    l2Issues.push({
      code: 'L2_CONFIRMED_FACT_DRIFT',
      severity: 'INFO',
      message: `${missingInBible.length} permanent memory fact(s) were added after Story Bible confirmation.`,
    });
  }
  const layer2: MemoryLayerAuditItem = {
    layerNumber: 2,
    layerKey: 'permanent_story_memory',
    title: 'Layer 2 · Permanent Story Memory',
    status: deriveLayerStatus(l2Issues),
    recordCount: mem.permanent_facts.length + project.world.rules.length,
    summary: `${mem.permanent_facts.length} Permanent Facts · ${project.world.rules.length} World Rules · ${project.world.locations.length} Locations`,
    highlights: [
      ...mem.permanent_facts.slice(0, 4).map((f) => `${f.fact} (${f.provenance})`),
      ...project.world.rules.slice(0, 2).map((r) => `Rule: ${r.title}`),
    ],
    issues: l2Issues,
  };

  // LAYER 3 — DYNAMIC STORY MEMORY
  const l3Issues: MemoryLayerIssue[] = [];
  const charIds = new Set(project.characters.map((c) => c.character_id));
  const memCharIds = new Set(mem.character_states.map((c) => c.character_id));
  for (const ch of project.characters) {
    if (hasNarrativeProgress && !memCharIds.has(ch.character_id)) {
      l3Issues.push({
        code: 'L3_CHARACTER_STATE_MISSING',
        severity: 'WARNING',
        message: `Character "${ch.character_name || ch.character_id}" is not synchronized into Layer 3 character_states.`,
      });
    }
  }
  for (const ms of mem.character_states) {
    if (!charIds.has(ms.character_id)) {
      l3Issues.push({
        code: 'L3_ORPHAN_CHARACTER_STATE',
        severity: 'CRITICAL',
        message: `Layer 3 character_state "${ms.character_name || ms.character_id}" references a character absent from Project Characters.`,
      });
    }
  }
  const layer3: MemoryLayerAuditItem = {
    layerNumber: 3,
    layerKey: 'dynamic_story_memory',
    title: 'Layer 3 · Dynamic Story Memory',
    status: deriveLayerStatus(l3Issues),
    recordCount: mem.character_states.length + project.world.important_objects.length,
    summary: `${mem.character_states.length} Character States · ${project.world.important_objects.length} Tracked Objects`,
    highlights: mem.character_states.slice(0, 4).map(
      (c) =>
        `${c.character_name}: ${c.current_state?.location_name || 'Unknown location'} · ${c.current_state?.emotional_condition || 'Neutral'}`
    ),
    issues: l3Issues,
  };

  // LAYER 4 — NARRATIVE MEMORY
  const l4Issues: MemoryLayerIssue[] = [];
  const chapterIds = new Set(project.chapters.map((c) => c.chapter_id));
  for (const evt of mem.timeline) {
    if (evt.chapter_id && chapterIds.size > 0 && !chapterIds.has(evt.chapter_id)) {
      l4Issues.push({
        code: 'L4_DANGLING_TIMELINE_EVENT',
        severity: 'WARNING',
        message: `Timeline event "${evt.event_description}" points to missing chapter "${evt.chapter_id}".`,
      });
    }
  }
  const approvedChapters = project.chapters.filter((c) => c.approval_status === 'approved');
  const summarizedChIds = new Set(mem.approved_chapter_summaries.map((s) => s.chapter_id));
  const unsummarizedApproved = approvedChapters.filter((c) => !summarizedChIds.has(c.chapter_id));
  if (unsummarizedApproved.length > 0) {
    l4Issues.push({
      code: 'L4_MISSING_CHAPTER_SUMMARIES',
      severity: 'INFO',
      message: `${unsummarizedApproved.length} approved chapter(s) do not have committed chapter summary entries.`,
    });
  }
  const layer4: MemoryLayerAuditItem = {
    layerNumber: 4,
    layerKey: 'narrative_memory',
    title: 'Layer 4 · Narrative Memory',
    status: deriveLayerStatus(l4Issues),
    recordCount:
      mem.timeline.length +
      mem.active_plot_threads.length +
      mem.resolved_plot_threads.length +
      mem.approved_part_summaries.length +
      mem.approved_chapter_summaries.length,
    summary: `${mem.timeline.length} Timeline Events · ${mem.active_plot_threads.length} Active / ${mem.resolved_plot_threads.length} Resolved Threads · ${mem.approved_chapter_summaries.length} Chapter Summaries`,
    highlights: [
      ...mem.timeline.slice(0, 3).map((e) => `[${e.story_time || 'Timeline'}] ${e.event_description}`),
      ...mem.active_plot_threads.slice(0, 2).map((t) => `Active Thread: ${t.title}`),
    ],
    issues: l4Issues,
  };

  // LAYER 5 — VISUAL CONTINUITY MEMORY
  const l5Issues: MemoryLayerIssue[] = [];
  if ((project.scenes.length > 0 || project.shots.length > 0) && mem.visual_continuity.length === 0) {
    l5Issues.push({
      code: 'L5_EMPTY_VISUAL_CONTINUITY',
      severity: 'WARNING',
      message: 'Scenes/Shots exist without locked Layer 5 visual continuity descriptors.',
    });
  }
  const layer5: MemoryLayerAuditItem = {
    layerNumber: 5,
    layerKey: 'visual_continuity_memory',
    title: 'Layer 5 · Visual Continuity Memory',
    status: deriveLayerStatus(l5Issues),
    recordCount: mem.visual_continuity.length,
    summary: `${mem.visual_continuity.length} Visual Records · Style: ${project.visualStyleConfig?.artStyle || 'Default'} / ${project.visualStyleConfig?.animationType || 'Live Action'}`,
    highlights: mem.visual_continuity.slice(0, 4).map(
      (v) => `[${v.subject_type}] ${v.subject_name}: ${v.description.slice(0, 90)}`
    ),
    issues: l5Issues,
  };

  // LAYER 6 — APPROVAL & VERSION MEMORY
  const l6Issues: MemoryLayerIssue[] = [];
  const arch = normalizeTwoStageProcessRecord(project.process_architecture, project);
  const snap = arch.process_02_source_snapshot;
  if (snap) {
    const digest = computeNovelChaptersDigest(snap.chapters);
    const legacyDigest = computeLegacyNovelChaptersDigest(snap.chapters);
    if (snap.content_digest && snap.content_digest !== digest && snap.content_digest !== legacyDigest) {
      l6Issues.push({
        code: 'L6_SNAPSHOT_CHECKSUM_MISMATCH',
        severity: 'CRITICAL',
        message: `Approved snapshot "${snap.snapshot_id}" checksum verification failed.`,
      });
    }
  }
  const totalPartVersions = project.chapters.reduce(
    (sum, ch) => sum + ch.parts.reduce((pSum, pt) => pSum + pt.versions.length, 0),
    0
  );
  const layer6: MemoryLayerAuditItem = {
    layerNumber: 6,
    layerKey: 'approval_version_memory',
    title: 'Layer 6 · Approval & Version Memory',
    status: deriveLayerStatus(l6Issues),
    recordCount: project.revision_history.length + totalPartVersions + (snap ? 1 : 0),
    summary: `${project.revision_history.length} Revisions · ${totalPartVersions} Part Versions · Snapshot: ${snap ? snap.snapshot_id : 'Not Sealed'}`,
    highlights: [
      `Novel Review Gate: ${project.complete_novel_review.approval_status}`,
      ...project.revision_history.slice(-3).map((r) => `${r.action} · ${r.target_id}`),
    ],
    issues: l6Issues,
  };

  const layers = [layer1, layer2, layer3, layer4, layer5, layer6];
  const criticalCount = layers.reduce(
    (s, l) => s + l.issues.filter((i) => i.severity === 'CRITICAL').length,
    0
  );
  const warningCount = layers.reduce(
    (s, l) => s + l.issues.filter((i) => i.severity === 'WARNING').length,
    0
  );
  const overallStatus: MemoryLayerAuditStatus =
    criticalCount > 0 ? 'failed' : warningCount > 0 ? 'warning' : 'pass';

  return {
    projectId: project.project.project_id,
    memoryVersion: mem.memory_version,
    auditedAt: new Date().toISOString(),
    overallStatus,
    criticalCount,
    warningCount,
    layers,
  };
}

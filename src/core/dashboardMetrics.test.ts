import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMixedRecentTimeline,
  buildWorkflowActivitySummary,
  computeDashboardStatistics,
  computeFiveStagePipeline,
  computeProjectProgress,
  formatRelativeTime,
  getContinueTargetSection,
  getProjectStatusSummary,
  selectFeaturedAndOtherProjects,
  selectMixedTimelinePreview,
} from './dashboardMetrics';
import { createEmptyProject } from './studioEngine';
import { createProductionSampleStudioProject } from './testHelpers';
import type { ShotRecord } from './types';

test('computeDashboardStatistics calculates real totals without fabricated numbers', () => {
  const empty = createEmptyProject('PROJECT_001', 'Empty Draft');
  const full = createProductionSampleStudioProject('PROJECT_002');
  full.export_history.push({
    export_id: 'EXP_001',
    exported_at: '2026-11-19T12:00:00.000Z',
    format: 'json',
    approved_chapters_count: full.chapters.length,
    approved_parts_count: 2,
  });

  const stats = computeDashboardStatistics([empty, full]);
  assert.equal(stats.totalProjects, 2);
  assert.equal(stats.activeProductions, 0);
  assert.equal(stats.completedProjectsCount, 1);
  assert.equal(stats.totalShots, full.shots.length);
  assert.equal(stats.completedShots, full.shots.filter((s: ShotRecord) => s.approval_status === 'approved').length);
  assert.equal(stats.recentExports, 1);

  // Mark one project in progress
  const active = createEmptyProject('PROJECT_003', 'In Progress Story');
  active.story_input.raw_idea = 'A filmmaker discovers lost reels in Yangon.';
  const statsWithActive = computeDashboardStatistics([empty, full, active]);
  assert.equal(statsWithActive.totalProjects, 3);
  assert.equal(statsWithActive.activeProductions, 1);
  assert.equal(statsWithActive.completedProjectsCount, 1);
});

test('computeProjectProgress never reports 100% when empty or failed/blocked', () => {
  const empty = createEmptyProject('PROJECT_001', 'Fresh');
  assert.equal(computeProjectProgress(empty), 0);
  assert.equal(getProjectStatusSummary(empty).kind, 'draft');

  const full = createProductionSampleStudioProject('PROJECT_002');
  assert.equal(computeProjectProgress(full), 100);
  assert.equal(getProjectStatusSummary(full).kind, 'completed');

  full.automation_run.status = 'blocked';
  assert.ok(computeProjectProgress(full) < 100);
  assert.equal(getProjectStatusSummary(full).kind, 'needs_revision');
});

test('computeFiveStagePipeline tracks Novel -> Script -> Scene -> Shot -> Final Output accurately', () => {
  const empty = createEmptyProject('PROJECT_001', 'Blank');
  const emptySteps = computeFiveStagePipeline(empty);
  assert.deepEqual(
    emptySteps.map((s) => s.label),
    ['Novel', 'Script', 'Scene', 'Shot', 'Final Output']
  );
  assert.equal(emptySteps[0].status, 'current');
  assert.equal(emptySteps[1].status, 'upcoming');
  assert.equal(getContinueTargetSection(empty), 'new_story');

  const full = createProductionSampleStudioProject('PROJECT_002');
  const fullSteps = computeFiveStagePipeline(full);
  assert.ok(fullSteps.every((s) => s.status === 'completed'));
  assert.equal(getContinueTargetSection(full), 'export');
});

test('selectFeaturedAndOtherProjects picks active project with content and orders others by updated_at', () => {
  const p1 = createEmptyProject('PROJECT_001', 'Older Empty');
  p1.project.updated_at = '2026-11-18T10:00:00.000Z';
  const p2 = createProductionSampleStudioProject('PROJECT_002');
  p2.project.updated_at = '2026-11-19T12:00:00.000Z';
  const p3 = createEmptyProject('PROJECT_003', 'Newer Empty');
  p3.project.updated_at = '2026-11-19T14:00:00.000Z';

  const { featured, others } = selectFeaturedAndOtherProjects([p1, p2, p3], 'PROJECT_002');
  assert.equal(featured?.project.project_id, 'PROJECT_002');
  assert.equal(others.length, 2);
  assert.equal(others[0].project.project_id, 'PROJECT_003');
  assert.equal(others[1].project.project_id, 'PROJECT_001');
});

test('buildMixedRecentTimeline aggregates real scenes, shots, prompts, chapters, and exports newest first', () => {
  const full = createProductionSampleStudioProject('PROJECT_001');
  full.export_history.push({
    export_id: 'EXP_900',
    exported_at: '2099-01-01T00:00:00.000Z',
    format: 'markdown',
    approved_chapters_count: 2,
    approved_parts_count: 2,
  });

  const timeline = buildMixedRecentTimeline([full]);
  assert.ok(timeline.length > 0);
  assert.equal(timeline[0].contentType, 'Final Export');
  assert.equal(timeline[0].projectId, 'PROJECT_001');
  assert.ok(timeline.some((t) => t.contentType === 'Generated Scene'));
  assert.ok(timeline.some((t) => t.contentType === 'Generated Shot'));
  assert.ok(timeline.some((t) => t.contentType === 'AI Prompt'));

  const preview = selectMixedTimelinePreview(timeline, 4);
  assert.equal(preview.length, 4);
  const distinctTypes = new Set(preview.map((p) => p.contentType));
  assert.equal(distinctTypes.size, 4);
});

test('buildWorkflowActivitySummary and formatRelativeTime produce deterministic honest summaries', () => {
  const full = createProductionSampleStudioProject('PROJECT_001');
  const summary = buildWorkflowActivitySummary(full);
  assert.equal(summary.overallProgress, 100);
  assert.equal(summary.processingStatus, 'Completed');
  assert.ok(summary.rows.length > 0);

  const nowMs = new Date('2026-11-20T12:00:00.000Z').getTime();
  assert.equal(formatRelativeTime('2026-11-20T10:00:00.000Z', nowMs), '2h ago');
  assert.equal(formatRelativeTime(null, nowMs), 'Pending');

  const paused = createEmptyProject('PROJECT_PAUSED', 'Paused Film');
  paused.automation_run.status = 'paused';
  paused.automation_run.paused_at = '2026-11-20T11:30:00.000Z';
  paused.automation_run.stages[0] = { ...paused.automation_run.stages[0], status: 'completed' };
  const pausedSummary = getProjectStatusSummary(paused);
  assert.equal(pausedSummary.productionStatus, 'PAUSED');
  assert.equal(pausedSummary.label, 'PAUSED');
  assert.ok(pausedSummary.progressPercent < 100);

  const cancelled = createEmptyProject('PROJECT_CANCELLED', 'Cancelled Film');
  cancelled.automation_run.status = 'cancelled';
  cancelled.automation_run.cancelled_at = '2026-11-20T11:45:00.000Z';
  const cancelledSummary = getProjectStatusSummary(cancelled);
  assert.equal(cancelledSummary.productionStatus, 'CANCELLED');
  assert.equal(cancelledSummary.label, 'CANCELLED');

  const mixedStats = computeDashboardStatistics([paused, cancelled]);
  assert.equal(mixedStats.activeProductions, 1);
  assert.equal(mixedStats.completedProjectsCount, 0);
});


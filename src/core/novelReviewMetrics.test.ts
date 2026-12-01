import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeNovelReviewReport,
  computeReadingProgressPercent,
  filterChaptersByQuery,
} from './novelReviewMetrics';
import { createEmptyProject } from './studioEngine';
import type { ChapterRecord, PartRecord } from './types';

function makePart(overrides: Partial<PartRecord> = {}): PartRecord {
  return {
    part_id: 'PART_001',
    part_number: 1,
    title: 'Opening Rain',
    narrative_objective: 'Introduce protagonist',
    version_id: 'V1',
    version_number: 1,
    status: 'approved',
    approval_status: 'approved',
    novel_text: 'ရန်ကုန်မြို့၏ မိုးသည်းထန်သော ညတစ်ညတွင် စုံထောက်တစ်ဦးသည် လျှို့ဝှက်စာအိတ်ကို တွေ့ရှိခဲ့သည်။',
    opening_state: 'Rainy street',
    ending_state: 'Envelope opened',
    part_summary: 'Discovery in the rain',
    estimated_length: '950 chars',
    continuity_report: { status: 'passed', checked_at: null, issues: [] },
    quality_report: {
      score: 91,
      status: 'evaluated',
      overall_result: 'Strong atmospheric opening.',
      strengths: ['Atmosphere', 'Pacing'],
      weaknesses: [],
      required_corrections: [],
      optional_improvements: ['Add subtle sound detail'],
    },
    memory_update_proposal: {
      new_facts: [],
      character_changes: [],
      timeline_events: [],
      plot_thread_changes: [],
      location_changes: [],
      object_changes: [],
    },
    approved_at: '2026-11-20T00:00:00.000Z',
    versions: [],
    ...overrides,
  };
}

function makeChapter(chapterNumber: number, overrides: Partial<ChapterRecord> = {}): ChapterRecord {
  return {
    chapter_id: `CH_00${chapterNumber}`,
    chapter_number: chapterNumber,
    title: `Chapter Title ${chapterNumber}`,
    objective: `Objective ${chapterNumber}`,
    status: 'completed',
    approval_status: 'approved',
    parts: [makePart({ part_id: `P_${chapterNumber}_1`, part_number: 1 })],
    chapter_summary: 'Summary',
    chapter_ending: 'Ending',
    approved_version_id: null,
    approved_at: '2026-11-20T00:00:00.000Z',
    ...overrides,
  };
}

test('computeNovelReviewReport returns honest Incomplete score on empty project', () => {
  const empty = createEmptyProject('P_EMPTY', 'Blank Draft');
  const report = computeNovelReviewReport(empty);
  assert.equal(report.totalChapters, 0);
  assert.equal(report.overallScore, 0);
  assert.equal(report.ratingLabel, 'Incomplete');
  assert.equal(report.canApprove, false);
  assert.equal(report.criticalIssues.length, 0);
});

test('computeNovelReviewReport computes dynamic scores and preserves complete prose', () => {
  const project = createEmptyProject('P_FULL', 'Yangon Mystery');
  project.story_bible.premise = 'A detective uncovers a conspiracy in rainy Yangon.';
  project.story_bible.central_conflict = 'Trust vs betrayal.';
  project.characters.push(
    {
      character_id: 'C1',
      character_name: 'Kyaw Min',
      identity: {
        age: '32',
        role: 'Lead',
        appearance: 'Trench coat',
        personality: 'Sharp',
        backstory: 'Former officer',
        speech_pattern: 'Calm',
        arc_goal: 'Truth',
      },
      current_state: {
        location_id: null,
        location_name: 'Yangon',
        physical_condition: 'Healthy',
        emotional_condition: 'Focused',
        knowledge: [],
        relationships: [],
        possessions: [],
        clothing: 'Dark coat',
      },
      state_history: [],
    },
    {
      character_id: 'C2',
      character_name: 'Su Hlaing',
      identity: {
        age: '29',
        role: 'Ally',
        appearance: 'Camera strap',
        personality: 'Brave',
        backstory: 'Journalist',
        speech_pattern: 'Direct',
        arc_goal: 'Justice',
      },
      current_state: {
        location_id: null,
        location_name: 'Yangon',
        physical_condition: 'Healthy',
        emotional_condition: 'Alert',
        knowledge: [],
        relationships: [],
        possessions: [],
        clothing: 'Rain jacket',
      },
      state_history: [],
    }
  );
  project.chapters = [makeChapter(1), makeChapter(2)];
  project.chapter_outline = project.chapters.map((c) => ({
    chapter_id: c.chapter_id,
    chapter_number: c.chapter_number,
    title: c.title,
    objective: c.objective,
    key_turning_point: 'Clue found',
    estimated_parts_count: 1,
    planned_parts: [],
    status: 'completed',
    approval_status: 'approved',
  }));
  project.complete_novel_review.approval_status = 'approved';

  const report = computeNovelReviewReport(project);
  assert.equal(report.totalChapters, 2);
  assert.equal(report.approvedChaptersCount, 2);
  assert.equal(report.unresolvedIssuesCount, 0);
  assert.equal(report.isCompleteNovelApproved, true);
  assert.ok(report.overallScore >= 90 && report.overallScore <= 100);
  assert.equal(report.ratingLabel, 'Excellent');
  assert.equal(report.dimensions.length, 5);
  assert.equal(
    report.chapters[0].parts[0].novelText,
    'ရန်ကုန်မြို့၏ မိုးသည်းထန်သော ညတစ်ညတွင် စုံထောက်တစ်ဦးသည် လျှို့ဝှက်စာအိတ်ကို တွေ့ရှိခဲ့သည်။'
  );
});

test('computeNovelReviewReport surfaces unresolved continuity issues and lowers score', () => {
  const project = createEmptyProject('P_ISSUES', 'Faulty Draft');
  project.story_bible.premise = 'Premise';
  project.chapters = [
    makeChapter(1, {
      approval_status: 'needs_revision',
      parts: [
        makePart({
          quality_report: {
            score: 68,
            status: 'evaluated',
            overall_result: 'Needs polish',
            strengths: [],
            weaknesses: ['Weak pacing'],
            required_corrections: ['Fix timeline jump'],
            optional_improvements: [],
          },
          continuity_report: {
            status: 'blocked_critical',
            checked_at: null,
            issues: [
              {
                issue_id: 'ISS_1',
                severity: 'CRITICAL',
                category: 'Timeline',
                description: 'Timeline gap in Chapter 1',
                suggested_fix: 'Align clock time',
                resolved: false,
              },
            ],
          },
        }),
      ],
    }),
  ];

  const report = computeNovelReviewReport(project);
  assert.equal(report.canApprove, false);
  assert.ok(report.unresolvedIssuesCount >= 2);
  assert.ok(report.overallScore < 70);
  assert.ok(report.criticalIssues.some((i) => i.description === 'Timeline gap in Chapter 1'));
});

test('filterChaptersByQuery and computeReadingProgressPercent handle search and boundaries', () => {
  const project = createEmptyProject('P_SEARCH', 'Search Test');
  project.chapters = [
    makeChapter(1, { title: 'The Rainy Harbor' }),
    makeChapter(2, { title: 'Clocktower Secret' }),
  ];
  const report = computeNovelReviewReport(project);
  assert.equal(filterChaptersByQuery(report.chapters, 'clocktower').length, 1);
  assert.equal(filterChaptersByQuery(report.chapters, 'chapter 1').length, 1);
  assert.equal(filterChaptersByQuery(report.chapters, '').length, 2);

  assert.equal(computeReadingProgressPercent(0, 4), 25);
  assert.equal(computeReadingProgressPercent(3, 4), 100);
  assert.equal(computeReadingProgressPercent(0, 0), 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createEmptyProject } from '../core/studioEngine';
import type { NovelProject } from '../core/types';
import { FullNovelReviewView } from './FullNovelReviewView';

function createProductionReviewFixture() {
  const project = createEmptyProject('REVIEW_PRODUCTION_FIXTURE', 'Production Review Fixture');
  project.workflow.architecture_approved = true;
  project.workflow.outline_approved = true;
  project.chapter_outline = [{ chapter_id: 'CH_001', chapter_number: 1, title: 'Opening Chapter', summary: 'Production outline.' } as never];
  return project;
}

test('FullNovelReviewView removes Process 02 chapter-select button and Final Complete Novel Review sticky bar', () => {
  const pendingProject = createProductionReviewFixture();
  pendingProject.workflow.architecture_approved = true;
  pendingProject.workflow.outline_approved = true;
  if (pendingProject.story_blueprint) {
    pendingProject.story_blueprint.status = 'approved';
  }
  pendingProject.complete_novel_review.approval_status = 'pending_user_approval';
  pendingProject.complete_novel_review.approved_at = null;

  const pendingHtml = renderToStaticMarkup(
    React.createElement(FullNovelReviewView, {
      project: pendingProject,
      isBusy: false,
      onNavigateSection: () => undefined,
      onGoToScreenplay: () => undefined,
      onGenerateSingleChapter: async () => undefined,
      onSingleChapterAction: async () => undefined,
      onCompleteNovelAction: async () => true,
    })
  );

  assert.match(pendingHtml, /data-testid="v5-blueprint-chapter-controls"/);
  assert.doesNotMatch(pendingHtml, /data-testid="v5-goto-process02-btn"/);
  assert.doesNotMatch(pendingHtml, /Process 02 \\(အခန်းရွေးချယ်ရန်\\)/);
  assert.doesNotMatch(pendingHtml, /data-testid="approve-continue-production-btn"/);
  assert.doesNotMatch(pendingHtml, /Final Complete Novel Review/);
  assert.doesNotMatch(pendingHtml, /ဝတ္ထုအပြည့်အစုံ အတည်ပြုမည်/);

  const approvedProject: NovelProject = {
    ...createEmptyProject('REVIEW_APPROVED_FIXTURE', 'Production Approved Review Fixture'),
    workflow: {
      ...createEmptyProject('REVIEW_APPROVED_FIXTURE', 'Production Approved Review Fixture').workflow,
      architecture_approved: true,
      outline_approved: true,
    },
    chapter_outline: [{
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Approved Opening Chapter',
      objective: 'Establish the production story.',
      key_turning_point: 'The central conflict emerges.',
      estimated_parts_count: 1,
      planned_parts: [],
      status: 'completed',
      approval_status: 'approved',
    }],
  };
  if (approvedProject.story_blueprint) {
    approvedProject.story_blueprint.status = 'approved';
  }
  approvedProject.complete_novel_review.approval_status = 'approved';

  const approvedHtml = renderToStaticMarkup(
    React.createElement(FullNovelReviewView, {
      project: approvedProject,
      isBusy: false,
      onNavigateSection: () => undefined,
      onGoToScreenplay: () => undefined,
      onGenerateSingleChapter: async () => undefined,
      onSingleChapterAction: async () => undefined,
      onCompleteNovelAction: async () => true,
    })
  );

  assert.doesNotMatch(approvedHtml, /data-testid="approve-continue-production-btn"/);
  assert.doesNotMatch(approvedHtml, /အခန်းရွေးချယ်ရန် ဆက်သွားမည်/);
  assert.doesNotMatch(approvedHtml, /Process 02 \\(အခန်းရွေးချယ်ရန်\\)/);
});

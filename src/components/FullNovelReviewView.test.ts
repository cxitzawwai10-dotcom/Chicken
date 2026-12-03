import { createCompleteSampleStudioProject } from '../core/studioSampleProject';
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createCompleteSampleStudioProject } from '../core/studioEngine';
import { FullNovelReviewView } from './FullNovelReviewView';

test('FullNovelReviewView removes Process 02 chapter-select button and Final Complete Novel Review sticky bar', () => {
  const pendingProject = createCompleteSampleStudioProject();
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
  assert.doesNotMatch(pendingHtml, /Process 02 \(အခန်းရွေးချယ်ရန်\)/);
  assert.doesNotMatch(pendingHtml, /data-testid="approve-continue-production-btn"/);
  assert.doesNotMatch(pendingHtml, /Final Complete Novel Review/);
  assert.doesNotMatch(pendingHtml, /ဝတ္ထုအပြည့်အစုံ အတည်ပြုမည်/);

  const approvedProject = createCompleteSampleStudioProject();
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
  assert.doesNotMatch(approvedHtml, /Process 02 \(အခန်းရွေးချယ်ရန်\)/);
});

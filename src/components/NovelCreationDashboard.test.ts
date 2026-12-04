import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createEmptyProject } from '../core/studioEngine';
import type { NovelProject } from '../core/types';
import { NovelCreationDashboard } from './NovelCreationDashboard';

function assertLocalFirstUi(html: string): void {
  assert.doesNotMatch(html, /firebase|google sign.?in|sign in to continue|mock ai|mock mode|demo mode/i);
}

function createProductionDashboardFixture() {
  return createEmptyProject('DASHBOARD_PRODUCTION_FIXTURE', 'Production Dashboard Fixture');
}

test('NovelCreationDashboard keeps Local-First Start Chapter 1 and Process 02 actions for an unapproved completed-chapter fixture', () => {
  const readyProject = createProductionDashboardFixture();
  readyProject.workflow.architecture_approved = true;
  readyProject.workflow.outline_approved = true;
  if (readyProject.story_blueprint) {
    readyProject.story_blueprint.status = 'approved';
  }
  readyProject.chapters = [];

  const readyHtml = renderToStaticMarkup(
    React.createElement(NovelCreationDashboard, {
      project: readyProject,
      isBusy: false,
      onNavigate: () => undefined,
      onStartChapter1: async () => undefined,
    })
  );

  assertLocalFirstUi(readyHtml);
  assert.match(readyHtml, /data-testid="p1-start-ch1-btn"/);
  assert.match(readyHtml, /အခန်း \(၁\) စတင်ရေးသားမည်/);
  assert.doesNotMatch(readyHtml, /အခန်းတစ်ခန်းချင်း ရေးသား\/စစ်ဆေးရန်/);
  assert.doesNotMatch(readyHtml, /data-testid="p1-goto-review-btn"/);

  const completeProject: NovelProject = {
    ...createEmptyProject('DASHBOARD_COMPLETE_FIXTURE', 'Production Complete Dashboard Fixture'),
    workflow: {
      ...createEmptyProject('DASHBOARD_COMPLETE_FIXTURE', 'Production Complete Dashboard Fixture').workflow,
      architecture_approved: true,
      outline_approved: true,
    },
    chapter_outline: [{
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Completed Chapter',
      objective: 'Complete the production story.',
      key_turning_point: 'The central conflict resolves.',
      estimated_parts_count: 1,
      planned_parts: [],
      status: 'completed',
      approval_status: 'approved',
    }],
    chapters: [{
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Completed Chapter',
      objective: 'Complete the production story.',
      status: 'completed',
      approval_status: 'approved',
      parts: [],
      chapter_summary: 'A production chapter fixture.',
      chapter_ending: 'The conflict resolves.',
      approved_version_id: null,
      approved_at: null,
      chapter_lifecycle_status: 'APPROVED',
    }],
  };
  if (completeProject.story_blueprint) {
    completeProject.story_blueprint.status = 'approved';
  }

  const completeHtml = renderToStaticMarkup(
    React.createElement(NovelCreationDashboard, {
      project: completeProject,
      isBusy: false,
      onNavigate: () => undefined,
      onStartChapter1: async () => undefined,
    })
  );

  assertLocalFirstUi(completeHtml);
  assert.match(completeHtml, /data-testid="p1-start-ch1-btn"/);
  assert.match(completeHtml, /အခန်း \(၁\) စတင်ရေးသားမည်/);
  assert.match(completeHtml, /data-testid="p1-goto-process02-btn"/);
  assert.match(completeHtml, /Flow Ai Prompt ထုတ်ရန်နှိပ်ပါ/);
  assert.doesNotMatch(completeHtml, /အခန်းတစ်ခန်းချင်း ရေးသား\/စစ်ဆေးရန်/);
});

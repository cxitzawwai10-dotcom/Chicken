import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createEmptyProject } from '../core/studioEngine';
import { NovelCreationDashboard } from './NovelCreationDashboard';

function createProductionDashboardFixture() {
  return createEmptyProject('DASHBOARD_PRODUCTION_FIXTURE', 'Production Dashboard Fixture');
}

test('NovelCreationDashboard removes chapter-by-chapter write/review button while keeping Start Chapter 1 and completion review actions', () => {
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

  assert.match(readyHtml, /data-testid="p1-start-ch1-btn"/);
  assert.match(readyHtml, /အခန်း \(၁\) စတင်ရေးသားမည်/);
  assert.doesNotMatch(readyHtml, /အခန်းတစ်ခန်းချင်း ရေးသား\/စစ်ဆေးရန်/);
  assert.doesNotMatch(readyHtml, /data-testid="p1-goto-review-btn"/);

  const completeProject = createCompleteSampleStudioProject();
  completeProject.workflow.architecture_approved = true;
  completeProject.workflow.outline_approved = true;
  if (completeProject.story_blueprint) {
    completeProject.story_blueprint.status = 'approved';
  }
  completeProject.chapter_outline = [{ chapter_id: 'CH_001', chapter_number: 1, title: 'Completed Chapter', summary: 'Production outline.' } as never];
  completeProject.chapters = [{ chapter_id: 'CH_001', chapter_number: 1, title: 'Completed Chapter', approval_status: 'approved', chapter_lifecycle_status: 'APPROVED', parts: [] } as never];

  const completeHtml = renderToStaticMarkup(
    React.createElement(NovelCreationDashboard, {
      project: completeProject,
      isBusy: false,
      onNavigate: () => undefined,
      onStartChapter1: async () => undefined,
    })
  );

  assert.match(completeHtml, /data-testid="p1-goto-review-btn"/);
  assert.match(completeHtml, /ဝတ္ထုစစ်ဆေးဖတ်ရှုရန်/);
  assert.doesNotMatch(completeHtml, /အခန်းတစ်ခန်းချင်း ရေးသား\/စစ်ဆေးရန်/);
});

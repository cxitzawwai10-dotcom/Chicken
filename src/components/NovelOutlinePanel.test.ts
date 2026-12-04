import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyNovelOutlineDraftToProject, buildInitialNovelOutlineDraft } from '../core/novelOutlineEngine';
import {
  applyGeneratedStoryBlueprint,
  buildBlueprintFromProjectFields,
} from '../core/blueprintEngine';
import { createEmptyProject } from '../core/studioEngine';
import { NovelOutlinePanel } from './NovelOutlinePanel';
import { StoryBlueprintPanel } from './StoryBlueprintPanel';

const noopAsync = async () => undefined;

function assertLocalFirstUi(html: string): void {
  assert.doesNotMatch(html, /firebase|google sign.?in|sign in to continue|mock ai|mock mode|demo mode/i);
}

function extractButtonHtmlByTestId(html: string, testId: string): string {
  const marker = `data-testid="${testId}"`;
  const idx = html.indexOf(marker);
  assert.ok(idx !== -1, `Expected button with ${marker} in rendered HTML`);
  const start = html.lastIndexOf('<button', idx);
  const end = html.indexOf('</button>', idx);
  assert.ok(start !== -1 && end !== -1, `Expected enclosing <button>...</button> for ${testId}`);
  return html.slice(start, end + '</button>'.length);
}

test('NovelOutlinePanel removes back button and aligns 3 footer actions in a single horizontal row', () => {
  const sample = createEmptyProject('OUTLINE_PRODUCTION_FIXTURE', 'Production Outline Fixture');

  const html = renderToStaticMarkup(
    React.createElement(NovelOutlinePanel, {
      project: sample,
      isBusy: false,
      onSaveOutlineDraft: noopAsync,
      onAiGenerateOutline: noopAsync,
      onApproveAndStart02: noopAsync,
      onSkipAndAuto: noopAsync,
    })
  );

  assertLocalFirstUi(html);
  assert.doesNotMatch(html, /data-testid="outline-back-to-input-btn"/);
  assert.doesNotMatch(html, /01 သို့ ပြန်မည်/);
  assert.match(html, /data-testid="outline-footer-actions"/);
  assert.match(html, /data-testid="outline-footer-actions"[^>]*class="[^"]*grid grid-cols-/);
  assert.match(html, /data-testid="outline-footer-actions"[^>]*class="[^"]*sm:flex-row/);
  assert.match(html, /data-testid="outline-save-draft-btn"/);
  assert.match(html, /data-testid="outline-skip-auto-btn"/);
  assert.match(html, /data-testid="outline-approve-start-btn"/);
  assert.match(extractButtonHtmlByTestId(html, 'outline-ai-generate-btn'), /ring-2 ring-\[#FDE68A\]\/60/);
  assert.doesNotMatch(extractButtonHtmlByTestId(html, 'outline-approve-start-btn'), /ring-2 ring-\[#FDE68A\]\/60/);
});

test('StoryBlueprintPanel removes back buttons and aligns footer actions in a single horizontal row', () => {
  const sample = createEmptyProject('BLUEPRINT_PRODUCTION_FIXTURE', 'Production Blueprint Fixture');
  sample.story_blueprint = buildBlueprintFromProjectFields(sample, { source_tag: 'USER INPUT' });
  if (sample.story_blueprint) {
    sample.story_blueprint.status = 'draft';
  }
  sample.workflow.architecture_approved = false;
  sample.workflow.outline_approved = false;

  const html = renderToStaticMarkup(
    React.createElement(StoryBlueprintPanel, {
      project: sample,
      isBusy: false,
      onSaveBlueprintDraft: noopAsync,
      onAiGenerateBlueprint: noopAsync,
      onApproveAndStart02: noopAsync,
      onRejectBlueprint: noopAsync,
    })
  );

  assertLocalFirstUi(html);
  assert.doesNotMatch(html, /data-testid="blueprint-back-to-outline-btn"/);
  assert.doesNotMatch(html, /1\.5 Outline သို့ ပြန်မည်/);
  assert.doesNotMatch(html, /1\.5 Outline တွင် ပြင်မည်/);
  assert.match(html, /data-testid="blueprint-footer-actions"/);
  assert.match(html, /data-testid="blueprint-footer-actions"[^>]*class="[^"]*grid grid-cols-/);
  assert.match(html, /data-testid="blueprint-save-draft-btn"/);
  assert.match(html, /data-testid="blueprint-reject-btn"/);
  assert.doesNotMatch(extractButtonHtmlByTestId(html, 'blueprint-approve-start-btn'), /ring-2 ring-\[#FDE68A\]\/60/);
  assert.doesNotMatch(html, /data-testid="blueprint-ai-required-lock-banner"/);
});

test('StoryBlueprintPanel strictly locks Story Bible tabs and footer actions until AI ဖြင့် Blueprint ထုတ်မည် is run', () => {
  const fresh = createEmptyProject('PROJECT_LOCK_01', 'မိုးသက်လေနှင်');
  fresh.story_input.raw_idea = 'ရန်ကုန်မြို့ဟောင်း စာကြည့်တိုက် လျှို့ဝှက်ဇာတ်လမ်း';
  const outlineDraft = buildInitialNovelOutlineDraft(fresh);
  outlineDraft.title = 'မိုးသက်လေနှင်';
  outlineDraft.premise = fresh.story_input.raw_idea;
  const beforeAiProject = applyNovelOutlineDraftToProject(fresh, outlineDraft, {
    approve: false,
    sourceTag: 'USER INPUT',
  });

  const lockedHtml = renderToStaticMarkup(
    React.createElement(StoryBlueprintPanel, {
      project: beforeAiProject,
      isBusy: false,
      onSaveBlueprintDraft: noopAsync,
      onAiGenerateBlueprint: noopAsync,
      onApproveAndStart02: noopAsync,
      onRejectBlueprint: noopAsync,
    })
  );

  assertLocalFirstUi(lockedHtml);
  assert.match(lockedHtml, /data-testid="blueprint-press-first-badge"/);
  assert.doesNotMatch(lockedHtml, />အရင်နှိပ်</);
  assert.match(lockedHtml, /lucide-bell[^"]*text-\[#EF4444\][^"]*fill-\[#EF4444\]/);
  assert.match(lockedHtml, /data-testid="blueprint-ai-required-lock-banner"/);
  assert.doesNotMatch(lockedHtml, /studio-lock-gold-wave/);
  assert.doesNotMatch(lockedHtml, /data-testid="blueprint-lock-wave-overlay"/);
  assert.doesNotMatch(lockedHtml, /studio-shore-wave-/);
  assert.match(extractButtonHtmlByTestId(lockedHtml, 'blueprint-ai-generate-btn'), /studio-lock-cta-bob/);
  assert.match(lockedHtml, /<fieldset[^>]*disabled=""[^>]*data-testid="blueprint-sections-fieldset"|<fieldset[^>]*data-testid="blueprint-sections-fieldset"[^>]*disabled=""/);
  assert.match(lockedHtml, /data-locked="true"/);
  assert.match(lockedHtml, /disabled=""[^>]*data-testid="blueprint-tab-bible"|data-testid="blueprint-tab-bible"[^>]*disabled=""/);
  assert.match(lockedHtml, /disabled=""[^>]*data-testid="blueprint-save-draft-btn"|data-testid="blueprint-save-draft-btn"[^>]*disabled=""/);
  assert.match(lockedHtml, /disabled=""[^>]*data-testid="blueprint-approve-start-btn"|data-testid="blueprint-approve-start-btn"[^>]*disabled=""/);

  const generatedBpPayload = buildBlueprintFromProjectFields(beforeAiProject, {
    source_tag: 'AI GENERATED',
  });
  const afterAiProject = applyGeneratedStoryBlueprint(beforeAiProject, generatedBpPayload);

  const unlockedHtml = renderToStaticMarkup(
    React.createElement(StoryBlueprintPanel, {
      project: afterAiProject,
      isBusy: false,
      onSaveBlueprintDraft: noopAsync,
      onAiGenerateBlueprint: noopAsync,
      onApproveAndStart02: noopAsync,
      onRejectBlueprint: noopAsync,
    })
  );

  assertLocalFirstUi(unlockedHtml);
  assert.doesNotMatch(unlockedHtml, /data-testid="blueprint-press-first-badge"/);
  assert.doesNotMatch(unlockedHtml, /data-testid="blueprint-ai-required-lock-banner"/);
  assert.doesNotMatch(unlockedHtml, /data-testid="blueprint-lock-wave-overlay"/);
  assert.doesNotMatch(unlockedHtml, /studio-lock-gold-wave/);
  assert.doesNotMatch(extractButtonHtmlByTestId(unlockedHtml, 'blueprint-ai-generate-btn'), /studio-lock-cta-bob/);
  assert.match(unlockedHtml, /data-locked="false"/);
  assert.doesNotMatch(unlockedHtml, /<fieldset[^>]*disabled=""[^>]*data-testid="blueprint-sections-fieldset"|<fieldset[^>]*data-testid="blueprint-sections-fieldset"[^>]*disabled=""/);
  assert.match(extractButtonHtmlByTestId(unlockedHtml, 'blueprint-approve-start-btn'), /ring-2 ring-\[#FDE68A\]\/60/);
});

test('NovelOutlinePanel strictly locks Story Arc, chapters, save, and Save & 1.6 until AI Outline is generated while keeping Skip & Auto enabled', () => {
  const fresh = createEmptyProject('PROJECT_OUTLINE_LOCK_01', 'မိုးသက်လေနှင်');
  fresh.story_input.raw_idea = 'ရန်ကုန်မြို့ဟောင်း စာကြည့်တိုက် လျှို့ဝှက်ဇာတ်လမ်း';
  const outlineDraft = buildInitialNovelOutlineDraft(fresh);
  outlineDraft.title = 'မိုးသက်လေနှင်';
  outlineDraft.premise = fresh.story_input.raw_idea;
  const beforeAiProject = applyNovelOutlineDraftToProject(fresh, outlineDraft, {
    approve: false,
    sourceTag: 'USER INPUT',
  });

  const lockedHtml = renderToStaticMarkup(
    React.createElement(NovelOutlinePanel, {
      project: beforeAiProject,
      isBusy: false,
      onSaveOutlineDraft: noopAsync,
      onAiGenerateOutline: noopAsync,
      onApproveAndStart02: noopAsync,
      onSkipAndAuto: noopAsync,
    })
  );

  assertLocalFirstUi(lockedHtml);
  assert.match(lockedHtml, /data-testid="outline-press-first-badge"/);
  assert.doesNotMatch(lockedHtml, />အရင်နှိပ်</);
  assert.match(lockedHtml, /lucide-bell[^"]*text-\[#EF4444\][^"]*fill-\[#EF4444\]/);
  assert.match(lockedHtml, /data-testid="outline-ai-required-lock-banner"/);
  assert.doesNotMatch(lockedHtml, /studio-lock-gold-wave/);
  assert.doesNotMatch(lockedHtml, /data-testid="outline-lock-wave-overlay"/);
  assert.doesNotMatch(lockedHtml, /studio-shore-wave-/);
  assert.match(lockedHtml, /<fieldset[^>]*disabled=""[^>]*data-testid="outline-sections-fieldset"|<fieldset[^>]*data-testid="outline-sections-fieldset"[^>]*disabled=""/);
  assert.match(lockedHtml, /data-locked="true"/);

  const aiBtnHtml = extractButtonHtmlByTestId(lockedHtml, 'outline-ai-generate-btn');
  assert.doesNotMatch(aiBtnHtml, /\sdisabled=""/);
  assert.match(aiBtnHtml, /ring-2 ring-\[#FDE68A\]\/60/);
  assert.match(aiBtnHtml, /studio-lock-cta-bob/);

  const addBtnHtml = extractButtonHtmlByTestId(lockedHtml, 'outline-add-chapter-btn');
  assert.match(addBtnHtml, /\sdisabled=""/);

  const saveDraftBtnHtml = extractButtonHtmlByTestId(lockedHtml, 'outline-save-draft-btn');
  assert.match(saveDraftBtnHtml, /\sdisabled=""/);

  const approveBtnHtml = extractButtonHtmlByTestId(lockedHtml, 'outline-approve-start-btn');
  assert.match(approveBtnHtml, /\sdisabled=""/);

  const skipBtnHtml = extractButtonHtmlByTestId(lockedHtml, 'outline-skip-auto-btn');
  assert.doesNotMatch(skipBtnHtml, /\sdisabled=""/);

  const afterAiProject = applyNovelOutlineDraftToProject(beforeAiProject, outlineDraft, {
    approve: false,
    sourceTag: 'AI GENERATED',
    aiGenerated: true,
  });

  const unlockedHtml = renderToStaticMarkup(
    React.createElement(NovelOutlinePanel, {
      project: afterAiProject,
      isBusy: false,
      onSaveOutlineDraft: noopAsync,
      onAiGenerateOutline: noopAsync,
      onApproveAndStart02: noopAsync,
      onSkipAndAuto: noopAsync,
    })
  );

  assertLocalFirstUi(unlockedHtml);
  assert.doesNotMatch(unlockedHtml, /data-testid="outline-press-first-badge"/);
  assert.doesNotMatch(unlockedHtml, /data-testid="outline-ai-required-lock-banner"/);
  assert.doesNotMatch(unlockedHtml, /data-testid="outline-lock-wave-overlay"/);
  assert.doesNotMatch(extractButtonHtmlByTestId(unlockedHtml, 'outline-ai-generate-btn'), /studio-lock-cta-bob/);
  assert.match(unlockedHtml, /data-locked="false"/);
  assert.doesNotMatch(unlockedHtml, /<fieldset[^>]*disabled=""[^>]*data-testid="outline-sections-fieldset"|<fieldset[^>]*data-testid="outline-sections-fieldset"[^>]*disabled=""/);
  assert.doesNotMatch(extractButtonHtmlByTestId(unlockedHtml, 'outline-save-draft-btn'), /\sdisabled=""/);
  assert.doesNotMatch(extractButtonHtmlByTestId(unlockedHtml, 'outline-approve-start-btn'), /\sdisabled=""/);
  assert.match(extractButtonHtmlByTestId(unlockedHtml, 'outline-approve-start-btn'), /ring-2 ring-\[#FDE68A\]\/60/);
});


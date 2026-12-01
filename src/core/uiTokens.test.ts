import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MOBILE_SAFE_BOTTOM_PADDING,
  STUDIO_MODAL_CLASSES,
  STUDIO_PALETTE,
  computeAutoExpandTextareaMetrics,
  getStudioButtonClasses,
  getStudioCardClasses,
  getStudioInputClasses,
  getStudioSelectionChipClasses,
  getStudioStatusClasses,
  getStudioTextareaClasses,
} from './uiTokens';

test('STUDIO_PALETTE uses Bagan lacquer and sandstone hex tokens', () => {
  assert.equal(STUDIO_PALETTE.bgDeep, '#100906');
  assert.equal(STUDIO_PALETTE.bgSurface, '#1C120D');
  assert.equal(STUDIO_PALETTE.accentGold, '#C9A24D');
  assert.equal(STUDIO_PALETTE.accentGoldText, '#E6C775');
});

test('getStudioButtonClasses enforces mobile-friendly touch targets across all variants and sizes', () => {
  const primaryLg = getStudioButtonClasses('primary', 'lg');
  assert.match(primaryLg, /from-\[#E5C878\]/);
  assert.match(primaryLg, /min-h-\[46px\]/);
  assert.match(primaryLg, /rounded-xl/);

  const secondaryMd = getStudioButtonClasses('secondary', 'md');
  assert.match(secondaryMd, /bg-\[#241710\]/);
  assert.match(secondaryMd, /min-h-\[44px\]/);
  assert.match(secondaryMd, /sm:min-h-\[40px\]/);

  const tertiaryMd = getStudioButtonClasses('tertiary', 'md');
  assert.match(tertiaryMd, /bg-transparent/);
  assert.match(tertiaryMd, /text-\[#D8CBB8\]/);
  assert.match(tertiaryMd, /min-h-\[44px\]/);

  const dangerSm = getStudioButtonClasses('danger', 'sm');
  assert.match(dangerSm, /text-\[#FCA5A5\]/);
  assert.match(dangerSm, /min-h-\[40px\]/);

  const iconBtn = getStudioButtonClasses('ghost', 'icon', 'shrink-0');
  assert.match(iconBtn, /min-w-\[44px\]/);
  assert.match(iconBtn, /min-h-\[44px\]/);
  assert.match(iconBtn, /shrink-0/);
  const responsiveHidden = getStudioButtonClasses('secondary', 'sm', 'hidden sm:inline-flex');
  assert.equal(responsiveHidden.startsWith('inline-flex '), false);
  assert.match(responsiveHidden, /\bhidden sm:inline-flex\b/);
});

test('getStudioCardClasses returns consistent Bagan surface and border classes', () => {
  assert.match(getStudioCardClasses('surface'), /bg-\[#19100B\]/);
  assert.match(getStudioCardClasses('well'), /bg-\[#120A07\]/);
  assert.match(getStudioCardClasses('accent'), /border-\[#C9A24D\]\/35/);
});

test('getStudioStatusClasses distinguishes success, warning, error, active, and neutral states', () => {
  assert.match(getStudioStatusClasses('success').text, /#4ADE80/);
  assert.match(getStudioStatusClasses('warning').text, /#F59E0B/);
  assert.match(getStudioStatusClasses('error').text, /#FCA5A5/);
  assert.match(getStudioStatusClasses('active').text, /#E6C775/);
  assert.match(getStudioStatusClasses('neutral').text, /#C8B9A6/);
});

test('getStudioInputClasses, getStudioTextareaClasses, getStudioSelectionChipClasses, and STUDIO_MODAL_CLASSES enforce unified geometry', () => {
  const mdInput = getStudioInputClasses('md');
  assert.match(mdInput, /min-h-\[44px\]/);
  assert.match(mdInput, /focus:border-\[#C9A24D\]/);

  const textarea = getStudioTextareaClasses();
  assert.match(textarea, /bg-\[#130C08\]/);
  assert.match(textarea, /focus:border-\[#C9A24D\]/);
  assert.match(textarea, /leading-relaxed/);

  const activeChip = getStudioSelectionChipClasses(true);
  assert.match(activeChip, /min-h-\[44px\]/);
  assert.match(activeChip, /border-\[#C9A24D\]/);
  assert.match(activeChip, /text-\[#E6C775\]/);

  const inactiveChip = getStudioSelectionChipClasses(false);
  assert.match(inactiveChip, /min-h-\[44px\]/);
  assert.match(inactiveChip, /bg-\[#130C08\]/);

  assert.match(STUDIO_MODAL_CLASSES.panel, /bg-\[#1C120D\]/);
  assert.match(STUDIO_MODAL_CLASSES.title, /font-serif/);
  assert.doesNotMatch(STUDIO_MODAL_CLASSES.title, /\btruncate\b/);
  assert.match(MOBILE_SAFE_BOTTOM_PADDING, /env\(safe-area-inset-bottom/);
});

test('computeAutoExpandTextareaMetrics resets height when empty and expands with border compensation when populated', () => {
  assert.deepEqual(
    computeAutoExpandTextareaMetrics({
      hasContent: false,
      scrollHeight: 50,
      borderTopWidth: 1,
      borderBottomWidth: 1,
    }),
    { heightPx: null, overflowY: 'hidden' }
  );

  assert.deepEqual(
    computeAutoExpandTextareaMetrics({
      hasContent: true,
      scrollHeight: 164,
      borderTopWidth: 1,
      borderBottomWidth: 1,
    }),
    { heightPx: 166, overflowY: 'hidden' }
  );

  assert.deepEqual(
    computeAutoExpandTextareaMetrics({
      hasContent: true,
      scrollHeight: 600,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      maxHeight: 400,
    }),
    { heightPx: 400, overflowY: 'auto' }
  );
});

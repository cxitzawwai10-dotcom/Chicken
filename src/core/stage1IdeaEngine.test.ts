import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendStage1AvoidRecent,
  buildStage1IdeaPrompt,
  classifyStage1IdeaError,
  generateStage1Idea,
  normalizeStage1AvoidRecent,
  Stage1IdeaJsonParseError,
  Stage1IdeaValidationError,
  STAGE1_SEED_POOLS,
  TITLE_STYLES,
  validateStage1IdeaJson,
} from './stage1IdeaEngine';

const validIdea = {
  title: 'The Last Lantern',
  genre_tone: 'Mystery drama',
  setting: 'A remote coastal town during monsoon season',
  hook: 'A lantern lights itself before every disappearance.',
  premise: 'A harbor keeper investigates the pattern and uncovers a hidden rescue network.',
  stakes: 'Exposing the truth may destroy the only protection keeping the town safe.',
};

const validJson = JSON.stringify(validIdea);

test('Stage 1 validator strips JSON code fences and accepts all six non-empty strings', () => {
  assert.deepEqual(validateStage1IdeaJson(`\`\`\`json\n${validJson}\n\`\`\``), validIdea);
});

test('Stage 1 validator rejects malformed JSON as a parse error', () => {
  assert.throws(() => validateStage1IdeaJson('{broken'), Stage1IdeaJsonParseError);
});

test('Stage 1 validator rejects missing, empty, and non-string required fields', () => {
  assert.throws(
    () => validateStage1IdeaJson(JSON.stringify({ ...validIdea, stakes: '  ' })),
    (error: unknown) => error instanceof Stage1IdeaValidationError && /stakes/.test(error.message)
  );
  assert.throws(
    () => validateStage1IdeaJson(JSON.stringify({ ...validIdea, hook: 42 })),
    Stage1IdeaValidationError
  );
});

test('Stage 1 avoid_recent keeps the newest five accepted and rejected premises, capped at 120 chars', () => {
  const history = normalizeStage1AvoidRecent({
    accepted: ['A', 'B', 'C', 'D', 'E', 'F'],
    rejected: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'],
  });
  assert.deepEqual(history.accepted, ['B', 'C', 'D', 'E', 'F']);
  assert.deepEqual(history.rejected, ['R2', 'R3', 'R4', 'R5', 'R6']);
  const longPremise = 'x'.repeat(140);
  const appended = appendStage1AvoidRecent(history, 'accepted', longPremise);
  assert.deepEqual(appended.accepted, ['C', 'D', 'E', 'F', 'x'.repeat(120)]);
  assert.equal(appended.accepted[4].length, 120);
});

test('Stage 1 zero-token seed pools provide exactly 207,000 combinations with five title styles', () => {
  assert.equal(STAGE1_SEED_POOLS.genres.length, 12);
  assert.equal(STAGE1_SEED_POOLS.tones.length, 10);
  assert.equal(STAGE1_SEED_POOLS.settings.length, 23);
  assert.equal(STAGE1_SEED_POOLS.conflicts.length, 15);
  assert.deepEqual(TITLE_STYLES, [
    'single noun',
    'verb phrase',
    'place or time',
    'possessive name',
    'number + noun',
  ]);
  assert.equal(
    STAGE1_SEED_POOLS.genres.length *
      STAGE1_SEED_POOLS.tones.length *
      STAGE1_SEED_POOLS.settings.length *
      STAGE1_SEED_POOLS.conflicts.length *
      TITLE_STYLES.length,
    207000
  );
});
test('Stage 1 empty/whitespace hints inject exactly one valid random title style with the seed and guardrail', () => {
  const guardrail = "Guardrail: Use natural, varied Myanmar character names in English spelling (e.g., Aung, Thiri, Htet, Nandar, Zaw, Phyo, Su, and other everyday Myanmar names; do not repeat the examples). Avoid cliché English names (Mara, Elara, Nura, Lyra, Kael, Ruth, Marta), titles starting with 'The Last', defaulting to melancholic tone, or missing/dead family member + buried truth plots. Adapt the seed setting with subtle, varied Myanmar-inspired geography, atmosphere, or everyday details.";
  for (const user_hint of ['', '   ']) {
    const prompt = buildStage1IdeaPrompt({ target_chapters: 1, user_hint });
    assert.equal(prompt.split('Creative seed (inspiration only):').length - 1, 1);
    assert.match(prompt, /Genre: .+; Tone: .+; Setting: .+; Conflict: .+\./);
    assert.equal(prompt.split(guardrail).length - 1, 1);
    const titleStyleLines = prompt.split('\n').filter((line) => line.startsWith('Title style: '));
    assert.equal(titleStyleLines.length, 1);
    assert.ok(TITLE_STYLES.some((style) => titleStyleLines[0] === `Title style: ${style}.`));
    assert.ok(!prompt.includes('User hint (preserve its meaning'));
  }
});
test('Stage 1 skips both seed and guardrail when a non-empty user_hint is provided', () => {
  const hint = 'Keep the story in a Burmese monsoon coastal town.';
  const prompt = buildStage1IdeaPrompt({ target_chapters: 1, user_hint: hint });
  assert.ok(prompt.includes(hint));
  assert.ok(!prompt.includes('Creative seed (inspiration only):'));
  assert.ok(!prompt.includes('Guardrail:'));
  assert.ok(!prompt.includes('Adapt the seed setting with subtle, varied Myanmar-inspired geography, atmosphere, or everyday details.'));
  assert.ok(!prompt.includes('Title style:'));
  assert.ok(!prompt.includes('natural, varied Myanmar character names'));
});

test('Stage 1 prompt preserves Burmese user hint and includes chapter count and bounded avoid_recent', () => {
  const prompt = buildStage1IdeaPrompt({
    target_chapters: 8,
    user_hint: 'မိုးရာသီကမ်းခြေမြို့တစ်မြို့တွင် ဖြစ်ပွားသော ဇာတ်လမ်း',
    avoid_recent: { accepted: ['Accepted premise'], rejected: ['Rejected premise'] },
  });
  assert.match(prompt, /Target chapter count: 8/);
  assert.match(prompt, /မိုးရာသီကမ်းခြေမြို့/);
  assert.match(prompt, /Accepted premise/);
  assert.match(prompt, /Rejected premise/);
  assert.match(prompt, /exactly ONE/);
  assert.throws(() => buildStage1IdeaPrompt({ target_chapters: 0 }), Stage1IdeaValidationError);
});

test('Stage 1 retries exactly once for broken JSON and succeeds on the second response', async () => {
  let calls = 0;
  const idea = await generateStage1Idea(async () => {
    calls += 1;
    return calls === 1 ? '{broken' : validJson;
  });
  assert.deepEqual(idea, validIdea);
  assert.equal(calls, 2);
});

test('Stage 1 does not retry a valid JSON object with invalid six-field semantics', async () => {
  let calls = 0;
  await assert.rejects(
    () => generateStage1Idea(async () => {
      calls += 1;
      return JSON.stringify({ ...validIdea, premise: '' });
    }),
    Stage1IdeaValidationError
  );
  assert.equal(calls, 1);
});

test('Stage 1 does not retry provider rate-limit, quota, safety, or network errors', async () => {
  const cases = [
    [{ status: 429, message: 'Too many requests' }, '429_rate_limit'],
    [new Error('Daily quota exceeded'), 'daily_quota'],
    [new Error('Safety block: content policy'), 'safety_block'],
    [new Error('fetch failed'), 'network_error'],
  ] as const;
  for (const [failure, expected] of cases) {
    let calls = 0;
    await assert.rejects(
      () => generateStage1Idea(async () => {
        calls += 1;
        throw failure;
      }),
      (error: unknown) => (error as { bucket?: string }).bucket === expected
    );
    assert.equal(calls, 1);
    assert.equal(classifyStage1IdeaError(failure), expected);
  }
});

test('Stage 1 retries malformed JSON at most once and then surfaces the parse error', async () => {
  let calls = 0;
  await assert.rejects(
    () => generateStage1Idea(async () => {
      calls += 1;
      return '{still broken';
    }),
    Stage1IdeaJsonParseError
  );
  assert.equal(calls, 2);
});

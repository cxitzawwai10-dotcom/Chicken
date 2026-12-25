import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignStage2StableIds,
  buildStage2OutlinePrompt,
  classifyStage2ProviderError,
  enrichStage2Outline,
  generateStage2Outline,
  Stage2OutlineJsonParseError,
  Stage2OutlineProviderError,
  Stage2OutlineValidationError,
  STAGE2_VISUAL_STYLE_PRESETS,
  validateStage2OutlineJson,
  type Stage2OutlineDraft,
  type Stage2OutlineInput,
} from './stage2OutlineEngine';
import type { Stage1Idea } from './stage1IdeaEngine';

const idea: Stage1Idea = {
  title: 'Lantern at Low Tide',
  genre_tone: 'Mystery drama',
  setting: 'A coastal town during monsoon season',
  hook: 'A lantern appears before each disappearance.',
  premise: 'A harbor keeper investigates the pattern.',
  stakes: 'The town may lose its only safe harbor.',
};

const input: Stage2OutlineInput = {
  idea,
  protagonist_name: 'Aye',
  target_chapters: 2,
  visual_style_id: 'realistic_film',
  ending_hint: 'Aim for a cautiously hopeful resolution.',
};

function makeDraft(overrides: Partial<Stage2OutlineDraft> = {}): Stage2OutlineDraft {
  return {
    ending_direction: 'The harbor community chooses cautious cooperation.',
    world_rule: ['The lantern only appears near the old harbor.'],
    characters: [
      {
        name: 'Aye',
        role: 'Harbor keeper',
        visual_lock: 'Lean adult with short black hair and a weathered navy coat.',
        voice_tone: 'Low, restrained, and observant.',
      },
    ],
    locations: [
      {
        name: 'Old Harbor',
        visual_lock: 'Stone quay, weathered timber posts, and a narrow lantern tower.',
      },
    ],
    chapters: [
      {
        ch: 1,
        title: 'The First Light',
        summary: 'Aye notices the lantern before a local boat fails to return. The harbor residents disagree about what it means.',
        turn: 'Aye decides to investigate instead of dismissing the warning.',
        chars: ['Aye'],
        loc: 'Old Harbor',
      },
      {
        ch: 2,
        title: 'A Shared Signal',
        summary: 'Aye discovers a practical explanation for the signal. The residents begin coordinating a safer watch.',
        turn: 'Suspicion gives way to a fragile agreement.',
        chars: ['Aye'],
        loc: 'Old Harbor',
      },
    ],
    ...overrides,
  };
}

const raw = (draft: Stage2OutlineDraft = makeDraft()) => JSON.stringify(draft);

test('Stage 2 accepts raw JSON and fenced JSON', () => {
  const expected = makeDraft();
  assert.deepEqual(validateStage2OutlineJson(raw(expected), 2), expected);
  assert.deepEqual(
    validateStage2OutlineJson(`\`\`\`json\n${raw(expected)}\n\`\`\``, 2),
    expected,
  );
});

test('Stage 2 extracts JSON objects surrounded by prose', () => {
  const expected = makeDraft();
  const wrapped = `Here is the requested outline.\n${raw(expected)}\nEnd of outline.`;
  assert.deepEqual(validateStage2OutlineJson(wrapped, 2), expected);
});

test('Stage 2 preserves the malformed JSON error and original cause for pure prose', () => {
  assert.throws(
    () => validateStage2OutlineJson('The outline is not available yet.', 2),
    (error: unknown) =>
      error instanceof Stage2OutlineJsonParseError &&
      error.message === 'Stage 2 returned malformed JSON.' &&
      error.cause instanceof SyntaxError,
  );
});

test('Stage 2 collapses repeated whitespace in character and location visual_lock strings', () => {
  const draft = makeDraft({
    characters: [{
      ...makeDraft().characters[0],
      visual_lock: 'Medium-brown  skin, slender   build, short black hair.',
    }],
    locations: [{
      ...makeDraft().locations![0],
      visual_lock: 'Stone  quay, weathered   timber posts.',
    }],
  });

  const normalized = validateStage2OutlineJson(raw(draft), 2);
  assert.equal(
    normalized.characters[0].visual_lock,
    'Medium-brown skin, slender build, short black hair.',
  );
  assert.equal(
    normalized.locations?.[0].visual_lock,
    'Stone quay, weathered timber posts.',
  );
});

test('Stage 2 matches character and location references case-insensitively with collapsed whitespace', () => {
  const draft = makeDraft({
    characters: [{ ...makeDraft().characters[0], name: '  AYE   MYINT  ' }],
    locations: [{ ...makeDraft().locations![0], name: '  OLD   HARBOR  ' }],
    chapters: makeDraft().chapters.map(chapter => ({ ...chapter, chars: [' aye   myint '], loc: ' old  harbor ' })),
  });
  const parsed = validateStage2OutlineJson(raw(draft), 2, 'Aye Myint');
  assert.equal(parsed.characters[0].name, 'AYE MYINT');
  assert.equal(parsed.chapters[0].chars[0], 'aye myint');
  assert.equal(parsed.chapters[0].loc, 'old harbor');
  assert.equal(parsed.normalizationWarnings?.length ?? 0, 0);
});

test('Stage 2 deduplicates characters, locations, world rules, and chapter character refs with warnings', () => {
  const base = makeDraft();
  const draft = makeDraft({
    ending_direction: '  The   harbor community   cooperates. ',
    world_rule: [' The lantern   appears near the harbor. ', 'the LANTERN appears near the harbor.', 'Fog hides the signal.'],
    characters: [
      { ...base.characters[0], name: ' Aye  ', role: '  Harbor   keeper ' },
      { ...base.characters[0], name: 'aye', role: 'Duplicate role must not replace first.' },
      { name: 'Bo', role: 'Fisher', visual_lock: ' Broad   shoulders ', voice_tone: ' Warm   voice ' },
    ],
    locations: [
      { ...base.locations![0], name: ' Old  Harbor ' },
      { name: 'old harbor', visual_lock: 'Duplicate location must not replace first.' },
      { name: 'Cliff Path', visual_lock: ' Narrow   wet path ' },
    ],
    chapters: base.chapters.map(chapter => ({
      ...chapter, title: '  The   First   Light ', summary: ' Aye   notices the lantern. ',
      turn: ' Aye   decides to investigate. ', chars: [' AYE ', 'aye', ' Bo  ', ' bo '], loc: ' OLD   HARBOR ',
    })),
  });
  const parsed = validateStage2OutlineJson(raw(draft), 2, 'aye');
  const outline = enrichStage2Outline(parsed, 'realistic_film');
  assert.deepEqual(outline.characters.map(item => [item.id, item.name]), [['CHR_01', 'Aye'], ['CHR_02', 'Bo']]);
  assert.deepEqual(outline.locations.map(item => [item.id, item.name]), [['LOC_01', 'Old Harbor'], ['LOC_02', 'Cliff Path']]);
  assert.deepEqual(outline.world_rule, ['The lantern appears near the harbor.', 'Fog hides the signal.']);
  assert.deepEqual(outline.chapters[0].chars, ['AYE', 'Bo']);
  assert.equal(outline.ending_direction, 'The harbor community cooperates.');
  assert.equal(outline.chapters[0].title, 'The First Light');
  assert.equal(outline.chapters[0].summary, 'Aye notices the lantern.');
  assert.equal(outline.chapters[0].turn, 'Aye decides to investigate.');
  for (const code of ['DUPLICATE_CHARACTER', 'DUPLICATE_LOCATION', 'DUPLICATE_WORLD_RULE', 'DUPLICATE_CHAPTER_CHARACTER'] as const) {
    assert.ok(outline.warnings.some(warning => warning.code === code), 'expected ' + code + ' warning');
  }
  assert.equal(outline.warnings.filter(warning => warning.code === 'DUPLICATE_CHAPTER_CHARACTER').length, 4);
});

test('Stage 2 attaches the selected fixed visual preset after parsing, not from model JSON', () => {
  const draft = validateStage2OutlineJson(raw(), 2);
  const outline = enrichStage2Outline(draft, 'dark_2d_anime');
  assert.equal(outline.visual_style, STAGE2_VISUAL_STYLE_PRESETS.dark_2d_anime);
  assert.ok(!Object.prototype.hasOwnProperty.call(draft, 'visual_style'));
  assert.ok(!raw().includes('"visual_style"'));
});

test('Stage 2 stable ID helper assigns sequential CHR and LOC IDs in code', () => {
  const draft = makeDraft({
    characters: [
      ...makeDraft().characters,
      {
        name: 'Bo',
        role: 'Fisher',
        visual_lock: 'Broad shoulders, close-cropped hair, faded green shirt.',
        voice_tone: 'Warm, brisk, and direct.',
      },
    ],
    locations: [
      ...makeDraft().locations!,
      { name: 'Cliff Path', visual_lock: 'Narrow wet stone path above the bay.' },
    ],
  });
  const ids = assignStage2StableIds(draft);
  assert.deepEqual(ids.characters.map((item) => item.id), ['CHR_01', 'CHR_02']);
  assert.deepEqual(ids.locations.map((item) => item.id), ['LOC_01', 'LOC_02']);
});

test('Stage 2 preserves all world rules and warns, without retry, when there are more than two', async () => {
  let calls = 0;
  const draft = makeDraft({ world_rule: ['Rule one.', 'Rule two.', 'Rule three.'] });
  const outline = await generateStage2Outline(input, async () => {
    calls += 1;
    return raw(draft);
  });
  assert.equal(calls, 1);
  assert.deepEqual(outline.world_rule, draft.world_rule);
  assert.equal(outline.warnings.filter((warning) => warning.code === 'TOO_MANY_WORLD_RULES').length, 1);
});

test('Stage 2 retries once when world_rule is empty', async () => {
  let calls = 0;
  const invalid = raw(makeDraft({ world_rule: [] }));
  const outline = await generateStage2Outline(input, async () => {
    calls += 1;
    return calls === 1 ? invalid : raw();
  });
  assert.equal(calls, 2);
  assert.equal(outline.world_rule.length, 1);
});

test('Stage 2 unknown character references warn, while unknown locations hard-fail without retry', async () => {
  let calls = 0;
  const draft = makeDraft({ chapters: makeDraft().chapters.map(chapter => ({ ...chapter, chars: ['Aye', 'Unknown Person'] })) });
  const outline = await generateStage2Outline(input, async () => { calls += 1; return raw(draft); });
  assert.equal(calls, 1);
  assert.equal(outline.warnings.filter(warning => warning.code === 'UNKNOWN_CHARACTER').length, 2);
  assert.equal(outline.warnings.filter(warning => warning.code === 'UNKNOWN_LOCATION').length, 0);
  const unknownLocation = makeDraft({ chapters: makeDraft().chapters.map(chapter => ({ ...chapter, loc: 'Unknown Place' })) });
  assert.throws(() => validateStage2OutlineJson(raw(unknownLocation), 2, 'Aye'), /absent from outline.locations/);
});

test('Stage 2 retries malformed JSON once and succeeds on the second response', async () => {
  let calls = 0;
  const outline = await generateStage2Outline(input, async () => {
    calls += 1;
    return calls === 1 ? '{broken' : raw();
  });
  assert.equal(calls, 2);
  assert.equal(outline.chapters.length, 2);
});

test('Stage 2 retries missing, wrong-type, and empty required fields once', async () => {
  const invalidDrafts = [
    (() => {
      const value = makeDraft() as unknown as Record<string, unknown>;
      delete value.ending_direction;
      return JSON.stringify(value);
    })(),
    JSON.stringify({ ...makeDraft(), ending_direction: 7 }),
    JSON.stringify({
      ...makeDraft(),
      characters: [{ ...makeDraft().characters[0], voice_tone: '   ' }],
    }),
    JSON.stringify({
      ...makeDraft(),
      chapters: makeDraft().chapters.map((chapter, index) =>
        index === 0 ? { ...chapter, title: '' } : chapter
      ),
    }),
    JSON.stringify({ ...makeDraft(), locations: [{ name: 'Old Harbor', visual_lock: '' }] }),
  ];

  for (const invalid of invalidDrafts) {
    let calls = 0;
    const outline = await generateStage2Outline(input, async () => {
      calls += 1;
      return calls === 1 ? invalid : raw();
    });
    assert.equal(calls, 2);
    assert.equal(outline.chapters.length, 2);
  }
});

test('Stage 2 fails after the second malformed/invalid response', async () => {
  let malformedCalls = 0;
  await assert.rejects(
    () => generateStage2Outline(input, async () => {
      malformedCalls += 1;
      return '{still broken';
    }),
    Stage2OutlineJsonParseError,
  );
  assert.equal(malformedCalls, 2);

  let emptyCalls = 0;
  await assert.rejects(
    () => generateStage2Outline(input, async () => {
      emptyCalls += 1;
      return raw(makeDraft({ world_rule: [] }));
    }),
    Stage2OutlineValidationError,
  );
  assert.equal(emptyCalls, 2);
});

test('Stage 2 wrong chapter count hard-fails immediately without retry', async () => {
  let calls = 0;
  await assert.rejects(
    () => generateStage2Outline(input, async () => {
      calls += 1;
      return raw(makeDraft({ chapters: [makeDraft().chapters[0]] }));
    }),
    (error: unknown) => error instanceof Stage2OutlineValidationError && !error.retryEligible,
  );
  assert.equal(calls, 1);
});

test('Stage 2 duplicate or non-sequential chapter numbers hard-fail without retry', async () => {
  for (const chapters of [
    [
      { ...makeDraft().chapters[0], ch: 1 },
      { ...makeDraft().chapters[1], ch: 1 },
    ],
    [
      { ...makeDraft().chapters[0], ch: 2 },
      { ...makeDraft().chapters[1], ch: 3 },
    ],
  ]) {
    let calls = 0;
    await assert.rejects(
      () => generateStage2Outline(input, async () => {
        calls += 1;
        return raw(makeDraft({ chapters }));
      }),
      (error: unknown) => error instanceof Stage2OutlineValidationError && !error.retryEligible,
    );
    assert.equal(calls, 1);
  }
});

test('Stage 2 missing chapter number and zero characters hard-fail without retry', async () => {
  const missingNumber = makeDraft() as unknown as Record<string, unknown>;
  const missingNumberChapters = (missingNumber.chapters as Record<string, unknown>[]).map(
    (chapter, index) => {
      if (index !== 0) return chapter;
      const copy = { ...chapter };
      delete copy.ch;
      return copy;
    },
  );

  for (const draft of [
    { ...makeDraft(), chapters: missingNumberChapters } as unknown as Stage2OutlineDraft,
    { ...makeDraft(), characters: [] },
  ]) {
    let calls = 0;
    await assert.rejects(
      () => generateStage2Outline(input, async () => {
        calls += 1;
        return raw(draft);
      }),
      (error: unknown) => error instanceof Stage2OutlineValidationError && !error.retryEligible,
    );
    assert.equal(calls, 1);
  }
});

test('Stage 2 does not retry provider 429, quota, safety, or network errors', async () => {
  const cases = [
    [{ status: 429, message: 'Too many requests' }, '429_rate_limit'],
    [new Error('Daily quota exceeded'), 'daily_quota'],
    [new Error('Safety block: content policy'), 'safety_block'],
    [new Error('fetch failed'), 'network_error'],
  ] as const;

  for (const [failure, expected] of cases) {
    let calls = 0;
    await assert.rejects(
      () => generateStage2Outline(input, async () => {
        calls += 1;
        throw failure;
      }),
      (error: unknown) =>
        error instanceof Stage2OutlineProviderError && error.bucket === expected,
    );
    assert.equal(calls, 1);
    assert.equal(classifyStage2ProviderError(failure), expected);
  }
});

test('Stage 2 prompt passes all six Stage 1 fields through and keeps visual style out of AI JSON', () => {
  const prompt = buildStage2OutlinePrompt(input);
  for (const value of Object.values(idea)) assert.ok(prompt.includes(value));
  assert.match(prompt, /Do not regenerate/);
  assert.match(prompt,/Stage 1 hook protagonist is "Aye"/);
  assert.match(prompt, /clean canonical display name; do not bake in honorifics unless they are part of the character identity/);
  assert.match(prompt, /Format-only example \(do not copy as a required name\): \{"name":"Aye Myint"/);
  assert.ok(!prompt.includes('When dialogue or forms of address are written'));
  assert.ok(!prompt.includes('relative age and the characters’ relationship'));
  assert.ok(!prompt.includes('keep them out of characters[].name'));
  assert.match(prompt,/locations \(non-empty array/);
  assert.match(prompt, /Do not include IDs, visual_style/);
  assert.match(prompt, /Optional ending hint/);
  assert.match(prompt, /chars must list only characters who actively appear or act in that chapter summary or turn; exclude ghosts and off-screen characters/);
  assert.match(prompt, /persistent body, face, hair, and clothing traits.*permanently worn.*exclude handheld tools, carried objects, and temporary props/);
  assert.match(prompt, /static, visible physical details.*Exclude audio or sounds, temporary motion or actions, and abstract or poetic phrases/);
  assert.ok(!prompt.includes(STAGE2_VISUAL_STYLE_PRESETS.realistic_film));
});

test('Stage 2 prompt explicitly contracts every validator-required JSON field', () => {
  const prompt = buildStage2OutlinePrompt(input);
  for (const field of ['name', 'role', 'visual_lock', 'voice_tone']) {
    assert.ok(prompt.includes(field), `prompt must explicitly list character field ${field}`);
  }
  assert.match(prompt, /all four non-empty string fields: name .* role .* visual_lock .* voice_tone/);
  assert.match(prompt, /ending_direction \(non-empty string\)/);
  assert.match(prompt, /world_rule \(array of 1-2 non-empty rule strings\)/);
  assert.match(prompt, /locations \(non-empty array of location objects\)/);
  assert.match(prompt, /chapters \(array containing exactly the target chapter count\)/);
  assert.match(prompt, /Every locations\[\] object must include name .* and visual_lock/);
  assert.match(prompt, /Each chapters\[\] object must include ch .* title .* summary .* turn .* chars .* and loc/);
});
test('Stage 2 rejects missing or empty locations and missing Stage 1 protagonist',()=>{
 const omitted=makeDraft() as unknown as Record<string,unknown>;delete omitted.locations;
 assert.throws(()=>validateStage2OutlineJson(JSON.stringify(omitted),2,'Aye'),/outline.locations must be an array/);
 assert.throws(()=>validateStage2OutlineJson(raw(makeDraft({locations:[]})),2,'Aye'),/at least one location/);
 assert.throws(()=>validateStage2OutlineJson(raw(makeDraft({characters:[{...makeDraft().characters[0],name:'Bo'}]})),2,'Aye'),/must preserve Stage 1 protagonist/);
});

test('Stage 2 rejects non-object JSON and invalid location shapes as retry-eligible validation errors', () => {
  assert.throws(
    () => validateStage2OutlineJson('[]', 2),
    Stage2OutlineValidationError,
  );
  assert.throws(
    () => validateStage2OutlineJson(raw(makeDraft({ locations: [{ name: 'Old Harbor', visual_lock: ' ' }] })), 2),
    Stage2OutlineValidationError,
  );
});

test('Stage 2 rejects explicit gender that contradicts the character visual lock', () => {
  const draft = makeDraft({
    characters: [{
      ...makeDraft().characters[0],
      gender: 'female',
      visual_lock: 'Adult man with short black hair and a weathered navy coat.',
    }],
  });
  assert.throws(
    () => validateStage2OutlineJson(raw(draft), 2, 'Aye'),
    (error: unknown) => error instanceof Stage2OutlineValidationError && /gender "female" conflicts.*"male"/.test(error.message),
  );
});

test('Stage 2 captures gender only from explicit character-sheet cues, never from names', () => {
  const draft = makeDraft({
    characters: [{
      ...makeDraft().characters[0],
      visual_lock: 'Adult woman with short black hair and a weathered navy coat.',
    }],
  });
  const validated = validateStage2OutlineJson(raw(draft), 2, 'Aye');
  assert.equal(validated.characters[0].gender, 'female');
  const noCue = validateStage2OutlineJson(raw(makeDraft()), 2, 'Aye');
  assert.equal('gender' in noCue.characters[0], false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendStage1AvoidRecent,
  buildStage1HooksPrompt,
  buildStage1HookExpansionPrompt,
  expandStage1Hook,
  generateStage1Hooks,
  normalizeStage1HookAvoidRecent,
  pickBestStage1Hook,
  selectStage1Hook,
  validateStage1HooksJson,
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
import { buildStage2OutlinePrompt } from './stage2OutlineEngine';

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
test('Stage 1 always includes Myanmar naming guidance with and without a user hint', () => {
  for (const user_hint of ['', '   ', 'Keep the story in a Burmese monsoon coastal town.']) {
    const prompt = buildStage1IdeaPrompt({ target_chapters: 1, user_hint });
    assert.match(prompt, /Character naming \(always apply\)/);
    assert.match(prompt, /preserve that name exactly as written/);
    assert.match(prompt, /generally 2-3 syllables/);
    assert.match(prompt, /avoid bare single-syllable names unless the user supplied them/);
    assert.match(prompt, /If the hint supplies no character name, choose the protagonist name yourself/);
  }
});

test('Stage 1 preserves an explicitly supplied character name in its naming instruction', () => {
  const hint = 'The protagonist is Min Htet; keep this name unchanged.';
  const prompt = buildStage1IdeaPrompt({ target_chapters: 1, user_hint: hint });
  assert.ok(prompt.includes(hint));
  assert.match(prompt, /preserve that name exactly as written/);
  assert.ok(!prompt.includes('Story guardrail:'));
  assert.ok(!prompt.includes('Creative seed (inspiration only):'));
  assert.ok(!prompt.includes('Title style:'));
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


const hookFixtures = [
  { id: 'H1', title: 'Ash Orchard', genre: 'Mystery', location: 'Mountain orchard', protagonist_name: 'Thiri', hook: 'Thiri discovers coded harvest marks and must expose a land theft before the winter auction.' },
  { id: 'H2', title: 'Paper Wings', genre: 'Science fiction', location: 'Orbital research station', protagonist_name: 'Htet', hook: 'Htet must repair a failing seed vault while an automated system erases the crew records.' },
  { id: 'H3', title: 'Borrowed Monsoon', genre: 'Romance', location: 'Highland tea estate', protagonist_name: 'Nandar', hook: 'Nandar must negotiate a family boundary dispute before a promised marriage becomes binding.' },
  { id: 'H4', title: 'The Quiet Tribunal', genre: 'Legal thriller', location: 'Desert border courthouse', protagonist_name: 'Zaw', hook: 'Zaw uncovers forged testimony and risks his career to protect a wrongly accused courier.' },
  { id: 'H5', title: 'Seven Clay Birds', genre: 'Fantasy', location: 'Ancient hill fortress', protagonist_name: 'Phyo', hook: 'Phyo must return a stolen guardian relic before the fortress loses its protective wards.' },
];

test('Stage 1 Call A parser accepts five hooks and reports genre overlap as a warning', () => {
  const parsed = validateStage1HooksJson(JSON.stringify(hookFixtures));
  assert.deepEqual([...parsed], hookFixtures);
  assert.deepEqual(parsed.warnings, []);
  const overlap = validateStage1HooksJson(JSON.stringify(hookFixtures.map((hook, i) => i === 4 ? { ...hook, genre: hookFixtures[0].genre } : hook)));
  assert.ok(overlap.warnings?.some((warning) => warning.includes('genre overlap')));
  assert.throws(() => validateStage1HooksJson(JSON.stringify(hookFixtures.slice(0, 4))), Stage1IdeaValidationError);
});

test('Stage 1 Call A parser extracts a JSON array surrounded by prose', () => {
  const raw = `Here are the five candidates:
${JSON.stringify(hookFixtures)}
These candidates follow the requested format.`;
  const parsed = validateStage1HooksJson(raw);
  assert.deepEqual(parsed.map((hook) => hook.id), ['H1', 'H2', 'H3', 'H4', 'H5']);
});

test('Stage 1 Call A parser extracts fenced JSON inside surrounding prose', () => {
  const raw = `The structured result is below.
\`\`\`json
${JSON.stringify(hookFixtures)}
\`\`\`
End of response.`;
  const parsed = validateStage1HooksJson(raw);
  assert.deepEqual(parsed.map((hook) => hook.id), ['H1', 'H2', 'H3', 'H4', 'H5']);
});

test('Stage 1 Call A parser keeps the broken JSON error for prose without an array', () => {
  assert.throws(
    () => validateStage1HooksJson('The response contains only explanatory prose.'),
    (error: unknown) => {
      assert.ok(error instanceof Stage1IdeaJsonParseError);
      assert.equal(error.message, 'Stage 1 Call A returned broken JSON.');
      assert.ok(error.cause instanceof SyntaxError);
      return true;
    }
  );
});

test('Stage 1 avoid_recent does not false-positive on unrelated hooks from Run 50761542425', () => {
  const hooks = [
    {
      id: 'H1',
      title: 'The Eclipse Map',
      genre: 'Historical mystery',
      location: "Mandalay's old astronomical quarter",
      protagonist_name: 'Thiri',
      hook: "An apprentice calendar-maker, Thiri, must decode a vanished astronomer's eclipse map to prevent a royal succession from being manipulated. A colonial surveyor confiscates each surviving page, and failure will plunge the city into a fabricated civil war.",
    },
    {
      id: 'H2',
      title: 'Seeds Above the Clouds',
      genre: 'Eco-science fiction',
      location: "Kalaw's pine-covered highlands",
      protagonist_name: 'Ko Aung',
      hook: "Ko Aung, a young agronomist, races to revive an ancestral seed vault before a blight destroys the plateau's crops. A biotech company claims the vault as patented property, forcing him to choose between illegal resistance and his community's food supply.",
    },
    {
      id: 'H3',
      title: 'Bouquets for a Borrowed Bride',
      genre: 'Romantic comedy',
      location: "Pyin Oo Lwin's colonial botanical gardens",
      protagonist_name: 'Nandar',
      hook: "Nandar, a florist facing eviction, pretends to be engaged to a fussy travel writer so her family nursery can win a prestigious garden competition. Their staged romance becomes genuine just as his expose could bankrupt the nursery.",
    },
    {
      id: 'H4',
      title: 'The Drum Beneath the Mountain',
      genre: 'Supernatural horror',
      location: 'A remote Chin State mountain village',
      protagonist_name: 'Zaw Htet',
      hook: "Zaw Htet descends into a forbidden limestone cavern to recover the village's ceremonial drum before a coming festival. The drum awakens an ancestral guardian that demands one living descendant, and refusing it will unleash landslides across the settlement.",
    },
    {
      id: 'H5',
      title: 'The White Elephant Dossier',
      genre: 'Political thriller',
      location: "Naypyidaw's government district",
      protagonist_name: 'Ei Mon',
      hook: "Ei Mon, a junior records officer, discovers that forged development permits are being used to erase entire farming communities from official maps. With an internal security chief tracking her, she must leak the evidence before the demolitions begin or become the state's scapegoat.",
    },
  ];
  const selection = selectStage1Hook(hooks, {
    titles: ['Mawlamyine at High Tide', 'Passage', 'Tithe'],
    names: ['Khin Maung', 'May Zin', 'Daw Mya', 'Daw Mya Sein'],
    motifs: ['riverfront', 'harbor', 'ledger', 'lantern', 'tea stall'],
  });

  assert.equal(selection.fallbackUsed, false);
  assert.equal(selection.skippedHookIds.length, 0);
  assert.equal(selection.selectedHook.id, 'H1');
  assert.equal(pickBestStage1Hook(hooks, {
    titles: ['Mawlamyine at High Tide', 'Passage', 'Tithe'],
    names: ['Khin Maung', 'May Zin', 'Daw Mya', 'Daw Mya Sein'],
    motifs: ['riverfront', 'harbor', 'ledger', 'lantern', 'tea stall'],
  }).id, 'H1');
});

test('Stage 1 avoid_recent filters names and motifs, then selects the first clean hook', () => {
  const selected = pickBestStage1Hook(hookFixtures, {
    titles: [],
    names: ['Thiri'],
    motifs: ['automated system', 'forged testimony'],
  });
  assert.equal(selected.id, 'H3');
});

test('Stage 1 hook selection falls back to hooks[0] when all candidates match', () => {
  assert.equal(
    pickBestStage1Hook(hookFixtures, { titles: ['Ash Orchard', 'Paper Wings', 'Borrowed Monsoon', 'The Quiet Tribunal', 'Seven Clay Birds'] }).id,
    'H1'
  );
});

test('Stage 1 compact avoid_recent uses FIFO last-ten windows and supports legacy string[]', () => {
  const normalized = normalizeStage1HookAvoidRecent({
    titles: Array.from({ length: 12 }, (_, i) => `T${i + 1}`),
    names: Array.from({ length: 11 }, (_, i) => `N${i + 1}`),
    motifs: Array.from({ length: 13 }, (_, i) => `M${i + 1}`),
  });
  assert.deepEqual(normalized.titles, ['T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12']);
  assert.deepEqual(normalized.names, ['N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8', 'N9', 'N10', 'N11']);
  assert.deepEqual(normalized.motifs, ['M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'M10', 'M11', 'M12', 'M13']);
  assert.deepEqual(normalizeStage1HookAvoidRecent(['Old', 'Newest']).titles, ['Old', 'Newest']);
});

test('Stage 1 Call A prompt enforces five distinct dimensions and includes compact avoid_recent', () => {
  const prompt = buildStage1HooksPrompt({
    target_chapters: 8,
    avoid_recent: { titles: ['Old title'], names: ['Old name'], motifs: ['Old motif'] },
  });
  assert.match(prompt, /exactly FIVE distinct/);
  assert.match(prompt, /mutually different genres, settings\/locations, protagonist names, and core conflicts/);
  assert.ok(prompt.includes('Avoid defaulting to ledger, archive, records-clerk, or water-rights plots.'));
  assert.ok(prompt.includes('for Myanmar or unspecified settings, use natural Myanmar personal names in English spelling, generally 2-3 syllables'));
  assert.ok(prompt.includes("for clearly non-Myanmar settings, use clean personal names appropriate to that setting's region and culture"));
  assert.ok(prompt.includes('Avoid bare single-syllable names unless explicitly supplied.'));
  assert.ok(prompt.includes('Keep protagonist_name as a clean personal name only; do not add honorifics or titles such as U, Daw, Ko, Ma, or Maung.'));
  assert.ok(prompt.includes('Preserve explicitly supplied Latin-script names exactly.'));
  assert.ok(prompt.includes('For names supplied in Burmese script, transliterate to natural English spelling'));
  assert.ok(!prompt.includes('Match protagonist names and honorifics to the setting'));
  assert.match(prompt, /Old title/);
  assert.match(prompt, /Old name/);
  assert.match(prompt, /Old motif/);
});

test('Stage 1 Call A prompt locks all hook fields to English while preserving Burmese hint input', () => {
  const hint = 'ဇာတ်ကောင်အမည် မောင်အောင် ဖြစ်ရမည်။';
  const prompt = buildStage1HooksPrompt({ target_chapters: 1, user_hint: hint });
  assert.ok(prompt.includes(hint));
  assert.match(prompt, /English-only output lock/);
  assert.match(prompt, /never output Burmese script/);
  assert.match(prompt, /Burmese user_hint input is allowed and its meaning must be preserved/);
  assert.match(prompt, /Transliterate any character names written in Burmese script into natural English spelling/);
  assert.match(prompt, /For names supplied in Burmese script, transliterate to natural English spelling/);
  assert.match(prompt, /Preserve explicitly supplied Latin-script names exactly/);
});
test('Stage 1 Call A and Call B each make exactly one provider call and preserve Stage 2 mapping', async () => {
  let callACount = 0;
  const hooks = await generateStage1Hooks({ target_chapters: 8, avoid_recent: ['Ash Orchard'] }, async (prompt) => {
    callACount += 1;
    assert.match(prompt, /Ash Orchard/);
    return JSON.stringify(hookFixtures);
  });
  assert.equal(callACount, 1);
  const selected = pickBestStage1Hook(hooks, ['Ash Orchard']);
  assert.equal(selected.id, 'H2');

  let callBCount = 0;
  const expanded = {
    title: selected.title,
    genre_tone: selected.genre + ' with tense, grounded suspense',
    setting: selected.location + ', with specific local customs and physical details',
    hook: selected.protagonist_name + ': ' + selected.hook,
    premise: 'The protagonist follows the evidence through escalating obstacles, discovers who benefits from the scheme, and organizes a risky public resolution.',
    stakes: 'Failure will destroy the community trust and leave innocent people exposed to the antagonist.',
  };
  const idea = await expandStage1Hook(selected, async (prompt) => {
    callBCount += 1;
    assert.match(prompt, /Selected hook/);
    return JSON.stringify(expanded);
  }, 8);
  assert.equal(callBCount, 1);
  assert.deepEqual(idea, expanded);

  const stage2Prompt = buildStage2OutlinePrompt({
    idea,
    protagonist_name: selected.protagonist_name,
    target_chapters: 8,
    visual_style_id: 'realistic_film',
  });
  const mappedFields = ['title', 'genre_tone', 'setting', 'hook', 'premise', 'stakes'] as const;
  for (const field of mappedFields) {
    assert.ok(stage2Prompt.includes(idea[field]));
  }
});

test('Stage 1 Call B defaults to one chapter, locks English output, and excludes user_hint', async () => {
  const selected = hookFixtures[0];
  const expanded = {
    title: selected.title,
    genre_tone: selected.genre + ' drama',
    setting: selected.location + ' at dawn',
    hook: selected.protagonist_name + ': ' + selected.hook,
    premise: 'A causal story arc.',
    stakes: 'The community faces consequences.',
  };
  const prompt = buildStage1HookExpansionPrompt(selected);
  assert.match(prompt, /Target chapter count: 1/);
  assert.match(prompt, /English-only output lock/);
  assert.match(prompt, /never output Burmese script/);
  assert.ok(!prompt.includes('user_hint'));
  let calls = 0;
  await expandStage1Hook(selected, async (actualPrompt) => {
    calls += 1;
    assert.equal(actualPrompt, prompt);
    return JSON.stringify(expanded);
  });
  assert.equal(calls, 1);
});
test('Stage 1 Call B accepts Run 50836696616 Bagan wording and rejects unrelated location', async () => {
  const selected={...hookFixtures[0],location:'Bagan temple plains, dry zone'};
  const common={title:selected.title,genre_tone:selected.genre,hook:selected.protagonist_name+': '+selected.hook,premise:'A causal story arc.',stakes:'The community faces consequences.'};
  const accepted={...common,setting:'The Bagan temple plains in the dry zone of central Burma during the 1930s: brick pagodas and stone inscriptions under a hot wind.'};
  assert.equal((await expandStage1Hook(selected,async()=>JSON.stringify(accepted))).setting,accepted.setting);
  await assert.rejects(()=>expandStage1Hook(selected,async()=>JSON.stringify({...accepted,setting:'Mandalay hill market'})),/setting must preserve the selected hook location/);
});

test('Stage 1 Call A accepts extra metadata and reordered unique H1-H5 IDs',()=>{
 const parsed=validateStage1HooksJson(JSON.stringify([...hookFixtures].reverse().map(h=>({...h,extra:'ignored'}))));
 assert.deepEqual(parsed.map(h=>h.id),['H1','H2','H3','H4','H5']);
});

test('Stage 1 Call B validation failure retains raw response and diagnostic metadata', async () => {
  const selected = hookFixtures[0];
  const invalid = {
    title: selected.title,
    genre_tone: selected.genre,
    setting: selected.location,
    hook: 'A different investigator uncovers an unrelated mystery.',
    premise: 'A causal story arc.',
    stakes: 'The community faces consequences.',
  };
  const raw = JSON.stringify(invalid);
  await assert.rejects(
    () => expandStage1Hook(selected, async () => raw),
    (error: unknown) => {
      assert.ok(error instanceof Stage1IdeaValidationError);
      assert.equal(error.message, 'Stage 1 Call B hook must preserve the selected protagonist and conflict.');
      assert.deepEqual(error.diagnostics, {
        stage: 'call_b',
        field: 'hook',
        selectedProtagonist: selected.protagonist_name,
        selectedHookText: selected.hook,
        rawResponse: raw,
        originalMessage: error.message,
      });
      return true;
    }
  );
});

test('Stage 1 Call B title, genre, setting, protagonist, and conflict preservation rules remain fail-closed', async () => {
  const selected = hookFixtures[0];
  const valid = {
    title: selected.title,
    genre_tone: selected.genre + ' drama',
    setting: selected.location + ' at dawn',
    hook: selected.protagonist_name + ': ' + selected.hook,
    premise: 'A causal story arc.',
    stakes: 'The community faces consequences.',
  };
  const failures = [
    { field: 'title', idea: { ...valid, title: 'Different Title' } },
    { field: 'genre_tone', idea: { ...valid, genre_tone: 'Comedy' } },
    { field: 'setting', idea: { ...valid, setting: 'A distant city' } },
    { field: 'hook', idea: { ...valid, hook: 'An investigator faces another conflict.' } },
  ];
  for (const item of failures) {
    await assert.rejects(
      () => expandStage1Hook(selected, async () => JSON.stringify(item.idea)),
      (error: unknown) => {
        assert.ok(error instanceof Stage1IdeaValidationError);
        assert.equal(error.diagnostics?.stage, 'call_b');
        assert.equal(error.diagnostics?.field, item.field);
        assert.equal(error.diagnostics?.originalMessage, error.message);
        assert.ok(error.diagnostics?.rawResponse);
        return true;
      }
    );
  }
  assert.deepEqual(
    await expandStage1Hook(selected, async () => JSON.stringify(valid)),
    valid
  );

  const paraphrased = {
    ...valid,
    hook: 'Thiri uncovers evidence that the orchard markings conceal an unlawful land transfer and must expose the scheme before the winter sale.',
  };
  assert.notEqual(
    paraphrased.hook.toLocaleLowerCase().includes(selected.hook.toLocaleLowerCase()),
    true
  );
  assert.deepEqual(
    await expandStage1Hook(selected, async () => JSON.stringify(paraphrased)),
    paraphrased
  );
});

test('Stage 1 Call A and Call B provider failures are surfaced without retries', async () => {
  let aCalls = 0;
  await assert.rejects(() => generateStage1Hooks({ target_chapters: 8 }, async () => {
    aCalls += 1;
    throw new Error('Call A unavailable');
  }), /Call A unavailable/);
  let bCalls = 0;
  await assert.rejects(() => expandStage1Hook(hookFixtures[0], async () => {
    bCalls += 1;
    throw new Error('Call B unavailable');
  }), /Call B unavailable/);
  assert.equal(aCalls, 1);
  assert.equal(bCalls, 1);
});

test('Stage 1 Call A and Call B make at most one request when JSON is malformed', async () => {
  let callACount = 0;
  await assert.rejects(
    () => generateStage1Hooks({ target_chapters: 1 }, async () => {
      callACount += 1;
      return '{broken';
    }),
    Stage1IdeaJsonParseError
  );
  assert.equal(callACount, 1);

  let callBCount = 0;
  await assert.rejects(
    () => expandStage1Hook(hookFixtures[0], async () => {
      callBCount += 1;
      return '{broken';
    }),
    Stage1IdeaJsonParseError
  );
  assert.equal(callBCount, 1);
});
test('Stage 1 Call B parser extracts a JSON object surrounded by prose', () => {
  const raw = `Here is the expanded story idea:
${validJson}
The object above preserves the selected hook.`;
  assert.deepEqual(validateStage1IdeaJson(raw), validIdea);
});

test('Stage 1 Call B parser extracts fenced JSON inside surrounding prose', () => {
  const raw = 'The structured result is below.\n```json\n' + validJson + '\n```\nEnd of response.';
  assert.deepEqual(validateStage1IdeaJson(raw), validIdea);
});

test('Stage 1 Call B parser preserves the broken JSON error for prose without an object', () => {
  assert.throws(
    () => validateStage1IdeaJson('The response contains only explanatory prose.'),
    (error: unknown) => {
      assert.ok(error instanceof Stage1IdeaJsonParseError);
      assert.equal(error.message, 'Stage 1 returned broken JSON.');
      assert.ok(error.cause instanceof SyntaxError);
      return true;
    }
  );
});

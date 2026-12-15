import assert from 'node:assert/strict';
import test from 'node:test';
import { translatePlotForReader } from '../components/BurmesePlotReader';
import type { StorageRepository, WorkspaceStateRecord } from './storage/StorageRepository';
import { PlotTranslationCache } from './storage/plotTranslationCache';
import {
  BURMESE_LANGUAGE_PACK_VERSION,
  FREE_TRANSLATE_ENDPOINT,
  hashPlotSource,
  resetBurmeseLanguagePackForTests,
  translatePlotToBurmese,
  type BurmeseLanguagePack,
} from './burmesePlotTranslator';

class MemoryWorkspaceRepository {
  state: WorkspaceStateRecord | null = null;
  projectWrites = 0;

  async getWorkspaceState(ownerUid: string): Promise<WorkspaceStateRecord | null> {
    if (this.state?.owner_uid !== ownerUid) return null;
    return structuredClone(this.state);
  }

  async saveWorkspaceState(state: WorkspaceStateRecord): Promise<WorkspaceStateRecord> {
    this.state = structuredClone(state);
    return structuredClone(state);
  }

  async saveProjectAtomic(): Promise<never> {
    this.projectWrites += 1;
    throw new Error('Canonical project writes are forbidden in translation tests.');
  }
}

function makePack(version = BURMESE_LANGUAGE_PACK_VERSION): BurmeseLanguagePack {
  return {
    packVersion: version,
    proseNaturalizationRules: [
      { pattern: '၎င်းသည်', replacement: 'အဲဒါက', flags: 'g' },
      { pattern: 'ဖြစ်ပွားခဲ့သည်။', replacement: 'ဖြစ်သွားတယ်။', flags: 'g' },
      { pattern: 'ပြုလုပ်ခဲ့သည်။', replacement: 'လုပ်လိုက်တယ်။', flags: 'g' },
    ],
    categorizedGlossary: {
      storytelling: {
        'once upon a time': 'ဟိုးရှေးရှေးတုန်းက',
        'dark forest': 'မှောင်မိုက်သော တောအုပ်',
      },
    },
    spokenDialogueExamples: {},
  };
}

function jsonResponse(value: unknown, ok = true, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function translatedResponse(text: string): unknown {
  return [[ [text, 'source', null, null, 1] ], null, 'en'];
}

function createFetch(pack: BurmeseLanguagePack, translate: (text: string) => Response | Promise<Response>) {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('burmese-language-pack.json')) return jsonResponse(pack);
    if (url.startsWith(FREE_TRANSLATE_ENDPOINT)) {
      const parsed = new URL(url);
      return translate(parsed.searchParams.get('q') ?? '');
    }
    throw new Error(`Unexpected network request: ${url}`);
  };
  return { fetcher, calls };
}

function makeCache(repository: MemoryWorkspaceRepository, limit = 200): PlotTranslationCache {
  return new PlotTranslationCache(repository as unknown as StorageRepository, limit);
}

test('uses only the public free translation endpoint and never calls an LLM/BYOK provider', async () => {
  resetBurmeseLanguagePackForTests();
  const repository = new MemoryWorkspaceRepository();
  const pack = makePack();
  const { fetcher, calls } = createFetch(pack, () => jsonResponse(translatedResponse('ဇာတ်လမ်း မြန်မာလို')));
  const result = await translatePlotToBurmese({
    ownerId: 'owner-1',
    projectId: 'project-1',
    targetId: 'chapter-1',
    text: 'A short story.',
    cache: makeCache(repository),
    fetcher,
    languagePackUrl: '/assets/burmese-language-pack.json',
  });

  assert.equal(result.source, 'free-web-polished');
  assert.ok(calls.some((url) => url.startsWith(FREE_TRANSLATE_ENDPOINT)));
  assert.ok(calls.every((url) =>
    url.includes('burmese-language-pack.json') || url.startsWith(FREE_TRANSLATE_ENDPOINT),
  ));
  assert.ok(calls.every((url) => !/openai|generativelanguage|gemini|anthropic|apiKey|api_key/i.test(url)));
});

test('checks local cache before network and invalidates entries when packVersion changes', async () => {
  resetBurmeseLanguagePackForTests();
  const repository = new MemoryWorkspaceRepository();
  const cache = makeCache(repository);
  const text = 'A short story.';
  const scope = {
    ownerId: 'owner-1',
    projectId: 'project-1',
    targetId: 'chapter-1',
    sourceHash: await hashPlotSource(text),
    packVersion: BURMESE_LANGUAGE_PACK_VERSION,
  };
  await cache.set(scope, 'သိမ်းထားပြီးသား မြန်မာစာ။');

  let networkCalls = 0;
  const unusedFetch: typeof fetch = async () => {
    networkCalls += 1;
    throw new Error('A valid cache hit must not access the network.');
  };
  const hit = await translatePlotToBurmese({
    ...scope,
    text,
    cache,
    fetcher: unusedFetch,
  });
  assert.equal(hit.source, 'cache');
  assert.equal(hit.translatedText, 'သိမ်းထားပြီးသား မြန်မာစာ။');
  assert.equal(networkCalls, 0);

  const staleScope = { ...scope, targetId: 'chapter-stale', packVersion: '0.9.0' };
  await cache.set(staleScope, 'ဗားရှင်းဟောင်း cache။');
  resetBurmeseLanguagePackForTests();
  const { fetcher, calls } = createFetch(
    makePack(BURMESE_LANGUAGE_PACK_VERSION),
    () => jsonResponse(translatedResponse('ဗားရှင်းအသစ်ဖြင့် ပြန်ဆိုထားသည်။')),
  );
  const refreshed = await translatePlotToBurmese({
    ownerId: staleScope.ownerId,
    projectId: staleScope.projectId,
    targetId: staleScope.targetId,
    text,
    cache,
    fetcher,
    languagePackUrl: '/assets/burmese-language-pack.json',
  });
  assert.equal(refreshed.source, 'free-web-polished');
  assert.equal(refreshed.packVersion, BURMESE_LANGUAGE_PACK_VERSION);
  assert.ok(calls.some((url) => url.startsWith(FREE_TRANSLATE_ENDPOINT)));
});
test('naturalizes stiff Burmese prose and restores protected Burmese character names exactly', async () => {
  resetBurmeseLanguagePackForTests();
  const repository = new MemoryWorkspaceRepository();
  const { fetcher } = createFetch(makePack(), (text) => {
    assert.ok(text.includes('ZXQCHARACTER0TOKENQXZ'));
    return jsonResponse(translatedResponse('ZXQCHARACTER0TOKENQXZ က ၎င်းသည် ဖြစ်ပွားခဲ့သည်။'));
  });
  const result = await translatePlotToBurmese({
    ownerId: 'owner-1',
    projectId: 'project-1',
    targetId: 'scene-1',
    text: 'မောင်လင်း walked into the forest.',
    characterNames: ['မောင်လင်း'],
    cache: makeCache(repository),
    fetcher,
    languagePackUrl: '/assets/burmese-language-pack.json',
  });

  assert.equal(result.translatedText, 'မောင်လင်း က အဲဒါက ဖြစ်သွားတယ်။');
  assert.equal((result.translatedText.match(/မောင်လင်း/g) ?? []).length, 1);
});

test('falls back to deterministic glossary translation when free endpoint is unavailable', async () => {
  resetBurmeseLanguagePackForTests();
  const repository = new MemoryWorkspaceRepository();
  const { fetcher } = createFetch(makePack(), () => jsonResponse({ error: 'rate limited' }, false, 429));
  const result = await translatePlotToBurmese({
    ownerId: 'owner-1',
    projectId: 'project-1',
    targetId: 'chapter-2',
    text: 'Once upon a time, a dark forest.',
    cache: makeCache(repository),
    fetcher,
    languagePackUrl: '/assets/burmese-language-pack.json',
  });

  assert.equal(result.source, 'offline-glossary');
  assert.match(result.translatedText, /ဟိုးရှေးရှေးတုန်းက/i);
  assert.match(result.translatedText, /မှောင်မိုက်သော တောအုပ်/);
  assert.match(result.warning ?? '', /429/);
});

test('translation never mutates canonical English story or Blueprint fields', async () => {
  resetBurmeseLanguagePackForTests();
  const repository = new MemoryWorkspaceRepository();
  const canonicalProject = Object.freeze({
    story_blueprint: Object.freeze({ title: 'The River Promise', logline: 'A family returns home.' }),
    chapter_summary: 'The eldest daughter finds a letter.',
  });
  const before = structuredClone(canonicalProject);
  const { fetcher } = createFetch(makePack(), () => jsonResponse(translatedResponse('မိသားစုတစ်စု အိမ်ပြန်လာကြသည်။')));
  const result = await translatePlotToBurmese({
    ownerId: 'owner-1',
    projectId: 'project-1',
    targetId: 'chapter-3',
    text: canonicalProject.chapter_summary,
    cache: makeCache(repository),
    fetcher,
    languagePackUrl: '/assets/burmese-language-pack.json',
  });

  assert.equal(result.source, 'free-web-polished');
  assert.deepEqual(canonicalProject, before);
  assert.equal(repository.projectWrites, 0);
  assert.equal(repository.state?.ui_preferences.plot_translation_cache !== undefined, true);
});

test('keeps cache owner-scoped and evicts least-recently-used entries above the bound', async () => {
  const repository = new MemoryWorkspaceRepository();
  let tick = 0;
  const cache = new PlotTranslationCache(
    repository as unknown as StorageRepository,
    2,
    () => new Date(1_800_000_000_000 + tick++ * 1000).toISOString(),
  );
  const base = {
    ownerId: 'owner-a',
    projectId: 'project-a',
    targetId: 'target',
    packVersion: BURMESE_LANGUAGE_PACK_VERSION,
  };
  await cache.set({ ...base, sourceHash: 'hash-1' }, 'စာတစ်');
  await cache.set({ ...base, sourceHash: 'hash-2' }, 'စာနှစ်');
  await cache.set({ ...base, sourceHash: 'hash-3' }, 'စာသုံး');

  assert.equal(await cache.get({ ...base, sourceHash: 'hash-1' }), null);
  assert.equal(await cache.get({ ...base, sourceHash: 'hash-2' }), 'စာနှစ်');
  assert.equal(await cache.get({ ...base, sourceHash: 'hash-3' }), 'စာသုံး');
  assert.equal(await cache.get({ ...base, ownerId: 'owner-b', sourceHash: 'hash-2' }), null);

  const stored = repository.state?.ui_preferences.plot_translation_cache as {
    entries: Record<string, unknown>;
  };
  assert.equal(Object.keys(stored.entries).length, 2);
});


test('Burmese plot reader uses the zero-token translator/cache without AI clients or canonical writes', async () => {
  resetBurmeseLanguagePackForTests();
  const repository = new MemoryWorkspaceRepository();
  const canonicalPlot = Object.freeze({
    title: 'The River Promise',
    premise: 'A family returns home.',
    chapter: Object.freeze({ summary: 'The eldest daughter finds a letter.' }),
  });
  const before = structuredClone(canonicalPlot);
  const { fetcher, calls } = createFetch(
    makePack(),
    () => jsonResponse(translatedResponse('မိသားစုတစ်စု အိမ်ပြန်လာကြသည်။')),
  );
  const result = await translatePlotForReader({
    ownerId: 'owner-reader',
    projectId: 'project-reader',
    targetId: 'plot-reader-story-outline',
    text: canonicalPlot.chapter.summary,
    characterNames: ['မောင်လင်း'],
    cache: makeCache(repository),
    fetcher,
    languagePackUrl: '/assets/burmese-language-pack.json',
  });

  assert.equal(result.source, 'free-web-polished');
  assert.ok(calls.some((url) => url.startsWith(FREE_TRANSLATE_ENDPOINT)));
  assert.ok(calls.every((url) => !/openai|generativelanguage|gemini|anthropic|apiKey|api_key/i.test(url)));
  assert.deepEqual(canonicalPlot, before);
  assert.equal(repository.projectWrites, 0);
  assert.equal(repository.state?.ui_preferences.plot_translation_cache !== undefined, true);
});

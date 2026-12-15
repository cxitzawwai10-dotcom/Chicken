import {
  PlotTranslationCache,
  type PlotTranslationCacheScope,
} from './storage/plotTranslationCache';
import type { StorageRepository } from './storage/StorageRepository';

export const BURMESE_LANGUAGE_PACK_VERSION = '1.0.0';
export const BURMESE_LANGUAGE_PACK_URL = '/assets/burmese-language-pack.json';
export const FREE_TRANSLATE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';

export type PlotTranslationSource = 'cache' | 'free-web-polished' | 'offline-glossary';

export interface BurmeseLanguagePack {
  packVersion: string;
  proseNaturalizationRules: Array<{
    pattern: string;
    replacement: string;
    flags?: string;
  }>;
  categorizedGlossary: Record<string, Record<string, string>>;
  spokenDialogueExamples?: Record<string, string[]>;
}

export interface PlotTranslationResult {
  translatedText: string;
  source: PlotTranslationSource;
  sourceHash: string;
  packVersion: string;
  targetLanguage: 'my';
  cached: boolean;
  warning?: string;
}

export interface TranslatePlotOptions {
  ownerId: string;
  projectId: string;
  targetId: string;
  text: string;
  characterNames?: string[];
  storage?: StorageRepository;
  cache?: PlotTranslationCache;
  fetcher?: typeof fetch;
  languagePackUrl?: string;
  translateEndpoint?: string;
}

const FALLBACK_GLOSSARY: Record<string, string> = {
  'once upon a time': 'ဟိုးရှေးရှေးတုန်းက',
  'one day': 'တစ်နေ့မှာ',
  'suddenly': 'ရုတ်တရက်',
  'at that moment': 'အဲဒီအချိန်မှာပဲ',
  'the next morning': 'နောက်တစ်နေ့မနက်မှာ',
  'he said': 'သူက ပြောလိုက်တယ်',
  'she said': 'သူမက ပြောလိုက်တယ်',
  'looked at': 'လှမ်းကြည့်လိုက်တယ်',
  'walked away': 'လှည့်ထွက်သွားတယ်',
  'with a heavy heart': 'ရင်ထဲမှာ ဝမ်းနည်းလေးလံစွာနဲ့',
  'in the darkness': 'အမှောင်ထုထဲမှာ',
  'without a word': 'စကားတစ်ခွန်းမှ မဆိုဘဲ',
};

let languagePackPromise: Promise<BurmeseLanguagePack | null> | null = null;

export function resetBurmeseLanguagePackForTests(): void {
  languagePackPromise = null;
}

export async function hashPlotSource(source: string): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  // Deterministic fallback for runtimes without Web Crypto.
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

async function loadLanguagePack(
  fetcher: typeof fetch,
  url: string,
): Promise<BurmeseLanguagePack | null> {
  if (!languagePackPromise) {
    languagePackPromise = (async () => {
      try {
        const response = await fetcher(url, { method: 'GET' });
        if (!response.ok) return null;
        const candidate = (await response.json()) as BurmeseLanguagePack;
        if (
          !candidate ||
          typeof candidate.packVersion !== 'string' ||
          !Array.isArray(candidate.proseNaturalizationRules) ||
          !candidate.categorizedGlossary
        ) {
          return null;
        }
        return candidate;
      } catch {
        return null;
      }
    })();
  }
  return languagePackPromise;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function protectCharacterNames(
  text: string,
  characterNames: string[],
): { text: string; restore: (value: string) => string } {
  let protectedText = text;
  const replacements: Array<[string, string]> = [];
  const names = [...new Set(characterNames.map((name) => name.trim()).filter(Boolean))]
    .sort((left, right) => right.length - left.length);
  names.forEach((name, index) => {
    const token = `ZXQCHARACTER${index}TOKENQXZ`;
    if (protectedText.includes(name)) {
      protectedText = protectedText.split(name).join(token);
      replacements.push([token, name]);
    }
  });
  return {
    text: protectedText,
    restore: (value) => replacements.reduce(
      (result, [token, name]) => result.split(token).join(name),
      value,
    ),
  };
}

function naturalizeBurmese(text: string, pack: BurmeseLanguagePack | null): string {
  if (!pack) return text;
  return pack.proseNaturalizationRules.reduce((result, rule) => {
    try {
      return result.replace(new RegExp(rule.pattern, rule.flags || 'g'), rule.replacement);
    } catch {
      return result;
    }
  }, text);
}

function applyGlossary(text: string, pack: BurmeseLanguagePack | null): string {
  const terms = Object.entries(pack?.categorizedGlossary ?? {}).flatMap(([category, entries]) =>
    Object.entries(entries).map(([english, burmese]) => ({ category, english, burmese })),
  );
  const combined = [...terms, ...Object.entries(FALLBACK_GLOSSARY).map(([english, burmese]) => ({
    category: 'fallback',
    english,
    burmese,
  }))].sort((left, right) => right.english.length - left.english.length);

  return combined.reduce((result, term) => {
    const pattern = new RegExp(`(^|[^A-Za-z])(${escapeRegExp(term.english)})(?=$|[^A-Za-z])`, 'gi');
    return result.replace(pattern, (_match, prefix: string) => `${prefix}${term.burmese}`);
  }, text);
}

function polishTranslation(
  text: string,
  pack: BurmeseLanguagePack | null,
  restoreNames: (value: string) => string,
): string {
  const glossaryApplied = applyGlossary(text, pack);
  return restoreNames(naturalizeBurmese(glossaryApplied, pack)).trim();
}

function splitIntoChunks(text: string, maxLength = 3600): string[] {
  const paragraphs = text.split(/(\n\s*\n)/);
  const chunks: string[] = [];
  let current = '';
  for (const paragraph of paragraphs) {
    if (paragraph.length > maxLength) {
      if (current) chunks.push(current);
      current = '';
      let remaining = paragraph;
      while (remaining.length > maxLength) {
        let boundary = remaining.lastIndexOf(' ', maxLength);
        if (boundary < maxLength * 0.55) boundary = maxLength;
        chunks.push(remaining.slice(0, boundary));
        remaining = remaining.slice(boundary);
      }
      current = remaining;
      continue;
    }
    if (current.length + paragraph.length > maxLength && current) {
      chunks.push(current);
      current = paragraph;
    } else {
      current += paragraph;
    }
  }
  if (current) chunks.push(current);
  return chunks.length ? chunks : [text];
}

async function translateChunk(
  chunk: string,
  fetcher: typeof fetch,
  endpoint: string,
): Promise<string> {
  const url = new URL(endpoint);
  url.searchParams.set('client', 'gtx');
  url.searchParams.set('sl', 'en');
  url.searchParams.set('tl', 'my');
  url.searchParams.set('dt', 't');
  url.searchParams.set('q', chunk);
  const response = await fetcher(url.toString(), { method: 'GET' });
  if (!response.ok) throw new Error(`Free translation endpoint returned HTTP ${response.status}`);
  const payload = (await response.json()) as unknown;
  if (!Array.isArray(payload) || !Array.isArray(payload[0])) {
    throw new Error('Free translation endpoint returned an unexpected response.');
  }
  const translated = (payload[0] as unknown[])
    .map((segment) => Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : '')
    .join('');
  if (!translated) throw new Error('Free translation endpoint returned empty text.');
  return translated;
}

async function translateWithFreeEndpoint(
  text: string,
  fetcher: typeof fetch,
  endpoint: string,
): Promise<string> {
  const chunks = splitIntoChunks(text);
  const translated: string[] = [];
  for (const chunk of chunks) {
    translated.push(await translateChunk(chunk, fetcher, endpoint));
  }
  return translated.join('');
}

function offlineGlossaryTranslation(
  protectedText: string,
  pack: BurmeseLanguagePack | null,
): string {
  return applyGlossary(protectedText, pack);
}

export async function translatePlotToBurmese(
  options: TranslatePlotOptions,
): Promise<PlotTranslationResult> {
  const sourceText = options.text ?? '';
  const sourceHash = await hashPlotSource(sourceText);
  const defaultScope: PlotTranslationCacheScope = {
    ownerId: options.ownerId,
    projectId: options.projectId,
    targetId: options.targetId,
    sourceHash,
    packVersion: BURMESE_LANGUAGE_PACK_VERSION,
  };
  const fetcher = options.fetcher ?? fetch;
  const cache = options.cache ?? new PlotTranslationCache(
    options.storage,
  );

  try {
    const cached = await cache.get(defaultScope);
    if (cached !== null) {
      return {
        translatedText: cached,
        source: 'cache',
        sourceHash,
        packVersion: BURMESE_LANGUAGE_PACK_VERSION,
        targetLanguage: 'my',
        cached: true,
      };
    }
  } catch {
    // Cache failures must not prevent a read-only translation attempt.
  }

  const pack = await loadLanguagePack(
    fetcher,
    options.languagePackUrl ?? BURMESE_LANGUAGE_PACK_URL,
  );
  const packVersion = pack?.packVersion ?? BURMESE_LANGUAGE_PACK_VERSION;
  const scope = { ...defaultScope, packVersion };

  if (packVersion !== defaultScope.packVersion) {
    try {
      const versionedCached = await cache.get(scope);
      if (versionedCached !== null) {
        return {
          translatedText: versionedCached,
          source: 'cache',
          sourceHash,
          packVersion,
          targetLanguage: 'my',
          cached: true,
        };
      }
    } catch {
      // Continue without persistent cache.
    }
  }

  const protectedSource = protectCharacterNames(sourceText, options.characterNames ?? []);
  let translatedText: string;
  let source: PlotTranslationSource;
  let warning: string | undefined;

  try {
    const translated = await translateWithFreeEndpoint(
      protectedSource.text,
      fetcher,
      options.translateEndpoint ?? FREE_TRANSLATE_ENDPOINT,
    );
    translatedText = polishTranslation(translated, pack, protectedSource.restore);
    source = 'free-web-polished';
  } catch (error) {
    translatedText = polishTranslation(
      offlineGlossaryTranslation(protectedSource.text, pack),
      pack,
      protectedSource.restore,
    );
    source = 'offline-glossary';
    warning = error instanceof Error ? error.message : 'Free translation endpoint unavailable.';
  }

  try {
    await cache.set(scope, translatedText);
  } catch {
    warning = warning
      ? `${warning} Local cache could not be saved.`
      : 'Local cache could not be saved.';
  }

  return {
    translatedText,
    source,
    sourceHash,
    packVersion,
    targetLanguage: 'my',
    cached: false,
    ...(warning ? { warning } : {}),
  };
}

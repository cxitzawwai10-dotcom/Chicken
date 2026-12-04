import {
  CHATGPT_CONFIGURATION_VERSION,
  CHATGPT_EXPORT_END_MARKER,
  CHATGPT_EXPORT_SECTION_NAMES,
  CHATGPT_EXPORT_START_MARKER,
  CHATGPT_PROMPT_VERSION,
  getChatGptAnimationTypeOption,
  isChatGptAnimationTypeId,
} from './chatgptAssistantPrompts';
import { setFieldSource } from './storyStudioConfig';
import { allocateId, nowIso } from './studioEngine';
import type {
  ChatGptChapterEntry,
  ChatGptCharacterEntry,
  ChatGptEditableMetadata,
  ChatGptFieldSource,
  ChatGptImportRecord,
  ChatGptLocationEntry,
  ChatGptParsedStoryData,
  ChatGptPropEntry,
  MyOwnStoryConfig,
  NovelProject,
  StoryInputForm,
  VisualRefinementConfig,
  VisualStyleConfig,
} from './types';
import {
  ANIMATION_STYLE_OPTIONS,
  ANIMATION_TYPE_ALL_OPTIONS,
  ART_STYLE_OPTIONS,
  VISUAL_REFINEMENT_CATEGORIES,
  buildBuiltinAnimationReferenceBinding,
  createDefaultVisualStyleConfig,
  normalizeVisualStyleConfig,
} from './visualStyleConfig';

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface FileValidationResult {
  valid: boolean;
  error?: string;
}

export interface StoryDocumentParser {
  readonly id: string;
  readonly supportedExtensions: readonly string[];
  canParse(filename: string, mimeType?: string): boolean;
  parse(params: {
    filename: string;
    rawText: string;
    fileSizeBytes?: number;
  }): ChatGptImportRecord;
}

export function validateImportFileMeta(params: {
  filename: string;
  fileSizeBytes: number;
  mimeType?: string;
}): FileValidationResult {
  const name = (params.filename || '').trim();
  if (!name) {
    return { valid: false, error: 'Please choose a valid .txt story file.' };
  }
  const lower = name.toLowerCase();
  if (!lower.endsWith('.txt')) {
    return {
      valid: false,
      error: `Unsupported file type for "${name}". Please upload a plain-text .txt file exported from ChatGPT.`,
    };
  }
  if (params.fileSizeBytes <= 0) {
    return {
      valid: false,
      error: `The selected file "${name}" is empty (0 bytes).`,
    };
  }
  if (params.fileSizeBytes > MAX_IMPORT_FILE_BYTES) {
    return {
      valid: false,
      error: `File "${name}" exceeds the 5 MB plain-text import limit.`,
    };
  }
  return { valid: true };
}

export function validateImportTextContent(rawText: string): FileValidationResult {
  if (typeof rawText !== 'string') {
    return { valid: false, error: 'File content could not be decoded as UTF-8 text.' };
  }
  const stripped = rawText.replace(/^\uFEFF/, '');
  if (stripped.trim().length === 0) {
    return { valid: false, error: 'The uploaded .txt file is empty or contains only whitespace.' };
  }
  if (stripped.trim().length < 20) {
    return {
      valid: false,
      error: 'The uploaded .txt file is too short to contain a story. Please export the full story text.',
    };
  }
  // Reject binary/control bytes (allow \t, \n, \r)
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(stripped)) {
    return {
      valid: false,
      error: 'The uploaded file appears to contain binary or non-text bytes rather than a valid UTF-8 .txt file.',
    };
  }
  const replacementCount = (stripped.match(/\uFFFD/g) ?? []).length;
  if (replacementCount > Math.max(3, Math.floor(stripped.length * 0.05))) {
    return {
      valid: false,
      error: 'The uploaded file contains invalid UTF-8 characters and cannot be safely imported.',
    };
  }
  return { valid: true };
}

export function detectLanguageFromText(text: string): string {
  const hasBurmese = /[\u1000-\u109F]/.test(text);
  const latinMatches = text.match(/[A-Za-z]{2,}/g) ?? [];
  const hasSubstantialEnglish = latinMatches.length >= 12;
  if (hasBurmese && hasSubstantialEnglish) return 'Mixed Burmese & English';
  if (hasBurmese) return 'Burmese (Myanmar)';
  if (latinMatches.length > 0) return 'English';
  return 'Mixed / Unicode';
}

function normalizeSectionKey(heading: string): string {
  return heading
    .replace(/^#+\s*/, '')
    .replace(/^\[|\]$/g, '')
    .replace(/^\d+[\.\)\-:]\s*/, '')
    .replace(/[:\-–—]+$/, '')
    .trim()
    .toUpperCase();
}

const SECTION_ALIASES: Record<string, string> = {
  METADATA: 'METADATA',
  'EXPORT METADATA': 'METADATA',
  'STORY INFO': 'STORY INFO',
  'STORY INFORMATION': 'STORY INFO',
  'ORIGINAL STORY': 'ORIGINAL STORY',
  'FULL STORY': 'ORIGINAL STORY',
  STORY: 'ORIGINAL STORY',
  SYNOPSIS: 'SYNOPSIS',
  SUMMARY: 'SYNOPSIS',
  'GENRE & THEMES': 'GENRE & THEMES',
  'GENRE AND THEMES': 'GENRE & THEMES',
  'CHAPTER STRUCTURE': 'CHAPTER STRUCTURE',
  CHAPTERS: 'CHAPTER STRUCTURE',
  'CHARACTER BIBLE': 'CHARACTER BIBLE',
  CHARACTERS: 'CHARACTER BIBLE',
  'ENVIRONMENT & LOCATION BIBLE': 'ENVIRONMENT & LOCATION BIBLE',
  'ENVIRONMENT AND LOCATION BIBLE': 'ENVIRONMENT & LOCATION BIBLE',
  'LOCATION BIBLE': 'ENVIRONMENT & LOCATION BIBLE',
  LOCATIONS: 'ENVIRONMENT & LOCATION BIBLE',
  'PROPS & IMPORTANT OBJECTS': 'PROPS & IMPORTANT OBJECTS',
  'PROPS AND IMPORTANT OBJECTS': 'PROPS & IMPORTANT OBJECTS',
  PROPS: 'PROPS & IMPORTANT OBJECTS',
  'ANIMATION TYPE': 'ANIMATION TYPE',
  'ART STYLE': 'ART STYLE',
  'ANIMATION STYLE': 'ANIMATION STYLE',
  'VISUAL REFINEMENT': 'VISUAL REFINEMENT',
  'CHARACTER VISUAL DIRECTION': 'CHARACTER VISUAL DIRECTION',
  'ENVIRONMENT VISUAL DIRECTION': 'ENVIRONMENT VISUAL DIRECTION',
  'ACTION & MOTION CONTINUITY': 'ACTION & MOTION CONTINUITY',
  'ACTION AND MOTION CONTINUITY': 'ACTION & MOTION CONTINUITY',
  'STORY CONTINUITY NOTES': 'STORY CONTINUITY NOTES',
  'CONTINUITY NOTES': 'STORY CONTINUITY NOTES',
  'CUSTOM STYLE INSTRUCTIONS': 'CUSTOM STYLE INSTRUCTIONS',
};

function isKnownSectionHeading(line: string): { canonical: string; rawHeading: string } | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 90) return null;

  const numberedMatch = trimmed.match(/^(?:#{1,4}\s*)?(?:\d+[\.\)]\s*)([A-Za-z][A-Za-z0-9 &\/\-]+?)(?:\s*:)?$/);
  const bracketMatch = trimmed.match(/^\[([A-Za-z][A-Za-z0-9 &\/\-]+?)\]$/);
  const hashMatch = trimmed.match(/^#{1,4}\s+([A-Za-z][A-Za-z0-9 &\/\-]+?)(?:\s*:)?$/);

  const candidateRaw =
    bracketMatch?.[1] ?? hashMatch?.[1] ?? numberedMatch?.[1] ?? trimmed;
  const normalized = normalizeSectionKey(candidateRaw);
  const canonical = SECTION_ALIASES[normalized];
  if (canonical) {
    return { canonical, rawHeading: trimmed };
  }

  // Allow explicitly numbered extra sections (e.g. "19. EXTRA NOTES") without colliding with prose lists inside ORIGINAL STORY
  if (/^(?:#{1,4}\s*)?\d{1,2}\.\s+[A-Z][A-Z0-9 &\/\-]{3,}$/.test(trimmed)) {
    return { canonical: `EXTRA:${normalized}`, rawHeading: trimmed };
  }
  return null;
}

function splitKeyValues(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of block.split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line
      .slice(0, idx)
      .replace(/^[-*•]\s*/, '')
      .trim()
      .toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key) {
      out[key] = val;
    }
  }
  return out;
}

function cleanPlaceholder(val?: string | null): string {
  if (!val) return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (/^\[.*\]$/.test(trimmed)) return '';
  if (/^(none|n\/a|nil|-+)$/i.test(trimmed)) return '';
  return trimmed;
}

function isAutoValue(val?: string | null): boolean {
  const v = (val ?? '').trim();
  return !v || /^auto(?:\s*\(.*\))?$/i.test(v);
}

function parsePipeFields(line: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const cleanedLine = line.replace(/^[-*•]\s*/, '').trim();
  const segments = cleanedLine.split('|').map((s) => s.trim());
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const colonIdx = seg.indexOf(':');
    if (colonIdx > 0) {
      const k = seg.slice(0, colonIdx).trim().toLowerCase();
      const v = seg.slice(colonIdx + 1).trim();
      fields[k] = v;
    } else if (i === 0) {
      fields._first = seg;
    }
  }
  return fields;
}

function parseChapterEntries(block: string): ChatGptChapterEntry[] {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => Boolean(l));
  const chapters: ChatGptChapterEntry[] = [];
  for (const line of lines) {
    const f = parsePipeFields(line);
    const chKey = Object.keys(f).find((k) => /^chapter\s*\d*/i.test(k));
    const numMatch = (chKey ?? line).match(/\d+/);
    const chapterNumber = numMatch ? Number(numMatch[0]) : chapters.length + 1;
    const rawTitle = chKey ? f[chKey] : f.title || f._first || `Chapter ${chapterNumber}`;
    if (!rawTitle && !f.objective && !f.summary) continue;
    chapters.push({
      chapter_number: chapterNumber,
      title: cleanPlaceholder(rawTitle) || `Chapter ${chapterNumber}`,
      objective: cleanPlaceholder(f.objective) || cleanPlaceholder(f.summary) || 'Advance story arc',
      key_turning_point: cleanPlaceholder(f['key turning point'] || f.turning_point) || 'Key dramatic shift',
      summary: cleanPlaceholder(f.summary) || cleanPlaceholder(f.objective) || '',
    });
  }
  return chapters;
}

function parseCharacterEntries(block: string): ChatGptCharacterEntry[] {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const chars: ChatGptCharacterEntry[] = [];
  for (const line of lines) {
    const f = parsePipeFields(line);
    const name = cleanPlaceholder(f.name || f.character || f._first);
    if (!name) continue;
    const possessionsRaw = cleanPlaceholder(f.possessions || f.props);
    chars.push({
      name,
      age: cleanPlaceholder(f.age),
      role: cleanPlaceholder(f.role) || (chars.length === 0 ? 'Protagonist' : 'Key Character'),
      appearance: cleanPlaceholder(f.appearance),
      clothing: cleanPlaceholder(f.clothing || f.outfit || f.wardrobe),
      personality: cleanPlaceholder(f.personality),
      backstory: cleanPlaceholder(f.backstory || f.background),
      arc_goal: cleanPlaceholder(f['arc goal'] || f.goal || f.arc),
      relationships: cleanPlaceholder(f.relationships),
      possessions: possessionsRaw
        ? possessionsRaw.split(/,|;|·/).map((s) => s.trim()).filter(Boolean)
        : [],
    });
  }
  return chars;
}

function parseLocationEntries(block: string): ChatGptLocationEntry[] {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const locs: ChatGptLocationEntry[] = [];
  for (const line of lines) {
    const f = parsePipeFields(line);
    const name = cleanPlaceholder(f.name || f.location || f._first);
    if (!name) continue;
    locs.push({
      name,
      region_or_era: cleanPlaceholder(f['region/era'] || f.region || f.era),
      atmosphere: cleanPlaceholder(f.atmosphere || f.mood),
      visual_details: cleanPlaceholder(f['visual details'] || f.details || f.description),
      lighting_conditions: cleanPlaceholder(f.lighting || f['lighting conditions']),
      story_significance: cleanPlaceholder(f.significance || f['story significance']),
    });
  }
  return locs;
}

function parsePropEntries(block: string): ChatGptPropEntry[] {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const props: ChatGptPropEntry[] = [];
  for (const line of lines) {
    const f = parsePipeFields(line);
    const name = cleanPlaceholder(f.name || f.prop || f._first);
    if (!name) continue;
    props.push({
      name,
      description: cleanPlaceholder(f.description || f.appearance),
      owner: cleanPlaceholder(f.owner),
      location: cleanPlaceholder(f.location),
      narrative_role: cleanPlaceholder(f['narrative role'] || f.role || f.significance),
    });
  }
  return props;
}

function matchVisualOption(
  rawInput: string,
  options: Array<{ id: string; label: string }>,
  customId: string,
  defaultId: string
): {
  selectedId: string;
  customText?: string;
  source: ChatGptFieldSource;
} {
  const cleaned = cleanPlaceholder(rawInput);
  if (!cleaned || isAutoValue(cleaned)) {
    return { selectedId: defaultId, source: 'AUTO' };
  }
  const normalized = cleaned.toLowerCase();
  const exact = options.find(
    (opt) => opt.id.toLowerCase() === normalized || opt.label.toLowerCase() === normalized
  );
  if (exact && exact.id !== customId) {
    return { selectedId: exact.id, source: 'IMPORTED' };
  }
  const partial = options.find(
    (opt) =>
      opt.id !== customId &&
      opt.id !== 'Auto' &&
      (normalized === opt.id.toLowerCase() || normalized.startsWith(`${opt.id.toLowerCase()} (`))
  );
  if (partial) {
    return { selectedId: partial.id, source: 'IMPORTED' };
  }
  // Preserve unrecognized custom style cleanly without dropping it!
  const customStrip = cleaned.replace(/^custom\s*[:\-–]\s*/i, '').trim() || cleaned;
  return {
    selectedId: customId,
    customText: customStrip,
    source: 'IMPORTED',
  };
}

function splitUnstructuredChapters(rawStory: string, targetChapters: number): ChatGptChapterEntry[] {
  const chapterRegex = /(?:^|\n)\s*(?:#{1,3}\s*)?(?:Chapter\s+(\d+)|အခန်း\s*\(?([၀-၉\d]+)\)?)\s*[:.\-–—]?\s*(.*)/gi;
  const matches = Array.from(rawStory.matchAll(chapterRegex));
  if (matches.length >= 2) {
    return matches.map((m, idx) => {
      const chNum = idx + 1;
      const headingExtra = (m[3] || '').trim();
      return {
        chapter_number: chNum,
        title: headingExtra || `Chapter ${chNum}`,
        objective: `Present Chapter ${chNum} events from imported story`,
        key_turning_point: `Key transition in Chapter ${chNum}`,
        summary: headingExtra || `Chapter ${chNum} imported section`,
      };
    });
  }
  return Array.from({ length: targetChapters }).map((_, idx) => ({
    chapter_number: idx + 1,
    title: `Chapter ${idx + 1}`,
    objective: `Adapt segment ${idx + 1} of imported story faithfully`,
    key_turning_point: `Narrative progression point ${idx + 1}`,
    summary: `Segment ${idx + 1} derived from imported original story.`,
  }));
}

export function parseChatGptTxtExport(params: {
  filename: string;
  rawText: string;
  fileSizeBytes?: number;
}): ChatGptImportRecord {
  const filename = params.filename.trim() || 'chatgpt-story.txt';
  const rawText = params.rawText;
  const fileSizeBytes = params.fileSizeBytes ?? new TextEncoder().encode(rawText).byteLength;

  const metaCheck = validateImportFileMeta({ filename, fileSizeBytes });
  if (!metaCheck.valid) {
    throw new Error(metaCheck.error);
  }
  const textCheck = validateImportTextContent(rawText);
  if (!textCheck.valid) {
    throw new Error(textCheck.error);
  }

  const normalizedNewlines = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const startIdx = normalizedNewlines.indexOf(CHATGPT_EXPORT_START_MARKER);
  const endIdx = normalizedNewlines.indexOf(CHATGPT_EXPORT_END_MARKER);
  const hasMarkers = startIdx >= 0 && endIdx > startIdx;

  const scanBody = hasMarkers
    ? normalizedNewlines
        .slice(startIdx + CHATGPT_EXPORT_START_MARKER.length, endIdx)
        .trim()
    : normalizedNewlines.trim();

  // Scan headings cleanly; inside 3. ORIGINAL STORY allow multi-paragraph prose unless another known numbered section appears
  const sections: Record<string, string> = {};
  const unrecognizedSections: Array<{ heading: string; content: string }> = [];
  const lines = scanBody.split('\n');
  let activeKey: string | null = null;
  let activeExtraHeading: string | null = null;
  let buffer: string[] = [];

  const flushSection = () => {
    if (!activeKey) return;
    const text = buffer.join('\n').trim();
    if (activeKey.startsWith('EXTRA:')) {
      if (text) {
        unrecognizedSections.push({
          heading: activeExtraHeading || activeKey.replace(/^EXTRA:/, ''),
          content: text,
        });
      }
    } else {
      sections[activeKey] = sections[activeKey] ? `${sections[activeKey]}\n${text}` : text;
    }
    buffer = [];
  };

  for (const line of lines) {
    const detected = isKnownSectionHeading(line);
    if (detected) {
      // Avoid splitting prose on non-numbered casual words inside ORIGINAL STORY unless exact numbered/bracketed section
      const insideStory = activeKey === 'ORIGINAL STORY';
      const looksExplicitHeader =
        /^(?:#{1,4}\s*|\d{1,2}\.\s*|\[)/.test(line.trim()) ||
        (detected.canonical === 'SYNOPSIS' && /^SYNOPSIS:?$/i.test(line.trim()));

      if (!insideStory || looksExplicitHeader) {
        flushSection();
        activeKey = detected.canonical;
        activeExtraHeading = detected.rawHeading;
        continue;
      }
    }
    if (activeKey) {
      buffer.push(line);
    }
  }
  flushSection();

  const recognizedNames = CHATGPT_EXPORT_SECTION_NAMES.filter((name) => Boolean(sections[name]?.trim()));
  const missingNames = CHATGPT_EXPORT_SECTION_NAMES.filter((name) => !sections[name]?.trim());
  const isStructured = hasMarkers || recognizedNames.length >= 3;

  const ts = nowIso();
  const fieldSources: Record<string, ChatGptFieldSource> = {};
  const warnings: string[] = [];
  const defaultStyle = createDefaultVisualStyleConfig();

  if (!isStructured) {
    // Plain-text unstructured story .txt fallback — preserve full text cleanly!
    const cleanText = normalizedNewlines.trim();
    const firstNonEmptyLine = cleanText.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
    const inferredTitle =
      firstNonEmptyLine.length > 2 && firstNonEmptyLine.length <= 80 && !/[.!?။]$/.test(firstNonEmptyLine)
        ? firstNonEmptyLine.replace(/^#+\s*/, '')
        : filename.replace(/\.txt$/i, '').replace(/[_\-]+/g, ' ').trim() || 'Imported ChatGPT Story';
    const detectedLanguage = detectLanguageFromText(cleanText);
    const autoChapterCount = cleanText.length > 5000 ? 5 : cleanText.length > 2500 ? 4 : 3;
    const autoSynopsis = cleanText.slice(0, 320).replace(/\s+/g, ' ').trim() + (cleanText.length > 320 ? '...' : '');
    const chapters = splitUnstructuredChapters(cleanText, autoChapterCount);

    fieldSources.title = 'AUTO_DETECTED';
    fieldSources.language = 'AUTO_DETECTED';
    fieldSources.genre = 'AUTO';
    fieldSources.themes = 'AUTO';
    fieldSources.setting_and_era = 'AUTO';
    fieldSources.story_tone = 'AUTO';
    fieldSources.narrative_perspective = 'AUTO';
    fieldSources.central_conflict = 'AUTO';
    fieldSources.planned_ending = 'AUTO';
    fieldSources.target_chapters = 'AUTO_DETECTED';
    fieldSources.synopsis = 'AUTO_DETECTED';
    fieldSources.original_story = 'IMPORTED';
    fieldSources['visualStyle.animationType'] = 'AUTO';
    fieldSources['visualStyle.artStyle'] = 'AUTO';
    fieldSources['visualStyle.animationStyle'] = 'AUTO';
    fieldSources['visualStyle.lighting'] = 'AUTO';
    fieldSources['visualStyle.colorPalette'] = 'AUTO';
    fieldSources['visualStyle.texture'] = 'AUTO';
    fieldSources['visualStyle.lineArt'] = 'AUTO';
    fieldSources['visualStyle.rendering'] = 'AUTO';

    warnings.push(
      'Unstructured plain-text .txt detected (no CINEMATIC_AI_STUDIO_EXPORT markers). Full story text was preserved and metadata can be edited before confirming.'
    );

    const parsedData: ChatGptParsedStoryData = {
      export_scenario: 'unstructured',
      detected_language: detectedLanguage,
      title: inferredTitle,
      genre: ['Literary Drama'],
      themes: [],
      story_tone: 'Cinematic Atmospheric',
      narrative_perspective: 'Third-person limited',
      writing_style: 'Balanced Cinematic Novel',
      ending_style: 'Story-faithful Resolution',
      setting_and_era: 'Inferred from imported story prose',
      central_conflict: 'Core dramatic conflict present in imported story',
      planned_ending: 'Preserved from imported story ending',
      target_chapters: chapters.length,
      synopsis: autoSynopsis,
      original_story: cleanText,
      chapters,
      characters: [],
      environments_locations: [],
      props: [],
      character_visual_direction: '',
      environment_visual_direction: '',
      action_motion_continuity: '',
      story_continuity_notes: '',
      custom_style_instructions: '',
      unrecognized_sections: [],
    };

    return {
      import_id: `IMP_${Date.now().toString().slice(-6)}`,
      source_type: 'unstructured_txt',
      parse_confidence: 'low',
      original_filename: filename,
      file_size_bytes: fileSizeBytes,
      original_text: rawText,
      original_story_immutable: cleanText,
      has_export_markers: false,
      recognized_sections: [],
      missing_sections: [...CHATGPT_EXPORT_SECTION_NAMES],
      parsed_data: parsedData,
      edited_metadata: {
        title: parsedData.title,
        genre: parsedData.genre.join(', '),
        themes: '',
        setting_and_era: parsedData.setting_and_era,
        story_tone: parsedData.story_tone,
        narrative_perspective: parsedData.narrative_perspective,
        central_conflict: parsedData.central_conflict,
        planned_ending: parsedData.planned_ending,
        target_chapters: parsedData.target_chapters,
        synopsis: parsedData.synopsis,
        story_continuity_notes: '',
        custom_style_instructions: '',
      },
      imported_visual_style: defaultStyle,
      field_sources: fieldSources,
      confirmation_status: 'pending_review',
      confirmed_at: null,
      imported_at: ts,
      prompt_version: CHATGPT_PROMPT_VERSION,
      configuration_version: CHATGPT_CONFIGURATION_VERSION,
      warnings,
    };
  }

  // Structured ChatGPT Export Parsing
  const metaKv = splitKeyValues(sections['METADATA'] ?? '');
  const infoKv = splitKeyValues(sections['STORY INFO'] ?? '');
  const genreKv = splitKeyValues(sections['GENRE & THEMES'] ?? '');
  const refinementKv = splitKeyValues(sections['VISUAL REFINEMENT'] ?? '');

  const rawStory = cleanPlaceholder(sections['ORIGINAL STORY']) || '';
  const rawSynopsis = cleanPlaceholder(sections['SYNOPSIS']) || '';
  const storyImmutable = rawStory || rawSynopsis || normalizedNewlines.trim();
  if (!rawStory) {
    warnings.push('Section "3. ORIGINAL STORY" was missing or empty; using available synopsis/body text.');
  }

  const detectedLanguage =
    cleanPlaceholder(infoKv.language || metaKv['detected language']) ||
    detectLanguageFromText(storyImmutable);
  fieldSources.language = infoKv.language ? 'IMPORTED' : 'AUTO_DETECTED';

  const rawTitle = cleanPlaceholder(infoKv.title);
  const title =
    rawTitle ||
    filename.replace(/\.txt$/i, '').replace(/[_\-]+/g, ' ').trim() ||
    'Imported ChatGPT Story';
  fieldSources.title = rawTitle ? 'IMPORTED' : 'AUTO_DETECTED';

  const rawGenre = cleanPlaceholder(genreKv.genre || infoKv.genre);
  const genreList = rawGenre
    ? rawGenre.split(/,|·|\//).map((g) => g.trim()).filter(Boolean)
    : ['Cinematic Drama'];
  fieldSources.genre = rawGenre ? 'IMPORTED' : 'AUTO';

  const rawThemes = cleanPlaceholder(genreKv.themes || genreKv.theme);
  const themeList = rawThemes
    ? rawThemes.split(/,|·/).map((t) => t.trim()).filter(Boolean)
    : [];
  fieldSources.themes = rawThemes ? 'IMPORTED' : 'AUTO';

  const rawSetting = cleanPlaceholder(infoKv['setting & era'] || infoKv.setting || infoKv.era);
  const settingAndEra = rawSetting || 'Consistent with imported narrative setting';
  fieldSources.setting_and_era = rawSetting ? 'IMPORTED' : 'AUTO';

  const rawTone = cleanPlaceholder(infoKv['story tone'] || infoKv.tone);
  const storyTone = rawTone || 'Cinematic Literary Drama';
  fieldSources.story_tone = rawTone ? 'IMPORTED' : 'AUTO';

  const rawPov = cleanPlaceholder(infoKv['narrative perspective'] || infoKv.pov || infoKv.perspective);
  const narrativePerspective = rawPov || 'Third-person limited';
  fieldSources.narrative_perspective = rawPov ? 'IMPORTED' : 'AUTO';

  const writingStyle = cleanPlaceholder(infoKv['writing style']) || 'Balanced Cinematic Novel';
  const endingStyle = cleanPlaceholder(infoKv['ending style']) || 'Story-faithful Resolution';

  const rawConflict = cleanPlaceholder(genreKv['central conflict'] || genreKv.conflict);
  const centralConflict = rawConflict || 'Core narrative conflict from imported story';
  fieldSources.central_conflict = rawConflict ? 'IMPORTED' : 'AUTO';

  const rawEnding = cleanPlaceholder(genreKv['planned ending'] || genreKv.ending);
  const plannedEnding = rawEnding || 'Resolved per imported story arc';
  fieldSources.planned_ending = rawEnding ? 'IMPORTED' : 'AUTO';

  const chaptersParsed = parseChapterEntries(sections['CHAPTER STRUCTURE'] ?? '');
  const rawChapterNum = Number(cleanPlaceholder(infoKv['target chapters']));
  const targetChapters =
    chaptersParsed.length >= 2
      ? Math.min(200, chaptersParsed.length)
      : !Number.isNaN(rawChapterNum) && rawChapterNum >= 2
      ? Math.min(200, Math.round(rawChapterNum))
      : 3;
  fieldSources.target_chapters =
    chaptersParsed.length >= 2 || (!Number.isNaN(rawChapterNum) && rawChapterNum >= 2)
      ? 'IMPORTED'
      : 'AUTO_DETECTED';

  const chapters =
    chaptersParsed.length > 0 ? chaptersParsed : splitUnstructuredChapters(storyImmutable, targetChapters);

  const synopsis =
    rawSynopsis ||
    storyImmutable.slice(0, 320).replace(/\s+/g, ' ').trim() +
      (storyImmutable.length > 320 ? '...' : '');
  fieldSources.synopsis = rawSynopsis ? 'IMPORTED' : 'AUTO_DETECTED';
  fieldSources.original_story = rawStory ? 'IMPORTED' : 'AUTO_DETECTED';

  const characters = parseCharacterEntries(sections['CHARACTER BIBLE'] ?? '');
  fieldSources.characters = characters.length > 0 ? 'IMPORTED' : 'AUTO';

  const locations = parseLocationEntries(sections['ENVIRONMENT & LOCATION BIBLE'] ?? '');
  fieldSources.locations = locations.length > 0 ? 'IMPORTED' : 'AUTO';

  const props = parsePropEntries(sections['PROPS & IMPORTANT OBJECTS'] ?? '');
  fieldSources.props = props.length > 0 ? 'IMPORTED' : 'AUTO';

  // Visual Style Extraction (Scenario A: Story Only -> AUTO, Scenario B: Story + Style)
  const rawAnimTypeInput = cleanPlaceholder(sections['ANIMATION TYPE'] ?? '');
  const chatGptAnimOpt =
    rawAnimTypeInput && !isAutoValue(rawAnimTypeInput)
      ? getChatGptAnimationTypeOption(rawAnimTypeInput)
      : null;
  const animTypeMatch: {
    selectedId: string;
    customText?: string;
    source: ChatGptFieldSource;
  } = chatGptAnimOpt
    ? { selectedId: chatGptAnimOpt.id, source: 'IMPORTED' }
    : matchVisualOption(
        sections['ANIMATION TYPE'] ?? '',
        ANIMATION_TYPE_ALL_OPTIONS,
        'Custom Description',
        defaultStyle.animationType
      );
  const artStyleMatch = matchVisualOption(
    sections['ART STYLE'] ?? '',
    ART_STYLE_OPTIONS,
    'Custom Art Style',
    defaultStyle.artStyle
  );
  const animStyleMatch = matchVisualOption(
    sections['ANIMATION STYLE'] ?? '',
    ANIMATION_STYLE_OPTIONS,
    'Custom Animation Style',
    defaultStyle.animationStyle
  );

  const refSpec = (key: keyof VisualRefinementConfig) =>
    VISUAL_REFINEMENT_CATEGORIES.find((c) => c.key === key)!;

  const lightingMatch = matchVisualOption(
    refinementKv.lighting ?? '',
    refSpec('lighting').options,
    'Custom',
    'Auto'
  );
  const paletteMatch = matchVisualOption(
    refinementKv['color palette'] ?? refinementKv.colorpalette ?? '',
    refSpec('colorPalette').options,
    'Custom',
    'Auto'
  );
  const textureMatch = matchVisualOption(
    refinementKv.texture ?? '',
    refSpec('texture').options,
    'Custom',
    'Auto'
  );
  const lineArtMatch = matchVisualOption(
    refinementKv['line art'] ?? refinementKv.lineart ?? '',
    refSpec('lineArt').options,
    'Custom',
    'Auto'
  );
  const renderingMatch = matchVisualOption(
    refinementKv.rendering ?? '',
    refSpec('rendering').options,
    'Custom',
    'Auto'
  );

  fieldSources['visualStyle.animationType'] = animTypeMatch.source;
  fieldSources['visualStyle.artStyle'] = artStyleMatch.source;
  fieldSources['visualStyle.animationStyle'] = animStyleMatch.source;
  fieldSources['visualStyle.lighting'] = lightingMatch.source;
  fieldSources['visualStyle.colorPalette'] = paletteMatch.source;
  fieldSources['visualStyle.texture'] = textureMatch.source;
  fieldSources['visualStyle.lineArt'] = lineArtMatch.source;
  fieldSources['visualStyle.rendering'] = renderingMatch.source;

  const importedVisualStyle: VisualStyleConfig = normalizeVisualStyleConfig({
    animationType: animTypeMatch.selectedId,
    artStyle: artStyleMatch.selectedId,
    animationStyle: animStyleMatch.selectedId,
    visualRefinement: {
      lighting: lightingMatch.selectedId,
      colorPalette: paletteMatch.selectedId,
      texture: textureMatch.selectedId,
      lineArt: lineArtMatch.selectedId,
      rendering: renderingMatch.selectedId,
    },
    customStyleValues: {
      ...(animTypeMatch.customText ? { animationType: animTypeMatch.customText } : {}),
      ...(artStyleMatch.customText ? { artStyle: artStyleMatch.customText } : {}),
      ...(animStyleMatch.customText ? { animationStyle: animStyleMatch.customText } : {}),
      ...(lightingMatch.customText ? { lighting: lightingMatch.customText } : {}),
      ...(paletteMatch.customText ? { colorPalette: paletteMatch.customText } : {}),
      ...(textureMatch.customText ? { texture: textureMatch.customText } : {}),
      ...(lineArtMatch.customText ? { lineArt: lineArtMatch.customText } : {}),
      ...(renderingMatch.customText ? { rendering: renderingMatch.customText } : {}),
    },
    continuitySettings: defaultStyle.continuitySettings,
    configurationVersion: CHATGPT_CONFIGURATION_VERSION,
    updated_at: ts,
  });

  const charVisDir = isAutoValue(sections['CHARACTER VISUAL DIRECTION'])
    ? ''
    : cleanPlaceholder(sections['CHARACTER VISUAL DIRECTION']);
  const envVisDir = isAutoValue(sections['ENVIRONMENT VISUAL DIRECTION'])
    ? ''
    : cleanPlaceholder(sections['ENVIRONMENT VISUAL DIRECTION']);
  const actionMotionContinuity = isAutoValue(sections['ACTION & MOTION CONTINUITY'])
    ? ''
    : cleanPlaceholder(sections['ACTION & MOTION CONTINUITY']);
  const storyContinuityNotes = isAutoValue(sections['STORY CONTINUITY NOTES'])
    ? ''
    : cleanPlaceholder(sections['STORY CONTINUITY NOTES']);
  const customStyleInstructions = isAutoValue(sections['CUSTOM STYLE INSTRUCTIONS'])
    ? ''
    : cleanPlaceholder(sections['CUSTOM STYLE INSTRUCTIONS']);

  fieldSources.character_visual_direction = charVisDir ? 'IMPORTED' : 'AUTO';
  fieldSources.environment_visual_direction = envVisDir ? 'IMPORTED' : 'AUTO';
  fieldSources.action_motion_continuity = actionMotionContinuity ? 'IMPORTED' : 'AUTO';
  fieldSources.story_continuity_notes = storyContinuityNotes ? 'IMPORTED' : 'AUTO';
  fieldSources.custom_style_instructions = customStyleInstructions ? 'IMPORTED' : 'AUTO';

  const hasExplicitVisualStyle =
    animTypeMatch.source === 'IMPORTED' ||
    artStyleMatch.source === 'IMPORTED' ||
    animStyleMatch.source === 'IMPORTED' ||
    lightingMatch.source === 'IMPORTED' ||
    paletteMatch.source === 'IMPORTED' ||
    textureMatch.source === 'IMPORTED' ||
    lineArtMatch.source === 'IMPORTED' ||
    renderingMatch.source === 'IMPORTED' ||
    Boolean(customStyleInstructions);

  const scenarioRaw = (metaKv.scenario ?? '').toLowerCase();
  const exportScenario: 'story_only' | 'story_with_style' =
    hasExplicitVisualStyle || scenarioRaw.includes('style') ? 'story_with_style' : 'story_only';

  const parseConfidence: 'high' | 'partial' =
    hasMarkers && recognizedNames.length >= 9 ? 'high' : 'partial';

  if (unrecognizedSections.length > 0) {
    warnings.push(
      `Preserved ${unrecognizedSections.length} additional section(s) from the export file safely.`
    );
  }

  const parsedData: ChatGptParsedStoryData = {
    export_scenario: exportScenario,
    detected_language: detectedLanguage,
    title,
    genre: genreList,
    themes: themeList,
    story_tone: storyTone,
    narrative_perspective: narrativePerspective,
    writing_style: writingStyle,
    ending_style: endingStyle,
    setting_and_era: settingAndEra,
    central_conflict: centralConflict,
    planned_ending: plannedEnding,
    target_chapters: targetChapters,
    synopsis,
    original_story: storyImmutable,
    chapters,
    characters,
    environments_locations: locations,
    props,
    character_visual_direction: charVisDir,
    environment_visual_direction: envVisDir,
    action_motion_continuity: actionMotionContinuity,
    story_continuity_notes: storyContinuityNotes,
    custom_style_instructions: customStyleInstructions,
    unrecognized_sections: unrecognizedSections,
  };

  return {
    import_id: `IMP_${Date.now().toString().slice(-6)}`,
    source_type: 'chatgpt_txt',
    parse_confidence: parseConfidence,
    original_filename: filename,
    file_size_bytes: fileSizeBytes,
    original_text: rawText,
    original_story_immutable: storyImmutable,
    has_export_markers: hasMarkers,
    recognized_sections: recognizedNames,
    missing_sections: missingNames,
    parsed_data: parsedData,
    edited_metadata: {
      title: parsedData.title,
      genre: parsedData.genre.join(', '),
      themes: parsedData.themes.join(', '),
      setting_and_era: parsedData.setting_and_era,
      story_tone: parsedData.story_tone,
      narrative_perspective: parsedData.narrative_perspective,
      central_conflict: parsedData.central_conflict,
      planned_ending: parsedData.planned_ending,
      target_chapters: parsedData.target_chapters,
      synopsis: parsedData.synopsis,
      story_continuity_notes: parsedData.story_continuity_notes,
      custom_style_instructions: parsedData.custom_style_instructions,
    },
    imported_visual_style: importedVisualStyle,
    selected_animation_type: chatGptAnimOpt ? chatGptAnimOpt.id : null,
    field_sources: fieldSources,
    confirmation_status: 'pending_review',
    confirmed_at: null,
    imported_at: ts,
    prompt_version: cleanPlaceholder(metaKv['prompt version']) || CHATGPT_PROMPT_VERSION,
    configuration_version:
      Number(cleanPlaceholder(metaKv['configuration version'])) || CHATGPT_CONFIGURATION_VERSION,
    warnings,
  };
}

export const txtChatGptParser: StoryDocumentParser = {
  id: 'chatgpt-txt-parser',
  supportedExtensions: ['.txt'],
  canParse(filename: string) {
    return filename.toLowerCase().trim().endsWith('.txt');
  },
  parse: parseChatGptTxtExport,
};

export function getDocumentParserForFile(filename: string): StoryDocumentParser {
  const registered: StoryDocumentParser[] = [txtChatGptParser];
  const found = registered.find((p) => p.canParse(filename));
  if (!found) {
    throw new Error(
      `Unsupported file format for "${filename}". Currently supported format: .txt`
    );
  }
  return found;
}

export function updateDraftImportMetadata(
  draft: ChatGptImportRecord,
  patch: Partial<ChatGptEditableMetadata>
): ChatGptImportRecord {
  const nextSources: Record<string, ChatGptFieldSource> = { ...draft.field_sources };
  (Object.keys(patch) as Array<keyof ChatGptEditableMetadata>).forEach((key) => {
    if (patch[key] !== undefined && patch[key] !== draft.edited_metadata[key]) {
      nextSources[key] = 'MANUAL';
    }
  });
  return {
    ...draft,
    edited_metadata: {
      ...draft.edited_metadata,
      ...patch,
    },
    field_sources: nextSources,
    // Strictly preserve raw original_text and original_story_immutable unmodified!
    original_text: draft.original_text,
    original_story_immutable: draft.original_story_immutable,
  };
}

export function applyConfirmedChatGptImportToProject(
  project: NovelProject,
  draft: ChatGptImportRecord,
  currentVisualStyle?: VisualStyleConfig
): NovelProject {
  if (!draft.original_text.trim() || !draft.original_story_immutable.trim()) {
    throw new Error('Cannot confirm import without valid imported story content.');
  }
  const ts = nowIso();
  const next = structuredClone(project);
  const confirmedImport: ChatGptImportRecord = {
    ...draft,
    imported_visual_style: normalizeVisualStyleConfig(draft.imported_visual_style),
    confirmation_status: 'confirmed',
    confirmed_at: ts,
    // Guarantee immutability of raw import text
    original_text: draft.original_text,
    original_story_immutable: draft.original_story_immutable,
  };

  const ed = confirmedImport.edited_metadata;
  const parsed = confirmedImport.parsed_data;
  const genres = ed.genre
    .split(/,|·|\//)
    .map((g) => g.trim())
    .filter(Boolean);
  const themes = ed.themes
    .split(/,|·/)
    .map((t) => t.trim())
    .filter(Boolean);

  const nextStoryInput: StoryInputForm = {
    ...next.story_input,
    title: ed.title.trim() || parsed.title,
    raw_idea: `${ed.synopsis.trim() || parsed.synopsis}\n\n${confirmedImport.original_story_immutable}`,
    genre: genres.join(', '),
    setting_and_era: ed.setting_and_era.trim() || parsed.setting_and_era,
    theme: themes.join(', '),
    main_characters: parsed.characters.map((c) => c.name).join(', '),
    central_conflict: ed.central_conflict.trim() || parsed.central_conflict,
    tone_and_pov: [ed.story_tone.trim(), ed.narrative_perspective.trim()].filter(Boolean).join(' · '),
    planned_ending: ed.planned_ending.trim() || parsed.planned_ending,
    target_chapters: Math.max(2, Math.min(200, Number(ed.target_chapters) || parsed.target_chapters || 3)),
  };

  const prevCfg = next.my_own_story_config;
  let fieldSources = { ...(prevCfg?.field_sources ?? {}) };
  const mergedCustomInstructions = [
    ed.custom_style_instructions.trim(),
    parsed.character_visual_direction ? `Character Visual Direction: ${parsed.character_visual_direction}` : '',
    parsed.environment_visual_direction ? `Environment Visual Direction: ${parsed.environment_visual_direction}` : '',
    parsed.action_motion_continuity ? `Action & Motion Continuity: ${parsed.action_motion_continuity}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const nextCfg: MyOwnStoryConfig = {
    foundation: {
      story_source: 'Original Idea',
      genres: genres.length > 0 ? genres : ['Cinematic Drama'],
      story_tone: ed.story_tone.trim() || 'Cinematic',
      plot_structure: prevCfg?.foundation.plot_structure || 'Character-Driven',
      conflicts: prevCfg?.foundation.conflicts ?? [],
      custom_conflict: ed.central_conflict.trim(),
      themes,
      custom_theme: '',
    },
    world_building: {
      ...(prevCfg?.world_building ?? {
        world_setting: 'Real World',
        custom_world_setting: '',
        locations: [],
        world_rules: [],
        custom_world_rule: '',
        world_history: [],
        custom_world_history: '',
        factions: [],
        custom_faction: '',
        culture_society: [],
        custom_culture_note: '',
      }),
      custom_world_setting: ed.setting_and_era.trim(),
      custom_world_rule: ed.story_continuity_notes.trim(),
      locations:
        parsed.environments_locations.length > 0
          ? parsed.environments_locations.map((loc, idx) => ({
              location_id: `LOC_${String(idx + 1).padStart(3, '0')}`,
              country: '',
              city_town_village: loc.region_or_era,
              name: loc.name,
              is_main_location: idx === 0,
              is_fictional: false,
              description: [loc.visual_details, loc.atmosphere, loc.lighting_conditions]
                .filter(Boolean)
                .join(' · '),
              source: 'user' as const,
            }))
          : prevCfg?.world_building.locations ?? [],
    },
    characters_config: {
      character_mode:
        parsed.characters.length > 0 ? 'User Defines Characters' : 'AI Creates Characters',
      profiles:
        parsed.characters.length > 0
          ? parsed.characters.map((ch, idx) => ({
              profile_id: `CPROF_${String(idx + 1).padStart(3, '0')}`,
              name: ch.name,
              age: ch.age,
              appearance: [ch.appearance, ch.clothing ? `Clothing: ${ch.clothing}` : '']
                .filter(Boolean)
                .join(' · '),
              personality: ch.personality,
              background: ch.backstory,
              skills_abilities: ch.possessions.join(', '),
              strengths_weaknesses: ch.role,
              goals_motivations: ch.arc_goal,
              fears_secrets: '',
              relationships: ch.relationships,
              character_arc: ch.arc_goal,
              personal_goals: ch.arc_goal,
              inner_fears: '',
              character_growth: '',
              rivalries: '',
              character_secrets: '',
              source: 'user' as const,
            }))
          : prevCfg?.characters_config.profiles ?? [],
      development_focus: prevCfg?.characters_config.development_focus ?? [],
      relationship_notes: parsed.characters.map((c) => c.relationships).filter(Boolean).join(' | '),
    },
    writing_structure: {
      writing_style: parsed.writing_style || 'Balanced Cinematic Novel',
      narrative_perspective: ed.narrative_perspective.trim() || 'Third-person limited',
      novel_length: prevCfg?.writing_structure.novel_length || 'Short Novel',
      custom_chapter_count: nextStoryInput.target_chapters,
      custom_chapter_length: prevCfg?.writing_structure.custom_chapter_length || 'Medium',
      timeline_era: ed.setting_and_era.trim(),
      custom_timeline: ed.setting_and_era.trim(),
      chronology_notes: ed.story_continuity_notes.trim(),
      ending_style: parsed.ending_style || 'Story-faithful Resolution',
      story_language: parsed.detected_language || 'Myanmar (Burmese)',
    },
    story_control: {
      audience_rating: prevCfg?.story_control.audience_rating || 'General Audience',
      custom_content_boundaries: '',
      continuity_rules: ed.story_continuity_notes.trim()
        ? [ed.story_continuity_notes.trim()]
        : prevCfg?.story_control.continuity_rules ?? [],
      custom_instructions: mergedCustomInstructions,
    },
    field_sources: fieldSources,
    updated_at: ts,
  };

  fieldSources = setFieldSource(nextCfg, 'foundation.genres', genres.length > 0 ? 'user' : 'unset');
  fieldSources = setFieldSource(nextCfg, 'writing_structure.novel_length', 'user');
  nextCfg.field_sources = fieldSources;

  const explicitStudioAnimType = isChatGptAnimationTypeId(next.chatgpt_assistant_animation_type)
    ? next.chatgpt_assistant_animation_type
    : null;
  const explicitDraftAnimType = isChatGptAnimationTypeId(draft.selected_animation_type)
    ? draft.selected_animation_type
    : null;
  const authoritativeChatGptAnimType = explicitStudioAnimType ?? explicitDraftAnimType;

  const preservedStyleSource =
    currentVisualStyle ?? next.visualStyleConfig ?? confirmedImport.imported_visual_style;
  const effectiveAnimType = authoritativeChatGptAnimType ?? preservedStyleSource.animationType;
  const effectiveActiveRef =
    preservedStyleSource.animationType === effectiveAnimType &&
    preservedStyleSource.activeAnimationReference?.imageUrl
      ? preservedStyleSource.activeAnimationReference
      : buildBuiltinAnimationReferenceBinding(effectiveAnimType) ??
        preservedStyleSource.activeAnimationReference;

  const syncedVisualStyle = normalizeVisualStyleConfig({
    ...preservedStyleSource,
    animationType: effectiveAnimType,
    activeAnimationReference: effectiveActiveRef,
    configurationVersion: (next.visualStyleConfig?.configurationVersion ?? 1) + 1,
    updated_at: ts,
  });

  if (authoritativeChatGptAnimType) {
    confirmedImport.selected_animation_type = authoritativeChatGptAnimType;
    next.chatgpt_assistant_animation_type = authoritativeChatGptAnimType;
  }

  next.story_creation_mode = 'chatgpt_assistant';
  next.chatgpt_import = confirmedImport;
  next.story_input = nextStoryInput;
  next.my_own_story_config = nextCfg;
  next.visualStyleConfig = syncedVisualStyle;
  next.project.title = nextStoryInput.title;
  next.project.genre = genres;
  next.project.updated_at = ts;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp: ts,
    target_type: 'story_idea',
    target_id: confirmedImport.import_id,
    version_id: null,
    action: 'CHATGPT_STORY_IMPORT_CONFIRMED',
    reason: `Confirmed ChatGPT .txt import (${confirmedImport.original_filename}) without auto-starting Process 01.`,
  });

  return next;
}

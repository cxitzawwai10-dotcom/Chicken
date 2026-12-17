import { appendFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import process from 'node:process';
import { createEmptyProject } from '../src/core/studioEngine';
import {
  applyGeneratedStoryBlueprint,
  generateBlueprintDraftWithCanonRepair,
  approveStoryBlueprintTransaction,
  validateBlueprintReadyForApproval,
  validateBlueprintReferenceIntegrity,
} from '../src/core/blueprintEngine';
import {
  generateStoryIdeasDirect,
  generateStoryConceptDirect,
  generateFullStoryBlueprintDirect,
  generateSingleChapterStreamedDirect,
  loadSpokenDialogueLanguagePack,
  naturalizeBurmeseDialogueLine,
  assertStoryInputQualityGate,
  convertChapterToScenesDirect,
  generateShotsForSceneDirect,
  createStudioPoolManager,
} from '../src/core/ai/studioAiClient';
import { DirectAiClient, cleanJsonModelResponseText, parseStructuredJsonText } from '../src/core/ai/DirectAiClient';
import { resolveApprovedCanonContext, resolveScreenplaySceneContext } from '../src/core/canonContext';
import { formatShotThreeBoxes } from '../src/core/shotPromptFormatter';
import { PROCESS_02_STAGES, runCinematicProductionPipeline, runSingleChapterPipeline } from '../src/core/autoPipeline';
import type { AutomatedPipelineOptions, AutomatedPipelineResult } from '../src/core/autoPipeline';
import type { NovelProject } from '../src/core/types';
import { approveSingleChapterTransaction } from '../src/core/chapterGenerationEngine';
import type { StudioByokContext } from '../src/core/ai/studioAiSession';
import type { PublicApiKeyMetadata } from '../src/core/apiManager';
import type { StoryIdeaItem, StoryInputForm } from '../src/core/types';
import { setCachedVaultKeysForUser } from '../src/core/ai/activeSelectionStore';

const RUNNER_OWNER_UID = 'freemodel-e2e-runner';

export const FREEMODEL_E2E_SMOKE_TARGET_CHAPTERS = 2;

export function applyFreeModelE2ESmokeBounds<T extends { story_input: { target_chapters: number } }>(project: T): T {
  project.story_input.target_chapters = FREEMODEL_E2E_SMOKE_TARGET_CHAPTERS;
  return project;
}
let seededCustomKey: PublicApiKeyMetadata | null = null;
let activeFreeModelSecret = ''; 

export function redactFreeModelSecret(value: string): string {
  return activeFreeModelSecret ? value.replaceAll(activeFreeModelSecret, '[REDACTED]') : value;
}

export type ChapterContinuityFinding = {
  conflictId: string;
  severity: string;
  category: string;
  rule: string | null;
  message: string;
  repairInstruction: string;
  affectedEntityIds: Record<string, string[]>;
  resolved: boolean;
};

export type FreeModelRequestDiagnostic = {
  timestamp: string; runId: string; commitSha: string; model: string; mode: string;
  stageName: string; attemptIndex: number; promptChars: number;
  maxTokens: number | null; maxTokensStatus: 'sent' | 'omitted';
  httpStatus: number | null; latencyMs: number; finishReason: string | null;
  inputTokens: number | null; outputTokens: number | null; totalTokens: number | null;
  responsePreview: string; error: string | null; abortOrTimeout: string | null;
  retryTrigger: string;
};
export type FreeModelRunSummary = {
  runNumber: number | null; runId: string; timestamp: string; commitSha: string;
  model: string; mode: string; status: 'success' | 'failed'; failedStage: string | null;
  totalRequests: number; totalInputTokens: number; totalOutputTokens: number;
  durationMs: number; exactError: string | null;
};
export function sanitizeFreeModelDiagnosticText(value: string, secret = activeFreeModelSecret): string {
  return (secret ? value.replaceAll(secret, '[REDACTED]') : value)
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:fm_[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{12,})\b/g, '[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|secret|authorization)\s*[:=]\s*)["']?[^\s,"'}]+/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/)[^/@\s]+:[^/@\s]+@/gi, '$1[REDACTED]@');
}
function textContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((part) => {
    const item = asRecord(part);
    return typeof item?.text === 'string' ? item.text : '';
  }).join('');
  return '';
}
function extractDiagnosticResponsePreview(value: string): string {
  const snippets: string[] = [];
  for (const line of value.split(/\r?\n/)) {
    const raw = line.startsWith('data:') ? line.slice(5).trim() : line.trim();
    if (!raw || raw === '[DONE]') continue;
    try {
      const event = JSON.parse(raw) as Record<string, unknown>;
      const choices = Array.isArray(event.choices) ? event.choices.map(asRecord).filter(Boolean) : [];
      for (const choice of choices) {
        const message = asRecord(choice?.message), delta = asRecord(choice?.delta);
        const content = textContent(message?.content ?? delta?.content);
        if (content) snippets.push(content);
      }
      if (typeof event.error === 'string') snippets.push(event.error);
      if (typeof event.message === 'string') snippets.push(event.message);
      else if (event.error && typeof event.error === 'object') {
        const message = asRecord(event.error)?.message;
        if (typeof message === 'string') snippets.push(message);
      }
    } catch { if (!line.startsWith('data:')) snippets.push(raw); }
  }
  return snippets.join('').slice(0, 500);
}
export function buildFreeModelRequestAttemptKey(requestBody: string, stageName: string, model: string): string {
  let body: Record<string, unknown> = {};
  try { body = asRecord(JSON.parse(requestBody)) ?? {}; } catch { return stageName + ':' + model + ':unparsed'; }
  const messages = Array.isArray(body.messages) ? body.messages.map(asRecord).filter(Boolean) : [];
  const system = [body.systemInstruction, ...messages.filter((m) => m?.role === 'system').map((m) => m?.content)].map(textContent).join('\n');
  const user = [body.prompt, ...messages.filter((m) => m?.role === 'user').map((m) => m?.content)].map(textContent).join('\n');
  const normalized = system.replace(/\[STRICT JSON REPAIR:[\s\S]*?\]/g, '[JSON_REPAIR]') + '\n' + user
    .replace(/\[STRICT JSON REPAIR:[\s\S]*?\]/g, '')
    .replace(/\[STRICT JSON REPAIR:[\s\S]*?\]/g, '')
    .replace(/CANON REPAIR FEEDBACK \(when supplied,[\s\S]*?\):[\s\S]*?(?=\n\nVISUAL STYLE DIRECTION)/g, 'CANON REPAIR FEEDBACK [REPAIR_INPUT]');
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) hash = Math.imul(hash ^ normalized.charCodeAt(i), 16777619);
  return stageName + ':' + model + ':' + (hash >>> 0).toString(16);
}

function detectFreeModelRetryTrigger(requestBody: string, attemptIndex: number): string {
  if (attemptIndex <= 1) return 'Initial provider dispatch';
  let body: Record<string, unknown> = {};
  try { body = asRecord(JSON.parse(requestBody)) ?? {}; } catch { return 'Repeated dispatch; request body unavailable for retry classification.'; }
  const messages = Array.isArray(body.messages) ? body.messages.map(asRecord).filter(Boolean) : [];
  const system = [body.systemInstruction, ...messages.filter((m) => m?.role === 'system').map((m) => m?.content)].map(textContent).join('\n');
  const user = [body.prompt, ...messages.filter((m) => m?.role === 'user').map((m) => m?.content)].map(textContent).join('\n');
  if (/\[STRICT JSON REPAIR:/i.test(`${system}\n${user}`)) return 'DirectAiClient structured-JSON repair retry after invalid or empty JSON response.';
  if (/CANON REPAIR FEEDBACK \(when supplied/i.test(user) &&
      !/CANON REPAIR FEEDBACK \(when supplied[^\n]*\nNone\. Generate a canon-consistent first draft\./i.test(user)) {
    return 'Blueprint canon-repair retry; validation feedback was included in the follow-up prompt.';
  }
  return 'Repeated provider dispatch; no JSON/canon repair marker found, so caller-level retry reason is not identifiable from the outbound request.';
}

export function buildFreeModelRequestDiagnostic(input: {
  timestamp?: string; runId?: string; commitSha?: string; model: string; mode: string;
  stageName: string; attemptIndex: number; requestBody?: string; httpStatus?: number | null;
  latencyMs: number; responseText?: string; error?: string | null; abortOrTimeout?: string | null; retryTrigger?: string;
}): FreeModelRequestDiagnostic {
  let body: Record<string, unknown> = {};
  try { body = asRecord(JSON.parse(input.requestBody ?? '{}')) ?? {}; } catch { /* Non-JSON request body. */ }
  const messages = Array.isArray(body.messages) ? body.messages.map(asRecord).filter(Boolean) : [];
  const systemText = [body.systemInstruction, ...messages.filter((m) => m?.role === 'system').map((m) => m?.content)].map(textContent).join('');
  const userText = [body.prompt, ...messages.filter((m) => m?.role === 'user').map((m) => m?.content)].map(textContent).join('');
  const usage = usageFromText(input.responseText ?? '');
  const maxTokensValue = body.max_tokens ?? body.max_completion_tokens;
  const rawError = input.error ?? '';
  const abortOrTimeout = input.abortOrTimeout ?? (/abort|cancel|timed?\s*out|timeout/i.test(rawError) ? rawError : null);
  return {
    timestamp: input.timestamp ?? new Date().toISOString(),
    runId: input.runId ?? process.env.GITHUB_RUN_ID ?? 'local',
    commitSha: input.commitSha ?? process.env.GITHUB_SHA ?? 'unknown',
    model: input.model, mode: input.mode, stageName: input.stageName,
    attemptIndex: input.attemptIndex, promptChars: systemText.length + userText.length,
    maxTokens: typeof maxTokensValue === 'number' ? maxTokensValue : null,
    maxTokensStatus: typeof maxTokensValue === 'number' ? 'sent' : 'omitted',
    httpStatus: input.httpStatus ?? null, latencyMs: input.latencyMs,
    finishReason: finishReasonFromText(input.responseText ?? ''),
    inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, totalTokens: usage.totalTokens,
    responsePreview: sanitizeFreeModelDiagnosticText(extractDiagnosticResponsePreview(input.responseText ?? '').slice(0, 500)),
    error: rawError ? sanitizeFreeModelDiagnosticText(rawError) : null,
    abortOrTimeout: abortOrTimeout ? sanitizeFreeModelDiagnosticText(abortOrTimeout) : null,
    retryTrigger: input.retryTrigger ?? detectFreeModelRetryTrigger(input.requestBody ?? '', input.attemptIndex),
  };
}
export function formatFreeModelRequestLogLine(diagnostic: FreeModelRequestDiagnostic): string {
  return JSON.stringify(diagnostic);
}
export function buildFreeModelRunSummary(input: {
  runNumber?: number | null; runId?: string; timestamp?: string; commitSha?: string;
  model: string; mode: string; status: 'success' | 'failed'; stages: StageRecord[];
  requestDiagnostics: FreeModelRequestDiagnostic[]; durationMs: number; exactError?: string | null;
}): FreeModelRunSummary {
  const sum = (key: 'inputTokens' | 'outputTokens') => input.requestDiagnostics.reduce((total, item) => total + (item[key] ?? 0), 0);
  return {
    runNumber: input.runNumber ?? (process.env.GITHUB_RUN_NUMBER ? Number(process.env.GITHUB_RUN_NUMBER) : null),
    runId: input.runId ?? process.env.GITHUB_RUN_ID ?? 'local',
    timestamp: input.timestamp ?? new Date().toISOString(),
    commitSha: input.commitSha ?? process.env.GITHUB_SHA ?? 'unknown',
    model: input.model, mode: input.mode, status: input.status,
    failedStage: input.stages.find((stage) => stage.status === 'failed')?.name ?? null,
    totalRequests: input.requestDiagnostics.length,
    totalInputTokens: sum('inputTokens'), totalOutputTokens: sum('outputTokens'),
    durationMs: input.durationMs,
    exactError: input.exactError ? sanitizeFreeModelDiagnosticText(input.exactError) : null,
  };
}
export function formatFreeModelHistoryMarkdownRow(summary: FreeModelRunSummary): string {
  const cell = (value: unknown) => String(value ?? '—').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
  return `| ${cell(summary.runNumber)} | ${cell(summary.runId)} | ${cell(summary.timestamp)} | ${cell(summary.commitSha)} | ${cell(summary.model)} | ${cell(summary.mode)} | ${cell(summary.status)} | ${cell(summary.failedStage)} | ${summary.totalRequests} | ${summary.totalInputTokens} | ${summary.totalOutputTokens} | ${summary.durationMs} | ${cell(summary.exactError)} |`;
}

function sanitizeDiagnosticText(value: string): string {
  return redactFreeModelSecret(value)
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:fm_[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9]{12,})\b/g, '[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|secret)\s*[:=]\s*)["']?[^\s,"'}]+/gi, '$1[REDACTED]');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function collectAffectedEntityIds(issue: Record<string, unknown>, project: Record<string, unknown>): Record<string, string[]> {
  const buckets: Record<string, Set<string>> = {
    characterIds: new Set(), locationIds: new Set(), eventIds: new Set(),
    ruleIds: new Set(), objectIds: new Set(), threadIds: new Set(),
    chapterIds: new Set(), partIds: new Set(), entityIds: new Set(),
  };
  const add = (key: string, value: unknown) => {
    const normalized = key.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
    const bucketKey = normalized.includes('character') ? 'characterIds'
      : normalized.includes('location') ? 'locationIds'
      : normalized.includes('event') ? 'eventIds'
      : normalized.includes('rule') ? 'ruleIds'
      : normalized.includes('object') || normalized.includes('prop') ? 'objectIds'
      : normalized.includes('thread') ? 'threadIds'
      : normalized.includes('chapter') ? 'chapterIds'
      : normalized.includes('part') ? 'partIds'
      : normalized.includes('entity') || normalized.includes('violated') || normalized.includes('affected') ? 'entityIds'
      : null;
    if (!bucketKey || !/(?:^|_)(?:[a-z]+_)*ids?$/.test(normalized)) return;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (typeof item === 'string' && item.trim()) buckets[bucketKey].add(sanitizeDiagnosticText(item.trim()));
    }
  };
  const visit = (value: unknown, key: string, depth: number) => {
    if (depth > 8) return;
    add(key, value);
    const record = asRecord(value);
    if (record) for (const [childKey, child] of Object.entries(record)) visit(child, childKey, depth + 1);
    else if (Array.isArray(value)) for (const child of value) visit(child, key, depth + 1);
  };
  for (const [key, value] of Object.entries(issue)) visit(value, key, 0);

  // The continuity engine's current issue schema stores entity references in conflict IDs
  // for several deterministic rules; correlate those IDs against the draft's known canon
  // and proposal records without guessing or parsing arbitrary prose.
  const issueText = [issue.issue_id, issue.description, issue.message, issue.suggested_fix, issue.repair_instruction]
    .filter((value): value is string => typeof value === 'string').join(' ');
  const candidates: Array<{ key: string; id: string }> = [];
  const scanCandidates = (value: unknown, key: string, depth: number) => {
    if (depth > 8) return;
    const normalized = key.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
    const kind = normalized.includes('character') ? 'characterIds'
      : normalized.includes('location') ? 'locationIds'
      : normalized.includes('event') ? 'eventIds'
      : normalized.includes('rule') ? 'ruleIds'
      : normalized.includes('object') || normalized.includes('prop') ? 'objectIds'
      : normalized.includes('thread') ? 'threadIds'
      : normalized.includes('chapter') ? 'chapterIds'
      : normalized.includes('part') ? 'partIds'
      : null;
    if (kind && /(?:^|_)(?:[a-z]+_)*ids?$/.test(normalized)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (typeof item === 'string' && item.trim()) candidates.push({ key: kind, id: item.trim() });
      }
    }
    const record = asRecord(value);
    if (record) for (const [childKey, child] of Object.entries(record)) scanCandidates(child, childKey, depth + 1);
    else if (Array.isArray(value)) for (const child of value) scanCandidates(child, key, depth + 1);
  };
  scanCandidates(project, '', 0);
  for (const candidate of candidates) {
    if (candidate.id.length >= 3 && issueText.includes(candidate.id)) {
      buckets[candidate.key].add(sanitizeDiagnosticText(candidate.id));
    }
  }
  return Object.fromEntries(Object.entries(buckets)
    .map(([key, values]) => [key, [...values].sort()])
    .filter(([, values]) => (values as string[]).length > 0)) as Record<string, string[]>;
}

export function extractChapterContinuityFindings(projectValue: unknown, chapterId: string): ChapterContinuityFinding[] {
  const project = asRecord(projectValue);
  if (!project) return [];
  const chapters = Array.isArray(project.chapters) ? project.chapters : [];
  const chapter = chapters.map(asRecord).find((item) => item?.chapter_id === chapterId);
  if (!chapter) return [];
  const reports: unknown[] = [];
  const versions = Array.isArray(chapter.versions) ? chapter.versions : [];
  const latestVersion = asRecord(versions[versions.length - 1]);
  if (latestVersion?.continuity_report) reports.push(latestVersion.continuity_report);
  const parts = Array.isArray(chapter.parts) ? chapter.parts : [];
  for (const partValue of parts) {
    const part = asRecord(partValue);
    if (part?.continuity_report) reports.push(part.continuity_report);
    const partVersions = Array.isArray(part?.versions) ? part.versions : [];
    const latestPartVersion = asRecord(partVersions[partVersions.length - 1]);
    if (latestPartVersion?.continuity_report) reports.push(latestPartVersion.continuity_report);
  }
  const findings = new Map<string, ChapterContinuityFinding>();
  for (const reportValue of reports) {
    const report = asRecord(reportValue);
    const issues = Array.isArray(report?.issues) ? report.issues : [];
    for (const issueValue of issues) {
      const issue = asRecord(issueValue);
      if (!issue || typeof issue.severity !== 'string' || issue.severity.toUpperCase() !== 'CRITICAL' || issue.resolved === true) continue;
      const conflictId = typeof issue.issue_id === 'string' ? issue.issue_id : 'UNKNOWN_CONFLICT';
      const finding: ChapterContinuityFinding = {
        conflictId: sanitizeDiagnosticText(conflictId),
        severity: sanitizeDiagnosticText(issue.severity),
        category: sanitizeDiagnosticText(typeof issue.category === 'string' ? issue.category : 'unspecified'),
        rule: sanitizeDiagnosticText(typeof issue.rule === 'string' ? issue.rule : typeof issue.rule_id === 'string' ? issue.rule_id : ''),
        message: sanitizeDiagnosticText(typeof issue.description === 'string' ? issue.description : typeof issue.message === 'string' ? issue.message : 'No continuity message supplied.'),
        repairInstruction: sanitizeDiagnosticText(typeof issue.suggested_fix === 'string' ? issue.suggested_fix : typeof issue.repair_instruction === 'string' ? issue.repair_instruction : ''),
        affectedEntityIds: collectAffectedEntityIds(issue, project),
        resolved: false,
      };
      findings.set(finding.conflictId, finding);
    }
  }
  return [...findings.values()];
}

export function buildChapterContinuityFailureSummary(findings: ChapterContinuityFinding[]): string {
  if (!findings.length) return '';
  return findings.map((item) =>
    `- [${item.severity}] ${item.conflictId} (${item.category}${item.rule ? ` / ${item.rule}` : ''}): ${item.message} Repair: ${item.repairInstruction || 'No repair instruction supplied.'} Affected IDs: ${JSON.stringify(item.affectedEntityIds)}`
  ).join('\n');
}

function redactOutputSecrets<T>(value: T): T {
  if (typeof value === 'string') return redactFreeModelSecret(value) as T;
  if (Array.isArray(value)) return value.map((item) => redactOutputSecrets(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactOutputSecrets(item)])) as T;
  }
  return value;
}

export function seedFreeModelCustomProvider(apiKeyInput: string, baseUrlInput: string | undefined, modelIdInput: string): PublicApiKeyMetadata {
  const apiKey = apiKeyInput.trim();
  if (!apiKey) throw new Error('FREEMODEL_API_KEY repository secret is required and must not be empty.');
  activeFreeModelSecret = apiKey;
  const baseUrl = (baseUrlInput?.trim() || 'https://freemodel.in/v1').replace(/\/+$/, '');
  if (!/^https:\/\/freemodel\.in\/v1$/i.test(baseUrl)) {
    throw new Error('FREEMODEL_BASE_URL must be the HTTPS FreeModel API base URL ending in /v1.');
  }
  const modelId = modelIdInput.trim() || 'gpt-6.2-astra';
  const timestamp = new Date().toISOString();
  const metadata: PublicApiKeyMetadata = {
    keyId: 'freemodel-e2e-ephemeral', userId: RUNNER_OWNER_UID, provider: 'Custom',
    maskedApiKey: '••••••••', label: 'FreeModel E2E', keyName: 'FreeModel E2E',
    providerLabel: `FreeModel (${modelId})`, apiBaseUrl: baseUrl, createdAt: timestamp, updatedAt: timestamp,
    lastTestedAt: null, connectionStatus: 'untested',
  };
  // Raw credentials remain ephemeral and are never stored in API Manager metadata.
  setCachedVaultKeysForUser(RUNNER_OWNER_UID, [metadata]);
  seededCustomKey = metadata;
  return metadata;
}

type Usage = { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null };
type StageRecord = {
  name: string;
  status: 'running' | 'success' | 'failed';
  latencyMs: number;
  httpStatus: number | null;
  tokenUsage: Usage;
  requests: number;
  finishReasons: string[];
  validation: string;
  error?: string;
};
type RequestCapture = { status: number; stageName: string; usagePromise: Promise<Usage>; finishReasonPromise: Promise<string | null> };
const requestDiagnostics: FreeModelRequestDiagnostic[] = [];
const pendingRequestLogs: Promise<void>[] = [];
const requestAttemptCounters = new Map<string, number>();
let activeE2EModel = 'unknown';
let activeE2EMode = 'unknown';
let e2eRunStartedAt = 0;
const ZERO_USAGE: Usage = { inputTokens: null, outputTokens: null, totalTokens: null };
const stages: StageRecord[] = [];
const captures: RequestCapture[] = [];
let activeE2EStageName = '';
let activeE2ERequestBudget: E2ERequestBudgetGuard;

export const MAX_CONSECUTIVE_IDENTICAL_FAILURES = 3;
export const DEFAULT_MAX_E2E_LLM_CALLS = 45;
export const DEFAULT_MAX_E2E_STAGE_CALLS = 15;

export type E2ERequestBudgetLimits = {
  maxTotalCalls: number;
  maxStageCalls: number;
  maxConsecutiveIdenticalFailures: number;
};

export function resolveE2ERequestBudgetLimits(
  env: NodeJS.ProcessEnv = process.env
): E2ERequestBudgetLimits {
  const readLimit = (name: string, fallback: number): number => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new Error(`${name} must be a positive safe integer; received an invalid value.`);
    }
    return parsed;
  };
  return {
    maxTotalCalls: readLimit('MAX_E2E_LLM_CALLS', DEFAULT_MAX_E2E_LLM_CALLS),
    maxStageCalls: readLimit('MAX_E2E_STAGE_CALLS', DEFAULT_MAX_E2E_STAGE_CALLS),
    maxConsecutiveIdenticalFailures: MAX_CONSECUTIVE_IDENTICAL_FAILURES,
  };
}

export class E2ERequestBudgetGuard {
  readonly limits: E2ERequestBudgetLimits;
  private totalRequests = 0;
  private readonly stageRequests = new Map<string, number>();
  private lastFailureSignature: string | null = null;
  private consecutiveIdenticalFailures = 0;

  constructor(limits: E2ERequestBudgetLimits = resolveE2ERequestBudgetLimits()) {
    this.limits = { ...limits };
  }

  beforeDispatch(stage: string): void {
    const stageCount = this.stageRequests.get(stage) ?? 0;
    if (this.consecutiveIdenticalFailures >= this.limits.maxConsecutiveIdenticalFailures) {
      throw new Error(
        `E2E request budget blocked dispatch: circuit breaker reached ${this.consecutiveIdenticalFailures} consecutive identical failures (limit ${this.limits.maxConsecutiveIdenticalFailures}); stage=${stage}, total=${this.totalRequests}.`
      );
    }
    if (this.totalRequests >= this.limits.maxTotalCalls) {
      throw new Error(
        `E2E request budget exhausted: total LLM request limit ${this.limits.maxTotalCalls} reached before dispatch; stage=${stage}, actual=${this.totalRequests}.`
      );
    }
    if (stageCount >= this.limits.maxStageCalls) {
      throw new Error(
        `E2E request budget exhausted: stage "${stage}" request limit ${this.limits.maxStageCalls} reached before dispatch; stageActual=${stageCount}, totalActual=${this.totalRequests}.`
      );
    }
    this.totalRequests += 1;
    this.stageRequests.set(stage, stageCount + 1);
  }

  recordSuccess(): void {
    this.lastFailureSignature = null;
    this.consecutiveIdenticalFailures = 0;
  }

  recordFailure(signature: string): void {
    if (signature === this.lastFailureSignature) this.consecutiveIdenticalFailures += 1;
    else {
      this.lastFailureSignature = signature;
      this.consecutiveIdenticalFailures = 1;
    }
  }

  summary(): {
    limits: E2ERequestBudgetLimits;
    totalActualRequests: number;
    perStageRequests: Record<string, number>;
    consecutiveIdenticalFailures: number;
  } {
    return {
      limits: { ...this.limits },
      totalActualRequests: this.totalRequests,
      perStageRequests: Object.fromEntries([...this.stageRequests.entries()].sort(([a], [b]) => a.localeCompare(b))),
      consecutiveIdenticalFailures: this.consecutiveIdenticalFailures,
    };
  }
}

activeE2ERequestBudget = new E2ERequestBudgetGuard();

function requestIdentity(input: RequestInfo | URL, init?: RequestInit): string {
  const rawUrl = input instanceof Request ? input.url : String(input);
  let path = '[invalid-url]';
  try { path = new URL(rawUrl, 'https://e2e.invalid').pathname; } catch { /* Keep a sanitized fallback. */ }
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  return `${method} ${path}`;
}

export function createBudgetedFetch(
  baseFetch: typeof fetch,
  guard: E2ERequestBudgetGuard,
  getStageName: () => string
): typeof fetch {
  return async (input, init) => {
    const stage = getStageName() || 'Unassigned';
    const identity = requestIdentity(input, init);
    guard.beforeDispatch(stage);
    try {
      const response = await baseFetch(input, init);
      if (response.status >= 200 && response.status < 300) guard.recordSuccess();
      else guard.recordFailure(`${identity} HTTP ${response.status}`);
      return response;
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      const message = sanitizeDiagnosticText(error instanceof Error ? error.message : String(error));
      guard.recordFailure(`${identity} NETWORK ${name}: ${message}`);
      throw error;
    }
  };
}

export function stripThinkTags(value: string): string {
  return value.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export function parseSmokeJson<T>(value: string): T {
  return parseStructuredJsonText<T>(cleanJsonModelResponseText(stripThinkTags(value)), 'Custom');
}

function stripThinkFragment(value: string, state: { inside: boolean }): string {
  const tags = /<\/?think>/gi;
  let output = '';
  let cursor = 0;
  for (const match of value.matchAll(tags)) {
    if (!state.inside) output += value.slice(cursor, match.index);
    state.inside = match[0].toLowerCase() === '<think>';
    cursor = (match.index ?? 0) + match[0].length;
  }
  if (!state.inside) output += value.slice(cursor);
  return output;
}

function stripThinkFromEvent(line: string, state: { inside: boolean }): string {
  if (!line.startsWith('data:')) return line;
  const payload = line.slice(5).trim();
  if (!payload || payload === '[DONE]') return line;
  try {
    const event = JSON.parse(payload) as {
      choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown } }>;
    };
    for (const choice of event.choices ?? []) {
      for (const holder of [choice.delta, choice.message]) {
        if (typeof holder?.content === 'string') {
          holder.content = stripThinkFragment(holder.content, state);
        }
      }
    }
    return `data: ${JSON.stringify(event)}`;
  } catch {
    return line;
  }
}

function usageFromText(text: string): Usage {
  let usage: Usage = ZERO_USAGE;
  const candidates = text.split(/\r?\n/).flatMap((line) => {
    const raw = line.startsWith('data:') ? line.slice(5).trim() : line.trim();
    if (!raw || raw === '[DONE]') return [];
    try { return [JSON.parse(raw) as Record<string, unknown>]; } catch { return []; }
  });
  for (const item of candidates) {
    const raw = (item.usage ?? item) as Record<string, unknown>;
    const prompt = Number(raw.prompt_tokens ?? raw.input_tokens);
    const completion = Number(raw.completion_tokens ?? raw.output_tokens);
    const total = Number(raw.total_tokens);
    if (Number.isFinite(prompt) || Number.isFinite(completion) || Number.isFinite(total)) {
      usage = {
        inputTokens: Number.isFinite(prompt) ? prompt : null,
        outputTokens: Number.isFinite(completion) ? completion : null,
        totalTokens: Number.isFinite(total) ? total : null,
      };
    }
  }
  return usage;
}

function finishReasonFromText(text: string): string | null {
  let finishReason: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const raw = line.startsWith('data:') ? line.slice(5).trim() : line.trim();
    if (!raw || raw === '[DONE]') continue;
    try {
      const event = JSON.parse(raw) as { choices?: Array<{ finish_reason?: unknown }> };
      const candidate = event.choices?.[0]?.finish_reason;
      if (typeof candidate === 'string' && candidate.trim()) finishReason = candidate.trim();
    } catch { /* Ignore non-JSON transport lines; response content is never copied to diagnostics. */ }
  }
  return finishReason;
}

function instrumentedFetch(baseFetch: typeof fetch): typeof fetch {
  const budgetedFetch = createBudgetedFetch(baseFetch, activeE2ERequestBudget, () => activeE2EStageName);
  return async (input, init) => {
    const stageName = activeE2EStageName || 'Unassigned';
    const startedAt = Date.now();
    const requestBody = typeof init?.body === 'string' ? init.body : '';
    const attemptKey = buildFreeModelRequestAttemptKey(requestBody, stageName, activeE2EModel);
    const attemptIndex = (requestAttemptCounters.get(attemptKey) ?? 0) + 1;
    requestAttemptCounters.set(attemptKey, attemptIndex);
    let response: Response;
    try {
      response = await budgetedFetch(input, init);
    } catch (error) {
      const diagnostic = buildFreeModelRequestDiagnostic({
        model: activeE2EModel, mode: activeE2EMode, stageName, attemptIndex,
        requestBody, latencyMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
        abortOrTimeout: init?.signal?.aborted
          ? (init.signal.reason instanceof Error ? init.signal.reason.message : String(init.signal.reason ?? 'Request aborted'))
          : null,
      });
      requestDiagnostics.push(diagnostic);
      pendingRequestLogs.push(appendFile('request-log.jsonl', `${formatFreeModelRequestLogLine(diagnostic)}\n`, 'utf8'));
      throw error;
    }
    const bodyCopy = response.clone();
    const responseTextPromise = bodyCopy.text();
    const usagePromise = responseTextPromise.then(usageFromText).catch(() => ZERO_USAGE);
    const finishReasonPromise = responseTextPromise.then(finishReasonFromText).catch(() => null);
    captures.push({ status: response.status, stageName, usagePromise, finishReasonPromise });
    const diagnosticPromise = responseTextPromise.then(async (responseText) => {
      const diagnostic = buildFreeModelRequestDiagnostic({
        model: activeE2EModel, mode: activeE2EMode, stageName, attemptIndex, requestBody,
        httpStatus: response.status, latencyMs: Date.now() - startedAt, responseText,
        error: response.ok ? null : extractDiagnosticResponsePreview(responseText) || `HTTP ${response.status}`,
      });
      requestDiagnostics.push(diagnostic);
      await appendFile('request-log.jsonl', `${JSON.stringify(diagnostic)}\n`, 'utf8');
    }).catch(async (error) => {
      const diagnostic = buildFreeModelRequestDiagnostic({
        model: activeE2EModel, mode: activeE2EMode, stageName, attemptIndex, requestBody,
        httpStatus: response.status, latencyMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
        abortOrTimeout: init?.signal?.aborted
          ? (init.signal.reason instanceof Error ? init.signal.reason.message : String(init.signal.reason ?? 'Request aborted'))
          : null,
      });
      requestDiagnostics.push(diagnostic);
      await appendFile('request-log.jsonl', `${JSON.stringify(diagnostic)}\n`, 'utf8');
    });
    pendingRequestLogs.push(diagnosticPromise);
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.body || !contentType.includes('text/event-stream')) return response;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    const state = { inside: false };
    let buffer = '';
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await reader.read();
        if (next.done) {
          buffer += decoder.decode();
          if (buffer) controller.enqueue(encoder.encode(stripThinkFromEvent(buffer, state)));
          controller.close();
          return;
        }
        buffer += decoder.decode(next.value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) controller.enqueue(encoder.encode(`${stripThinkFromEvent(line, state)}\n`));
      },
      cancel(reason) { return reader.cancel(reason); },
    });
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  };
}

function aggregateUsage(items: Usage[]): Usage {
  const sum = (key: keyof Usage) => {
    const values = items.map((item) => item[key]).filter((v): v is number => typeof v === 'number');
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  return { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), totalTokens: sum('totalTokens') };
}

function preview(value: string, limit = 900): string {
  const clean = value.trim();
  return clean.length > limit ? `${clean.slice(0, limit)}…` : clean;
}

export const FREEMODEL_E2E_STAGE_TIMEOUT_MS = 180_000;

export const FREEMODEL_E2E_MODES = [
  'generate_ideas_novel',
  'generate_ideas_direct_video',
  'ai_novel_creation_novel',
  'ai_novel_creation_direct_video',
  'story_input_novel',
  'story_input_direct_video',
] as const;

export type FreeModelE2EMode = (typeof FREEMODEL_E2E_MODES)[number];

/** Runs the novel-prose and chapter-approval transaction only for Novel production. */
export async function runNovelChapterApprovalForMode<TDraft, TApproved>(
  productionMode: 'novel' | 'direct_video',
  generateChapter: () => Promise<TDraft>,
  approveChapter: (draft: TDraft) => Promise<TApproved> | TApproved
): Promise<TApproved | null> {
  if (productionMode !== 'novel') return null;
  const draft = await generateChapter();
  return approveChapter(draft);
}

export function resolveFreeModelE2EMode(value: string | undefined): {
  mode: FreeModelE2EMode;
  storyCreationMode: 'generate_ideas' | 'ai_novel_creation';
  productionMode: 'novel' | 'direct_video';
} {
  const normalized = value?.trim().toLowerCase();
  const aliases: Record<string, FreeModelE2EMode> = {
    direct_video: 'generate_ideas_direct_video',
    novel: 'generate_ideas_novel',
  };
  const mode = FREEMODEL_E2E_MODES.includes(normalized as FreeModelE2EMode)
    ? normalized as FreeModelE2EMode
    : aliases[normalized ?? ''];
  if (!mode) {
    throw new Error(`Unsupported FreeModel E2E mode "${value ?? ''}". Choose one of: ${FREEMODEL_E2E_MODES.join(', ')}.`);
  }
  return {
    mode,
    storyCreationMode: mode.startsWith('ai_novel_creation_') || mode === 'story_input_novel' ? 'ai_novel_creation' : 'generate_ideas',
    productionMode: mode.endsWith('_novel') ? 'novel' : 'direct_video',
  };
}
 
export function buildRawStoryInput(base: StoryInputForm, rawInput: string): StoryInputForm {
  const premise = rawInput.trim();
  if (!premise) throw new Error('INPUT_STORY_INPUT is required for story_input_novel or story_input_direct_video mode.');
  return { ...base, raw_idea: premise };
}

export async function runGenerateIdeaStageForMode<T>(
  mode: FreeModelE2EMode,
  generateIdea: () => Promise<T>
): Promise<T | null> {
  if (mode === 'story_input_novel' || mode === 'story_input_direct_video') return null;
  return generateIdea();
}



export function buildGenerateIdeaHint(genreInput: string, ideaPromptInput: string): string {
  const genre = genreInput.trim() || 'Romance / Drama';
  const ideaPrompt = ideaPromptInput.trim();
  return ideaPrompt
    ? `Selected genre: ${genre}\nSeed topic: ${ideaPrompt}`
    : `Generate one fresh, original story idea in the selected genre: ${genre}. Do not reuse a prewritten premise.`;
}

export function buildStoryInputFromIdea(idea: StoryIdeaItem): Partial<StoryInputForm> {
  return {
    raw_idea: idea.core_premise,
    creative_direction: [idea.unique_hook, idea.short_synopsis, idea.cinematic_appeal].filter(Boolean).join('\n\n'),
    title: idea.title,
    genre: idea.genre,
    setting_and_era: idea.setting_and_era,
    theme: idea.main_theme,
    main_characters: idea.main_character_concept,
    central_conflict: idea.central_conflict,
    planned_ending: idea.planned_ending,
  };
}

async function runStage<T>(
  name: string,
  timeoutMs: number,
  task: (signal: AbortSignal) => Promise<{ value: T; validation: string }>
): Promise<T> {
  const start = Date.now();
  const firstCapture = captures.length;
  const firstStageRequestCount = activeE2ERequestBudget.summary().perStageRequests[name] ?? 0;
  const record: StageRecord = {
    name, status: 'running', latencyMs: 0, httpStatus: null,
    tokenUsage: ZERO_USAGE, requests: 0, finishReasons: [], validation: 'Pending',
  };
  stages.push(record);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`${name} exceeded ${timeoutMs}ms`)), timeoutMs);
  activeE2EStageName = name;
  try {
    const result = await task(controller.signal);
    record.status = 'success';
    record.validation = result.validation;
    return result.value;
  } catch (error) {
    record.status = 'failed';
    record.error = redactFreeModelSecret(error instanceof Error ? error.message : String(error));
    record.validation = 'FAIL';
    throw error;
  } finally {
    clearTimeout(timer);
    activeE2EStageName = '';
    const stageCaptures = captures.slice(firstCapture);
    record.latencyMs = Date.now() - start;
    record.requests = (activeE2ERequestBudget.summary().perStageRequests[name] ?? 0) - firstStageRequestCount;
    record.httpStatus = stageCaptures.length
      ? stageCaptures.every((item) => item.status >= 200 && item.status < 300)
        ? stageCaptures[stageCaptures.length - 1].status
        : stageCaptures.find((item) => item.status < 200 || item.status >= 300)?.status ?? null
      : null;
    record.tokenUsage = aggregateUsage(await Promise.all(stageCaptures.map((item) => item.usagePromise)));
    record.finishReasons = [...new Set((await Promise.all(stageCaptures.map((item) => item.finishReasonPromise))).filter((reason): reason is string => Boolean(reason)))];
  }
}

function createAiRuntime(apiKey: string, baseUrl: string, modelId: string, signal: AbortSignal) {
  const runtimeFetch = instrumentedFetch(fetch);
  const runtime = {
    transportMode: 'direct_fetch' as const,
    ephemeralApiKey: apiKey,
    apiBaseUrl: baseUrl,
    fetchImpl: runtimeFetch,
  };
  const byok: StudioByokContext = {
    keyId: seededCustomKey?.keyId ?? 'freemodel-e2e-ephemeral',
    keyName: 'FreeModel E2E',
    ownerUid: RUNNER_OWNER_UID,
    providerId: 'Custom',
    modelId,
    apiBaseUrl: baseUrl,
    poolKeys: seededCustomKey ? [seededCustomKey] : [],
    signal,
    publishToGlobalStore: false,
  };
  byok.poolManager = createStudioPoolManager(byok, runtime);
  return { client: new DirectAiClient(runtime), runtime, byok };
}


export function assertCanonicalProcess02Completed(
  result: Pick<AutomatedPipelineResult, 'completed' | 'project' | 'blockedReason'>
): void {
  const run = result.project.process_architecture?.process_02_run;
  const runStages = run?.stages ?? [];
  const completedIds = new Set(
    runStages.filter((stage) => stage.status === 'completed').map((stage) => stage.stage_id)
  );
  const missing = PROCESS_02_STAGES.filter((stage) => !completedIds.has(stage.stage_id));
  if (!result.completed || run?.status !== 'COMPLETED' || missing.length > 0) {
    const labels = missing.map((stage) => `Stage ${stage.stage_number} ${stage.label}`);
    const failedStageDetails = runStages
      .filter((stage) => stage.status === 'failed' || stage.status === 'blocked')
      .map((stage) => {
        const definition = PROCESS_02_STAGES.find((item) => item.stage_id === stage.stage_id);
        return `Stage ${definition?.stage_number ?? stage.stage_id} ${definition?.label ?? ''} detail: ${stage.detail || 'No stage detail recorded.'}`;
      });
    const diagnostics = [
      run?.error_message ? `process02Run.error_message: ${run.error_message}` : '',
      ...failedStageDetails,
      result.blockedReason ? `blockedReason: ${result.blockedReason}` : '',
    ].filter((value, index, all) => Boolean(value) && all.indexOf(value) === index);
    throw new Error([
      `Canonical Process 02 did not complete Stages 7–16: ${labels.join(', ') || 'pipeline status is not COMPLETED'}.`,
      ...diagnostics,
    ].join('\n'));
  }
}

export async function runCanonicalProcess02ForE2E(
  project: NovelProject,
  chapterId: string,
  aiGenerators: AutomatedPipelineOptions['aiGenerators'],
  runner: typeof runCinematicProductionPipeline = runCinematicProductionPipeline
): Promise<AutomatedPipelineResult> {
  const stageRecords = new Map<string, StageRecord>();
  const stageStartedAt = new Map<string, number>();
  const result = await runner(project, {
    chapterId,
    stepDelayMs: 0,
    aiGenerators,
    onStageExecute: (stageId) => {
      const definition = PROCESS_02_STAGES.find((stage) => stage.stage_id === stageId);
      if (!definition) return;
      const name = `Process 02 Stage ${definition.stage_number} — ${definition.label}`;
      activeE2EStageName = name;
      if (!stageRecords.has(stageId)) {
        stageStartedAt.set(stageId, Date.now());
        const record: StageRecord = {
          name, status: 'running', latencyMs: 0, httpStatus: null, tokenUsage: ZERO_USAGE,
          requests: 0, finishReasons: [], validation: 'Running in canonical Main App pipeline',
        };
        stageRecords.set(stageId, record);
        stages.push(record);
      }
    },
  });
  const run = result.project.process_architecture?.process_02_run;
  for (const definition of PROCESS_02_STAGES) {
    const record = stageRecords.get(definition.stage_id);
    const state = run?.stages.find((stage) => stage.stage_id === definition.stage_id);
    if (!record) continue;
    const stageCaptures = captures.filter((capture) => capture.stageName === record.name);
    record.status = state?.status === 'completed' ? 'success' : 'failed';
    record.latencyMs = Math.max(0, Date.now() - (stageStartedAt.get(definition.stage_id) ?? Date.now()));
    const stageDetail = typeof state?.detail === 'string' ? sanitizeDiagnosticText(state.detail) : '';
    record.validation = state?.status === 'completed'
      ? 'PASS — canonical Process 02 stage completed'
      : `FAIL — canonical stage status: ${state?.status ?? 'not reached'}${stageDetail ? ` — ${stageDetail}` : ''}`;
    if (stageDetail) record.error = stageDetail;
    record.requests = activeE2ERequestBudget.summary().perStageRequests[record.name] ?? 0;
    record.httpStatus = stageCaptures.length
      ? stageCaptures.every((capture) => capture.status >= 200 && capture.status < 300)
        ? stageCaptures[stageCaptures.length - 1].status
        : stageCaptures.find((capture) => capture.status < 200 || capture.status >= 300)?.status ?? null
      : null;
    record.tokenUsage = aggregateUsage(await Promise.all(stageCaptures.map((capture) => capture.usagePromise)));
    record.finishReasons = [...new Set((await Promise.all(stageCaptures.map((capture) => capture.finishReasonPromise))).filter((reason): reason is string => Boolean(reason)))];
  }
  activeE2EStageName = '';
  // Return the complete failed result so the caller can persist its project snapshot before gating.
  return result;
}
export function buildMarkdownReport(input: {
  model: string;
  mode: FreeModelE2EMode;
  genre: string;
  ideaPrompt: string;
  generatedIdea?: StoryIdeaItem;
  projectTitle?: string;
  finalPrompts?: Array<{ shotId: string; sceneTitle: string; boxes: { box1FirstFrame: string; box2LastFrame: string; box3CompleteMotionAndCinematic: string } }>;
  approvedChapterCount?: number;
  continuityFindings?: ChapterContinuityFinding[];
  error?: string;
}): string {
  const requestBudget = activeE2ERequestBudget.summary();
  const rows = stages.map((stage) =>
    `| ${stage.name} | ${stage.status.toUpperCase()} | ${stage.latencyMs} ms | ${stage.httpStatus ?? 'N/A'} | ${stage.requests} | ${stage.tokenUsage.inputTokens ?? 'N/A'} / ${stage.tokenUsage.outputTokens ?? 'N/A'} / ${stage.tokenUsage.totalTokens ?? 'N/A'} | ${stage.finishReasons.join(', ') || 'N/A'} | ${stage.validation.replaceAll('|', '\\|')} |`
  ).join('\n');
  const promptPreview = (input.finalPrompts ?? []).slice(0, 3).map((item) =>
    `### ${item.sceneTitle} · ${item.shotId}\n\n**Box 1 — First Frame**\n\n${preview(item.boxes.box1FirstFrame)}\n\n**Box 2 — Last Frame**\n\n${preview(item.boxes.box2LastFrame)}\n\n**Box 3 — Motion / Cinematic**\n\n${preview(item.boxes.box3CompleteMotionAndCinematic)}`
  ).join('\n\n');
  const allShotPrompts = (input.finalPrompts ?? []).map((item) =>
    `### ${item.sceneTitle} · ${item.shotId}\n\n**Box 1 — First Frame**\n\n${item.boxes.box1FirstFrame}\n\n**Box 2 — Last Frame**\n\n${item.boxes.box2LastFrame}\n\n**Box 3 — Motion / Cinematic**\n\n${item.boxes.box3CompleteMotionAndCinematic}`
  ).join('\n\n');
  return [
    '# FreeModel E2E Pipeline Smoke Test',
    '',
    `- Model: \`${input.model}\``,
    `- Selected mode: ${input.mode}`,
    `- Selected genre: ${input.genre}`,
    `- Seed topic: ${input.ideaPrompt || 'Not supplied — fresh idea requested'}`,
    `- Story: ${input.projectTitle ?? 'Not generated'}`,
    `- Explicitly approved chapters: ${input.approvedChapterCount ?? 0}`,
    '',
    '## Stage 0 — Generate Idea',
    '',
    input.generatedIdea
      ? [
          `**${input.generatedIdea.title}** (${input.generatedIdea.genre})`,
          input.generatedIdea.core_premise,
          `**Setting:** ${input.generatedIdea.setting_and_era}`,
          `**Characters:** ${input.generatedIdea.main_character_concept}`,
          `**Conflict:** ${input.generatedIdea.central_conflict}`,
          `**Theme:** ${input.generatedIdea.main_theme}`,
          `**Ending direction:** ${input.generatedIdea.planned_ending}`,
          `**Unique hook:** ${input.generatedIdea.unique_hook}`,
          `**Synopsis:** ${input.generatedIdea.short_synopsis}`,
          `**Cinematic appeal:** ${input.generatedIdea.cinematic_appeal}`,
        ].join('\n\n')
      : 'No idea was generated.',
    `- Result: **${input.error ? 'FAILED' : 'COMPLETED'}**`,
    '',
    '| Stage | Status | Latency | HTTP | Requests | Tokens (in / out / total) | finish_reason | Validation |',
    '|---|---:|---:|---:|---:|---:|---|---|',
    rows || '| No stages executed | N/A | N/A | N/A | N/A | N/A | N/A | N/A |',
    '',
    '## LLM Request Budget',
    '',
    `- Configured total limit: ${requestBudget.limits.maxTotalCalls}`,
    `- Configured per-stage limit: ${requestBudget.limits.maxStageCalls}`,
    `- Consecutive identical-failure limit: ${requestBudget.limits.maxConsecutiveIdenticalFailures}`,
    `- Total actual provider requests: ${requestBudget.totalActualRequests}`,
    `- Per-stage request counts: ${JSON.stringify(requestBudget.perStageRequests)}`,
    `- Current identical-failure streak: ${requestBudget.consecutiveIdenticalFailures}`,
    '',
    input.continuityFindings?.length ? [
      '## Unresolved Critical Chapter Continuity Findings',
      '',
      ...input.continuityFindings.flatMap((finding) => [
        `### [${finding.severity}] ${finding.conflictId}`,
        `- Category / rule: ${finding.category}${finding.rule ? ` / ${finding.rule}` : ''}`,
        `- Message: ${finding.message}`,
        `- Repair instruction: ${finding.repairInstruction || 'Not supplied'}`,
        `- Affected entity IDs: ${JSON.stringify(finding.affectedEntityIds)}`,
        ''
      ])
    ].join('\n') : '',
    '## Quick Preview (first 3 shots)',
    '',
    promptPreview || 'No final prompts were generated.',
    '',
    '## All Generated Shot Prompts',
    '',
    allShotPrompts || 'No final prompts were generated.',
    input.error ? `\n## Failure\n\n${input.error}` : '',
  ].join('\n');
}

async function writeReport(report: string, output: unknown, summary: FreeModelRunSummary): Promise<void> {
  await Promise.all(pendingRequestLogs);
  const safeReport = sanitizeFreeModelDiagnosticText(report);
  const safeOutput = redactOutputSecrets(output);
  const safeSummary = { ...summary, exactError: summary.exactError ? sanitizeFreeModelDiagnosticText(summary.exactError) : null };
  const summaryJson = JSON.stringify(safeSummary);
  const historyRow = formatFreeModelHistoryMarkdownRow(safeSummary);
  const historyHeader = '| Run | Run ID | Timestamp | Commit SHA | Model | Mode | Status | Failed Stage | Requests | Input Tokens | Output Tokens | Duration ms | Exact Error |\n|---:|---|---|---|---|---|---|---|---:|---:|---:|---:|---|';
  const historyMarkdown = `# FreeModel E2E Run History\n\n${historyHeader}\n${historyRow}\n`;
  await writeFile('freemodel-e2e-output.md', safeReport, 'utf8');
  await writeFile('freemodel-e2e-output.json', JSON.stringify(safeOutput, null, 2), 'utf8');
  await writeFile('run-summary.json', summaryJson + '\n', 'utf8');
  await writeFile('e2e-summary.json', summaryJson + '\n', 'utf8');
  await writeFile('e2e-history.jsonl', summaryJson + '\n', 'utf8');
  await writeFile('e2e-history.md', historyMarkdown, 'utf8');
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `${safeReport}\n\n## Run Summary\n\n${historyHeader}\n${historyRow}\n`, 'utf8');
  }
}

async function sendTelegram(message: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  const payload: Record<string, unknown> = { chat_id: chatId, text: message, disable_web_page_preview: true };
  if (process.env.TELEGRAM_TOPIC_ID) payload.message_thread_id = Number(process.env.TELEGRAM_TOPIC_ID);
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`Telegram notification failed with HTTP ${response.status}`);
}

export async function runSmokeTest(): Promise<void> {
  const apiKey = process.env.FREEMODEL_API_KEY?.trim() ?? '';
  activeFreeModelSecret = apiKey;
  const baseUrl = (process.env.FREEMODEL_BASE_URL?.trim() || 'https://freemodel.in/v1').replace(/\/+$/, '');
  const model = process.env.INPUT_MODEL?.trim() || 'gpt-6.2-astra';
  const selectedMode = resolveFreeModelE2EMode(process.env.INPUT_MODE?.trim());
  activeE2EModel = model;
  activeE2EMode = selectedMode.mode;
  e2eRunStartedAt = Date.now();
  requestDiagnostics.length = 0;
  pendingRequestLogs.length = 0;
  requestAttemptCounters.clear();
  await writeFile('request-log.jsonl', '', 'utf8');
  const genre = process.env.INPUT_GENRE?.trim() || 'Romance / Drama';
  const ideaPrompt = process.env.INPUT_IDEA_PROMPT?.trim() || '';
  const rawStoryInput = process.env.INPUT_STORY_INPUT?.trim() || '';
  if (apiKey) console.log(`::add-mask::${apiKey}`);
  activeE2ERequestBudget = new E2ERequestBudgetGuard();
  activeE2EStageName = '';
  stages.length = 0;
  captures.length = 0;
  const finalPrompts: Array<{ shotId: string; sceneTitle: string; boxes: ReturnType<typeof formatShotThreeBoxes> }> = [];
  let projectTitle: string | undefined;
  let generatedIdea: StoryIdeaItem | undefined;
  let approvedChapterCount = 0;
  let continuityFindings: ChapterContinuityFinding[] = [];
  let project: ReturnType<typeof createEmptyProject> | undefined;
  try {
    activeE2ERequestBudget = new E2ERequestBudgetGuard(resolveE2ERequestBudgetLimits());
    if (!apiKey) throw new Error('FREEMODEL_API_KEY repository secret is required and must not be empty.');
    if (!process.env.FREEMODEL_BASE_URL?.trim()) throw new Error('FREEMODEL_BASE_URL repository secret is required.');
    if (!/^https:\/\/freemodel\.in\/v1$/i.test(baseUrl)) {
      throw new Error('FREEMODEL_BASE_URL must be the HTTPS FreeModel API base URL ending in /v1.');
    }
    seedFreeModelCustomProvider(apiKey, baseUrl, model);
    project = applyFreeModelE2ESmokeBounds(createEmptyProject('FREEMODEL_E2E', 'FreeModel E2E Story'));
    project.story_creation_mode = selectedMode.storyCreationMode;
    project.production_mode = selectedMode.productionMode;
    if (selectedMode.mode === 'story_input_novel' || selectedMode.mode === 'story_input_direct_video') {
      project.story_input = buildRawStoryInput(project.story_input, rawStoryInput);
    }
    generatedIdea = (await runGenerateIdeaStageForMode(selectedMode.mode, async () => runStage(
      'Generate Idea', FREEMODEL_E2E_STAGE_TIMEOUT_MS, async (signal) => {
        const { client, runtime, byok } = createAiRuntime(apiKey, baseUrl, model, signal);
        const ideas = await generateStoryIdeasDirect(
          project!, buildGenerateIdeaHint(genre, ideaPrompt), 0, byok, client, runtime
        );
        if (ideas.length !== 1) throw new Error(`Generate Idea must return exactly one idea; received ${ideas.length}.`);
        const idea = ideas[0];
        project!.novel_ideas = [idea];
        project!.selected_idea_id = idea.idea_id;
        project!.story_input = { ...project!.story_input, ...buildStoryInputFromIdea(idea) };
        project!.project.title = idea.title;
        project!.project.genre = [idea.genre || genre];
        return {
          value: idea,
          validation: `PASS — exactly one quality-checked idea generated for ${idea.genre}; premise, setting, characters, conflict and ending populated`,
        };
      }
    ))) ?? undefined;
    const stage1 = await runStage('Story Input → Story Concept', FREEMODEL_E2E_STAGE_TIMEOUT_MS, async (signal) => {
      if (!project || (!generatedIdea && !selectedMode.mode.startsWith('story_input_'))) {
        throw new Error('The selected mode did not provide a valid Story Input source.');
      }
      const { client, runtime, byok } = createAiRuntime(apiKey, baseUrl, model, signal);
      project.input_profile = await (await import('../src/core/ai/studioAiClient')).interpretStoryInputDirect(
        project.story_input, byok, client, runtime
      );
      assertStoryInputQualityGate(project.input_profile);
      project.story_concept = await generateStoryConceptDirect(project, generatedIdea ?? null, byok, client, runtime);
      projectTitle = project.project.title || project.story_input.title || undefined;
      return { value: project.story_concept, validation: 'PASS — Story Input profile, fail-closed quality gate, and Story Concept completed' };
    });
    const stage2 = await runStage('Full Story Blueprint + Canon Approval', FREEMODEL_E2E_STAGE_TIMEOUT_MS, async (signal) => {
      if (!project) throw new Error('Stage 1 project state missing.');
      const { client, runtime, byok } = createAiRuntime(apiKey, baseUrl, model, signal);
      const repairedProject = await generateBlueprintDraftWithCanonRepair(
        project,
        async (repairFeedback) => generateFullStoryBlueprintDirect(
          project!,
          'Build the complete canonical Story Blueprint directly from the approved Story Concept and immutable Story Input facts. Do not insert an intermediate Macro Outline stage or invent unsupported story facts.',
          byok, client, runtime, repairFeedback
        ),
        'FreeModel E2E smoke test generated Blueprint'
      );
      if (!repairedProject) throw new Error('Blueprint canon repair was interrupted before its bounded retry completed.');
      project = repairedProject;
      const ready = validateBlueprintReadyForApproval(project);
      if (!ready.valid) throw new Error(ready.reason || 'Blueprint readiness validation failed.');
      const references = validateBlueprintReferenceIntegrity(project.story_blueprint!);
      if (!references.valid) throw new Error(references.errors.join('; '));
      project = approveStoryBlueprintTransaction(project, 'Explicitly approved by isolated manual GitHub Actions E2E smoke-test harness.');
      const canon = resolveApprovedCanonContext(project);
      if (!canon.blueprint_id || !canon.approved_version.version_id) throw new Error('Approved immutable Blueprint canon could not be resolved.');
      projectTitle = canon.main_story_info.title;
      return { value: { blueprintId: canon.blueprint_id, versionId: canon.approved_version.version_id, chapterCount: canon.chapter_outlines.length }, validation: 'PASS — canonical Full Story Blueprint, stable references, explicit approval transaction, and immutable canon context' };
    });
    const stage3 = await runStage('Canonical Process 02 Stages 7–16 + Final 3-Box', FREEMODEL_E2E_STAGE_TIMEOUT_MS, async (signal) => {
      if (!project?.story_blueprint || project.story_blueprint.status !== 'approved') throw new Error('An approved Blueprint is required before Process 02.');
      const { client, runtime, byok } = createAiRuntime(apiKey, baseUrl, model, signal);
      const languagePack = await loadSpokenDialogueLanguagePack();
      const naturalizationProbe = 'သူမသည် ကျွန်ုပ် သင့်အား ကူညီခဲ့သည်။';
      if (naturalizeBurmeseDialogueLine(naturalizationProbe, languagePack) === naturalizationProbe) {
        throw new Error('Required Burmese spoken-dialogue post-polish did not execute in the Node E2E runtime.');
      }
      const firstChapterId = project.story_blueprint.chapter_outlines[0]?.chapter_id;
      if (!firstChapterId) throw new Error('Approved Blueprint has no chapter outline.');
      if (selectedMode.productionMode === 'novel') {
        await runNovelChapterApprovalForMode(
          selectedMode.productionMode,
          async () => {
            const chapterDraft = await runSingleChapterPipeline(project!, {
              chapterId: firstChapterId,
              mode: 'generate',
              aiGenerators: {
                generateSingleChapterStreamed: (chapterProject, chapterId, mode, options) =>
                  generateSingleChapterStreamedDirect(chapterProject, chapterId, mode, options, byok, client, runtime),
              },
            });
            project = chapterDraft.project;
            continuityFindings = extractChapterContinuityFindings(project, firstChapterId);
            if (!chapterDraft.completed) {
              const findingsSummary = buildChapterContinuityFailureSummary(continuityFindings);
              throw new Error([chapterDraft.blockedReason || `Chapter ${firstChapterId} did not complete draft generation.`, findingsSummary].filter(Boolean).join('\n'));
            }
            return chapterDraft.project;
          },
          (chapterProject) => {
            project = approveSingleChapterTransaction(chapterProject, firstChapterId,
              'Explicitly approved by isolated manual GitHub Actions E2E smoke-test harness after canonical chapter generation.');
            const approvedChapter = project.chapters.find((chapter) => chapter.chapter_id === firstChapterId);
            if (!approvedChapter || approvedChapter.approval_status !== 'approved' ||
                approvedChapter.chapter_lifecycle_status !== 'APPROVED' || approvedChapter.explicitly_approved_by_user !== true) {
              throw new Error(`Canonical approval transaction did not explicitly approve chapter ${firstChapterId}.`);
            }
            approvedChapterCount = project.chapters.filter((chapter) => chapter.approval_status === 'approved' &&
              chapter.chapter_lifecycle_status === 'APPROVED' && chapter.explicitly_approved_by_user === true).length;
            if (approvedChapterCount < 1 || !project.process_architecture?.process_02_source_snapshot) {
              throw new Error('Explicit Chapter approval did not create the immutable Process 02 source snapshot.');
            }
            return project;
          }
        );
      } else {
        // Direct Video uses only the explicitly approved Blueprint; no novel chapter approval is created.
        const approvedOutline = project.story_blueprint.chapter_outlines.find((chapter) => chapter.chapter_id === firstChapterId);
        if (!approvedOutline) throw new Error(`Approved Blueprint chapter ${firstChapterId} is unavailable.`);
        if (!project.chapters.some((chapter) => chapter.chapter_id === firstChapterId)) {
          project.chapters.push({
            chapter_id: approvedOutline.chapter_id, chapter_number: approvedOutline.chapter_number,
            title: approvedOutline.title, objective: approvedOutline.objective, status: 'completed',
            approval_status: 'not_required', chapter_lifecycle_status: 'APPROVED', explicitly_approved_by_user: false,
            parts: [], chapter_summary: approvedOutline.chapter_summary || approvedOutline.objective,
            chapter_ending: approvedOutline.ending_hook_or_transition || '',
            approved_version_id: project.story_blueprint.approved_version_id || null,
            approved_version_number: project.story_blueprint.approved_version_number,
            approved_at: project.story_blueprint.approved_at || null,
            source_blueprint_version: project.story_blueprint.approved_version_number,
            source_blueprint_version_id: project.story_blueprint.approved_version_id || null,
            source_blueprint_hash: project.story_blueprint.approved_content_hash || null,
            stale_against_blueprint: false, stale_reason: null, versions: [],
          });
        }
      }
      if (selectedMode.productionMode === 'direct_video') {
        const screenplayContext = resolveScreenplaySceneContext(project, firstChapterId);
        const approvedVersionId = project.story_blueprint?.approved_version_id;
        if (!screenplayContext.direct_video_context || !approvedVersionId ||
            screenplayContext.direct_video_context.provenance.blueprint_version_id !== approvedVersionId) {
          throw new Error('Direct Video Process 02 authorization did not resolve the verified Approved Blueprint version.');
        }
      }
      const process02 = await runCanonicalProcess02ForE2E(
        project, firstChapterId, {
          convertChapterToScenes: (chapterProject, chapterId) =>
            convertChapterToScenesDirect(chapterProject, chapterId, byok, client, runtime),
          generateShotsForScene: (chapterProject, scene) =>
            generateShotsForSceneDirect(chapterProject, scene, byok, client, runtime),
        }
      );
      // Persist the canonical runner's latest state before any failure assertion can throw.
      project = process02.project;
      assertCanonicalProcess02Completed(process02);
      const chapterScenes = project.scenes.filter((scene) => scene.source_chapter_id === firstChapterId);
      const chapterSceneIds = new Set(chapterScenes.map((scene) => scene.scene_id));
      const chapterShots = project.shots.filter((shot) => chapterSceneIds.has(shot.scene_id));
      for (const shot of chapterShots) {
        const scene = chapterScenes.find((candidate) => candidate.scene_id === shot.scene_id);
        if (!scene) throw new Error(`Final Shot ${shot.shot_id} has no canonical Process 02 Scene.`);
        const boxes = formatShotThreeBoxes(shot, scene);
        if (!boxes.box1FirstFrame || !boxes.box2LastFrame || !boxes.box3CompleteMotionAndCinematic) {
          throw new Error(`Canonical Stage 15 returned an incomplete 3-box package for Shot ${shot.shot_id}.`);
        }
        finalPrompts.push({ shotId: shot.shot_id, sceneTitle: scene.scene_title, boxes });
      }
      if (finalPrompts.length === 0) throw new Error('Canonical Process 02 completed without final 3-box prompts.');
      return { value: { sceneCount: chapterScenes.length, shotCount: finalPrompts.length, approvedChapterCount }, validation: 'PASS — canonical Process 02 Stages 7–16 completed, including Stage 13 continuity validation and Stage 15–16 final package' };
    });    const output = {
      result: 'success', provider: 'Custom / FreeModel', baseUrl, model, mode: selectedMode.mode, genre, ideaPrompt,
      generatedIdea, approvedChapterCount, continuityFindings, stages, requestBudget: activeE2ERequestBudget.summary(), projectTitle, storyInput: project?.story_input, storyConcept: project?.story_concept,
      inputProfile: project?.input_profile, blueprint: project?.story_blueprint,
      scenes: project?.scenes, shots: project?.shots, finalPrompts,
    };
    const report = buildMarkdownReport({ model, mode: selectedMode.mode, genre, ideaPrompt, generatedIdea, projectTitle, finalPrompts, approvedChapterCount, continuityFindings });
    await Promise.all(pendingRequestLogs);
    const runSummary = buildFreeModelRunSummary({
      model, mode: selectedMode.mode, status: 'success', stages,
      requestDiagnostics, durationMs: Date.now() - e2eRunStartedAt,
    });
    await writeReport(report, output, runSummary);
    const ideaStage = stages.find((stage) => stage.name === 'Generate Idea');
    const ideaUsage = ideaStage?.tokenUsage;
    const ideaText = generatedIdea ? `${generatedIdea.title}: ${preview(generatedIdea.core_premise, 500)}` : 'Unavailable';
    try { await sendTelegram(`Chicken FreeModel E2E အောင်မြင်ပါသည်။\nModel: ${model}\nMode: ${selectedMode.mode}\nStage 0 Generate Idea: ${ideaStage?.latencyMs ?? 0}ms; tokens in/out/total: ${ideaUsage?.inputTokens ?? 'N/A'}/${ideaUsage?.outputTokens ?? 'N/A'}/${ideaUsage?.totalTokens ?? 'N/A'}\nGenerated idea: ${ideaText}\nStory Concept: ${preview(stage1.concept_summary, 220)}\nBlueprint: ${stage2.versionId}\nProduction: ${stage3.shotCount} shots\nအဆင့်ချိန်: ${stages.map((s) => `${s.name} ${s.latencyMs}ms`).join(' | ')}`); } catch (telegramError) { console.error('Optional Telegram notification failed:', telegramError instanceof Error ? telegramError.message : String(telegramError)); }
  } catch (error) {
    const baseMessage = redactFreeModelSecret(error instanceof Error ? error.message : String(error));
    const findingsSummary = buildChapterContinuityFailureSummary(continuityFindings);
    const message = sanitizeDiagnosticText([baseMessage, findingsSummary].filter(Boolean).join('\n'));
    const process02Run = project?.process_architecture?.process_02_run;
    const process02Diagnostics = process02Run ? {
      status: process02Run.status,
      error_message: process02Run.error_message,
      failedStages: process02Run.stages
        .filter((stage) => stage.status === 'failed' || stage.status === 'blocked')
        .map((stage) => {
          const definition = PROCESS_02_STAGES.find((item) => item.stage_id === stage.stage_id);
          return {
            stage_id: stage.stage_id,
            stage_number: definition?.stage_number ?? null,
            label: definition?.label ?? stage.stage_id,
            detail: stage.detail,
          };
        }),
    } : undefined;
    const output = { result: 'failed', requestBudget: activeE2ERequestBudget.summary(), provider: 'Custom / FreeModel', baseUrl, model, genre, ideaPrompt, generatedIdea, approvedChapterCount, continuityFindings, stages, projectTitle, storyInput: project?.story_input, storyConcept: project?.story_concept, inputProfile: project?.input_profile, blueprint: project?.story_blueprint, process02Diagnostics, scenes: project?.scenes, shots: project?.shots, finalPrompts, error: message };
    const report = buildMarkdownReport({ model, mode: selectedMode.mode, genre, ideaPrompt, generatedIdea, projectTitle, finalPrompts, approvedChapterCount, continuityFindings, error: message });
    const runSummary = buildFreeModelRunSummary({
      model, mode: selectedMode.mode, status: 'failed', stages,
      requestDiagnostics, durationMs: Date.now() - e2eRunStartedAt, exactError: message,
    });
    await writeReport(report, output, runSummary);
    try {
      const ideaStage = stages.find((stage) => stage.name === 'Generate Idea');
      const ideaUsage = ideaStage?.tokenUsage;
      const ideaText = generatedIdea ? `${generatedIdea.title}: ${preview(generatedIdea.core_premise, 500)}` : 'Unavailable';
      await sendTelegram(`Chicken FreeModel E2E မအောင်မြင်ပါ။\nModel: ${model}\nMode: ${selectedMode.mode}\nStage 0 Generate Idea: ${ideaStage?.latencyMs ?? 0}ms; tokens in/out/total: ${ideaUsage?.inputTokens ?? 'N/A'}/${ideaUsage?.outputTokens ?? 'N/A'}/${ideaUsage?.totalTokens ?? 'N/A'}\nGenerated idea: ${ideaText}\nError: ${preview(baseMessage, 500)}\nCritical continuity findings:\n${preview(findingsSummary, 2500) || 'None captured.'}\nအဆင့်ချိန်: ${stages.map((s) => `${s.name} ${s.status} ${s.latencyMs}ms`).join(' | ')}`);
    } catch (telegramError) {
      console.error('Optional Telegram notification failed:', telegramError instanceof Error ? telegramError.message : String(telegramError));
    }
    throw new Error(message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSmokeTest().catch((error) => {
    console.error('FreeModel E2E pipeline failed:', redactFreeModelSecret(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  });
}

import fs from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";

const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GH_TOKEN;
const failedRunId = process.env.FAILED_RUN_ID;
const branch = process.env.HEAD_BRANCH;
const headSha = process.env.HEAD_SHA;
const apiBase = process.env.GITHUB_API_URL || "https://api.github.com";
const runId = Number(process.env.GITHUB_RUN_ID || "0");
const runAttempt = Number(process.env.GITHUB_RUN_ATTEMPT || "1");
const MAX_COOLDOWN_WAIT_MS = 90_000;
let totalCooldownWaitMs = 0;
const attemptReports = [];
function normalizeApiKey(value) {
  let normalized = String(value ?? "").trim();
  while ((normalized.startsWith('"') && normalized.endsWith('"')) ||
    (normalized.startsWith("'") && normalized.endsWith("'"))) {
    normalized = normalized.slice(1, -1).trim();
  }
  return normalized;
}

const keys = (process.env.GEMINI_API_KEYS || "").split(",")
  .map(normalizeApiKey)
  .filter(Boolean)
  .map((value, index) => ({ value, slot: index + 1, status: "active", cooldownUntil: 0 }));
console.log(`Loaded ${keys.length} GEMINI_API_KEYS slot(s)`);
for (const key of keys) console.log(`Slot #${key.slot} (len=${key.value.length})`);

function resetKeysForRun() {
  for (const key of keys) {
    key.status = "active";
    key.cooldownUntil = 0;
  }
  console.log(`Reset ${keys.length} Gemini key slot(s) to Fresh / Active for this run`);
}
const forbiddenMarkers = [/firebase/i, /@capacitor-firebase/i, /firestore/i, /mockAiEngine/i, /mockStreamingEngine/i, /demo_mode\s*:\s*true/i];

function isProtectedPath(path) {
  return path.startsWith(".github/workflows/") ||
    path === "scripts/gemini-autofix.mjs" ||
    /(^|\/)AndroidManifest\.xml$/i.test(path) ||
    /(^|\/)StudioSqlCipherOpenHelper\.kt$/i.test(path);
}

let activePrNumber = null;

async function gracefulExit(reason) {
  console.warn("[gemini-autofix] Graceful exit: " + reason);
  const report = "\n\nTotal Key Slots: " + keys.length + (attemptReports.length
    ? "\n\nGemini API attempt report:\n" + attemptReports.map((item) =>
      "- Key Slot #" + item.keySlot + " | Model: " + item.model +
      " | HTTP Status: " + item.status + " | Error reason: " + item.reason).join("\n")
    : "\n\nGemini API attempt report: No HTTP attempts were recorded.");
  if (activePrNumber) {
    try {
      await commentOnPr(activePrNumber, "Auto-Fix ကို လုံခြုံစွာရပ်တန့်ထားသည်။ အကြောင်းရင်း: " + reason +
        "\n\nGemini Auto-Fix exited safely without failing the workflow: " + reason + report);
    } catch (error) {
      console.error("Could not post graceful-exit comment: " + error.message);
    }
  }
  process.exitCode = 0;
}

function fail(message) {
  console.error("[gemini-autofix] " + message);
  process.exitCode = 1;
}

function git(args, options = {}) {
  return execFileSync("git", args, {
    encoding: "utf8",
    cwd: options.cwd,
    stdio: options.stdio || "pipe",
  }).trim();
}

async function github(path, options = {}) {
  const response = await fetch(apiBase + "/repos/" + repo + "/" + path, {
    method: options.method || "GET",
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  if (!response.ok) {
    throw new Error("GitHub API " + response.status + " for " + path + ": " + (await response.text()).slice(0, 1400));
  }
  return response;
}

async function getJson(path) {
  return (await github(path)).json();
}

async function commentOnPr(prNumber, body) {
  if (prNumber) await github("issues/" + prNumber + "/comments", { method: "POST", body: { body } });
}

async function getPullRequestNumber(run) {
  const eventNumber = run.pull_requests?.find((item) => item.number)?.number;
  if (eventNumber) return eventNumber;
  const owner = repo.split("/")[0];
  const pulls = await getJson("pulls?state=open&head=" + encodeURIComponent(owner + ":" + branch) + "&per_page=20");
  const match = pulls.find((pull) => pull.head?.sha === headSha || pull.head?.ref === branch);
  return match?.number || null;
}

async function getLogs(job) {
  try {
    const response = await github("actions/jobs/" + job.id + "/logs");
    return (await response.text()).slice(-45000);
  } catch (error) {
    return "Unable to retrieve job log: " + error.message;
  }
}

async function getFailureContext() {
  const run = await getJson("actions/runs/" + failedRunId);
  const jobs = await getJson("actions/runs/" + failedRunId + "/jobs?per_page=100");
  const failedJobs = (jobs.jobs || []).filter((job) => job.conclusion === "failure");
  const logs = await Promise.all(failedJobs.map(async (job) => ({
    name: job.name,
    conclusion: job.conclusion,
    log: await getLogs(job),
  })));
  const annotations = [];
  try {
    const checks = await getJson("commits/" + headSha + "/check-runs?per_page=100");
    for (const check of checks.check_runs || []) {
      if (check.conclusion !== "failure") continue;
      try {
        const items = await getJson("check-runs/" + check.id + "/annotations?per_page=100");
        annotations.push(...items.map((item) => ({
          name: check.name,
          path: item.path,
          line: item.start_line,
          level: item.annotation_level,
          message: item.message,
          title: item.title,
        })));
      } catch (error) {
        annotations.push({ name: check.name, message: "Could not fetch annotations: " + error.message });
      }
    }
  } catch (error) {
    annotations.push({ message: "Could not fetch check annotations: " + error.message });
  }
  return {
    run: { id: run.id, name: run.name, event: run.event, conclusion: run.conclusion, pull_requests: run.pull_requests },
    failedJobs: logs,
    annotations,
  };
}

const MAX_SOURCE_FILE_BYTES = 1_000_000;
const TYPE_SCRIPT_CONTEXT_RADIUS = 60;

function collectTypeScriptDiagnosticLines(context) {
  const linesByPath = new Map();
  const add = (path, line) => {
    if (!path || !Number.isInteger(line) || line < 1 || !/^(src|test|tests)\//.test(path)) return;
    if (!/\.tsx?$/.test(path) || path.includes("..") || path.startsWith("/")) return;
    if (!linesByPath.has(path)) linesByPath.set(path, new Set());
    linesByPath.get(path).add(line);
  };
  const patterns = [
    /((?:src|test|tests)\/[A-Za-z0-9_./-]+\.tsx?)\((\d+),\d+\):\s*error TS\d+/g,
    /((?:src|test|tests)\/[A-Za-z0-9_./-]+\.tsx?):(\d+):\d+\s+-\s+error TS\d+/g,
  ];
  for (const job of context.failedJobs || []) {
    const log = String(job.log || "");
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      for (const match of log.matchAll(pattern)) add(match[1], Number(match[2]));
    }
  }
  for (const annotation of context.annotations || []) {
    const diagnostic = String(annotation.message || "") + " " + String(annotation.title || "");
    if (/\bTS\d+\b|typescript|type error/i.test(diagnostic)) {
      add(annotation.path, Number(annotation.line));
    }
  }
  return linesByPath;
}

function buildWindowedFileContext(path, source, diagnosticLines) {
  const lineList = source.split(/\r?\n/);
  const locations = [...(diagnosticLines || [])].filter((line) => line <= lineList.length).sort((a, b) => a - b);
  if (!locations.length) return { path, content: source };

  const ranges = [];
  for (const line of locations) {
    const startLine = Math.max(1, line - TYPE_SCRIPT_CONTEXT_RADIUS);
    const endLine = Math.min(lineList.length, line + TYPE_SCRIPT_CONTEXT_RADIUS);
    const previous = ranges[ranges.length - 1];
    if (previous && startLine <= previous.endLine + 1) {
      previous.endLine = Math.max(previous.endLine, endLine);
      previous.diagnosticLines.push(line);
    } else {
      ranges.push({ startLine, endLine, diagnosticLines: [line] });
    }
  }
  return {
    path,
    windows: ranges.map((range) => ({
      startLine: range.startLine,
      endLine: range.endLine,
      diagnosticLines: range.diagnosticLines,
      content: lineList.slice(range.startLine - 1, range.endLine).join("\n"),
    })),
  };
}

function searchExistsInPatchContext(search, windows) {
  return (windows || []).some((window) =>
    window.includes(search) || Boolean(findNormalizedMatch(window, search))
  );
}

async function getRecentAutoFixCount(prNumber) {
  if (!prNumber) return 0;
  const commits = await getJson("pulls/" + prNumber + "/commits?per_page=100");
  let count = 0;
  for (const item of commits) {
    if ((item.commit?.message || "").startsWith("[gemini-autofix]")) count += 1;
  }
  return count;
}

function getRetryAfterMs(header) {
  if (!header) return 60_000;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 86_400_000);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.min(Math.max(0, date - Date.now()), 86_400_000) : 60_000;
}

function isDailyQuotaError(message) {
  return /(daily|per[\s_-]*day|requests?[\s_-]*per[\s_-]*day|quota[\s\S]{0,80}(day|daily)|day[\s\S]{0,80}quota)/i.test(message);
}

function refreshKeyStatuses() {
  for (const key of keys) {
    if (key.status === "cooldown" && key.cooldownUntil <= Date.now()) {
      key.status = "active";
      key.cooldownUntil = 0;
    }
  }
}

function activeKeysInRotation() {
  refreshKeyStatuses();
  if (!keys.length) return [];
  const start = (runId + runAttempt) % keys.length;
  return Array.from({ length: keys.length }, (_, offset) => keys[(start + offset) % keys.length])
    .filter((key) => key.status === "active");
}

async function waitForActiveKey(prNumber) {
  refreshKeyStatuses();
  const deadlines = keys.filter((key) => key.status === "cooldown").map((key) => key.cooldownUntil);
  if (!deadlines.length) return false;
  const delay = Math.max(0, Math.min(...deadlines) - Date.now());
  if (delay > 0) {
    const remaining = MAX_COOLDOWN_WAIT_MS - totalCooldownWaitMs;
    if (remaining <= 0 || delay > remaining) {
      await gracefulExit("Layer 5 Safe Exit: cumulative Gemini key cooldown would exceed the " +
        MAX_COOLDOWN_WAIT_MS + "ms limit (waited " + totalCooldownWaitMs + "ms; next wait " + delay + "ms).");
      return "safe-exit";
    }
    console.log("All keys are cooling down; waiting " + delay + "ms for the earliest slot (budget " +
      remaining + "ms remaining).");
    await new Promise((resolve) => setTimeout(resolve, delay));
    totalCooldownWaitMs += delay;
  }
  refreshKeyStatuses();
  return keys.some((key) => key.status === "active");
}

function classifyTier(context, retryCount) {
  const diagnostic = JSON.stringify(context).toLowerCase();
  if (retryCount >= 1 || /(android|kotlin|gradle|native bridge|capacitor|\.kt\b)/i.test(diagnostic)) return 3;
  if (/(eslint|lint|format|prettier|unused variable|unused vars|no-unused)/i.test(diagnostic)) return 1;
  return 2;
}

function modelMatrix(tier) {
  const preferred = [
    { name: "gemini-3.5-flash-lite" },
    { name: "gemini-3.8-flash" },
    { name: "gemini-2.5-flash" },
    { name: "gemini-2.5-pro" },
  ];
  if (tier === 1) return preferred;
  if (tier === 3) return [...preferred,
    { name: "gemini-4-hydrogen", thinkingLevel: "HIGH" },
    { name: "gemini-4-neon" },
    { name: "gemini-4-carbon" },
  ];
  return [...preferred, { name: "gemini-4-hydrogen" }];
}

async function notifyDailyQuota(prNumber, key, detail) {
  await commentOnPr(prNumber,
    "Gemini API key warning: Key slot #" + key.slot +
    " returned HTTP 429 and was placed on cooldown for this run. Total Key Slots: " + keys.length +
    ". Detail: " + detail.slice(0, 500));
}

const MAX_GEMINI_REQUEST_CHARS = 100_000;
const PROMPT_TRUNCATION_MARKER = "\n\n[Context truncated to fit the 100,000-character Gemini request limit.]\n";

function buildGeminiRequestBody(prompt, model) {
  const makeBody = (text) => JSON.stringify({
    contents: [{ role: "user", parts: [{ text }] }],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.1,
      ...(model.thinkingLevel ? { thinkingConfig: { thinkingLevel: model.thinkingLevel } } : {}),
    },
  });
  let boundedPrompt = prompt;
  let body = makeBody(boundedPrompt);
  if (body.length > MAX_GEMINI_REQUEST_CHARS) {
    // JSON escaping can expand quotes, backslashes, and control characters.
    // Binary-search against the serialized body, not the raw prompt length.
    let low = 0;
    let high = prompt.length;
    let bestBody = makeBody("");
    let bestPrompt = "";
    while (low <= high) {
      const retained = Math.floor((low + high) / 2);
      const headLength = Math.ceil(retained * 0.7);
      const tailLength = retained - headLength;
      const candidatePrompt = prompt.slice(0, headLength) + PROMPT_TRUNCATION_MARKER +
        (tailLength ? prompt.slice(-tailLength) : "");
      const candidateBody = makeBody(candidatePrompt);
      if (candidateBody.length <= MAX_GEMINI_REQUEST_CHARS) {
        bestPrompt = candidatePrompt;
        bestBody = candidateBody;
        low = retained + 1;
      } else {
        high = retained - 1;
      }
    }
    boundedPrompt = bestPrompt;
    body = bestBody;
  }
  if (body.length > MAX_GEMINI_REQUEST_CHARS) {
    throw new Error("Gemini request payload exceeds the 100,000-character token guardrail after serialized-size trimming.");
  }
  if (boundedPrompt.length < prompt.length) {
    console.warn("Gemini request context truncated from " + prompt.length +
      " to " + boundedPrompt.length + " prompt characters (request body " + body.length + ").");
  }
  return body;
}

function recordAttempt(key, model, status, reason) {
  attemptReports.push({ keySlot: key.slot, model: model.name, status, reason: String(reason || "No error detail").replace(/\s+/g, " ").slice(0, 600) });
  if (attemptReports.length > 50) attemptReports.shift();
}

async function callModelOnAllActiveKeys(model, prompt, prNumber) {
  const attemptedSlots = new Set();
  while (true) {
    const candidates = activeKeysInRotation().filter((key) => !attemptedSlots.has(key.slot));
    if (!candidates.length) return null;
    for (const key of candidates) {
      attemptedSlots.add(key.slot);
      const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model.name +
        ":generateContent?key=" + encodeURIComponent(key.value);
      // Build and validate the payload before entering the network-error handler.
      // A local payload error must never be mislabeled as a failed HTTP request.
      const requestBody = buildGeminiRequestBody(prompt, model);
      let response = null;
      for (let retry = 0; retry < 2; retry += 1) {
        try {
          console.log(`Dispatching Gemini HTTP request: Slot #${key.slot} (len=${key.value.length}), model ${model.name}`);
          response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(25_000),
            body: requestBody,
          });
        } catch (error) {
          const transient = error.name === "TimeoutError" || error.name === "AbortError" ||
            error.name === "TypeError" || /timeout|network|fetch failed/i.test(error.message);
          if (transient && retry === 0) {
            await new Promise((resolve) => setTimeout(resolve, 2000));
            continue;
          }
          console.warn("Network/timeout failure on key slot #" + key.slot + ": " + error.message);
          response = null;
          break;
        }
        if ([500, 503].includes(response.status) && retry === 0) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          continue;
        }
        break;
      }
      if (!response) continue;
      if (response.status === 429) {
        const detail = await response.text();
        recordAttempt(key, model, response.status, detail);
        key.status = "cooldown";
        key.cooldownUntil = Date.now() + (isDailyQuotaError(detail)
          ? Math.max(getRetryAfterMs(response.headers.get("Retry-After")), 86_400_000)
          : getRetryAfterMs(response.headers.get("Retry-After")));
        if (isDailyQuotaError(detail)) await notifyDailyQuota(prNumber, key, detail);
        continue;
      }
      if ([400, 403, 404].includes(response.status)) {
        const detail = await response.text();
        recordAttempt(key, model, response.status, detail);
        console.warn("Model unavailable on key slot #" + key.slot + " (" + model.name +
          ", HTTP " + response.status + "): " + detail.slice(0, 600));
        return { unavailable: true };
      }
      if ([500, 503].includes(response.status)) {
        recordAttempt(key, model, response.status, "Transient server error after retry: " + (await response.text()).slice(0, 600));
        continue;
      }
      if (!response.ok) {
        const detail = await response.text();
        recordAttempt(key, model, response.status, detail);
        throw new Error("Gemini API HTTP " + response.status + ": " + detail.slice(0, 1600));
      }
      const payload = await response.json();
      const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("") || "";
      if (!text) throw new Error("Gemini " + model.name + " returned an empty response.");
      return { text, model: model.name, keySlot: key.slot };
    }
    return null;
  }
}
async function askGemini(prompt, tier, prNumber) {
  if (!keys.length) throw new Error("GEMINI_API_KEYS is empty; configure comma-separated Gemini API keys.");
  resetKeysForRun();
  for (let pass = 0; pass < 2; pass += 1) {
    for (const model of modelMatrix(tier)) {
      const result = await callModelOnAllActiveKeys(model, prompt, prNumber);
      if (result?.text) return result;
      if (result?.unavailable) continue;
      if (!keys.some((key) => key.status === "active" || key.status === "cooldown")) break;
    }
    if (pass === 0 && keys.some((key) => key.status === "cooldown")) {
      const waitResult = await waitForActiveKey(prNumber);
      if (waitResult === "safe-exit") return { safeExit: true };
      if (waitResult) continue;
    }
    break;
  }
  throw new Error("All Gemini keys are exhausted or all configured models are unavailable.");
}

function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", stdio: "inherit", cwd: options.cwd });
  return result.status === 0;
}

function isEligiblePath(path) {
  if (isProtectedPath(path) || !/^(src|test|tests|android)\//.test(path)) return false;
  return /\.(?:[cm]?[jt]sx?|kt|kts|gradle)$/.test(path);
}

function skipMarkerCount(content) {
  return (content.match(/\.skip\s*\(|@Ignore\b/g) || []).length;
}

function findNormalizedMatch(source, search) {
  const normalize = (value) => value.replace(/\s+/g, " ").trim();
  const needle = normalize(search);
  const haystack = normalize(source);
  const index = haystack.indexOf(needle);
  if (!needle || index < 0 || haystack.indexOf(needle, index + needle.length) >= 0) return null;
  const offsets = [];
  let pendingSpace = false;
  let pendingStart = -1;
  for (let i = 0; i < source.length; i += 1) {
    if (/\s/.test(source[i])) {
      if (offsets.length && !pendingSpace) { pendingSpace = true; pendingStart = i; }
      continue;
    }
    if (pendingSpace) { offsets.push({ start: pendingStart, end: i }); pendingSpace = false; }
    offsets.push({ start: i, end: i + 1 });
  }
  const normalizedIndex = normalize(source).indexOf(needle);
  return { start: offsets[normalizedIndex].start, end: offsets[normalizedIndex + needle.length - 1].end };
}

function validateEdits(proposal, eligible, originals, patchContexts = new Map()) {
  if (!proposal || typeof proposal.analysis !== "string" || !Array.isArray(proposal.edits)) {
    throw new Error('JSON_FORMAT_ERROR: expected "analysis" string and "edits" array.');
  }
  const allowed = new Set(eligible);
  const changed = new Map();
  for (const edit of proposal.edits) {
    if (!edit || typeof edit.path !== "string" || typeof edit.search !== "string" || !edit.search ||
      typeof edit.replace !== "string" || !allowed.has(edit.path) || isProtectedPath(edit.path) ||
      edit.path.includes("..") || edit.path.startsWith("/")) {
      throw new Error("GUARDRAIL: invalid, protected, or non-allowlisted search/replace edit.");
    }
    const before = changed.get(edit.path) ?? originals.get(edit.path);
    if (typeof before !== "string") throw new Error("PATCH_FORMAT_ERROR: no source content for " + edit.path + ".");
    const suppliedWindows = patchContexts.get(edit.path);
    if (suppliedWindows && !searchExistsInPatchContext(edit.search, suppliedWindows)) {
      throw new Error("PATCH_FORMAT_ERROR: search block is outside the supplied diagnostic context window for " + edit.path + ".");
    }
    let index = before.indexOf(edit.search);
    let end = index + edit.search.length;
    if (index >= 0 && before.indexOf(edit.search, index + edit.search.length) >= 0) {
      throw new Error("PATCH_FORMAT_ERROR: exact search block is ambiguous in " + edit.path + ".");
    }
    if (index < 0) {
      const match = findNormalizedMatch(before, edit.search);
      if (!match) throw new Error("PATCH_FORMAT_ERROR: exact and normalized-whitespace search block not found uniquely in " + edit.path + ".");
      index = match.start;
      end = match.end;
    }
    changed.set(edit.path, before.slice(0, index) + edit.replace + before.slice(end));
  }
  if (changed.size > 5) throw new Error("GUARDRAIL: more than 5 changed files are not allowed.");
  for (const [path, content] of changed) {
    if (forbiddenMarkers.some((pattern) => pattern.test(content))) throw new Error("GUARDRAIL: Firebase/Mock marker in " + path + ".");
    if (skipMarkerCount(content) > skipMarkerCount(originals.get(path))) throw new Error("GUARDRAIL: new test skip/ignore marker in " + path + ".");
  }
  return changed;
}
function changedLineCount() {
  const output = git(["diff", "--numstat"]);
  if (!output) return 0;
  return output.split("\n").reduce((sum, line) => {
    const [added, deleted] = line.split("\t");
    if (added === "-" || deleted === "-") throw new Error("Binary file edits are forbidden.");
    return sum + Number(added) + Number(deleted);
  }, 0);
}

async function main() {
  if (!repo || !token || !failedRunId || !headSha || !branch || !runId) throw new Error("Missing GitHub Actions context.");
  if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch === "main" || branch.startsWith("-")) throw new Error("Unsafe or protected branch name.");
  if (git(["rev-parse", "HEAD"]) !== headSha) throw new Error("Checkout does not match failed workflow SHA.");

  const context = await getFailureContext();
  const prNumber = await getPullRequestNumber(context.run);
  activePrNumber = prNumber;
  if (!prNumber) return;

  const priorFixes = await getRecentAutoFixCount(prNumber);
  if (priorFixes >= 2) {
    await gracefulExit("PR တစ်ခုတွင် [gemini-autofix] commit ၂ ကြိမ် ပြည့်ပြီးဖြစ်၍ လူကိုယ်တိုင် စစ်ဆေးရန်လိုအပ်သည်။");
    return;
  }
  if (!keys.length) {
    await gracefulExit("GEMINI_API_KEYS မရှိပါ။ Secret တွင် comma-separated API keys သတ်မှတ်ပါ။");
    return;
  }

  const tracked = git(["ls-files", "-z"]).split("\0").filter(Boolean);
  const eligible = tracked.filter(isEligiblePath);
  const typeScriptDiagnosticLines = collectTypeScriptDiagnosticLines(context);
  const originals = new Map();
  for (const path of eligible) {
    const size = fs.statSync(path).size;
    const hasTypeScriptDiagnostics = typeScriptDiagnosticLines.has(path);
    if (size <= 80_000 || (hasTypeScriptDiagnostics && size <= MAX_SOURCE_FILE_BYTES)) {
      originals.set(path, fs.readFileSync(path, "utf8"));
    }
  }
  // Prefer files named by failed CI diagnostics. Large TypeScript files are
  // loaded only when a diagnostic identifies them, then reduced to +/-60-line
  // context windows before being sent to Gemini.
  const failureText = JSON.stringify(context);
  const failurePaths = new Set(
    [...failureText.matchAll(/((?:src|test|tests|android)\/[A-Za-z0-9_./-]+\.(?:[cm]?[jt]sx?|kt|kts|gradle))/g)]
      .map((match) => match[1])
      .filter((path) => !path.includes("..") && !path.startsWith("/"))
  );
  const available = eligible.filter((path) =>
    originals.has(path) && (!failurePaths.size || failurePaths.has(path))
  );
  console.log("Failure-context source files selected: " + available.length +
    (failurePaths.size ? " from " + failurePaths.size + " diagnostic path(s)" : " (diagnostic path fallback)"));
  if (!available.length) { await gracefulExit("ပြင်ဆင်ခွင့်ရှိသော source/test ဖိုင် မတွေ့ပါ။"); return; }

  const tier = classifyTier(context, priorFixes);
  const fileContext = available.map((path) =>
    buildWindowedFileContext(path, originals.get(path), typeScriptDiagnosticLines.get(path))
  );
  const patchContexts = new Map(fileContext.map((file) => [
    file.path,
    file.windows ? file.windows.map((window) => window.content) : [file.content],
  ]));
  const basePrompt = [
    "Repair the failed CI run in this local-first Android/Web AI Studio repository.",
    'Return ONLY JSON: { "analysis": "...", "edits": [{ "path": "...", "search": "...", "replace": "..." }] }.',
    "Each search block must be a unique exact substring; whitespace-normalized matching is allowed only if exact matching fails.",
    "For TypeScript diagnostics, supplied file context contains only windows from 60 lines before through 60 lines after each error line. Build search/replace edits strictly inside those supplied windows; do not assume unseen source.",
    'If no safe fix is justified, return {"analysis":"No safe repair","edits":[]}.',
    "Use only supplied existing paths. Never add/delete files, dependencies, Firebase, mock AI, skipped/ignored tests, or secrets.",
    "Protected: .github/workflows/*, scripts/gemini-autofix.mjs, AndroidManifest.xml, StudioSqlCipherOpenHelper.kt.",
    "Maximum 5 files and 300 changed lines. Preserve unrelated behavior.",
    "Failure context:", JSON.stringify(context), "Eligible files and bounded context:", JSON.stringify(fileContext),
  ].join("\n\n");

  let previousError = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const activeTier = attempt === 0 ? tier : 3;
    const prompt = basePrompt + (attempt ? "\n\nSECOND ATTEMPT: Fix this exact prior JSON/patch/verification error using Tier 3 high reasoning:\n" + previousError : "");
    let result;
    try {
      result = await askGemini(prompt, activeTier, prNumber);
      if (result?.safeExit) return;
    } catch (error) {
      const exhausted = keys.length && keys.every((key) => key.status === "exhausted");
      if (exhausted || /All Gemini keys are exhausted/.test(error.message)) {
        await gracefulExit("Gemini API keys အားလုံး exhausted ဖြစ်နေသည်။ " + error.message);
        return;
      }
      throw error;
    }
    let updated;
    try {
      const cleaned = result.text.trim().replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
      updated = validateEdits(JSON.parse(cleaned), available, originals, patchContexts);
    } catch (error) {
      if (/GUARDRAIL:/.test(error.message)) {
        await gracefulExit("Guardrail ချိုးဖောက်မှုကြောင့် ပြင်ဆင်မှုကို ပယ်ချခဲ့သည်။ " + error.message);
        return;
      }
      previousError = "Layer 2 JSON/Patch parsing: " + error.message;
      spawnSync("git", ["checkout", "--", "."], { encoding: "utf8", stdio: "inherit" });
      if (!attempt) continue;
      await gracefulExit(previousError);
      return;
    }
    if (!updated.size) { await gracefulExit("Model က safe targeted edit မထုတ်ပေးနိုင်ပါ။"); return; }

    const backups = new Map();
    try {
      for (const [path, content] of updated) {
        backups.set(path, fs.readFileSync(path));
        fs.writeFileSync(path, content, "utf8");
      }
      const changed = git(["diff", "--name-only"]).split("\n").filter(Boolean);
      if (!changed.length || changed.length > 5 || changed.some((path) => !updated.has(path) || isProtectedPath(path))) {
        throw new Error("GUARDRAIL: changed-file allowlist violation.");
      }
      if (git(["diff", "--diff-filter=D", "--name-only"])) throw new Error("GUARDRAIL: file deletion is forbidden.");
      const lines = changedLineCount();
      if (lines > 300) throw new Error("GUARDRAIL: " + lines + " changed lines exceeds 300.");
      for (const path of changed) {
        const after = fs.readFileSync(path, "utf8");
        if (/(?:\.test\.ts|Test\.kt)$/i.test(path) && !after.trim()) throw new Error("GUARDRAIL: test file emptied: " + path);
        if (forbiddenMarkers.some((pattern) => pattern.test(after))) throw new Error("GUARDRAIL: Firebase/Mock marker in " + path);
        if (skipMarkerCount(after) > skipMarkerCount(originals.get(path))) throw new Error("GUARDRAIL: added .skip( or @Ignore in " + path);
      }
      const webChanges = changed.some((path) => /^(src|test|tests)\//.test(path));
      const androidChanges = changed.some((path) => path.startsWith("android/"));
      if (webChanges && !runCommand("npm", ["run", "lint"])) throw new Error("VERIFY_ERROR: npm run lint failed.");
      if (webChanges && !runCommand("npm", ["test"])) throw new Error("VERIFY_ERROR: npm test failed.");
      if (androidChanges && !runCommand("./gradlew", ["compileDebugKotlin"], { cwd: "android" })) {
        throw new Error("VERIFY_ERROR: ./gradlew compileDebugKotlin failed.");
      }

      git(["add", "--", ...changed]);
      git(["commit", "-m", "[gemini-autofix] guarded targeted CI repair"]);
      let pushed = spawnSync("git", ["push", "origin", "HEAD:" + branch], { encoding: "utf8", stdio: "inherit" });
      if (pushed.status !== 0) {
        const rebased = spawnSync("git", ["pull", "--rebase", "origin", branch], { encoding: "utf8", stdio: "inherit" });
        if (rebased.status !== 0) {
          spawnSync("git", ["rebase", "--abort"], { encoding: "utf8", stdio: "inherit" });
          await commentOnPr(prNumber, "Concurrent push conflict ဖြစ်၍ rebase abort လုပ်ထားသည်။ PR branch conflict ကို လူကိုယ်တိုင် ဖြေရှင်းရန်လိုအပ်သည်။");
          await gracefulExit("Layer 4 concurrent push conflict; rebase aborted.");
          return;
        }
        pushed = spawnSync("git", ["push", "origin", "HEAD:" + branch], { encoding: "utf8", stdio: "inherit" });
        if (pushed.status !== 0) throw new Error("PUSH_ERROR: push rejected after rebase.");
      }
      await commentOnPr(prNumber, "Gemini Auto-Fix: model " + result.model + ", key slot #" + result.keySlot +
        ", Tier " + activeTier + "; Total Key Slots: " + keys.length + "; changed: " + changed.join(", ") + ". Pre-push checks passed.");
      return;
    } catch (error) {
      previousError = error.message;
      for (const [path, content] of backups) fs.writeFileSync(path, content);
      spawnSync("git", ["reset", "--", ...backups.keys()], { encoding: "utf8", stdio: "inherit" });
      spawnSync("git", ["checkout", "--", "."], { encoding: "utf8", stdio: "inherit" });
      if (/GUARDRAIL:/.test(previousError)) { await gracefulExit(previousError); return; }
      if (attempt) { await gracefulExit("Layer 3 verification failed after Tier 3 retry: " + previousError); return; }
    }
  }
  await gracefulExit("Recovery attempts exhausted: " + previousError);
}
async function zeroQuotaAlertMode() {
  const context = await getFailureContext();
  const failed = (context.failedJobs || []).filter((job) => ["verify", "android-build"].includes(job.name));
  if (!failed.length) return;
  const prNumber = await getPullRequestNumber(context.run);
  if (!prNumber) return;
  const extracted = [];
  const seen = new Set();
  for (const job of failed) {
    for (const raw of String(job.log || "").split(/\r?\n/)) {
      const line = raw.replace(/\x1b\[[0-9;]*m/g, "").trim();
      const hasLocation = /(?:[A-Za-z0-9_./-]+\.(?:tsx?|jsx?|kt|kts|gradle|java))(?::|\()(\d+)/i.test(line);
      const isError = /\b(error|failed|failure|exception|fatal|TS\d+|FAILURE:)\b/i.test(line);
      if ((hasLocation || isError) && line && !seen.has(line)) {
        seen.add(line);
        extracted.push("- [" + job.name + "] " + line.slice(0, 700));
        if (extracted.length >= 15) break;
      }
    }
    if (extracted.length >= 15) break;
  }
  const details = extracted.length ? extracted.join("\n") :
    "- Failed jobs: " + failed.map((job) => job.name).join(", ") + " (no file/line diagnostic extracted)";
  await commentOnPr(prNumber,
    "## CI Failure Alert (Zero-Quota Mode)\n\nGemini API ကို မခေါ်ထားပါ။ verify / android-build failure log မှ ထုတ်ယူထားသော အချက်အလက်သာ ဖြစ်သည်။\n\n" +
    details + "\n\nGemini Bot ဖြင့် ပြင်လိုပါက /gemini-fix ဟု comment ရေးပါ");
  console.log("Zero-quota alert posted to PR #" + prNumber);
}
if (process.env.MODE === "alert") zeroQuotaAlertMode().catch((error) => fail(error.message));
else if (process.env.MODE === "fix") main().catch((error) => fail(error.message));
else fail("MODE must be alert or fix.");

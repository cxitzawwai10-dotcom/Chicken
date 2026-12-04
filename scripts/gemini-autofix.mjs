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
const keys = (process.env.GEMINI_API_KEYS || "").split(",").map((value) => value.trim()).filter(Boolean)
  .map((value, index) => ({ value, slot: index + 1, status: "active", cooldownUntil: 0 }));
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
  if (activePrNumber) {
    try {
      await commentOnPr(activePrNumber, "Auto-Fix ကို လုံခြုံစွာရပ်တန့်ထားသည်။ အကြောင်းရင်း: " + reason +
        "\n\nGemini Auto-Fix exited safely without failing the workflow: " + reason);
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

async function getRecentAutoFixCount(prNumber) {
  if (!prNumber) return 0;
  const commits = await getJson("pulls/" + prNumber + "/commits?per_page=100");
  let count = 0;
  for (const item of [...commits].reverse()) {
    if (!(item.commit?.message || "").startsWith("[gemini-autofix]")) break;
    count += 1;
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

async function waitForActiveKey() {
  refreshKeyStatuses();
  const deadlines = keys.filter((key) => key.status === "cooldown").map((key) => key.cooldownUntil);
  if (!deadlines.length) return false;
  const delay = Math.max(0, Math.min(...deadlines) - Date.now());
  if (delay > 0) {
    console.log("All keys are cooling down; waiting " + delay + "ms for the earliest slot.");
    await new Promise((resolve) => setTimeout(resolve, delay));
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
  if (tier === 1) return [{ name: "gemini-3.5-flash-lite" }, { name: "gemini-3.8-flash" }];
  if (tier === 3) return [
    { name: "gemini-4-hydrogen", thinkingLevel: "HIGH" },
    { name: "gemini-4-neon" },
    { name: "gemini-4-carbon" },
    { name: "gemini-3.8-flash" },
  ];
  return [{ name: "gemini-4-hydrogen" }, { name: "gemini-3.8-flash" }, { name: "gemini-3.5-flash-lite" }];
}

async function notifyInvalidKey(prNumber, key, detail) {
  await commentOnPr(prNumber,
    "Gemini API key warning: Key slot #" + key.slot +
    " returned HTTP 403 and is exhausted for this run. Verify that the key is valid and has Generative Language API access. Detail: " +
    detail.slice(0, 500));
}

async function callModelOnAllActiveKeys(model, prompt, prNumber) {
  const attemptedSlots = new Set();
  while (true) {
    const candidates = activeKeysInRotation().filter((key) => !attemptedSlots.has(key.slot));
    if (!candidates.length) {
      if (keys.some((key) => key.status === "cooldown") && await waitForActiveKey()) continue;
      return null;
    }
    for (const key of candidates) {
      attemptedSlots.add(key.slot);
      const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model.name +
        ":generateContent?key=" + encodeURIComponent(key.value);
      let response = null;
      for (let retry = 0; retry < 2; retry += 1) {
        try {
          response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(25_000),
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: {
                responseMimeType: "application/json",
                temperature: 0.1,
                ...(model.thinkingLevel ? { thinkingConfig: { thinkingLevel: model.thinkingLevel } } : {}),
              },
            }),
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
        if (isDailyQuotaError(detail)) key.status = "exhausted";
        else {
          key.status = "cooldown";
          key.cooldownUntil = Date.now() + getRetryAfterMs(response.headers.get("Retry-After"));
          attemptedSlots.delete(key.slot);
        }
        continue;
      }
      if (response.status === 403) {
        const detail = await response.text();
        key.status = "exhausted";
        await notifyInvalidKey(prNumber, key, detail);
        continue;
      }
      if ([500, 503].includes(response.status)) continue;
      if (response.status === 404) return { unavailable: true };
      if (!response.ok) throw new Error("Gemini API HTTP " + response.status + ": " + (await response.text()).slice(0, 1600));
      const payload = await response.json();
      const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("") || "";
      if (!text) throw new Error("Gemini " + model.name + " returned an empty response.");
      return { text, model: model.name, keySlot: key.slot };
    }
    if (keys.some((key) => key.status === "cooldown") && await waitForActiveKey()) continue;
    return null;
  }
}
async function askGemini(prompt, tier, prNumber) {
  if (!keys.length) throw new Error("GEMINI_API_KEYS is empty; configure comma-separated Gemini API keys.");
  for (const model of modelMatrix(tier)) {
    const result = await callModelOnAllActiveKeys(model, prompt, prNumber);
    if (result?.text) return result;
    if (result?.unavailable) continue;
    if (!keys.some((key) => key.status === "active" || key.status === "cooldown")) break;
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

function validateEdits(proposal, eligible, originals) {
  if (!proposal || typeof proposal.analysis !== "string" || !Array.isArray(proposal.edits)) {
    throw new Error('Response must be strict JSON with "analysis" and "edits" fields.');
  }
  const allowed = new Set(eligible);
  const changed = new Map();
  for (const edit of proposal.edits) {
    if (!edit || typeof edit.path !== "string" || typeof edit.search !== "string" || !edit.search ||
      typeof edit.replace !== "string" || !allowed.has(edit.path) || isProtectedPath(edit.path) ||
      edit.path.includes("..") || edit.path.startsWith("/")) {
      throw new Error("Invalid, protected, or non-allowlisted search/replace edit.");
    }
    const before = changed.get(edit.path) ?? originals.get(edit.path);
    if (typeof before !== "string") throw new Error("No source content for " + edit.path + ".");
    const index = before.indexOf(edit.search);
    if (index < 0 || before.indexOf(edit.search, index + edit.search.length) >= 0) {
      throw new Error("Search block in " + edit.path + " must match exactly once; rejecting edit.");
    }
    changed.set(edit.path, before.slice(0, index) + edit.replace + before.slice(index + edit.search.length));
  }
  if (changed.size > 5) throw new Error("More than 5 changed files are not allowed.");
  for (const [path, content] of changed) {
    if (forbiddenMarkers.some((pattern) => pattern.test(content))) {
      throw new Error("Zero-Firebase/zero-Mock guard rejected " + path + ".");
    }
    if (skipMarkerCount(content) > skipMarkerCount(originals.get(path))) {
      throw new Error("Test-skip guard rejected a new .skip( or @Ignore in " + path + ".");
    }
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
  if (!repo || !token || !failedRunId || !headSha || !branch || !runId) {
    throw new Error("Missing GitHub Actions context.");
  }
  if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch === "main" || branch.startsWith("-")) {
    throw new Error("Unsafe or protected branch name.");
  }
  if (git(["rev-parse", "HEAD"]) !== headSha) throw new Error("Checkout does not match failed workflow SHA.");

  const context = await getFailureContext();
  const prNumber = await getPullRequestNumber(context.run);
  if (!prNumber) {
    console.log("No associated open PR; skipping auto-fix.");
    return;
  }

  const priorFixes = await getRecentAutoFixCount(prNumber);
  if (priorFixes >= 2) {
    await commentOnPr(prNumber,
      "အလိုအလျောက်ပြင်ဆင်မှု ၂ ကြိမ် ဆက်တိုက် မအောင်မြင်သဖြင့် Bot ကို ရပ်ထားပါသည်။ လူကိုယ်တိုင် စစ်ဆေးပြီး ပြင်ဆင်ပေးပါ။\n\n" +
      "The bot stopped after two consecutive [gemini-autofix] commits. Please review the CI failure and apply a manual fix.");
    console.log("Anti-loop limit reached; manual-review comment posted.");
    return;
  }

  const tracked = git(["ls-files", "-z"]).split("\0").filter(Boolean);
  const eligible = tracked.filter(isEligiblePath);
  const originals = new Map();
  for (const path of eligible) {
    if (fs.statSync(path).size <= 80_000) originals.set(path, fs.readFileSync(path, "utf8"));
  }
  const available = eligible.filter((path) => originals.has(path));
  if (!available.length) throw new Error("No eligible tracked source/test files found.");

  const tier = classifyTier(context, priorFixes);
  const fileContext = available.map((path) => ({ path, content: originals.get(path) }));
  const prompt = [
    "You are repairing a failed CI run in a local-first Android/Web AI Studio repository.",
    'Return ONLY strict JSON: { "analysis": "...", "edits": [{ "path": "...", "search": "...", "replace": "..." }] }.',
    "No markdown fences. Each search block must be an exact unique substring of a supplied file. Make the smallest targeted replacement; never rewrite whole files.",
    'If no safe fix is justified, return {"analysis":"No safe targeted repair identified.","edits":[]}.',
    "Use only existing supplied paths. Never create/delete files, add dependencies, secrets, Firebase, Firestore, mock/demo AI, skipped tests, or ignored tests.",
    "Do not edit workflow files, scripts/gemini-autofix.mjs, AndroidManifest.xml, or StudioSqlCipherOpenHelper.kt.",
    "Maximum 5 files and 300 changed lines. Preserve unrelated behavior.",
    "Failure context:",
    JSON.stringify(context),
    "Eligible files:",
    JSON.stringify(fileContext),
  ].join("\n\n");

  const modelResult = await askGemini(prompt, tier, prNumber);
  const proposal = JSON.parse(modelResult.text.trim());
  const updated = validateEdits(proposal, available, originals);
  if (!updated.size) {
    console.log("No safe targeted edit proposed; no commit created.");
    return;
  }

  const backups = new Map();
  try {
    for (const [path, content] of updated) {
      backups.set(path, fs.readFileSync(path));
      fs.writeFileSync(path, content, "utf8");
    }
    const changed = git(["diff", "--name-only"]).split("\n").filter(Boolean);
    if (!changed.length || changed.length > 5 || changed.some((path) => !updated.has(path) || isProtectedPath(path))) {
      throw new Error("Changed-file allowlist rejected the working tree.");
    }
    if (git(["diff", "--diff-filter=D", "--name-only"])) throw new Error("Deleting files is forbidden.");
    const lines = changedLineCount();
    if (lines > 300) throw new Error("Blast radius " + lines + " exceeds 300 changed lines.");

    const webChanges = changed.some((path) => /^(src|test|tests)\//.test(path));
    const androidChanges = changed.some((path) => path.startsWith("android/"));
    if (webChanges) {
      if (!runCommand("npm", ["run", "lint"])) throw new Error("npm run lint failed; reverting.");
      if (!runCommand("npm", ["test"])) throw new Error("npm test failed; reverting.");
    }
    if (androidChanges && !runCommand("./gradlew", ["compileDebugKotlin"], { cwd: "android" })) {
      throw new Error("Android compileDebugKotlin failed; reverting.");
    }

    git(["add", "--", ...changed]);
    git(["commit", "-m", "[gemini-autofix] guarded targeted CI repair"]);
    git(["push", "origin", "HEAD:" + branch], { stdio: "inherit" });
    await commentOnPr(prNumber,
      "Gemini Auto-Fix: updated " + changed.join(", ") + " using model " + modelResult.model +
      ", key slot #" + modelResult.keySlot + " (Tier " + tier + "). Targeted edits passed pre-push verification.");
    console.log("Pushed " + modelResult.model + " with key slot #" + modelResult.keySlot + "; files: " + changed.join(", ") + ".");
  } catch (error) {
    for (const [path, content] of backups) fs.writeFileSync(path, content);
    git(["reset", "--", ...backups.keys()]);
    throw error;
  }
}

main().catch((error) => fail(error.message));

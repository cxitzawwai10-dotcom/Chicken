import fs from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";

const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GH_TOKEN;
const runId = process.env.RUN_ID;
const branch = process.env.HEAD_BRANCH;
const headSha = process.env.HEAD_SHA;
const apiBase = process.env.GITHUB_API_URL || "https://api.github.com";
const keys = (process.env.GEMINI_API_KEYS || "").split(",").map((key) => key.trim()).filter(Boolean);

function fail(message) {
  console.error(`[gemini-autofix] ${message}`);
  process.exitCode = 1;
}

function git(args, options = {}) {
  return execFileSync("git", args, { encoding: "utf8", stdio: options.stdio || "pipe" }).trim();
}

async function github(path) {
  const response = await fetch(`${apiBase}/repos/${repo}/${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (!response.ok) throw new Error(`GitHub API ${response.status} for ${path}: ${(await response.text()).slice(0, 1200)}`);
  return response;
}

async function getJson(path) {
  return (await github(path)).json();
}

async function getLogs(job) {
  try {
    const response = await github(`actions/jobs/${job.id}/logs`);
    return (await response.text()).slice(-45000);
  } catch (error) {
    return `Unable to retrieve job log: ${error.message}`;
  }
}

async function getFailureContext() {
  const run = await getJson(`actions/runs/${runId}`);
  const jobs = await getJson(`actions/runs/${runId}/jobs?per_page=100`);
  const failedJobs = (jobs.jobs || []).filter((job) => job.conclusion === "failure");
  const logs = await Promise.all(failedJobs.map(async (job) => ({
    name: job.name,
    conclusion: job.conclusion,
    log: await getLogs(job),
  })));

  let annotations = [];
  try {
    const checks = await getJson(`commits/${headSha}/check-runs?per_page=100`);
    for (const check of checks.check_runs || []) {
      if (check.conclusion !== "failure") continue;
      try {
        const items = await getJson(`check-runs/${check.id}/annotations?per_page=100`);
        annotations.push(...items.map((item) => ({
          name: check.name,
          path: item.path,
          line: item.start_line,
          level: item.annotation_level,
          message: item.message,
          title: item.title,
        })));
      } catch (error) {
        annotations.push({ name: check.name, message: `Could not fetch annotations: ${error.message}` });
      }
    }
  } catch (error) {
    annotations.push({ message: `Could not fetch check annotations: ${error.message}` });
  }
  return { run: { id: run.id, name: run.name, event: run.event, conclusion: run.conclusion }, failedJobs: logs, annotations };
}

async function askGemini(prompt) {
  if (!keys.length) throw new Error("GEMINI_API_KEYS is empty; configure comma-separated Gemini API keys.");
  let lastError;
  for (const key of keys) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
      }),
    });
    if ([403, 429, 503].includes(response.status)) {
      lastError = new Error(`Gemini key rejected or unavailable (HTTP ${response.status}); rotating key.`);
      continue;
    }
    if (!response.ok) throw new Error(`Gemini API HTTP ${response.status}: ${(await response.text()).slice(0, 1600)}`);
    const payload = await response.json();
    const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("") || "";
    if (!text) throw new Error("Gemini returned an empty response.");
    return text;
  }
  throw lastError || new Error("All Gemini API keys were exhausted.");
}

function runCommand(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", stdio: "inherit" });
  return result.status === 0;
}

async function main() {
  if (!repo || !token || !runId || !headSha || !branch) throw new Error("Missing GitHub Actions context.");
  if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch === "main" || branch.startsWith("-")) throw new Error("Unsafe or protected branch name.");
  if (git(["rev-parse", "HEAD"]) !== headSha) throw new Error("Checked-out commit does not match the failed workflow SHA.");
  const latestMessage = git(["log", "-1", "--format=%B"]);
  if (latestMessage.includes("[gemini-autofix]")) {
    console.log("Loop guard: latest commit already contains [gemini-autofix]; skipping.");
    return;
  }

  const context = await getFailureContext();
  const tracked = git(["ls-files", "-z"]).split("\0").filter(Boolean);
  const eligible = tracked.filter((path) =>
    /^(src|test|tests)\//.test(path) && /\.(?:[cm]?[jt]sx?)$/.test(path)
  );
  if (!eligible.length) throw new Error("No tracked source or test files are eligible for repair.");

  const fileContext = [];
  for (const path of eligible) {
    const stat = fs.statSync(path);
    if (stat.size > 80000) continue;
    fileContext.push({ path, content: fs.readFileSync(path, "utf8") });
  }

  const prompt = [
    "You are repairing a failed CI run in a local-first AI Studio repository.",
    "Return ONLY JSON matching { \"changes\": [{ \"path\": string, \"content\": string }] }.",
    "Use only the supplied existing source/test file paths. Do not add dependencies, secrets, auth systems, mock AI behavior, or unrelated refactors.",
    "Fix the smallest concrete source/test issue supported by the failure logs and annotations. If no safe, relevant repair is justified, return {\"changes\": []}.",
    "Do not alter workflow, package, lock, configuration, or documentation files.",
    "Failure context:", JSON.stringify(context),
    "Eligible files:", JSON.stringify(fileContext),
  ].join("\n\n");

  const raw = await askGemini(prompt);
  const cleaned = raw.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
  const proposal = JSON.parse(cleaned);
  if (!Array.isArray(proposal.changes)) throw new Error("Gemini response did not contain a changes array.");

  const allowed = new Set(eligible);
  const changes = [];
  for (const change of proposal.changes) {
    if (!change || typeof change.path !== "string" || typeof change.content !== "string" || !allowed.has(change.path)) {
      throw new Error("Gemini proposed a path outside the existing source/test allowlist.");
    }
    if (change.path.includes("..") || change.path.startsWith("/") || change.content.length > 200000) {
      throw new Error("Gemini proposed an unsafe path or oversized file.");
    }
    const forbidden = ["fire" + "base", "@capacitor-" + "firebase", "mockAi" + "Engine", "mockStreaming" + "Engine"];
    const lowered = change.content.toLowerCase();
    if (forbidden.some((term) => lowered.includes(term.toLowerCase()))) {
      throw new Error(`Strict guardrail rejected forbidden legacy marker in ${change.path}.`);
    }
    changes.push(change);
  }

  if (!changes.length) {
    console.log("Gemini found no safe source/test repair; no commit created.");
    return;
  }

  const backups = new Map();
  try {
    for (const change of changes) {
      backups.set(change.path, fs.readFileSync(change.path));
      fs.writeFileSync(change.path, change.content, "utf8");
    }

    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const typecheck = runCommand("npm", ["run", "typecheck"]);
    if (!typecheck) {
      const missingScript = !pkg.scripts?.typecheck;
      if (!missingScript) throw new Error("npm run typecheck failed; reverting all proposed changes.");
      console.warn("package.json has no typecheck script; using the repository's existing TypeScript check: npm run lint.");
      if (!runCommand("npm", ["run", "lint"])) throw new Error("npm run lint failed; reverting all proposed changes.");
    }
    if (!runCommand("npm", ["test"])) throw new Error("npm test failed; reverting all proposed changes.");

    const changed = git(["diff", "--name-only"]).split("\n").filter(Boolean);
    if (!changed.length || changed.some((path) => !allowed.has(path))) throw new Error("Unexpected file set after applying repair.");
    git(["add", "--", ...changed]);
    git(["commit", "-m", "chore(ci): [gemini-autofix] auto-heal CI failure"]);
    git(["push", "origin", `HEAD:${branch}`], { stdio: "inherit" });
    console.log(`Pushed guarded repair to ${branch}.`);
  } catch (error) {
    for (const [path, content] of backups) fs.writeFileSync(path, content);
    git(["reset", "--", ...backups.keys()]);
    throw error;
  }
}

main().catch((error) => fail(error.message));

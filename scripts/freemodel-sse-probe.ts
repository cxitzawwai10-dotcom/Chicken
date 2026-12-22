import { mkdir, writeFile } from "node:fs/promises";

const MAX_API_CALLS = 1;
const RETRIES = 0;
const URL = "https://freemodel.in/v1/chat/completions";
const MODEL = "claude-haiku-5.5";
const TIMEOUT_MS = 30_000;
const PROMPT = "Reply with the single word: OK";

let apiCalls = 0;

function redact(value: unknown, secret: string): string {
  let text = String(value ?? "");
  if (secret) text = text.split(secret).join("[REDACTED]");
  return text.replace(/Bearer\\s+[^\\s,;]+/gi, "Bearer [REDACTED]").slice(0, 500);
}

async function main() {
  const apiKey = process.env.FREEMODEL_API_KEY ?? "";
  const result: Record<string, unknown> = {
    url: URL, model: MODEL, max_api_calls: MAX_API_CALLS, retries: RETRIES,
    max_tokens: 128, timeout_ms: TIMEOUT_MS, http_status: null,
    content_type: null, data_chunk_count: 0, first_chunk_ms: null,
    last_chunk_ms: null, reconstructed_text: "", usage: null, done_seen: false,
  };

  try {
    if (!apiKey) throw new Error("FREEMODEL_API_KEY is not configured.");
    if (apiCalls >= MAX_API_CALLS) throw new Error("MAX_API_CALLS exceeded.");
    apiCalls += 1;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const started = performance.now();
    try {
      const response = await fetch(URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify({
          model: MODEL,
          messages: [{ role: "user", content: PROMPT }],
          max_tokens: 128,
          stream: true,
          stream_options: { include_usage: true },
        }),
        signal: controller.signal,
      });
      result.http_status = response.status;
      result.content_type = response.headers.get("content-type");
      if (!response.ok) {
        result.error = redact(await response.text(), apiKey);
      } else if (!response.body) {
        result.error = "Response body is unavailable.";
      } else {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let reconstructed = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\\r?\\n/);
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            const raw = line.slice(5).trim();
            const elapsed = Math.round(performance.now() - started);
            result.data_chunk_count = Number(result.data_chunk_count) + 1;
            if (result.first_chunk_ms === null) result.first_chunk_ms = elapsed;
            result.last_chunk_ms = elapsed;
            if (raw === "[DONE]") {
              result.done_seen = true;
              continue;
            }
            try {
              const event = JSON.parse(raw);
              if (event.usage) result.usage = event.usage;
              const delta = event.choices?.[0]?.delta?.content;
              if (typeof delta === "string") reconstructed += delta;
              else if (Array.isArray(delta)) {
                reconstructed += delta.map((part: any) => part?.text ?? "").join("");
              }
            } catch {
              // Keep malformed provider event out of reconstructed text; report only safe counts.
            }
          }
        }
        const tail = decoder.decode();
        buffer += tail;
        for (const line of buffer.split(/\\r?\\n/)) {
          if (!line.startsWith("data:")) continue;
          const raw = line.slice(5).trim();
          const elapsed = Math.round(performance.now() - started);
          result.data_chunk_count = Number(result.data_chunk_count) + 1;
          if (result.first_chunk_ms === null) result.first_chunk_ms = elapsed;
          result.last_chunk_ms = elapsed;
          if (raw === "[DONE]") result.done_seen = true;
          else {
            try {
              const event = JSON.parse(raw);
              if (event.usage) result.usage = event.usage;
              const delta = event.choices?.[0]?.delta?.content;
              if (typeof delta === "string") reconstructed += delta;
            } catch {}
          }
        }
        result.reconstructed_text = reconstructed;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    result.error = redact(error instanceof Error ? error.message : error, apiKey);
    result.aborted = error instanceof Error && error.name === "AbortError";
  }

  await mkdir("artifacts/freemodel-sse-probe", { recursive: true });
  await writeFile(
    "artifacts/freemodel-sse-probe/result.json",
    JSON.stringify(result, null, 2) + "\\n",
    "utf8",
  );
  console.log(JSON.stringify(result));
  if (result.error || result.http_status !== 200) process.exitCode = 1;
}

await main();

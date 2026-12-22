import { mkdir, writeFile } from 'node:fs/promises';

const MAX_API_CALLS = 1;
const RETRIES = 0;
const MODEL = 'claude-haiku-5.5';
const MAX_TOKENS = 128;
const TIMEOUT_MS = 30_000;
const OUTPUT = 'artifacts/freemodel-sse-probe';
const apiKey = process.env.FREEMODEL_API_KEY || '';
const baseUrl = (process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1').replace(/\/+$/, '');

function redact(value: string): string {
  return (apiKey ? value.split(apiKey).join('[REDACTED]') : value)
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|authorization)\s*[:=]\s*["']?)[^"'\s,}]+/gi, '$1[REDACTED]');
}
async function save(name: string, value: unknown) {
  await mkdir(OUTPUT, { recursive: true });
  const body = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
  await writeFile(OUTPUT + '/' + name, redact(body), 'utf8');
}
async function main() {
  const started = Date.now();
  const result: Record<string, unknown> = {
    status: 'RUNNING', model: MODEL, maxApiCalls: MAX_API_CALLS, retries: RETRIES,
    maxTokens: MAX_TOKENS, timeoutMs: TIMEOUT_MS, physicalApiCalls: 0,
    requestUrl: baseUrl + '/chat/completions',
  };
  let rawEvents = '';
  let partialText = '';
  let usage: unknown = null;
  let dataChunkCount = 0;
  let firstChunkMs: number | null = null;
  let lastChunkMs: number | null = null;
  try {
    if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');
    result.physicalApiCalls = 1;
    const response = await fetch(baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    result.httpStatus = response.status;
    result.contentType = response.headers.get('content-type');
    if (!response.ok) {
      const text = await response.text();
      result.error = 'HTTP ' + response.status + ': ' + text.slice(0, 1000);
      throw new Error(String(result.error));
    }
    if (!response.body) throw new Error('Response body is unavailable.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const now = Date.now() - started;
      buffer += decoder.decode(value, { stream: true });
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim();
          if (data) {
            dataChunkCount += 1;
            if (firstChunkMs === null) firstChunkMs = now;
            lastChunkMs = now;
            rawEvents += 'data: ' + data + '\n';
            if (data !== '[DONE]') {
              try {
                const event = JSON.parse(data);
                const delta = event?.choices?.[0]?.delta?.content;
                if (typeof delta === 'string') partialText += delta;
                if (event?.usage && typeof event.usage === 'object') usage = event.usage;
              } catch { /* Preserve raw event for diagnostics. */ }
            }
          }
        } else if (line === '') {
          rawEvents += '\n';
        }
        index = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) rawEvents += buffer;
    result.status = 'PASS';
  } catch (error) {
    result.status = 'FAIL';
    result.error = redact(String((error as Error)?.message ?? error));
  } finally {
    result.elapsedMs = Date.now() - started;
    result.dataChunkCount = dataChunkCount;
    result.firstChunkMs = firstChunkMs;
    result.lastChunkMs = lastChunkMs;
    result.usageReturned = usage !== null;
    result.usage = usage;
    result.partialText = partialText;
    result.partialTextCaptured = partialText.length > 0;
    result.callLimitRespected = Number(result.physicalApiCalls) <= MAX_API_CALLS;
    result.completedAt = new Date().toISOString();
    await save('probe-summary.json', result);
    await save('sse-events.txt', rawEvents);
    await save('partial-text.txt', partialText);
    console.log('[FREEMODEL_SSE_PROBE]', JSON.stringify(result));
  }
  if (result.status !== 'PASS') process.exitCode = 1;
}
void main();

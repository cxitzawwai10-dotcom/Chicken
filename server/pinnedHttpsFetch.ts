import https from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { isDisallowedIpAddress } from './urlSecurity';

type ResolvedAddress = { address: string; family: number };

/**
 * A narrowly-scoped HTTPS fetch implementation for custom-provider requests.
 * It connects only to addresses already resolved and SSRF-checked by urlSecurity,
 * while retaining the original hostname for TLS certificate validation and SNI.
 */
export function createPinnedHttpsFetch(
  expectedHostname: string,
  addresses: readonly ResolvedAddress[]
): typeof fetch {
  if (!addresses.length || addresses.some((entry) => !isIP(entry.address) || isIP(entry.address) !== entry.family || isDisallowedIpAddress(entry.address))) {
    throw new Error('A valid pinned address set is required for Custom provider requests.');
  }

  const lookup: NonNullable<https.RequestOptions['lookup']> = (hostname, options, callback) => {
    if (hostname.replace(/^\[|\]$/g, '').toLowerCase() !== expectedHostname.replace(/^\[|\]$/g, '').toLowerCase()) {
      callback(new Error('Pinned DNS lookup hostname mismatch.'), '', 0);
      return;
    }
    if (typeof options === 'object' && options.all) {
      callback(null, addresses.map((entry) => ({ address: entry.address, family: entry.family })));
      return;
    }
    const requestedFamily = typeof options === 'object' ? options.family ?? 0 : options;
    const selected = addresses.find((entry) => requestedFamily === 0 || entry.family === requestedFamily);
    if (!selected) {
      callback(new Error('No pinned address matches the requested address family.'), '', 0);
      return;
    }
    callback(null, selected.address, selected.family);
  };

  const pinnedFetch: typeof fetch = async (input, init = {}) => {
    const inputUrl = input instanceof Request ? input.url : String(input);
    const url = new URL(inputUrl);
    const normalizedExpected = expectedHostname.replace(/^\[|\]$/g, '').toLowerCase();
    const normalizedActual = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (url.protocol !== 'https:' || normalizedActual !== normalizedExpected) {
      throw new Error('Pinned Custom provider fetch cannot change its HTTPS origin.');
    }

    const requestHeaders = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
    const bodySource = init.body ?? (input instanceof Request ? await input.clone().arrayBuffer() : null);
    const body = bodySource === null ? null : await new Response(bodySource as BodyInit).arrayBuffer();
    const signal = init.signal ?? (input instanceof Request ? input.signal : undefined);
    const headerRecord: Record<string, string> = {};
    requestHeaders.forEach((value, key) => { headerRecord[key] = value; });

    return await new Promise<Response>((resolve, reject) => {
      const agent = new https.Agent({ keepAlive: false, lookup });
      const request = https.request(url, {
        method: init.method ?? (input instanceof Request ? input.method : 'GET'),
        headers: headerRecord,
        signal: signal ?? undefined,
        agent,
        // Preserve the hostname for SNI and certificate validation; never use the IP as TLS identity.
        ...(isIP(normalizedExpected) === 0 ? { servername: normalizedExpected } : {}),
      }, (incoming) => {
        const responseHeaders = new Headers();
        incoming.headersDistinct
          ? Object.entries(incoming.headersDistinct).forEach(([name, values]) => {
              for (const value of values ?? []) responseHeaders.append(name, value);
            })
          : Object.entries(incoming.headers).forEach(([name, value]) => {
              if (Array.isArray(value)) value.forEach((entry) => responseHeaders.append(name, entry));
              else if (typeof value === 'string') responseHeaders.set(name, value);
            });
        const status = incoming.statusCode ?? 502;
        const responseBody = status === 204 || status === 304 || (status >= 100 && status < 200)
          ? null
          : Readable.toWeb(incoming) as ReadableStream<Uint8Array>;
        const response = new Response(responseBody, {
          status,
          statusText: incoming.statusMessage,
          headers: responseHeaders,
        });
        incoming.once('end', () => agent.destroy());
        incoming.once('close', () => agent.destroy());
        incoming.once('error', () => agent.destroy());
        if (!responseBody) incoming.resume();
        resolve(response);
      });

      request.once('error', (error) => {
        agent.destroy();
        reject(error);
      });
      if (body) request.write(Buffer.from(body));
      request.end();
    });
  };

  return pinnedFetch;
}

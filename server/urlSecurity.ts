import dns from 'node:dns/promises';
import { isIP } from 'node:net';

const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  const results = await dns.lookup(hostname, { all: true });
  return results.map((entry) => ({ address: entry.address, family: entry.family }));
};

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // Current network, RFC1918, Loopback
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata (169.254.169.254)
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT RFC6598
  if (a === 192 && b === 0 && parts[2] === 0) return true; // IETF protocol assignments (192.0.0.0/24)
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1 (192.0.2.0/24)
  if (a === 192 && b === 88 && parts[2] === 99) return true; // Deprecated 6to4 relay anycast
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && parts[2] === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && parts[2] === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & Reserved
  return false;
}

export function isDisallowedIpAddress(rawAddress: string): boolean {
  const lower = rawAddress.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const ipVersion = isIP(lower);
  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(lower);
  }
  if (ipVersion === 6) {
    // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:169.254.169.254
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice('::ffff:'.length);
      if (isIP(mapped) === 4) {
        return isPrivateOrReservedIpv4(mapped);
      }
      // Hex form e.g. ::ffff:7f00:1
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0], 16);
        const lo = Number.parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIpv4(ipv4);
        }
      }
      return true;
    }
    // Only accept IPv6 global-unicast space (2000::/3). This also blocks
    // IPv4-compatible, unspecified, loopback, unique-local, link-local,
    // multicast, and other non-global address ranges.
    const firstHextet = lower.split(':')[0];
    const firstGroup = firstHextet ? Number.parseInt(firstHextet, 16) : 0;
    if (!Number.isFinite(firstGroup) || firstGroup < 0x2000 || firstGroup > 0x3fff) {
      return true;
    }

    // Reject special-purpose/documentation and transition ranges even though
    // they fall inside the broad global-unicast allocation.
    const groups = lower.split(':');
    const secondGroup = groups[1] ? Number.parseInt(groups[1], 16) : 0;
    if (
      (firstGroup === 0x2001 && secondGroup <= 0x01ff) || // IETF special-purpose (2001::/23)
      (firstGroup === 0x2001 && secondGroup === 0x0db8) || // Documentation (2001:db8::/32)
      firstGroup === 0x2002 || // 6to4 transition (2002::/16)
      firstGroup === 0x3fff // Documentation (3fff::/20)
    ) {
      return true;
    }
    return false;
  }
  return false;
}

export function isDisallowedHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.arpa') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata' ||
    lower === 'instance-data'
  ) {
    return true;
  }
  if (isIP(lower) !== 0) {
    return isDisallowedIpAddress(lower);
  }
  // Single-label hostnames without dots are internal/intranet names
  if (!lower.includes('.')) {
    return true;
  }
  return false;
}

export function validateCustomProviderBaseUrl(
  raw: unknown
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'apiBaseUrl must be a string.' };
  }
  const trimmed = raw.trim();
  if (trimmed.length > 500 || CONTROL_CHAR_REGEX.test(trimmed)) {
    return { ok: false, error: 'apiBaseUrl is invalid or exceeds 500 characters.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'apiBaseUrl must be a valid HTTPS URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'apiBaseUrl must use the https:// protocol.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'apiBaseUrl must not contain embedded credentials.' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: 'apiBaseUrl must not contain query parameters or fragments.' };
  }
  if (!parsed.hostname || isDisallowedHostname(parsed.hostname)) {
    return { ok: false, error: 'apiBaseUrl hostname is not allowed.' };
  }

  return { ok: true, value: parsed.toString().replace(/\/+$/, '') };
}

/**
 * Resolve and validate every address once. The returned address set is also used by
 * the outbound connector so the socket cannot perform a second, attacker-controlled DNS lookup.
 */
export interface SafeCustomProviderTarget {
  url: string;
  hostname: string;
  addresses: Array<{ address: string; family: number }>;
}

export async function resolveSafeCustomProviderTarget(
  rawUrl: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<SafeCustomProviderTarget> {
  const checked = validateCustomProviderBaseUrl(rawUrl);
  if (!checked.ok || !checked.value) {
    throw new Error(checked.ok ? 'Custom provider apiBaseUrl is required.' : checked.error);
  }

  const parsed = new URL(checked.value);
  const host = parsed.hostname.replace(/^\\[|\\]$/g, '');
  const ipVersion = isIP(host);
  if (ipVersion !== 0) {
    if (isDisallowedIpAddress(host)) {
      throw new Error('Custom provider IP address is not allowed.');
    }
    return { url: checked.value, hostname: host, addresses: [{ address: host, family: ipVersion }] };
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dnsLookup(host);
  } catch {
    throw new Error('Unable to resolve Custom provider hostname.');
  }

  if (!Array.isArray(resolved) || resolved.length === 0) {
    throw new Error('Custom provider hostname did not resolve to any valid address.');
  }

  for (const record of resolved) {
    const actualFamily = isIP(record.address);
    if (!actualFamily || actualFamily !== record.family || isDisallowedIpAddress(record.address)) {
      throw new Error('Custom provider hostname resolved to a restricted network address.');
    }
  }

  return { url: checked.value, hostname: host, addresses: resolved.map((record) => ({ ...record })) };
}

/**
 * Compatibility helper for callers that only need the validated canonical URL.
 * Production outbound requests should use resolveSafeCustomProviderTarget and its pinned addresses.
 */
export async function assertSafeCustomBaseUrlForOutboundFetch(
  rawUrl: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<string> {
  return (await resolveSafeCustomProviderTarget(rawUrl, dnsLookup)).url;
}

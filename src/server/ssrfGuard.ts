import dnsCallback, { type LookupAddress, type LookupAllOptions, type LookupOneOptions } from 'node:dns';
import dns from 'node:dns/promises';
import net from 'node:net';
import { Agent } from 'undici';

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let acc = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    acc = (acc << 8) | n;
  }
  return acc >>> 0;
}

function inIpv4Cidr(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const baseInt = ipv4ToInt(baseIp);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function parseIpv6ToHextets(raw: string): number[] | null {
  const ip = raw.toLowerCase();
  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string, allowIpv4Tail: boolean): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (allowIpv4Tail && i === tokens.length - 1 && tok.includes('.')) {
        const v4Int = ipv4ToInt(tok);
        if (v4Int === null) return null;
        out.push((v4Int >>> 16) & 0xffff, v4Int & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const parts = parseSide(doubleColonParts[0], true);
    return parts && parts.length === 8 ? parts : null;
  }

  const left = parseSide(doubleColonParts[0], false);
  const right = parseSide(doubleColonParts[1], true);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

/**
 * Returns true if the IPv4 or IPv6 address belongs to loopback, private,
 * link-local, metadata, multicast, CGNAT, NAT64, discard, or reserved non-public space.
 */
export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const ipVersion = net.isIP(ip);
  if (ipVersion === 0) return true;

  if (ipVersion === 4) {
    const ipInt = ipv4ToInt(ip);
    if (ipInt === null) return true;
    const blockedCidrs: Array<[string, number]> = [
      ['0.0.0.0', 8],       // "This" network
      ['10.0.0.0', 8],      // RFC 1918 private
      ['100.64.0.0', 10],   // RFC 6598 CGNAT
      ['127.0.0.0', 8],     // Loopback
      ['169.254.0.0', 16],  // Link-local & cloud metadata (169.254.169.254)
      ['172.16.0.0', 12],   // RFC 1918 private
      ['192.0.0.0', 24],    // IETF protocol assignments
      ['192.0.2.0', 24],    // TEST-NET-1
      ['192.168.0.0', 16],  // RFC 1918 private
      ['198.18.0.0', 15],   // Benchmarking
      ['198.51.100.0', 24], // TEST-NET-2
      ['203.0.113.0', 24],  // TEST-NET-3
      ['224.0.0.0', 4],     // Multicast
      ['240.0.0.0', 4],     // Reserved / broadcast
    ];
    return blockedCidrs.some(([base, prefix]) => inIpv4Cidr(ipInt, base, prefix));
  }

  // Canonical IPv6 8-hextet checks
  const h = parseIpv6ToHextets(ip);
  if (!h) return true;

  const isFirst6Zero = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  // Unspecified ::/128, loopback ::1/128, and deprecated IPv4-compatible ::/96
  if (isFirst6Zero) return true;

  // IPv4-mapped IPv6 ::ffff:0:0/96
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    return isBlockedIpAddress(hextetsToIpv4(h[6], h[7]));
  }

  // IPv4-translated IPv6 ::ffff:0:0:0/96 (RFC 2765)
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) {
    return isBlockedIpAddress(hextetsToIpv4(h[6], h[7]));
  }

  // NAT64 Well-Known Prefix 64:ff9b::/96 (RFC 6052)
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    return isBlockedIpAddress(hextetsToIpv4(h[6], h[7]));
  }

  // NAT64 Local-Use Prefix 64:ff9b:1::/48 (RFC 8215)
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0x0001) return true;

  // Discard-Only Prefix 100::/64 (RFC 6666)
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;

  // 6to4 2002::/16 (embeds IPv4 in h[1], h[2])
  if (h[0] === 0x2002) {
    return isBlockedIpAddress(hextetsToIpv4(h[1], h[2]));
  }

  // Teredo 2001:0000::/32
  if (h[0] === 0x2001 && h[1] === 0x0000) return true;

  // Benchmarking 2001:2::/48 (RFC 5180)
  if (h[0] === 0x2001 && h[1] === 0x0002 && h[2] === 0x0000) return true;

  // Documentation 2001:db8::/32 (RFC 3849)
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true;

  // fc00::/7 (Unique Local Addresses: fc00..fdff)
  if ((h[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local: fe80..febf)
  if ((h[0] & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (Deprecated site-local)
  if ((h[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (Multicast)
  if ((h[0] & 0xff00) === 0xff00) return true;

  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
]);

function isBlockedHostname(rawHostname: string): boolean {
  const hostname = rawHostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.home.arpa')
  );
}

export function validateCentralApiUrlSyntax(
  rawUrl: string,
): { ok: true; url: URL } | { ok: false; reason: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'رابط واجهة التكامل المركزية غير مُعدّ.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'رابط واجهة التكامل المركزية غير صالح.' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'يُشترط أن يستخدم رابط التكامل المركزي بروتوكول HTTPS الآمن فقط.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: 'غير مسموح بتضمين بيانات اعتماد داخل رابط التكامل المركزي.',
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    return { ok: false, reason: 'اسم المضيف في رابط التكامل مفقود.' };
  }

  if (isBlockedHostname(hostname)) {
    return {
      ok: false,
      reason: 'مرفوض أمنيًا: لا يُسمح بالإرسال إلى localhost أو نطاقات الشبكة الداخلية.',
    };
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIpAddress(hostname)) {
      return {
        ok: false,
        reason: 'مرفوض أمنيًا: لا يُسمح بالإرسال إلى عناوين IP الخاصة أو المحلية.',
      };
    }
  }

  return { ok: true, url: parsed };
}

export async function validateCentralApiUrl(
  rawUrl: string,
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  const syntax = validateCentralApiUrlSyntax(rawUrl);
  if (!syntax.ok) return syntax;

  const hostname = syntax.url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname) !== 0) {
    return syntax;
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length) {
      return { ok: false, reason: 'تعذر حل عنوان DNS لرابط التكامل المركزي.' };
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        return {
          ok: false,
          reason: 'مرفوض أمنيًا: عنوان الخادم يشير إلى شبكة خاصة أو محلية غير مسموح بها.',
        };
      }
    }
    return syntax;
  } catch {
    return {
      ok: false,
      reason: 'تعذر التحقق من عنوان DNS لرابط التكامل المركزي أو تعذر الوصول إليه.',
    };
  }
}

export type BaseDnsLookup = (
  hostname: string,
  options: LookupOneOptions | LookupAllOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
) => void;

const SSRF_BLOCKED_IP_ERROR =
  'مرفوض أمنيًا (حماية SSRF): عنوان IP المحلول عند الاتصال يشير إلى شبكة خاصة أو محلية.';

/**
 * Connect-time DNS lookup wrapper that validates every resolved IP address
 * immediately before opening the TCP socket, closing the DNS rebinding TOCTOU window.
 */
export function createSsrfSafeLookup(
  baseLookup: BaseDnsLookup = dnsCallback.lookup as unknown as BaseDnsLookup,
) {
  return (
    hostname: string,
    options: LookupOneOptions | LookupAllOptions | ((err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void),
    maybeCallback?: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
  ): void => {
    const opts = typeof options === 'function' ? {} : options || {};
    const callback = typeof options === 'function' ? options : maybeCallback!;

    if (isBlockedHostname(hostname)) {
      const err = new Error(SSRF_BLOCKED_IP_ERROR) as NodeJS.ErrnoException;
      err.code = 'ERR_SSRF_BLOCKED_HOST';
      callback(err, '');
      return;
    }

    const wantAll = Boolean((opts as LookupAllOptions).all);
    const lookupOpts: LookupAllOptions = {
      ...opts,
      all: true,
    };

    baseLookup(hostname, lookupOpts, (err, resolved) => {
      if (err) {
        callback(err, wantAll ? [] : '');
        return;
      }

      const records: LookupAddress[] = Array.isArray(resolved)
        ? resolved
        : resolved
          ? [{ address: resolved, family: net.isIP(resolved) === 6 ? 6 : 4 }]
          : [];

      if (records.length === 0) {
        const emptyErr = new Error('تعذر حل عنوان DNS عند الاتصال.') as NodeJS.ErrnoException;
        emptyErr.code = 'ENOTFOUND';
        callback(emptyErr, wantAll ? [] : '');
        return;
      }

      for (const rec of records) {
        if (isBlockedIpAddress(rec.address)) {
          const blockedErr = new Error(SSRF_BLOCKED_IP_ERROR) as NodeJS.ErrnoException;
          blockedErr.code = 'ERR_SSRF_BLOCKED_IP';
          callback(blockedErr, wantAll ? [] : '');
          return;
        }
      }

      if (wantAll) {
        callback(null, records);
      } else {
        callback(null, records[0].address, records[0].family);
      }
    });
  };
}

/**
 * Creates an undici Agent whose TCP connector validates every resolved IP
 * at connect time using `createSsrfSafeLookup` (prevents DNS rebinding).
 */
export function createSsrfSafeDispatcher(): Agent {
  return new Agent({
    connect: {
      lookup: createSsrfSafeLookup() as unknown as NonNullable<
        NonNullable<ConstructorParameters<typeof Agent>[0]>['connect']
      > extends { lookup?: infer L }
        ? L
        : never,
    },
  });
}

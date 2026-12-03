// Fetching an Agent Card safely from a server (audit F-09).
//
// The card URL comes from the chain, so a malicious agent chooses it. This
// fetcher:
// - refuses private, loopback, link-local and other non-public addresses,
//   checked when the connection is made (so DNS rebinding cannot slip past);
// - follows no redirects;
// - counts bytes as they arrive and stops at the cap;
// - applies one timeout to the whole download, body included.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

/** True for any address a public Agent Card must never resolve to. */
export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 // this-net, private, loopback, multicast/reserved
      || (a === 100 && b >= 64 && b <= 127)            // carrier-grade NAT
      || (a === 169 && b === 254)                      // link-local (cloud metadata)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0)                         // IETF protocol assignments
      || (a === 198 && (b === 18 || b === 19));         // benchmarking
  }
  if (net.isIPv6(ip)) {
    // Parse to the 8 real 16-bit groups, so every spelling of one address is judged the same
    // (audit 3 Dec F-06: "::ffff:7f00:1" is 127.0.0.1 written in hex).
    const g = ipv6Groups(ip);
    if (!g) return true;
    const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    const zero = (n) => g.slice(0, n).every((x) => x === 0);
    if (zero(8)) return true;                                        // ::
    if (zero(7) && g[7] === 1) return true;                          // ::1 loopback
    if (zero(5) && g[5] === 0xffff) return isPrivateAddress(v4(g[6], g[7])); // ::ffff:a.b.c.d mapped
    if (zero(6)) return isPrivateAddress(v4(g[6], g[7]));            // ::a.b.c.d (deprecated compatible form)
    if (zero(4) && g[4] === 0xffff && g[5] === 0) return true;       // ::ffff:0:a.b.c.d (SIIT translated)
    if (g[0] === 0x64 && g[1] === 0xff9b) return true;               // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
    if (g[0] === 0x2002) return isPrivateAddress(v4(g[1], g[2]));    // 6to4 carries an IPv4 address
    if (g[0] === 0x2001 && g[1] === 0) return true;                  // Teredo
    if (g[0] === 0x2001 && g[1] === 0xdb8) return true;              // documentation
    if (g[0] === 0x100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // discard-only 100::/64
    if ((g[0] & 0xfe00) === 0xfc00) return true;                     // unique local fc00::/7
    if ((g[0] & 0xffc0) === 0xfe80) return true;                     // link-local fe80::/10
    if ((g[0] & 0xffc0) === 0xfec0) return true;                     // old site-local fec0::/10
    if ((g[0] & 0xff00) === 0xff00) return true;                     // multicast
    return false;
  }
  return true; // not an IP at all: refuse
}

/** The 8 groups of an IPv6 address as numbers, or null. Accepts "::", an embedded IPv4 tail
 *  and a zone id ("fe80::1%eth0", whose zone is dropped). */
export function ipv6Groups(ip) {
  let s = String(ip).toLowerCase().split('%')[0];
  const tail = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    if (!net.isIPv4(tail[2])) return null;
    const [a, b, c, d] = tail[2].split('.').map(Number);
    s = `${tail[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = (h) => (h ? h.split(':') : []);
  const head = part(halves[0]);
  const rest = halves.length === 2 ? part(halves[1]) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (all.length !== 8 || all.some((x) => !/^[0-9a-f]{1,4}$/.test(x))) return null;
  return all.map((x) => parseInt(x, 16));
}

/** DNS lookup that refuses non-public answers. Used by the socket itself. */
function publicOnlyLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const bad = addresses.find((a) => isPrivateAddress(a.address));
    if (bad) return callback(new Error(`refused non-public address ${bad.address}`));
    if (options?.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

/**
 * Downloads an https URL to bytes, or throws.
 * @param {string} url
 * @param {{timeoutMs?: number, maxBytes?: number}} [opts]
 * @returns {Promise<Uint8Array>}
 */
export function safeFetchBytes(url, { timeoutMs = 8000, maxBytes = 256 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return reject(new Error('bad card URL'));
    }
    if (u.protocol !== 'https:') return reject(new Error('card URL must be https'));
    if (u.username || u.password) return reject(new Error('card URL must not carry credentials'));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    // IP literals skip DNS, so check them here.
    if (net.isIP(host) && isPrivateAddress(host)) return reject(new Error(`refused non-public address ${host}`));

    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const req = https.get(u, { lookup: publicOnlyLookup, headers: { accept: 'application/json' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        req.destroy();
        return finish(reject, new Error(`card HTTP ${res.statusCode}`)); // includes 3xx: no redirects
      }
      const declared = Number(res.headers['content-length']);
      if (Number.isFinite(declared) && declared > maxBytes) {
        req.destroy();
        return finish(reject, new Error('card too large'));
      }
      const chunks = [];
      let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) {
          req.destroy();
          return finish(reject, new Error('card too large'));
        }
        chunks.push(c);
      });
      res.on('end', () => finish(resolve, new Uint8Array(Buffer.concat(chunks))));
      res.on('error', (e) => finish(reject, e));
    });
    const timer = setTimeout(() => { req.destroy(); finish(reject, new Error('card download timed out')); }, timeoutMs);
    req.on('error', (e) => finish(reject, e));
  });
}

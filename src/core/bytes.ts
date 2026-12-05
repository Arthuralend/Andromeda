import { Buffer } from 'buffer';
import { sha1 as nsha1 } from '@noble/hashes/sha1';
import { sha256 as nsha256 } from '@noble/hashes/sha256';

export { Buffer };

export const sha1 = (...parts: (Uint8Array | string)[]): Buffer => Buffer.from(nsha1(cat(...parts)));
export const sha256 = (...parts: (Uint8Array | string)[]): Buffer => Buffer.from(nsha256(cat(...parts)));

export function cat(...parts: (Uint8Array | string)[]): Buffer {
  return Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'utf8') : Buffer.from(p))));
}

const ALPHA = 'abcdefghijklmnopqrstuvwxyz234567';

export function b32encode(data: Uint8Array): string {
  let bits = 0, value = 0, out = '';
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHA[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHA[(value << (5 - bits)) & 31];
  return out;
}

export function b32decode(s: string): Buffer {
  const clean = s.toLowerCase().replace(/[^a-z2-7]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = ALPHA.indexOf(ch);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

export function xorDistanceCmp(target: Uint8Array, a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < target.length; i++) {
    const da = a[i] ^ target[i];
    const db = b[i] ^ target[i];
    if (da !== db) return da - db;
  }
  return 0;
}

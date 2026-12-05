// Minimal bencode (BitTorrent BEP 3) encoder/decoder.
// Strings are decoded as Buffer; dictionary keys as JS strings (latin1/binary safe).
import { Buffer } from 'buffer';

export type BValue = number | Buffer | BValue[] | { [k: string]: BValue };

export function encode(v: unknown): Buffer {
  const out: Buffer[] = [];
  write(v, out);
  return Buffer.concat(out);
}

function write(v: unknown, out: Buffer[]): void {
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new Error('bencode: non-integer number');
    out.push(Buffer.from(`i${v}e`));
  } else if (typeof v === 'string') {
    const b = Buffer.from(v, 'utf8');
    out.push(Buffer.from(`${b.length}:`), b);
  } else if (v instanceof Uint8Array) {
    out.push(Buffer.from(`${v.length}:`), Buffer.from(v));
  } else if (Array.isArray(v)) {
    out.push(Buffer.from('l'));
    for (const x of v) write(x, out);
    out.push(Buffer.from('e'));
  } else if (v && typeof v === 'object') {
    out.push(Buffer.from('d'));
    const keys = Object.keys(v).filter((k) => (v as any)[k] !== undefined).sort((a, b) =>
      Buffer.compare(Buffer.from(a, 'binary'), Buffer.from(b, 'binary')),
    );
    for (const k of keys) {
      const kb = Buffer.from(k, 'binary');
      out.push(Buffer.from(`${kb.length}:`), kb);
      write((v as any)[k], out);
    }
    out.push(Buffer.from('e'));
  } else {
    throw new Error('bencode: unsupported type ' + typeof v);
  }
}

export function decode(buf: Uint8Array): BValue {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const st = { i: 0 };
  const v = read(b, st, 0);
  if (st.i !== b.length) throw new Error('bencode: trailing data');
  return v;
}


function read(b: Buffer, st: { i: number }, depth: number): BValue {
  if (depth > 32) throw new Error('bencode: too deep');
  const c = b[st.i];
  if (c === 0x69 /* i */) {
    const end = b.indexOf(0x65, st.i);
    if (end < 0) throw new Error('bencode: bad int');
    const n = Number(b.toString('ascii', st.i + 1, end));
    if (!Number.isFinite(n)) throw new Error('bencode: bad int');
    st.i = end + 1;
    return n;
  }
  if (c === 0x6c /* l */) {
    st.i++;
    const arr: BValue[] = [];
    while (b[st.i] !== 0x65) {
      if (st.i >= b.length) throw new Error('bencode: eof');
      arr.push(read(b, st, depth + 1));
    }
    st.i++;
    return arr;
  }
  if (c === 0x64 /* d */) {
    st.i++;
    const obj: { [k: string]: BValue } = Object.create(null);
    while (b[st.i] !== 0x65) {
      if (st.i >= b.length) throw new Error('bencode: eof');
      const k = readStr(b, st).toString('binary');
      obj[k] = read(b, st, depth + 1);
    }
    st.i++;
    return obj;
  }
  if (c >= 0x30 && c <= 0x39) return readStr(b, st);
  throw new Error('bencode: unexpected byte ' + c);
}

function readStr(b: Buffer, st: { i: number }): Buffer {
  const colon = b.indexOf(0x3a, st.i);
  if (colon < 0) throw new Error('bencode: bad string');
  const len = Number(b.toString('ascii', st.i, colon));
  if (!Number.isInteger(len) || len < 0) throw new Error('bencode: bad length');
  const start = colon + 1;
  if (start + len > b.length) throw new Error('bencode: eof in string');
  st.i = start + len;
  return b.subarray(start, start + len);
}

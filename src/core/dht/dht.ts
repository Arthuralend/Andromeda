// BitTorrent Mainline DHT client (BEP 5) with BEP 44 storage of arbitrary data.
// Runs read-only (BEP 43) on phones; `serve: true` turns it into a full storing node
// (used by tests and by anyone who wants to run an always-on helper node).
import { decode, encode, BValue } from '../bencode';
import { Buffer, sha1, xorDistanceCmp } from '../bytes';
import { sign, verify, Identity } from '../crypto';

export interface Addr {
  host: string;
  port: number;
}

export interface UdpTransport {
  send(buf: Buffer, port: number, host: string): void;
}

export interface NodeInfo extends Addr {
  id: Buffer;
  lastSeen: number;
}

export interface MutableItem {
  k: Buffer;
  salt: Buffer;
  seq: number;
  sig: Buffer;
  v: Buffer; // decoded bencoded string value
}

export const DEFAULT_BOOTSTRAP: Addr[] = [
  { host: 'router.bittorrent.com', port: 6881 },
  { host: 'dht.transmissionbt.com', port: 6881 },
  { host: 'router.utorrent.com', port: 6881 },
  { host: 'dht.libtorrent.org', port: 25401 },
  { host: 'dht.aelitis.com', port: 6881 },
];

const K = 8;
const ALPHA = 4;
const MAX_INFLIGHT = 48;
const MAX_V = 1000;

type Pending = {
  resolve: (r: Record<string, BValue>) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export interface DhtOptions {
  transport: UdpTransport;
  bootstrap?: Addr[];
  nodeId?: Buffer;
  serve?: boolean; // act as a full node that stores data for others
  queryTimeout?: number;
}

export class Dht {
  readonly nodeId: Buffer;
  private transport: UdpTransport;
  private bootstrap: Addr[];
  private serve: boolean;
  private timeout: number;
  private tid = Math.floor(Math.random() * 65535);
  private pending = new Map<string, Pending>();
  private inflight = 0;
  private queue: (() => void)[] = [];
  private nodes = new Map<string, NodeInfo>(); // key host:port
  private ipVotes: string[] = [];
  // storage when serving
  private store = new Map<string, { item: MutableItem | { v: Buffer }; t: number }>();
  private tokenSecret = Buffer.from(Array.from({ length: 16 }, () => Math.floor(Math.random() * 256)));

  constructor(opts: DhtOptions) {
    this.transport = opts.transport;
    this.bootstrap = opts.bootstrap ?? DEFAULT_BOOTSTRAP;
    this.serve = !!opts.serve;
    this.timeout = opts.queryTimeout ?? 2500;
    this.nodeId = opts.nodeId ?? sha1(String(Math.random()), String(Date.now()));
  }

  // ---------------------------------------------------------------- routing table
  get nodeCount() {
    return this.nodes.size;
  }

  exportNodes(): { host: string; port: number; id: string }[] {
    return [...this.nodes.values()]
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .slice(0, 200)
      .map((n) => ({ host: n.host, port: n.port, id: n.id.toString('hex') }));
  }

  importNodes(list: { host: string; port: number; id: string }[]) {
    for (const n of list) this.addNode({ host: n.host, port: n.port, id: Buffer.from(n.id, 'hex'), lastSeen: 0 });
  }

  private addNode(n: NodeInfo) {
    if (n.id.length !== 20 || !n.port) return;
    const key = `${n.host}:${n.port}`;
    const old = this.nodes.get(key);
    if (old) {
      old.lastSeen = Math.max(old.lastSeen, n.lastSeen);
      old.id = n.id;
      return;
    }
    this.nodes.set(key, n);
    if (this.nodes.size > 600) {
      let oldest: string | null = null;
      let t = Infinity;
      for (const [k, v] of this.nodes) if (v.lastSeen < t) ((t = v.lastSeen), (oldest = k));
      if (oldest) this.nodes.delete(oldest);
    }
  }

  private closestKnown(target: Buffer, n: number): NodeInfo[] {
    return [...this.nodes.values()].sort((a, b) => xorDistanceCmp(target, a.id, b.id)).slice(0, n);
  }

  /** Our public ip:port as seen by DHT nodes (BEP 42 `ip` field), if known. */
  get externalAddress(): Addr | null {
    if (!this.ipVotes.length) return null;
    const counts = new Map<string, number>();
    for (const v of this.ipVotes) counts.set(v, (counts.get(v) ?? 0) + 1);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const [host, port] = best.split(':');
    return { host, port: Number(port) };
  }

  // ---------------------------------------------------------------- KRPC
  /** Feed every UDP datagram here. Returns false when it is not a DHT packet. */
  handle(buf: Buffer, from: Addr): boolean {
    if (buf[0] !== 0x64 /* 'd' */) return false;
    let msg: Record<string, BValue>;
    try {
      msg = decode(buf) as Record<string, BValue>;
    } catch {
      return true;
    }
    const y = bstr(msg.y);
    if (y === 'r' || y === 'e') {
      const t = Buffer.isBuffer(msg.t) ? msg.t.toString('hex') : '';
      const p = this.pending.get(t);
      if (!p) return true;
      this.pending.delete(t);
      clearTimeout(p.timer);
      this.release();
      if (Buffer.isBuffer(msg.ip) && msg.ip.length === 6) {
        this.ipVotes.push(`${msg.ip[0]}.${msg.ip[1]}.${msg.ip[2]}.${msg.ip[3]}:${msg.ip.readUInt16BE(4)}`);
        if (this.ipVotes.length > 30) this.ipVotes.shift();
      }
      if (y === 'e') p.reject(new Error('dht error ' + JSON.stringify(String(msg.e))));
      else {
        const r = (msg.r ?? {}) as Record<string, BValue>;
        if (Buffer.isBuffer(r.id)) this.addNode({ ...from, id: r.id, lastSeen: Date.now() });
        p.resolve(r);
      }
      return true;
    }
    if (y === 'q' && this.serve) this.answer(msg, from);
    return true;
  }

  private release() {
    this.inflight--;
    const next = this.queue.shift();
    if (next) next();
  }

  query(to: Addr, q: string, args: Record<string, unknown>): Promise<Record<string, BValue>> {
    return new Promise((resolve, reject) => {
      const go = () => {
        this.inflight++;
        this.tid = (this.tid + 1) & 0xffff;
        const t = Buffer.alloc(2);
        t.writeUInt16BE(this.tid);
        const key = t.toString('hex');
        const timer = setTimeout(() => {
          if (this.pending.delete(key)) {
            this.release();
            reject(new Error('timeout'));
          }
        }, this.timeout);
        this.pending.set(key, { resolve, reject, timer });
        const msg: Record<string, unknown> = { t, y: 'q', q, a: { id: this.nodeId, ...args } };
        if (!this.serve) msg.ro = 1;
        try {
          this.transport.send(encode(msg), to.port, to.host);
        } catch (e) {
          this.pending.delete(key);
          clearTimeout(timer);
          this.release();
          reject(e as Error);
        }
      };
      if (this.inflight < MAX_INFLIGHT) go();
      else this.queue.push(go);
    });
  }

  // ---------------------------------------------------------------- iterative lookup
  /**
   * Kademlia iterative search towards `target`. `q` is the query sent to every node
   * (find_node / get). `onResponse` sees every reply (to collect values).
   */
  async lookup(
    target: Buffer,
    q: 'find_node' | 'get' | 'get_peers',
    extra: Record<string, unknown> = {},
    onResponse?: (r: Record<string, BValue>, node: NodeInfo) => void,
  ): Promise<{ node: NodeInfo; token?: Buffer }[]> {
    const args: Record<string, unknown> = { ...extra };
    if (q === 'find_node') args.target = target;
    else if (q === 'get') args.target = target;
    else args.info_hash = target;

    const cand = new Map<string, NodeInfo & { state: 0 | 1 | 2 | 3; token?: Buffer }>(); // 0 new 1 asked 2 ok 3 fail
    const keyOf = (n: Addr) => `${n.host}:${n.port}`;
    const addCand = (n: NodeInfo) => {
      const k = keyOf(n);
      if (!cand.has(k)) cand.set(k, { ...n, state: 0 });
    };

    let seeds = this.closestKnown(target, K * 2);
    if (seeds.length < K) {
      // Cold start: ask bootstrap routers for nodes near the target.
      await Promise.all(
        this.bootstrap.map((b) =>
          this.query(b, 'find_node', { target })
            .then((r) => parseNodes(r.nodes).forEach((n) => addCand(n)))
            .catch(() => {}),
        ),
      );
      seeds = this.closestKnown(target, K * 2);
    }
    seeds.forEach(addCand);

    const sorted = () => [...cand.values()].sort((a, b) => xorDistanceCmp(target, a.id, b.id));
    const deadline = Date.now() + 12000;

    await new Promise<void>((done) => {
      let active = 0;
      const pump = () => {
        if (Date.now() > deadline) {
          if (active === 0) done();
          return;
        }
        const list = sorted();
        // Stop when the K closest non-failed nodes have all answered.
        const live = list.filter((c) => c.state !== 3).slice(0, K);
        if (active === 0 && live.every((c) => c.state === 2)) return done();
        for (const c of live) {
          if (active >= ALPHA) break;
          if (c.state !== 0) continue;
          c.state = 1;
          active++;
          this.query(c, q, args)
            .then((r) => {
              c.state = 2;
              if (Buffer.isBuffer(r.token)) c.token = r.token;
              parseNodes(r.nodes).forEach(addCand);
              onResponse?.(r, c);
            })
            .catch(() => {
              c.state = 3;
            })
            .finally(() => {
              active--;
              pump();
            });
        }
        if (active === 0 && !live.some((c) => c.state === 0)) done();
      };
      pump();
    });

    return sorted()
      .filter((c) => c.state === 2)
      .slice(0, K)
      .map((c) => ({ node: c, token: c.token }));
  }

  async bootstrapNow(): Promise<number> {
    await this.lookup(this.nodeId, 'find_node');
    return this.nodes.size;
  }

  // ---------------------------------------------------------------- BEP 44
  static mutableTarget(k: Uint8Array, salt: Uint8Array) {
    return sha1(k, salt);
  }

  /** Fetch newest mutable item (k, salt). Pass `minSeq` to avoid downloading what we already have. */
  async getMutable(k: Buffer, salt: Buffer, minSeq?: number): Promise<MutableItem | null> {
    const target = Dht.mutableTarget(k, salt);
    let best: MutableItem | null = null;
    const extra: Record<string, unknown> = {};
    if (minSeq !== undefined) extra.seq = minSeq;
    await this.lookup(target, 'get', extra, (r) => {
      if (r.v === undefined) return;
      if (typeof r.seq !== 'number' || !Buffer.isBuffer(r.sig) || !Buffer.isBuffer(r.k)) return;
      if (!r.k.equals(k)) return;
      const vEnc = encode(r.v);
      if (!verify(signable(salt, r.seq, vEnc), r.sig, k)) return;
      if (!Buffer.isBuffer(r.v)) return; // we only ever store byte strings
      if (!best || r.seq > best.seq) best = { k, salt, seq: r.seq, sig: r.sig, v: r.v };
    });
    return best;
  }

  /**
   * Store a signed mutable item on the K closest nodes. If nodes already hold a
   * higher seq (e.g. after reinstalling with the same key) the seq is bumped above it.
   */
  async putMutable(id: Identity, salt: Buffer, v: Buffer, seq: number): Promise<{ stored: number; seq: number }> {
    const vEnc = encode(v);
    if (vEnc.length > MAX_V) throw new Error('value too large: ' + vEnc.length);
    const target = Dht.mutableTarget(id.publicKey, salt);
    let seen = 0;
    const closest = await this.lookup(target, 'get', {}, (r) => {
      if (typeof r.seq === 'number' && Buffer.isBuffer(r.k) && r.k.equals(id.publicKey)) seen = Math.max(seen, r.seq);
    });
    if (seen >= seq) seq = seen + 1;
    const sig = sign(signable(salt, seq, vEnc), id.secretKey);
    const results = await Promise.all(
      closest
        .filter((c) => c.token)
        .map((c) =>
          this.query(c.node, 'put', {
            token: c.token,
            k: id.publicKey,
            salt: salt.length ? salt : undefined,
            seq,
            sig,
            v,
          }).then(
            () => 1,
            () => 0,
          ),
        ),
    );
    return { stored: results.reduce<number>((a, b) => a + b, 0), seq };
  }

  async getImmutable(target: Buffer): Promise<Buffer | null> {
    let found: Buffer | null = null;
    await this.lookup(target, 'get', {}, (r) => {
      if (found || r.v === undefined) return;
      if (sha1(encode(r.v)).equals(target) && Buffer.isBuffer(r.v)) found = r.v;
    });
    return found;
  }

  async putImmutable(v: Buffer): Promise<{ target: Buffer; stored: number }> {
    const vEnc = encode(v);
    if (vEnc.length > MAX_V) throw new Error('value too large');
    const target = sha1(vEnc);
    const closest = await this.lookup(target, 'get');
    const results = await Promise.all(
      closest
        .filter((c) => c.token)
        .map((c) => this.query(c.node, 'put', { token: c.token, v }).then(() => 1, () => 0)),
    );
    return { target, stored: results.reduce<number>((a, b) => a + b, 0) };
  }

  // ---------------------------------------------------------------- serving (full node)
  private token(host: string) {
    return sha1(this.tokenSecret, host).subarray(0, 8);
  }

  private reply(from: Addr, t: BValue, r: Record<string, unknown>) {
    const ip = from.host.split('.').map(Number);
    const ipb = ip.length === 4 ? Buffer.from([...ip, from.port >> 8, from.port & 255]) : undefined;
    this.transport.send(encode({ t, y: 'r', r: { id: this.nodeId, ...r }, ip: ipb }), from.port, from.host);
  }

  private error(from: Addr, t: BValue, code: number, text: string) {
    this.transport.send(encode({ t, y: 'e', e: [code, text] }), from.port, from.host);
  }

  private answer(msg: Record<string, BValue>, from: Addr) {
    const a = (msg.a ?? {}) as Record<string, BValue>;
    const q = bstr(msg.q);
    if (Buffer.isBuffer(a.id) && msg.ro !== 1) this.addNode({ ...from, id: a.id, lastSeen: Date.now() });
    const now = Date.now();
    const target = Buffer.isBuffer(a.target) ? a.target : Buffer.isBuffer(a.info_hash) ? a.info_hash : this.nodeId;
    const nodes = encodeNodes(this.closestKnown(target, K));
    switch (q) {
      case 'ping':
        return this.reply(from, msg.t, {});
      case 'find_node':
        return this.reply(from, msg.t, { nodes });
      case 'get_peers':
        return this.reply(from, msg.t, { nodes, token: this.token(from.host) });
      case 'get': {
        const e = this.store.get(target.toString('hex'));
        const r: Record<string, unknown> = { nodes, token: this.token(from.host) };
        if (e && now - e.t < 2 * 3600_000) {
          const it = e.item as MutableItem;
          if (it.k) {
            r.k = it.k;
            r.seq = it.seq;
            r.sig = it.sig;
            if (typeof a.seq !== 'number' || a.seq < it.seq) r.v = it.v;
          } else r.v = e.item.v;
        }
        return this.reply(from, msg.t, r);
      }
      case 'put': {
        if (!Buffer.isBuffer(a.token) || !a.token.equals(this.token(from.host))) return this.error(from, msg.t, 203, 'bad token');
        if (a.v === undefined || !Buffer.isBuffer(a.v)) return this.error(from, msg.t, 203, 'bad v');
        const vEnc = encode(a.v);
        if (vEnc.length > MAX_V) return this.error(from, msg.t, 205, 'too big');
        if (Buffer.isBuffer(a.k)) {
          const salt = Buffer.isBuffer(a.salt) ? a.salt : Buffer.alloc(0);
          if (typeof a.seq !== 'number' || !Buffer.isBuffer(a.sig)) return this.error(from, msg.t, 203, 'bad');
          if (!verify(signable(salt, a.seq, vEnc), a.sig, a.k)) return this.error(from, msg.t, 206, 'bad sig');
          const key = Dht.mutableTarget(a.k, salt).toString('hex');
          const old = this.store.get(key)?.item as MutableItem | undefined;
          if (old && old.seq > a.seq) return this.error(from, msg.t, 302, 'seq less than current');
          this.store.set(key, { item: { k: a.k, salt, seq: a.seq, sig: a.sig, v: a.v }, t: now });
        } else {
          this.store.set(sha1(vEnc).toString('hex'), { item: { v: a.v }, t: now });
        }
        return this.reply(from, msg.t, {});
      }
      default:
        return this.error(from, msg.t, 204, 'unknown method');
    }
  }

  destroy() {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('destroyed'));
    }
    this.pending.clear();
    this.queue = [];
  }
}

export function signable(salt: Uint8Array, seq: number, vEnc: Uint8Array): Buffer {
  const parts: Buffer[] = [];
  if (salt.length) parts.push(Buffer.from(`4:salt${salt.length}:`), Buffer.from(salt));
  parts.push(Buffer.from(`3:seqi${seq}e1:v`), Buffer.from(vEnc));
  return Buffer.concat(parts);
}

function bstr(v: BValue | undefined): string {
  return Buffer.isBuffer(v) ? v.toString('binary') : '';
}

function parseNodes(v: BValue | undefined): NodeInfo[] {
  if (!Buffer.isBuffer(v)) return [];
  const out: NodeInfo[] = [];
  for (let i = 0; i + 26 <= v.length; i += 26) {
    const port = v.readUInt16BE(i + 24);
    if (!port) continue;
    out.push({
      id: Buffer.from(v.subarray(i, i + 20)),
      host: `${v[i + 20]}.${v[i + 21]}.${v[i + 22]}.${v[i + 23]}`,
      port,
      lastSeen: 0,
    });
  }
  return out;
}

function encodeNodes(nodes: NodeInfo[]): Buffer {
  return Buffer.concat(
    nodes
      .filter((n) => /^\d+\.\d+\.\d+\.\d+$/.test(n.host))
      .map((n) => {
        const b = Buffer.alloc(26);
        n.id.copy(b, 0);
        n.host.split('.').forEach((x, i) => (b[20 + i] = Number(x)));
        b.writeUInt16BE(n.port, 24);
        return b;
      }),
  );
}

// Andromeda messenger engine.
//
// Everything is peer-to-peer on top of the BitTorrent Mainline DHT:
//  * Every pair of users has two "mailboxes": BEP 44 mutable items signed by the writer,
//    stored at sha1(writerKey + salt) where the salt is derived from their shared secret,
//    so nobody else can even tell who is talking to whom.
//  * A mailbox carries an encrypted payload: a window of frames of a reliable, ordered
//    stream plus a cumulative ack of the other direction, read receipts, presence and the
//    writer's public endpoint. Messages survive while the recipient is offline (DHT
//    nodes keep items ~2h; the sender keeps republishing until acked).
//  * When both peers are online they also exchange the very same payloads directly over
//    UDP (with simultaneous-open NAT hole punching) for instant delivery and typing status.
//  * Strangers reach you through public "doorbell" slots (mutable items whose keys are
//    derived from your public key) holding a sealed contact request.
//  * Photos are encrypted, cut into pieces and stored as BEP 44 immutable items, like a
//    tiny torrent whose piece hashes are DHT targets.
import { Dht } from './dht/dht';
import { Buffer, sha1, hex } from './bytes';
import {
  Identity,
  channelKeys,
  ChannelKeys,
  idFromKey,
  keyFromId,
  open,
  openSealed,
  randomBytes,
  requestSlotIdentity,
  REQUEST_SLOTS,
  seal,
  sealTo,
} from './crypto';
import { Chat, Contact, Frame, ImageInfo, Message, MsgStatus, Platform, Profile, UdpSocketLike } from './types';
import nacl from 'tweetnacl';

const MAGIC = Buffer.from([0xa7, 0x0d]);
const MAILBOX_PLAIN_LIMIT = 930; // ciphertext +40, bencode prefix +4 => <1000
const DIRECT_PLAIN_LIMIT = 1100;
const FRAME_CHUNK = 420; // max JSON-escaped bytes per frame
const PIECE = 990;
const ONLINE_MS = 45_000;

type Listener = () => void;

interface Payload {
  a: number; // ack: highest contiguous frame received from you
  r: number; // read: highest frame of yours I've read
  t: number; // sender clock
  n?: string; // sender display name
  e?: string; // sender public endpoint ip:port
  f?: Frame[];
  ty?: 1; // typing (direct only)
  p?: 1; // ping, please answer (direct only)
}

type Logical =
  | { t: 'msg'; id: string; ts: number; x?: string; g?: string; img?: ImageInfo; rp?: string }
  | { t: 'grp'; g: string; n: string; m: string[]; ad: string }
  | { t: 'leave'; g: string }
  | { t: 'got'; id: string };

export interface Stats {
  nodes: number;
  external: string | null;
  port: number;
}

export class Messenger {
  me!: Identity;
  myId!: string;
  profile!: Profile;
  contacts = new Map<string, Contact>();
  chats = new Map<string, Chat>();
  private msgs = new Map<string, Message[]>();
  private keys = new Map<string, ChannelKeys>();
  private dht!: Dht;
  private sock: UdpSocketLike | null = null;
  private listeners = new Set<Listener>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private activeChat: string | null = null;
  private polling = new Set<string>();
  private nextPoll = new Map<string, number>();
  private publishing = new Set<string>();
  private dirty = new Set<string>();
  private pendingSave = new Set<string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private lastDoorbell = 0;
  private lastPing = 0;
  private lastNodeSave = 0;
  private transfers = new Set<string>();
  private seeds = new Map<string, { pieces: Buffer[]; until: number; last: number; recipients: Set<string> }>();
  private notify?: (chat: Chat, msg: Message) => void;

  constructor(private platform: Platform) {}

  // ------------------------------------------------------------------ lifecycle
  static async hasAccount(platform: Platform) {
    return !!(await platform.kv.get('profile'));
  }

  /** Load the account, or create one (`newName`), optionally from a backed-up secret key. */
  async init(newName?: string, restoreKey?: string) {
    const kv = this.platform.kv;
    const raw = await kv.get('profile');
    if (raw) this.profile = JSON.parse(raw);
    else {
      if (!newName) throw new Error('no account');
      let kp = nacl.sign.keyPair();
      if (restoreKey) {
        const raw = Buffer.from(restoreKey.trim(), 'base64');
        if (raw.length !== 64 && raw.length !== 32) throw new Error('Неверный ключ');
        kp = nacl.sign.keyPair.fromSeed(raw.subarray(0, 32));
      }
      this.profile = {
        name: newName,
        about: 'Привет! Я использую Andromeda.',
        secretKey: Buffer.from(kp.secretKey).toString('base64'),
        port: 20000 + Math.floor(Math.random() * 40000),
      };
      await kv.set('profile', JSON.stringify(this.profile));
    }
    const sk = Buffer.from(this.profile.secretKey, 'base64');
    this.me = { secretKey: sk, publicKey: Buffer.from(sk.subarray(32)) };
    this.myId = idFromKey(this.me.publicKey);
    for (const c of JSON.parse((await kv.get('contacts')) ?? '[]') as Contact[]) this.contacts.set(c.id, c);
    for (const c of JSON.parse((await kv.get('chats')) ?? '[]') as Chat[]) this.chats.set(c.id, c);
    return this;
  }

  get isRunning() {
    return this.running;
  }

  onNotify(fn: (chat: Chat, msg: Message) => void) {
    this.notify = fn;
  }

  async start() {
    if (this.running) return;
    this.running = true;
    const onMessage = (buf: Uint8Array, from: { host: string; port: number }) => {
      const b = Buffer.from(buf);
      if (this.dht.handle(b, from)) return;
      if (b.length > 34 && b[0] === MAGIC[0] && b[1] === MAGIC[1]) this.onDirect(b, from);
    };
    try {
      this.sock = await this.platform.openUdp(this.profile.port, onMessage);
    } catch {
      this.sock = await this.platform.openUdp(0, onMessage);
    }
    const sock = this.sock;
    this.dht = new Dht({
      transport: { send: (b, port, host) => sock.send(b, port, host) },
      bootstrap: this.platform.bootstrap,
      serve: this.platform.serveDht,
    });
    try {
      this.dht.importNodes(JSON.parse((await this.platform.kv.get('dht:nodes')) ?? '[]'));
    } catch {}
    for (const c of this.contacts.values()) {
      if (c.outFrames.length || Date.now() - c.lastPublish > 20 * 60_000) this.dirty.add(c.id);
    }
    this.dht.bootstrapNow().then(() => this.emit(), () => {});
    this.timer = setInterval(() => this.tick(), 1000);
    this.emit();
  }

  async stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.flushSave();
    await this.platform.kv.set('dht:nodes', JSON.stringify(this.dht?.exportNodes() ?? []));
    this.dht?.destroy();
    this.sock?.close();
    this.sock = null;
  }

  /** One full sync round (used by the OS background task). Resolves with new incoming messages. */
  async syncOnce(): Promise<number> {
    let before = 0;
    for (const c of this.chats.values()) before += c.unread;
    await this.dht.bootstrapNow().catch(() => {});
    await Promise.all([...this.contacts.values()].filter((c) => !c.blocked).map((c) => this.poll(c)));
    await this.checkDoorbell();
    await Promise.all([...this.dirty].map((id) => this.publish(id)));
    let after = 0;
    for (const c of this.chats.values()) after += c.unread;
    await this.flushSave();
    return Math.max(0, after - before);
  }

  stats(): Stats {
    const ext = this.dht?.externalAddress;
    return {
      nodes: this.dht?.nodeCount ?? 0,
      external: ext ? `${ext.host}:${ext.port}` : null,
      port: this.sock?.port ?? 0,
    };
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emitScheduled = false;
  private emit() {
    if (this.emitScheduled) return;
    this.emitScheduled = true;
    setTimeout(() => {
      this.emitScheduled = false;
      this.listeners.forEach((l) => l());
    }, 16);
  }

  // ------------------------------------------------------------------ public API (UI)
  chatList(): Chat[] {
    return [...this.chats.values()]
      .filter((c) => c.last || c.kind === 'group')
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async messages(chatId: string): Promise<Message[]> {
    let list = this.msgs.get(chatId);
    if (!list) {
      list = JSON.parse((await this.platform.kv.get('msgs:' + chatId)) ?? '[]') as Message[];
      this.msgs.set(chatId, list);
    }
    return list;
  }

  cachedMessages(chatId: string): Message[] | undefined {
    return this.msgs.get(chatId);
  }

  setProfile(name: string, about: string) {
    this.profile.name = name.trim().slice(0, 40) || this.profile.name;
    this.profile.about = about.slice(0, 140);
    this.platform.kv.set('profile', JSON.stringify(this.profile));
    for (const c of this.contacts.values()) if (c.outSeq || c.inNext > 1) this.dirty.add(c.id);
    this.emit();
  }

  /** Backup string: the 32-byte ed25519 seed. Whoever has it IS this account. */
  exportKey() {
    return Buffer.from(this.me.secretKey.subarray(0, 32)).toString('base64');
  }

  inviteLink() {
    return `andromeda://add/${this.myId}?n=${encodeURIComponent(this.profile.name)}`;
  }

  /** Add a contact by id / invite link. Returns the chat id. */
  addContact(idOrLink: string, name?: string): string {
    const key = keyFromId(idOrLink);
    if (!key) throw new Error('Неверный ID контакта');
    const id = idFromKey(key);
    if (id === this.myId) throw new Error('Это ваш собственный ID');
    const m = /[?&]n=([^&#]+)/.exec(idOrLink);
    const label = name?.trim() || (m ? decodeURIComponent(m[1]) : '') || id.slice(0, 8);
    const c = this.ensureContact(id, label);
    c.hidden = false;
    c.accepted = true;
    if (name?.trim()) c.name = name.trim();
    c.ringUntil = Date.now() + 3 * 24 * 3600_000;
    const chat = this.ensureChat(id, 'direct', c.name);
    chat.request = false;
    chat.updatedAt = Math.max(chat.updatedAt, Date.now());
    if (!chat.last) chat.last = { text: 'Контакт добавлен', from: 'system', ts: Date.now() };
    this.nextPoll.set(id, 0);
    this.saveMeta();
    this.emit();
    return id;
  }

  renameContact(id: string, name: string) {
    const c = this.contacts.get(id);
    if (!c) return;
    c.name = name.trim() || c.name;
    const chat = this.chats.get(id);
    if (chat) chat.title = c.name;
    this.saveMeta();
    this.emit();
  }

  acceptRequest(chatId: string) {
    const chat = this.chats.get(chatId);
    const c = this.contacts.get(chatId);
    if (!chat || !c) return;
    chat.request = false;
    c.accepted = true;
    this.dirty.add(c.id);
    this.saveMeta();
    this.emit();
  }

  block(id: string, blocked = true) {
    const c = this.contacts.get(id);
    if (!c) return;
    c.blocked = blocked;
    const chat = this.chats.get(id);
    if (chat && blocked) chat.request = false;
    this.saveMeta();
    this.emit();
  }

  async deleteChat(chatId: string) {
    const chat = this.chats.get(chatId);
    if (!chat) return;
    if (chat.kind === 'group' && !chat.left) this.leaveGroup(chatId);
    this.chats.delete(chatId);
    this.msgs.delete(chatId);
    await this.platform.kv.remove('msgs:' + chatId);
    const c = this.contacts.get(chatId);
    if (c) c.hidden = true;
    this.saveMeta();
    this.emit();
  }

  contact(id: string) {
    return this.contacts.get(id);
  }

  displayName(id: string) {
    if (id === 'me' || id === this.myId) return 'Вы';
    const c = this.contacts.get(id);
    return c ? (c.hidden ? c.theirName || c.name : c.name) : id.slice(0, 8);
  }

  presence(id: string): { online: boolean; typing: boolean; lastSeen?: number } {
    const c = this.contacts.get(id);
    if (!c) return { online: false, typing: false };
    const now = Date.now();
    const online = !!c.lastSeen && now - c.lastSeen < ONLINE_MS;
    return { online, typing: !!c.typingUntil && c.typingUntil > now, lastSeen: c.lastSeen };
  }

  setActiveChat(chatId: string | null) {
    this.activeChat = chatId;
    if (!chatId) return;
    for (const id of this.recipientsOf(chatId)) this.nextPoll.set(id, 0);
    this.markRead(chatId);
  }

  markRead(chatId: string) {
    const chat = this.chats.get(chatId);
    if (!chat) return;
    if (chat.unread) {
      chat.unread = 0;
      this.saveMeta();
      this.emit();
    }
    if (chat.kind !== 'direct') return;
    const c = this.contacts.get(chatId);
    if (c && c.readUpTo < c.inNext - 1) {
      c.readUpTo = c.inNext - 1;
      this.dirty.add(c.id);
      this.sendDirect(c);
    }
  }

  typing(chatId: string) {
    const c = this.contacts.get(chatId);
    if (c && this.isDirectFresh(c)) this.sendDirect(c, { ty: 1 });
  }

  async sendText(chatId: string, text: string, replyTo?: string): Promise<Message> {
    const body = text.trim();
    if (!body) throw new Error('empty');
    return this.sendMessage(chatId, { x: body.slice(0, 4000), rp: replyTo }, 'text');
  }

  async sendImage(chatId: string, bytes: Uint8Array, w: number, h: number): Promise<Message> {
    const fileKey = randomBytes(32);
    const ct = Buffer.from(nacl.secretbox(bytes, new Uint8Array(24), fileKey));
    const pieces: Buffer[] = [];
    for (let i = 0; i < ct.length; i += PIECE) pieces.push(ct.subarray(i, i + PIECE));
    const pieceTargets = pieces.map((p) => sha1(encodeStr(p)));
    const manifestItems: Buffer[] = [];
    for (let i = 0; i < pieceTargets.length; i += 49) manifestItems.push(Buffer.concat(pieceTargets.slice(i, i + 49)));
    const manifest = manifestItems.map((m) => hex(sha1(encodeStr(m))));
    const uri = await this.platform.saveFile(`img_${manifest[0]}.jpg`, bytes);
    const image: ImageInfo = { manifest, key: fileKey.toString('base64'), size: ct.length, w, h, uri, progress: 0 };
    const msg = await this.addOutgoing(chatId, 'image', { image });
    // Seed the pieces into the DHT, then announce the message.
    const all = [...manifestItems, ...pieces];
    const recipients = new Set(this.recipientsOf(chatId));
    this.seeds.set(msg.id, { pieces: all, until: Date.now() + 24 * 3600_000, last: Date.now(), recipients });
    let done = 0;
    await this.putPieces(all, () => {
      done++;
      msg.image!.progress = done / all.length;
      this.emit();
    });
    delete msg.image!.progress;
    const wire: ImageInfo = { manifest, key: image.key, size: image.size, w, h };
    this.dispatch(chatId, msg, { img: wire });
    this.saveMsgs(chatId);
    this.emit();
    return msg;
  }

  createGroup(name: string, memberIds: string[]): string {
    const g = hex(randomBytes(16));
    const chatId = 'g_' + g;
    const members = [...new Set([this.myId, ...memberIds])];
    const chat = this.ensureChat(chatId, 'group', name.trim() || 'Группа');
    chat.members = members;
    chat.admin = this.myId;
    chat.last = { text: 'Вы создали группу «' + chat.title + '»', from: 'system', ts: Date.now() };
    chat.updatedAt = Date.now();
    for (const m of members) if (m !== this.myId) this.enqueue(this.ringable(m), { t: 'grp', g, n: chat.title, m: members, ad: this.myId });
    this.addSystem(chatId, chat.last.text);
    this.saveMeta();
    this.emit();
    return chatId;
  }

  addGroupMembers(chatId: string, ids: string[]) {
    const chat = this.chats.get(chatId);
    if (!chat?.members) return;
    chat.members = [...new Set([...chat.members, ...ids])];
    const g = chatId.slice(2);
    for (const m of chat.members) if (m !== this.myId) this.enqueue(this.ringable(m), { t: 'grp', g, n: chat.title, m: chat.members, ad: chat.admin ?? this.myId });
    this.addSystem(chatId, 'Вы добавили: ' + ids.map((i) => this.displayName(i)).join(', '));
    this.saveMeta();
    this.emit();
  }

  leaveGroup(chatId: string) {
    const chat = this.chats.get(chatId);
    if (!chat?.members) return;
    const g = chatId.slice(2);
    for (const m of chat.members) if (m !== this.myId) this.enqueue(this.ensureContact(m), { t: 'leave', g });
    chat.left = true;
    this.addSystem(chatId, 'Вы покинули группу');
    this.saveMeta();
    this.emit();
  }

  // ------------------------------------------------------------------ outgoing
  private recipientsOf(chatId: string): string[] {
    const chat = this.chats.get(chatId);
    if (!chat) return [];
    if (chat.kind === 'direct') return [chatId];
    return (chat.members ?? []).filter((m) => m !== this.myId);
  }

  private async addOutgoing(chatId: string, kind: Message['kind'], extra: Partial<Message>): Promise<Message> {
    const list = await this.messages(chatId);
    const msg: Message = { id: hex(randomBytes(8)), chatId, from: 'me', ts: Date.now(), kind, status: 'sending', targets: {}, ...extra };
    list.push(msg);
    const chat = this.chats.get(chatId)!;
    chat.updatedAt = msg.ts;
    chat.last = { text: preview(msg), from: 'me', ts: msg.ts, status: msg.status };
    this.saveMsgs(chatId);
    this.saveMeta();
    this.emit();
    return msg;
  }

  private async sendMessage(chatId: string, body: { x?: string; rp?: string }, kind: Message['kind']) {
    const chat = this.chats.get(chatId);
    if (!chat) throw new Error('no chat');
    if (chat.left) throw new Error('Вы покинули эту группу');
    const msg = await this.addOutgoing(chatId, kind, { text: body.x, replyTo: body.rp });
    this.dispatch(chatId, msg, body);
    return msg;
  }

  private dispatch(chatId: string, msg: Message, body: Partial<Extract<Logical, { t: 'msg' }>>) {
    const chat = this.chats.get(chatId)!;
    const logical: Logical = { t: 'msg', id: msg.id, ts: msg.ts, ...body };
    if (chat.kind === 'group') (logical as any).g = chatId.slice(2);
    msg.targets = {};
    for (const rid of this.recipientsOf(chatId)) {
      const c = this.ensureContact(rid);
      msg.targets[rid] = this.enqueue(c, logical);
    }
    msg.status = Object.keys(msg.targets).length ? 'sending' : 'sent';
    this.refreshStatus(chatId);
  }

  /** Append a logical message to the contact's reliable stream. Returns its last frame seq. */
  private enqueue(c: Contact, obj: Logical): number {
    const s = JSON.stringify(obj);
    const chunks: string[] = [];
    let cur = '';
    let curLen = 0;
    for (const ch of s) {
      const l = Buffer.byteLength(JSON.stringify(ch)) - 2;
      if (curLen + l > FRAME_CHUNK) {
        chunks.push(cur);
        cur = '';
        curLen = 0;
      }
      cur += ch;
      curLen += l;
    }
    chunks.push(cur);
    chunks.forEach((d, i) => c.outFrames.push([++c.outSeq, d, i < chunks.length - 1 ? 1 : 0]));
    c.lastActivity = Date.now();
    this.dirty.add(c.id);
    this.nextPoll.set(c.id, Date.now() + 4000);
    if (this.isDirectFresh(c)) this.sendDirect(c);
    this.saveMeta();
    return c.outSeq;
  }

  private buildPayload(c: Contact, limit: number, extra: Partial<Payload> = {}): Buffer {
    const ext = this.dht?.externalAddress;
    const p: Payload = { a: c.inNext - 1, r: c.readUpTo, t: Date.now(), n: this.profile.name.slice(0, 40), ...extra };
    if (ext) p.e = `${ext.host}:${ext.port}`;
    const frames: Frame[] = [];
    let size = Buffer.byteLength(JSON.stringify(p)) + 10;
    for (const f of c.outFrames) {
      const fl = Buffer.byteLength(JSON.stringify(f)) + 1;
      if (size + fl > limit) break;
      frames.push(f);
      size += fl;
    }
    if (frames.length) p.f = frames;
    return seal(this.chanKeys(c.id).key, Buffer.from(JSON.stringify(p)));
  }

  private chanKeys(id: string): ChannelKeys {
    let k = this.keys.get(id);
    if (!k) {
      k = channelKeys(this.me, keyFromId(id)!);
      this.keys.set(id, k);
    }
    return k;
  }

  private async publish(id: string) {
    const c = this.contacts.get(id);
    if (!c || this.publishing.has(id) || !this.running) return;
    this.publishing.add(id);
    this.dirty.delete(id);
    try {
      const v = this.buildPayload(c, MAILBOX_PLAIN_LIMIT);
      const seq = Math.max(Date.now(), c.dhtSeqOut + 1);
      const res = await this.dht.putMutable(this.me, this.chanKeys(id).outSalt, v, seq);
      c.dhtSeqOut = res.seq;
      if (res.stored > 0) {
        c.lastPublish = Date.now();
        this.markSent(c);
      } else this.dirty.add(id);
      this.saveMeta();
    } catch (e) {
      this.platform.log?.('publish failed', e);
      this.dirty.add(id);
    } finally {
      this.publishing.delete(id);
    }
    if (c.ringUntil && c.ringUntil > Date.now() && c.dhtSeqIn === 0 && Date.now() - (c.lastRing ?? 0) > 3 * 60_000) {
      await this.ring(c);
    }
  }

  /** Leave a sealed contact request in the recipient's public doorbell slot. */
  private async ring(c: Contact) {
    c.lastRing = Date.now();
    const slot = sha1(this.me.publicKey)[0] % REQUEST_SLOTS;
    const slotId = requestSlotIdentity(keyFromId(c.id)!, slot);
    const body = Buffer.from(JSON.stringify({ p: this.myId, n: this.profile.name.slice(0, 40), t: Date.now() }));
    try {
      await this.dht.putMutable(slotId, Buffer.alloc(0), sealTo(keyFromId(c.id)!, body), Date.now());
    } catch (e) {
      this.platform.log?.('ring failed', e);
    }
  }

  private async checkDoorbell() {
    this.lastDoorbell = Date.now();
    const seen: Record<string, number> = JSON.parse((await this.platform.kv.get('doorbell')) ?? '{}');
    await Promise.all(
      Array.from({ length: REQUEST_SLOTS }, async (_, slot) => {
        const slotId = requestSlotIdentity(this.me.publicKey, slot);
        const item = await this.dht.getMutable(slotId.publicKey, Buffer.alloc(0), seen[slot]).catch(() => null);
        if (!item) return;
        seen[slot] = item.seq;
        const plain = openSealed(this.me, item.v);
        if (!plain) return;
        try {
          const req = JSON.parse(plain.toString()) as { p: string; n: string; t: number };
          const key = keyFromId(req.p);
          if (!key || req.p === this.myId) return;
          const existing = this.contacts.get(req.p);
          if (existing?.blocked) return;
          const c = this.ensureContact(req.p, String(req.n || '').slice(0, 40));
          if (!existing) {
            c.accepted = false;
            c.hidden = false;
          }
          c.theirName = String(req.n || '').slice(0, 40) || c.theirName;
          this.nextPoll.set(c.id, 0);
        } catch {}
      }),
    );
    await this.platform.kv.set('doorbell', JSON.stringify(seen));
    this.saveMeta();
  }

  // ------------------------------------------------------------------ incoming
  private async poll(c: Contact) {
    if (this.polling.has(c.id) || !this.dht) return;
    this.polling.add(c.id);
    try {
      const item = await this.dht.getMutable(keyFromId(c.id)!, this.chanKeys(c.id).inSalt, c.dhtSeqIn || undefined);
      if (item && item.seq > c.dhtSeqIn) {
        c.dhtSeqIn = item.seq;
        const plain = open(this.chanKeys(c.id).key, item.v);
        if (plain) await this.onPayload(c, JSON.parse(plain.toString()) as Payload, null);
      }
    } catch (e) {
      this.platform.log?.('poll failed', e);
    } finally {
      this.polling.delete(c.id);
      this.nextPoll.set(c.id, Date.now() + this.pollInterval(c));
    }
  }

  private pollInterval(c: Contact) {
    const now = Date.now();
    if (c.inPartial || (c.outFrames.length && c.outFrames[0][0] <= c.peerAck + 4)) return 2000; // mid-transfer
    if (this.activeChat && this.recipientsOf(this.activeChat).includes(c.id)) return 3000;
    if (c.outFrames.length || now - c.lastActivity < 5 * 60_000) return 6000;
    if (now - c.lastActivity < 24 * 3600_000) return 30_000;
    return 90_000;
  }

  private onDirect(b: Buffer, from: { host: string; port: number }) {
    const id = idFromKey(b.subarray(2, 34));
    const c = this.contacts.get(id);
    if (!c || c.blocked) return;
    const plain = open(this.chanKeys(id).key, b.subarray(34));
    if (!plain) return;
    let p: Payload;
    try {
      p = JSON.parse(plain.toString());
    } catch {
      return;
    }
    c.direct = { host: from.host, port: from.port, t: Date.now() };
    this.onPayload(c, p, from);
  }

  private async onPayload(c: Contact, p: Payload, direct: { host: string; port: number } | null) {
    const now = Date.now();
    c.lastSeen = Math.max(c.lastSeen ?? 0, Math.min(now, direct ? now : p.t));
    if (p.n && typeof p.n === 'string') {
      const n = p.n.slice(0, 40);
      if (c.theirName !== n) {
        if (!c.name || c.name === c.theirName || c.name === c.id.slice(0, 8)) {
          c.name = n;
          const chat = this.chats.get(c.id);
          if (chat) chat.title = n;
        }
        c.theirName = n;
      }
    }
    if (p.e && typeof p.e === 'string') {
      const [host, port] = p.e.split(':');
      if (host && Number(port)) c.endpoint = { host, port: Number(port), t: Math.min(now, p.t) };
    }
    if (direct && p.ty) c.typingUntil = now + 5000;
    // their ack of my frames
    if (typeof p.a === 'number' && p.a > c.peerAck) {
      c.peerAck = Math.min(p.a, c.outSeq);
      c.outFrames = c.outFrames.filter((f) => f[0] > c.peerAck);
      c.ringUntil = undefined;
      if (c.outFrames.length) this.dirty.add(c.id); // window moved: publish the next frames
      this.onAckChange(c);
    }
    if (typeof p.r === 'number' && p.r > c.peerRead) {
      c.peerRead = Math.min(p.r, c.outSeq);
      this.onAckChange(c);
    }
    // in-order reassembly of their frames
    let got = false;
    for (const f of (p.f ?? []).slice().sort((x, y) => x[0] - y[0])) {
      if (!Array.isArray(f) || f[0] !== c.inNext) continue;
      got = true;
      c.inPartial += String(f[1]);
      c.inNext++;
      if (!f[2]) {
        const text = c.inPartial;
        c.inPartial = '';
        try {
          await this.onLogical(c, JSON.parse(text) as Logical, c.inNext - 1);
        } catch (e) {
          this.platform.log?.('bad logical message', e);
        }
      }
    }
    if (got) {
      c.lastActivity = now;
      c.ringUntil = undefined;
      this.dirty.add(c.id);
    }
    if (direct && (got || p.p)) this.sendDirect(c);
    this.saveMeta();
    this.emit();
  }

  private async onLogical(c: Contact, m: Logical, fseq: number) {
    if (c.blocked) return;
    switch (m.t) {
      case 'msg': {
        let chatId = c.id;
        if (m.g) {
          chatId = 'g_' + String(m.g);
          const chat = this.chats.get(chatId);
          if (!chat || !chat.members?.includes(c.id) || chat.left) return;
        } else {
          if (c.hidden || !this.chats.has(c.id)) {
            // first message from someone: show it, as a request unless we added them
            const chat = this.ensureChat(c.id, 'direct', c.name);
            chat.request = !c.accepted;
            c.hidden = false;
          }
        }
        const list = await this.messages(chatId);
        if (list.some((x) => x.id === m.id && x.from === c.id)) return;
        const msg: Message = {
          id: String(m.id),
          chatId,
          from: c.id,
          ts: Math.min(Number(m.ts) || Date.now(), Date.now()),
          kind: m.img ? 'image' : 'text',
          text: typeof m.x === 'string' ? m.x : undefined,
          replyTo: m.rp,
          fseq,
        };
        if (m.img) msg.image = { manifest: m.img.manifest, key: m.img.key, size: m.img.size, w: m.img.w, h: m.img.h, progress: 0 };
        list.push(msg);
        list.sort((a, b) => a.ts - b.ts);
        const chat = this.chats.get(chatId)!;
        chat.updatedAt = Math.max(chat.updatedAt, msg.ts);
        chat.last = { text: preview(msg), from: c.id, ts: msg.ts };
        if (this.activeChat === chatId) this.markRead(chatId);
        else chat.unread++;
        this.saveMsgs(chatId);
        if (msg.image) this.fetchImage(chatId, msg, c.id);
        if (this.activeChat !== chatId) this.notify?.(chat, msg);
        break;
      }
      case 'grp': {
        const chatId = 'g_' + String(m.g);
        const existing = this.chats.get(chatId);
        if (existing && existing.admin !== c.id && !existing.members?.includes(c.id)) return;
        if (!Array.isArray(m.m) || !m.m.includes(this.myId)) return;
        const chat = this.ensureChat(chatId, 'group', String(m.n).slice(0, 60));
        const added = (m.m as string[]).filter((x) => !(existing?.members ?? []).includes(x));
        chat.title = String(m.n).slice(0, 60);
        chat.members = (m.m as string[]).filter((x) => keyFromId(x));
        chat.admin = existing?.admin ?? m.ad ?? c.id;
        chat.left = false;
        for (const id of chat.members) if (id !== this.myId) this.ensureContact(id);
        const text = existing
          ? added.length
            ? `${this.displayName(c.id)} добавил(а): ${added.map((x) => this.displayName(x)).join(', ')}`
            : null
          : `${this.displayName(c.id)} добавил(а) вас в группу «${chat.title}»`;
        if (text) {
          this.addSystem(chatId, text);
          chat.last = { text, from: 'system', ts: Date.now() };
          chat.updatedAt = Date.now();
        }
        break;
      }
      case 'leave': {
        const chatId = 'g_' + String(m.g);
        const chat = this.chats.get(chatId);
        if (!chat?.members?.includes(c.id)) return;
        chat.members = chat.members.filter((x) => x !== c.id);
        this.addSystem(chatId, `${this.displayName(c.id)} покинул(а) группу`);
        break;
      }
      case 'got': {
        const s = this.seeds.get(String(m.id));
        if (s) {
          s.recipients.delete(c.id);
          if (!s.recipients.size) this.seeds.delete(String(m.id));
        }
        break;
      }
    }
    this.saveMeta();
  }

  private addSystem(chatId: string, text: string) {
    this.messages(chatId).then((list) => {
      list.push({ id: hex(randomBytes(8)), chatId, from: 'system', ts: Date.now(), kind: 'system', text });
      this.saveMsgs(chatId);
      this.emit();
    });
  }

  private markSent(c: Contact) {
    this.updateStatuses(c, true);
  }

  private onAckChange(c: Contact) {
    this.updateStatuses(c, false);
  }

  private updateStatuses(c: Contact, sentNow: boolean) {
    for (const chatId of this.chatsWith(c.id)) {
      const list = this.msgs.get(chatId);
      if (!list) {
        this.messages(chatId).then(() => this.updateStatuses(c, sentNow));
        continue;
      }
      if (sentNow) for (const m of list) if (m.from === 'me' && m.status === 'sending' && m.targets?.[c.id]) m.status = 'sent';
      this.refreshStatus(chatId);
    }
  }

  private chatsWith(id: string): string[] {
    const out: string[] = [];
    for (const ch of this.chats.values()) if (ch.id === id || ch.members?.includes(id)) out.push(ch.id);
    return out;
  }

  private refreshStatus(chatId: string) {
    const list = this.msgs.get(chatId);
    const chat = this.chats.get(chatId);
    if (!list || !chat) return;
    let changed = false;
    for (const m of list) {
      if (m.from !== 'me' || !m.targets) continue;
      const ids = Object.keys(m.targets);
      if (!ids.length) continue;
      const cs = ids.map((id) => this.contacts.get(id)!).filter(Boolean);
      let st: MsgStatus = m.status ?? 'sending';
      if (cs.every((c) => c.peerAck >= m.targets![c.id])) st = 'delivered';
      if (chat.kind === 'direct' && cs.every((c) => c.peerRead >= m.targets![c.id])) st = 'read';
      if (rank(st) > rank(m.status)) {
        m.status = st;
        changed = true;
      }
    }
    const lastMine = [...list].reverse().find((m) => m.from === 'me');
    if (chat.last && lastMine && chat.last.from === 'me') chat.last.status = lastMine.status;
    if (changed) {
      this.saveMsgs(chatId);
      this.saveMeta();
      this.emit();
    }
  }

  // ------------------------------------------------------------------ direct UDP
  private isDirectFresh(c: Contact) {
    const now = Date.now();
    return (!!c.direct && now - c.direct.t < 120_000) || (!!c.endpoint && now - c.endpoint.t < 10 * 60_000);
  }

  private sendDirect(c: Contact, extra: Partial<Payload> = {}) {
    if (!this.sock || this.platform.disableDirect) return;
    const targets: { host: string; port: number }[] = [];
    const now = Date.now();
    if (c.direct && now - c.direct.t < 120_000) targets.push(c.direct);
    if (c.endpoint && now - c.endpoint.t < 10 * 60_000 && !(c.direct && c.direct.host === c.endpoint.host && c.direct.port === c.endpoint.port))
      targets.push(c.endpoint);
    if (!targets.length) return;
    const pkt = Buffer.concat([MAGIC, this.me.publicKey, this.buildPayload(c, DIRECT_PLAIN_LIMIT, extra)]);
    for (const t of targets) {
      try {
        this.sock.send(pkt, t.port, t.host);
      } catch {}
    }
  }

  // ------------------------------------------------------------------ images
  private async putPieces(items: Buffer[], onOne?: () => void) {
    let i = 0;
    const worker = async () => {
      while (i < items.length) {
        const it = items[i++];
        for (let attempt = 0; attempt < 3; attempt++) {
          const r = await this.dht.putImmutable(it).catch(() => ({ stored: 0 }));
          if (r.stored > 0) break;
        }
        onOne?.();
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
  }

  private async fetchImage(chatId: string, msg: Message, from: string) {
    if (!msg.image || msg.image.uri || this.transfers.has(msg.id)) return;
    this.transfers.add(msg.id);
    try {
      const img = msg.image;
      const targets: Buffer[] = [];
      for (const m of img.manifest) {
        const item = await this.retryGet(Buffer.from(m, 'hex'));
        if (!item) throw new Error('manifest unavailable');
        for (let i = 0; i + 20 <= item.length; i += 20) targets.push(item.subarray(i, i + 20));
      }
      const pieces: Buffer[] = new Array(targets.length);
      let next = 0;
      let done = 0;
      const worker = async () => {
        while (next < targets.length) {
          const idx = next++;
          const p = await this.retryGet(targets[idx]);
          if (!p) throw new Error('piece unavailable');
          pieces[idx] = p;
          img.progress = ++done / targets.length;
          this.emit();
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      const ct = Buffer.concat(pieces);
      const plain = nacl.secretbox.open(ct, new Uint8Array(24), Buffer.from(img.key, 'base64'));
      if (!plain) throw new Error('decrypt failed');
      img.uri = await this.platform.saveFile(`img_${img.manifest[0]}.jpg`, plain);
      delete img.progress;
      const c = this.contacts.get(from);
      if (c) this.enqueue(c, { t: 'got', id: msg.id });
    } catch (e) {
      this.platform.log?.('image fetch failed', e);
      if (msg.image) msg.image.progress = -1; // UI offers retry
    } finally {
      this.transfers.delete(msg.id);
      this.saveMsgs(chatId);
      this.emit();
    }
  }

  isTransferring(msgId: string) {
    return this.transfers.has(msgId);
  }

  retryImage(msg: Message) {
    if (msg.image && !msg.image.uri) {
      msg.image.progress = 0;
      this.fetchImage(msg.chatId, msg, msg.from);
      this.emit();
    }
  }

  private async retryGet(target: Buffer): Promise<Buffer | null> {
    for (let i = 0; i < 4; i++) {
      const v = await this.dht.getImmutable(target).catch(() => null);
      if (v) return v;
      await sleep(1500 * (i + 1));
    }
    return null;
  }

  // ------------------------------------------------------------------ main loop
  private tick() {
    if (!this.running) return;
    const now = Date.now();
    let polls = this.polling.size;
    const order = [...this.contacts.values()].filter((c) => !c.blocked).sort((a, b) => (this.nextPoll.get(a.id) ?? 0) - (this.nextPoll.get(b.id) ?? 0));
    for (const c of order) {
      if (polls >= 4) break;
      if ((this.nextPoll.get(c.id) ?? 0) <= now && !this.polling.has(c.id)) {
        polls++;
        this.poll(c);
      }
    }
    // periodic presence refresh
    for (const c of this.contacts.values()) {
      if (c.blocked || (!c.outSeq && c.inNext === 1)) continue;
      const recent = now - c.lastActivity < 24 * 3600_000;
      if (now - c.lastPublish > (recent ? 4 * 60_000 : 25 * 60_000)) this.dirty.add(c.id);
      if (c.ringUntil && c.ringUntil > now && c.dhtSeqIn === 0 && now - (c.lastRing ?? 0) > 3 * 60_000 && !this.publishing.has(c.id)) this.dirty.add(c.id);
    }
    let pubs = this.publishing.size;
    for (const id of [...this.dirty]) {
      if (pubs >= 3) break;
      if (!this.publishing.has(id)) {
        pubs++;
        this.publish(id);
      }
    }
    if (now - this.lastDoorbell > 45_000) this.checkDoorbell().catch(() => {});
    if (now - this.lastPing > 15_000) {
      this.lastPing = now;
      for (const c of this.contacts.values()) {
        if (!c.blocked && this.isDirectFresh(c) && now - c.lastActivity < 30 * 60_000) this.sendDirect(c, { p: 1 });
      }
    }
    for (const [id, s] of this.seeds) {
      if (now > s.until) this.seeds.delete(id);
      else if (now - s.last > 50 * 60_000) {
        s.last = now;
        this.putPieces(s.pieces);
      }
    }
    if (now - this.lastNodeSave > 5 * 60_000 && this.dht.nodeCount > 20) {
      this.lastNodeSave = now;
      this.platform.kv.set('dht:nodes', JSON.stringify(this.dht.exportNodes()));
    }
    // typing indicators expire
    for (const c of this.contacts.values()) if (c.typingUntil && c.typingUntil < now) ((c.typingUntil = undefined), this.emit());
  }

  // ------------------------------------------------------------------ state helpers
  private ensureContact(id: string, name?: string): Contact {
    let c = this.contacts.get(id);
    if (!c) {
      c = {
        id,
        name: name || id.slice(0, 8),
        theirName: name,
        hidden: true,
        accepted: true,
        createdAt: Date.now(),
        outSeq: 0,
        outFrames: [],
        peerAck: 0,
        peerRead: 0,
        inNext: 1,
        inPartial: '',
        readUpTo: 0,
        dhtSeqOut: 0,
        dhtSeqIn: 0,
        lastPublish: 0,
        lastActivity: Date.now(),
      };
      this.contacts.set(id, c);
      this.nextPoll.set(id, 0);
    }
    return c;
  }

  /** Contact we write to who may not know us yet: ring their doorbell until they answer. */
  private ringable(id: string): Contact {
    const c = this.ensureContact(id);
    if (c.dhtSeqIn === 0 && !c.direct) c.ringUntil = Date.now() + 3 * 24 * 3600_000;
    return c;
  }

  private ensureChat(id: string, kind: Chat['kind'], title: string): Chat {
    let chat = this.chats.get(id);
    if (!chat) {
      chat = { id, kind, title, updatedAt: Date.now(), unread: 0 };
      this.chats.set(id, chat);
    }
    return chat;
  }

  private saveMeta() {
    this.pendingSave.add('meta');
    this.scheduleSave();
  }

  private saveMsgs(chatId: string) {
    this.pendingSave.add('msgs:' + chatId);
    this.scheduleSave();
  }

  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flushSave(), 400);
  }

  async flushSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const keys = [...this.pendingSave];
    this.pendingSave.clear();
    const kv = this.platform.kv;
    for (const k of keys) {
      if (k === 'meta') {
        await kv.set('contacts', JSON.stringify([...this.contacts.values()]));
        await kv.set('chats', JSON.stringify([...this.chats.values()]));
      } else {
        const list = this.msgs.get(k.slice(5));
        if (list) await kv.set(k, JSON.stringify(list));
      }
    }
  }
}

function rank(s?: MsgStatus) {
  return s ? ['failed', 'sending', 'sent', 'delivered', 'read'].indexOf(s) : -1;
}

function preview(m: Message) {
  if (m.kind === 'image') return '📷 Фото';
  return (m.text ?? '').slice(0, 120);
}

function encodeStr(b: Buffer) {
  return Buffer.concat([Buffer.from(`${b.length}:`), b]);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

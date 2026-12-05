export type MsgStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface ImageInfo {
  /** Immutable DHT targets (hex) of the manifest items listing the encrypted pieces. */
  manifest: string[];
  key: string; // base64 file key
  size: number; // ciphertext size
  w: number;
  h: number;
  uri?: string; // local file once available
  progress?: number; // 0..1 upload or download
}

export interface Message {
  id: string;
  chatId: string;
  from: string; // 'me' or contact id
  ts: number;
  kind: 'text' | 'image' | 'system';
  text?: string;
  image?: ImageInfo;
  replyTo?: string;
  status?: MsgStatus; // for outgoing
  /** outgoing: last frame seq per recipient */
  targets?: Record<string, number>;
  /** incoming: last frame seq in the sender's stream */
  fseq?: number;
}

export interface Chat {
  id: string;
  kind: 'direct' | 'group';
  title: string;
  members?: string[]; // group member ids (including me)
  admin?: string;
  updatedAt: number;
  unread: number;
  last?: { text: string; from: string; ts: number; status?: MsgStatus };
  /** contact request from a stranger that I did not accept yet */
  request?: boolean;
  left?: boolean;
}

export type Frame = [seq: number, data: string, more: 0 | 1];

export interface Contact {
  id: string;
  name: string; // my label (or their self-reported name)
  theirName?: string;
  hidden?: boolean; // known only as group member
  accepted: boolean;
  blocked?: boolean;
  createdAt: number;
  // outgoing reliable stream
  outSeq: number;
  outFrames: Frame[];
  peerAck: number;
  peerRead: number;
  // incoming reliable stream
  inNext: number;
  inPartial: string;
  readUpTo: number;
  // DHT mailbox bookkeeping
  dhtSeqOut: number;
  dhtSeqIn: number;
  lastPublish: number;
  // presence & direct transport
  lastSeen?: number;
  endpoint?: { host: string; port: number; t: number };
  direct?: { host: string; port: number; t: number };
  typingUntil?: number;
  /** we still need to ring their doorbell (they may not know us yet) */
  ringUntil?: number;
  lastRing?: number;
  lastActivity: number;
}

export interface Profile {
  name: string;
  about: string;
  secretKey: string; // base64 ed25519 secret key
  port: number;
}

export interface KV {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface UdpSocketLike {
  send(buf: Uint8Array, port: number, host: string): void;
  close(): void;
  port: number;
}

export interface Platform {
  kv: KV;
  openUdp(port: number, onMessage: (buf: Uint8Array, from: { host: string; port: number }) => void): Promise<UdpSocketLike>;
  /** persist media; returns a uri usable by <Image> */
  saveFile(name: string, bytes: Uint8Array): Promise<string>;
  readFile(uri: string): Promise<Uint8Array>;
  bootstrap?: { host: string; port: number }[];
  serveDht?: boolean;
  /** testing: disable the direct UDP path to force DHT-only delivery */
  disableDirect?: boolean;
  log?: (...a: unknown[]) => void;
}

// Identity & end-to-end encryption.
// - ed25519 identity key (also signs BEP 44 mutable DHT items)
// - X25519 (converted from ed25519) Diffie-Hellman for pairwise shared secrets
// - XSalsa20-Poly1305 (NaCl secretbox/box) for all payloads
import nacl from 'tweetnacl';
import ed2curve from 'ed2curve';
import { Buffer, b32decode, b32encode, sha256 } from './bytes';

export interface Identity {
  publicKey: Buffer; // ed25519, 32 bytes
  secretKey: Buffer; // ed25519, 64 bytes
}

export function setRandomSource(fn: (n: number) => Uint8Array) {
  nacl.setPRNG((x: Uint8Array, n: number) => {
    const r = fn(n);
    for (let i = 0; i < n; i++) x[i] = r[i];
  });
}

export const randomBytes = (n: number) => Buffer.from(nacl.randomBytes(n));

export function newIdentity(): Identity {
  const kp = nacl.sign.keyPair();
  return { publicKey: Buffer.from(kp.publicKey), secretKey: Buffer.from(kp.secretKey) };
}

export function identityFromSeed(seed: Uint8Array): Identity {
  const kp = nacl.sign.keyPair.fromSeed(seed);
  return { publicKey: Buffer.from(kp.publicKey), secretKey: Buffer.from(kp.secretKey) };
}

export const sign = (msg: Uint8Array, secretKey: Uint8Array) => Buffer.from(nacl.sign.detached(msg, secretKey));
export const verify = (msg: Uint8Array, sig: Uint8Array, pub: Uint8Array) => {
  try {
    return nacl.sign.detached.verify(msg, sig, pub);
  } catch {
    return false;
  }
};

/** Public user id: base32 of the ed25519 public key (52 chars). */
export const idFromKey = (pub: Uint8Array) => b32encode(pub);
export function keyFromId(id: string): Buffer | null {
  const k = b32decode(id.trim().replace(/^andromeda:\/\/(add\/)?/i, '').split(/[?#]/)[0]);
  return k.length === 32 ? k : null;
}

export function sharedSecret(me: Identity, theirPub: Uint8Array): Buffer {
  const theirCurve = ed2curve.convertPublicKey(theirPub);
  if (!theirCurve) throw new Error('invalid peer key');
  const myCurve = ed2curve.convertSecretKey(me.secretKey);
  return Buffer.from(nacl.box.before(theirCurve, myCurve));
}

export function seal(key: Uint8Array, plain: Uint8Array): Buffer {
  const nonce = nacl.randomBytes(24);
  return Buffer.concat([Buffer.from(nonce), Buffer.from(nacl.secretbox(plain, nonce, key))]);
}

export function open(key: Uint8Array, data: Uint8Array): Buffer | null {
  if (data.length < 24 + 16) return null;
  const r = nacl.secretbox.open(data.subarray(24), data.subarray(0, 24), key);
  return r ? Buffer.from(r) : null;
}

/** Anonymous box to a recipient (who learns the content but sender stays inside the payload). */
export function sealTo(recipientPub: Uint8Array, plain: Uint8Array): Buffer {
  const eph = nacl.box.keyPair();
  const nonce = nacl.randomBytes(24);
  const curve = ed2curve.convertPublicKey(recipientPub);
  if (!curve) throw new Error('invalid recipient');
  return Buffer.concat([
    Buffer.from(eph.publicKey),
    Buffer.from(nonce),
    Buffer.from(nacl.box(plain, nonce, curve, eph.secretKey)),
  ]);
}

export function openSealed(me: Identity, data: Uint8Array): Buffer | null {
  if (data.length < 32 + 24 + 16) return null;
  const r = nacl.box.open(
    data.subarray(56),
    data.subarray(32, 56),
    data.subarray(0, 32),
    ed2curve.convertSecretKey(me.secretKey),
  );
  return r ? Buffer.from(r) : null;
}

/** Keys and DHT locations for the pairwise channel between two users. */
export interface ChannelKeys {
  key: Buffer; // symmetric key for payloads
  outSalt: Buffer; // salt of my mailbox (I write, they read)
  inSalt: Buffer; // salt of their mailbox (they write, I read)
}

export function channelKeys(me: Identity, theirPub: Uint8Array): ChannelKeys {
  const s = sharedSecret(me, theirPub);
  return {
    key: sha256('andromeda/v1/key', s),
    outSalt: sha256('andromeda/v1/salt', s, me.publicKey).subarray(0, 16),
    inSalt: sha256('andromeda/v1/salt', s, theirPub).subarray(0, 16),
  };
}

/** Public "doorbell" slots where strangers can leave a sealed contact request. */
export const REQUEST_SLOTS = 6;
export function requestSlotIdentity(recipientPub: Uint8Array, slot: number): Identity {
  return identityFromSeed(sha256('andromeda/v1/request-slot', recipientPub, String(slot)));
}

export { Buffer };

// Web build is only a UI preview (browsers cannot open UDP sockets, so no DHT).
import { Platform } from '../core/types';
import { setRandomSource } from '../core/crypto';
import { seedDemo } from './demo';

setRandomSource((n) => crypto.getRandomValues(new Uint8Array(n)));

const mem = new Map<string, string>();
seedDemo(mem);

export const nativePlatform: Platform = {
  kv: {
    get: async (k) => mem.get(k) ?? null,
    set: async (k, v) => void mem.set(k, v),
    remove: async (k) => void mem.delete(k),
  },
  openUdp: async () => ({ port: 0, send: () => {}, close: () => {} }),
  saveFile: async (_n, bytes) => URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' })),
  readFile: async () => new Uint8Array(),
  bootstrap: [],
};

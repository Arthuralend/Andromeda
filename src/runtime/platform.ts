// React Native implementation of the engine's Platform: UDP sockets, SQLite KV, files.
import dgram from 'react-native-udp';
import Storage from 'expo-sqlite/kv-store';
import { File, Directory, Paths } from 'expo-file-system';
import * as ExpoCrypto from 'expo-crypto';
import { Buffer } from 'buffer';
import { Platform } from '../core/types';
import { setRandomSource } from '../core/crypto';

setRandomSource((n) => ExpoCrypto.getRandomBytes(n));

const mediaDir = () => {
  const d = new Directory(Paths.document, 'media');
  if (!d.exists) d.create({ intermediates: true });
  return d;
};

export const nativePlatform: Platform = {
  kv: {
    get: (k) => Storage.getItemAsync(k),
    set: (k, v) => Storage.setItemAsync(k, v),
    remove: async (k) => void (await Storage.removeItemAsync(k)),
  },
  openUdp: (port, onMessage) =>
    new Promise((resolve, reject) => {
      const sock = dgram.createSocket({ type: 'udp4' });
      let bound = false;
      sock.once('error', (e: Error) => {
        if (!bound) reject(e);
      });
      sock.on('message', (msg: Buffer, rinfo: { address: string; port: number }) =>
        onMessage(msg, { host: rinfo.address, port: rinfo.port }),
      );
      sock.bind(port, () => {
        bound = true;
        resolve({
          port: sock.address().port,
          send: (buf, p, host) => sock.send(Buffer.from(buf), 0, buf.length, p, host, () => {}),
          close: () => {
            try {
              sock.close();
            } catch {}
          },
        });
      });
    }),
  saveFile: async (name, bytes) => {
    const f = new File(mediaDir(), name);
    if (!f.exists) f.create();
    await f.write(bytes);
    return f.uri;
  },
  readFile: async (uri) => new File(uri).bytes(),
  log: __DEV__ ? (...a) => console.log('[andromeda]', ...a) : undefined,
};

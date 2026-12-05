import { useEffect, useState, useSyncExternalStore } from 'react';
import { Messenger } from '../core/messenger';
import { nativePlatform } from './platform';
import { showMessageNotification } from './notifications';

let instance: Messenger | null = null;
let starting: Promise<Messenger> | null = null;
let version = 0;
const outer = new Set<() => void>();

export async function hasAccount() {
  return Messenger.hasAccount(nativePlatform);
}

/** Create (with `name`) or load the local account and start networking. */
export function startEngine(name?: string, restoreKey?: string): Promise<Messenger> {
  if (instance) return Promise.resolve(instance);
  if (!starting) {
    starting = (async () => {
      const m = await new Messenger(nativePlatform).init(name, restoreKey);
      m.subscribe(() => {
        version++;
        outer.forEach((f) => f());
      });
      m.onNotify((chat, msg) => showMessageNotification(m, chat, msg));
      await m.start();
      instance = m;
      version++;
      outer.forEach((f) => f());
      return m;
    })().catch((e) => {
      starting = null;
      throw e;
    });
  }
  return starting;
}

export function getEngine(): Messenger | null {
  return instance;
}

export function engine(): Messenger {
  if (!instance) throw new Error('engine not started');
  return instance;
}

/** Re-render whenever engine state changes. */
export function useEngineVersion() {
  return useSyncExternalStore(
    (cb) => {
      outer.add(cb);
      return () => void outer.delete(cb);
    },
    () => version,
  );
}

/** Re-render every `ms` (for presence / "last seen" texts). */
export function useTicker(ms: number) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

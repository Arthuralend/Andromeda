import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'buffer';
import { makeSwarm, bindSocket } from './swarm';
import { Messenger } from '../src/core/messenger';
import { KV, Platform } from '../src/core/types';

function memKV(): KV {
  const m = new Map<string, string>();
  return {
    get: async (k) => m.get(k) ?? null,
    set: async (k, v) => void m.set(k, v),
    remove: async (k) => void m.delete(k),
  };
}

function platform(bootstrap: { host: string; port: number }[], disableDirect: boolean): Platform {
  const files = new Map<string, Uint8Array>();
  return {
    kv: memKV(),
    bootstrap,
    disableDirect,
    openUdp: async (_port, onMessage) => {
      const { sock, port } = await bindSocket((b, a) => onMessage(b, a));
      return { port, send: (b, p, h) => sock.send(b, p, h), close: () => sock.close() };
    },
    saveFile: async (name, bytes) => (files.set(name, bytes), 'mem://' + name),
    readFile: async (uri) => files.get(uri.slice(6))!,
  };
}

async function until(cond: () => boolean | Promise<boolean>, ms = 30000, what = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timeout waiting for ' + what);
}

for (const direct of [false, true]) {
  test(`chat end-to-end (${direct ? 'direct UDP + DHT' : 'DHT mailboxes only'})`, async () => {
    const swarm = await makeSwarm(30);
    const alice = await new Messenger(platform(swarm.bootstrap, !direct)).init('Alice');
    const bob = await new Messenger(platform(swarm.bootstrap, !direct)).init('Bob');
    const carol = await new Messenger(platform(swarm.bootstrap, !direct)).init('Carol');
    try {
      await Promise.all([alice.start(), bob.start(), carol.start()]);
      // Alice scans Bob's QR. Bob does not know Alice yet.
      const chatAB = alice.addContact(bob.inviteLink());
      alice.setActiveChat(chatAB);
      await alice.sendText(chatAB, 'Привет, Боб! ' + 'длинное сообщение '.repeat(60));
      // Alice rings Bob's doorbell; Bob checks his doorbell slots.
      await until(() => (alice as any).contacts.get(bob.myId).lastRing > 0, 20000, 'ring');
      await until(async () => (await (bob as any).checkDoorbell(), !!bob.contact(alice.myId)), 20000, 'doorbell');
      await until(async () => (await bob.messages(alice.myId)).length > 0, 90000, 'bob receives');
      const got = (await bob.messages(alice.myId))[0];
      assert.match(got.text!, /^Привет, Боб! длинное/);
      assert.equal(got.text!.length, 'Привет, Боб! '.length + 'длинное сообщение '.length * 60 - 1);
      assert.equal(bob.chats.get(alice.myId)?.request, true, 'shown as a request');
      assert.equal(bob.chats.get(alice.myId)?.title, 'Alice');
      bob.acceptRequest(alice.myId);
      bob.setActiveChat(alice.myId); // marks read
      await bob.sendText(alice.myId, 'Привет, Алиса 👋');
      await until(async () => (await alice.messages(chatAB)).some((m) => m.from === bob.myId), 30000, 'alice receives');
      await until(async () => (await alice.messages(chatAB))[0].status === 'read', 30000, 'read receipt');

      // Group with Carol, who never added anyone.
      const g = alice.createGroup('Туманность', [bob.myId, carol.myId]);
      await alice.sendText(g, 'Всем привет в группе');
      await until(async () => (await (carol as any).checkDoorbell(), carol.chats.has(g)), 40000, 'carol gets group');
      carol.setActiveChat(g);
      await until(async () => (await carol.messages(g)).some((m) => m.text === 'Всем привет в группе'), 40000, 'carol gets group msg');
      await carol.sendText(g, 'Я Кэрол');
      await until(async () => (await bob.messages(g)).some((m) => m.text === 'Я Кэрол'), 60000, 'bob gets carol msg in group');

      // Photo: pieces stored in the DHT as immutable items.
      const img = Buffer.alloc(5000);
      for (let i = 0; i < img.length; i++) img[i] = (i * 7) & 255;
      const sent = await alice.sendImage(chatAB, img, 10, 10);
      assert.equal(sent.image!.manifest.length, 1);
      await until(async () => !!(await bob.messages(alice.myId)).find((m) => m.kind === 'image')?.image?.uri, 60000, 'bob downloads photo');
      console.log('stats', alice.stats(), 'online?', alice.presence(bob.myId));
    } finally {
      await Promise.all([alice.stop(), bob.stop(), carol.stop()]);
      swarm.close();
    }
  });
}

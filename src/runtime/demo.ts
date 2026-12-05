// Demo data for the web UI preview only.
import nacl from 'tweetnacl';
import { Buffer } from 'buffer';
import { idFromKey } from '../core/crypto';
import type { Chat, Contact, Message } from '../core/types';

export function seedDemo(kv: Map<string, string>) {
  const now = Date.now();
  const me = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(7));
  kv.set('profile', JSON.stringify({ name: 'Артур', about: 'На связи через DHT 🌌', secretKey: Buffer.from(me.secretKey).toString('base64'), port: 0 }));
  const person = (seed: number, name: string, lastSeen: number): Contact => ({
    id: idFromKey(nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(seed)).publicKey),
    name,
    theirName: name,
    accepted: true,
    createdAt: now,
    outSeq: 10,
    outFrames: [],
    peerAck: 10,
    peerRead: 9,
    inNext: 10,
    inPartial: '',
    readUpTo: 9,
    dhtSeqOut: 1,
    dhtSeqIn: 1,
    lastPublish: now,
    lastActivity: now,
    lastSeen,
  });
  const anna = person(1, 'Анна', now - 5000);
  const max = person(2, 'Максим', now - 3 * 3600_000);
  const lena = person(3, 'Лена', now - 26 * 3600_000);
  const oleg = person(4, 'Олег', now - 40 * 60_000);
  kv.set('contacts', JSON.stringify([anna, max, lena, oleg]));
  const g = 'g_demo';
  const m = (chatId: string, from: string, minsAgo: number, text: string, status?: Message['status'], extra: Partial<Message> = {}): Message => ({
    id: Math.random().toString(16).slice(2),
    chatId,
    from,
    ts: now - minsAgo * 60_000,
    kind: 'text',
    text,
    status,
    ...extra,
  });
  const annaMsgs = [
    m(anna.id, 'system', 60 * 26, 'Контакт добавлен', undefined, { kind: 'system' }),
    m(anna.id, anna.id, 60 * 25, 'Привет! Это правда работает без серверов? 😮'),
    m(anna.id, 'me', 60 * 25 - 1, 'Да, сообщения лежат прямо в BitTorrent DHT, зашифрованные', 'read'),
    m(anna.id, anna.id, 14, 'Круто. Завтра в 10 у входа?'),
    m(anna.id, 'me', 12, 'Договорились 👍', 'read'),
    m(anna.id, anna.id, 3, 'Возьми, пожалуйста, зарядку'),
    m(anna.id, 'me', 1, 'Уже в рюкзаке', 'delivered'),
  ];
  const groupMsgs = [
    m(g, 'system', 120, 'Вы создали группу «Поход 🏕»', undefined, { kind: 'system' }),
    m(g, max.id, 95, 'Кто берёт палатку?'),
    m(g, oleg.id, 90, 'Я, у меня четырёхместная'),
    m(g, 'me', 33, 'Отлично, тогда я с едой', 'delivered'),
    m(g, max.id, 31, 'Выезжаем в 8:00'),
  ];
  const maxMsgs = [m(max.id, 'me', 60 * 3, 'Скинь, пожалуйста, ссылку на маршрут', 'sent')];
  const lenaMsgs = [m(lena.id, lena.id, 60 * 30, 'С днём рождения! 🎉🎂')];
  kv.set('msgs:' + anna.id, JSON.stringify(annaMsgs));
  kv.set('msgs:' + g, JSON.stringify(groupMsgs));
  kv.set('msgs:' + max.id, JSON.stringify(maxMsgs));
  kv.set('msgs:' + lena.id, JSON.stringify(lenaMsgs));
  const last = (l: Message[]) => {
    const x = l[l.length - 1];
    return { text: x.text!, from: x.from, ts: x.ts, status: x.status };
  };
  const chats: Chat[] = [
    { id: anna.id, kind: 'direct', title: 'Анна', updatedAt: annaMsgs[6].ts, unread: 0, last: last(annaMsgs) },
    { id: g, kind: 'group', title: 'Поход 🏕', members: [idFromKey(me.publicKey), max.id, oleg.id, anna.id], admin: idFromKey(me.publicKey), updatedAt: groupMsgs[4].ts, unread: 2, last: last(groupMsgs) },
    { id: max.id, kind: 'direct', title: 'Максим', updatedAt: maxMsgs[0].ts, unread: 0, last: last(maxMsgs) },
    { id: lena.id, kind: 'direct', title: 'Лена', updatedAt: lenaMsgs[0].ts, unread: 1, last: last(lenaMsgs) },
  ];
  kv.set('chats', JSON.stringify(chats));
}

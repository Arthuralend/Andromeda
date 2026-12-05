import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'buffer';
import { makeSwarm, bindSocket } from './swarm';
import { Dht } from '../src/core/dht/dht';
import { newIdentity } from '../src/core/crypto';
import { encode, decode } from '../src/core/bencode';

test('bencode roundtrip', () => {
  const v = { a: 1, b: Buffer.from('xyz'), c: [1, Buffer.from('q')], z: { y: 2 } };
  const d = decode(encode(v)) as any;
  assert.equal(d.a, 1);
  assert.equal(d.b.toString(), 'xyz');
  assert.equal(encode(v).toString(), 'd1:ai1e1:b3:xyz1:cli1e1:qe1:zd1:yi2eee');
});

test('BEP 44 mutable + immutable items through a local swarm', async () => {
  const swarm = await makeSwarm(24);
  try {
    let client!: Dht;
    const { sock } = await bindSocket((b, a) => client.handle(b, a));
    client = new Dht({ transport: { send: (b, p, h) => sock.send(b, p, h) }, bootstrap: swarm.bootstrap, queryTimeout: 800 });
    const id = newIdentity();
    const salt = Buffer.from('chan-salt');
    const { stored: n } = await client.putMutable(id, salt, Buffer.from('hello world'), 5);
    assert.ok(n >= 3, 'stored on ' + n);

    let reader!: Dht;
    const s2 = await bindSocket((b, a) => reader.handle(b, a));
    reader = new Dht({ transport: { send: (b, p, h) => s2.sock.send(b, p, h) }, bootstrap: swarm.bootstrap, queryTimeout: 800 });
    const got = await reader.getMutable(id.publicKey, salt);
    assert.equal(got?.v.toString(), 'hello world');
    assert.equal(got?.seq, 5);

    const r2 = await client.putMutable(id, salt, Buffer.from('second'), 3); // stale seq gets bumped
    assert.equal(r2.seq, 6);
    assert.equal((await reader.getMutable(id.publicKey, salt))?.v.toString(), 'second');
    assert.equal(await reader.getMutable(id.publicKey, salt, 6), null, 'nothing newer than seq 6');

    const { target } = await client.putImmutable(Buffer.from('blob'));
    assert.equal((await reader.getImmutable(target))?.toString(), 'blob');
    assert.ok(reader.externalAddress, 'learned external address');
    client.destroy(); reader.destroy(); sock.close(); s2.sock.close();
  } finally {
    swarm.close();
  }
});

test('BEP 44 official test vector (mutable with salt) verifies', async () => {
  const { signable } = await import('../src/core/dht/dht');
  const { verify } = await import('../src/core/crypto');
  const pub = Buffer.from('77ff84905a91936367c01360803104f92432fcd904a43511876df5cdf3e7e548', 'hex');
  const sig = Buffer.from(
    '6834284b6b24c3204eb2fea824d82f88883a3d95e8b4a21b8c0ded553d17d17ddf9a8a7104b1258f30bed3787e6cb896fca78c58f8e03b5f18f14951a87d9a08',
    'hex',
  );
  const msg = signable(Buffer.from('foobar'), 1, encode(Buffer.from('Hello World!')));
  assert.equal(msg.toString(), '4:salt6:foobar3:seqi1e1:v12:Hello World!');
  assert.ok(verify(msg, sig, pub));
  assert.equal(Dht.mutableTarget(pub, Buffer.from('foobar')).toString('hex'), '411eba73b6f087ca51a3795d9c8c938d365e32c1');
});

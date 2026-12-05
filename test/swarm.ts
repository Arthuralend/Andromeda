// Spins up a local swarm of full DHT nodes on 127.0.0.1 for tests.
import dgram from 'node:dgram';
import { Buffer } from 'buffer';
import { Dht, Addr } from '../src/core/dht/dht';

export interface SwarmNode {
  dht: Dht;
  sock: dgram.Socket;
  addr: Addr;
}

export async function bindSocket(onMsg: (b: Buffer, a: Addr) => void): Promise<{ sock: dgram.Socket; port: number }> {
  const sock = dgram.createSocket('udp4');
  sock.on('message', (m, r) => onMsg(Buffer.from(m), { host: r.address, port: r.port }));
  await new Promise<void>((res) => sock.bind(0, '127.0.0.1', () => res()));
  return { sock, port: sock.address().port };
}

export async function makeSwarm(n: number): Promise<{ nodes: SwarmNode[]; bootstrap: Addr[]; close: () => void }> {
  const nodes: SwarmNode[] = [];
  for (let i = 0; i < n; i++) {
    let dht!: Dht;
    const { sock, port } = await bindSocket((b, a) => dht.handle(b, a));
    const addr = { host: '127.0.0.1', port };
    dht = new Dht({
      serve: true,
      transport: { send: (buf, p, h) => sock.send(buf, p, h) },
      bootstrap: nodes.length ? [nodes[0].addr] : [],
      queryTimeout: 800,
    });
    nodes.push({ dht, sock, addr });
  }
  for (const nd of nodes.slice(1)) await nd.dht.bootstrapNow();
  for (const nd of nodes) await nd.dht.bootstrapNow();
  return {
    nodes,
    bootstrap: [nodes[0].addr, nodes[1].addr],
    close: () => nodes.forEach((x) => (x.dht.destroy(), x.sock.close())),
  };
}

// Plan 83, the direct link on the Mac app: the stack runs in the VM, whose ports Lima forwards to 127.0.0.1 only. This
// listens on the link address (never a wildcard) and pipes each connection to the same port on 127.0.0.1.
import net from 'node:net';
import os from 'node:os';
import dns from 'node:dns/promises';

export const LINK_PORTS = [4443, 8334];

// the address a link name listens on: an IPv4 as is, a name looked up; it must be one of this Mac's own addresses
export async function listenAddress(link: string): Promise<string> {
  const ip = net.isIPv4(link) ? link : (await dns.lookup(link, { family: 4 }).catch(() => null))?.address;
  if (!ip) throw new Error(`Cannot find ${link}.`);
  const own = Object.values(os.networkInterfaces()).some((l) => l?.some((i) => i.address === ip));
  if (!own) throw new Error(`${link} (${ip}) is not an address of this Mac.`);
  return ip;
}

export interface Forwarder {
  close(): void;
  servers: net.Server[];
}

// listens on host:port for each port and pipes to 127.0.0.1 (toPort(port)); a listen error goes to onError, the others keep going
export async function forward(host: string, ports: number[], onError: (e: Error) => void, toPort = (p: number) => p): Promise<Forwarder> {
  const servers = ports.map((port) => {
    const s = net.createServer((c) => {
      const t = net.connect(toPort(port), '127.0.0.1');
      const end = () => (c.destroy(), t.destroy());
      c.on('error', end).on('close', end);
      t.on('error', end).on('close', end);
      c.pipe(t);
      t.pipe(c);
    });
    s.on('error', (e) => onError(new Error(`Link ${host}:${port}: ${e.message}`)));
    return new Promise<net.Server>((res) => s.listen(port, host, () => res(s)).once('error', () => res(s)));
  });
  const all = await Promise.all(servers);
  return { close: () => all.forEach((s) => s.close()), servers: all };
}

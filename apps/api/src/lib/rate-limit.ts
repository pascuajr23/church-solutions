import { BlockList, isIP, isIPv6 } from 'node:net';
import type { Request } from 'express';
import { AppError } from './errors.js';

// https://www.cloudflare.com/ips/
const cloudflare = new BlockList();
for (const range of [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
]) {
  const [net, bits] = range.split('/') as [string, string];
  cloudflare.addSubnet(net, Number(bits), isIPv6(net) ? 'ipv6' : 'ipv4');
}

const privateRanges = new BlockList();
for (const range of [
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '100.64.0.0/10', // Tailscale
  '169.254.0.0/16',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
]) {
  const [net, bits] = range.split('/') as [string, string];
  privateRanges.addSubnet(net, Number(bits), isIPv6(net) ? 'ipv6' : 'ipv4');
}

function isTrustedProxy(remote: string | undefined): boolean {
  if (!remote) return true;
  const bare = remote.startsWith('::ffff:') ? remote.slice(7) : remote;
  const family = isIP(bare);
  return family !== 0 && privateRanges.check(bare, family === 6 ? 'ipv6' : 'ipv4');
}

/** The reverse proxy appends the real peer to X-Forwarded-For. Cloudflare's header counts only if that peer is Cloudflare. */
export function clientIp(req: Request): string {
  const remote = req.socket.remoteAddress;
  const peer =
    (isTrustedProxy(remote) && req.headers['x-forwarded-for']?.toString().split(',').at(-1)?.trim()) ||
    remote ||
    'unknown';
  const visitor = req.headers['cf-connecting-ip']?.toString().trim();
  const barePeer = peer.startsWith('::ffff:') ? peer.slice(7) : peer;
  const family = isIP(barePeer);
  return visitor &&
    isIP(visitor) !== 0 &&
    family !== 0 &&
    cloudflare.check(barePeer, family === 6 ? 'ipv6' : 'ipv4')
    ? visitor
    : peer;
}

const MAX_WINDOWS = 50_000;
const windows = new Map<string, { count: number; resetAt: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [key, w] of windows) if (w.resetAt < now) windows.delete(key);
}, 60_000).unref();

// shortcut: counts live in memory, move to a shared store when running more than one API container
export function rateLimit(bucket: string, ip: string, max: number, seconds = 60) {
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const w = windows.get(key);
  if (!w || w.resetAt < now) {
    if (!w && windows.size >= MAX_WINDOWS) {
      for (const [k, v] of windows) if (v.resetAt < now) windows.delete(k);
      if (windows.size >= MAX_WINDOWS) {
        const oldest = windows.keys().next().value;
        if (oldest !== undefined) windows.delete(oldest);
      }
    }
    windows.set(key, { count: 1, resetAt: now + seconds * 1000 });
  } else if (++w.count > max) throw new AppError('RATE_LIMITED');
}

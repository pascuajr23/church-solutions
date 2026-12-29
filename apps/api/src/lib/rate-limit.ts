import { BlockList, isIPv6 } from 'node:net';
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

/** The reverse proxy appends the real peer to X-Forwarded-For. Cloudflare's header counts only if that peer is Cloudflare. */
export function clientIp(req: Request): string {
  const peer =
    req.headers['x-forwarded-for']?.toString().split(',').at(-1)?.trim() ||
    req.socket.remoteAddress ||
    'unknown';
  const visitor = req.headers['cf-connecting-ip']?.toString();
  return visitor && cloudflare.check(peer, isIPv6(peer) ? 'ipv6' : 'ipv4') ? visitor : peer;
}

const windows = new Map<string, { count: number; resetAt: number }>();
setInterval(() => {
  for (const [key, w] of windows) if (w.resetAt < Date.now()) windows.delete(key);
}, 60_000).unref();

// shortcut: counts live in memory, move to a shared store when running more than one API container
export function rateLimit(bucket: string, ip: string, max: number, seconds = 60) {
  const key = `${bucket}:${ip}`;
  const w = windows.get(key);
  if (!w || w.resetAt < Date.now()) windows.set(key, { count: 1, resetAt: Date.now() + seconds * 1000 });
  else if (++w.count > max) throw new AppError('RATE_LIMITED');
}

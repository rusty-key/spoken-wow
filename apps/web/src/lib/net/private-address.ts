/**
 * Addresses the site must not be asked to call on somebody's behalf: itself, its private
 * neighbours, link-local (the cloud metadata service), carrier-grade NAT and reserved space.
 */
import "server-only";

import { BlockList, isIP } from "node:net";

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  PRIVATE.addSubnet(net, bits, "ipv4");
}
// A mapped address (::ffff:a.b.c.d) is checked against the IPv4 list by BlockList itself. The
// other IPv4-in-IPv6 forms, compatible, NAT64, 6to4 and Teredo, are refused whole: each can reach an
// IPv4 address that list refuses.
for (const [net, bits] of [
  ["::", 96], ["64:ff9b::", 96], ["2002::", 16], ["2001::", 32], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) {
  PRIVATE.addSubnet(net, bits, "ipv6");
}

/** Whether `address`, an IP literal, is private. Anything that is not an IP counts as private. */
export function isPrivateAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, "");
  const family = isIP(bare);
  if (family === 4) return PRIVATE.check(bare, "ipv4");
  if (family === 6) return PRIVATE.check(bare, "ipv6");
  return true;
}

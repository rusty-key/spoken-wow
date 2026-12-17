/**
 * A team admin names the host the site sends requests to, so it must not be one of the droplet's
 * own neighbours: loopback, the private ranges, link-local (the cloud metadata service) or
 * carrier-grade NAT. Checked when a bucket is saved and before every connection test. A name that
 * resolves elsewhere later (DNS rebinding) is not caught; the requests are signed S3 calls, whose
 * answers are never shown beyond a status line.
 *
 * SPOKEN_STORAGE_ALLOW_PRIVATE=1 lifts it, for a MinIO on a developer's own machine.
 */
import "server-only";

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { isPrivateAddress } from "@/lib/net/private-address";

export class PrivateHostError extends Error {
  constructor(host: string) {
    super(`${host} is a private or local address; a team's bucket must be reachable on the internet`);
    this.name = "PrivateHostError";
  }
}

export async function assertPublicHost(url: string, resolve: typeof lookup = lookup): Promise<void> {
  if (process.env.SPOKEN_STORAGE_ALLOW_PRIVATE === "1") return;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) throw new PrivateHostError(host);
  const addresses = isIP(host) ? [{ address: host }] : await resolve(host, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateAddress(address))) throw new PrivateHostError(host);
}

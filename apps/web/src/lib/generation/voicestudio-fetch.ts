/**
 * fetch for a collaborator's VoiceStudio service, refusing a private address whether the URL
 * writes it or a hostname resolves to it.
 *
 * Checked at connect time, on the addresses the socket will use: a name that answers with a
 * public address when saved and a private one later passes any earlier check.
 */
import "server-only";

import { lookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";

import { Agent, fetch as undiciFetch } from "undici";

import { isPrivateAddress } from "@/lib/net/private-address";

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

function publicLookup(hostname: string, options: { all?: boolean }, callback: LookupCallback): void {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, []);
    const refused = addresses.find((each) => isPrivateAddress(each.address));
    if (refused) {
      return callback(new Error(`${hostname} resolves to a private address (${refused.address})`), []);
    }
    if (options.all) return callback(null, addresses);
    const [first] = addresses;
    callback(null, first.address, first.family);
  });
}

const agent = new Agent({ connect: { lookup: publicLookup as never } });

export const publicFetch = (async (input: string, init?: RequestInit) => {
  // An IP literal never reaches the lookup.
  const host = new URL(input).hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && isPrivateAddress(host)) throw new Error(`${host} is a private address`);
  return undiciFetch(input, { ...(init as object), dispatcher: agent });
}) as unknown as typeof globalThis.fetch;

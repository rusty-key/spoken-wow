/**
 * fetch for a collaborator's VoiceStudio service, refusing any private address a hostname
 * resolves to.
 *
 * The saved URL's host is checked as written, which a public name pointing at 169.254.169.254
 * passes, and so does a name that answers with a public address when saved and a private one
 * later. Checking at connect time, on the addresses the socket will use, closes both.
 */
import "server-only";

import { lookup, type LookupAddress } from "node:dns";

import { Agent, fetch as undiciFetch } from "undici";

import { privateAddress } from "./voicestudio-connection";

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

function publicLookup(hostname: string, options: { all?: boolean }, callback: LookupCallback): void {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, []);
    const refused = addresses.find((each) => privateAddress(each.address));
    if (refused) {
      return callback(new Error(`${hostname} resolves to a private address (${refused.address})`), []);
    }
    if (options.all) return callback(null, addresses);
    const [first] = addresses;
    callback(null, first.address, first.family);
  });
}

const agent = new Agent({ connect: { lookup: publicLookup as never } });

export const publicFetch = ((input: string, init?: RequestInit) =>
  undiciFetch(input, { ...(init as object), dispatcher: agent })) as unknown as typeof globalThis.fetch;

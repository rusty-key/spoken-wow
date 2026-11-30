/**
 * A collaborator's own VoiceStudio service, stored sealed as this JSON so the credential path
 * carries one opaque string for every provider.
 *
 * The collaborator runs the service and puts it behind https themselves. The server fetches
 * the URL they give it, so a host that names this machine or its private network is refused:
 * that would be asking the server to call itself on somebody's behalf. A name is only checked
 * here as written; the addresses it resolves to are checked on every request.
 *
 * Free of server imports: the profile form validates with the same rules before it posts.
 */
export type VoiceStudioConnection = {
  /** The service root, https, without a trailing slash or /v1. */
  baseUrl: string;
  /** Sent as a bearer token when set. */
  apiKey: string;
  model: string;
  maxConcurrency: number;
};

export const VOICESTUDIO_DEFAULT_MODEL = "omnivoice";
export const VOICESTUDIO_DEFAULT_CONCURRENCY = 1;
export const VOICESTUDIO_MAX_CONCURRENCY = 8;

const MODEL = /^[A-Za-z0-9._:/-]{1,100}$/;

type Parsed = { connection: VoiceStudioConnection; error: null } | { connection: null; error: string };

function invalid(error: string): Parsed {
  return { connection: null, error };
}

function privateV4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Eight 16-bit groups, or null when `address` is not IPv6. */
function v6Groups(address: string): number[] | null {
  let text = address.toLowerCase();
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const parts = dotted[1].split(".").map(Number);
    if (parts.some((part) => part > 255)) return null;
    text = `${text.slice(0, -dotted[1].length)}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (half: string) => (half === "" ? [] : half.split(":"));
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map((group) => parseInt(group, 16));
}

const v4Of = (high: number, low: number) => `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;

function privateV6(address: string): boolean {
  const g = v6Groups(address);
  if (!g) return false;
  const zeros = (from: number, to: number) => g.slice(from, to).every((group) => group === 0);
  // Unspecified, loopback, and an IPv4 address written as IPv6 (compatible or mapped).
  if (zeros(0, 5) && (g[5] === 0 || g[5] === 0xffff)) {
    return (g[5] === 0 && g[6] === 0) || privateV4(v4Of(g[6], g[7]));
  }
  // NAT64 and 6to4 carry an IPv4 address that a gateway may forward to.
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return privateV4(v4Of(g[6], g[7]));
  if (g[0] === 0x2002) return privateV4(v4Of(g[1], g[2]));
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00;
}

/**
 * An IP address this server must not be asked to call: itself, a private or shared network,
 * link-local (the droplet's metadata service), or a reserved range. Used on the address as
 * written in the URL and again on every address a hostname resolves to.
 */
export function privateAddress(address: string): boolean {
  const bare = address.startsWith("[") ? address.slice(1, -1) : address;
  return bare.includes(":") ? privateV6(bare) : privateV4(bare);
}

export function serviceUrl(raw: string): { url: string; error: null } | { url: null; error: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { url: null, error: "the service URL is not a URL" };
  }
  if (url.protocol !== "https:") return { url: null, error: "the service URL must be https" };
  if (url.username || url.password) {
    return { url: null, error: "put the key in its own field, not in the URL" };
  }
  if (url.search || url.hash) return { url: null, error: "the service URL takes no query or fragment" };
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || privateAddress(host)) {
    return { url: null, error: "the service URL must name a public host, not this server or a private address" };
  }
  // The documented value is the service root. Forgiving of an OpenAI client base URL ending in
  // /v1, so requests do not become /v1/v1/…
  const path = url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "");
  return { url: `${url.origin}${path}`, error: null };
}

/** A connection from what the profile form sent, or why it cannot be one. */
export function parseConnection(input: {
  baseUrl?: unknown;
  apiKey?: unknown;
  model?: unknown;
  maxConcurrency?: unknown;
}): Parsed {
  if (typeof input.baseUrl !== "string" || input.baseUrl.trim() === "") {
    return invalid("a service URL is required");
  }
  const { url, error } = serviceUrl(input.baseUrl);
  if (error !== null) return invalid(error);

  const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";

  const model =
    typeof input.model === "string" && input.model.trim() !== ""
      ? input.model.trim()
      : VOICESTUDIO_DEFAULT_MODEL;
  if (!MODEL.test(model)) return invalid("the model name has characters a model name cannot");

  const concurrency =
    input.maxConcurrency === undefined || input.maxConcurrency === null || input.maxConcurrency === ""
      ? VOICESTUDIO_DEFAULT_CONCURRENCY
      : Number(input.maxConcurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > VOICESTUDIO_MAX_CONCURRENCY) {
    return invalid(`concurrency must be a whole number from 1 to ${VOICESTUDIO_MAX_CONCURRENCY}`);
  }

  return { connection: { baseUrl: url, apiKey, model, maxConcurrency: concurrency }, error: null };
}

export function encodeConnection(connection: VoiceStudioConnection): string {
  return JSON.stringify(connection);
}

/**
 * The stored connection, checked again: a row saved under older rules must not reach fetch.
 * Throws, like a row that will not open, so the caller reports it rather than reading "none".
 */
export function decodeConnection(stored: string): VoiceStudioConnection {
  let raw: unknown;
  try {
    raw = JSON.parse(stored);
  } catch {
    throw new Error("the stored VoiceStudio connection is not readable; set it again in your profile");
  }
  const { connection, error } = parseConnection((raw ?? {}) as Record<string, unknown>);
  if (error !== null) throw new Error(`the stored VoiceStudio connection is invalid: ${error}`);
  return connection;
}

/** What the profile shows of a stored connection: the host, which is not a secret. */
export function connectionHint(connection: VoiceStudioConnection): string {
  return new URL(connection.baseUrl).host;
}

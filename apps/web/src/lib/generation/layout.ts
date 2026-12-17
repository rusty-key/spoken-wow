/**
 * How a line is laid out for the generator that speaks it: what text it is sent, how it is cut
 * into requests, and so what a take of it hashes. Mostly the provider, except that fish.audio's
 * S3 models are sent lines differently from its S2 ones.
 *
 * The S2 shaping works around faults S3 does not have: a sob or a laugh where a paragraph breaks
 * or the voice changes, and cues it mostly ignores. Over 50 koKR test lines on the same
 * references, s3-pro-free made neither fault and performed the cues s2.1-pro-free let pass.
 *
 * Keyed by layout rather than by provider, a take is judged against what its own model would be
 * sent now, so moving between S2 and S3 leaves no take outdated, as moving between providers
 * does not.
 *
 * Free of server imports: the staleness check and the explorer both need it.
 */
import { PROVIDERS, type Provider, type TakeProvider } from "./providers";

export const LAYOUTS = [...PROVIDERS, "fish-s3"] as const;

export type Layout = (typeof LAYOUTS)[number];

export function isS3FishModel(model: string | null | undefined): boolean {
  return model === "s3-pro" || model === "s3-pro-free";
}

export function layoutOf(provider: Provider, modelId: string | null | undefined): Layout;
export function layoutOf(provider: TakeProvider, modelId: string | null | undefined): Layout | "import";
export function layoutOf(provider: TakeProvider, modelId: string | null | undefined): Layout | "import" {
  return provider === "fish" && isS3FishModel(modelId) ? "fish-s3" : provider;
}

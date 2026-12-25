import type { Lang } from "@/lib/lang";
import { scopeKey } from "@/lib/teams/store";

/**
 * A value per language, kept on globalThis and rebuilt when its version moves.
 *
 * On globalThis because `next dev` re-evaluates modules and each evaluation would otherwise
 * start empty; per language because a site switching between two would rebuild on every
 * other request if there were one slot. `version` is a stamp: a value derived from the
 * catalogue belongs in memoOn, since a slot holding the catalogue would keep it alive.
 *
 * A build that returns a promise is cached as the promise, so concurrent callers share one
 * build -- and dropped again if it rejects. Otherwise one timeout would be the answer for
 * that language until the tables next moved.
 */
export function memoByLang<T>(key: symbol, lang: string, version: string | null, build: () => T): T {
  const holder = globalThis as unknown as Record<symbol, Map<string, { version: unknown; value: T }>>;
  const memo = (holder[key] ??= new Map());
  const existing = memo.get(lang);
  if (existing && existing.version === version) return existing.value;
  const value = build();
  memo.set(lang, { version, value });
  if (value instanceof Promise) {
    value.catch(() => {
      if (memo.get(lang)?.value === value) memo.delete(lang);
    });
  }
  return value;
}

/** memoByLang for per-team data: one slot per team of `lang`, the acting one's, as scopeKey keeps them. */
export async function memoByTeamLang<T>(
  key: symbol,
  lang: Lang,
  version: string | null,
  build: () => T | Promise<T>,
): Promise<T> {
  return memoByLang(key, await scopeKey(lang), version, build);
}

/**
 * A value derived from `source` alone, kept only while `source` is reachable. A slot holding
 * `source` as its version would keep a replaced catalogue (~30 MB a language) alive.
 */
// Synchronous only: a rejected promise would be kept for as long as its source lives.
export function memoOn<S extends object, T>(key: symbol, source: S, build: () => T extends PromiseLike<unknown> ? never : T): T {
  const holder = globalThis as unknown as Record<symbol, WeakMap<S, T>>;
  const memo = (holder[key] ??= new WeakMap());
  if (memo.has(source)) return memo.get(source) as T;
  const value = build();
  memo.set(source, value);
  return value;
}

/**
 * One value per source, rebuilt when any of `deps` is no longer identical. An async build is
 * shared, and dropped if it rejects.
 */
export function memoOnWith<T>(key: symbol, source: object, deps: readonly unknown[], build: () => T): T {
  const slot = memoOn(key, source, () => ({}) as { held?: { deps: readonly unknown[]; value: T } });
  const { held } = slot;
  if (held && held.deps.length === deps.length && held.deps.every((dep, i) => dep === deps[i])) return held.value;
  const value = build();
  const fresh = { deps, value };
  slot.held = fresh;
  if (value instanceof Promise) {
    value.catch(() => {
      if (slot.held === fresh) slot.held = undefined;
    });
  }
  return value;
}

/** Drops every team's memoByTeamLang slot of `lang`. */
export function forgetLang(key: symbol, lang: Lang): void {
  const memo = (globalThis as unknown as Record<symbol, Map<string, unknown> | undefined>)[key];
  for (const slot of [...(memo?.keys() ?? [])]) if (slot.endsWith(`:${lang}`)) memo?.delete(slot);
}

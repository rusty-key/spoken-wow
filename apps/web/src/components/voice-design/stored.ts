/**
 * Browser storage for what the workbench keeps between visits. Storage can be blocked, and can hold
 * a value an older release wrote, so a read that fails is null and a write that fails is skipped.
 */
export function readStored(storage: () => Storage | undefined, key: string): unknown {
  try {
    return JSON.parse(storage()?.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

/** `null` removes the key. */
export function keepStored(storage: () => Storage | undefined, key: string, value: unknown): void {
  try {
    if (value === null) storage()?.removeItem(key);
    else storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // Blocked: the value lasts for this visit.
  }
}

export const local = () => window.localStorage;
export const session = () => window.sessionStorage;

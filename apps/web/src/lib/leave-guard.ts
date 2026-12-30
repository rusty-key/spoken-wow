/** Whether the page may be left, for navigation that is no link click: a switcher, signing out. */
const guards = new Set<() => boolean>();

export function guardLeaving(ask: () => boolean): () => void {
  guards.add(ask);
  return () => void guards.delete(ask);
}

export function mayLeave(): boolean {
  return [...guards].every((ask) => ask());
}

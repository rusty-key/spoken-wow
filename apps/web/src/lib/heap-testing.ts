import v8 from "node:v8";
import vm from "node:vm";

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc") as () => void;

export function liveHeap(): number {
  gc();
  gc();
  return process.memoryUsage().heapUsed;
}

/** A WeakRef keeps its target alive until the current job ends, so this waits a turn before collecting. */
export async function isCollected(make: () => object): Promise<boolean> {
  const ref = new WeakRef(make());
  await new Promise((resolve) => setImmediate(resolve));
  gc();
  return ref.deref() === undefined;
}

import v8 from "node:v8";
import vm from "node:vm";

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc") as () => void;

export function liveHeap(): number {
  gc();
  gc();
  return process.memoryUsage().heapUsed;
}

/**
 * A WeakRef keeps its target alive until the job that made it ends, and a busy test worker can
 * still hold it a turn later, so this collects over several turns before answering no.
 */
export async function isCollected(make: () => object): Promise<boolean> {
  const ref = new WeakRef(make());
  for (let turn = 0; turn < 10; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
    gc();
    if (ref.deref() === undefined) return true;
  }
  return false;
}

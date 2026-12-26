import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import type { ReleaseQueue } from "@/lib/releases/sections";

const POLL_MS = 15_000;

/**
 * The release queue as the page rendered it, kept current while the tab is shown. The page is
 * rendered again only when a run ends or starts: it counts every waiting version's lines, too
 * much for every check. `missed` is how many checks in a row got no answer.
 */
export function useReleaseQueue(rendered: ReleaseQueue): { queue: ReleaseQueue; missed: number } {
  const router = useRouter();
  const [polled, setPolled] = useState<{ over: ReleaseQueue; queue: ReleaseQueue } | null>(null);
  const [missed, setMissed] = useState(0);
  // An answer from before the page rendered again is older than what it rendered.
  const queue = polled?.over === rendered ? polled.queue : rendered;
  const shown = useRef(queue);
  useEffect(() => {
    shown.current = queue;
  }, [queue]);

  useEffect(() => {
    let gone = false;
    const check = async () => {
      if (document.hidden) return;
      const response = await fetch("/api/releases/queue", { cache: "no-store" }).catch(() => null);
      const next = response?.ok ? ((await response.json().catch(() => null)) as ReleaseQueue | null) : null;
      if (gone) return;
      if (!next) {
        setMissed((count) => count + 1);
        return;
      }
      setMissed(0);
      const was = shown.current;
      setPolled({ over: rendered, queue: next });
      if (was.active?.id !== next.active?.id || Object.keys(was.ahead).some((id) => !(id in next.ahead))) router.refresh();
    };
    const timer = setInterval(() => void check(), POLL_MS);
    const look = () => void check();
    document.addEventListener("visibilitychange", look);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [rendered, router]);

  return { queue, missed };
}

import { useState } from "react";

/**
 * Whether the page's one <audio> is sounding, for play buttons outside the transport bar.
 *
 * Spread `events` on an element around the player: React hands media events to ancestors.
 */
export function useSounding() {
  const [sounding, setSounding] = useState(false);
  const stopped = () => setSounding(false);
  return {
    sounding,
    events: {
      onPlay: () => setSounding(true),
      onPause: stopped,
      onEnded: stopped,
      // Neither a new src nor a file that will not load fires `pause`, so without these a
      // silent row would go on offering Pause.
      onEmptied: stopped,
      onError: stopped,
    },
  };
}

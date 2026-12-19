/**
 * Cloudflare answers 524 when the origin sends nothing for 100 seconds, so a slow answer sends its
 * headers at once and a space every few seconds; JSON ignores leading spaces. The 200 goes before
 * the work ends, so a failure is the `error` in the body.
 */
import { onShutdown } from "@/lib/shutdown";

const HOLD_INTERVAL_MS = 15_000;

export function heldOpen(work: () => Promise<unknown>, fail: (error: unknown) => Response): Response {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  let answered = false;
  let taken!: () => void;
  // A deploy's reload would otherwise end the worker mid-answer: the browser gets the spaces and
  // no body, and a remix already paid for at ElevenLabs is lost.
  const sent = new Promise<void>((resolve) => (taken = resolve));
  const release = onShutdown(() => sent);
  void sent.then(release);
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      // Next.js sends the headers with the first chunk, not before.
      controller.enqueue(encoder.encode(" "));
      timer = setInterval(() => controller.enqueue(encoder.encode(" ")), HOLD_INTERVAL_MS);
      let answer: string;
      try {
        answer = JSON.stringify(await work());
      } catch (error) {
        answer = await fail(error).text();
      } finally {
        clearInterval(timer);
      }
      answered = true;
      try {
        controller.enqueue(encoder.encode(answer));
      } catch {
        // The browser left, so the stream is cancelled; the work still had to finish.
        taken();
      }
    },
    // Asked for more only once the answer is out of the queue, so the process may exit now.
    pull(controller) {
      if (!answered) return;
      controller.close();
      taken();
    },
    cancel() {
      clearInterval(timer);
      if (answered) taken();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      // nginx would hold the spaces in its buffer and Cloudflare would still see nothing.
      "X-Accel-Buffering": "no",
    },
  });
}

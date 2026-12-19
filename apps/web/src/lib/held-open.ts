/**
 * A JSON answer that may take minutes. Cloudflare answers 524 when the origin sends nothing for
 * 100 seconds, whatever the route's own limit, so the headers go at once and a space every few
 * seconds until the answer is ready. JSON ignores the leading spaces. The status is sent before
 * the work ends, so it is always 200 and a failure is the `error` in the body.
 */
export const HOLD_INTERVAL_MS = 15_000;

export function heldOpen(work: () => Promise<Response>, intervalMs = HOLD_INTERVAL_MS): Response {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      // Next.js sends the headers with the first chunk, not before.
      controller.enqueue(encoder.encode(" "));
      timer = setInterval(() => controller.enqueue(encoder.encode(" ")), intervalMs);
      let answer: string;
      try {
        answer = await (await work()).text();
      } catch (error) {
        console.error("[held-open]", error);
        answer = JSON.stringify({ error: error instanceof Error ? error.message || error.name : String(error) });
      } finally {
        clearInterval(timer);
      }
      controller.enqueue(encoder.encode(answer));
      controller.close();
    },
    cancel() {
      clearInterval(timer);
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

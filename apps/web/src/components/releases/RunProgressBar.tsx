import { useUiText } from "@/components/UiTextProvider";
import type { RunProgress } from "@/lib/releases/log";
import { fill } from "@/lib/site-text/format";

/** How far a release run is: a bar over its steps, and the files its upload has sent. */
export default function RunProgressBar({ progress }: { progress: RunProgress | null }) {
  const t = useUiText();
  if (!progress) return null;
  const { at, of, files } = progress;
  const share = Math.min(1, (at - 1 + (files ? files.done / files.of : 0)) / of);
  return (
    <div>
      <div
        role="progressbar"
        aria-label={t.release.progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
        className="bg-muted h-1.5 overflow-hidden rounded-full"
      >
        <div
          className="bg-primary h-full rounded-full transition-[width] duration-700 ease-out"
          style={{ width: `${Math.max(4, share * 100)}%` }}
        />
      </div>
      <p className="text-muted-foreground mt-1.5 flex justify-between gap-x-3 text-xs tabular-nums">
        <span>{fill(t.releases.step, { at, of })}</span>
        {files && (
          <span>{fill(t.releases.filesUploaded, { done: files.done.toLocaleString("en-US"), of: files.of.toLocaleString("en-US") })}</span>
        )}
      </p>
    </div>
  );
}

"use client";

import { Loader2, Trash2 } from "lucide-react";
import { useState } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { withLang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import type { Design } from "@/lib/voice-design/types";

import { errorText, useActivity } from "./activity";
import { send, useWorkbench, useWorkbenchPlace } from "./context";
import InlineConfirm from "./InlineConfirm";
import type { SlotView } from "./Workbench";

/** Every version below its slot's newest whose voice is still in the viewer's ElevenLabs account. */
export function olderVoices(slots: SlotView[], viewerId: string): Design[] {
  return slots.flatMap((slot) =>
    slot.designs.slice(1).filter((design) => design.voiceId !== null && design.voiceDeletedAt === null && design.holderId === viewerId),
  );
}

/**
 * Frees the account's voice slots that old versions hold. Each goes through the version's own
 * delete, so a voice since made a slot's voice is refused rather than silenced.
 */
export default function DeleteOlder({ slots }: { slots: SlotView[] }) {
  const t = useUiText().voiceDesign;
  const { lang, viewer, updateDesign } = useWorkbench();
  const place = useWorkbenchPlace();
  const activity = useActivity();
  const [confirm, setConfirm] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const older = olderVoices(slots, viewer.id);

  async function deleteAll() {
    setConfirm(false);
    setLog([]);
    const job = activity.start({ label: fill(t.deleteOlder, { n: older.length }), slots: [], progress: { done: 0, total: older.length } });
    let failed = 0;
    // One at a time: two deletes in the same account would each list it while the other changes it.
    for (const [index, design] of older.entries()) {
      setProgress({ done: index, total: older.length });
      job.update({ slots: [design.slot], progress: { done: index, total: older.length } });
      try {
        const { design: updated } = await send<{ design: Design }>(withLang(place, `/api/voices/design/${design.id}/voice`), { method: "DELETE" });
        updateDesign(updated);
      } catch (err) {
        failed += 1;
        setLog((lines) => [...lines, `${design.slot} v${design.version}: ${errorText(err)}`]);
      }
    }
    setProgress(null);
    job.update({ slots: [] });
    job.end(failed > 0 ? fill(t.jobsFailed, { n: failed, total: older.length }) : undefined);
  }

  if (older.length === 0 && progress === null && log.length === 0) return null;
  return (
    <div className="vd-revise-all">
      <InlineConfirm
        question={fill(t.deleteOlderConfirm, { n: older.length })}
        label={t.deleteOlderGo}
        open={confirm}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void deleteAll()}
        trigger={
          <button
            type="button"
            className="bs-btn bs-btn-danger"
            title={t.deleteOlderTitle}
            disabled={progress !== null || older.length === 0}
            onClick={() => setConfirm(true)}
          >
            {progress ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
            {progress ? fill(t.deleteOlderProgress, { n: progress.done + 1, total: progress.total }) : fill(t.deleteOlder, { n: older.length })}
          </button>
        }
      />
      {log.length > 0 ? (
        <ul className="vd-import-log" role="alert">
          {log.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

"use client";

import ApiKeyRequiredDialog from "@/components/ApiKeyRequiredDialog";
import RegenerateDialog from "@/components/RegenerateDialog";

import type { StoryBatch } from "./useStoryBatch";

/** The price to agree to before a batch is queued, and what is missing when it cannot be. */
export function StoryBatchDialogs({ batch }: { batch: StoryBatch }) {
  return (
    <>
      <RegenerateDialog pending={batch.quote} status={batch.status} onConfirm={() => void batch.start()} onCancel={batch.forget} />
      <ApiKeyRequiredDialog message={batch.keyRequired} onClose={() => batch.setKeyRequired(null)} />
    </>
  );
}

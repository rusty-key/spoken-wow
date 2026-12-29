import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { StoriesPage } from "@/components/stories/StoriesPage";
import { StoryEditor } from "@/components/stories/StoryEditor";
import { BASE_LANG } from "@/lib/lang";
import { isStoryId } from "@/lib/stories/naming";
import { readStory } from "@/lib/stories/store";
import { zoneIds } from "@/lib/stories/zones";
import { aiAllowedIn } from "@/lib/teams/kind";

export const metadata: Metadata = { title: "Story · Spoken" };

export const dynamic = "force-dynamic";

export default function Page({ params }: { params: Promise<{ lang: string; id: string }> }) {
  return (
    <StoriesPage params={params}>
      {async () => {
        const { id } = await params;
        const stored = isStoryId(id) ? await readStory(id) : null;
        if (!stored) notFound();
        const { version, doc, archivedAt } = stored;
        return <StoryEditor key={id} initial={{ id, version, story: doc, archivedAt }} zones={[...zoneIds]} ai={await aiAllowedIn(BASE_LANG)} />;
      }}
    </StoriesPage>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";

import { StoriesPage } from "@/components/stories/StoriesPage";
import { StoryList } from "@/components/stories/StoryList";
import { listStories } from "@/lib/stories/store";
import { zoneIds } from "@/lib/stories/zones";

export const metadata: Metadata = { title: "Stories · Spoken" };

export const dynamic = "force-dynamic";

export default function Page({ params }: { params: Promise<{ lang: string }> }) {
  return (
    <StoriesPage params={params}>
      {async () => {
        const stories = (await Promise.all([listStories({ archived: false }), listStories({ archived: true })])).flat();
        return (
          // Suspense is required: StoryList calls useSearchParams().
          <Suspense>
            <StoryList stories={stories} zones={[...zoneIds]} />
          </Suspense>
        );
      }}
    </StoriesPage>
  );
}

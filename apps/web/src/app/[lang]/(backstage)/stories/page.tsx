import type { Metadata } from "next";
import { Suspense } from "react";

import { StoriesPage } from "@/components/stories/StoriesPage";
import { StoryList } from "@/components/stories/StoryList";
import { BASE_LANG } from "@/lib/lang";
import { clipCounts } from "@/lib/stories/clips";
import { listStories } from "@/lib/stories/store";
import { zoneIds } from "@/lib/stories/zones";
import { aiAllowedIn } from "@/lib/teams/kind";

export const metadata: Metadata = { title: "Stories · Spoken" };

export const dynamic = "force-dynamic";

export default function Page({ params }: { params: Promise<{ lang: string }> }) {
  return (
    <StoriesPage params={params}>
      {async () => {
        const [current, archived, clips] = await Promise.all([listStories({ archived: false }), listStories({ archived: true }), clipCounts()]);
        return (
          // Suspense is required: StoryList calls useSearchParams().
          <Suspense>
            <StoryList stories={[...current, ...archived]} zones={[...zoneIds]} clips={Object.fromEntries(clips)} ai={await aiAllowedIn(BASE_LANG)} />
          </Suspense>
        );
      }}
    </StoriesPage>
  );
}

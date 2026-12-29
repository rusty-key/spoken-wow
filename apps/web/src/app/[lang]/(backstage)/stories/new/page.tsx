import type { Metadata } from "next";

import { StoriesPage } from "@/components/stories/StoriesPage";
import { StoryEditor } from "@/components/stories/StoryEditor";
import { BASE_LANG } from "@/lib/lang";
import { zoneIds } from "@/lib/stories/zones";
import { aiAllowedIn } from "@/lib/teams/kind";

export const metadata: Metadata = { title: "New story · Spoken" };

export const dynamic = "force-dynamic";

export default function Page({ params }: { params: Promise<{ lang: string }> }) {
  return <StoriesPage params={params}>{async () => <StoryEditor initial={null} zones={[...zoneIds]} ai={await aiAllowedIn(BASE_LANG)} />}</StoriesPage>;
}

import type { Metadata } from "next";

import { StoriesPage } from "@/components/stories/StoriesPage";
import { StoryEditor } from "@/components/stories/StoryEditor";
import { zoneIds } from "@/lib/stories/zones";

export const metadata: Metadata = { title: "New story · Spoken" };

export const dynamic = "force-dynamic";

export default function Page({ params }: { params: Promise<{ lang: string }> }) {
  return <StoriesPage params={params}>{async () => <StoryEditor initial={null} zones={[...zoneIds]} />}</StoriesPage>;
}

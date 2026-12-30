import { withStoriesToken } from "@/lib/stories/api";
import { clipCounts } from "@/lib/stories/clips";
import { listStories } from "@/lib/stories/store";
import { invalid } from "@/lib/text-api/respond";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withStoriesToken(request, "read", async ({ lang }) => {
    const params = new URL(request.url).searchParams;
    for (const [name, value] of params) {
      if (name !== "archived") return invalid(`unknown parameter ${name}: this takes archived`);
      if (value !== "1") return invalid("archived must be 1, or left out");
    }
    const [items, counts] = await Promise.all([listStories({ archived: params.has("archived") }), clipCounts()]);
    return Response.json({ lang, items: items.map((item) => ({ ...item, clips: counts.get(item.id) ?? null })) });
  });
}

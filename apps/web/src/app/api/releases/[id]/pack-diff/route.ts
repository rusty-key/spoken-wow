import { requireCapability } from "@/lib/generation/authz";
import { viewerOf } from "@/lib/grants/store";
import { langParam } from "@/lib/lang-server";
import { releasableSections } from "@/lib/releases/access";
import { readPackDiff } from "@/lib/releases/droplet";
import { isSettled } from "@/lib/releases/sections";
import { runById } from "@/lib/releases/store";
import { ownerOrAll } from "@/lib/teams/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { lang, denied: unavailable } = await langParam(request);
  if (unavailable) return unavailable;
  const { session, denied } = await requireCapability("admin", lang);
  if (denied) return denied;
  const run = await runById((await context.params).id);
  const missing = () => new Response("No pack comparison for this release.", { status: 404 });
  if (!run || run.lang !== lang || run.kind !== "release" || !isSettled(run.state) ||
      run.teamId !== await ownerOrAll(lang)) return missing();
  if (!(await releasableSections(await viewerOf(session), lang)).includes(run.section)) return missing();
  const report = await readPackDiff(run.id);
  if (report === null) return missing();
  return new Response(report, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="pack-diff-${run.section}-${run.lang}.txt"`,
      "Cache-Control": "private, no-store",
    },
  });
}

/** The bulk run: measuring every line, making its variants on the admin's own key, approving them. */
import { storageRefusalResponse } from "@/lib/blobs/keep";
import { requireApiKey } from "@/lib/generation/authz";
import { ensureQueueRunning } from "@/lib/generation/boot";
import { requireInfill } from "@/lib/infill/guard";
import { approveAll, cancelRun, pauseRun, prepareRun, resumeRun, runStatus, startRun } from "@/lib/infill/variants";
import { getWallet } from "@/lib/voices/fish";

export const dynamic = "force-dynamic";

/** The page polls this, which is also what starts a run again after a deploy. */
export async function GET(request: Request) {
  const { denied } = await requireInfill(request);
  if (denied) return denied;
  ensureQueueRunning();
  return Response.json({ run: await runStatus() });
}

export async function POST(request: Request) {
  const { lang, session, denied } = await requireInfill(request);
  if (denied) return denied;
  ensureQueueRunning();
  const userId = session.user.id;
  const busy = () => Response.json({ error: "A run is already going. Reload the page." }, { status: 409 });
  const { action } = (await request.json().catch(() => null)) ?? {};
  switch (action) {
    case "measure":
      if (!(await prepareRun(userId))) return busy();
      break;
    case "trial":
    case "generate":
    case "resume": {
      const refused = await storageRefusalResponse(lang);
      if (refused) return refused;
      const { key, denied: noKey } = await requireApiKey(userId, "fish");
      if (noKey) return noKey;
      if (action === "resume") {
        await resumeRun(userId);
        break;
      }
      const wallet = await getWallet({ apiKey: key }).catch(() => null);
      if ((await startRun(userId, action === "trial", wallet?.credit ?? null)) === 0) {
        return Response.json({ error: "Nothing is left to make, or a run is already going." }, { status: 409 });
      }
      break;
    }
    case "pause":
      await pauseRun();
      break;
    case "cancel":
      await cancelRun();
      break;
    case "approve":
      await approveAll(userId);
      break;
    default:
      return Response.json({ error: "Unknown action." }, { status: 400 });
  }
  return Response.json({ run: await runStatus() });
}

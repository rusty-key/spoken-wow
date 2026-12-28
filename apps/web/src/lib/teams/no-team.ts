import "server-only";

import { langName } from "@/lib/lang";

import { NoTeamError } from "./store";

/** `work`, with a 403 for a caller who works in no team of the language, as one removed mid-request does not. */
export async function refusingNoTeam(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof NoTeamError)) throw error;
    return Response.json({ error: `You work in no ${langName(error.lang)} team.` }, { status: 403 });
  }
}

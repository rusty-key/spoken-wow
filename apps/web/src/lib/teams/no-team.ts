import "server-only";

import { langName } from "@/lib/lang";

import { NoTeamError } from "./store";

/** Answers a caller in no team of the language, such as one removed mid-request, with a 403 the page can show. */
export async function refusingNoTeam(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof NoTeamError)) throw error;
    return Response.json({ error: `You work in no ${langName(error.lang)} team.` }, { status: 403 });
  }
}

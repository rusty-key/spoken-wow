import { isStoryId, parseStoryLineId } from "./naming";
import { ONLY, type Selection } from "./plan";

export const MAX_IDS = 1000;

/** The selection a request asks for, or what is wrong with it. */
export function selectionOf(input: { ids: unknown; tellers: unknown; only: unknown }): Selection | { error: string } {
  const { ids, tellers, only = "needed" } = input;
  if (!Array.isArray(ids) || ids.length === 0) return { error: "name at least one story, line or clip" };
  if (ids.length > MAX_IDS) return { error: `at most ${MAX_IDS} ids per request` };
  const bad = ids.find((id) => typeof id !== "string" || !(isStoryId(id) || parseStoryLineId(id)));
  if (bad !== undefined) return { error: `${JSON.stringify(bad)} is not the id of a story, a line or a clip` };
  if (tellers !== undefined) {
    if (!Array.isArray(tellers) || tellers.length === 0) return { error: "tellers must list some, or be left out" };
    const wrong = tellers.find((each) => typeof each !== "string" || !/^[a-z0-9]+-(male|female)$/.test(each));
    if (wrong !== undefined) return { error: `${JSON.stringify(wrong)} is not a teller: use race-gender, as orc-male` };
  }
  const which = ONLY.find((each) => each === only);
  if (!which) return { error: `only must be ${ONLY.join(" or ")}` };
  return { ids, tellers, only: which };
}

import { redirect } from "next/navigation";

import { pageLang, pagePlace } from "@/lib/lang-server";
import { queryOf } from "@/lib/contributions/query";
import { localeHref } from "@/lib/lang";
import { isLineSource } from "@/lib/sections";

/** Quests is the section most reports are for; an old `?source=` link lands on its own tab. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const lang = await pageLang(params);
  const place = await pagePlace(lang);
  const query = queryOf(await searchParams);
  const source = query.get("source");
  query.delete("source");
  const section = isLineSource(source) ? source : "quests";
  redirect(localeHref(place, `/reports/${section}${query.size ? `?${query}` : ""}`));
}

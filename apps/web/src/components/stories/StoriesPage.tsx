import type { ReactNode } from "react";

import AudioPage, { AudioPageEmpty } from "@/components/catalogue/AudioPage";
import { requireBackstage, requireFeature } from "@/lib/backstage";
import { DEFAULT_GAME } from "@/lib/game";
import { BASE_LANG } from "@/lib/lang";
import { pageLang } from "@/lib/lang-server";
import { gameOf } from "@/lib/teams/store";

/** The frame and the guard of every story page. `children` is called only where stories exist. */
export async function StoriesPage({
  params,
  children,
}: {
  params: Promise<{ lang: string }>;
  children: () => Promise<ReactNode>;
}) {
  const lang = await pageLang(params);
  await requireBackstage(lang);
  await requireFeature("stories");
  return (
    <AudioPage lang={lang} section="stories">
      {lang !== BASE_LANG ? (
        <AudioPageEmpty>
          Stories are in English only for now.{" "}
          <a className="underline" href="/stories">
            Open them in English
          </a>
          .
        </AudioPageEmpty>
      ) : (await gameOf(lang)) !== DEFAULT_GAME ? (
        <AudioPageEmpty>Stories are for Classic teams only.</AudioPageEmpty>
      ) : (
        await children()
      )}
    </AudioPage>
  );
}

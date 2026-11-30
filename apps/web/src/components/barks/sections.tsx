import type { ExplorerSection, SectionWords } from "@/components/explorer/section";
import { FIELDS, filterParams, filtersFromParams, type LineFilters } from "@/lib/barks/filters";
import type { ResultLine } from "@/lib/barks/search";

export type BarksSection = ExplorerSection<ResultLine, LineFilters>;

/** `types` feeds the type dropdown; a type's value is its 1-based place in the list. */
export function barksSection(types: string[], words: SectionWords): BarksSection {
  return {
    source: "quests",
    narrated: null,
    api: "/api/barks",
    textApi: "text",
    audio: { route: "/api/quests", path: (line) => line.file },
    facetLabel: words.facet,
    facets: types.map((type, index) => ({ value: index + 1, label: type })),
    chip: (line) => line.type,
    shortText: false,
    labels: { name: words.name, text: words.text, search: words.search },
    ownLineText: words.ownLine,
    detail: (line) => (
      <>
        game file {line.gameFile}
        {line.sets.length > 0 && ` · set${line.sets.length > 1 ? "s" : ""} ${line.sets.join(", ")}`}
      </>
    ),
    filters: { fields: FIELDS, kinds: [], fromParams: filtersFromParams, toParams: filterParams },
  };
}

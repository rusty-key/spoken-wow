import { bosses } from "./bosses";
import { places } from "./places";
import { quests } from "./quests";
import { readables } from "./readables";
import type { LineSource } from "@/lib/sections";

import type { SectionApi } from "./types";

export const sections: Record<LineSource, SectionApi> = { places, bosses, readables, quests };

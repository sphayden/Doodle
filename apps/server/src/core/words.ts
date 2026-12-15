import type { Settings } from "@doodle/protocol";
import { bank } from "../words/bank";

export function wordPool(settings: Settings): string[] {
  return [...new Set([...settings.categories.flatMap((id) => bank[id]), ...settings.customWords])];
}

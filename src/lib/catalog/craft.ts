import observations from "./wangdi.json";

type Recipe = { fees: Record<string, number>; eligible: string[]; artifact: string };
export const craft = observations.eq as Record<string, Recipe>;
export {currentTiers,processing} from "./processing";
export function supplyCheck(name: string, tier: string) {
  return !craft[name]?.eligible.includes(tier);
}

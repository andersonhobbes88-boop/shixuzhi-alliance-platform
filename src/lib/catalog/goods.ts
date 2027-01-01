import matches from "./goods-names.json";

const exceptions: Record<string,{name:string;pending:boolean}> = matches;

export function itemName(raw:string) {
  if (!Object.hasOwn(exceptions,raw)) return { name:raw, pending:false };
  return exceptions[raw];
}

// 同名地图的品质继续参与识别，旧的 raw 键、背包 ID 和历史快照保持不变。
export function goodsLabel(raw:string) {
  const {name}=itemName(raw);
  return name===raw ? raw : name+" · "+raw.slice(0,-name.length);
}

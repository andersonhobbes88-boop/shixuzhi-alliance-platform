// 材料/档位归一化：AI 识别结果 → 标准 5 材料 × 27 档（材料回收与售卖库存共用）
import { EQUIPMENT_LEVELS } from "@/lib/calc/types";

export const INVENTORY_MATERIALS = ["木", "铁", "石", "棉", "皮"] as const;
const TIERS = EQUIPMENT_LEVELS as readonly string[];

const NAME_MAP: Record<string, string> = {
  木: "木", 铁: "铁", 石: "石", 棉: "棉", 皮: "皮",
  木材: "木", 木头: "木", 原木: "木", 铁矿: "铁", 铁块: "铁", 金属: "铁",
  石头: "石", 石材: "石", 晶石: "石", 水晶: "石", 矿石: "石",
  棉花: "棉", 牛皮: "皮", 皮革: "皮", 兽皮: "皮",
  术: "木", 帖: "铁", 拾: "石", 眠: "棉", 屁: "皮",
};

/** 材料名归一（含 OCR 常见误字与别名），无法归一返回空串 */
export function normalizeMaterialName(name: string): string {
  const s = (name || "").trim();
  if (!s) return "";
  const direct = NAME_MAP[s];
  if (direct) return direct;
  for (const m of INVENTORY_MATERIALS) if (s.includes(m)) return m;
  for (const [k, v] of Object.entries(NAME_MAP)) if (s.includes(k)) return v;
  return "";
}

/** 档位归一（容忍 t4.2 / T4 .2 等写法），非法返回 null */
export function normalizeTier(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (TIERS.includes(t)) return t;
  const m = t.match(/^T?(\d)[.\u3002](\d)$/);
  if (m) {
    const norm = `T${m[1]}.${m[2]}`;
    if (TIERS.includes(norm)) return norm;
  }
  return null;
}

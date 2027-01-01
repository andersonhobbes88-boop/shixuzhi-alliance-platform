"use client";

import type { QuoteLine } from "@/lib/calc/cart";
import type { EquipmentLevel } from "@/lib/calc/types";

export interface QuoteRequestItem {
  equipmentId: number;
  level: EquipmentLevel;
  quantity: number;
}

export interface QuoteResponse {
  lines: QuoteLine[];
  isAdmin: boolean;
  /** 后台「出售开关」关闭的档位（如 T4.3），前台等级选择器据此显示暂不出售 */
  closedLevels?: string[];
  /** 档位市价未维护集合（动态：无公式档 + 原料价全 0 档），前台据此显示「暂无材料市价」样式 */
  noMarketLevels?: string[];
  /** 销售规则开关（与服务端拦截口径一致） */
  rules?: { zeroTierBan: boolean; notReadyBlock: boolean };
  viewer: {
    id: number;
    name: string;
    role: "admin" | "member";
    levelId: number | null;
    levelName: string | null;
    balance: number | null;
    mustChangePassword: boolean;
    creditLimit: number | null;
  } | null;
}

export async function fetchQuotes(
  items: QuoteRequestItem[],
  levelId?: number | null,
): Promise<QuoteResponse> {
  const res = await fetch("/api/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items, levelId: levelId ?? undefined }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "价格计算失败");
  }
  return (await res.json()) as QuoteResponse;
}

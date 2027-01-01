import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { listLoadoutsForAdmin, saveLoadoutAiReview } from "@/lib/data/loadouts";
import type { LoadoutAiReview } from "@/lib/data/loadouts";
import { requirePermission, writeAuditLog, PermissionError } from "@/lib/auth/permissions";
import { AdminAuthError } from "@/lib/auth/admin";
import { reviewLoadoutContent } from "@/lib/ai/loadout-assist";
import { listEquipment } from "@/lib/data/pricing";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * 后台共享攻略 AI 巡查：
 * 逐帖分析是否违规违法，产出报告；「已分析且结论安全 + 内容未被修改」的帖子自动跳过，不重复消耗。
 */

const bodySchema = z.object({
  /** 指定分析若干帖；不传则分析未分析/内容已变更的帖（limit 控制批量上限） */
  ids: z.array(z.number().int().positive()).max(20).optional(),
  limit: z.number().int().min(1).max(20).default(8),
});

let eqCache: { at: number; map: Map<number, string> } | null = null;

async function equipmentNameMap(): Promise<Map<number, string>> {
  if (eqCache && Date.now() - eqCache.at < 60_000) return eqCache.map;
  const list = await listEquipment();
  const map = new Map(list.map((e) => [e.id, e.display_name || e.name]));
  eqCache = { at: Date.now(), map };
  return map;
}

function itemsOf(slots: Record<string, { id?: number | null; level?: string; label?: string } | null | undefined>, backpack: { id: number; level: string; quantity: number }[], names: Map<number, string>): string[] {
  const items: string[] = [];
  for (const [slot, ref] of Object.entries(slots ?? {})) {
    if (ref && ref.id) items.push(`${slot}：${names.get(ref.id) ?? ref.label ?? "装备"}（${ref.level ?? ""}）`);
  }
  for (const b of backpack ?? []) items.push(`随身：${names.get(b.id) ?? "物品"}（${b.level}）×${b.quantity}`);
  return items;
}

export async function POST(request: NextRequest) {
  let operator;
  try {
    operator = await requirePermission("loadoutManage");
  } catch (err) {
    if (err instanceof AdminAuthError) return NextResponse.json({ error: err.message }, { status: 401 });
    if (err instanceof PermissionError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[admin/loadouts/ai-review auth]", err);
    return NextResponse.json({ error: "鉴权失败" }, { status: 500 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(body ?? {});
  if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });

  try {
    const all = await listLoadoutsForAdmin();
    const names = await equipmentNameMap();
    const target = parsed.data.ids ? all.filter((l) => parsed.data.ids!.includes(l.id)) : all.slice(0, parsed.data.limit);

    const reports: {
      id: number;
      name: string;
      memberName: string;
      result: "safe" | "risky" | "violation" | "skipped";
      summary: string;
      issues: string[];
      advice: string;
      skipped: boolean;
    }[] = [];

    let analyzed = 0;
    let skipped = 0;

    for (const l of target) {
      const items = itemsOf(l.slots as Record<string, { id?: number | null; level?: string; label?: string } | null>, l.backpack, names);
      const contentHash = createHash("sha256")
        .update([l.name, l.description, l.tags.join("|"), items.join("|")].join("\n"))
        .digest("hex")
        .slice(0, 32);

      // 已分析且安全 + 内容未变 → 跳过，不重复消耗
      if (l.aiReview && l.aiReview.contentHash === contentHash && l.aiReview.result === "safe") {
        skipped += 1;
        reports.push({
          id: l.id,
          name: l.name,
          memberName: l.memberName,
          result: "skipped",
          summary: l.aiReview.summary,
          issues: l.aiReview.issues,
          advice: l.aiReview.advice,
          skipped: true,
        });
        continue;
      }

      const review = await reviewLoadoutContent(request, { name: l.name, description: l.description, items, tags: l.tags });
      if (!review) {
        reports.push({ id: l.id, name: l.name, memberName: l.memberName, result: "skipped", summary: "", issues: [], advice: "AI 分析失败，请稍后重试", skipped: true });
        continue;
      }
      const record: LoadoutAiReview = { ...review, contentHash, analyzedAt: new Date().toISOString() };
      await saveLoadoutAiReview(l.id, record);
      analyzed += 1;
      reports.push({
        id: l.id,
        name: l.name,
        memberName: l.memberName,
        result: review.result,
        summary: review.summary,
        issues: review.issues,
        advice: review.advice,
        skipped: false,
      });
    }

    await writeAuditLog({
      admin: { id: operator.id, name: operator.name },
      action: "loadout.ai_review",
      detail: { analyzed, skipped, ids: target.map((t) => t.id).slice(0, 50) },
    });

    return NextResponse.json({ data: { reports, analyzed, skipped } });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "分析失败" }, { status: 500 });
  }
}

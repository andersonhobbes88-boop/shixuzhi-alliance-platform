import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ADMIN_PERMISSIONS, requireAnyPermission, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";

async function ensurePriceView(): Promise<boolean> {
  try {
    await requireAnyPermission([
      ADMIN_PERMISSIONS.price,
      ADMIN_PERMISSIONS.priceView,
      ADMIN_PERMISSIONS.priceEdit,
      ADMIN_PERMISSIONS.priceMarkupEdit,
    ]);
    return true;
  } catch {
    return false;
  }
}
import { getSupabaseClient } from "@/storage/database/supabase-client";
import {
  getMaterialMarkupMap,
  getMarkupSettings,
  listArtifactPrices,
  listMaterialPrices,
} from "@/lib/data/pricing";
import { MATERIAL_TIERS } from "@/lib/calc/types";
import { MATERIAL_TIER_GROUPS } from "@/lib/calc/semi-finished";

export const dynamic = "force-dynamic";

const materialItem = z.object({
  material: z.enum(["木", "铁", "石", "棉", "皮"]),
  tier: z.enum(MATERIAL_TIERS as unknown as [string, ...string[]]),
  price: z.number().nonnegative().finite(),
});

const materialMarkupItem = z.object({
  material: z.enum(["木", "铁", "石", "棉", "皮"]),
  tierGroup: z.enum(MATERIAL_TIER_GROUPS),
  // 加成系数百分比：100 = 除以 2；0 = 除以 1（无加工加成）；上限 500 防误填
  markupPct: z.number().min(0).max(500).finite(),
});

const materialMarkupKey = z.object({
  material: z.enum(["木", "铁", "石", "棉", "皮"]),
  tierGroup: z.enum(MATERIAL_TIER_GROUPS),
});

const artifactItem = z.object({
  artifact_key: z.string().min(1).max(64),
  price_t4: z.number().nonnegative().finite(),
  price_t5: z.number().nonnegative().finite(),
  price_t6: z.number().nonnegative().finite(),
  price_t7: z.number().nonnegative().finite().optional(),
  price_t8: z.number().nonnegative().finite().optional(),
});

const markupsItem = z.object({
  guildMarkup: z.number().min(0).max(10).finite(),
  resellerMarkup: z.number().min(0).max(10).finite(),
  marketMarkup: z.number().min(0).max(10).finite(),
});

const updateSchema = z.object({
  materials: z.array(materialItem).optional(),
  artifacts: z.array(artifactItem).optional(),
  markups: markupsItem.optional(),
  materialMarkups: z.array(materialMarkupItem).optional(),
  clearMaterialMarkups: z.array(materialMarkupKey).optional(),
});

export async function GET() {
  if (!(await ensurePriceView())) {
    return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
  }
  try {
    const [materials, artifacts, markups, materialMarkups] = await Promise.all([
      listMaterialPrices(),
      listArtifactPrices(),
      getMarkupSettings(),
      getMaterialMarkupMap(),
    ]);
    return NextResponse.json({ data: { materials, artifacts, markups, materialMarkups } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "读取价格失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  let operator;
  try {
    // 查看/修改分权：材料与神器市价走 priceEdit，加成率（半成品系数/利润率）走 priceMarkupEdit，旧 price 全量兼容
    operator = await requireAnyPermission([ADMIN_PERMISSIONS.price, ADMIN_PERMISSIONS.priceEdit, ADMIN_PERMISSIONS.priceMarkupEdit]);
    await gateByPolicy(request, "price.write");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const body = (await request.json()) as unknown;
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "参数不合法", detail: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const client = getSupabaseClient();
    const now = new Date().toISOString();
    const updates = parsed.data;

    // 分块权限复核：同一请求可能同时含市价与加成率，逐块校验，缺权限的块直接拒绝（引导分开提交）
    const hasPriceBlocks = Boolean(
      (updates.materials && updates.materials.length > 0) || (updates.artifacts && updates.artifacts.length > 0)
    );
    const hasMarkupBlocks = Boolean(
      (updates.materialMarkups && updates.materialMarkups.length > 0) ||
        (updates.clearMaterialMarkups && updates.clearMaterialMarkups.length > 0) ||
        Boolean(updates.markups)
    );
    const canEditPrice = operator.isSuperAdmin || operator.permissions.includes(ADMIN_PERMISSIONS.price) || operator.permissions.includes(ADMIN_PERMISSIONS.priceEdit);
    const canEditMarkup = operator.isSuperAdmin || operator.permissions.includes(ADMIN_PERMISSIONS.price) || operator.permissions.includes(ADMIN_PERMISSIONS.priceMarkupEdit);
    if (hasPriceBlocks && !canEditPrice) {
      return NextResponse.json({ error: "无材料/神器市价修改权限，请联系店主授权（价格查看与修改已分开授权）" }, { status: 403 });
    }
    if (hasMarkupBlocks && !canEditMarkup) {
      return NextResponse.json({ error: "无加成率修改权限，请联系店主授权（价格查看与修改已分开授权）" }, { status: 403 });
    }
    if (!hasPriceBlocks && !hasMarkupBlocks) {
      return NextResponse.json({ error: "未提交任何需要保存的内容" }, { status: 400 });
    }

    if (updates.materials && updates.materials.length > 0) {
      const rows = updates.materials.map((m) => ({
        material: m.material,
        tier: m.tier,
        price: m.price,
        updated_at: now,
      }));
      const { error } = await client.from("material_prices").upsert(rows, {
        onConflict: "material,tier",
      });
      if (error) return NextResponse.json({ error: `原材料价格更新失败: ${error.message}` }, { status: 500 });
    }

    if (updates.artifacts && updates.artifacts.length > 0) {
      const rows = updates.artifacts.map((a) => ({
        artifact_key: a.artifact_key,
        price_t4: a.price_t4,
        price_t5: a.price_t5,
        price_t6: a.price_t6,
        ...(a.price_t7 !== undefined ? { price_t7: a.price_t7 } : {}),
        ...(a.price_t8 !== undefined ? { price_t8: a.price_t8 } : {}),
        updated_at: now,
      }));
      const { error } = await client.from("artifact_prices").upsert(rows, {
        onConflict: "artifact_key",
      });
      if (error) return NextResponse.json({ error: `神器价格更新失败: ${error.message}` }, { status: 500 });
    }

    if (updates.materialMarkups && updates.materialMarkups.length > 0) {
      // 同材料同大等级去重（后值覆盖前值）
      const seen = new Map<string, (typeof updates.materialMarkups)[number]>();
      for (const m of updates.materialMarkups) {
        seen.set(`${m.material}:${m.tierGroup}`, m);
      }
      const rows = [...seen.values()].map((m) => ({
        material: m.material,
        tier_group: m.tierGroup,
        markup_pct: m.markupPct,
        updated_at: now,
      }));
      const { error } = await client.from("material_markups").upsert(rows, {
        onConflict: "material,tier_group",
      });
      if (error)
        return NextResponse.json({ error: `半成品加成系数更新失败: ${error.message}` }, { status: 500 });
    }

    if (updates.clearMaterialMarkups && updates.clearMaterialMarkups.length > 0) {
      // 清空（恢复默认）的「材料×大等级」逐行删除配置行，计算回退内置默认除数
      for (const m of updates.clearMaterialMarkups) {
        const { error } = await client
          .from("material_markups")
          .delete()
          .match({ material: m.material, tier_group: m.tierGroup });
        if (error)
          return NextResponse.json({ error: `半成品加成系数重置失败: ${error.message}` }, { status: 500 });
      }
    }

    if (updates.markups) {
      const settings = [
        { key: "guild_markup", value: String(updates.markups.guildMarkup), updated_at: now },
        { key: "reseller_markup", value: String(updates.markups.resellerMarkup), updated_at: now },
        { key: "market_markup", value: String(updates.markups.marketMarkup), updated_at: now },
      ];
      const { error } = await client.from("app_settings").upsert(settings, {
        onConflict: "key",
      });
      if (error) return NextResponse.json({ error: `利润率更新失败: ${error.message}` }, { status: 500 });
    }

    await writeAuditLog({
      admin: operator,
      action: "price.update",
      targetType: "prices",
      detail: {
        materials: updates.materials?.length ?? 0,
        artifacts: updates.artifacts?.length ?? 0,
        markups: Boolean(updates.markups),
        materialMarkups: updates.materialMarkups?.length ?? 0,
        scope: [hasPriceBlocks ? "市价" : null, hasMarkupBlocks ? "加成率" : null].filter(Boolean).join("+"),
      },
      req: request,
    });
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "更新失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

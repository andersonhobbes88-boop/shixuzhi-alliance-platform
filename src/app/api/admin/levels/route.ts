import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";
import { listLevels, upsertLevel, deleteLevel, setDefaultLevel, reorderLevels, reorderLevelsByIds, updateLevelIcon } from "@/lib/data/shop";
import { compressDataUri, compressNoticeField } from "@/lib/image/tinify";
import { generateLevelIconDataUri } from "@/lib/ai/level-icon";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requirePermission("levels");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const levels = await listLevels();
    return NextResponse.json({ data: levels });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "读取等级失败" }, { status: 500 });
  }
}

const levelSchema = z.object({
  id: z.number().int().positive().nullish(),
  name: z.string().trim().min(1).max(32),
  markup: z.number().min(0).max(10),
  creditLimit: z.number().min(0).max(1e12),
  sortOrder: z.number().int().min(0).max(999).optional(),
  active: z.boolean().optional(),
  rechargeThreshold: z.number().min(0).max(1e13).optional(),
  consumeThreshold: z.number().min(0).max(1e13).optional(),
  isDefault: z.boolean().optional(),
  inPromotion: z.boolean().optional(),
  // 自定义等级图标：空串/null=清除；否则必须是 png/jpg/webp/gif 的 data URI 且 ≤400KB
  iconUrl: z
    .string()
    .max(600_000)
    .refine(
      (v) => v === "" || /^data:image\/(png|jpe?g|webp|gif);base64,/.test(v),
      "等级图标仅支持 PNG/JPG/WebP/GIF 且需为粘贴/上传的图片",
    )
    .or(z.null())
    .optional(),
});

// 设为新会员默认等级 / 相邻移动 / 拖拽后整体重排：action=default|move|reorder
const actionSchema = z.union([
  z.object({
    action: z.enum(["default", "move"]),
    id: z.number().int().positive(),
    targetId: z.number().int().positive().optional(), // move 时为相邻档 id
  }),
  z.object({
    action: z.literal("reorder"),
    orderedIds: z.array(z.number().int().positive()).min(1), // 拖拽后从上到下的等级 id 顺序
  }),
  z.object({
    action: z.literal("genIcon"), // AI 按等级名称生成/重新生成图标
    id: z.number().int().positive(),
  }),
]);

export async function POST(request: NextRequest) {
  let operator;
  try {
    operator = await requirePermission("levels");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  await gateByPolicy(request, "level.write");
  try {
    const parsed = levelSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法", detail: parsed.error.flatten() }, { status: 400 });
    // 编辑时先取旧档，用于审计记录「改了什么」（旧值 → 新值）
    const oldLevel = parsed.data.id ? (await listLevels()).find((l) => l.id === parsed.data.id) ?? null : null;
    const img = parsed.data.iconUrl ? await compressDataUri(parsed.data.iconUrl) : null;
    const level = await upsertLevel({
      ...parsed.data,
      iconUrl: parsed.data.iconUrl === null ? "" : img ? img.dataUri : parsed.data.iconUrl,
    });
    // 逐字段对比新旧值，只记录真正变化的项
    const changes: Record<string, [unknown, unknown]> = {};
    if (oldLevel) {
      const newActive = parsed.data.active ?? true;
      const newRecharge = parsed.data.rechargeThreshold ?? 0;
      const newConsume = parsed.data.consumeThreshold ?? 0;
      const newInPromotion = parsed.data.inPromotion ?? true;
      if (oldLevel.name !== parsed.data.name) changes.name = [oldLevel.name, parsed.data.name];
      if (Number(oldLevel.markup) !== parsed.data.markup) changes.markup = [Number(oldLevel.markup), parsed.data.markup];
      if (Number(oldLevel.creditLimit) !== parsed.data.creditLimit) changes.creditLimit = [Number(oldLevel.creditLimit), parsed.data.creditLimit];
      if (Boolean(oldLevel.active) !== newActive) changes.active = [oldLevel.active, newActive];
      if (Number(oldLevel.rechargeThreshold) !== newRecharge) changes.rechargeThreshold = [Number(oldLevel.rechargeThreshold), newRecharge];
      if (Number(oldLevel.consumeThreshold) !== newConsume) changes.consumeThreshold = [Number(oldLevel.consumeThreshold), newConsume];
      if (Boolean(oldLevel.inPromotion ?? true) !== newInPromotion) changes.inPromotion = [oldLevel.inPromotion ?? true, newInPromotion];
    }
    await writeAuditLog({
      admin: operator,
      action: parsed.data.id ? "level.update" : "level.create",
      targetType: "level",
      targetId: level?.id ?? parsed.data.id ?? null,
      detail: { name: parsed.data.name, markup: parsed.data.markup, changes },
      req: request,
    });
    // 新建等级未带图标时，按等级名称自动生成适配图标（失败不阻塞保存）
    let iconNotice: string | undefined;
    let data = level;
    if (!parsed.data.id && !parsed.data.iconUrl && level?.id) {
      try {
        const icon = await generateLevelIconDataUri(request, level.name);
        await updateLevelIcon(level.id, icon);
        data = { ...level, iconUrl: icon };
        iconNotice = "已根据等级名称自动生成图标";
      } catch {
        iconNotice = "等级图标自动生成失败，可在该等级行点击圆形图标位重新生成";
      }
    }
    return NextResponse.json({ data, notice: iconNotice, ...compressNoticeField(img) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "保存等级失败" }, { status: 400 });
  }
}

export async function PATCH(request: NextRequest) {
  let operator;
  try {
    operator = await requirePermission("levels");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const parsed = actionSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    // 动作都属敏感配置，统一走 level.write 敏感校验
    await gateByPolicy(request, "level.write");
    if (parsed.data.action === "default") {
      const { id } = parsed.data;
      // 审计带上等级名，避免前端只能显示「未命名」
      const lv = (await listLevels()).find((l) => l.id === id);
      await setDefaultLevel(id);
      await writeAuditLog({ admin: operator, action: "level.set_default", targetType: "level", targetId: id, detail: { name: lv?.name ?? null }, req: request });
    } else if (parsed.data.action === "move") {
      const { id, targetId } = parsed.data;
      if (!targetId) return NextResponse.json({ error: "缺少相邻等级" }, { status: 400 });
      // 审计带上「移动了哪个等级、方向、与谁交换」
      const all = await listLevels();
      const src = all.find((l) => l.id === id);
      const dst = all.find((l) => l.id === targetId);
      let dir: "up" | "down" | null = null;
      if (src && dst) dir = Number(dst.sortOrder) < Number(src.sortOrder) ? "up" : "down";
      await reorderLevels(id, targetId);
      await writeAuditLog({
        admin: operator,
        action: "level.reorder",
        targetType: "level",
        targetId: id,
        detail: { name: src?.name ?? null, dir, targetName: dst?.name ?? null },
        req: request,
      });
    } else if (parsed.data.action === "reorder") {
      const { orderedIds } = parsed.data;
      // 审计带上拖拽后的完整等级名顺序，替代只有 ID 的裸数组
      const all = await listLevels();
      const nameMap = new Map(all.map((l) => [l.id, l.name]));
      await reorderLevelsByIds(orderedIds);
      await writeAuditLog({
        admin: operator,
        action: "level.reorder",
        targetType: "level",
        targetId: null,
        detail: { orderedIds, names: orderedIds.map((oid) => nameMap.get(oid) ?? `#${oid}`) },
        req: request,
      });
    } else if (parsed.data.action === "genIcon") {
      const { id } = parsed.data;
      const lv = (await listLevels()).find((l) => l.id === id);
      if (!lv) return NextResponse.json({ error: "等级不存在" }, { status: 404 });
      const icon = await generateLevelIconDataUri(request, lv.name);
      await updateLevelIcon(id, icon);
      await writeAuditLog({
        admin: operator,
        action: "level.gen_icon",
        targetType: "level",
        targetId: id,
        detail: { name: lv.name },
        req: request,
      });
    }
    const levels = await listLevels();
    return NextResponse.json({ data: levels });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "操作失败" }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  let operator;
  try {
    operator = await requirePermission("levels");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    await gateByPolicy(request, "level.write");
    const id = Number(request.nextUrl.searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "等级 ID 不合法" }, { status: 400 });
    await deleteLevel(id);
    await writeAuditLog({ admin: operator, action: "level.delete", targetType: "level", targetId: id, req: request });
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "删除等级失败";
    const status = /violat|foreign|引用|使用/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: status === 409 ? "该等级下仍有会员，无法删除（可改为停用）" : message }, { status });
  }
}

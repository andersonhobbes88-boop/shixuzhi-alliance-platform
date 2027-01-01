import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/permissions";
import { writeAuditLog } from "@/lib/auth/permissions";
import {
  DEFAULT_DESIGN_TOKENS,
  getDesignTokens,
  getDesignDoc,
  saveDesignTokens,
  saveDesignDoc,
  resetDesignAll,
  sanitizeDesignTokens,
} from "@/lib/data/design-settings";
import { listDesignAssets, createDesignAsset, updateDesignAsset, deleteDesignAsset, validateAssetDataUri } from "@/lib/data/design-assets";

export const dynamic = "force-dynamic";

/** GET：超管读取设计设置（tokens + 文档 + 素材清单，素材不含 data URI 之外的冗余） */
export async function GET() {
  try {
    await requireSuperAdmin();
  } catch {
    return NextResponse.json({ error: "设计中心仅超级管理员可访问" }, { status: 403 });
  }
  const tokens = await getDesignTokens();
  const { doc, isCustom } = await getDesignDoc();
  const assets = await listDesignAssets(true);
  return NextResponse.json({
    data: { tokens, doc, docIsCustom: isCustom, defaults: DEFAULT_DESIGN_TOKENS, assets },
  });
}

/**
 * PUT：设计中心保存（按 action 分支）
 * - tokens：保存色板 {tokens}
 * - doc：保存设计系统文档 {doc}
 * - reset：恢复默认（清空 tokens+doc 自定义）
 * - asset.create：新增素材 {name,category,mime,dataUri,note?,sortOrder?}
 * - asset.update：编辑素材 {id, ...partial（dataUri 空串=仅改元信息）}
 * - asset.delete：删除素材 {id}
 */
export async function PUT(req: NextRequest) {
  let admin: Awaited<ReturnType<typeof requireSuperAdmin>>;
  try {
    admin = await requireSuperAdmin();
  } catch {
    return NextResponse.json({ error: "设计中心仅超级管理员可访问" }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "参数不合法" }, { status: 400 });
  }
  const operator = { id: admin.id, name: admin.name };
  try {
    switch (body.action) {
      case "tokens": {
        const saved = await saveDesignTokens(sanitizeDesignTokens(body.tokens), operator);
        writeAuditLog({ admin, action: "design.tokens", targetType: "design", detail: { accent: saved.accent }, req });
        return NextResponse.json({ data: { tokens: saved } });
      }
      case "doc": {
        if (typeof body.doc !== "string") return NextResponse.json({ error: "文档内容不合法" }, { status: 400 });
        const saved = await saveDesignDoc(body.doc, operator);
        writeAuditLog({ admin, action: "design.doc", targetType: "design", detail: { length: saved.length }, req });
        return NextResponse.json({ data: { length: saved.length } });
      }
      case "reset": {
        await resetDesignAll(operator);
        writeAuditLog({ admin, action: "design.reset", targetType: "design", detail: {}, req });
        return NextResponse.json({ data: { ok: true } });
      }
      case "asset.create": {
        const name = typeof body.name === "string" ? body.name.trim() : "";
        if (!name) return NextResponse.json({ error: "请填写素材名称" }, { status: 400 });
        const category = body.category === "element" ? "element" : "icon";
        const mime = typeof body.mime === "string" ? body.mime : "image/png";
        const dataUri = typeof body.dataUri === "string" ? body.dataUri : "";
        const bad = validateAssetDataUri(dataUri);
        if (bad) return NextResponse.json({ error: bad }, { status: 400 });
        const asset = await createDesignAsset({
          name,
          category,
          mime,
          dataUri,
          note: typeof body.note === "string" ? body.note : "",
          sortOrder: typeof body.sortOrder === "number" ? body.sortOrder : 0,
        });
        writeAuditLog({ admin, action: "design.asset.create", targetType: "design", detail: { name: asset.name }, req });
        return NextResponse.json({ data: { asset } }, { status: 201 });
      }
      case "asset.update": {
        const id = Number(body.id);
        if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "素材 ID 不合法" }, { status: 400 });
        const patch: Parameters<typeof updateDesignAsset>[1] = {};
        if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
        if (body.category === "element" || body.category === "icon") patch.category = body.category;
        if (typeof body.note === "string") patch.note = body.note;
        if (typeof body.sortOrder === "number") patch.sortOrder = body.sortOrder;
        if (typeof body.active === "boolean") patch.active = body.active;
        if (typeof body.dataUri === "string" && body.dataUri !== "") {
          const bad = validateAssetDataUri(body.dataUri);
          if (bad) return NextResponse.json({ error: bad }, { status: 400 });
          patch.dataUri = body.dataUri;
          const m = /^data:([a-z+./-]+);base64,/.exec(body.dataUri);
          patch.mime = m ? m[1] : "image/png";
        }
        const asset = await updateDesignAsset(id, patch);
        writeAuditLog({ admin, action: "design.asset.update", targetType: "design", detail: { name: asset.name }, req });
        return NextResponse.json({ data: { asset } });
      }
      case "asset.delete": {
        const id = Number(body.id);
        if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "素材 ID 不合法" }, { status: 400 });
        await deleteDesignAsset(id);
        writeAuditLog({ admin, action: "design.asset.delete", targetType: "design", detail: { id }, req });
        return NextResponse.json({ data: { ok: true } });
      }
      default:
        return NextResponse.json({ error: "未知操作" }, { status: 400 });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "保存失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

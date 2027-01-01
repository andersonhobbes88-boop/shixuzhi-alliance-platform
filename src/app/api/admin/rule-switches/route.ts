import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, AdminAuthError } from "@/lib/auth/admin";
import { getRuleSwitches, setRuleSwitch, type SaleRuleKey } from "@/lib/data/sale-admin";
import { writeAuditLog } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";

/** 后台「库存管理-规则开关」：GET 读取销售规则开关；POST 设置单项开/关（即时生效） */

const RULE_LABELS: Record<SaleRuleKey, string> = {
  zeroTierBan: "普通 .0 档禁售规则",
  notReadyBlock: "材料市价未维护拦截",
};

export async function GET() {
  try {
    await requireAdmin();
    const rules = await getRuleSwitches();
    return NextResponse.json({ data: rules });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    console.error("[admin/rule-switches GET]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "加载失败" }, { status: 500 });
  }
}

const postSchema = z.object({
  key: z.enum(["zeroTierBan", "notReadyBlock"]),
  enabled: z.boolean(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireAdmin();
    const parsed = postSchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "参数不合法" }, { status: 400 });
    const { key, enabled } = parsed.data;
    await setRuleSwitch(key, enabled);
    await writeAuditLog({
      admin: { id: session.id, name: session.name },
      action: enabled ? "ruleSwitch.enable" : "ruleSwitch.disable",
      detail: { info: `销售规则「${RULE_LABELS[key]}」${enabled ? "开启" : "关闭"}` },
    });
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "未登录或无权限" }, { status: 401 });
    }
    console.error("[admin/rule-switches POST]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "保存失败" }, { status: 500 });
  }
}

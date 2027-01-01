import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission, requireSuperAdmin, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";
import { createMember, findMemberFieldConflict, listMembers, listLevels, listTags } from "@/lib/data/shop";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  let operator;
  try {
    operator = await requirePermission("members");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const keyword = request.nextUrl.searchParams.get("keyword") ?? "";
    const page = Number(request.nextUrl.searchParams.get("page") ?? "1");
    const pageSize = Number(request.nextUrl.searchParams.get("pageSize") ?? "500");
    const levelParam = request.nextUrl.searchParams.get("levelId");
    const levelId = levelParam && levelParam !== "all" ? Number(levelParam) : null;
    const tagParam = request.nextUrl.searchParams.get("tagId");
    const tagId = tagParam && tagParam !== "all" ? Number(tagParam) : null;
    const [{ data, total }, levels, tags] = await Promise.all([
      listMembers({ keyword, page, pageSize, levelId: Number.isFinite(levelId) ? levelId : null, tagId: Number.isFinite(tagId) ? tagId : null }),
      listLevels(),
      listTags(),
    ]);
    return NextResponse.json({
      // 明文密码本就不在 MemberView 中；password_hash 一律剔除
      data: data.map((m) => ({ ...m, password_hash: undefined })),
      total,
      levels,
      tags,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "读取会员失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(64),
  loginName: z.string().trim().min(1).max(64).optional(),
  password: z.string().min(6).max(64).optional(),
  role: z.enum(["admin", "member"]).default("member"),
  levelId: z.number().int().positive().nullable().optional(),
  tagIds: z.array(z.number().int().positive()).max(20).optional(),
  note: z.string().max(255).optional(),
  balance: z.number().min(-1e10).max(1e10).default(0),
});

export async function POST(request: NextRequest) {
  let operator;
  try {
    // 新建会员会生成初始密码，仅核心管理员可创建
    operator = await requireSuperAdmin();
    await gateByPolicy(request, "member.password");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "无权限" }, { status: 403 });
  }
  try {
    const body = (await request.json()) as unknown;
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数不合法", detail: parsed.error.flatten() }, { status: 400 });
    }
    const d = parsed.data;
    if (d.role === "admin") {
      return NextResponse.json({ error: "请在「管理员」板块中授权管理员，不要直接新建管理员" }, { status: 400 });
    }
    const conflict = await findMemberFieldConflict({ name: d.name, loginName: d.loginName });
    if (conflict === "name") {
      return NextResponse.json({ error: "该会员名已被使用，请更换" }, { status: 409 });
    }
    if (conflict === "loginName") {
      return NextResponse.json({ error: "该登录账号已被使用，请更换" }, { status: 409 });
    }
    const member = await createMember({
      name: d.name,
      loginName: d.loginName,
      password: d.password,
      role: "member",
      levelId: d.levelId ?? null,
      tagIds: d.tagIds ?? [],
      note: d.note ?? "",
      balance: d.balance,
    });
    if (d.balance !== 0) {
      const { changeBalance } = await import("@/lib/data/shop");
      await changeBalance({
        memberId: member.id,
        type: "adjust",
        amount: d.balance,
        operator: { id: operator.id, name: operator.name },
        remark: "新建会员初始余额",
      });
    }
    await writeAuditLog({
      admin: operator,
      action: "member.create",
      targetType: "member",
      targetId: member.id,
      detail: { name: d.name, loginName: d.loginName ?? null, initialBalance: d.balance },
      req: request,
    });
    return NextResponse.json({ data: { ...member, password_hash: undefined } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "新建会员失败";
    const status = /duplicate|unique|已存在/i.test(message) ? 409 : 400;
    return NextResponse.json({ error: status === 409 ? "会员名或登录名已存在" : message }, { status });
  }
}

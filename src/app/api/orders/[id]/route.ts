import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { updateOrderStatus, getOrderById, type OrderStatus } from "@/lib/data/shop";
import { requirePermission, gateByPolicy, writeAuditLog } from "@/lib/auth/permissions";
import { getSession } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    status: z.enum(["pending", "processing", "completed", "cancelled"]).optional(),
    external:z.boolean().optional(),
    cancelItemIds: z.array(z.number().int().positive()).min(1).optional(),
  })
  .refine((d) => d.status !== undefined || (d.cancelItemIds?.length ?? 0) > 0, {
    message: "需提供 status 或 cancelItemIds",
  });

// 仅拥有订单权限的管理员可修改订单状态 / 取消明细
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let session;
  try {
    const { id } = await params;
    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return NextResponse.json({ error: "订单 ID 不合法" }, { status: 400 });
    }

    try {
      session = await requirePermission("orders");
    } catch {
      // 会员自助分支：登录用户仅可取消本人的待处理订单（整单取消，保留记录）
      const memberSession = await getSession();
      if (!memberSession) {
        return NextResponse.json({ error: "请先登录" }, { status: 401 });
      }
      let mBody: unknown;
      try {
        mBody = await request.json();
      } catch {
        return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
      }
      const mParsed = z.object({ status: z.literal("cancelled") }).safeParse(mBody);
      if (!mParsed.success) {
        return NextResponse.json({ error: "会员仅可取消订单（整单）" }, { status: 403 });
      }
      const order = await getOrderById(orderId);
      if (!order) return NextResponse.json({ error: "订单不存在" }, { status: 404 });
      if (Number(order.memberId ?? -1) !== Number(memberSession.id)) {
        return NextResponse.json({ error: "只能取消自己的订单" }, { status: 403 });
      }
      if (order.status !== "pending") {
        return NextResponse.json({ error: "仅待处理订单可取消，如需变更请联系管理员" }, { status: 422 });
      }
      await updateOrderStatus({
        orderId,
        status: "cancelled",
        self:true,
        operator: { id: memberSession.id, name: memberSession.name },
      });
      return NextResponse.json({ data: { ok: true, selfCancelled: true } });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
    }
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数不合法", detail: parsed.error.flatten() }, { status: 400 });
    }
    const input = parsed.data;

    // 管理员取消「本人自己的订单」视同会员自助取消：无需敏感密码；
    // 取消明细（退款）与取消他人订单仍走敏感操作门禁
    if (input.status === "cancelled" && (input.cancelItemIds?.length ?? 0) === 0) {
      const selfOrder = await getOrderById(orderId);
      if (selfOrder && Number(selfOrder.memberId ?? -1) === Number(session.id)) {
        if (selfOrder.status !== "pending") {
          return NextResponse.json({ error: "仅待处理订单可取消，如需变更请联系管理员" }, { status: 422 });
        }
        await updateOrderStatus({
          orderId,
          status: "cancelled",
        self:true,
          operator: { id: session.id, name: session.name },
        });
        return NextResponse.json({ data: { ok: true, selfCancelled: true } });
      }
    }

    // 敏感操作门禁仅覆盖破坏性操作：取消（删除）整单、取消明细退款；
    // 标记完成/等待交付等正向状态流转免敏感密码
    const dangerous =
      input.status === "cancelled" || (input.cancelItemIds?.length ?? 0) > 0;
    if (dangerous) {
      try {
        await gateByPolicy(request, "order.refund");
      } catch (e) {
        const raw = (e as Error).message || "";
        return NextResponse.json(
          {
            error:
              raw === "SENSITIVE_REQUIRED"
                ? "删除订单需先验证敏感操作密码"
                : raw || "删除订单需先验证敏感操作密码",
          },
          { status: 403 }
        );
      }
    }

    const updated = await updateOrderStatus({
      orderId,
      status: input.status as OrderStatus | undefined,
      cancelItemIds: input.cancelItemIds,
      external:input.external,
      operator: { id: session.id, name: session.name },
    });
    const o = updated as unknown as { orderNo?: string; memberName?: string; buyerName?: string };
    await writeAuditLog({
      admin: session,
      action: input.cancelItemIds?.length ? "order.cancelItems" : "order.status",
      targetType: "order",
      targetId: orderId,
      detail: {
        status: input.status ?? null,
        cancelItems: input.cancelItemIds?.length ?? 0,
        orderNo: o.orderNo ?? null,
        buyerName: o.memberName ?? o.buyerName ?? null,
      },
      req: request,
    });

    return NextResponse.json({ data: updated });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "系统错误";
    if (msg === "SENSITIVE_REQUIRED") {
      return NextResponse.json({ error: "该操作需先验证敏感操作密码" }, { status: 403 });
    }
    const status = msg.includes("不存在") ? 404 : msg.includes("失败") ? 400 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/permissions";
import { getAdminDashboard } from "@/lib/data/stats";
import { LLMClient, Config, HeaderUtils } from "coze-coding-dev-sdk";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";
import { checkRateLimit, getClientIp } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const RANGE_LABELS: Record<string, string> = {
  month: "当月（自然月）",
  d30: "近30天",
  d90: "近90天",
  d190: "近190天",
  d360: "近360天",
  all: "历史全部",
};

function resolveRange(range: string): { since?: string; label: string } {
  if (range === "month") {
    const d = new Date();
    return { since: new Date(d.getFullYear(), d.getMonth(), 1).toISOString(), label: RANGE_LABELS.month };
  }
  const days = { d30: 30, d90: 90, d190: 190, d360: 360 }[range];
  if (days) {
    const t0 = new Date();
    t0.setHours(0, 0, 0, 0);
    return { since: new Date(t0.getTime() - (days - 1) * 86400000).toISOString(), label: RANGE_LABELS[range] };
  }
  return { label: RANGE_LABELS.all };
}

// 管理员数据看板 AI 分析：按时间范围拉取看板数据 → 压缩为摘要 → LLM 流式输出经营分析（SSE）
export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  const rate = checkRateLimit(`admin-ai-analysis:${getClientIp(request)}`, { windowMs: 10 * 60_000, max: 5, blockMs: 10 * 60_000 });
  if (!rate.allowed) return NextResponse.json({ error: "分析请求过于频繁，请稍后再试" }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } });
  const admin = await getAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "无权限，如需请联系铁铁" }, { status: 401 });
  }
  if (!admin.isSuperAdmin) {
    return NextResponse.json({ error: "数据看板仅超级管理员可查看" }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const { since, label } = resolveRange(searchParams.get("range") ?? "all");
    const d = await getAdminDashboard(since);

    // 压缩为 LLM 可读摘要（控制 token 量，榜单取前 5）
    const top = (list: { name: string; amount: number }[] | undefined, n = 5) =>
      (list ?? [])
        .slice(0, n)
        .map((x) => `${x.name}(${x.amount})`)
        .join("、") || "无";
    const trendText = (d.trend ?? [])
      .map((t) => `${t.label}:${t.sales}`)
      .join(" ");
    const summary = `【统计范围】${label}（会员总量/等级分布/余额为累计快照口径）
【会员】总数 ${d.members.total}（今日新增 ${d.members.newToday} / 近7天 ${d.members.new7d} / 近30天 ${d.members.new30d}），有成交活跃 ${d.members.active} 人，会员总余额 ${d.wallet.totalBalance}，授信总额 ${d.wallet.totalCreditLimit}
【销售】有效订单 ${d.sales.orderCount} 单，GMV ${d.sales.gmv}，成本 ${d.sales.cost}，推广奖励支出 ${d.sales.promoCost}，毛利 ${d.sales.profit}（毛利率 ${d.sales.gmv > 0 ? Math.round((d.sales.profit / d.sales.gmv) * 100) : 0}%），待处理订单 ${d.sales.pendingCount}；今日销售额 ${d.sales.today}，近7天 ${d.sales.last7d}，近30天 ${d.sales.last30d}；银币结算 ${d.sales.silverAmount}，储值结算 ${d.sales.balanceAmount}
【资金】累计储值 ${d.wallet.totalRecharge}，累计消费 ${d.wallet.totalConsume}
【打赏】${d.tips.totalAmount} 银币 / ${d.tips.count} 笔，打赏人数 ${d.tips.tippers}，被打赏人数 ${d.tips.receivers}，今日打赏 ${d.tips.todayAmount}
【回收】${d.recycle.count} 单，总额 ${d.recycle.total}，待确认 ${d.recycle.pendingCount}
【每日销售趋势（日期:销售额）】${trendText || "无"}
【热销装备 Top5】${top(d.topEquipment)}
【储值榜 Top5】${top(d.topRecharge)}
【消费榜 Top5】${top(d.topConsume)}
【打赏榜（打赏最多）Top5】${top(d.topTipper)}
【被打赏榜（收到最多）Top5】${top(d.topTipped)}
【推广榜（累计推广奖励）Top5】${(d.topPromoter ?? []).slice(0, 5).map((x) => `${x.name}(${x.amount}，邀请${x.invited}人)`).join("、") || "无"}
【会员等级分布】${(d.levelDist ?? []).map((l) => `${l.levelName}:${l.count}`).join("、") || "无"}`;

    const SYSTEM = `你是「万事屋」游戏工会装备商店的经营分析师。基于管理员提供的数据看板摘要，输出一份简明的中文经营分析报告。要求：
1. 使用 Markdown 格式，小标题用 **加粗**，不用一级标题，条目用短横线列表；
2. 结构：核心结论（3 条以内要点）→ 关键指标解读（含推广奖励支出对毛利的影响）→ 打赏生态观察 → 趋势与风险提示 → 行动建议（3 条以内，可执行）；
3. 数字直接引用摘要中的值，金额单位为银币；严禁编造摘要中不存在的数据；
4. 语气务实、面向工会经营者，避免空话套话，全文 500 字以内。`;

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: string, payload: string) => {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
        };
        try {
          const config = new Config({ timeout: 110000 });
          const forwardHeaders = HeaderUtils.extractForwardHeaders(request.headers);
          const client = new LLMClient(config, forwardHeaders);
          const llmStream = client.stream(
            [
              { role: "system", content: SYSTEM },
              { role: "user", content: summary },
            ] as Parameters<LLMClient["stream"]>[0],
            { model: "doubao-seed-2-0-pro-260215", thinking: "disabled", temperature: 0.4 },
          );
          for await (const chunk of llmStream) {
            if (chunk.content) send("delta", chunk.content.toString());
          }
          send("done", "");
        } catch (err) {
          send("error", err instanceof Error ? err.message : "AI 分析失败，请稍后重试");
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "AI 分析失败";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

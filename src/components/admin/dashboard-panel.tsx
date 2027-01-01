"use client";
import {OperatingPanel} from "./operating-panel";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Users,
  Coins,
  TrendingUp,
  PiggyBank,
  ShoppingCart,
  Wallet,
  CreditCard,
  Recycle,
  Loader2,
  RefreshCw,
  HandCoins,
  Trophy,
  Download,
  Sparkles,
  X,
  Megaphone,
  CalendarRange,
  BarChart3,
  Clock,
  UserPlus,
} from "lucide-react";
import { formatNumber } from "@/lib/format";

interface RankItem {
  name: string;
  amount: number;
}

/** 推广榜条目：amount=累计推广奖励（已完成交付消费的 3%），invited=累计邀请人数 */
interface PromoterItem {
  name: string;
  amount: number;
  invited: number;
}

interface DashboardData {
  members: { total: number; newToday: number; new7d: number; new30d: number; active: number };
  sales: {
    orderCount: number;
    gmv: number;
    cost: number;
    profit: number;
    promoCost: number;
    silverAmount: number;
    balanceAmount: number;
    pendingCount: number;
    today: number;
    last7d: number;
    last30d: number;
  };
  wallet: {
    totalRecharge: number;
    totalConsume: number;
    totalBalance: number;
    totalCreditLimit: number;
  };
  recycle: {
    count: number;
    total: number;
    pendingCount: number;
    pendingTotal: number;
    confirmedCount: number;
    doneCount: number;
    doneTotal: number;
  };
  trend: { label: string; sales: number; orders: number }[];
  paySplit: { method: string; amount: number; count: number }[];
  levelDist: { levelName: string; count: number }[];
  topEquipment: { name: string; quantity: number; amount: number }[];
  tips: { totalAmount: number; count: number; tippers: number; receivers: number; todayAmount: number };
  topRecharge: RankItem[];
  topConsume: RankItem[];
  topTipper: RankItem[];
  topTipped: RankItem[];
  topPromoter: PromoterItem[];
  topRecruiter: { name: string; invited: number; reward: number }[];
  range: string;
  rangeLabel: string;
}

const RANGE_OPTIONS: { value: string; label: string }[] = [
  { value: "all", label: "历史全部" },
  { value: "month", label: "当月" },
  { value: "d30", label: "近30天" },
  { value: "d90", label: "近90天" },
  { value: "d180", label: "近180天" },
  { value: "d360", label: "近360天" },
];

/** 趋势数据维度：销售 / 回收支出 / 储值 / 打赏 */
const TREND_DIMS: { value: string; label: string }[] = [
  { value: "sales", label: "销售" },
  { value: "recycle", label: "回收支出" },
  { value: "recharge", label: "储值" },
  { value: "tips", label: "打赏" },
];

/** 趋势时长：近 7 / 14 / 30 / 90 天 */
const TREND_DAYS: { value: number; label: string }[] = [
  { value: 7, label: "近7天" },
  { value: 14, label: "近14天" },
  { value: 30, label: "近30天" },
  { value: 90, label: "近90天" },
];

const PAY_COLOR: Record<string, string> = {
  游戏银币: "#8E8E93",
  会员储值: "var(--color-accent, #e3c27d)",
};

export function DashboardPanel() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [range, setRange] = useState("all");
  const [trendDim, setTrendDim] = useState("sales");
  const [trendDays, setTrendDays] = useState(14);
  const [trendData, setTrendData] = useState<{ label: string; value: number }[] | null>(null);
  const [trendLoading, setTrendLoading] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiText, setAiText] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState<string | null>(null);

  async function load(nextRange?: string) {
    const r = nextRange ?? range;
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(`/api/admin/dashboard?range=${encodeURIComponent(r)}`, { cache: "no-store" });
      const json = (await res.json()) as { data?: DashboardData; error?: string };
      if (!res.ok) throw new Error(json.error ?? "加载失败");
      setData(json.data ?? null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadTrend() {
    setTrendLoading(true);
    try {
      const res = await fetch(
        `/api/admin/dashboard/trend?range=${encodeURIComponent(range)}&dim=${encodeURIComponent(trendDim)}&days=${trendDays}`,
        { cache: "no-store" }
      );
      const json = (await res.json()) as { data?: { trend: { label: string; value: number }[]; total?: number } };
      setTrendData(json.data?.trend ?? []);
    } catch {
      setTrendData(null);
    } finally {
      setTrendLoading(false);
    }
  }

  useEffect(() => {
    void loadTrend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, trendDim, trendDays]);

  // AI 经营分析：SSE 流式读取，打字机渲染
  async function runAiAnalysis() {
    setAiOpen(true);
    setAiText("");
    setAiErr(null);
    setAiBusy(true);
    try {
      const res = await fetch(`/api/admin/dashboard/ai-analysis?range=${encodeURIComponent(range)}`, {
        method: "POST",
      });
      if (!res.ok || !res.body) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error ?? "AI 分析失败");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let done = false;
      while (!done) {
        const { value, done: d } = await reader.read();
        if (d) break;
        buf += decoder.decode(value, { stream: true });
        const events = buf.split("\n\n");
        buf = events.pop() ?? "";
        for (const evt of events) {
          const lines = evt.split("\n");
          let event = "message";
          let payload = "";
          for (const line of lines) {
            if (line.startsWith("event: ")) event = line.slice(7).trim();
            else if (line.startsWith("data: ")) payload += line.slice(6);
          }
          if (event === "delta" && payload) {
            try {
              setAiText((prev) => prev + (JSON.parse(payload) as string));
            } catch {
              /* ignore malformed chunk */
            }
          } else if (event === "done") {
            done = true;
          } else if (event === "error") {
            try {
              setAiErr(JSON.parse(payload) as string);
            } catch {
              setAiErr("AI 分析失败，请稍后重试");
            }
            done = true;
          }
        }
      }
    } catch (e) {
      setAiErr(e instanceof Error ? e.message : "AI 分析失败");
    } finally {
      setAiBusy(false);
    }
  }

  // 导出当前范围看板数据为 CSV（带 BOM，Excel 直接打开不乱码）
  function exportCsv() {
    if (!data) return;
    const label = data.rangeLabel ?? "历史全部";
    const rows: (string | number)[][] = [];
    const push = (...cells: (string | number)[]) => rows.push(cells);
    const section = (title: string) => {
      rows.push([]);
      rows.push([`【${title}】`]);
    };

    push("万事屋 · 数据看板", label);
    push("导出时间", new Date().toLocaleString("zh-CN"));

    section("销售");
    push("有效订单", data.sales.orderCount);
    push("销售额 GMV", data.sales.gmv);
    push("成本", data.sales.cost);
    push("推广奖励支出（已从毛利扣除）", data.sales.promoCost ?? 0);
    push("订单预估毛利（GMV - 报价成本 - 推广奖励）", data.sales.profit);
    push("银币结算额", data.sales.silverAmount);
    push("储值结算额", data.sales.balanceAmount);
    push("今日销售额", data.sales.today);
    push("近7天销售额", data.sales.last7d);
    push("近30天销售额", data.sales.last30d);
    push("待处理订单", data.sales.pendingCount);

    section("资金与储值");
    push("累计储值", data.wallet.totalRecharge);
    push("累计消费", data.wallet.totalConsume);
    push("会员总余额", data.wallet.totalBalance);
    push("授信总额", data.wallet.totalCreditLimit);

    section("打赏");
    push("打赏总额", data.tips.totalAmount);
    push("打赏笔数", data.tips.count);
    push("打赏人数", data.tips.tippers);
    push("被打赏人数", data.tips.receivers);
    push("今日打赏", data.tips.todayAmount);

    section("会员");
    push("会员总数", data.members.total);
    push("今日新增", data.members.newToday);
    push("近7天新增", data.members.new7d);
    push("近30天新增", data.members.new30d);
    push("有成交活跃", data.members.active);
    for (const l of data.levelDist) push(`等级·${l.levelName}`, l.count);

    section("回收");
    push("回收支出总额", data.recycle.total);
    push("回收单数", data.recycle.count);
    push("待确认", data.recycle.pendingCount);

    section("拉新榜 Top10（邀请注册人数最多）");
    if (data.topRecruiter.length === 0) push("暂无数据");
    for (let i = 0; i < data.topRecruiter.length; i++)
      push(`第${i + 1}名`, data.topRecruiter[i].name, data.topRecruiter[i].invited, data.topRecruiter[i].reward ? `奖励 ${data.topRecruiter[i].reward}` : "");

    section("结算方式占比");
    for (const p of data.paySplit) push(p.method, p.amount, `${p.count} 单`);

    section("每日销售趋势");
    for (const t of data.trend) push(t.label, t.sales, `${t.orders} 单`);

    const rank = (title: string, list: RankItem[]) => {
      section(title);
      if (list.length === 0) push("暂无数据");
      for (let i = 0; i < list.length; i++) push(`第${i + 1}名`, list[i].name, list[i].amount);
    };
    rank("储值榜 Top10", data.topRecharge);
    rank("消费榜 Top10", data.topConsume);
    rank("打赏榜 Top10（打赏最多）", data.topTipper);
    rank("被打赏榜 Top10（收到最多）", data.topTipped);
    section("推广榜 Top10（推广奖励最多）");
    if (data.topPromoter.length === 0) push("暂无数据");
    for (let i = 0; i < data.topPromoter.length; i++)
      push(`第${i + 1}名`, data.topPromoter[i].name, data.topPromoter[i].amount, `邀请 ${data.topPromoter[i].invited} 人`);
    rank("热销装备 Top10", data.topEquipment.map((e) => ({ name: e.name, amount: e.quantity })));

    const csv = rows
      .map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `数据看板_${label}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const goTab = (tab: string) => {
    router.push(`/admin?tab=${tab}`);
  };

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center py-24 text-ink-3">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 正在生成数据看板…
      </div>
    );
  }
  if (err) {
    return (
      <div className="card p-8 text-center">
        <p className="mb-3 text-[13px] text-danger">{err}</p>
        <button onClick={() => void load()} className="btn-secondary text-[13px]">
          重试
        </button>
      </div>
    );
  }
  if (!data) return null;

  const maxLevel = Math.max(1, ...data.levelDist.map((l) => l.count));
  const payTotal = Math.max(1, data.paySplit.reduce((s, p) => s + p.amount, 0));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold">数据看板</h2>
          <p className="mt-0.5 text-[12.5px] text-ink-3">销售、储值、会员、打赏与回收的核心经营指标</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 rounded-pill border border-line-soft bg-black/[0.02] px-2.5 py-1.5 text-[12px] text-ink-3">
            <CalendarRange className="h-3.5 w-3.5" />
            <select
              value={range}
              onChange={(e) => {
                setRange(e.target.value);
                void load(e.target.value);
              }}
              disabled={loading}
              className="bg-transparent text-[12px] font-medium text-ink outline-none disabled:opacity-50"
              aria-label="统计时间范围"
            >
              {RANGE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value} className="bg-card text-ink">
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <button onClick={exportCsv} className="btn-secondary flex items-center gap-1.5 text-[13px]">
            <Download className="h-3.5 w-3.5" /> 导出 CSV
          </button>
          <button onClick={() => void runAiAnalysis()} className="btn-secondary flex items-center gap-1.5 text-[13px]">
            <Sparkles className="h-3.5 w-3.5 text-accent" /> AI 分析
          </button>
          <button onClick={() => void load()} className="btn-secondary flex items-center gap-1.5 text-[13px]">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> 刷新
          </button>
        </div>
      </div>
      {loading && data && (
        <p className="flex items-center gap-1.5 text-[12px] text-ink-3">
          <Loader2 className="h-3 w-3 animate-spin" /> 正在按「{data.rangeLabel}」重新统计…
        </p>
      )}

      <OperatingPanel />
      <p className="text-xs text-ink-3">下方沿用创建日与非取消订单头统计，包含待交付订单及部分取消前原金额。</p>
      {/* 核心指标卡 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          icon={<ShoppingCart className="h-4 w-4" />}
          label="接单原金额"
          value={formatNumber(data.sales.gmv)}
          foot={`今日 ${formatNumber(data.sales.today)}`}
          tone="accent"
          onClick={() => goTab("orders")}
        />
        <MetricCard
          icon={<TrendingUp className="h-4 w-4" />}
          label="订单预估毛利"
          value={formatNumber(data.sales.profit)}
          foot={`成本 ${formatNumber(data.sales.cost)}${data.sales.promoCost ? ` · 推广奖励已扣 ${formatNumber(data.sales.promoCost)}` : ""}`}
          tone={data.sales.profit < 0 ? "danger" : "success"}
          onClick={() => goTab("orders")}
        />
        <MetricCard
          icon={<Coins className="h-4 w-4" />}
          label="累计储值"
          value={formatNumber(data.wallet.totalRecharge)}
          foot={`消费 ${formatNumber(data.wallet.totalConsume)}`}
          onClick={() => goTab("members")}
        />
        <MetricCard
          icon={<Wallet className="h-4 w-4" />}
          label="会员总余额"
          value={formatNumber(data.wallet.totalBalance)}
          foot={`授信额度 ${formatNumber(data.wallet.totalCreditLimit)}`}
          tone={data.wallet.totalBalance < 0 ? "danger" : "default"}
          onClick={() => goTab("members")}
        />
        <MetricCard
          icon={<Users className="h-4 w-4" />}
          label="会员总数"
          value={`${data.members.total}`}
          foot={`近7天 +${data.members.new7d} · 活跃 ${data.members.active}`}
          onClick={() => goTab("members")}
        />
        <MetricCard
          icon={<CreditCard className="h-4 w-4" />}
          label="有效订单"
          value={`${data.sales.orderCount}`}
          foot={data.sales.pendingCount ? `${data.sales.pendingCount} 单待处理` : "无待处理"}
          tone={data.sales.pendingCount ? "warn" : "default"}
          onClick={() => goTab("orders")}
        />
        <MetricCard
          icon={<PiggyBank className="h-4 w-4" />}
          label="近7天销售"
          value={formatNumber(data.sales.last7d)}
          foot={`近30天 ${formatNumber(data.sales.last30d)}`}
          tone="accent"
          onClick={() => goTab("orders")}
        />
        <MetricCard
          icon={<Recycle className="h-4 w-4" />}
          label="回收支出"
          value={formatNumber(data.recycle.total)}
          foot={`${data.recycle.count} 单${data.recycle.pendingCount ? ` · ${data.recycle.pendingCount} 待确认` : ""}`}
          tone="accent"
          onClick={() => goTab("recycle")}
        />
      </div>

      {/* 销售趋势（可切换数据维度 + 时长） */}
      <div className="card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-1.5 text-[14px] font-semibold">
            <TrendingUp className="h-4 w-4 text-accent" /> 销售趋势
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 rounded-pill border border-line-soft bg-black/[0.02] px-2 py-1 text-[12px] text-ink-3">
              <BarChart3 className="h-3.5 w-3.5" />
              <select
                value={trendDim}
                onChange={(e) => setTrendDim(e.target.value)}
                disabled={trendLoading}
                className="bg-transparent text-[12px] font-medium text-ink outline-none disabled:opacity-50"
                aria-label="趋势数据维度"
              >
                {TREND_DIMS.map((d) => (
                  <option key={d.value} value={d.value} className="bg-card text-ink">
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1 rounded-pill border border-line-soft bg-black/[0.02] px-2 py-1 text-[12px] text-ink-3">
              <Clock className="h-3.5 w-3.5" />
              <select
                value={trendDays}
                onChange={(e) => setTrendDays(Number(e.target.value))}
                disabled={trendLoading}
                className="bg-transparent text-[12px] font-medium text-ink outline-none disabled:opacity-50"
                aria-label="趋势时长"
              >
                {TREND_DAYS.map((d) => (
                  <option key={d.value} value={d.value} className="bg-card text-ink">
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        {trendLoading ? (
          <div className="flex h-[260px] items-center justify-center text-[13px] text-ink-3">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 正在统计趋势…
          </div>
        ) : trendData && trendData.length > 0 ? (
          <SalesLineChart data={trendData} unitLabel={TREND_DIMS.find((d) => d.value === trendDim)?.label ?? ""} />
        ) : (
          <p className="py-12 text-center text-[13px] text-ink-3">所选范围内暂无数据</p>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* 结算方式 */}
        <div className="card p-5">
          <h3 className="mb-4 text-[14px] font-semibold">结算方式占比</h3>
          {data.paySplit.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-ink-3">暂无成交数据</p>
          ) : (
            <>
              <div className="mb-3 flex h-2.5 w-full overflow-hidden rounded-pill bg-black/[0.06]">
                {data.paySplit.map((p) => (
                  <div
                    key={p.method}
                    style={{
                      width: `${(p.amount / payTotal) * 100}%`,
                      background: PAY_COLOR[p.method] ?? "#8E8E93",
                    }}
                  />
                ))}
              </div>
              <ul className="space-y-2">
                {data.paySplit.map((p) => (
                  <li key={p.method} className="flex items-center justify-between text-[13px]">
                    <span className="flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-pill"
                        style={{ background: PAY_COLOR[p.method] ?? "#8E8E93" }}
                      />
                      {p.method}
                      <span className="text-ink-3">· {p.count} 单</span>
                    </span>
                    <span className="num font-medium">{formatNumber(p.amount)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        {/* 会员等级分布 */}
        <div className="card p-5">
          <h3 className="mb-4 text-[14px] font-semibold">会员等级分布</h3>
          {data.levelDist.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-ink-3">暂无会员</p>
          ) : (
            <ul className="space-y-2.5">
              {data.levelDist.map((l) => (
                <li key={l.levelName} className="text-[13px]">
                  <div className="mb-1 flex items-center justify-between">
                    <span>{l.levelName}</span>
                    <span className="num text-ink-3">{l.count} 人</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-pill bg-black/[0.06]">
                    <div
                      className="h-full rounded-pill bg-success/70"
                      style={{ width: `${(l.count / maxLevel) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 热销装备 */}
        <div className="card p-5">
          <h3 className="mb-4 text-[14px] font-semibold">热销装备 Top 10</h3>
          {data.topEquipment.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-ink-3">暂无成交数据</p>
          ) : (
            <ol className="space-y-2">
              {data.topEquipment.map((e, i) => (
                <li key={e.name} className="flex items-center justify-between text-[13px]">
                  <span className="flex min-w-0 items-center gap-2">
                    <RankBadge index={i} />
                    <span className="truncate">{e.name}</span>
                  </span>
                  <span className="num shrink-0 text-ink-3">×{e.quantity}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>

      {/* 材料回收概览 */}
      <div className="card p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-[14px] font-semibold">
            <Recycle className="h-4 w-4 text-accent" /> 材料回收概览
          </h3>
          <button
            type="button"
            onClick={() => goTab("recycle")}
            className="text-[12px] font-medium text-accent hover:underline"
          >
            查看回收管理 →
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <RecMetric label="待管理员确认" value={data.recycle.pendingCount} sub={`${formatNumber(data.recycle.pendingTotal)} 银币`} tone="text-warning" />
          <RecMetric label="已确认待完成" value={data.recycle.confirmedCount} sub="待线下交付" tone="text-info" />
          <RecMetric label="已完成" value={data.recycle.doneCount} sub={`${formatNumber(data.recycle.doneTotal)} 银币`} tone="text-success" />
          <RecMetric label="累计回收额" value={null} sub={`${data.recycle.count} 单 · ${formatNumber(data.recycle.total)} 银币`} tone="text-ink" />
        </div>
      </div>

      {/* 帖子打赏生态 */}
      <div className="card p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-[14px] font-semibold">
            <HandCoins className="h-4 w-4 text-accent" /> 帖子打赏生态
          </h3>
          <span className="text-[12px] text-ink-3">配装方案共享打赏 · 仅储值银币 · 平台零抽成</span>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <RecMetric label="打赏总额" value={null} sub={`${formatNumber(data.tips.totalAmount)} 银币 · 今日 ${formatNumber(data.tips.todayAmount)}`} tone="text-accent" />
          <RecMetric label="打赏笔数" value={data.tips.count} sub={`笔均 ${formatNumber(data.tips.count ? Math.round(data.tips.totalAmount / data.tips.count) : 0)} 银币`} tone="text-ink" />
          <RecMetric label="打赏人数" value={data.tips.tippers} sub="主动打赏的会员数" tone="text-ink" />
          <RecMetric label="被打赏人数" value={data.tips.receivers} sub="收到打赏的作者数" tone="text-ink" />
        </div>
      </div>

      {/* 排行榜 */}
      <div className="grid gap-4 lg:grid-cols-2">
        <RankList title="储值榜" icon={<PiggyBank className="h-4 w-4 text-success" />} items={data.topRecharge} unit="银币" />
        <RankList title="消费榜" icon={<ShoppingCart className="h-4 w-4 text-accent" />} items={data.topConsume} unit="银币" />
        <RankList title="打赏榜 · 打赏最多" icon={<HandCoins className="h-4 w-4 text-warning" />} items={data.topTipper} unit="银币" />
        <RankList title="被打赏榜 · 收到最多" icon={<Trophy className="h-4 w-4 text-warning" />} items={data.topTipped} unit="银币" />
        <RankList
          title="推广榜 · 推广奖励最多"
          icon={<Megaphone className="h-4 w-4 text-success" />}
          items={data.topPromoter}
          unit="银币"
          meta={(r) => (r.invited ? `邀请 ${r.invited} 人` : null)}
          foot="推广奖励 = 邀请注册会员已完成交付消费的 3%，与「订单管理 → 推广订单」明细联动"
        />
        <div className="card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-[14px] font-semibold">
              <UserPlus className="h-4 w-4 text-success" /> 拉新榜
            </h3>
            <span className="text-[12px] text-ink-3">按邀请注册成功人数排名 · 近180天</span>
          </div>
          {data.topRecruiter.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-ink-3">暂无邀请数据</p>
          ) : (
            <ol className="space-y-2">
              {data.topRecruiter.map((r, i) => (
                <li key={r.name} className="flex items-center justify-between text-[13px]">
                  <span className="flex min-w-0 items-center gap-2">
                    <RankBadge index={i} />
                    <span className="truncate">{r.name}</span>
                  </span>
                  <span className="shrink-0 text-ink-3">
                    <span className="num font-medium text-ink">{r.invited}</span> 人
                    {r.reward ? <span className="ml-2 text-[12px]">· 奖励 {formatNumber(r.reward)}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>

      {/* AI 经营分析 */}
      {aiOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4" onClick={() => !aiBusy && setAiOpen(false)}>
          <div className="card flex max-h-[80vh] w-full max-w-2xl flex-col p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-[15px] font-semibold">
                <Sparkles className="h-4 w-4 text-accent" /> AI 经营分析
                <span className="rounded-pill bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">{data.rangeLabel}</span>
              </h3>
              <button
                type="button"
                onClick={() => !aiBusy && setAiOpen(false)}
                disabled={aiBusy}
                className="rounded-pill p-1 text-ink-3 hover:bg-black/[0.05] disabled:opacity-40"
                aria-label="关闭 AI 分析"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-[200px] flex-1 overflow-y-auto rounded-xl bg-black/[0.02] p-4 text-[13.5px] leading-relaxed">
              {aiErr ? (
                <p className="text-danger">{aiErr}</p>
              ) : aiText ? (
                <MarkdownLite text={aiText} />
              ) : (
                <p className="flex items-center gap-2 text-ink-3">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> 正在读取「{data.rangeLabel}」看板数据并生成分析…
                </p>
              )}
              {aiBusy && aiText && <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-accent align-middle" />}
            </div>
            <p className="mt-2 text-[11px] text-ink-3">分析由 AI 生成，数字引用自当前范围看板摘要，仅供参考。</p>
          </div>
        </div>
      )}
    </div>
  );
}

function RankBadge({ index }: { index: number }) {
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-pill text-[10px] ${index < 3 ? "bg-accent/12 font-semibold text-accent" : "bg-black/[0.05] text-ink-3"}`}
      style={{ height: 18, width: 18 }}
    >
      {index + 1}
    </span>
  );
}

function RankList<T extends RankItem>({
  title,
  icon,
  items,
  unit,
  meta,
  foot,
}: {
  title: string;
  icon: React.ReactNode;
  items: T[];
  unit: string;
  /** 条目右侧附加信息（如推广榜的邀请人数） */
  meta?: (item: T) => string | null;
  /** 底部补充说明（替换默认口径提示） */
  foot?: string;
}) {
  return (
    <div className="card p-5">
      <h3 className="mb-4 flex items-center gap-1.5 text-[14px] font-semibold">
        {icon} {title}
      </h3>
      {items.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-ink-3">暂无数据</p>
      ) : (
        <ol className="space-y-2">
          {items.map((r, i) => (
            <li key={`${r.name}-${i}`} className="flex items-center justify-between gap-2 text-[13px]">
              <span className="flex min-w-0 items-center gap-2">
                <RankBadge index={i} />
                <span className="truncate">{r.name}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {meta ? <span className="text-[11.5px] text-ink-3">{meta(r)}</span> : null}
                <span className="num font-medium">{formatNumber(r.amount)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-3 text-[11px] text-ink-3">
        {foot ?? `单位：${unit} · 核心超级管理员不参与排名`}
      </p>
    </div>
  );
}

/** 轻量 Markdown 渲染：加粗 / 行首短横线列表 / 换行（AI 分析输出专用） */
function MarkdownLite({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1.5" />;
        const isBullet = /^[-*·]\s+/.test(trimmed);
        const content = isBullet ? trimmed.replace(/^[-*·]\s+/, "") : trimmed;
        const parts = content.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
        const rendered = parts.map((p, j) =>
          p.startsWith("**") && p.endsWith("**") ? (
            <strong key={j} className="font-semibold">
              {p.slice(2, -2)}
            </strong>
          ) : (
            <span key={j}>{p}</span>
          ),
        );
        return isBullet ? (
          <p key={i} className="flex gap-1.5 pl-1">
            <span className="mt-[7px] inline-block h-1.5 w-1.5 shrink-0 rounded-pill bg-accent/70" />
            <span>{rendered}</span>
          </p>
        ) : (
          <p key={i}>{rendered}</p>
        );
      })}
    </div>
  );
}

function MetricCard({
  icon,
  label,
  value,
  foot,
  tone = "default",
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  foot?: string;
  tone?: "default" | "accent" | "success" | "danger" | "warn";
  onClick?: () => void;
}) {
  const toneCls = {
    default: "text-ink",
    accent: "text-accent",
    success: "text-success",
    danger: "text-danger",
    warn: "text-warning",
  }[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={`card p-4 text-left ${onClick ? "cursor-pointer transition-shadow hover:shadow-pop" : "cursor-default"}`}
    >
      <div className="flex items-center gap-1.5 text-[12px] text-ink-3">
        <span className={toneCls}>{icon}</span>
        {label}
      </div>
      <p className={`num mt-1.5 text-[20px] font-semibold leading-tight ${toneCls}`}>{value}</p>
      {foot && <p className="mt-1 truncate text-[11px] text-ink-3">{foot}</p>}
    </button>
  );
}

function RecMetric({ label, value, sub, tone }: { label: string; value: number | null; sub: string; tone: string }) {
  return (
    <div className="rounded-xl border border-line-soft bg-black/[0.015] p-3.5">
      <div className="text-[12px] text-ink-3">{label}</div>
      <div className={`mt-1 text-[22px] font-semibold leading-none tabular-nums ${tone}`}>
        {value === null ? "" : value}
      </div>
      <div className="mt-1.5 text-[11.5px] text-ink-3 tabular-nums">{sub}</div>
    </div>
  );
}

function SalesLineChart({ data, unitLabel }: { data: { label: string; value: number }[]; unitLabel?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const trend = data;
  // 视口坐标系：viewBox 720×220，左右留边、底部留坐标轴
  const W = 720;
  const H = 220;
  const padL = 8;
  const padR = 8;
  const padT = 34;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const max = Math.max(1, ...trend.map((t) => t.value));
  // y 轴取整刻度，避免折线贴顶
  const niceMax = niceCeil(max);
  const n = trend.length;
  const x = (i: number) => padL + (n <= 1 ? innerW / 2 : (innerW * i) / (n - 1));
  const y = (v: number) => padT + innerH - (v / niceMax) * innerH;

  const linePath = trend.map((t, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(t.value).toFixed(1)}`).join(" ");
  const areaPath =
    n > 0
      ? `${linePath} L${x(n - 1).toFixed(1)},${(padT + innerH).toFixed(1)} L${x(0).toFixed(1)},${(padT + innerH).toFixed(1)} Z`
      : "";
  const ticks = [0, niceMax / 2, niceMax];

  return (
    <div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${unitLabel ?? "销售额"}趋势折线图`}>
          <defs>
            <linearGradient id="salesArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-accent, #e3c27d)" stopOpacity="0.18" />
              <stop offset="100%" stopColor="var(--color-accent, #e3c27d)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((tv, i) => (
            <g key={i}>
              <line
                x1={padL}
                x2={W - padR}
                y1={y(tv)}
                y2={y(tv)}
                stroke="currentColor"
                className="text-black/10"
                strokeDasharray={i === 0 ? undefined : "3 4"}
              />
              <text x={padL} y={y(tv) - 5} className="fill-ink-3" fontSize="9" textAnchor="start">
                {tv >= 10000 ? `${(tv / 10000).toFixed(tv % 10000 === 0 ? 0 : 1)}w` : Math.round(tv)}
              </text>
            </g>
          ))}
          {n > 1 && <path d={areaPath} fill="url(#salesArea)" />}
          <path
            d={linePath}
            fill="none"
            stroke="var(--color-accent, #e3c27d)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {trend.map((t, i) => (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect
                x={x(i) - innerW / Math.max(1, (n - 1) * 2)}
                y={padT - 10}
                width={innerW / Math.max(1, n - 1)}
                height={innerH + 12}
                fill="transparent"
              />
              <circle
                cx={x(i)}
                cy={y(t.value)}
                r={hover === i ? 4.5 : 3}
                fill="#fff"
                stroke="var(--color-accent, #e3c27d)"
                strokeWidth="2"
              />
              <text
                x={x(i)}
                y={H - 10}
                fontSize="9"
                className="fill-ink-3"
                textAnchor="middle"
              >
                {i % 2 === 0 ? t.label : ""}
              </text>
            </g>
          ))}
        </svg>
        {hover !== null && (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-ink px-2.5 py-1.5 text-[11px] text-white shadow-pop"
            style={{
              left: `${(x(hover) / W) * 100}%`,
              top: `${(y(trend[hover].value) / H) * 100}%`,
            }}
          >
            <span className="font-medium">{trend[hover].label}</span>
            <span className="mx-1 text-white/50">·</span>
            <span className="num font-semibold">{formatNumber(trend[hover].value)}</span>
            {unitLabel ? <span className="ml-1 text-white/60">{unitLabel}</span> : null}
          </div>
        )}
      </div>
      <p className="mt-1 text-[11px] text-ink-3">悬停数据点可查看当日数值；单位与所选维度一致。</p>
    </div>
  );
}

function niceCeil(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const r = v / exp;
  let step;
  if (r <= 1) step = 1;
  else if (r <= 2) step = 2;
  else if (r <= 5) step = 5;
  else step = 10;
  return step * exp;
}

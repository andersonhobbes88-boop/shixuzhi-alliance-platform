"use client";

import { useEffect, useState } from "react";
import { Search, ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import { formatNumber } from "@/lib/format";
import { formatDiscountFold } from "@/lib/calc/discount";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";

interface OrderItem {
  id: number;
  equipmentName: string;
  level: string;
  quantity: number;
  materialCost: number;
  artifactCost: number;
  costTotal: number;
  priceTotal: number;
  status: "active" | "cancelled";
  refunded: boolean;
}

interface Order {
  id: number;
  orderNo: string;
  buyerName: string;
  memberName: string | null;
  paymentMethod: string;
  levelName: string | null;
  markup: string | number | null;
  totalCost: number;
  totalPrice: number;
  source: string;
  operatorName: string | null;
  status: "pending" | "processing" | "completed" | "cancelled";
  createdAt: string;
  items: OrderItem[];
}

const ORDER_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "已下单待确认", cls: "bg-warning/12 text-warning" },
  processing: { label: "等待交付", cls: "bg-accent/10 text-accent" },
  completed: { label: "已完成交付", cls: "bg-success/12 text-success" },
  cancelled: { label: "已取消", cls: "bg-danger/10 text-danger" },
};

const STATUS_FLOW: ("pending" | "processing" | "completed" | "cancelled")[] = [
  "pending",
  "processing",
  "completed",
  "cancelled",
];

// 交付状态筛选栏（与材料回收订单同款交互）
const STATUS_FILTERS: { key: string; label: string }[] = [
  { key: "", label: "全部" },
  { key: "pending", label: "待确认" },
  { key: "processing", label: "等待交付" },
  { key: "completed", label: "已完成" },
  { key: "cancelled", label: "已取消" },
];

export function OrdersPanel() {
  const [flow,setFlow]=useState(false);
  const [external,setExternal]=useState<Record<number,boolean>>({});
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notify, setNotify] = useState<{ ok: boolean; msg: string } | null>(null);
  useEffect(() => {
    const t = window.setTimeout(async () => {
      setLoading(true);
      const st = statusFilter ? `&status=${statusFilter}` : "";
      const res = await fetch(`/api/orders?buyer=${encodeURIComponent(query)}&limit=100${st}`);
      const json = (await res.json()) as { data?: Order[];operations?:boolean };
      setFlow(!!json.operations);
      setOrders(json.data ?? []);
      setLoading(false);
    }, 250);
    return () => window.clearTimeout(t);
  }, [query, statusFilter]);

  function flash(msg: string, ok = true) {
    setNotify({ ok, msg });
    window.setTimeout(() => setNotify(null), 2600);
  }

  async function patchOrder(orderId: number, body: Record<string, unknown>, okMsg: string, sensitiveToken?: string) {
    setBusyId(orderId);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (sensitiveToken) headers["X-Sensitive-Token"] = sensitiveToken;
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { data?: Order; error?: string };
      if (!res.ok) {
        flash(json.error ?? "操作失败", false);
        return;
      }
      setOrders((prev) => prev.map((o) => (o.id === orderId && json.data ? json.data : o)));
      flash(okMsg);
    } catch {
      flash("网络错误，请重试", false);
    } finally {
      setBusyId(null);
    }
  }

  async function changeStatus(o: Order, status: Order["status"]) {
    // 仅取消（删除）订单需要敏感操作密码；标记完成/等待交付等正向流转免密
    if (status === "cancelled") {
      const token = await ensureSensitiveByPolicy("order.refund", "删除订单属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      void patchOrder(o.id, { status, external:!!external[o.id] }, `订单已更新为「${ORDER_STATUS[status].label}」`, token || undefined);
      return;
    }
    void patchOrder(o.id, { status, external:!!external[o.id] }, `订单已更新为「${ORDER_STATUS[status].label}」`);
  }

  async function cancelItem(o: Order, itemId: number) {
    const token = await ensureSensitiveByPolicy("order.refund", "取消装备并退款属于敏感操作，请输入敏感操作密码");
    if (token === null) return;
    void patchOrder(o.id, { cancelItemIds: [itemId] }, "已取消该装备，储值金额已退回", token || undefined);
  }

  return (
    <section className="space-y-4">
      {notify && (
        <div
          className={`card fixed left-1/2 top-5 z-50 -translate-x-1/2 px-4 py-2.5 text-[13px] shadow-card ${
            notify.ok ? "text-success" : "text-danger"
          }`}
        >
          {notify.msg}
        </div>
      )}
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative max-w-sm flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="按申请人 / 会员姓名搜索"
              className="input pl-9"
            />
          </div>
          <div className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-[18px] sm:rounded-full bg-black/[0.06] p-1 dark:bg-white/10">
            {STATUS_FILTERS.map((f) => {
              const active = statusFilter === f.key;
              return (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setStatusFilter(f.key)}
                  className={`min-h-9 rounded-full px-2 py-1.5 text-[12px] sm:px-3.5 sm:text-[13px] font-medium whitespace-nowrap transition-all ${
                    active
                      ? "bg-white font-semibold text-ink shadow-sm dark:bg-slate-700 dark:text-white"
                      : "text-ink-3 hover:text-ink"
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <p className="py-12 text-center text-[13px] text-ink-3">加载中…</p>
        ) : orders.length === 0 ? (
          <p className="py-12 text-center text-[13px] text-ink-3">暂无订单记录</p>
        ) : (
          <div className="divide-y divide-line-soft">
            <div className="hidden items-center gap-x-3 whitespace-nowrap px-5 py-2 text-[11px] font-medium text-ink-3 md:grid md:grid-cols-[196px_92px_minmax(0,0.9fr)_minmax(0,1.2fr)_86px_110px_24px] lg:grid-cols-[196px_92px_minmax(0,0.9fr)_minmax(0,1.2fr)_86px_128px_112px_100px_24px]">
              <span>订单号 / 状态</span>
              <span>申请人</span>
              <span>会员</span>
              <span>等级加成</span>
              <span>结算</span>
              <span className="text-right">金额</span>
              <span className="hidden text-right lg:block">成本</span>
              <span className="hidden text-right lg:block">下单人</span>
              <span />
            </div>
            {orders.map((o) => {
              const open = expanded === o.id;
              const st = ORDER_STATUS[o.status] ?? { label: o.status, cls: "" };
              const hasActive = o.items.some((it) => it.status === "active");
              return (
                <div key={o.id}>
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : o.id)}
                    className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-5 py-3 text-left transition-colors hover:bg-black/[0.02] md:whitespace-nowrap md:grid-cols-[196px_92px_minmax(0,0.9fr)_minmax(0,1.2fr)_86px_110px_24px] md:gap-y-0 lg:grid-cols-[196px_92px_minmax(0,0.9fr)_minmax(0,1.2fr)_86px_128px_112px_100px_24px]"
                  >
                    <span className="flex min-w-0 flex-col items-start gap-1">
                      <span className="num text-[12px] text-ink-3">{o.orderNo}</span>
                      <span className={`rounded-pill px-2 py-0.5 text-[11px] leading-[18px] ${st.cls}`}>{st.label}</span>
                    </span>
                    <span className="w-[92px] shrink-0 truncate text-[14px] font-medium" title={o.buyerName ?? undefined}>
                      {o.buyerName}
                    </span>
                    {o.memberName ? (
                      <span
                        className="w-fit max-w-full truncate rounded-pill bg-success/10 px-2 py-0.5 text-[11px] leading-[18px] text-success"
                        title={`会员·${o.memberName}`}
                      >
                        会员·{o.memberName}
                      </span>
                    ) : (
                      <span className="text-[12px] text-ink-3">散客</span>
                    )}
                    {o.levelName ? (
                      <span
                        className="w-fit max-w-full truncate rounded-pill bg-accent/10 px-2 py-0.5 text-[11px] leading-[18px] text-accent"
                        title={`${o.levelName}${o.markup != null ? `（市场 ${formatDiscountFold(Number(o.markup))}）` : ""}`}
                      >
                        {o.levelName}
                        {o.markup != null ? `（市场 ${formatDiscountFold(Number(o.markup))}）` : ""}
                      </span>
                    ) : (
                      <span className="text-[12px] text-ink-3">—</span>
                    )}
                    <span
                      className={`justify-self-start rounded-pill px-2 py-0.5 text-[11px] leading-[18px] ${
                        o.paymentMethod === "balance" ? "bg-info/10 text-info" : "bg-black/5 text-ink-2"
                      }`}
                    >
                      {o.paymentMethod === "balance" ? "储值结算" : "银币结算"}
                    </span>
                    <span className="flex items-center justify-end gap-1.5">
                      {o.source === "ai" && (
                        <span className="hidden shrink-0 rounded-pill bg-accent-soft px-1.5 py-0.5 text-[10px] leading-[16px] text-accent xl:inline-block">
                          AI
                        </span>
                      )}
                      <span className="num text-[15px] font-semibold text-accent">{formatNumber(o.items.filter(i=>i.status==="active").reduce((n,i)=>n+Number(i.priceTotal),0))}</span>
                    </span>
                    <span className="num hidden justify-self-end text-[12px] text-ink-3 lg:block">
                      成本 {formatNumber(o.totalCost)}
                    </span>
                    <span className="hidden items-center justify-end gap-1 lg:flex">
                      <span className="truncate" title={o.operatorName ?? undefined}>
                        {o.operatorName ?? "—"}
                      </span>
                      {o.operatorName && o.buyerName && o.operatorName !== o.buyerName ? (
                        <span
                          className="shrink-0 rounded-pill bg-info/10 px-1.5 py-0.5 text-[10px] leading-[16px] text-info"
                          title="该订单由管理员代申请人下单"
                        >
                          代
                        </span>
                      ) : null}
                    </span>
                    {open ? <ChevronUp className="col-span-2 h-4 w-4 justify-self-end text-ink-3 md:col-span-1" /> : <ChevronDown className="col-span-2 h-4 w-4 justify-self-end text-ink-3 md:col-span-1" />}
                  </button>
                  {open && (
                    <div className="bg-black/[0.015] px-5 pb-4">
                      <p className="py-2 text-xs text-ink-3">原单 {formatNumber(o.totalPrice)} 银币 · 列表显示有效行金额</p>
                  {flow && o.status==="pending" && <label className="flex items-center gap-2 py-2 text-sm">
                    <input type="checkbox" checked={!!external[o.id]} onChange={e=>setExternal({...external,[o.id]:e.target.checked})}/>
                    已核实现货或外购，整单无需自制。自制单转等待交付即开工，消耗已预留材料。
                  </label>}
                  <div className="overflow-x-auto"><table className="w-full text-[13px]">
                        <thead>
                          <tr className="text-left text-[12px] text-ink-3">
                            <th className="py-2 font-normal">装备</th>
                            <th className="py-2 font-normal">等级</th>
                            <th className="py-2 text-right font-normal">数量</th>
                            <th className="py-2 text-right font-normal">材料成本</th>
                            <th className="py-2 text-right font-normal">神器成本</th>
                            <th className="py-2 text-right font-normal">成本小计</th>
                            <th className="py-2 text-right font-normal">售价小计</th>
                            <th className="py-2 text-right font-normal">操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {o.items.map((it) => (
                            <tr
                              key={it.id}
                              className={`border-t border-line-soft/60 ${
                                it.status === "cancelled" ? "opacity-60" : ""
                              }`}
                            >
                              <td className="py-2 font-medium">
                                <span className={it.status === "cancelled" ? "line-through" : ""}>{it.equipmentName}</span>
                                {it.status === "cancelled" && (
                                  <span className="ml-2 rounded-pill bg-danger/10 px-1.5 py-0.5 text-[10.5px] text-danger">
                                    {it.refunded ? "已退款" : "已取消"}
                                  </span>
                                )}
                              </td>
                              <td className="num py-2 text-ink-2">{it.level}</td>
                              <td className="num py-2 text-right">{it.quantity}</td>
                              <td className="num py-2 text-right text-ink-2">{formatNumber(it.materialCost)}</td>
                              <td className="num py-2 text-right text-ink-2">{formatNumber(it.artifactCost)}</td>
                              <td className="num py-2 text-right">{formatNumber(it.costTotal)}</td>
                              <td className="num py-2 text-right font-medium text-accent">{formatNumber(it.priceTotal)}</td>
                              <td className="py-2 text-right">
                                {(hasActive || it.status === "active") && (
                                  <button
                                    type="button"
                                    disabled={busyId !== null}
                                    onClick={() => cancelItem(o, it.id)}
                                    className="inline-flex items-center gap-1 rounded-pill border border-danger/30 px-2 py-0.5 text-[11px] text-danger hover:bg-danger/5 disabled:opacity-40"
                                  >
                                    <RotateCcw className="h-3 w-3" /> 取消
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table></div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {STATUS_FLOW.map((s) => (
                          <button
                            key={s}
                            type="button"
                            disabled={busyId !== null || o.status === s}
                            onClick={() => changeStatus(o, s)}
                            className="btn-secondary px-3 py-1.5 text-[12px] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {ORDER_STATUS[s].label}
                          </button>
                        ))}
                      </div>
                      <p className="mt-2 text-[12px] text-ink-3">
                        下单人：{o.operatorName ?? "系统"}
                        {o.operatorName && o.buyerName && o.operatorName !== o.buyerName
                          ? `（操作管理员，代 ${o.buyerName} 下单）`
                          : "（本人下单）"}
                        · {new Date(o.createdAt).toLocaleString("zh-CN", { hour12: false })}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

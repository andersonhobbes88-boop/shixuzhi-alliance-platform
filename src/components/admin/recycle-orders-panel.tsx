"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, MapPin, Clock, RefreshCw, Coins, Trash2 } from "lucide-react";
import { formatNumber } from "@/lib/format";
import { ensureSensitiveByPolicy, forceEnsureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { centerNotify } from "@/components/notify/center-notify";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { RECYCLE_PAYOUT_METHODS } from "@/lib/calc/recycle-options";
import { RecycleLinesChips } from "@/components/shared/recycle-lines-chips";

interface RecLine {
  kind?: string;
  material: string;
  tier: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}
interface RecOrder {
  id: number;
  order_no: string;
  member_id: number;
  member_name: string;
  lines: RecLine[];
  total: number;
  payout_method: string;
  status: string;
  balance_applied: boolean;
  operator_name: string;
  delivery_place: string;
  delivery_time: string;
  note: string;
  cancel_reason: string;
  created_at: string;
}

const FILTERS = [
  { key: "", label: "全部" },
  { key: "pending", label: "待确认" },
  { key: "confirmed", label: "已确认" },
  { key: "done", label: "已完成" },
  { key: "cancelled", label: "已取消" },
];

const STATUS_META: Record<string, { label: string; cls: string }> = {
  pending: { label: "待管理员确认", cls: "bg-warning/15 text-warning" },
  confirmed: { label: "已确认待完成", cls: "bg-info/15 text-info" },
  done: { label: "已完成", cls: "bg-success/15 text-success" },
  cancelled: { label: "已取消", cls: "bg-ink-2/10 text-ink-2" },
};

export function RecycleOrdersPanel() {
  const [flow,setFlow]=useState(false);
  const [cities,setCities]=useState<Record<number,string>>({});
  const [orders, setOrders] = useState<RecOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("pending");
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = filter ? `?scope=all&status=${filter}` : "?scope=all";
      const r = await fetch(`/api/recycle/orders${qs}`);
      const d = await r.json();
      if (r.ok) {setOrders(d.data || []);setFlow(!!d.operations);}
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  // 全量统计（不受筛选影响）
  const [allOrders, setAllOrders] = useState<RecOrder[]>([]);
  useEffect(() => {
    fetch("/api/recycle/orders?scope=all")
      .then((r) => r.json())
      .then((d) => setAllOrders(d.data || []))
      .catch(() => {});
  }, [orders]);

  const stats = useMemo(() => {
    const cnt = (s: string) => allOrders.filter((o) => o.status === s).length;
    const sum = (list: RecOrder[]) => list.reduce((s, o) => s + Number(o.total || 0), 0);
    return {
      pending: cnt("pending"),
      confirmed: cnt("confirmed"),
      done: cnt("done"),
      pendingTotal: sum(allOrders.filter((o) => o.status === "pending")),
      doneTotal: sum(allOrders.filter((o) => o.status === "done")),
    };
  }, [allOrders]);

  async function transition(o: RecOrder, status: "confirmed" | "done" | "cancelled") {
    const stoken = await ensureSensitiveByPolicy("recycle.approve", "回收单流转属于敏感操作，请输入敏感操作密码");
    if (stoken === null) return;
    if(flow && status==="done" && !cities[o.id]) {
      centerNotify({type:"warn",title:"请确认到货",message:"请选择实际入库的城市"});
      return;
    }
    setBusyId(o.id);
    try {
      const res = await fetch(`/api/recycle/orders/${o.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(stoken ? { "X-Sensitive-Token": stoken } : {}) },
        body: JSON.stringify({ status,city:cities[o.id]||undefined }),
      });
      const d = await res.json();
      if (!res.ok) {
        centerNotify({ type: "err", title: "操作失败", message: d.error || "请稍后重试" });
        return;
      }
      setOrders((prev) => prev.filter((x) => x.id !== o.id));
      centerNotify({
        type: "ok",
        title: "操作成功",
        message:
          status === "done"
            ? `已完成回收单 ${o.order_no}${o.payout_method === "balance" ? "，金额已充入会员余额" : ""}`
            : status === "confirmed"
              ? `已确认回收单 ${o.order_no}`
              : `已取消回收单 ${o.order_no}`,
      });
      await load();
    } finally {
      setBusyId(null);
    }
  }

  // 物理删除回收单（管理员，敏感校验）。已完成且已入账的单后端会自动等额冲回会员余额。
  async function removeOrder(o: RecOrder) {
    const settled =
      o.status === "done" && o.payout_method === "balance" && o.balance_applied
        ? `\n\n该单已完成且 ${formatNumber(o.total)} 银币已充入会员余额，删除后将自动写一笔等额流水冲回。`
        : "";
    const ok = await confirmDialog({
      title: "删除回收单",
      description: `确定删除回收单 ${o.order_no} 吗？\n\n删除后将从会员记录与后台同步移除，此操作不可恢复。${settled}`,
      actionText: "删除",
      danger: true,
    });
    if (!ok) return;
    const stoken = await forceEnsureSensitiveByPolicy("recycle.delete", "删除回收单属于高危操作，请输入敏感操作密码，每次删除均需重新验证");
    if (stoken === null) return;
    setBusyId(o.id);
    try {
      const res = await fetch(`/api/recycle/orders/${o.id}`, {
        method: "DELETE",
        headers: stoken ? { "X-Sensitive-Token": stoken } : undefined,
      });
      const d = await res.json();
      if (!res.ok) {
        centerNotify({ type: "err", title: "删除失败", message: d.error || "请稍后重试" });
        return;
      }
      setOrders((prev) => prev.filter((x) => x.id !== o.id));
      centerNotify({
        type: "ok",
        title: "删除成功",
        message: `回收单 ${o.order_no} 已删除${d.data?.reversed ? "，已冲回会员余额" : ""}`,
      });
      await load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="待确认" value={stats.pending} sub={`${formatNumber(stats.pendingTotal)} 银币`} tone="text-warning" />
        <StatCard label="已确认待完成" value={stats.confirmed} sub="待线下交付" tone="text-info" />
        <StatCard label="已完成" value={stats.done} sub={`${formatNumber(stats.doneTotal)} 银币`} tone="text-success" />
        <StatCard
          label="回收方式"
          value={3}
          sub="银币 / 余额"
          tone="text-ink"
          icon
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-[18px] sm:rounded-full bg-black/[0.06] p-1 dark:bg-white/10">
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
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
        <button className="btn-ghost h-9 text-[13px] ml-auto" onClick={load} disabled={loading}>
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          刷新
        </button>
      </div>

      {loading ? (
        <div className="py-12 text-center text-ink-3">
          <Loader2 className="mx-auto h-6 w-6 animate-spin" />
          <p className="mt-2 text-[13px]">加载中…</p>
        </div>
      ) : orders.length === 0 ? (
        <div className="card p-12 text-center text-ink-3 text-[14px]">当前筛选下暂无回收单</div>
      ) : (
        <div className="space-y-2.5">
          {orders.map((o) => {
            const meta = STATUS_META[o.status] || STATUS_META.pending;
            return (
              <div key={o.id} className="card p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-medium">{o.order_no}</span>
                    <span className={`text-[12px] px-2 py-0.5 rounded-full ${meta.cls}`}>{meta.label}</span>
                  </div>
                  <span className="text-[12px] text-ink-3">{new Date(o.created_at).toLocaleString("zh-CN")}</span>
                </div>

                <div className="grid gap-1.5 text-[13px] sm:grid-cols-2 sm:gap-x-4">
                  <div className="text-ink-2">
                    <span className="inline-block w-[58px] text-ink-3">提交人</span>
                    <b className="text-ink">{o.member_name}</b>
                  </div>
                  {o.status !== "pending" && o.operator_name ? (
                    <div className="text-ink-2">
                      <span className="inline-block w-[58px] text-ink-3">审批人</span>
                      <b className="text-ink">{o.operator_name}</b>
                      {o.status === "cancelled" && <span className="text-[11.5px] text-ink-3">（执行取消）</span>}
                    </div>
                  ) : (
                    <div className="text-ink-2">
                      <span className="inline-block w-[58px] text-ink-3">审批人</span>
                      <span className="text-ink-3">待审批</span>
                    </div>
                  )}
                  <div className="text-ink-2">
                    <span className="inline-block w-[58px] text-ink-3">回收方式</span>
                    {RECYCLE_PAYOUT_METHODS.find((p) => p.value === o.payout_method)?.label || o.payout_method}
                    {o.payout_method === "balance" && o.balance_applied && <span className="text-success ml-1">（已入账）</span>}
                  </div>
                  <div className="text-ink-2 inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 shrink-0 text-ink-3" />
                    <span className="inline-block w-[52px] text-ink-3">交付地点</span>
                    <span className="truncate">{o.delivery_place || "—"}</span>
                  </div>
                  <div className="text-ink-2 inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 shrink-0 text-ink-3" />
                    <span className="inline-block w-[52px] text-ink-3">时间段</span>
                    <span className="truncate">{o.delivery_time || "—"}</span>
                  </div>
                </div>
                {o.note && <div className="text-[12.5px] text-ink-3">备注：{o.note}</div>}
                {o.status === "cancelled" && o.cancel_reason && (
                  <div className="text-[12.5px] text-danger">取消原因：{o.cancel_reason}</div>
                )}

                <RecycleLinesChips lines={o.lines} />

                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-t border-line pt-2.5">
                  <span className="text-[13px] text-ink-2 inline-flex items-center gap-1 whitespace-nowrap">
                    <Coins className="w-3.5 h-3.5" />
                    共 {o.lines.length} 项 · 应付合计
                    <b className="text-ink text-[15px] tabular-nums">{formatNumber(o.total)}</b> 银币
                  </span>
                  <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                    {o.status !== "cancelled" && o.status !== "done" && (
                      <>
                        {o.status === "pending" && (
                          <button className="btn-secondary h-8 text-[13px]" disabled={busyId === o.id} onClick={() => transition(o, "confirmed")}>
                            确认
                          </button>
                        )}
                        {!flow && <button className="btn-primary text-sm" disabled={busyId===o.id} onClick={()=>transition(o,"done")}>完成结付</button>}
                    {flow && o.status==="confirmed" && <>
                      <select className="input max-w-40 text-sm" aria-label="实际到货城市" value={cities[o.id]??""} onChange={e=>setCities({...cities,[o.id]:e.target.value})}>
                        <option value="">实际到货城市</option><option value="yellow">阿图姆</option><option value="red">丹峰城寨</option><option value="green">望帝</option><option value="white">格里</option>
                      </select>
                      <button className="btn-primary text-sm" disabled={busyId===o.id||!cities[o.id]} onClick={()=>transition(o,"done")}>确认到货并结付</button>
                    </>}
                        <button
                          className="btn-ghost h-8 text-[13px] text-danger"
                          disabled={busyId === o.id}
                          onClick={() => transition(o, "cancelled")}
                        >
                          取消
                        </button>
                      </>
                    )}
                    <button
                      className="btn-ghost h-8 text-[13px] text-danger border border-danger/30"
                      disabled={busyId === o.id}
                      onClick={() => removeOrder(o)}
                    >
                      {busyId === o.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      删除
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  tone,
  icon,
}: {
  label: string;
  value: number;
  sub: string;
  tone: string;
  icon?: boolean;
}) {
  return (
    <div className="card p-3.5">
      <div className="text-[12px] text-ink-3">{label}</div>
      <div className={`mt-1 text-[22px] font-semibold tabular-nums leading-none ${tone}`}>
        {icon ? <Coins className="w-5 h-5" /> : value}
      </div>
      <div className="mt-1 text-[11.5px] text-ink-3 tabular-nums">{sub}</div>
    </div>
  );
}

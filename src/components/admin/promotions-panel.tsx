"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { formatNumber } from "@/lib/format";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";

interface PromoRecord {
  id: number;
  createdAt: string;
  orderId: number | null;
  orderNo: string | null;
  orderTotal: number | null;
  buyerName: string | null;
  inviterName: string;
  amount: number;
  remark: string;
}

/** 推广订单版块（后台「订单管理 → 推广订单」，仅超级管理员）：被邀请会员的每笔消费分成明细，删除需敏感操作密码验证 */
export function PromotionsPanel() {
  const [records, setRecords] = useState<PromoRecord[]>([]);
  const [summary, setSummary] = useState<{ issued: number; reversed: number; net: number; orderCount: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notify, setNotify] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    const t = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/admin/promotions?q=${encodeURIComponent(query)}`);
        const json = (await res.json()) as {
          data?: { records: PromoRecord[]; summary: { issued: number; reversed: number; net: number; orderCount: number } };
          error?: string;
        };
        if (res.ok && json.data) {
          setRecords(json.data.records);
          setSummary(json.data.summary);
        }
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [query]);

  function flash(msg: string, ok = true) {
    setNotify({ ok, msg });
    window.setTimeout(() => setNotify(null), 2600);
  }

  async function removeRecord(r: PromoRecord) {
    const token = await ensureSensitiveByPolicy(
      "promo.delete",
      "删除推广记录属于敏感操作，将同步移除邀请人储值流水中的该条记录，删除后无法恢复",
    );
    if (token === null) return;
    setBusyId(r.id);
    try {
      const res = await fetch("/api/admin/promotions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", "X-Sensitive-Token": token },
        body: JSON.stringify({ ids: [r.id] }),
      });
      const json = (await res.json()) as { data?: { deleted: number }; error?: string };
      if (!res.ok) {
        flash(json.error ?? "删除失败", false);
        return;
      }
      flash(`已删除 ${json.data?.deleted ?? 1} 条推广记录（会员储值流水已同步移除）`);
      // 重新拉取（列表与汇总是一次请求）
      const refresh = await fetch(`/api/admin/promotions?q=${encodeURIComponent(query)}`);
      const rjson = (await refresh.json()) as {
        data?: { records: PromoRecord[]; summary: { issued: number; reversed: number; net: number; orderCount: number } };
      };
      if (refresh.ok && rjson.data) {
        setRecords(rjson.data.records);
        setSummary(rjson.data.summary);
      }
    } catch {
      flash("网络错误，请重试", false);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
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
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="按被邀请人 / 邀请人 / 订单号搜索"
              className="input pl-9"
            />
          </div>
          {summary && (
            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-[12.5px] sm:grid-cols-4">
              <p className="text-ink-3">
                奖励发放 <span className="num ml-1 font-semibold text-success">{formatNumber(summary.issued)}</span>
              </p>
              <p className="text-ink-3">
                奖励扣回 <span className="num ml-1 font-semibold text-danger">{formatNumber(summary.reversed)}</span>
              </p>
              <p className="text-ink-3">
                净支出 <span className="num ml-1 font-semibold text-foreground">{formatNumber(summary.net)}</span>
              </p>
              <p className="text-ink-3">
                涉及订单 <span className="num ml-1 font-semibold text-foreground">{summary.orderCount}</span>
              </p>
            </div>
          )}
        </div>
        <p className="mt-2.5 text-[12px] text-ink-3">
          推广奖励 = 被邀请会员「已完成交付」订单实付金额 × 3%，自动充入邀请人储值账户；订单取消自动扣回。该版块仅超级管理员可见，删除需敏感操作密码。
        </p>
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <p className="py-12 text-center text-[13px] text-ink-3">加载中…</p>
        ) : records.length === 0 ? (
          <p className="py-12 text-center text-[13px] text-ink-3">暂无推广订单记录</p>
        ) : (
          <div className="divide-y divide-line-soft">
            <div className="hidden items-center gap-x-3 whitespace-nowrap px-5 py-2 text-[11px] font-medium text-ink-3 md:grid md:grid-cols-[150px_130px_minmax(0,1fr)_120px_120px_minmax(0,1.2fr)_70px]">
              <span>时间</span>
              <span>被邀请用户</span>
              <span>订单 / 说明</span>
              <span className="text-right">消费金额</span>
              <span className="text-right">分成（3%）</span>
              <span>邀请人</span>
              <span className="text-right">操作</span>
            </div>
            {records.map((r) => {
              const issued = r.amount >= 0;
              return (
                <div
                  key={r.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-5 py-3 text-[13px] transition-colors hover:bg-black/[0.02] md:whitespace-nowrap md:grid-cols-[150px_130px_minmax(0,1fr)_120px_120px_minmax(0,1.2fr)_70px] md:gap-y-0"
                >
                  <span className="num text-[12px] text-ink-3">
                    {new Date(r.createdAt).toLocaleString("zh-CN", { hour12: false })}
                  </span>
                  <span className="truncate font-medium" title={r.buyerName ?? undefined}>
                    {r.buyerName ?? "—"}
                  </span>
                  <span className="flex min-w-0 items-center gap-2">
                    {r.orderNo ? <span className="num shrink-0 text-[12px] text-ink-3">{r.orderNo}</span> : null}
                    <span className="min-w-0 truncate text-[12px] text-ink-3" title={r.remark}>
                      {r.remark}
                    </span>
                  </span>
                  <span className="num hidden text-right text-ink-2 md:block">
                    {r.orderTotal != null ? formatNumber(r.orderTotal) : "—"}
                  </span>
                  <span className={`num hidden text-right font-semibold md:block ${issued ? "text-success" : "text-danger"}`}>
                    {issued ? "+" : ""}
                    {formatNumber(r.amount)}
                    <span className="ml-1 text-[10.5px] font-normal text-ink-3">{issued ? "入账" : "扣回"}</span>
                  </span>
                  <span className="hidden min-w-0 items-center gap-1.5 md:flex">
                    <span className="min-w-0 truncate rounded-pill bg-success/10 px-2 py-0.5 text-[11px] leading-[18px] text-success" title={r.inviterName}>
                      {r.inviterName}
                    </span>
                  </span>
                  <span className="hidden justify-end md:flex">
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => removeRecord(r)}
                      className="inline-flex items-center gap-1 rounded-pill border border-danger/30 px-2 py-0.5 text-[11px] text-danger hover:bg-danger/5 disabled:opacity-40"
                    >
                      删除
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

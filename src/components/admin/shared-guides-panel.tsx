"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  Bot,
  Crown,
  Eye,
  Globe,
  Loader2,
  Lock,
  PenLine,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { Equipment } from "@/lib/calc/types";
import { LOADOUT_SLOTS, type BackpackItem, type LoadoutSlots } from "@/lib/loadout-shared";
import { centerNotify } from "@/components/notify/center-notify";

/** AI 巡查结论（与数据层 LoadoutAiReview 结构一致） */
interface AiReview {
  result: "safe" | "risky" | "violation";
  summary: string;
  issues: string[];
  advice: string;
  contentHash: string;
  analyzedAt: string;
}

interface Row {
  id: number;
  memberId: number;
  memberName: string;
  name: string;
  tags: string[];
  tag: string;
  description: string;
  isPublic: boolean;
  adminUnshared: boolean;
  slots: LoadoutSlots;
  backpack: BackpackItem[];
  likes: number;
  dislikes: number;
  favorites: number;
  adminPinned: boolean;
  polishCount: number;
  maskedCount: number;
  maskedAt: string | null;
  maskedWords: string[];
  aiReview: AiReview | null;
  createdAt: string;
  updatedAt: string;
}

interface AiReport {
  id: number;
  name: string;
  memberName: string;
  result: "safe" | "risky" | "violation" | "skipped";
  summary: string;
  issues: string[];
  advice: string;
  skipped: boolean;
}

interface Props {
  isSuperAdmin: boolean;
  adminPermissions: string[];
}

type FilterKey = "all" | "public" | "unpublished" | "masked" | "risk" | "unreviewed";

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "全部方案" },
  { key: "public", label: "共享中" },
  { key: "unpublished", label: "已下架" },
  { key: "masked", label: "命中违禁词" },
  { key: "risk", label: "AI 判定有风险" },
  { key: "unreviewed", label: "未 AI 分析" },
];

export function SharedGuidesPanel({ isSuperAdmin, adminPermissions }: Props) {
  const can = (perm: string) => isSuperAdmin || adminPermissions.includes("*") || adminPermissions.includes(perm);
  const canManage = can("loadoutManage");
  const canPin = can("loadoutPin");

  const [rows, setRows] = useState<Row[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const [reports, setReports] = useState<AiReport[] | null>(null);
  const [detail, setDetail] = useState<Row | null>(null);

  const eqById = useMemo(() => new Map(equipment.map((e) => [e.id, e])), [equipment]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, b] = await Promise.all([
        fetch("/api/admin/loadouts", { cache: "no-store" }),
        fetch("/api/equipment", { cache: "no-store" }),
      ]);
      const aj = (await a.json()) as { data?: Row[]; error?: string };
      if (a.ok && aj.data) setRows(aj.data);
      if (b.ok) {
        const bj = (await b.json()) as { data?: Equipment[] };
        setEquipment(bj.data ?? []);
      }
      setSelected((prev) => prev.filter((id) => (aj.data ?? []).some((r) => r.id === id)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === "public" && !r.isPublic) return false;
      if (filter === "unpublished" && r.isPublic) return false;
      if (filter === "masked" && r.maskedCount <= 0) return false;
      if (filter === "risk" && (!r.aiReview || r.aiReview.result === "safe")) return false;
      if (filter === "unreviewed" && r.aiReview) return false;
      if (!kw) return true;
      return `${r.name} ${r.memberName} ${r.description} ${r.tags.join(" ")}`.toLowerCase().includes(kw);
    });
  }, [rows, filter, q]);

  const stats = useMemo(
    () => ({
      total: rows.length,
      shared: rows.filter((r) => r.isPublic).length,
      masked: rows.filter((r) => r.maskedCount > 0).length,
      risk: rows.filter((r) => r.aiReview && r.aiReview.result !== "safe").length,
      unreviewed: rows.filter((r) => !r.aiReview).length,
    }),
    [rows],
  );

  function toggleOne(id: number) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }
  function toggleAll() {
    setSelected((prev) => (prev.length === filtered.length ? [] : filtered.map((r) => r.id)));
  }

  async function patchBatch(action: "unpublish" | "publish" | "pin" | "unpin", ids: number[]) {
    if (ids.length === 0) {
      centerNotify({ kind: "warn", title: "请先选择方案", message: "勾选要处理的配装方案后再操作。" });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/loadouts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, action }),
      });
      const json = (await res.json()) as { data?: { affected?: number }; error?: string };
      if (!res.ok) {
        centerNotify({ kind: "err", title: "操作失败", message: json.error ?? "请稍后重试" });
        return;
      }
      const label = action === "unpublish" ? "取消共享" : action === "publish" ? "恢复共享" : action === "pin" ? "设为精选" : "取消精选";
      centerNotify({ kind: "ok", title: `已${label}`, message: `共处理 ${json.data?.affected ?? ids.length} 条配装方案。` });
      setSelected([]);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function runAiReview(ids: number[]) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/loadouts/ai-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ids.length > 0 ? { ids } : { limit: 8 }),
      });
      const json = (await res.json()) as { data?: { reports?: AiReport[]; analyzed?: number; skipped?: number }; error?: string };
      if (!res.ok || !json.data?.reports) {
        centerNotify({ kind: "err", title: "AI 巡查失败", message: json.error ?? "请稍后重试" });
        return;
      }
      setReports(json.data.reports);
      await load();
    } finally {
      setBusy(false);
    }
  }

  function slotSummary(r: Row): string {
    return LOADOUT_SLOTS.map((s) => {
      const ref = r.slots?.[s.key];
      if (!ref || typeof ref.id !== "number") return null;
      const eq = eqById.get(ref.id);
      return eq ? `${s.label}${eq.display_name}` : null;
    })
      .filter((v): v is string => !!v)
      .join(" · ");
  }

  function reviewBadge(r: Row) {
    if (!r.aiReview) return <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] text-ink-3">未分析</span>;
    const map = {
      safe: { cls: "bg-success/12 text-success", label: "AI 未发现风险" },
      risky: { cls: "bg-warning/15 text-warning", label: "AI 提示需关注" },
      violation: { cls: "bg-danger/12 text-danger", label: "AI 判定违规" },
    } as const;
    const m = map[r.aiReview.result];
    return <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${m.cls}`}>{m.label}</span>;
  }

  const statCards: { key: FilterKey; label: string; value: number; tone?: string }[] = [
    { key: "all", label: "全部方案", value: stats.total },
    { key: "public", label: "共享中", value: stats.shared, tone: "text-success" },
    { key: "masked", label: "命中违禁词", value: stats.masked, tone: "text-warning" },
    { key: "risk", label: "AI 判定有风险", value: stats.risk, tone: "text-danger" },
    { key: "unreviewed", label: "未 AI 分析", value: stats.unreviewed, tone: "text-ink-2" },
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {statCards.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setFilter(c.key)}
            className={`card flex flex-col items-start gap-0.5 p-3 text-left transition ${
              filter === c.key ? "ring-1 ring-accent" : "hover:bg-black/[0.02]"
            }`}
          >
            <span className="text-[11.5px] text-ink-3">{c.label}</span>
            <span className={`num text-[19px] font-bold ${c.tone ?? "text-ink"}`}>{c.value}</span>
          </button>
        ))}
      </div>

      <div className="card flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="input !py-1.5 !pl-9 !text-[12.5px]"
            placeholder="搜索方案名 / 分享人 / 简介关键词"
          />
        </div>
        <select value={filter} onChange={(e) => setFilter(e.target.value as FilterKey)} className="input !w-auto !py-1.5 !pl-3 !pr-8 !text-[12.5px]">
          {FILTERS.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => void load()} disabled={loading || busy} className="btn-ghost !py-1.5 !text-[12.5px] disabled:opacity-50">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} 刷新
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] text-ink-3">已选 {selected.length}</span>
          {canManage ? (
            <>
              <button type="button" disabled={busy || selected.length === 0} onClick={() => void patchBatch("unpublish", selected)} className="btn-ghost !py-1.5 !text-[12px] disabled:opacity-50" title="取消共享（从分享广场下架，不删除数据）">
                <Lock className="h-3.5 w-3.5" /> 取消共享
              </button>
              <button type="button" disabled={busy || selected.length === 0} onClick={() => void patchBatch("publish", selected)} className="btn-ghost !py-1.5 !text-[12px] disabled:opacity-50" title="恢复共享">
                <Globe className="h-3.5 w-3.5" /> 恢复共享
              </button>
              <button type="button" disabled={busy} onClick={() => void runAiReview(selected.length > 0 ? selected : [])} className="btn-ghost !py-1.5 !text-[12px] disabled:opacity-50" title="AI 巡查：逐帖分析是否违规，已分析且未修改的安全帖自动跳过">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bot className="h-3.5 w-3.5" />}
                {selected.length > 0 ? `AI 巡查 ${selected.length} 帖` : "AI 巡查未分析帖"}
              </button>
            </>
          ) : null}
          {canPin ? (
            <>
              <button type="button" disabled={busy || selected.length === 0} onClick={() => void patchBatch("pin", selected)} className="btn-ghost !py-1.5 !text-[12px] disabled:opacity-50">
                <Crown className="h-3.5 w-3.5" /> 设为精选
              </button>
              <button type="button" disabled={busy || selected.length === 0} onClick={() => void patchBatch("unpin", selected)} className="btn-ghost !py-1.5 !text-[12px] disabled:opacity-50">
                取消精选
              </button>
            </>
          ) : null}
        </div>
      </div>

      {loading ? (
        <p className="p-8 text-center text-[13px] text-ink-3">加载中…</p>
      ) : (
        <div className="card overflow-hidden p-0">
          <div className="flex items-center gap-3 border-b border-line-soft bg-black/[0.02] px-3 py-2 text-[11.5px] text-ink-3">
            <input type="checkbox" checked={filtered.length > 0 && selected.length === filtered.length} onChange={toggleAll} className="h-4 w-4 accent-accent" aria-label="全选" />
            <span className="flex-1">方案 / 分享人</span>
            <span className="hidden w-[190px] shrink-0 sm:block">状态</span>
            <span className="w-[268px] shrink-0 text-right">操作</span>
          </div>

          {filtered.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 border-b border-line-soft px-3 py-2.5 last:border-b-0">
              <input type="checkbox" checked={selected.includes(r.id)} onChange={() => toggleOne(r.id)} className="h-4 w-4 accent-accent" aria-label={`选择 ${r.name}`} />
              <div className="min-w-[180px] flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13.5px] font-semibold">{r.name}</span>
                  {r.adminPinned ? (
                    <span title="精选置顶" className="inline-flex">
                      <Crown className="h-3.5 w-3.5 text-warning" />
                    </span>
                  ) : null}
                  {r.tags.map((t) => (
                    <span key={t} className="rounded bg-accent/10 px-1.5 py-0.5 text-[10.5px] text-accent">
                      {t}
                    </span>
                  ))}
                </div>
                <p className="mt-0.5 truncate text-[11.5px] text-ink-3" title={slotSummary(r)}>
                  {r.memberName} · {new Date(r.updatedAt ?? r.createdAt).toLocaleString("zh-CN")}
                  {slotSummary(r) ? ` · ${slotSummary(r)}` : " · 暂未配置装备"}
                </p>
              </div>

              <div className="flex w-[190px] shrink-0 flex-wrap items-center gap-1.5">
                {r.isPublic ? (
                  <span className="flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-[11px] text-success">
                    <Globe className="h-3 w-3" /> 共享中
                  </span>
                ) : r.adminUnshared ? (
                  <span className="flex items-center gap-1 rounded-full bg-danger/12 px-2 py-0.5 text-[11px] text-danger" title="管理员下架：作者修改内容且无违禁词后才可重新共享">
                    <Lock className="h-3 w-3" /> 管理员下架
                  </span>
                ) : (
                  <span className="flex items-center gap-1 rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] text-ink-3">
                    <Lock className="h-3 w-3" /> 已下架
                  </span>
                )}
                {r.maskedCount > 0 ? (
                  <span className="flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning" title={`最近保存屏蔽了 ${r.maskedCount} 处违禁内容`}>
                    <AlertTriangle className="h-3 w-3" /> 命中违禁词
                  </span>
                ) : null}
                {reviewBadge(r)}
              </div>

              <div className="flex w-[268px] shrink-0 items-center justify-end gap-1">
                <button type="button" onClick={() => setDetail(r)} className="btn-ghost !px-2 !py-1 !text-[11.5px]">
                  <Eye className="h-3.5 w-3.5" /> 查看
                </button>
                {canManage ? (
                  <button type="button" disabled={busy} onClick={() => void runAiReview([r.id])} className="btn-ghost !px-2 !py-1 !text-[11.5px] disabled:opacity-50" title="对该帖做 AI 违规分析并生成报告">
                    <Sparkles className="h-3.5 w-3.5" /> AI 分析
                  </button>
                ) : null}
                {canPin ? (
                  <button type="button" disabled={busy} onClick={() => void patchBatch(r.adminPinned ? "unpin" : "pin", [r.id])} className="btn-ghost !px-2 !py-1 !text-[11.5px] disabled:opacity-50">
                    <Crown className="h-3.5 w-3.5" /> {r.adminPinned ? "取消精选" : "精选"}
                  </button>
                ) : null}
                {canManage ? (
                  <button type="button" disabled={busy} onClick={() => void patchBatch(r.isPublic ? "unpublish" : "publish", [r.id])} className={`btn-ghost !px-2 !py-1 !text-[11.5px] disabled:opacity-50 ${r.isPublic ? "!text-danger" : "!text-success"}`}>
                    {r.isPublic ? "取消共享" : "恢复共享"}
                  </button>
                ) : null}
              </div>
            </div>
          ))}

          {filtered.length === 0 ? <p className="p-8 text-center text-[13px] text-ink-3">没有符合条件的配装方案。</p> : null}
        </div>
      )}

      <p className="px-1 text-[11.5px] leading-relaxed text-ink-3">
        共享攻略管理：取消共享仅从分享广场下架、不删除数据（会员仍可在「个人配装方案」看到并重新共享）。AI 巡查会逐帖判断是否存在违法、广告引流、交易收购、外挂等内容；
        <span className="text-ink-2">已分析过、结论安全且内容未被修改的帖子会自动跳过，不重复消耗。</span>
      </p>

      {detail ? <DetailModal row={detail} eqById={eqById} onClose={() => setDetail(null)} /> : null}

      {reports ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="flex max-h-[86vh] w-full max-w-2xl flex-col rounded-2xl bg-card shadow-2xl">
            <div className="flex items-center justify-between border-b border-line-soft px-5 py-3.5">
              <h3 className="flex items-center gap-1.5 text-[15px] font-semibold">
                <Bot className="h-4 w-4 text-accent" /> AI 巡查报告
                <span className="text-[12px] font-normal text-ink-3">{reports.filter((r) => !r.skipped).length} 篇新分析</span>
              </h3>
              <button type="button" onClick={() => setReports(null)} className="rounded-full p-1 text-ink-3 hover:bg-black/5 hover:text-ink" aria-label="关闭">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
              {reports.map((rep) => {
                const tone =
                  rep.result === "safe"
                    ? { cls: "border-success/30 bg-success/[0.06]", icon: <ShieldCheck className="h-4 w-4 text-success" />, label: "未发现风险" }
                    : rep.result === "risky"
                      ? { cls: "border-warning/40 bg-warning/[0.07]", icon: <AlertTriangle className="h-4 w-4 text-warning" />, label: "需要关注" }
                      : rep.result === "violation"
                        ? { cls: "border-danger/40 bg-danger/[0.07]", icon: <ShieldAlert className="h-4 w-4 text-danger" />, label: "判定违规" }
                        : { cls: "border-line-soft bg-black/[0.02]", icon: <BadgeCheck className="h-4 w-4 text-ink-3" />, label: "已跳过（无需重复分析）" };
                return (
                  <div key={rep.id} className={`rounded-xl border p-3 ${tone.cls}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      {tone.icon}
                      <span className="text-[13.5px] font-semibold">{rep.name}</span>
                      <span className="text-[11.5px] text-ink-3">by {rep.memberName}</span>
                      <span className="ml-auto rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] font-medium text-ink-2">{tone.label}</span>
                    </div>
                    {rep.summary ? <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2">{rep.summary}</p> : null}
                    {rep.issues.length > 0 ? (
                      <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-[12px] text-danger/90">
                        {rep.issues.map((it, i) => (
                          <li key={i}>{it}</li>
                        ))}
                      </ul>
                    ) : null}
                    {rep.advice ? <p className="mt-1.5 rounded-lg bg-black/[0.04] p-2 text-[11.5px] leading-relaxed text-ink-3">建议：{rep.advice}</p> : null}
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 border-t border-line-soft px-5 py-3">
              {canManage ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const riskyIds = reports.filter((r) => r.result !== "safe" && !r.skipped).map((r) => r.id);
                    if (riskyIds.length === 0) {
                      centerNotify({ kind: "info", title: "没有需下架的帖子", message: "本次巡查结论均为安全。" });
                      return;
                    }
                    void patchBatch("unpublish", riskyIds);
                    setReports(null);
                  }}
                  className="btn-primary !bg-danger !text-white"
                >
                  <Lock className="h-3.5 w-3.5" /> 下架全部有风险帖
                </button>
              ) : null}
              <button type="button" onClick={() => setReports(null)} className="btn-primary">
                知道了
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DetailModal({ row, eqById, onClose }: { row: Row; eqById: Map<number, Equipment>; onClose: () => void }) {
  const used = LOADOUT_SLOTS.flatMap((s) => {
    const ref = row.slots?.[s.key];
    if (!ref || typeof ref.id !== "number") return [];
    const eq = eqById.get(ref.id);
    return eq ? [{ slot: s.label, name: eq.display_name, level: ref.level }] : [];
  });

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[86vh] w-full max-w-xl flex-col rounded-2xl bg-card shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-line-soft px-5 py-3.5">
          <div>
            <h3 className="flex flex-wrap items-center gap-1.5 text-[15px] font-semibold">
              {row.name}
              {row.adminPinned ? <Crown className="h-4 w-4 text-warning" /> : null}
            </h3>
            <p className="mt-0.5 text-[11.5px] text-ink-3">
              {row.memberName} · {row.isPublic ? "共享中" : "已下架"}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1 text-ink-3 hover:bg-black/5 hover:text-ink" aria-label="关闭">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <div className="flex flex-wrap gap-1.5">
            {row.tags.map((t) => (
              <span key={t} className="rounded bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                {t}
              </span>
            ))}
            {row.tags.length === 0 ? <span className="text-[12px] text-ink-3">未设置用途标签</span> : null}
          </div>
          <p className="whitespace-pre-wrap rounded-xl bg-black/[0.03] p-3 text-[13px] leading-relaxed text-ink-2">{row.description || "（无简介）"}</p>

          <div>
            <p className="mb-1 flex items-center gap-1 text-[12.5px] font-semibold text-ink-2">
              <PenLine className="h-3.5 w-3.5" /> 装备配置（{used.length} 件）
            </p>
            {used.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {used.map((u, i) => (
                  <span key={i} className="rounded-full border border-line-soft bg-black/[0.03] px-2.5 py-1 text-[11.5px] text-ink-2">
                    {u.slot} · {u.name} <span className="text-accent">{u.level}</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-ink-3">暂未配置装备。</p>
            )}
          </div>

          {row.backpack.length > 0 ? (
            <div>
              <p className="mb-1 flex items-center gap-1 text-[12.5px] font-semibold text-ink-2">
                <Trash2 className="h-3.5 w-3.5" /> 背包携带（{row.backpack.length}）
              </p>
              <div className="flex flex-wrap gap-1.5">
                {row.backpack.map((b, i) => {
                  const eq = eqById.get(b.id);
                  return (
                    <span key={i} className="rounded-full border border-line-soft bg-black/[0.03] px-2.5 py-1 text-[11.5px] text-ink-2">
                      {eq ? eq.display_name : `#${b.id}`} <span className="text-accent">{b.level}</span> ×{b.quantity}
                    </span>
                  );
                })}
              </div>
            </div>
          ) : null}

          {row.maskedCount > 0 ? (
            <div className="rounded-lg bg-warning/10 p-2.5 text-[12px] text-warning">
              <p className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  该方案保存时触发违禁词过滤，已自动屏蔽 {row.maskedCount} 处内容（{row.maskedAt ? new Date(row.maskedAt).toLocaleString("zh-CN") : ""}）。
                </span>
              </p>
              {row.maskedWords.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-5">
                  <span className="text-[11.5px] text-ink-3">命中内容：</span>
                  {row.maskedWords.map((w, i) => (
                    <span key={`${w}-${i}`} className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">
                      {w}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {row.aiReview ? (
            <div className={`rounded-xl border p-3 ${row.aiReview.result === "safe" ? "border-success/30 bg-success/[0.06]" : row.aiReview.result === "risky" ? "border-warning/40 bg-warning/[0.07]" : "border-danger/40 bg-danger/[0.07]"}`}>
              <p className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                {row.aiReview.result === "safe" ? <ShieldCheck className="h-4 w-4 text-success" /> : <ShieldAlert className="h-4 w-4 text-danger" />} AI 巡查结论
              </p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">{row.aiReview.summary}</p>
              {row.aiReview.issues.length > 0 ? (
                <ul className="mt-1 list-disc pl-5 text-[12px] text-danger/90">
                  {row.aiReview.issues.map((it, i) => (
                    <li key={i}>{it}</li>
                  ))}
                </ul>
              ) : null}
              {row.aiReview.advice ? <p className="mt-1 text-[11.5px] text-ink-3">建议：{row.aiReview.advice}</p> : null}
            </div>
          ) : (
            <p className="text-[12px] text-ink-3">尚未进行 AI 巡查。</p>
          )}
        </div>
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Inbox, Loader2, Megaphone, Send, Search, Trash2, X } from "lucide-react";
import { centerNotify } from "@/components/notify/center-notify";
import { confirmDialog } from "@/components/ui/confirm-dialog";

type Severity = "info" | "important" | "urgent";

const SEVERITY_OPTIONS: { value: Severity; label: string; desc: string; chip: string; active: string }[] = [
  {
    value: "info",
    label: "普通",
    desc: "日常公告 / 活动 / 更新说明",
    chip: "bg-accent/10 text-accent",
    active: "border-accent bg-accent-soft",
  },
  {
    value: "important",
    label: "重要",
    desc: "需要用户留意的业务变动",
    chip: "bg-warning/10 text-warning",
    active: "border-warning bg-warning/10",
  },
  {
    value: "urgent",
    label: "紧急",
    desc: "紧急 / 资金安全相关通知",
    chip: "bg-danger/10 text-danger",
    active: "border-danger bg-danger/10",
  },
];

type MemberHit = { id: number; name: string; login_name: string | null };

const MAX_TITLE = 60;
const MAX_CONTENT = 1000;

// ============ 通知记录（后台查看 + 批量删除） ============

const REC_PAGE_SIZE = 50;

const TYPE_LABELS: Record<string, string> = {
  ticket: "工单",
  recycle: "材料回收",
  balance: "资金",
  level: "等级",
  account: "账号",
  system: "系统广播",
};

interface NotifRec {
  id: number;
  memberName: string;
  type: string;
  title: string;
  content: string;
  isRead: boolean;
  severity: string;
  senderName: string | null;
  createdAt: string;
}

function formatRecTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 后台 - 发送通知（全体广播 / 指定会员私信） */
export function BroadcastPanel() {
  const [scope, setScope] = useState<"all" | "member">("all");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [severity, setSeverity] = useState<Severity>("info");
  const [sending, setSending] = useState(false);

  // 会员搜索（scope=member）
  const [keyword, setKeyword] = useState("");
  const [hits, setHits] = useState<MemberHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<MemberHit | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setDropdownOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  useEffect(() => {
    if (scope !== "member" || keyword.trim().length < 1) {
      setHits([]);
      return;
    }
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      void (async () => {
        setSearching(true);
        try {
          const res = await fetch(
            `/api/admin/members?keyword=${encodeURIComponent(keyword.trim())}&pageSize=8`,
          );
          const json = await res.json();
          setHits(Array.isArray(json?.data) ? json.data : []);
          setDropdownOpen(true);
        } catch {
          setHits([]);
        } finally {
          setSearching(false);
        }
      })();
    }, 300);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [keyword, scope]);

  const submit = useCallback(async () => {
    if (!title.trim() || !content.trim()) return;
    if (scope === "member" && !selected) return;
    setSending(true);
    try {
      const res = await fetch("/api/admin/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope,
          memberId: scope === "member" ? selected?.id : undefined,
          title: title.trim(),
          content: content.trim(),
          severity,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        centerNotify({ kind: "err", title: "发送失败", message: json?.error || `HTTP ${res.status}` });
        return;
      }
      const sent = Number(json?.data?.sent ?? 0);
      centerNotify({
        kind: "ok",
        title: "通知已发送",
        message: scope === "all" ? `已发送给全部 ${sent} 位用户` : `已私信发送给 ${selected?.name ?? "目标会员"}`,
      });
      setTitle("");
      setContent("");
      setSeverity("info");
      if (scope === "member") {
        setSelected(null);
        setKeyword("");
      }
    } catch (err) {
      centerNotify({ kind: "err", title: "发送失败", message: (err as Error).message || "网络异常" });
    } finally {
      setSending(false);
    }
  }, [scope, title, content, severity, selected]);

  const canSubmit = title.trim().length > 0 && content.trim().length > 0 && (scope === "all" || !!selected) && !sending;

  // ============ 通知记录列表状态 ============
  const [recs, setRecs] = useState<NotifRec[]>([]);
  const [recTotal, setRecTotal] = useState(0);
  const [recPage, setRecPage] = useState(1);
  const [recLoading, setRecLoading] = useState(false);
  const [fKeyword, setFKeyword] = useState("");
  const [appliedKeyword, setAppliedKeyword] = useState("");
  const [fType, setFType] = useState("");
  const [fRead, setFRead] = useState<"" | "read" | "unread">("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const recFilterDirty = Boolean(appliedKeyword.trim() || fType || fRead);

  const loadRecords = useCallback(async () => {
    setRecLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(recPage), pageSize: String(REC_PAGE_SIZE) });
      if (appliedKeyword.trim()) qs.set("keyword", appliedKeyword.trim());
      if (fType) qs.set("type", fType);
      if (fRead) qs.set("read", fRead);
      const res = await fetch(`/api/admin/notifications?${qs.toString()}`);
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data) {
        centerNotify({ kind: "err", title: "加载通知记录失败", message: json?.error || `HTTP ${res.status}` });
        return;
      }
      setRecs(Array.isArray(json.data.rows) ? json.data.rows : []);
      setRecTotal(Number(json.data.total ?? 0));
    } catch (err) {
      centerNotify({ kind: "err", title: "加载通知记录失败", message: (err as Error).message || "网络异常" });
    } finally {
      setRecLoading(false);
    }
  }, [recPage, appliedKeyword, fType, fRead]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const recPageMax = Math.max(1, Math.ceil(recTotal / REC_PAGE_SIZE));
  const allPageSelected = recs.length > 0 && recs.every((r) => selectedIds.has(r.id));

  function toggleRow(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllPage() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (recs.length > 0 && recs.every((r) => next.has(r.id))) {
        recs.forEach((r) => next.delete(r.id));
      } else {
        recs.forEach((r) => next.add(r.id));
      }
      return next;
    });
  }

  function resetRecFilters() {
    setFKeyword("");
    setAppliedKeyword("");
    setFType("");
    setFRead("");
    setRecPage(1);
  }

  async function deleteByBody(body: Record<string, unknown>, confirmTitle: string, confirmDesc: string, actionText: string) {
    const ok = await confirmDialog({ title: confirmTitle, description: confirmDesc, actionText, danger: true });
    if (!ok) return;
    setDeleting(true);
    try {
      const res = await fetch("/api/admin/notifications", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        centerNotify({ kind: "err", title: "删除失败", message: json?.error || `HTTP ${res.status}` });
        return;
      }
      centerNotify({ kind: "ok", title: "删除成功", message: `已删除 ${Number(json?.data?.deleted ?? 0)} 条通知记录` });
      setSelectedIds(new Set());
      if (recPage > 1) setRecPage(1);
      else void loadRecords();
    } catch (err) {
      centerNotify({ kind: "err", title: "删除失败", message: (err as Error).message || "网络异常" });
    } finally {
      setDeleting(false);
    }
  }

  function deleteSelected() {
    const ids = [...selectedIds];
    if (!ids.length || deleting) return;
    void deleteByBody(
      { ids },
      "删除所选通知",
      `将删除所选 ${ids.length} 条通知记录，接收方的站内信会同时消失，删除后不可恢复。`,
      "删除",
    );
  }

  function deleteFiltered() {
    if (!recFilterDirty || deleting) return;
    void deleteByBody(
      { all: true, keyword: appliedKeyword.trim() || undefined, type: fType || undefined, read: fRead || undefined },
      "删除当前筛选的全部通知",
      `将按当前筛选条件删除全部 ${recTotal} 条通知记录（不只是当前页），接收方的站内信会同时消失，删除后不可恢复。`,
      "全部删除",
    );
  }

  return (
    <div className="space-y-4">
    <div className="rounded-card border border-line-soft bg-card p-4 sm:p-5">
      <div className="mb-4 flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-full bg-accent/10 text-accent">
          <Megaphone className="size-4" aria-hidden />
        </span>
        <div>
          <h3 className="text-[14px] font-semibold text-ink">发送通知</h3>
          <p className="text-[12px] text-ink-3">向全体用户广播或私信指定会员，接收方将看到发送管理员</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {/* 发送对象 */}
        <div>
          <label className="mb-1.5 block text-[12px] font-medium text-ink-2">发送对象</label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => { setScope("all"); setSelected(null); }}
              className={`flex-1 rounded-md border px-3 py-2 text-[13px] font-medium transition-colors ${scope === "all" ? "border-accent bg-accent-soft text-accent" : "border-line text-ink-2 hover:bg-black/[0.03]"}`}
            >
              全体用户
            </button>
            <button
              type="button"
              onClick={() => setScope("member")}
              className={`flex-1 rounded-md border px-3 py-2 text-[13px] font-medium transition-colors ${scope === "member" ? "border-accent bg-accent-soft text-accent" : "border-line text-ink-2 hover:bg-black/[0.03]"}`}
            >
              指定会员
            </button>
          </div>
        </div>

        {/* 私信选人 */}
        {scope === "member" && (
          <div ref={boxRef} className="relative">
            <label className="mb-1.5 block text-[12px] font-medium text-ink-2">选择会员</label>
            {selected ? (
              <div className="flex items-center justify-between rounded-md border border-accent bg-accent-soft px-3 py-2">
                <span className="truncate text-[13px] font-medium text-accent">
                  {selected.name}
                  {selected.login_name ? `（${selected.login_name}）` : ""}
                </span>
                <button type="button" onClick={() => setSelected(null)} aria-label="重新选择" className="text-accent/70 hover:text-accent">
                  <X className="size-4" />
                </button>
              </div>
            ) : (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
                <input
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  onFocus={() => hits.length > 0 && setDropdownOpen(true)}
                  maxLength={50}
                  placeholder="输入昵称或登录账号搜索"
                  className="w-full rounded-md border border-line bg-bg py-2 pl-8 pr-3 text-[13px] text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-accent"
                />
                {searching && <Loader2 className="absolute right-3 top-1/2 size-3.5 -translate-y-1/2 animate-spin text-ink-3" />}
              </div>
            )}
            {!selected && dropdownOpen && hits.length > 0 && (
              <div className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-md border border-line bg-card py-1 shadow-xl">
                {hits.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => { setSelected(m); setDropdownOpen(false); setKeyword(""); }}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-[13px] text-ink transition-colors hover:bg-accent-soft"
                  >
                    <span className="truncate font-medium">{m.name}</span>
                    <span className="ml-2 shrink-0 text-[11px] text-ink-3">{m.login_name ?? "-"}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 重要程度 */}
      <div className="mt-4">
        <label className="mb-1.5 block text-[12px] font-medium text-ink-2">重要程度（决定接收方底色）</label>
        <div className="grid gap-2 sm:grid-cols-3">
          {SEVERITY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setSeverity(opt.value)}
              className={`rounded-md border p-2.5 text-left transition-colors ${severity === opt.value ? `${opt.active} border-2` : "border-line hover:bg-black/[0.03]"}`}
            >
              <span className={`mb-1 inline-block rounded-pill px-2 py-0.5 text-[11px] font-semibold ${opt.chip}`}>{opt.label}</span>
              <p className="text-[11.5px] leading-4 text-ink-3">{opt.desc}</p>
            </button>
          ))}
        </div>
      </div>

      {/* 标题 / 内容 */}
      <div className="mt-4">
        <label className="mb-1.5 block text-[12px] font-medium text-ink-2">
          标题 <span className="text-ink-3">（{title.length}/{MAX_TITLE}）</span>
        </label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={MAX_TITLE}
          placeholder="通知标题"
          className="w-full rounded-md border border-line bg-bg px-3 py-2 text-[13px] text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-accent"
        />
      </div>
      <div className="mt-3">
        <label className="mb-1.5 block text-[12px] font-medium text-ink-2">
          内容 <span className="text-ink-3">（{content.length}/{MAX_CONTENT}）</span>
        </label>
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          maxLength={MAX_CONTENT}
          rows={5}
          placeholder="通知正文，支持换行"
          className="w-full resize-none rounded-md border border-line bg-bg px-3 py-2 text-[13px] leading-5 text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-accent"
        />
      </div>

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          onClick={() => void submit()}
          disabled={!canSubmit}
          className="flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {sending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" aria-hidden />}
          {scope === "all" ? "发送给全体" : "发送私信"}
        </button>
      </div>
    </div>

      {/* 通知记录（查看 + 批量删除） */}
      <div className="rounded-card border border-line-soft bg-card p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-full bg-accent/10 text-accent">
              <Inbox className="size-4" aria-hidden />
            </span>
            <div>
              <h3 className="text-[14px] font-semibold text-ink">通知记录</h3>
              <p className="text-[12px] text-ink-3">共 {recTotal} 条 · 支持勾选或按筛选条件批量删除</p>
            </div>
          </div>
          {recLoading && <Loader2 className="size-4 animate-spin text-ink-3" />}
        </div>

        {/* 筛选行 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
            <input
              value={fKeyword}
              onChange={(e) => setFKeyword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setAppliedKeyword(fKeyword);
                  setRecPage(1);
                }
              }}
              maxLength={60}
              placeholder="按标题关键词筛选，回车应用"
              className="w-full rounded-md border border-line bg-bg py-2 pl-8 pr-3 text-[13px] text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-accent"
            />
          </div>
          <select
            value={fType}
            onChange={(e) => {
              setFType(e.target.value);
              setRecPage(1);
            }}
            className="rounded-md border border-line bg-bg px-2 py-2 text-[13px] text-ink outline-none focus:border-accent"
          >
            <option value="">全部类型</option>
            <option value="system">系统广播</option>
            <option value="ticket">工单</option>
            <option value="recycle">材料回收</option>
            <option value="balance">资金</option>
            <option value="level">等级</option>
            <option value="account">账号</option>
          </select>
          <select
            value={fRead}
            onChange={(e) => {
              setFRead(e.target.value as "" | "read" | "unread");
              setRecPage(1);
            }}
            className="rounded-md border border-line bg-bg px-2 py-2 text-[13px] text-ink outline-none focus:border-accent"
          >
            <option value="">全部状态</option>
            <option value="unread">未读</option>
            <option value="read">已读</option>
          </select>
          {recFilterDirty && (
            <button type="button" onClick={resetRecFilters} className="btn-ghost text-[12px] text-ink-2">
              清除筛选
            </button>
          )}
        </div>

        {/* 批量操作行 */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-ink-2">
            <input
              type="checkbox"
              className="accent-accent"
              checked={allPageSelected}
              onChange={toggleAllPage}
              disabled={recs.length === 0}
            />
            全选本页
          </label>
          <span className="text-[12px] text-ink-3">已选 {selectedIds.size} 条</span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {recFilterDirty && (
              <button
                type="button"
                onClick={deleteFiltered}
                disabled={deleting || recTotal === 0}
                className="btn-ghost text-[12px] text-danger disabled:opacity-40"
              >
                删除当前筛选全部（{recTotal}）
              </button>
            )}
            <button
              type="button"
              onClick={deleteSelected}
              disabled={deleting || selectedIds.size === 0}
              className="btn-danger inline-flex items-center gap-1 px-2.5 py-1 text-[12px] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {deleting ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" aria-hidden />}
              删除所选（{selectedIds.size}）
            </button>
          </div>
        </div>

        {/* 记录列表（原生滚动，禁 ScrollArea 包 table） */}
        <div className="mt-3 max-h-[460px] overflow-y-auto rounded-md border border-line">
          <table className="w-full text-left text-[12.5px]">
            <thead className="sticky top-0 bg-bg text-[11px] uppercase tracking-wide text-ink-3">
              <tr>
                <th className="w-10 px-2 py-2 font-medium">选择</th>
                <th className="px-2 py-2 font-medium">接收会员</th>
                <th className="px-2 py-2 font-medium">通知</th>
                <th className="px-2 py-2 font-medium">类型</th>
                <th className="px-2 py-2 font-medium">状态</th>
                <th className="px-2 py-2 font-medium">发送人</th>
                <th className="whitespace-nowrap px-2 py-2 font-medium">时间</th>
              </tr>
            </thead>
            <tbody>
              {recs.map((r) => (
                <tr key={r.id} className="border-t border-line-soft transition-colors hover:bg-black/[0.02]">
                  <td className="px-2 py-2 align-top">
                    <input type="checkbox" className="accent-accent" checked={selectedIds.has(r.id)} onChange={() => toggleRow(r.id)} />
                  </td>
                  <td className="px-2 py-2 align-top font-medium text-ink">{r.memberName}</td>
                  <td className="max-w-[320px] px-2 py-2 align-top">
                    <p className="truncate text-[13px] font-medium text-ink">{r.title}</p>
                    {r.content && <p className="truncate text-[11.5px] text-ink-3">{r.content}</p>}
                  </td>
                  <td className="px-2 py-2 align-top text-ink-2">{TYPE_LABELS[r.type] ?? r.type}</td>
                  <td className="px-2 py-2 align-top">
                    <span className={`inline-block rounded-pill px-2 py-0.5 text-[11px] font-semibold ${r.isRead ? "bg-ink-2/10 text-ink-2" : "bg-accent/15 text-accent"}`}>
                      {r.isRead ? "已读" : "未读"}
                    </span>
                  </td>
                  <td className="px-2 py-2 align-top text-ink-2">{r.senderName ?? "-"}</td>
                  <td className="whitespace-nowrap px-2 py-2 align-top text-ink-3">{formatRecTime(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!recLoading && recs.length === 0 && (
            <p className="py-10 text-center text-[13px] text-ink-3">暂无通知记录</p>
          )}
        </div>

        {/* 分页 */}
        {recTotal > REC_PAGE_SIZE && (
          <div className="mt-3 flex items-center justify-end gap-2 text-[12px] text-ink-2">
            <span>
              第 {recPage} / {recPageMax} 页
            </span>
            <button
              type="button"
              className="btn-ghost text-[12px] disabled:opacity-40"
              disabled={recPage <= 1}
              onClick={() => setRecPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="size-3.5" aria-hidden />
              上一页
            </button>
            <button
              type="button"
              className="btn-ghost text-[12px] disabled:opacity-40"
              disabled={recPage >= recPageMax}
              onClick={() => setRecPage((p) => Math.min(recPageMax, p + 1))}
            >
              下一页
              <ChevronRight className="size-3.5" aria-hidden />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

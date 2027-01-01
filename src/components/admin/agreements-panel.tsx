"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Eye, FileText, History, Loader2, Send } from "lucide-react";

interface AgreementVersion {
  id: number | null;
  kind: "register" | "loadout_share"|"privacy"|"third_party"|"about";
  version: number;
  title: string;
  content: string;
  summary: string | null;
  active: boolean;
  publishedBy: number | null;
  publishedByName: string | null;
  publishedAt: string | null;
  isSeed?: boolean;
}

type AgreementsResponse = { data?: { register: AgreementVersion[]; loadoutShare: AgreementVersion[];privacy:AgreementVersion[];third_party:AgreementVersion[];about:AgreementVersion[] }; error?: string };

const KIND_CARDS: { kind: "register" | "loadout_share"|"privacy"|"third_party"|"about"; label: string; desc: string }[] = [
  { kind: "register", label: "用户注册协议", desc: "新用户注册时必须勾选同意，签署记录含协议原文快照" },
  {kind:"privacy",label:"隐私政策",desc:"与用户协议分别留存签署版本"},
  {kind:"third_party",label:"第三方信息处理",desc:"按真实服务商和用途维护"},
  {kind:"about",label:"关于本站",desc:"网站服务与联系渠道"},
  { kind: "loadout_share", label: "配装方案共享上传须知", desc: "用户首次公开共享方案时须同意，更新后需重新同意" },
];

function formatTime(t: string | null): string {
  if (!t) return "—";
  try {
    return new Date(t).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return t;
  }
}

export function AgreementsPanel() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [data, setData] = useState<{ register: AgreementVersion[]; loadoutShare: AgreementVersion[];privacy:AgreementVersion[];third_party:AgreementVersion[];about:AgreementVersion[] } | null>(null);
  // 每个 kind 一份草稿（预填当前生效版本，可编辑发布新版本）
  const [drafts, setDrafts] = useState<Record<string, { title: string; content: string; summary: string; notifyAll: boolean }>>({});
  const [viewDoc, setViewDoc] = useState<AgreementVersion | null>(null);
  const [notifyConfirm, setNotifyConfirm] = useState<{ kind: "register" | "loadout_share"|"privacy"|"third_party"|"about"; version: number; title: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/agreements");
      const json = (await res.json()) as AgreementsResponse;
      if (!res.ok || !json.data) {
        setError(json.error ?? "加载失败");
        return;
      }
      setData(json.data);
      const next: Record<string, { title: string; content: string; summary: string; notifyAll: boolean }> = {};
      for (const card of KIND_CARDS) {
        const versions = json.data[card.kind==="loadout_share"?"loadoutShare":card.kind];
        const current = versions[0];
        next[card.kind] = {
          title: current?.title ?? "",
          content: current?.content ?? "",
          summary: "",
          notifyAll: true,
        };
      }
      setDrafts(next);
    } catch {
      setError("网络错误，请重试");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const publish = async (kind: "register" | "loadout_share"|"privacy"|"third_party"|"about") => {
    const draft = drafts[kind];
    if (!draft) return;
    if (draft.content.trim().length < 50) {
      setError("协议内容太短（至少 50 字）");
      return;
    }
    setSaving(kind);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/agreements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          title: draft.title,
          content: draft.content,
          summary: draft.summary || null,
          notifyAll: draft.notifyAll,
        }),
      });
      const json = (await res.json()) as { notice?: string; error?: string };
      if (!res.ok) {
        setError(json.error ?? "发布失败");
        return;
      }
      setNotice(json.notice ?? "已发布");
      await load();
    } catch {
      setError("网络错误，请重试");
    } finally {
      setSaving(null);
    }
  };

  const sendNotify = async (kind: "register" | "loadout_share"|"privacy"|"third_party"|"about", version: number, title: string) => {
    setSaving(`notify-${kind}-${version}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/agreements/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, version }),
      });
      const json = (await res.json()) as { notice?: string; error?: string };
      if (!res.ok) {
        setError(json.error ?? "发送失败");
        return;
      }
      setNotice(json.notice ?? "已通知");
    } catch {
      setError("网络错误，请重试");
    } finally {
      setSaving(null);
      setNotifyConfirm(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <FileText className="h-4.5 w-4.5 text-ink-2" />
        <h2 className="text-[16px] font-semibold">协议管理</h2>
        <span className="text-[12px] text-ink-3">版本化存档 · 签署记录不可修改 · 可通知全员</span>
      </div>

      {notice && <div className="rounded-lg border border-line bg-card px-4 py-2.5 text-[13px] text-success">{notice}</div>}
      {error && <div className="rounded-lg border border-line bg-card px-4 py-2.5 text-[13px] text-danger">{error}</div>}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-ink-3">
          <Loader2 className="h-4 w-4 animate-spin" />
          加载中…
        </div>
      ) : (
        <div className="grid gap-6 xl:grid-cols-2">
          {KIND_CARDS.map((card) => {
            const versions: AgreementVersion[] = data?.[card.kind==="loadout_share"?"loadoutShare":card.kind]??[];
            const current = versions[0];
            const draft = drafts[card.kind];
            return (
              <section key={card.kind} className="card p-5">
                <div className="mb-1 flex items-center justify-between">
                  <h3 className="text-[15px] font-semibold">{card.label}</h3>
                  {current && (
                    <span className="rounded-full bg-accent/12 px-2.5 py-0.5 text-[12px] font-medium text-accent">
                      当前 v{current.version}
                    </span>
                  )}
                </div>
                <p className="mb-4 text-[12px] leading-relaxed text-ink-3">{card.desc}</p>
                {current && (
                  <p className="mb-4 rounded-lg bg-muted/60 px-3 py-2 text-[12px] text-ink-2">
                    生效版本发布于 {formatTime(current.publishedAt)}
                    {current.publishedByName ? ` · 操作人 ${current.publishedByName}` : ""}
                    {current.summary ? ` · 要点：${current.summary}` : ""}
                  </p>
                )}

                <div className="space-y-3">
                  <div>
                    <p className="field-label mb-1.5">协议名称</p>
                    <input
                      value={draft?.title ?? ""}
                      onChange={(e) =>
                        setDrafts((d) => ({ ...d, [card.kind]: { ...d[card.kind], title: e.target.value } }))
                      }
                      className="input"
                      placeholder="协议标题"
                    />
                  </div>
                  <div>
                    <p className="field-label mb-1.5">协议正文（编辑后发布为新版本，历史版本不可改）</p>
                    <textarea
                      value={draft?.content ?? ""}
                      onChange={(e) =>
                        setDrafts((d) => ({ ...d, [card.kind]: { ...d[card.kind], content: e.target.value } }))
                      }
                      className="input min-h-[240px] resize-y font-mono text-[12.5px] leading-relaxed"
                    />
                  </div>
                  <div>
                    <p className="field-label mb-1.5">更新要点（用于站内通知，可留空）</p>
                    <input
                      value={draft?.summary ?? ""}
                      onChange={(e) =>
                        setDrafts((d) => ({ ...d, [card.kind]: { ...d[card.kind], summary: e.target.value } }))
                      }
                      className="input"
                      placeholder="例如：新增了关于虚拟物品交易风险的第 4 条"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[13px] text-ink-2">
                    <input
                      type="checkbox"
                      checked={draft?.notifyAll ?? true}
                      onChange={(e) =>
                        setDrafts((d) => ({ ...d, [card.kind]: { ...d[card.kind], notifyAll: e.target.checked } }))
                      }
                      className="h-3.5 w-3.5 accent-accent"
                    />
                    发布后立即通知所有用户（也可稍后在历史版本中通知）
                  </label>
                  <button
                    type="button"
                    onClick={() => void publish(card.kind)}
                    disabled={saving === card.kind}
                    className="btn-primary w-full disabled:opacity-60"
                  >
                    {saving === card.kind ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
                    发布新版本
                  </button>
                </div>

                {versions.length > 0 && (
                  <div className="mt-5">
                    <p className="mb-2 flex items-center gap-1.5 text-[13px] font-medium">
                      <History className="h-3.5 w-3.5 text-ink-3" />
                      历史版本（只读）
                    </p>
                    <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                      {versions.map((v) => (
                        <div
                          key={`${v.kind}-${v.version}`}
                          className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-[12.5px]"
                        >
                          <div className="min-w-0">
                            <span className="font-medium">v{v.version}</span>
                            <span className={v.active ? "ml-2 text-success" : "ml-2 text-ink-3"}>
                              {v.active ? "生效中" : "已退役"}
                            </span>
                            <span className="ml-2 text-ink-3">{formatTime(v.publishedAt)}</span>
                            {v.summary && <p className="truncate text-ink-3">要点：{v.summary}</p>}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewDoc(v)}
                              className="btn-ghost rounded-control px-2.5 py-1 text-[12px]"
                              title="查看全文"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {!v.active && (
                              <button
                                type="button"
                                onClick={() => setNotifyConfirm({ kind: card.kind, version: v.version, title: v.title })}
                                disabled={saving === `notify-${card.kind}-${v.version}`}
                                className="btn-ghost rounded-control px-2.5 py-1 text-[12px]"
                                title="通知所有用户该版本更新要点"
                              >
                                {saving === `notify-${card.kind}-${v.version}` ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <BellRing className="h-3.5 w-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {viewDoc && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4" onClick={() => setViewDoc(null)}>
          <div
            className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-line bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <span className="text-[15px] font-semibold">
                {viewDoc.title}
                <span className="ml-2 text-[12px] text-ink-3">v{viewDoc.version}</span>
              </span>
              <button type="button" onClick={() => setViewDoc(null)} className="text-ink-3 hover:text-foreground">
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4">
              <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">{viewDoc.content}</div>
            </div>
            <div className="flex justify-end border-t border-line px-5 py-3">
              <button type="button" onClick={() => setViewDoc(null)} className="btn-ghost rounded-control px-4 py-1.5 text-[13px]">
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {notifyConfirm && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4" onClick={() => setNotifyConfirm(null)}>
          <div className="w-full max-w-sm rounded-xl border border-line bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <p className="text-[15px] font-semibold">通知所有用户</p>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-2">
              将向全部用户发送站内信：「{notifyConfirm.title}已更新至 v{notifyConfirm.version}」。
              确定发送吗？
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNotifyConfirm(null)}
                className="btn-ghost rounded-control px-4 py-1.5 text-[13px]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void sendNotify(notifyConfirm.kind, notifyConfirm.version, notifyConfirm.title)}
                disabled={saving === `notify-${notifyConfirm.kind}-${notifyConfirm.version}`}
                className="btn-primary rounded-control px-4 py-1.5 text-[13px] disabled:opacity-60"
              >
                {saving === `notify-${notifyConfirm.kind}-${notifyConfirm.version}` ? (
                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <BellRing className="mr-1 h-3.5 w-3.5" />
                )}
                确定通知
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

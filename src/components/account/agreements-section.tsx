"use client";

import { useCallback, useEffect, useState } from "react";
import { FileCheck2, Loader2, ScrollText } from "lucide-react";

interface Signature {
  id: number;
  kind: "register" | "loadout_share" | "privacy";
  kindLabel: string;
  version: number;
  contentSnapshot: string;
  agreedAt: string;
}

function formatTime(t: string): string {
  try {
    return new Date(t).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return t;
  }
}

/** 「我的协议」：本人已签署协议列表 + 只读原文弹窗（电子签章记录，不可修改/不可撤销） */
export function AgreementsSection() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [signatures, setSignatures] = useState<Signature[]>([]);
  const [viewDoc, setViewDoc] = useState<Signature | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/account?view=agreements");
      const json = (await res.json()) as { data?: { signatures: Signature[] }; error?: string };
      if (!res.ok || !json.data) {
        setError(json.error ?? "加载失败");
        return;
      }
      setSignatures(json.data.signatures ?? []);
    } catch {
      setError("网络错误，请重试");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="card p-6">
      <p className="mb-1 flex items-center gap-2 text-[15px] font-semibold">
        <FileCheck2 className="h-4 w-4" /> 我的协议
      </p>
      <p className="mb-4 text-[12px] leading-relaxed text-ink-3">
        以下为你在本平台签署过的协议记录。签署时已同步保存协议原文快照，记录一经生成不可修改、不可撤销，平台与你各执一份。
      </p>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-ink-3">
          <Loader2 className="h-4 w-4 animate-spin" />
          加载中…
        </div>
      ) : error ? (
        <p className="py-8 text-center text-[13px] text-danger">{error}</p>
      ) : signatures.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-ink-3">暂无签署记录</p>
      ) : (
        <div className="space-y-2.5">
          {signatures.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-line px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-medium">
                  {s.kindLabel}
                  <span className="ml-2 rounded-full bg-accent/10 px-2 py-0.5 text-[11.5px] font-medium text-accent">
                    v{s.version}
                  </span>
                </p>
                <p className="mt-0.5 text-[12px] text-ink-3">签署时间：{formatTime(s.agreedAt)}</p>
              </div>
              <button
                type="button"
                onClick={() => setViewDoc(s)}
                className="btn-ghost shrink-0 rounded-control px-3 py-1.5 text-[12.5px]"
              >
                <ScrollText className="mr-1 h-3.5 w-3.5" />
                查看协议原文
              </button>
            </div>
          ))}
        </div>
      )}

      {viewDoc && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4" onClick={() => setViewDoc(null)}>
          <div
            className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-line bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <span className="text-[15px] font-semibold">
                {viewDoc.kindLabel}
                <span className="ml-2 text-[12px] text-ink-3">v{viewDoc.version} · 签署于 {formatTime(viewDoc.agreedAt)}</span>
              </span>
              <button type="button" onClick={() => setViewDoc(null)} className="text-ink-3 hover:text-foreground">
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4">
              <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink-2">{viewDoc.contentSnapshot}</div>
            </div>
            <div className="border-t border-line px-5 py-3">
              <p className="text-center text-[11.5px] text-ink-3">电子签署存档 · 与平台留存版本一致 · 不可修改与撤销</p>
              <div className="mt-2 flex justify-end">
                <button type="button" onClick={() => setViewDoc(null)} className="btn-ghost rounded-control px-4 py-1.5 text-[13px]">
                  关闭
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, X, XCircle } from "lucide-react";

export type CenterNotifyKind = "ok" | "error" | "err" | "info" | "warn";
export interface CenterNotifyOptions {
  kind?: CenterNotifyKind;
  /** kind 别名 */
  type?: CenterNotifyKind;
  title?: string;
  /** 支持 ReactNode：可内嵌超链接等富文本 */
  message: ReactNode;
  /** 自动关闭毫秒数，0 = 需手动点确定 */
  duration?: number;
}

type Store = CenterNotifyOptions | null;

let current: Store = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

/** 全局中间弹窗：从任意组件调用即可弹出居中提示（重要/关键通知用） */
export function centerNotify(opts: CenterNotifyOptions) {
  current = opts;
  emit();
}

export function closeCenterNotify() {
  current = null;
  emit();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): Store {
  return current;
}

/** 服务端渲染快照：SSR 时恒为 null（弹窗仅客户端可用），避免 Missing getServerSnapshot */
const getServerSnapshot = (): Store => null;

/** 语义色统一走设计令牌，随主题（含会员等级分层主题/深色模式）自动适配 */
const kindStyle: Record<
  NonNullable<CenterNotifyOptions["kind"]>,
  { icon: React.ReactNode; color: string }
> = {
  ok: { icon: <CheckCircle2 className="h-8 w-8" />, color: "var(--color-success)" },
  error: { icon: <XCircle className="h-8 w-8" />, color: "var(--color-danger)" },
  err: { icon: <XCircle className="h-8 w-8" />, color: "var(--color-danger)" },
  warn: { icon: <AlertCircle className="h-8 w-8" />, color: "var(--color-warning)" },
  info: { icon: <Info className="h-8 w-8" />, color: "var(--color-accent)" },
};

/** 挂载在根布局一次，全局中间弹窗宿主 */
export function CenterNotifyHost() {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (!state || state.duration === 0) return;
    const t = setTimeout(() => closeCenterNotify(), state.duration ?? 3200);
    return () => clearTimeout(t);
  }, [state]);

  if (!state) return null;
  const kind = state.kind ?? state.type ?? "info";
  const s = kindStyle[kind];
  const needBtn = state.duration === 0;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto p-4 backdrop-blur-sm"
      style={{ background: "rgba(0,0,0,0.35)" }}
      role="dialog"
      aria-modal="true"
      onClick={() => closeCenterNotify()}
    >
      <div
        className="w-[min(90vw,420px)] animate-[float-pop_.22s_cubic-bezier(0.25,0.1,0.25,1)] p-6 text-center"
        style={{
          background: "var(--color-surface)",
          border: "1px solid var(--color-line-soft)",
          borderRadius: "var(--radius-card)",
          boxShadow: "var(--shadow-pop)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full"
          style={{
            color: s.color,
            background: `color-mix(in srgb, ${s.color} 12%, transparent)`,
          }}
        >
          {s.icon}
        </div>
        {state.title && (
          <h3
            className="mb-1.5 text-[17px] font-semibold"
            style={{ color: "var(--color-ink)" }}
          >
            {state.title}
          </h3>
        )}
        <p
          className="mb-6 whitespace-pre-line text-[15px] leading-relaxed"
          style={{ color: "var(--color-ink-2)" }}
        >
          {state.message}
        </p>
        <div className="flex justify-center">
          {needBtn ? (
            <button
              onClick={() => closeCenterNotify()}
              className="h-10 px-6 text-[15px] font-medium text-white transition-opacity hover:opacity-90"
              style={{
                background: kind === "error" || kind === "err" ? "var(--color-danger)" : kind === "warn" ? "var(--color-warning)" : "var(--color-accent)",
                borderRadius: "var(--radius-control)",
              }}
            >
              知道了
            </button>
          ) : (
            <button
              onClick={() => closeCenterNotify()}
              className="flex items-center gap-1 text-[13px] transition-colors"
              style={{ color: "var(--color-ink-3)" }}
            >
              <X className="h-3.5 w-3.5" /> 关闭
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

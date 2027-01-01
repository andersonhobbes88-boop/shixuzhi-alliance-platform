"use client";

import { useEffect, useSyncExternalStore } from "react";
import { AlertCircle, CheckCircle2, Info, XCircle } from "lucide-react";

export type CenterToastKind = "ok" | "error" | "err" | "info" | "warn";

interface CenterToastOptions {
  kind?: CenterToastKind;
  /** kind 别名 */
  type?: CenterToastKind;
  message: string;
  /** 自动关闭毫秒数，默认 2400 */
  duration?: number;
}

type Store = CenterToastOptions | null;

let current: Store = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

/**
 * 全局居中轻量提示（无遮罩、屏幕正中间、自动消失）。
 * 全站操作成功 / 失败 / 信息提示统一走此通道，取代分散的底部 toast。
 */
export function centerToast(opts: CenterToastOptions) {
  current = opts;
  emit();
}

export function closeCenterToast() {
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

/** SSR 快照恒为 null，避免 hydrated 不一致 */
const getServerSnapshot = (): Store => null;

const kindIcon: Record<
  NonNullable<CenterToastOptions["kind"]>,
  React.ReactNode
> = {
  ok: <CheckCircle2 size={18} />,
  error: <XCircle size={18} />,
  err: <XCircle size={18} />,
  warn: <AlertCircle size={18} />,
  info: <Info size={18} />,
};

const kindColor: Record<
  NonNullable<CenterToastOptions["kind"]>,
  { fg: string; bg: string }
> = {
  ok: { fg: "var(--color-success)", bg: "color-mix(in srgb, var(--color-success) 14%, var(--color-surface))" },
  error: { fg: "var(--color-danger)", bg: "color-mix(in srgb, var(--color-danger) 14%, var(--color-surface))" },
  err: { fg: "var(--color-danger)", bg: "color-mix(in srgb, var(--color-danger) 14%, var(--color-surface))" },
  warn: { fg: "var(--color-warning)", bg: "color-mix(in srgb, var(--color-warning) 16%, var(--color-surface))" },
  info: { fg: "var(--color-accent)", bg: "color-mix(in srgb, var(--color-accent) 16%, var(--color-surface))" },
};

/** 挂载在根布局一次，全局居中轻量提示宿主 */
export function CenterToastHost() {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (!state) return;
    const t = setTimeout(closeCenterToast, state.duration ?? 2400);
    return () => clearTimeout(t);
  }, [state]);

  if (!state) return null;
  const kind = state.kind ?? state.type ?? "info";
  const icon = kindIcon[kind];
  const c = kindColor[kind];

  return (
    <div
      className="pointer-events-none fixed inset-0 z-[130] flex items-center justify-center p-4"
      role="status"
      aria-live="polite"
    >
      <div
        className="max-w-[90vw] animate-rise items-center gap-2.5 rounded-full border px-4 py-2.5 text-[13.5px] font-medium"
        style={{
          background: "var(--color-surface)",
          borderColor: "var(--color-line-soft)",
          color: "var(--color-ink)",
          boxShadow: "var(--shadow-pop)",
        }}
      >
        <span className="inline-flex items-center gap-2">
          <span
            className="flex h-6 w-6 items-center justify-center rounded-full"
            style={{ color: c.fg, background: c.bg }}
          >
            {icon}
          </span>
          <span>{state.message}</span>
        </span>
      </div>
    </div>
  );
}
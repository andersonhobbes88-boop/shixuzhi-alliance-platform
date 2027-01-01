"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";

type CaptchaStatus = "idle" | "dragging" | "verifying" | "success" | "error";

const HANDLE_SIZE = 44; // 滑块宽（含 3px 内边距）

/**
 * 滑动验证组件（防恶意注册）
 * - 按住滑块拖到最右侧 → 请求 /api/auth/captcha 换取一次性签名 token
 * - token 通过 onToken 交给表单，随注册请求提交并由服务端校验
 * - 自托管实现，免费、无第三方依赖；配色跟随全站明暗主题
 */
export function SliderCaptcha({
  onToken,
  resetSignal,
}: {
  onToken: (token: string | null) => void;
  resetSignal?: number;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const maxXRef = useRef(0);
  const startXRef = useRef(0);
  const dragBaseRef = useRef(0);
  const positionRef = useRef(0);

  const [x, setX] = useState(0);
  const [status, setStatus] = useState<CaptchaStatus>("idle");

  const measure = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    maxXRef.current = Math.max(0, el.clientWidth - HANDLE_SIZE);
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  // 外部触发重置（如表单提交失败后）
  useEffect(() => {
    if (resetSignal === undefined) return;
    setStatus("idle");
    setX(0);
    positionRef.current = 0;
    onToken(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);

  async function complete() {
    setStatus("verifying");
    try {
      const res = await fetch("/api/auth/captcha");
      const json = (await res.json()) as { data?: { token?: string }; error?: string };
      if (!res.ok || !json.data?.token) throw new Error(json.error ?? "failed");
      setStatus("success");
      onToken(json.data.token);
    } catch {
      setStatus("error");
      onToken(null);
      window.setTimeout(() => {
        setStatus("idle");
        setX(0);
      }, 900);
    }
  }

  function onPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (status === "success" || status === "verifying") return;
    measure();
    e.currentTarget.setPointerCapture(e.pointerId);
    startXRef.current = e.clientX;
    dragBaseRef.current = x;
    positionRef.current = x;
    setStatus("dragging");
  }

  function onPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (status !== "dragging") return;
    const dx = e.clientX - startXRef.current;
    const nextX = Math.min(Math.max(0, dragBaseRef.current + dx), maxXRef.current);
    positionRef.current = nextX;
    setX(nextX);
  }

  function onPointerUp() {
    if (status !== "dragging") return;
    // pointerup may arrive in the same frame as the last pointermove. React's
    // state closure can still contain the previous x, so use the ref that is
    // updated synchronously during dragging.
    const currentX = positionRef.current;
    if (currentX >= maxXRef.current - 6) {
      setX(maxXRef.current);
      positionRef.current = maxXRef.current;
      void complete();
    } else {
      setStatus("idle");
      setX(0);
      positionRef.current = 0;
    }
  }

  const done = status === "success";
  const pct = maxXRef.current > 0 ? x / maxXRef.current : 0;

  return (
    <div
      ref={trackRef}
      className={
        "relative h-11 w-full select-none overflow-hidden rounded-xl border transition-colors " +
        (done
          ? "border-success/50 bg-success/10"
          : status === "error"
            ? "border-danger/50 bg-danger/10"
            : "border-ink/10 bg-ink/[0.03]")
      }
    >
      {/* 拖动填充 */}
      {!done && (
        <div
          className="absolute inset-y-0 left-0 bg-accent/10"
          style={{ width: x + HANDLE_SIZE }}
        />
      )}

      {/* 提示文案 */}
      {(status === "idle" || status === "dragging") && (
        <p
          className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 text-[12.5px] text-ink-3"
          style={{ opacity: status === "dragging" ? Math.max(0.15, 1 - pct * 1.6) : 1 }}
        >
          <ChevronRight className="h-3.5 w-3.5" />
          按住滑块，拖动到最右侧完成验证
        </p>
      )}
      {status === "verifying" && (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 text-[12.5px] text-ink-3">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          正在验证…
        </p>
      )}
      {done && (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-success">
          <ShieldCheck className="h-4 w-4" />
          验证通过
        </p>
      )}
      {status === "error" && (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 text-[12.5px] text-danger">
          <TriangleAlert className="h-3.5 w-3.5" />
          验证失败，请重试
        </p>
      )}

      {/* 滑块手柄 */}
      <button
        type="button"
        aria-label="滑动验证"
        disabled={done || status === "verifying"}
        draggable={false}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
        className={
          "absolute left-[3px] top-[3px] z-10 flex h-[38px] w-[38px] touch-none items-center justify-center rounded-lg text-white shadow-md outline-none " +
          (done
            ? "bg-success"
            : status === "error"
              ? "bg-danger"
              : "cursor-grab bg-accent active:cursor-grabbing")
        }
        style={{
          transform: `translateX(${x}px)`,
          transition: status === "dragging" ? "none" : "transform 200ms ease-out",
        }}
      >
        {done ? (
          <Check className="h-4 w-4" />
        ) : status === "verifying" ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <ChevronRight className="h-4 w-4" />
        )}
      </button>
    </div>
  );
}

"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { sanitizePasswordInput } from "@/lib/input-sanitize";

/**
 * 管理员「敏感操作」二次验证工具（单例，仿 centerNotify 模式）。
 *
 * 流程：
 *   const token = await ensureSensitive("操作说明");
 *   if (!token) return; // 用户取消
 *   请求头带 { "X-Sensitive-Token": token } 调用对应敏感接口。
 *
 * 服务端签发 HMAC 短期 token（10 分钟），前端在内存中也记录过期时间，
 * 过期后再次调用会自动重新弹出输入框验证。
 */

let tokenCache: { token: string; expireAt: number } | null = null;

/** 从外部（如核心管理员板块门禁）写入已验证 token，供全局 ensureSensitive 复用 */
export function seedSensitiveToken(token: string, ttlMs = 9 * 60 * 1000) {
  tokenCache = { token, expireAt: Date.now() + ttlMs };
}

export function getSensitiveToken(): string | null {
  if (!tokenCache) return null;
  if (Date.now() >= tokenCache.expireAt) {
    tokenCache = null;
    return null;
  }
  return tokenCache.token;
}

interface Request {
  message?: string;
  resolve: (token: string | null) => void;
}

let current: Request | null = null;
const listeners = new Set<() => void>();
function emit() {
  listeners.forEach((l) => l());
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
function getSnapshot() {
  return current;
}
const getServerSnapshot = () => null;

/** 弹出敏感操作验证框；返回 token 或 null（取消） */
export function ensureSensitive(message?: string): Promise<string | null> {
  return new Promise((resolve) => {
    // 已有有效 token 直接返回
    const t = getSensitiveToken();
    if (t) return resolve(t);
    // 首次使用（敏感密码未配置）：自动免密换取短期 token，不弹密码框
    void (async () => {
      try {
        const cfg = await fetch("/api/admin/sensitive", { cache: "no-store" });
        const cj = (await cfg.json().catch(() => ({}))) as { data?: { configured?: boolean } };
        if (cj.data && cj.data.configured === false) {
          const res = await fetch("/api/admin/sensitive", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password: "" }),
          });
          const j = (await res.json().catch(() => ({}))) as { data?: { token?: string; expiresIn?: number } };
          if (res.ok && j.data?.token) {
            tokenCache = { token: j.data.token, expireAt: Date.now() + (j.data.expiresIn ?? 600) * 1000 };
            return resolve(j.data.token);
          }
        }
      } catch {
        // 探测失败则退回弹框方式
      }
      current = { message, resolve: (v) => { current = null; emit(); resolve(v); } };
      emit();
    })();
  });
}

export function closeSensitiveInput() {
  if (current) {
    current.resolve(null);
  }
}

/**
 * 强制重新验证（每次点击都要求输入敏感操作密码）。
 * 与 ensureSensitive 的区别：忽略内存中的 token 缓存，先清空再验证，
 * 适用于「查看会员密码」等需要逐次确认的高敏感动作。
 */
export function forceEnsureSensitive(message?: string): Promise<string | null> {
  tokenCache = null;
  return ensureSensitive(message);
}

// 敏感操作策略缓存（前端仅用于决定是否弹框，服务端仍强制复核）
let policyCache: Record<string, boolean> | null = null;
let policyFetch: Promise<Record<string, boolean>> | null = null;

async function loadPolicies(): Promise<Record<string, boolean>> {
  if (policyCache) return policyCache;
  if (!policyFetch) {
    policyFetch = fetch("/api/admin/sensitive-policies", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j: { data?: Array<{ actionKey: string; requireSensitive: boolean }> }) => {
        const map: Record<string, boolean> = {};
        for (const p of j.data ?? []) map[p.actionKey] = p.requireSensitive;
        policyCache = map;
        return map;
      })
      .catch(() => {
        // 拉取失败按"需要敏感验证"兜底（更安全）
        return {};
      });
  }
  return policyFetch;
}

/**
 * 按后台配置决定是否需要敏感密码：
 *  - 策略关闭 → 返回空字符串（非 null），调用方仍可带空头直接请求，服务端按策略放行
 *  - 策略开启 → 弹框验证，返回 token；取消返回 null
 */
export async function ensureSensitiveByPolicy(actionKey: string, message?: string): Promise<string | null> {
  const map = await loadPolicies();
  if (map[actionKey] === false) return "";
  return ensureSensitive(message);
}

/**
 * 强制重新验证的敏感策略版：策略关闭返回 ""（服务端放行），
 * 策略开启则忽略内存 token 缓存、每次弹框输入敏感操作密码。
 */
export async function forceEnsureSensitiveByPolicy(actionKey: string, message?: string): Promise<string | null> {
  const map = await loadPolicies();
  if (map[actionKey] === false) return "";
  return forceEnsureSensitive(message);
}

/** 策略变更后清空前端缓存 */
export function invalidatePolicyCacheClient() {
  policyCache = null;
  policyFetch = null;
}

function SensitiveInput(props: { req: Request }) {
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setErr("");
    setValue("");
  }, [props.req.message]);

  async function submit() {
    const pwd = sanitizePasswordInput(value);
    if (!pwd) { setErr("请输入敏感操作密码"); return; }
    setLoading(true);
    setErr("");
    try {
      const res = await fetch("/api/admin/sensitive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pwd }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr((json as { error?: string }).error ?? "敏感操作密码不正确");
        return;
      }
      const data = (json as { data?: { token?: string; expiresIn?: number } }).data;
      if (!data?.token) { setErr("验证失败，请重试"); return; }
      tokenCache = { token: data.token, expireAt: Date.now() + (data.expiresIn ?? 600) * 1000 };
      props.req.resolve(data.token);
    } catch {
      setErr("网络错误，请稍后重试");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onClick={() => props.req.resolve(null)}
    >
      <div
        className="w-[min(90vw,400px)] rounded-card bg-card p-6 shadow-pop ring-1 ring-border"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-accent/10">
          <KeyRound className="h-7 w-7 text-accent" />
        </div>
        <h3 className="mb-1 text-center text-base font-semibold text-ink">敏感操作验证</h3>
        <p className="mb-4 text-center text-sm text-ink-2">
          {props.req.message ? `即将执行：${props.req.message}` : "此操作涉及资金或账户密码，需二次验证。"}
        </p>
        <div className="relative">
          <input
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
            placeholder="请输入敏感操作密码"
            autoComplete="off"
            className="h-11 w-full rounded-lg border border-border bg-muted px-4 text-sm outline-none focus:border-accent"
          />
        </div>
        {err && <p className="mt-2 text-xs text-danger">{err}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={() => props.req.resolve(null)} className="h-9 rounded-lg px-4 text-sm text-ink-2 hover:bg-muted">
            取消
          </button>
          <button
            onClick={submit}
            disabled={loading}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-accent px-5 text-sm font-medium text-accent-fg hover:opacity-90 disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />} 验证
          </button>
        </div>
      </div>
    </div>
  );
}

/** 挂载在根布局一次（全局单例敏感验证宿主） */
export function SensitiveHost() {
  const req = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  if (!req) return null;
  return <SensitiveInput req={req} />;
}
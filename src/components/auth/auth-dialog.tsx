"use client";

import { useEffect, useState } from "react";
import { X, UserRoundPlus } from "lucide-react";
import { PasswordInput } from "@/components/ui/password-input";

// ===== 与后端一致的校验规则 =====
// 账号：仅中文/字母/数字，禁止符号与空格
const ID_RE = /^[0-9A-Za-z\u4e00-\u9fa5]+$/;
function validateId(v: string): string {
  if (!v.trim()) return "请输入账号";
  if (!ID_RE.test(v)) return "账号仅支持中英文与数字，不能包含符号或空格";
  return "";
}
// 密码：长度≥6，禁止空格
function validatePwd(v: string): string {
  if (v.length < 6) return "密码至少 6 位";
  if (/\s/.test(v)) return "密码不能包含空格";
  return "";
}

interface AuthDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (name: string) => void;
}

/**
 * 轻量登录弹窗（打造申请 / 配装方案等页内快捷登录）。
 * 仅承载「登录」：注册走 /login 完整流程（会员名截图识别 + 注册协议勾选 + 滑动验证），
 * 旧版弹窗内注册表单已废弃（缺会员名与协议字段，提交必被后端拒绝）。
 */
export function AuthDialog({ open, onClose, onSuccess }: AuthDialogProps) {
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [fieldErr, setFieldErr] = useState<{ id?: string; pwd?: string }>({});
  const [loading, setLoading] = useState(false);

  // 注册跳转：带 next 回到当前页（事件中取 window，SSR 安全）
  function goRegister(): void {
    const next = window.location.pathname + window.location.search;
    window.location.assign(`/login?mode=register&next=${encodeURIComponent(next)}`);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    if (open) {
      setErr("");
      setFieldErr({});
      window.addEventListener("keydown", onKey);
      document.body.style.overflow = "hidden";
    }
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;

  const submit = async () => {
    const idE = validateId(loginName);
    const pwdE = validatePwd(password);
    setFieldErr({ id: idE, pwd: pwdE });
    if (idE || pwdE) return;

    setLoading(true);
    setErr("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginName, password, scope: "member" }),
      });
      const data = (await res.json()) as { data?: { ok?: boolean; role?: string; name?: string; error?: string }; error?: string };
      if (!res.ok || !data.data?.ok) {
        setErr(data.data?.error || data.error || "账号或密码错误");
        return;
      }
      onSuccess(data.data.name || loginName);
    } catch {
      setErr("网络异常，请稍后重试");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-black/40 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-auto max-h-[92vh] w-full max-w-[400px] overflow-y-auto rounded-card bg-card p-6 shadow-pop">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[17px] font-semibold text-ink">登录</h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-control text-ink-3 transition-colors hover:bg-black/5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="field-label mb-1.5 block">账号</label>
            <input
              value={loginName}
              onChange={(e) => setLoginName(e.target.value)}
              placeholder="中英文或数字，不能含符号/空格"
              maxLength={32}
              className={`input ${fieldErr.id ? "border-danger" : ""}`}
            />
            {fieldErr.id ? <p className="mt-1 text-[12px] text-danger">{fieldErr.id}</p> : null}
          </div>

          <div>
            <label className="field-label mb-1.5 block">密码</label>
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 6 位，不能含空格"
              inputClassName={`input ${fieldErr.pwd ? "border-danger" : ""}`}
            />
            {fieldErr.pwd ? <p className="mt-1 text-[12px] text-danger">{fieldErr.pwd}</p> : null}
          </div>

          {err ? <p className="rounded-control bg-danger/10 px-3 py-2 text-[12.5px] text-danger">{err}</p> : null}

          <button type="button" onClick={submit} disabled={loading} className="btn-primary w-full">
            {loading ? "登录中…" : "登录"}
          </button>

          <p className="text-center text-[12.5px] text-ink-3">
            还没有账号？{" "}
            <button
              type="button"
              onClick={goRegister}
              className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
            >
              <UserRoundPlus className="h-3.5 w-3.5" /> 去完整注册
            </button>
            <span className="mt-0.5 block text-[11.5px] text-ink-3/80">
              注册需上传游戏内截图识别昵称并同意用户协议
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}

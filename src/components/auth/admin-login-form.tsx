"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";
import { PasswordInput } from "@/components/ui/password-input";

export function AdminLoginForm({ redirectTo = "/admin" }: { redirectTo?: string } = {}) {
  const router = useRouter();
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submitLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^[0-9A-Za-z\u4e00-\u9fa5]+$/.test(loginName.trim())) {
      setError("登录账号不可包含符号或空格");
      return;
    }
    if (/\s/.test(password)) {
      setError("密码不能包含空格");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginName: loginName.trim(), password, scope: "admin" }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "登录失败");
        return;
      }
      router.replace(redirectTo);
      router.refresh();
    } catch {
      setError("网络错误，请重试");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="card w-full max-w-sm p-7">
      <div className="mb-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 text-accent">
          <ShieldCheck className="h-6 w-6" />
        </div>
        <h1 className="text-[22px] font-semibold tracking-tight">管理员登录</h1>
        <p className="mt-1 text-[13px] text-ink-3">万事屋联盟台 · 管理后台</p>
      </div>

      <form onSubmit={submitLogin} className="space-y-4">
        <div>
          <p className="field-label mb-1.5">管理员账号</p>
          <input
            value={loginName}
            onChange={(e) => setLoginName(e.target.value)}
            autoComplete="username"
            className="input"
            placeholder="请输入管理员账号"
            required
          />
        </div>
        <div>
          <p className="field-label mb-1.5">密码</p>
          <PasswordInput
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            inputClassName="input pr-10"
            required
          />
        </div>
        {error && <p className="text-[12.5px] text-danger">{error}</p>}
        <button type="submit" disabled={loading} className="btn-primary w-full disabled:opacity-60">
          {loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-1.5 h-4 w-4" />}
          进入后台
        </button>
      </form>
    </div>
  );
}

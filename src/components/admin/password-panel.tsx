"use client";

import { useState } from "react";
import { PasswordInput } from "@/components/ui/password-input";

export function PasswordPanel() {
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNew] = useState("");
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/password", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "修改失败" });
        return;
      }
      setMsg({ type: "ok", text: "密码已更新" });
      setCurrent("");
      setNew("");
    } catch {
      setMsg({ type: "err", text: "网络异常" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-card border border-line-soft bg-surface p-6 shadow-card">
      <h2 className="text-[16px] font-semibold">修改管理员密码</h2>
      <form onSubmit={submit} className="mt-4 grid max-w-md gap-3">
        <PasswordInput
          value={currentPassword}
          onChange={(e) => setCurrent(e.target.value)}
          placeholder="当前密码"
          autoComplete="current-password"
          inputClassName="h-11 rounded-control border border-line bg-white px-3.5 pr-10 text-[14px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
        />
        <PasswordInput
          value={newPassword}
          onChange={(e) => setNew(e.target.value)}
          placeholder="新密码（至少 6 位）"
          autoComplete="new-password"
          inputClassName="h-11 rounded-control border border-line bg-white px-3.5 pr-10 text-[14px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
        />
        {msg && (
          <p
            className={`rounded-control px-3.5 py-2 text-[13px] ${
              msg.type === "ok"
                ? "bg-success/10 text-success"
                : "bg-danger/10 text-danger"
            }`}
          >
            {msg.text}
          </p>
        )}
        <div>
          <button
            type="submit"
            disabled={loading || !currentPassword || newPassword.length < 6}
            className="h-11 rounded-pill bg-ink px-6 text-[14px] font-semibold text-white transition-all hover:opacity-90 active:scale-[0.99] disabled:opacity-40"
          >
            {loading ? "提交中…" : "更新密码"}
          </button>
        </div>
      </form>
    </div>
  );
}

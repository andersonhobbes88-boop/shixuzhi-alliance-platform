"use client";

// 后台「黑市权限」——黑市计算（军需行利润率）功能的访问管理：
// ① 总开关 ② 免费等级多选（默认黄金及以上） ③ 付费价格（包月 / 单次时长）
// ④ 付费开通记录查看与撤销。仅超级管理员可见。

import { useCallback, useEffect, useState } from "react";
import { Loader2, Save, Trash2, Crown, Clock } from "lucide-react";
import { centerToast } from "@/components/notify/center-toast";

interface MarketSettings {
  enabled: boolean;
  allowedLevelIds: number[];
  monthlyPrice: number;
  hourlyPrice: number;
  hourlyMinutes: number;
}

interface LevelRow {
  id: number;
  name: string;
  markup: number;
  active: boolean;
}

interface GrantRow {
  memberId: number;
  memberName: string;
  kind: "monthly" | "hourly";
  price: number;
  startsAt: string;
  expiresAt: string;
  updatedAt: string;
}

function fmtCoins(n: number): string {
  return Math.round(n).toLocaleString("zh-CN");
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleString("zh-CN") : "—";
}

function grantActive(g: GrantRow): boolean {
  return new Date(g.expiresAt).getTime() > Date.now();
}

export function MarketAccessPanel() {
  const [settings, setSettings] = useState<MarketSettings | null>(null);
  const [levels, setLevels] = useState<LevelRow[]>([]);
  const [grants, setGrants] = useState<GrantRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/market-access", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? "加载失败");
      } else {
        setSettings(json.data.settings as MarketSettings);
        setLevels(json.data.levels ?? []);
        setGrants(json.data.grants ?? []);
      }
    } catch {
      setErr("加载请求失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(async () => {
    if (!settings) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/market-access", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings }),
      });
      const json = await res.json();
      if (!res.ok) setErr(json.error ?? "保存失败");
      else centerToast({ kind: "ok", message: "黑市权限配置已保存" });
    } catch {
      setErr("保存请求失败");
    } finally {
      setSaving(false);
    }
  }, [settings]);

  const revoke = useCallback(async (memberId: number) => {
    setRevoking(memberId);
    try {
      const res = await fetch(`/api/admin/market-access?memberId=${memberId}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) setErr(json.error ?? "撤销失败");
      else {
        setGrants((prev) => prev.filter((g) => g.memberId !== memberId));
        centerToast({ kind: "ok", message: "已撤销该会员的付费开通" });
      }
    } catch {
      setErr("撤销请求失败");
    } finally {
      setRevoking(null);
    }
  }, []);

  const patch = useCallback((p: Partial<MarketSettings>) => {
    setSettings((prev) => (prev ? { ...prev, ...p } : prev));
  }, []);

  const toggleLevel = useCallback((id: number) => {
    setSettings((prev) => {
      if (!prev) return prev;
      const has = prev.allowedLevelIds.includes(id);
      return { ...prev, allowedLevelIds: has ? prev.allowedLevelIds.filter((x) => x !== id) : [...prev.allowedLevelIds, id] };
    });
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 p-10 text-ink-3">
        <Loader2 className="h-5 w-5 animate-spin" /> 加载中…
      </div>
    );
  }

  if (!settings) {
    return <div className="p-6 text-[13px] text-danger">{err ?? "加载失败"}</div>;
  }

  const activeGrants = grants.filter(grantActive);

  return (
    <div className="space-y-4">
      {err && <p className="text-[13px] text-danger">{err}</p>}

      {/* 基础配置 */}
      <div className="card space-y-4 p-4">
        <h3 className="text-[14px] font-semibold">功能开关与价格</h3>

        <label className="flex cursor-pointer items-center gap-3">
          <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={settings.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
          <span className="text-[13px]">
            启用黑市计算
            <span className="ml-2 text-[12px] text-ink-3">关闭后仅管理员可用</span>
          </span>
        </label>

        <div>
          <div className="mb-1.5 text-[12px] text-ink-3">免费使用等级（勾选的会员等级无需付费直接可用；管理员始终免费）</div>
          <div className="flex flex-wrap gap-2">
            {levels.map((l) => {
              const checked = settings.allowedLevelIds.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => toggleLevel(l.id)}
                  className={`rounded-pill px-3 py-1.5 text-[12.5px] font-medium transition-all ${
                    checked ? "bg-success/15 text-success ring-1 ring-success/40" : "bg-black/[0.05] text-ink-2 hover:text-ink"
                  } ${l.active ? "" : "opacity-45"}`}
                  title={l.active ? `加成率 ${l.markup}%` : "该等级已停用"}
                >
                  {l.name}
                  <span className="ml-1 text-[11px] opacity-70">{l.markup}%</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button className="btn-primary h-9" disabled={saving} onClick={() => void save()}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            保存配置
          </button>
          <span className="text-[12px] text-ink-3">
            历史有效授权 {activeGrants.length} 个，保留至到期。已停止新付费开通。
          </span>
        </div>
      </div>

      {/* 开通记录 */}
      <div className="card p-4">
        <h3 className="mb-3 text-[14px] font-semibold">付费开通记录</h3>
        {grants.length === 0 ? (
          <p className="py-6 text-center text-[13px] text-ink-3">暂无付费开通记录</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-line-soft text-[12px] text-ink-3">
                  <th className="px-2 py-2 font-medium">会员</th>
                  <th className="px-2 py-2 font-medium">类型</th>
                  <th className="px-2 py-2 text-right font-medium">支付</th>
                  <th className="px-2 py-2 font-medium">开通时间</th>
                  <th className="px-2 py-2 font-medium">到期时间</th>
                  <th className="px-2 py-2 font-medium">状态</th>
                  <th className="px-2 py-2 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {grants.map((g) => {
                  const active = grantActive(g);
                  return (
                    <tr key={g.memberId} className={`border-b border-line-soft/60 last:border-0 ${active ? "" : "opacity-55"}`}>
                      <td className="px-2 py-2 font-medium">{g.memberName}</td>
                      <td className="px-2 py-2">{g.kind === "monthly" ? "包月" : "单次"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{fmtCoins(g.price)}</td>
                      <td className="px-2 py-2 text-[12px]">{fmtTime(g.startsAt)}</td>
                      <td className="px-2 py-2 text-[12px]">{fmtTime(g.expiresAt)}</td>
                      <td className="px-2 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] ${active ? "bg-success/15 text-success" : "bg-ink-2/10 text-ink-2"}`}>
                          {active ? "生效中" : "已过期"}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right">
                        {active && (
                          <button className="btn-secondary h-7 px-2 text-[12px] text-danger" disabled={revoking != null} onClick={() => void revoke(g.memberId)}>
                            {revoking === g.memberId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                            撤销
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

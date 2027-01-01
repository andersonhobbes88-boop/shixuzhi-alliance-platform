"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, ShieldCheck, Shield, KeyRound, ScrollText, Settings2, UserPlus, Trash2, LayoutTemplate, Upload } from "lucide-react";
import AdminTemplatesPanel, { type AdminTemplate } from "@/components/admin/admin-templates-panel";
import { centerNotify } from "@/components/notify/center-notify";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { notifyCompress } from "@/lib/image/compress-notice";
import { sanitizePasswordInput } from "@/lib/input-sanitize";
import { getSensitiveToken } from "@/lib/ui/sensitive";
import { WatermarkCard } from "@/components/admin/watermark-card";
import { formatAuditMessage } from "@/lib/audit/messages";
import {
  SENSITIVE_POLICY_GROUPS,
  SENSITIVE_ACTION_LABELS,
  FORCED_SENSITIVE_KEYS,
  type SensitiveActionKey,
} from "@/lib/auth/sensitive-policy-meta";

const FORCED_KEYS = new Set<string>(FORCED_SENSITIVE_KEYS);

interface AdminRow {
  id: number;
  name: string;
  loginName: string | null;
  role: string;
  isSuperAdmin: boolean;
  permissions: string[];
  active: boolean;
  iconUrl: string | null;
}

interface Policy {
  actionKey: string;
  requireSensitive: boolean;
}

interface AuditRow {
  id: number;
  admin_name: string;
  action: string;
  target_type: string;
  target_id: string;
  detail: string | Record<string, unknown> | null;
  ip: string;
  created_at: string;
}

const PERM_LABELS: Record<string, string> = {
  price: "价格全量（查看 + 材料/神器市价 + 加成率修改）",
  priceView: "价格查看（材料/神器/半成品/加成率，只读）",
  priceEdit: "材料与神器市价修改",
  priceMarkupEdit: "加成率修改（半成品系数/利润率）",
  equipment: "装备库管理",
  members: "会员管理（资料/等级/标签）",
  orders: "打造申请与退款",
  recycle: "材料回收审批",
  levels: "会员等级与标签配置",
  ads: "广告位管理",
  account: "前台购买与代客下单",
  aiLib: "材料库/装备库 AI 识别补全",
  loadoutPin: "配装方案精选置顶",
  loadoutManage: "配装方案管理（下架/取消共享/违规处理）",
};

const ALL_PERMS = Object.keys(PERM_LABELS);

async function sensitiveHeaders(token: string, extra?: HeadersInit): Promise<HeadersInit> {
  return { "Content-Type": "application/json", "X-Sensitive-Token": token, ...(extra ?? {}) };
}

export function AdminsPanel({ view = "auth" }: { view?: "auth" | "sensitive" | "logs" }) {
  // 敏感 token 为模块级内存缓存（验证一次约 9 分钟内有效，跨组件实例存活）：
  // 管理授权/敏感操作/管理员日志三个子页共用本组件、各自独立挂载，
  // 用缓存 token 惰性初始化，验证过一次后切换子页不再重复弹「管理员验证」。
  const [unlocked, setUnlocked] = useState(() => Boolean(getSensitiveToken()));
  const [gatePwd, setGatePwd] = useState("");
  const [gateErr, setGateErr] = useState("");
  const [gating, setGating] = useState(false);

  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [candidates, setCandidates] = useState<Array<{ id: number; name: string; loginName: string | null }>>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [policyGroup, setPolicyGroup] = useState(SENSITIVE_POLICY_GROUPS[0]?.key ?? "database");
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [auditAdmin, setAuditAdmin] = useState("all");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [grantId, setGrantId] = useState<number | "">("");
  const [grantPerms, setGrantPerms] = useState<string[]>([]);
  const [permEdit, setPermEdit] = useState<Record<number, string[]>>({});
  const [templates, setTemplates] = useState<AdminTemplate[]>([]);
  const [grantTemplateId, setGrantTemplateId] = useState<number | "">("");
  const [iconState, setIconState] = useState<{ key: string; shown: boolean }>({ key: "", shown: false });

  // 敏感密码修改
  const [oldPwd, setOldPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");

  const loadAll = useCallback(async (token: string) => {
    setLoading(true);
    try {
      const [mRes, pRes, aRes] = await Promise.all([
        fetch("/api/admin/managers", { headers: { "X-Sensitive-Token": token } }),
        fetch("/api/admin/sensitive-policies", { headers: { "X-Sensitive-Token": token } }),
        fetch(
          `/api/admin/audit-logs?limit=50${auditAdmin && auditAdmin !== "all" ? `&adminId=${auditAdmin}` : ""}`,
          { headers: { "X-Sensitive-Token": token } },
        ),
      ]);
      if (mRes.ok) {
        const j = await mRes.json();
        setAdmins(j.data.admins);
        setCandidates(j.data.candidates);
        setTemplates(j.data.templates ?? []);
        const edit: Record<number, string[]> = {};
        for (const a of j.data.admins as AdminRow[]) if (!a.isSuperAdmin) edit[a.id] = a.permissions.filter((p) => p !== "*");
        setPermEdit(edit);
      }
      if (pRes.ok) setPolicies((await pRes.json()).data);
      if (aRes.ok) setAudit((await aRes.json()).data);
    } finally {
      setLoading(false);
    }
  }, [auditAdmin]);

  // 首次使用（敏感密码尚未配置）：自动免密进入核心板块，进入后由店主自行设置密码
  useEffect(() => {
    if (getSensitiveToken()) return; // 已持有有效 token，无需再探测首次使用
    let cancelled = false;
    (async () => {
      try {
        const cfg = await fetch("/api/admin/sensitive", { cache: "no-store" });
        if (!cfg.ok) return;
        const cj = (await cfg.json().catch(() => ({}))) as { data?: { configured?: boolean } };
        if (cj.data?.configured !== false) return;
        const res = await fetch("/api/admin/sensitive", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: "", scope: "admins" }),
        });
        const j = (await res.json().catch(() => ({}))) as { data?: { token?: string } };
        if (cancelled || !res.ok || !j.data?.token) return;
        setGateErr("");
        setUnlocked(true);
        const { seedSensitiveToken } = await import("@/lib/ui/sensitive");
        seedSensitiveToken(j.data.token);
        await loadAll(j.data.token);
      } catch {
        // 静默退回手动门禁
      }
    })();
    return () => { cancelled = true; };
  }, [loadAll]);

  async function unlock() {
    const pwd = sanitizePasswordInput(gatePwd);
    if (!pwd || gating) return;
    setGating(true);
    try {
      const res = await fetch("/api/admin/sensitive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pwd, scope: "admins" }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          (j as { error?: string }).error ||
          (res.status === 429 ? "验证失败次数过多，请稍后再试" : "账号或验证密码不满足进入条件");
        setGateErr(msg);
        centerNotify({ kind: "err", title: "验证未通过", message: msg });
        return;
      }
      setGateErr("");
      const token = j.data.token as string;
      setUnlocked(true);
      const { seedSensitiveToken } = await import("@/lib/ui/sensitive");
      seedSensitiveToken(token);
      await loadAll(token);
    } finally {
      setGating(false);
    }
  }

  async function callManager(action: string, payload: Record<string, unknown>) {
    const { ensureSensitive } = await import("@/lib/ui/sensitive");
    const token = await ensureSensitive("该操作属于核心管理员操作，请验证敏感操作密码");
    if (!token) return null;
    const res = await fetch("/api/admin/managers", {
      method: "POST",
      headers: await sensitiveHeaders(token),
      body: JSON.stringify({ action, ...payload }),
    });
    const j = await res.json();
    if (!res.ok) {
      centerNotify({ kind: "err", title: "操作失败", message: j.error || "请稍后重试" });
      return null;
    }
    centerNotify({ kind: "ok", title: "操作成功", message: j.message || "已完成" });
    notifyCompress(j);
    return token;
  }

  async function doGrant() {
    if (!grantId) {
      centerNotify({ kind: "warn", title: "请选择要授权的会员", message: "请先在下拉框中选择一名会员" });
      return;
    }
    const token = await callManager("grant", { memberId: Number(grantId), permissions: grantPerms });
    if (token) {
      setGrantId("");
      setGrantPerms([]);
      await loadAll(token);
    }
  }

  async function doRevoke(id: number, name: string) {
    const ok = await confirmDialog({ title: "撤销管理员权限", description: `确定撤销 ${name} 的管理员权限吗？撤销后该账号将无法再进入管理后台。`, actionText: "撤销", danger: true });
    if (!ok) return;
    const token = await callManager("revoke", { memberId: id });
    if (token) await loadAll(token);
  }

  async function updateAdminIcon(id: number, iconUrl: string | null) {
    const before = admins;
    setAdmins((as) => as.map((x) => (x.id === id ? { ...x, iconUrl } : x)));
    const token = await callManager("icon", { memberId: id, iconUrl });
    if (!token) await setAdmins(before);
  }

  async function savePerms(id: number) {
    const target = admins.find((x) => x.id === id);
    const token = await callManager("permissions", {
      memberId: id,
      permissions: permEdit[id] ?? [],
      iconUrl: target?.iconUrl ?? null,
    });
    if (token) await loadAll(token);
  }

  async function savePolicies() {
    setBusy(true);
    try {
      const { ensureSensitive } = await import("@/lib/ui/sensitive");
      const token = await ensureSensitive("保存敏感操作策略需再次验证");
      if (!token) return;
      const res = await fetch("/api/admin/sensitive-policies", {
        method: "PUT",
        headers: await sensitiveHeaders(token),
        body: JSON.stringify({ policies }),
      });
      const j = await res.json();
      if (!res.ok) {
        centerNotify({ kind: "err", title: "保存失败", message: j.error });
        return;
      }
      centerNotify({ kind: "ok", title: "策略已更新", message: j.message });
      await loadAll(token);
    } finally {
      setBusy(false);
    }
  }

  async function changeSensitivePwd() {
    const oldPassword = sanitizePasswordInput(oldPwd);
    const newPassword = sanitizePasswordInput(newPwd);
    const confirmPassword = sanitizePasswordInput(confirmPwd);
    if (newPassword !== confirmPassword) {
      centerNotify({ kind: "err", title: "两次输入的新密码不一致", message: "请重新确认新敏感操作密码" });
      return;
    }
    setBusy(true);
    try {
      const { ensureSensitive } = await import("@/lib/ui/sensitive");
      const token = await ensureSensitive("修改敏感操作密码需先验证原密码");
      if (!token) return;
      const res = await fetch("/api/admin/sensitive", {
        method: "PUT",
        headers: await sensitiveHeaders(token),
        body: JSON.stringify({ oldPassword, newPassword, confirmPassword }),
      });
      const j = await res.json();
      if (!res.ok) {
        centerNotify({ kind: "err", title: "修改失败", message: j.error });
        return;
      }
      centerNotify({ kind: "ok", title: "敏感操作密码已修改", message: "下次敏感操作请使用新密码" });
      setOldPwd("");
      setNewPwd("");
      setConfirmPwd("");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!unlocked) return;
    // auditAdmin 变化时重新加载（复用已缓存的敏感 token；挂载时 unlocked 已由缓存 token 惰性初始化）
    const token = getSensitiveToken();
    if (token) void loadAll(token);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auditAdmin]);

  if (!unlocked) {
    return (
      <div className="card mx-auto mt-10 max-w-sm p-7">
        <div className="flex items-center gap-2.5">
          <span className="grid h-10 w-10 place-items-center rounded-pill bg-accent/10 text-accent">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <h2 className="text-[17px] font-semibold">管理员验证</h2>
        </div>
        <input
          type="password"
          autoComplete="off"
          className="input mt-5 w-full"
          placeholder="请输入验证密码"
          value={gatePwd}
          onChange={(e) => setGatePwd(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && unlock()}
        />
        {gateErr && <p className="mt-2 text-xs text-danger">{gateErr}</p>}
        <button
          type="button"
          onClick={unlock}
          disabled={gating}
          className="btn-primary mt-4 flex w-full items-center justify-center gap-2"
        >
          {gating && <Loader2 className="h-4 w-4 animate-spin" />}
          进入
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {view === "auth" && (
      <>
      {/* 后台水印开关（管理员版块） */}
      <WatermarkCard />
      {/* 管理员授权与权限 */}
      <section className="card p-6">
        <h2 className="flex items-center gap-2 text-[16px] font-semibold">
          <ShieldCheck className="h-4.5 w-4.5 text-accent" /> 管理员授权与权限
        </h2>

        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
          <select className="input" value={grantId} onChange={(e) => setGrantId(e.target.value ? Number(e.target.value) : "")}>
            <option value="">选择要授权为管理员的会员…</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.loginName ? `（${c.loginName}）` : ""}
              </option>
            ))}
          </select>
          <button type="button" className="btn-primary flex items-center gap-1.5" onClick={doGrant}>
            <UserPlus className="h-4 w-4" /> 授权并应用下方勾选
          </button>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {ALL_PERMS.map((p) => (
            <label key={p} className="flex items-center gap-2 rounded-card border border-line-soft px-3 py-2 text-[13px]">
              <input
                type="checkbox"
                checked={grantPerms.includes(p)}
                onChange={(e) =>
                  setGrantPerms((prev) => (e.target.checked ? [...prev, p] : prev.filter((x) => x !== p)))
                }
              />
              {PERM_LABELS[p]}
            </label>
          ))}
        </div>

        {templates.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[13px] text-ink-2">套用模板：</span>
            <select
              className="input w-auto min-w-[200px]"
              value={grantTemplateId ?? ""}
              onChange={(e) => {
                const id = e.target.value ? Number(e.target.value) : "";
                setGrantTemplateId(id);
                const t = templates.find((x) => x.id === id);
                if (t) setGrantPerms(t.permissions ?? []);
              }}
            >
              <option value="">（不套用，手动勾选）</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* 管理员权限模板管理 - 整合进授权流程 */}
        <AdminTemplatesPanel onTemplatesChange={setTemplates} />

        <div className="mt-5 divide-y divide-line-soft rounded-card border border-line-soft">
          {admins.map((a) => (
            <div key={a.id} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {a.isSuperAdmin && (
                    <ShieldCheck className="h-4.5 w-4.5 text-accent" />
                  )}
                  {!a.isSuperAdmin && (
                    <AdminIconUpload
                      value={a.iconUrl ?? ""}
                      onUpload={(dataUri) => {
                        void updateAdminIcon(a.id, dataUri || null);
                      }}
                    />
                  )}
                  <span className="font-medium">{a.name}</span>
                  {a.loginName && <span className="text-[12px] text-ink-2">（{a.loginName}）</span>}
                  {a.isSuperAdmin && (
                    <span className="rounded-pill bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
                      超级管理员 · 最高权限
                    </span>
                  )}
                </div>
                {!a.isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => doRevoke(a.id, a.name)}
                    className="flex items-center gap-1 rounded-pill px-2.5 py-1 text-[12px] font-medium text-danger hover:bg-danger/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> 撤销管理员
                  </button>
                )}
              </div>
              {!a.isSuperAdmin && (
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {ALL_PERMS.map((p) => (
                    <label key={p} className="flex items-center gap-2 px-1 text-[12.5px]">
                      <input
                        type="checkbox"
                        checked={(permEdit[a.id] ?? []).includes(p)}
                        onChange={(e) =>
                          setPermEdit((prev) => {
                            const cur = prev[a.id] ?? [];
                            return {
                              ...prev,
                              [a.id]: e.target.checked ? [...cur, p] : cur.filter((x) => x !== p),
                            };
                          })
                        }
                      />
                      {PERM_LABELS[p]}
                    </label>
                  ))}
                </div>
              )}
              {!a.isSuperAdmin && (
                <div className="mt-3">
                  <button type="button" onClick={() => savePerms(a.id)} className="btn-ghost px-4 py-1.5 text-[13px]">
                    保存该管理员权限
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
      </>
      )}
      {view === "sensitive" && (
      <>

      {/* 敏感操作策略 */}
      <section className="card p-6">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-[16px] font-semibold">
            <Settings2 className="h-4.5 w-4.5 text-accent" /> 敏感操作密码策略
          </h2>
          <button type="button" onClick={savePolicies} disabled={busy} className="btn-primary px-4 py-1.5 text-[13px]">
            保存策略
          </button>
        </div>
        <p className="mt-1 text-[12.5px] text-ink-2">
          按后台主支切换，开启后对应操作需输入敏感操作密码；资金、回收单删除（自动冲回余额）、会员密码为安全红线，强制开启不可关。
        </p>

        {/* 主支切换 */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {SENSITIVE_POLICY_GROUPS.map((g) => {
            const activeKeys = g.keys.filter((k) => {
              const p = policies.find((x) => x.actionKey === k);
              return FORCED_KEYS.has(k) || p?.requireSensitive;
            }).length;
            return (
              <button
                key={g.key}
                type="button"
                onClick={() => setPolicyGroup(g.key)}
                className={
                  "rounded-pill px-3 py-1 text-[12.5px] font-medium transition-colors " +
                  (policyGroup === g.key
                    ? "bg-ink text-white"
                    : "bg-black/[0.05] text-ink-2 hover:bg-black/[0.08] dark:bg-white/10 dark:text-ink-2 dark:hover:bg-white/15")
                }
              >
                {g.label}
                <span className={"ml-1 text-[11px] " + (policyGroup === g.key ? "text-white/75" : "text-ink-3")}>
                  {activeKeys}/{g.keys.length}
                </span>
              </button>
            );
          })}
        </div>

        {/* 当前主支的开关（紧凑两列） */}
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {SENSITIVE_POLICY_GROUPS.filter((g) => g.key === policyGroup)
            .flatMap((g) => g.keys)
            .map((key) => {
              const p = policies.find((x) => x.actionKey === key);
              const forced = FORCED_KEYS.has(key);
              const checked = forced || Boolean(p?.requireSensitive);
              return (
                <label
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-card border border-line-soft px-3 py-2 text-[12.5px]"
                >
                  <span className="leading-snug">
                    {SENSITIVE_ACTION_LABELS[key as SensitiveActionKey] ?? key}
                    {forced && <span className="ml-1 text-[11px] text-danger">强制</span>}
                  </span>
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 accent-accent"
                    checked={checked}
                    disabled={forced}
                    onChange={(e) =>
                      setPolicies((prev) =>
                        prev.map((x) => (x.actionKey === key ? { ...x, requireSensitive: e.target.checked } : x)),
                      )
                    }
                  />
                </label>
              );
            })}
        </div>
      </section>

      {/* 修改敏感操作密码 */}
      <section className="card p-6">
        <h2 className="flex items-center gap-2 text-[16px] font-semibold">
          <KeyRound className="h-4.5 w-4.5 text-accent" /> 修改敏感操作密码
        </h2>
        <p className="mt-1 text-[12.5px] text-ink-2">
          全程隐藏，不会回显；新密码至少 8 位且同时包含字母与数字，不能含空格。
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <input type="password" autoComplete="new-password" className="input" placeholder="原敏感操作密码" value={oldPwd} onChange={(e) => setOldPwd(e.target.value)} />
          <input type="password" autoComplete="new-password" className="input" placeholder="新敏感操作密码" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} />
          <input type="password" autoComplete="new-password" className="input" placeholder="确认新密码" value={confirmPwd} onChange={(e) => setConfirmPwd(e.target.value)} />
        </div>
        <button type="button" onClick={changeSensitivePwd} disabled={busy} className="btn-primary mt-4 px-5 py-2 text-[13px]">
          提交修改
        </button>
      </section>
      </>
      )}
      {view === "logs" && (
      <>
      {/* 操作记录 */}
      <section className="card p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-[16px] font-semibold">
            <ScrollText className="h-4.5 w-4.5 text-accent" /> 管理员操作记录
          </h2>
          <select className="input max-w-[220px] py-1.5 text-[13px]" value={auditAdmin} onChange={(e) => setAuditAdmin(e.target.value)}>
            <option value="all">全部管理员</option>
            {admins.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <p className="mt-1 text-[12.5px] text-ink-2">记录所有管理员在后台的关键操作，长期留存。</p>
        {loading ? (
          <div className="mt-6 flex justify-center text-ink-2">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : audit.length === 0 ? (
          <p className="mt-6 text-center text-[13px] text-ink-2">暂无操作记录</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[12.5px]">
              <thead className="text-ink-2">
                <tr className="border-b border-line-soft">
                  <th className="py-2 pr-3 font-medium">时间</th>
                  <th className="py-2 pr-3 font-medium">管理员</th>
                  <th className="py-2 pr-3 font-medium">操作内容</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((r) => (
                  <tr key={r.id} className="border-b border-line-soft/60 align-top">
                    <td className="py-2 pr-3 whitespace-nowrap text-ink-2">{new Date(r.created_at).toLocaleString("zh-CN")}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{r.admin_name}</td>
                    <td className="py-2 pr-3 text-[12.5px] leading-relaxed">{formatAuditMessage(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </>
      )}
    </div>
  );
}

function AdminIconUpload({ value, onUpload, size = 40 }: { value: string | null; onUpload: (dataUri: string) => void; size?: number }) {
  const ref = useRef<HTMLInputElement>(null);
  const [armed, setArmed] = useState(false);
  const read = (file: File) => {
    if (!file || !file.type.startsWith("image/")) return;
    const r = new FileReader();
    r.onload = () => onUpload(String(r.result));
    r.readAsDataURL(file);
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const f = e.clipboardData?.files?.[0];
    if (f) read(f);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) read(f);
  };
  return (
    <div
      className="relative inline-flex flex-col items-center gap-1"
      onPaste={onPaste}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => setArmed((v) => !v)}
        onDoubleClick={() => ref.current?.click()}
        className={`flex items-center justify-center overflow-hidden rounded-full border-2 transition ${armed ? "border-brand-6 ring-2 ring-brand-5/40" : "border-dashed border-ink-3/60"} bg-ink-1 cursor-pointer hover:border-brand-6`}
        style={{ width: size, height: size }}
        title="单击选中，双击上传（支持粘贴/拖拽）"
      >
        {value ? (
          <img src={value} alt="icon" className="h-full w-full object-cover" />
        ) : (
          <ShieldCheck className="h-1/2 w-1/2 text-ink-3" />
        )}
      </div>
      {armed && value && (
        <button
          type="button"
          onClick={() => onUpload("")}
          className="text-[10px] text-ink-3 underline hover:text-ink-1"
        >
          清除
        </button>
      )}
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ""; }} />
    </div>
  );
}

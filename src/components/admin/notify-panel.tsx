"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Loader2, Pencil, Send, Trash2, UserPlus } from "lucide-react";
import { centerToast } from "@/components/notify/center-toast";
import { confirmDialog } from "@/components/ui/confirm-dialog";

interface NotifyEventFlags {
  newOrder: boolean;
  newRecycle: boolean;
  newTicket: boolean;
  ticketReply: boolean;
  newUser: boolean;
}
interface GlobalSettings {
  ntfyEnabled: boolean;
  ntfyServer: string;
}
interface SubscriberRow {
  id: number;
  memberId: number;
  memberName: string;
  topic: string;
  events: NotifyEventFlags;
  enabled: boolean;
}
type AdminOption = { id: number; name: string };

interface LoadResponse {
  data?: { global: GlobalSettings; subscribers: SubscriberRow[]; admins: AdminOption[] };
  error?: string;
}
type OkResponse = { data?: { ok: boolean }; error?: string };
type TestResponse = { data?: { ok: boolean; reason?: string; sent: number }; error?: string };

const ALL_EVENT_TRUE: NotifyEventFlags = { newOrder: true, newRecycle: true, newTicket: true, ticketReply: true, newUser: true };

const EVENT_LABELS: { key: keyof NotifyEventFlags; label: string; hint: string }[] = [
  { key: "newOrder", label: "新订单", hint: "装备售卖买家下单即推" },
  { key: "newRecycle", label: "回收单", hint: "会员提交材料回收即推" },
  { key: "newTicket", label: "新工单", hint: "会员提交问题反馈即推" },
  { key: "ticketReply", label: "工单追评", hint: "会员在工单补充说明即推" },
  { key: "newUser", label: "新会员注册", hint: "有新会员注册加入即推" },
];

interface SubForm {
  editingId: number | null;
  memberId: string;
  topic: string;
  events: NotifyEventFlags;
  enabled: boolean;
}
const EMPTY_FORM: SubForm = { editingId: null, memberId: "", topic: "", events: { ...ALL_EVENT_TRUE }, enabled: true };

export function NotifyPanel() {
  const [loading, setLoading] = useState(true);
  const [global, setGlobal] = useState<GlobalSettings>({ ntfyEnabled: false, ntfyServer: "https://ntfy.sh" });
  const [subscribers, setSubscribers] = useState<SubscriberRow[]>([]);
  const [admins, setAdmins] = useState<AdminOption[]>([]);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [form, setForm] = useState<SubForm>({ ...EMPTY_FORM });
  const [formBusy, setFormBusy] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/notify");
      const json = (await res.json()) as LoadResponse;
      if (!res.ok || !json.data) {
        centerToast({ kind: "err", message: json.error ?? "加载通知设置失败" });
        return;
      }
      setGlobal(json.data.global);
      setSubscribers(json.data.subscribers);
      setAdmins(json.data.admins);
    } catch {
      centerToast({ kind: "err", message: "加载通知设置失败，请稍后再试" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveGlobal = async () => {
    setSavingGlobal(true);
    try {
      const res = await fetch("/api/admin/notify", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ntfyEnabled: global.ntfyEnabled, ntfyServer: global.ntfyServer.trim() || "https://ntfy.sh" }),
      });
      const json = (await res.json()) as OkResponse;
      if (!res.ok) {
        centerToast({ kind: "err", message: json.error ?? "保存失败" });
        return;
      }
      centerToast({ kind: "ok", message: "全局设置已保存" });
    } catch {
      centerToast({ kind: "err", message: "保存失败，请稍后再试" });
    } finally {
      setSavingGlobal(false);
    }
  };

  const saveSubscriber = async () => {
    if (!form.memberId) {
      centerToast({ kind: "warn", message: "请先选择接收人（管理员）" });
      return;
    }
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(form.topic.trim())) {
      centerToast({ kind: "warn", message: "Topic 只能是 1~64 位字母/数字/_/-（手机 ntfy 订阅的主题名）" });
      return;
    }
    if (!Object.values(form.events).some(Boolean)) {
      centerToast({ kind: "warn", message: "至少勾选一个推送事件，否则该接收人不会收到任何推送" });
      return;
    }
    setFormBusy(true);
    try {
      const res = await fetch("/api/admin/notify/subscribers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          memberId: Number(form.memberId),
          topic: form.topic.trim(),
          events: form.events,
          enabled: form.enabled,
        }),
      });
      const json = (await res.json()) as OkResponse;
      if (!res.ok) {
        centerToast({ kind: "err", message: json.error ?? "保存接收人失败" });
        return;
      }
      centerToast({ kind: "ok", message: form.editingId != null ? "接收人已更新" : "接收人已添加" });
      setForm({ ...EMPTY_FORM });
      await load();
    } catch {
      centerToast({ kind: "err", message: "保存接收人失败，请稍后再试" });
    } finally {
      setFormBusy(false);
    }
  };

  const startEdit = (row: SubscriberRow) => {
    setForm({
      editingId: row.id,
      memberId: String(row.memberId),
      topic: row.topic,
      events: { ...row.events },
      enabled: row.enabled,
    });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const removeSub = async (row: SubscriberRow) => {
    const ok = await confirmDialog({
      title: `删除接收人「${row.memberName}」？`,
      description: "删除后该管理员将不再收到任何手机推送，其手机 ntfy 订阅不受影响。",
      actionText: "删除",
      danger: true,
    });
    if (!ok) return;
    setRemovingId(row.id);
    try {
      const res = await fetch(`/api/admin/notify/subscribers?id=${row.id}`, { method: "DELETE" });
      const json = (await res.json()) as OkResponse;
      if (!res.ok) {
        centerToast({ kind: "err", message: json.error ?? "删除失败" });
        return;
      }
      centerToast({ kind: "ok", message: "接收人已删除" });
      if (form.editingId === row.id) setForm({ ...EMPTY_FORM });
      await load();
    } catch {
      centerToast({ kind: "err", message: "删除失败，请稍后再试" });
    } finally {
      setRemovingId(null);
    }
  };

  const sendTest = async (subscriberId?: number) => {
    setTestingKey(subscriberId != null ? String(subscriberId) : "all");
    try {
      const res = await fetch("/api/admin/notify/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscriberId != null ? { subscriberId } : {}),
      });
      const json = (await res.json()) as TestResponse;
      const result = json.data;
      if (!res.ok) {
        centerToast({ kind: "err", message: json.error ?? "发送失败" });
        return;
      }
      if (result?.ok) {
        centerToast({ kind: "ok", message: `测试通知已发出（送达 ${result.sent} 人），请查看对应手机 ntfy App` });
      } else {
        centerToast({ kind: "err", message: result?.reason ?? "发送失败，请检查设置" });
      }
    } catch {
      centerToast({ kind: "err", message: "发送失败，请稍后再试" });
    } finally {
      setTestingKey(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-16 text-[13px] text-ink-3">
        <Loader2 className="size-4 animate-spin" /> 加载通知设置…
      </div>
    );
  }

  const editing = form.editingId != null;

  return (
    <div className="space-y-4">
      {/* 全局设置 */}
      <div className="rounded-card border border-border bg-card p-5">
        <h3 className="text-[15px] font-semibold text-ink">ntfy 推送全局设置</h3>
        <p className="mt-1 text-[12px] text-ink-3">总开关关闭时，所有接收人都不会收到推送；事件勾选在下方每个接收人上单独控制。</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="flex items-center gap-2.5 self-end text-[13px] text-ink">
            <input
              type="checkbox"
              className="accent-accent"
              checked={global.ntfyEnabled}
              onChange={(e) => setGlobal({ ...global, ntfyEnabled: e.target.checked })}
            />
            启用 ntfy 手机推送（总开关）
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-ink-3">服务器地址</span>
            <input
              type="text"
              value={global.ntfyServer}
              onChange={(e) => setGlobal({ ...global, ntfyServer: e.target.value })}
              placeholder="https://ntfy.sh"
              className="w-full rounded-lg border border-border bg-muted px-3 py-2 text-[13px] text-ink outline-none focus:ring-2 focus:ring-accent/30"
            />
          </label>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            className="btn-primary inline-flex items-center gap-1.5 disabled:opacity-50"
            onClick={() => void saveGlobal()}
            disabled={savingGlobal}
          >
            {savingGlobal && <Loader2 className="size-3.5 animate-spin" />}
            保存全局设置
          </button>
          <button
            type="button"
            className="btn-secondary inline-flex items-center gap-1.5 disabled:opacity-50"
            onClick={() => void sendTest()}
            disabled={testingKey !== null}
          >
            {testingKey === "all" ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
            测试全部接收人
          </button>
        </div>
      </div>

      {/* 接收人管理 */}
      <div className="rounded-card border border-border bg-card p-5">
        <div className="flex items-center gap-2">
          <UserPlus className="size-4 text-accent" />
          <h3 className="text-[15px] font-semibold text-ink">推送接收人</h3>
          <span className="text-[11.5px] text-ink-3">每位接收人独立 Topic 与事件订阅，只收到自己勾选的事件</span>
        </div>

        {/* 添加 / 编辑表单 */}
        <div className="mt-4 rounded-xl border border-border bg-muted/40 p-4">
          <div className="text-[12.5px] font-medium text-ink">{editing ? "编辑接收人" : "添加接收人"}</div>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-ink-3">接收人（管理员）</span>
              <select
                value={form.memberId}
                onChange={(e) => setForm({ ...form, memberId: e.target.value })}
                disabled={editing}
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-[13px] text-ink outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-60"
              >
                <option value="">请选择管理员…</option>
                {admins.map((a) => (
                  <option key={a.id} value={String(a.id)}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-ink-3">Topic（该接收人手机 ntfy 订阅的主题名）</span>
              <input
                type="text"
                value={form.topic}
                onChange={(e) => setForm({ ...form, topic: e.target.value })}
                placeholder="如 shiwuwu-x7k2m9"
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-[13px] text-ink outline-none focus:ring-2 focus:ring-accent/30"
              />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
            {EVENT_LABELS.map((ev) => (
              <label key={ev.key} className="flex items-center gap-2 text-[13px] text-ink" title={ev.hint}>
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={form.events[ev.key]}
                  onChange={(e) => setForm({ ...form, events: { ...form.events, [ev.key]: e.target.checked } })}
                />
                {ev.label}
              </label>
            ))}
            <label className="flex items-center gap-2 text-[13px] text-ink">
              <input
                type="checkbox"
                className="accent-accent"
                checked={form.enabled}
                onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
              />
              启用该接收人
            </label>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              className="btn-primary inline-flex items-center gap-1.5 disabled:opacity-50"
              onClick={() => void saveSubscriber()}
              disabled={formBusy}
            >
              {formBusy && <Loader2 className="size-3.5 animate-spin" />}
              {editing ? "保存修改" : "添加接收人"}
            </button>
            {editing && (
              <button type="button" className="btn-ghost" onClick={() => setForm({ ...EMPTY_FORM })}>
                取消编辑
              </button>
            )}
          </div>
        </div>

        {/* 接收人列表 */}
        <div className="mt-4">
          {subscribers.length === 0 ? (
            <p className="py-6 text-center text-[12.5px] text-ink-3">还没有接收人——在上方添加第一位管理员的手机 Topic。</p>
          ) : (
            <div className="space-y-2">
              {subscribers.map((row) => (
                <div
                  key={row.id}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    form.editingId === row.id ? "border-accent/60 bg-accent/5" : "border-border bg-card"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="text-[13.5px] font-semibold text-ink">{row.memberName}</span>
                    <code className="rounded bg-black/6 px-1.5 py-0.5 text-[11.5px] text-ink-2">{row.topic}</code>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] ${
                        row.enabled ? "bg-success/12 text-success" : "bg-black/6 text-ink-3"
                      }`}
                    >
                      {row.enabled ? "接收中" : "已停用"}
                    </span>
                    <span className="ml-auto flex items-center gap-2">
                      <button
                        type="button"
                        className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[12px]"
                        onClick={() => void sendTest(row.id)}
                        disabled={testingKey !== null}
                      >
                        {testingKey === String(row.id) ? <Loader2 className="size-3 animate-spin" /> : <Send className="size-3" />}
                        测试
                      </button>
                      <button
                        type="button"
                        className="btn-ghost inline-flex items-center gap-1 px-2.5 py-1 text-[12px]"
                        onClick={() => startEdit(row)}
                      >
                        <Pencil className="size-3" />
                        编辑
                      </button>
                      <button
                        type="button"
                        className="btn-danger inline-flex items-center gap-1 px-2.5 py-1 text-[12px] disabled:opacity-50"
                        onClick={() => void removeSub(row)}
                        disabled={removingId === row.id}
                      >
                        {removingId === row.id ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
                        删除
                      </button>
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {EVENT_LABELS.filter((ev) => row.events[ev.key]).map((ev) => (
                      <span key={ev.key} className="rounded bg-accent/10 px-1.5 py-0.5 text-[11px] text-accent">
                        {ev.label}
                      </span>
                    ))}
                    {!Object.values(row.events).some(Boolean) && (
                      <span className="text-[11px] text-ink-3">未订阅任何事件（不会收到推送）</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 手机配置指引 */}
      <div className="rounded-card border border-border bg-card p-5">
        <div className="flex items-center gap-2">
          <BellRing className="size-4 text-accent" />
          <h3 className="text-[15px] font-semibold text-ink">手机端 ntfy 配置（三步）</h3>
        </div>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[12.5px] leading-relaxed text-ink-2">
          <li>
            接收人手机安装 ntfy App：
            <span className="text-ink-3"> iOS 在 App Store 搜「ntfy」，Android 在 Google Play 或 F-Droid 下载</span>
          </li>
          <li>
            打开 App 订阅一个主题（Subscribe to topic），主题名建议随机不可猜（如{" "}
            <code className="rounded bg-black/6 px-1 py-0.5 text-[11.5px]">shiwuwu-x7k2m9</code>），该主题名即推送凭据
          </li>
          <li>
            接收人把主题名发给管理员，管理员在上方「推送接收人」里为其登记 Topic 并勾选事件，保存后点该行的「测试」验证
          </li>
        </ol>
        <p className="mt-2 text-[11.5px] text-ink-3">
          提示：主题名等同于密码，泄露后任何知道的人都能给对应手机发消息；各接收人 Topic 互相独立，删除接收人不会影响其他人。
        </p>
      </div>
    </div>
  );
}

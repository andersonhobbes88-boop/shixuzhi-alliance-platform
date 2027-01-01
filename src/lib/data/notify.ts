// 手机推送通知数据层（ntfy 通道，仅服务端使用）
// 全局设置存 app_settings（总开关/服务器地址），接收人存 notify_subscribers（每人独立 Topic + 事件订阅）
// 推送发后即忘：失败只记日志，绝不阻塞业务主流程；路由永远按「事件 → 订阅了该事件的接收人」分发，不存在跨人推送路径
import "server-only";
import { request as httpsRequest } from "node:https";
import { getSupabaseClient } from "@/storage/database/supabase-client";

// ============ 类型 ============

/** 接收人可订阅的事件开关（新增事件时在此扩展字段，前端勾选框与推送封装同步） */
export interface NotifyEventFlags {
  /** 装备售卖新订单 */
  newOrder: boolean;
  /** 材料回收新单 */
  newRecycle: boolean;
  /** 会员新工单 */
  newTicket: boolean;
  /** 工单用户追评 */
  ticketReply: boolean;
  /** 新会员注册 */
  newUser: boolean;
}

export interface NotifySubscriber {
  id: number;
  memberId: number;
  memberName: string;
  topic: string;
  events: NotifyEventFlags;
  enabled: boolean;
}

export interface NotifyGlobalSettings {
  ntfyEnabled: boolean;
  ntfyServer: string;
}

export const DEFAULT_GLOBAL_SETTINGS: NotifyGlobalSettings = {
  ntfyEnabled: false,
  ntfyServer: "https://ntfy.sh",
};

export const ALL_EVENTS_ON: NotifyEventFlags = {
  newOrder: true,
  newRecycle: true,
  newTicket: true,
  ticketReply: true,
  newUser: true,
};

// ============ 全局设置（app_settings） ============

function boolKey(v: string | undefined, fallback: boolean): boolean {
  if (v == null) return fallback;
  return v === "1";
}

export async function getNotifyGlobalSettings(): Promise<NotifyGlobalSettings> {
  const client = getSupabaseClient();
  const keys = ["notify_ntfy_enabled", "notify_ntfy_server"];
  const { data, error } = await client.from("app_settings").select("key, value").in("key", keys);
  if (error) throw new Error(`读取推送全局设置失败: ${error.message}`);
  const map = new Map<string, string>((data ?? []).map((r: { key: string; value: string }) => [r.key, String(r.value)]));
  const server = map.get("notify_ntfy_server")?.trim() || DEFAULT_GLOBAL_SETTINGS.ntfyServer;
  return {
    ntfyEnabled: boolKey(map.get("notify_ntfy_enabled"), DEFAULT_GLOBAL_SETTINGS.ntfyEnabled),
    ntfyServer: /^https?:\/\//i.test(server) ? server.replace(/\/+$/, "") : DEFAULT_GLOBAL_SETTINGS.ntfyServer,
  };
}

export async function saveNotifyGlobalSettings(s: NotifyGlobalSettings): Promise<void> {
  const client = getSupabaseClient();
  const now = new Date().toISOString();
  const rows = [
    { key: "notify_ntfy_enabled", value: s.ntfyEnabled ? "1" : "0", updated_at: now },
    { key: "notify_ntfy_server", value: (s.ntfyServer || DEFAULT_GLOBAL_SETTINGS.ntfyServer).trim(), updated_at: now },
  ];
  const { error } = await client.from("app_settings").upsert(rows, { onConflict: "key" });
  if (error) throw new Error(`保存推送全局设置失败: ${error.message}`);
}

// ============ 接收人（notify_subscribers，每管理员一条） ============

/** 旧版全局 Topic（notify_ntfy_topic）一次性迁移为超管的接收人记录；迁移后新表非空，条件不再成立，天然幂等 */
async function ensureLegacyTopicMigrated(): Promise<void> {
  const client = getSupabaseClient();
  const { count, error } = await client.from("notify_subscribers").select("id", { count: "exact", head: true });
  if (error) throw new Error(`读取推送接收人失败: ${error.message}`);
  if ((count ?? 0) > 0) return;
  const { data, error: e2 } = await client.from("app_settings").select("value").eq("key", "notify_ntfy_topic").maybeSingle();
  if (e2) throw new Error(`读取历史推送 Topic 失败: ${e2.message}`);
  const legacy = String(data?.value ?? "").trim();
  if (!legacy) return;
  const now = new Date().toISOString();
  const { error: e3 } = await client.from("notify_subscribers").upsert(
    { member_id: 1, topic: legacy, events: ALL_EVENTS_ON, enabled: true, updated_at: now },
    { onConflict: "member_id" },
  );
  if (e3) throw new Error(`迁移历史推送 Topic 失败: ${e3.message}`);
}

function parseEvents(raw: unknown): NotifyEventFlags {
  const o = (raw ?? {}) as Record<string, unknown>;
  const b = (k: string) => o[k] === true;
  return { newOrder: b("newOrder"), newRecycle: b("newRecycle"), newTicket: b("newTicket"), ticketReply: b("ticketReply"), newUser: b("newUser") };
}

export async function listNotifySubscribers(): Promise<NotifySubscriber[]> {
  await ensureLegacyTopicMigrated();
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("notify_subscribers")
    .select("id, member_id, topic, events, enabled, member:members(id, name)")
    .order("id", { ascending: true });
  if (error) throw new Error(`读取推送接收人失败: ${error.message}`);
  // supabase 嵌套 join 的类型推断对「一对一引用」可能给成数组，这里统一归一化
  type RawRow = {
    id: number;
    member_id: number;
    topic: string;
    events: unknown;
    enabled: boolean;
    member: { id: number; name: string } | { id: number; name: string }[] | null;
  };
  const rows = (data ?? []) as unknown as RawRow[];
  return rows.map((row) => {
    const m = Array.isArray(row.member) ? row.member[0] : row.member;
    return {
      id: row.id,
      memberId: row.member_id,
      memberName: m?.name ?? `成员#${row.member_id}`,
      topic: row.topic,
      events: parseEvents(row.events),
      enabled: row.enabled,
    };
  });
}

/** 可选为接收人的管理员（含超管） */
export async function listNotifyAdmins(): Promise<{ id: number; name: string }[]> {
  const client = getSupabaseClient();
  const { data, error } = await client.from("members").select("id, name").eq("role", "admin").order("id", { ascending: true });
  if (error) throw new Error(`读取管理员列表失败: ${error.message}`);
  return (data ?? []).map((r: { id: number; name: string }) => ({ id: r.id, name: r.name }));
}

export async function upsertNotifySubscriber(p: { memberId: number; topic: string; events: NotifyEventFlags; enabled: boolean }): Promise<void> {
  const client = getSupabaseClient();
  const now = new Date().toISOString();
  const { error } = await client.from("notify_subscribers").upsert(
    { member_id: p.memberId, topic: p.topic, events: p.events, enabled: p.enabled, updated_at: now },
    { onConflict: "member_id" },
  );
  if (error) throw new Error(`保存推送接收人失败: ${error.message}`);
}

export async function removeNotifySubscriber(id: number): Promise<void> {
  const client = getSupabaseClient();
  const { error } = await client.from("notify_subscribers").delete().eq("id", id);
  if (error) throw new Error(`删除推送接收人失败: ${error.message}`);
}

// ============ ntfy 推送核心 ============

// Topic 规则（ntfy 官方）：1~64 位字母/数字/_/-，作为唯一订阅凭据，泄露即可被任何人推送
function validTopic(topic: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(topic);
}

interface NtfyPayload {
  title: string;
  message: string;
  tags?: string[];
  priority?: "default" | "high";
}

// ntfy JSON 发布格式中 priority 必须为数字 1~5（字符串 "high" 仅用于 HTTP 头 X-Priority，JSON 里发字符串会 400 invalid JSON）
const NTFY_PRIORITY_NUM: Record<NonNullable<NtfyPayload["priority"]>, number> = { default: 3, high: 4 };

// 服务器环境无 IPv6 出口，而 undici(fetch) 双栈连接对 IPv6 黑洞会以 AggregateError/ETIMEDOUT 失败，
// 故改用 node:https 强制 family=4（curl 能自动回退 IPv4 而 Node fetch 不会）
async function postNtfy(server: string, topic: string, payload: NtfyPayload): Promise<boolean> {
  const body = JSON.stringify({
    topic,
    title: payload.title,
    message: payload.message,
    priority: NTFY_PRIORITY_NUM[payload.priority ?? "high"],
    tags: payload.tags ?? ["bell"],
  });
  const u = new URL(server);
  return new Promise((resolve) => {
    const req = httpsRequest(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: "POST",
        family: 4,
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
        timeout: 10000,
      },
      (res) => {
        res.resume();
        const status = res.statusCode ?? 500;
        const ok = status >= 200 && status < 300;
        if (!ok) console.error(`[ntfy] 推送失败: HTTP ${status} (topic=${topic.slice(0, 2)}***)`);
        resolve(ok);
      },
    );
    req.on("timeout", () => {
      console.error(`[ntfy] 推送超时 (topic=${topic.slice(0, 2)}***)`);
      req.destroy(new Error("connect timeout"));
    });
    req.on("error", (err: Error) => {
      console.error("[ntfy] 推送异常:", err.message);
      resolve(false);
    });
    req.end(body);
  });
}

function fireAndForget(p: Promise<unknown>): void {
  void p.catch((err) => console.error("[ntfy] 推送任务失败:", err));
}

/** 事件分发：总开关开启 → 找出「启用且订阅了该事件」的接收人 → 并发推送各自 Topic */
async function dispatchEvent(event: keyof NotifyEventFlags, payload: NtfyPayload): Promise<void> {
  const g = await getNotifyGlobalSettings();
  if (!g.ntfyEnabled) return;
  const subs = await listNotifySubscribers();
  const targets = subs.filter((s) => s.enabled && s.events[event] && validTopic(s.topic));
  if (!targets.length) return;
  await Promise.allSettled(targets.map((t) => postNtfy(g.ntfyServer, t.topic, payload)));
}

export function pushNewOrderNotify(p: { orderNo: string; buyerLabel: string; itemCount: number; qtyTotal: number; total: number; payLabel: string }): void {
  fireAndForget(
    dispatchEvent("newOrder", {
      title: `新订单待处理 · ${p.total} 银币`,
      message: `订单 ${p.orderNo}\n买家：${p.buyerLabel}\n${p.itemCount} 项共 ${p.qtyTotal} 件装备 · ${p.payLabel}结算`,
      tags: ["shopping_cart"],
    }),
  );
}

/** 新会员注册推送：同步给订阅了「新会员注册」事件的接收人（默认核心管理员） */
export function pushNewUserNotify(p: { memberName: string; levelName?: string | null; inviterName?: string | null }): void {
  const inviterPart = p.inviterName ? `\n邀请人：${p.inviterName}` : "";
  fireAndForget(
    dispatchEvent("newUser", {
      title: "新会员注册",
      message: `${p.memberName} 已注册加入万事屋\n等级：${p.levelName ?? "默认等级"}${inviterPart}`,
      tags: ["person_add"],
    }),
  );
}

export function pushNewRecycleNotify(p: { orderNo: string; memberName: string; kindCount: number; total: number; payoutMethod: string; deliveryPlace: string }): void {
  fireAndForget(
    dispatchEvent("newRecycle", {
      title: `材料回收新单 · 支出 ${p.total} 银币`,
      message: `回收单 ${p.orderNo}\n会员：${p.memberName}\n${p.kindCount} 类材料 · ${p.payoutMethod}\n交付：${p.deliveryPlace}`,
      tags: ["recycle"],
    }),
  );
}

export function pushNewTicketNotify(p: { ticketNo: string; memberName: string; category: string; title: string }): void {
  const categoryLabel = p.category === "bug" ? "问题" : p.category === "suggest" ? "建议" : "其他";
  fireAndForget(
    dispatchEvent("newTicket", {
      title: "新工单待处理",
      message: `工单 ${p.ticketNo}\n提交人：${p.memberName}\n[${categoryLabel}] ${p.title}`,
      tags: ["envelope_with_arrow"],
    }),
  );
}

export function pushTicketReplyNotify(p: { ticketNo: string; memberName: string; summary: string }): void {
  fireAndForget(
    dispatchEvent("ticketReply", {
      title: "工单用户追评",
      message: `工单 ${p.ticketNo}\n${p.memberName}：${p.summary}`,
      tags: ["speech_balloon"],
    }),
  );
}

/** 测试发送：指定接收人只发给他；未指定发给全部启用接收人。返回送达数量便于前端提示 */
export async function sendNtfyTestMessage(subscriberId?: number): Promise<{ ok: boolean; reason?: string; sent: number }> {
  const g = await getNotifyGlobalSettings();
  if (!g.ntfyEnabled) return { ok: false, reason: "未启用 ntfy 推送", sent: 0 };
  const subs = await listNotifySubscribers();
  let targets = subs.filter((s) => s.enabled && validTopic(s.topic));
  if (subscriberId != null) targets = targets.filter((s) => s.id === subscriberId);
  if (!targets.length) return { ok: false, reason: "没有启用的接收人（或 Topic 不合法）", sent: 0 };
  const results = await Promise.allSettled(
    targets.map((t) =>
      postNtfy(g.ntfyServer, t.topic, {
        title: "万事屋 · 测试通知",
        message: `ntfy 链路正常（${new Date().toLocaleString("zh-CN", { hour12: false })}）\n收到即代表手机推送已配置成功`,
        tags: ["white_check_mark"],
        priority: "default",
      }),
    ),
  );
  const sent = results.filter((r) => r.status === "fulfilled" && r.value === true).length;
  return { ok: sent > 0, reason: sent > 0 ? undefined : "全部推送失败（检查服务器地址/网络）", sent };
}

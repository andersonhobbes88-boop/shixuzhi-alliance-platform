"use client";

/**
 * 浏览器通知（Web Notifications API）
 * 会员开启后，页面处于后台（切到别的标签页 / 最小化）时，收到新的个人站内通知
 * 会以系统级通知弹出；点击通知聚焦网站并跳转对应页面。
 *
 * 设计约束：
 * - 开启必须在用户点击手势内调用（浏览器要求 requestPermission 有用户手势）
 * - 偏好存 localStorage（浏览器通知本身绑定浏览器授权，无需入库）
 * - 已见游标存 localStorage（browser_notify_last_seen_id），按通知 id 去重防重复弹
 * - 页面可见时不弹（站内已有红点/闪烁提醒），仅在 hidden 时弹，避免打扰
 */

const PREF_KEY = "browser_notify_pref";
const SEEN_KEY = "browser_notify_last_seen_id";
const NOTIFY_ICON = "/icon.png";

export type BrowserNotifyState = "on" | "off" | "denied" | "unsupported";

export function isBrowserNotifySupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

/** 当前综合状态：偏好 + 授权 合成结果 */
export function browserNotifyState(): BrowserNotifyState {
  if (!isBrowserNotifySupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return isBrowserNotifyEnabled() ? "on" : "off";
}

function isBrowserNotifyEnabled(): boolean {
  try {
    return (
      isBrowserNotifySupported() &&
      Notification.permission === "granted" &&
      window.localStorage.getItem(PREF_KEY) === "1"
    );
  } catch {
    return false;
  }
}

/** 开启（在用户点击回调里调用）。返回是否成功。 */
export async function enableBrowserNotify(): Promise<
  { ok: true } | { ok: false; reason: "unsupported" | "denied" }
> {
  if (!isBrowserNotifySupported()) return { ok: false, reason: "unsupported" };
  let perm = Notification.permission;
  if (perm === "default") {
    try {
      perm = await Notification.requestPermission();
    } catch {
      return { ok: false, reason: "denied" };
    }
  }
  if (perm !== "granted") return { ok: false, reason: "denied" };
  try {
    window.localStorage.setItem(PREF_KEY, "1");
  } catch {
    // localStorage 不可用时仍算开启（本次会话内生效）
  }
  return { ok: true };
}

export function disableBrowserNotify(): void {
  try {
    window.localStorage.setItem(PREF_KEY, "0");
  } catch {
    // 静默
  }
}

/** 写入已见游标（开启成功后用当前最新通知 id 初始化，避免弹历史通知） */
export function markBrowserNotifySeen(maxId: number): void {
  try {
    window.localStorage.setItem(SEEN_KEY, String(maxId));
  } catch {
    // 静默
  }
}

/** 清空已见游标（切换账号等场景） */
export function resetBrowserNotifySeen(): void {
  try {
    window.localStorage.removeItem(SEEN_KEY);
  } catch {
    // 静默
  }
}

function fireBrowserNotify(n: { id: number; title: string; content: string; link?: string | null }): void {
  try {
    const notification = new Notification(n.title, {
      body: (n.content || "").replace(/\s+/g, " ").trim().slice(0, 140),
      tag: `guild-notify-${n.id || Date.now()}`,
      icon: NOTIFY_ICON,
    });
    notification.onclick = () => {
      window.focus();
      if (n.link && n.link !== "/") window.location.assign(n.link);
      notification.close();
    };
  } catch {
    // 构造失败静默（如 iOS 未安装 PWA 场景）
  }
}

/**
 * 轮询发现未读数上涨后调用：对新到达的未读通知逐条弹系统通知。
 * - 仅页面不可见时弹（可见时站内已有提醒）
 * - 按已见游标去重；单次超过 3 条弹一条汇总
 */
export function browserNotifyNewItems(
  items: Array<{ id: number; title: string; content: string; link?: string | null; isRead: boolean }>
): void {
  if (!isBrowserNotifyEnabled()) return;
  if (typeof document !== "undefined" && document.visibilityState === "visible") return;
  let lastSeen = 0;
  try {
    lastSeen = Number(window.localStorage.getItem(SEEN_KEY) ?? 0) || 0;
  } catch {
    // 静默
  }
  const fresh = items
    .filter((n) => !n.isRead && n.id > lastSeen)
    .sort((a, b) => b.id - a.id);
  if (fresh.length === 0) return;
  markBrowserNotifySeen(fresh[0].id);
  for (const n of fresh.slice(0, 3)) fireBrowserNotify(n);
  if (fresh.length > 3) {
    fireBrowserNotify({
      id: 0,
      title: `您有 ${fresh.length} 条新通知`,
      content: "打开网站查看全部消息",
      link: "/account?tab=notifications",
    });
  }
}

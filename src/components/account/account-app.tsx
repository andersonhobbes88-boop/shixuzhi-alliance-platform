"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { centerToast, closeCenterToast } from "@/components/notify/center-toast";
import { formatDiscountRate, formatDiscountFold } from "@/lib/calc/discount";
import { Loader2, Wallet, ShieldCheck, Save, CheckCircle2, Coins, TrendingUp, ShoppingBag, CreditCard, Megaphone, Copy, Gift, SendHorizontal } from "lucide-react";
import { AppHeader } from "@/components/shared/app-header";
import { PasswordInput } from "@/components/ui/password-input";
import { LevelBadge } from "@/components/shared/level-badge";
import { formatNumber } from "@/lib/format";
import { TicketsSection } from "@/components/account/tickets-section";
import { NotificationsSection } from "@/components/account/notifications-section";
import { AgreementsSection } from "@/components/account/agreements-section";
import { FloatingAd } from "@/components/ads/floating-ad";
import { AdPageProvider } from "@/components/ads/ad-page-context";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import type { SessionUser } from "@/lib/session-client";

interface Overview {
  totalRecharge: number;
  totalConsume: number;
  orderCount: number;
  orderTotal: number;
  pendingOrderCount: number;
}

/** 我的推广（data 顶层字段）：推广码 + 匿名计数（不展示具体被邀请人身份） */
interface PromoInfo {
  promoCode: string;
  invitedCount: number;
  rewardTotal: number;
}

interface PromotionTier {
  id: number;
  name: string;
  sortOrder: number;
  rechargeThreshold: number;
  consumeThreshold: number;
  isBase: boolean;
  iconUrl?: string | null;
}

interface Txn {
  id: number;
  type: string;
  amount: number;
  balanceAfter: number;
  remark: string | null;
  operatorName: string | null;
  createdAt: string;
}

interface OrderItem {
  equipmentId: number;
  equipmentName: string;
  level: string;
  quantity: number;
  priceTotal: number;
  status: "active" | "cancelled";
  refunded: boolean;
}
interface Order {
  id: number;
  orderNo: string;
  totalPrice: number;
  paymentMethod: string;
  levelName: string | null;
  status: "pending" | "processing" | "completed" | "cancelled";
  createdAt: string;
  items: OrderItem[];
}

interface RecOrderLine {
  material: string;
  tier: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}
interface RecOrder {
  id: number;
  order_no: string;
  status: "pending" | "confirmed" | "done" | "cancelled";
  total: number;
  payout_method: string;
  delivery_place: string;
  delivery_time: string;
  note: string;
  cancel_reason: string;
  created_at: string;
  operator_name: string;
  lines: RecOrderLine[];
}
const REC_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "待管理员确认", cls: "bg-warning/12 text-warning" },
  confirmed: { label: "已确认待完成", cls: "bg-accent/10 text-accent" },
  done: { label: "已完成", cls: "bg-success/12 text-success" },
  cancelled: { label: "已取消", cls: "bg-danger/10 text-danger" },
};
const REC_PAYOUT_LABEL: Record<string, string> = { silver: "银币", balance: "充入余额" };

/** 订单/回收单状态筛选选项（与管理后台口径一致） */
const ORDER_FILTERS: { key: string; label: string }[] = [
  { key: "", label: "全部" },
  { key: "pending", label: "待确认" },
  { key: "processing", label: "等待交付" },
  { key: "completed", label: "已完成" },
  { key: "cancelled", label: "已取消" },
];
const REC_FILTERS: { key: string; label: string }[] = [
  { key: "", label: "全部" },
  { key: "pending", label: "待确认" },
  { key: "confirmed", label: "已确认" },
  { key: "done", label: "已完成" },
  { key: "cancelled", label: "已取消" },
];

/** 状态筛选胶囊栏（个人中心订单/回收单共用） */
function StatusFilterBar({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { key: string; label: string }[];
}) {
  return (
    <div className="mb-2 flex flex-wrap gap-1.5 px-1">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          onClick={() => onChange(o.key)}
          className={`rounded-pill px-3 py-1 text-[12px] font-medium transition ${
            value === o.key ? "bg-accent text-white" : "bg-black/[0.04] text-ink-2 hover:bg-black/[0.08]"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const TXN_LABEL: Record<string, string> = {
  recharge: "充值",
  consume: "消费",
  refund: "退款",
  adjust: "调账",
  promo: "推广奖励",
  transfer: "会员转账",
};

/** 复制文本到剪贴板（clipboard API + execCommand 兜底），成功返回 true */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const okFlag = document.execCommand("copy");
      ta.remove();
      return okFlag;
    } catch {
      return false;
    }
  }
}

/**
 * 「会员转账」卡（个人中心余额区展开）：以收款方推广码（邀请码）为凭证，
 * 3% 转移手续费，登录密码二次验证；仅可用储值余额转账（信用额度仅用于消费），
 * 成功后提示并刷新余额与流水。
 */
function TransferCard({ balance, onDone }: { balance: number; onDone: (msg: { kind: "ok" | "err"; text: string }) => void }) {
  const [code, setCode] = useState("");
  const [amount, setAmount] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ received: number; fee: number; toName: string } | null>(null);
  const [confirm, setConfirm] = useState<{ name: string } | null>(null);

  const amt = Number.parseInt(amount, 10);
  const fee = Number.isFinite(amt) && amt > 0 ? Math.floor(amt * 0.03) : 0;
  const received = Number.isFinite(amt) && amt > 0 ? amt - fee : 0;

  async function submit() {
    if (busy) return;
    if (!code.trim()) {
      onDone({ kind: "err", text: "请输入收款方的推广码（邀请码）" });
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0 || !Number.isInteger(amt)) {
      onDone({ kind: "err", text: "请输入正确的转账金额（正整数银币）" });
      return;
    }
    if (amt > balance) {
      onDone({ kind: "err", text: `余额不足：当前储值余额 ${formatNumber(balance)} 银币` });
      return;
    }
    if (!password) {
      onDone({ kind: "err", text: "请输入登录密码完成二次验证" });
      return;
    }
    // 第一步：按凭证解析接收人会员名（仅返回会员名，二次确认）
    setBusy(true);
    try {
      const res = await fetch("/api/account/transfer/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toPromoCode: code.trim().toUpperCase() }),
      });
      const json = (await res.json()) as { error?: string; data?: { name: string } };
      if (!res.ok || !json.data) {
        onDone({ kind: "err", text: json.error ?? "收款凭证错误：未找到该推广码对应的会员" });
        return;
      }
      setConfirm({ name: json.data.name });
    } catch {
      onDone({ kind: "err", text: "网络异常，无法核对收款凭证" });
    } finally {
      setBusy(false);
    }
  }

  /** 第二步：二次确认后执行转账 */
  async function doTransfer() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/account/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toPromoCode: code.trim().toUpperCase(), amount: amt, password }),
      });
      const json = (await res.json()) as { error?: string; data?: { received: number; fee: number; toName: string } };
      if (!res.ok || !json.data) {
        onDone({ kind: "err", text: json.error ?? "转账失败，请稍后重试" });
        return;
      }
      setConfirm(null);
      setDone({ received: json.data.received, fee: json.data.fee, toName: json.data.toName });
      setCode("");
      setAmount("");
      setPassword("");
      onDone({ kind: "ok", text: `转账成功：${json.data.toName} 已到账 ${formatNumber(json.data.received)} 银币（手续费 ${formatNumber(json.data.fee)}）` });
    } catch {
      onDone({ kind: "err", text: "网络异常，转账失败" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card mb-2 p-5">
      <p className="flex items-center gap-2 text-[15px] font-semibold">
        <SendHorizontal className="h-4 w-4 text-accent" /> 会员转账
      </p>
      {done ? (
        <div className="mt-3 rounded-card border border-success/30 bg-success/[0.07] p-4">
          <p className="flex items-center gap-2 text-[14px] font-semibold text-success">
            <CheckCircle2 className="h-4.5 w-4.5" /> 转账成功
          </p>
          <p className="mt-1 text-[13px] text-ink-2">
            已向 {done.toName} 转账，实际到账 <b className="text-success">{formatNumber(done.received)}</b> 银币（转移手续费 {formatNumber(done.fee)}），转账记录可在下方「储值流水」中查看。
          </p>
          <button type="button" onClick={() => setDone(null)} className="btn-secondary mt-3 h-8 px-3 text-[12.5px]">
            再转一笔
          </button>
        </div>
      ) : (
        <>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-3">
            使用对方的<b>推广码（邀请码）</b>作为收款凭证（对方可在其个人中心「我的推广」查看）。转移将收取 <b className="text-accent">3%</b> 手续费，请核对凭证与金额，转账完成后不可撤销。<b>仅可用储值余额转账，信用额度不可用于转账（仅可用于消费）。</b>
          </p>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <label className="block">
              <span className="field-label mb-1 block">收款凭证（对方推广码）</span>
              <input
                className="input font-mono uppercase tracking-widest"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="如 5T6USKP6"
                maxLength={32}
              />
            </label>
            <label className="block">
              <span className="field-label mb-1 block">转账金额（银币）</span>
              <input
                className="input num"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ""))}
                placeholder="正整数"
                inputMode="numeric"
              />
              {fee > 0 && (
                <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink-3">
                  <span>手续费 <b className="text-warning">{formatNumber(fee)}</b></span>
                  <span className="text-line-soft">·</span>
                  <span>到账 <b className="text-success">{formatNumber(received)}</b></span>
                </span>
              )}
            </label>
            <label className="block">
              <span className="field-label mb-1 block">登录密码（二次验证）</span>
              <input
                className="input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入登录密码确认"
                autoComplete="current-password"
              />
            </label>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button type="button" className="btn-primary flex items-center gap-1.5" onClick={submit} disabled={busy}>
              <SendHorizontal className="h-4 w-4" /> {busy ? "核对中…" : "确认转账"}
            </button>
            <span className="text-[12px] text-ink-3">当前储值余额 {formatNumber(balance)} 银币</span>
          </div>
          {confirm && (
            <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={() => setConfirm(null)}>
              <div className="w-full max-w-md rounded-card border border-line-soft bg-card p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
                <p className="flex items-center gap-2 text-[15px] font-semibold">
                  <ShieldCheck className="h-4 w-4 text-accent" /> 确认收款人
                </p>
                <p className="mt-1 text-[12px] text-ink-3">请核对收款凭证对应的会员名，确认无误后再完成转账。</p>
                <div className="mt-4 rounded-card border border-accent/25 bg-accent/[0.07] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] text-ink-3">收款会员</span>
                    <span className="text-[20px] font-bold text-accent">{confirm.name}</span>
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-line-soft pt-3 text-[13px]">
                    <span className="text-ink-3">转账金额</span>
                    <span className="font-semibold">{formatNumber(amt)} 银币</span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[13px]">
                    <span className="text-ink-3">3% 转移手续费</span>
                    <span className="text-ink-2">{formatNumber(fee)} 银币</span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[13px]">
                    <span className="text-ink-3">对方实际到账</span>
                    <span className="font-semibold text-success">{formatNumber(received)} 银币</span>
                  </div>
                </div>
                <p className="mt-3 text-[12px] text-warning">转账完成后不可撤销，请再次确认。</p>
                <div className="mt-4 flex justify-end gap-2">
                  <button type="button" className="btn-secondary h-9 px-4 text-[13px]" onClick={() => setConfirm(null)}>
                    返回修改
                  </button>
                  <button type="button" className="btn-primary flex items-center gap-1.5" onClick={doTransfer} disabled={busy}>
                    <SendHorizontal className="h-4 w-4" /> {busy ? "转账中…" : "确认转账"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * 个人中心「邀请返利」独立 Tab：推广码 / 推广链接 / 匿名统计。
 * 仅展示收益总额与邀请人数，不展示具体被邀请人身份（明细仅超管「推广订单」版块可见）。
 */
function PromoCard({ promo }: { promo: { promoCode: string; invitedCount: number; rewardTotal: number } }) {
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const [link, setLink] = useState("");
  useEffect(() => {
    setLink(`${window.location.origin}/login?mode=register&invite=${promo.promoCode}`);
  }, [promo.promoCode]);
  const copy = async (kind: "code" | "link") => {
    const okFlag = await copyText(kind === "code" ? promo.promoCode : link);
    if (!okFlag) return;
    setCopied(kind);
    setTimeout(() => setCopied(null), 1600);
  };
  return (
    <div className="card overflow-hidden p-0">
      {/* 横幅头：邀请好友，返你 3% */}
      <div className="relative px-6 pb-5 pt-6">
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-accent/25 via-accent/[0.06] to-transparent" />
        <div className="relative flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent/15 text-accent">
            <Megaphone className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 text-[17px] font-bold tracking-tight">
              邀请好友，每笔消费返你
              <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[13px] font-bold leading-5 text-accent">3%</span>
            </p>
            <p className="mt-0.5 text-[12px] text-ink-3">
              好友通过你的链接或邀请码注册即成为铜牌会员，订单确认交付后奖励自动到账储值。
            </p>
          </div>
        </div>
      </div>

      {/* 推广码 / 累计奖励 高亮并排 */}
      <div className="grid gap-3 px-6 sm:grid-cols-2">
        <div className="flex min-w-0 items-center justify-between gap-3 rounded-card border border-dashed border-accent/40 bg-accent/[0.07] p-4">
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-ink-3">我的推广码</p>
            <p className="mt-1 truncate font-mono text-[24px] font-extrabold tracking-[0.18em] text-foreground" title={promo.promoCode}>
              {promo.promoCode}
            </p>
          </div>
          <button
            type="button"
            onClick={() => copy("code")}
            className="btn-secondary h-9 shrink-0 rounded-control px-3.5 text-[12.5px]"
          >
            {copied === "code" ? <CheckCircle2 className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied === "code" ? "已复制" : "复制"}
          </button>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-3 rounded-card border border-success/30 bg-success/[0.08] p-4">
          <div className="min-w-0">
            <p className="flex items-center gap-1 text-[12px] font-medium text-ink-3">
              <Gift className="h-3.5 w-3.5 text-success" /> 累计推广奖励
            </p>
            <p className="mt-1 truncate text-[26px] font-extrabold tracking-tight text-success">
              {formatNumber(promo.rewardTotal)}
              <span className="ml-1 text-[12px] font-medium text-ink-3">银币</span>
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[12px] font-medium text-ink-3">已邀请</p>
            <p className="mt-1 text-[22px] font-extrabold text-foreground">
              {promo.invitedCount}
              <span className="ml-1 text-[12px] font-medium text-ink-3">人</span>
            </p>
          </div>
        </div>
      </div>

      {/* 推广链接整行（长链接截断，不溢出容器） */}
      <div className="px-6 pb-6 pt-3">
        <div className="flex items-center gap-2 rounded-card border border-line-soft py-2 pl-3 pr-2">
          <span className="shrink-0 text-[12px] font-medium text-ink-3">推广链接</span>
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-2" title={link}>
            {link || "生成中…"}
          </span>
          <button
            type="button"
            onClick={() => copy("link")}
            className="btn-secondary h-8 shrink-0 rounded-control px-3 text-[12.5px]"
          >
            {copied === "link" ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            复制链接
          </button>
        </div>
        <p className="mt-2 text-[11px] text-ink-3">新用户点开链接即进入注册页，邀请码自动填好。</p>
      </div>
    </div>
  );
}

export function AccountApp({ user }: { user: SessionUser }) {  const router = useRouter();
  const searchParams = useSearchParams();
  type Tab = "profile" | "equip" | "recycle" | "txns" | "promo" | "agreements" | "tickets" | "notifications";
  const [tab, setTab] = useState<Tab>("profile");
  const switchTab = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "profile") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url.toString());
  };
  useEffect(() => {
    const t = searchParams?.get("tab");
    const validTabs: readonly Tab[] = ["promo", "tickets", "notifications", "txns", "equip", "recycle", "agreements"];
    if (t && validTabs.includes(t as Tab)) {
      setTab(t as Tab);
    }
  }, [searchParams]);
  const [name, setName] = useState(user.name);
  const [loginName, setLoginName] = useState(user.loginName ?? "");
  const [oldPwd, setOldPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [orders, setOrders] = useState<Order[]>([]);
  const ORDER_STATUS: Record<string, { label: string; cls: string }> = {
    pending: { label: "已下单待确认", cls: "bg-warning/12 text-warning" },
    processing: { label: "等待交付", cls: "bg-accent/10 text-accent" },
    completed: { label: "已完成交付", cls: "bg-success/12 text-success" },
    cancelled: { label: "已取消", cls: "bg-danger/10 text-danger" },
  };
  const [txns, setTxns] = useState<Txn[]>([]);
  const [openTxn, setOpenTxn] = useState<number | null>(null); // 流水展开行
  const [loadingData, setLoadingData] = useState(false);
  const [openOrder, setOpenOrder] = useState<number | null>(null);
  const [orderFilter, setOrderFilter] = useState(""); // 装备订单状态筛选（""=全部）
  const [recOrders, setRecOrders] = useState<RecOrder[]>([]);
  const [recFilter, setRecFilter] = useState(""); // 回收单状态筛选（""=全部）
  const [reorderBusy, setReorderBusy] = useState<number | null>(null);
  const [openRec, setOpenRec] = useState<number | null>(null);
  const [recBusy, setRecBusy] = useState<number | null>(null);
  const [recEdit, setRecEdit] = useState<Record<string, string>>({});
  const [recCancel, setRecCancel] = useState<Record<number, string>>({});
  const [overview, setOverview] = useState<Overview | null>(null);
  const [promotions, setPromotions] = useState<PromotionTier[]>([]);
  const [promo, setPromo] = useState<PromoInfo | null>(null);
  const [markup, setMarkup] = useState<number | null>(user.markup ?? null);
  const [creditLimit, setCreditLimit] = useState<number>(user.creditLimit ?? 0);
  const [displayBalance, setDisplayBalance] = useState<number>(user.balance ?? 0);
  const [transferOpen, setTransferOpen] = useState(false);
  // 拉取账号概览（余额/统计卡/等级/信用额度）：转账完成、取消订单等资金变动后调用同步刷新
  const refreshAccountSummary = useCallback(async () => {
    try {
      const res = await fetch("/api/account", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        data?: {
          overview?: Overview;
          promotions?: PromotionTier[];
          promo?: PromoInfo;
          markup?: number;
          creditLimit?: number;
          balance?: number;
        };
      };
      if (!json.data) return;
      setOverview(json.data.overview ?? null);
      setPromotions(json.data.promotions ?? []);
      setPromo(json.data.promo ?? null);
      setMarkup(json.data.markup ?? null);
      setCreditLimit(json.data.creditLimit ?? 0);
      setDisplayBalance(json.data.balance ?? 0);
    } catch {
      // 概览刷新失败不阻塞页面
    }
  }, []);

  // 转账完成回调：成功后刷新储值余额（服务端扣款 floor=0，信用额度不可用于转账）
  const handleTransferDone = useCallback(
    (msg: { kind: "ok" | "err"; text: string }) => {
      centerToast({ kind: msg.kind === "ok" ? "ok" : "err", message: msg.text });
      if (msg.kind !== "ok") return;
      void refreshAccountSummary();
    },
    [refreshAccountSummary],
  );

  const handleLogout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      await (await import("@/lib/idb")).clearMarketSession();
    } catch {
      /* ignore */
    }
    router.replace("/");
    router.refresh();
  }, [router]);

  useEffect(() => {
    void refreshAccountSummary();
  }, [refreshAccountSummary, user.id]);

  const loadEquipOrders = useCallback(async () => {
    setLoadingData(true);
    try {
      const res = await fetch("/api/orders?limit=50");
      const json = (await res.json()) as { data?: Order[] };
      setOrders(json.data ?? []);
    } finally {
      setLoadingData(false);
    }
  }, []);

  const loadRecOrders = useCallback(async () => {
    setLoadingData(true);
    try {
      const rres = await fetch("/api/recycle/orders");
      const rj = await rres.json();
      if (rres.ok) setRecOrders(rj.data ?? []);
    } finally {
      setLoadingData(false);
    }
  }, []);

  // 会员自助取消：仅待处理订单可整单取消（记录保留，状态变「已取消」）
  async function cancelOrder(order: Order) {
    if (order.status !== "pending" || reorderBusy) return;
    const ok = await confirmDialog({
      title: "确认取消订单",
      description: `确认取消订单 ${order.orderNo}？\n取消后记录保留，可随时在订单列表点「再来一单」重新下单。`,
      actionText: "取消订单",
      danger: true,
    });
    if (!ok) return;
    setReorderBusy(order.id);
    try {
      const res = await fetch(`/api/orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "cancelled" }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        centerToast({ kind: "err", message: json.error ?? "取消失败" });
        return;
      }
      centerToast({ kind: "ok", message: "订单已取消，记录已保留" });
      await loadEquipOrders();
      // 储值扣费的订单取消时会自动退款，同步刷新余额/统计卡/顶栏账号胶囊
      void refreshAccountSummary();
      router.refresh();
    } finally {
      setReorderBusy(null);
    }
  }

  // 再来一单：把原单装备（优先未被取消的明细，整单取消则全部）回填到首页打造清单
  function reorder(order: Order) {
    const activeItems = order.items.filter((it) => it.status === "active");
    const items = activeItems.length > 0 ? activeItems : order.items;
    const rows = items
      .filter((it) => it.equipmentId > 0)
      .map((it) => ({ equipmentId: it.equipmentId, level: it.level, quantity: it.quantity }));
    if (rows.length === 0) {
      centerToast({ kind: "err", message: "该订单没有可重新下单的装备" });
      return;
    }
    try {
      localStorage.setItem("guild_reorder", JSON.stringify(rows));
      window.location.href = "/?tab=cart";
    } catch {
      centerToast({ kind: "err", message: "浏览器存储不可用，无法回填打造申请" });
    }
  }

  const loadTxns = useCallback(async () => {
    setLoadingData(true);
    try {
      const res = await fetch("/api/account?view=transactions");
      const json = (await res.json()) as { data?: { transactions: Txn[] } };
      setTxns(json.data?.transactions ?? []);
    } finally {
      setLoadingData(false);
    }
  }, [user.id]);

  useEffect(() => {
    if (tab === "equip") void loadEquipOrders();
    if (tab === "recycle") void loadRecOrders();
    if (tab === "txns") void loadTxns();
  }, [tab, loadEquipOrders, loadRecOrders, loadTxns]);

  async function cancelRecOrder(o: RecOrder) {
    if (o.status !== "pending") return;
    if (recBusy) return;
    const reason = (recCancel[o.id] ?? "").trim();
    const okCancel = await confirmDialog(reason ? {
      title: "确认取消回收单",
      description: `确认取消该回收单？\n原因：${reason}`,
      actionText: "取消回收单",
      danger: true,
    } : {
      title: "确认取消回收单",
      description: "确认取消该回收单？",
      actionText: "取消回收单",
      danger: true,
    });
    if (!okCancel) return;
    setRecBusy(o.id);
    try {
      const res = await fetch(`/api/recycle/orders/${o.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", cancelReason: reason }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        centerToast({ kind: "err", message: json.error ?? "取消失败" });
        return;
      }
      setRecOrders((prev) => prev.map((x) => (x.id === o.id ? { ...x, status: "cancelled", cancel_reason: reason } : x)));
      setOpenRec(null);
    } catch {
      centerToast({ kind: "err", message: "网络异常，取消失败" });
    } finally {
      setRecBusy(null);
    }
  }

  async function deleteRecOrder(o: RecOrder) {
    if (recBusy) return;
    if (o.status !== "pending" && o.status !== "cancelled") return;
    const okDel = await confirmDialog({
      title: "删除回收单",
      description: `确定删除回收单 ${o.order_no} 吗？\n\n删除后该单将从你的回收记录与铁铁的后台同步移除，此操作不可恢复。`,
      actionText: "删除",
      danger: true,
    });
    if (!okDel) return;
    setRecBusy(o.id);
    try {
      const res = await fetch(`/api/recycle/orders/${o.id}`, { method: "DELETE" });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        centerToast({ kind: "err", message: json.error ?? "删除失败" });
        return;
      }
      setRecOrders((prev) => prev.filter((x) => x.id !== o.id));
      setOpenRec(null);
    } catch {
      centerToast({ kind: "err", message: "网络异常，删除失败" });
    } finally {
      setRecBusy(null);
    }
  }

  async function saveRecLines(o: RecOrder) {
    if (o.status !== "pending" || recBusy) return;
    const lines: { material: string; tier: string; quantity: number }[] = [];
    for (const l of o.lines) {
      const raw = (recEdit[`${o.id}:${l.material}:${l.tier}`] ?? String(l.quantity)).trim();
      const qty = Number(raw);
      if (raw === "" || qty === 0) continue;
      if (!Number.isFinite(qty) || qty < 0 || !Number.isInteger(qty)) {
        centerToast({ kind: "err", message: `${l.material} · ${l.tier} 数量不合法` });
        return;
      }
      lines.push({ material: l.material, tier: l.tier, quantity: qty });
    }
    if (lines.length === 0) {
      centerToast({ kind: "err", message: "至少保留一种材料，如需清空请直接取消该回收单" });
      return;
    }
    setRecBusy(o.id);
    try {
      const res = await fetch(`/api/recycle/orders/${o.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", lines }),
      });
      const json = (await res.json()) as { error?: string; data?: RecOrder };
      if (!res.ok || !json.data) {
        centerToast({ kind: "err", message: json.error ?? "保存失败" });
        return;
      }
      setRecOrders((prev) => prev.map((x) => (x.id === o.id ? json.data! : x)));
    } catch {
      centerToast({ kind: "err", message: "网络异常，保存失败" });
    } finally {
      setRecBusy(null);
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (newPwd && confirmPwd && newPwd !== confirmPwd) {
      setMsg({ kind: "err", text: "两次输入的密码不一致" });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || undefined,
          loginName: loginName.trim() || null,
          oldPassword: oldPwd || undefined,
          newPassword: newPwd || undefined,
          confirmPassword: confirmPwd || undefined,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setMsg({ kind: "err", text: json.error ?? "保存失败" });
        return;
      }
      setMsg({ kind: "ok", text: "已保存，重新登录后生效" });
      setOldPwd("");
      setNewPwd("");
      setConfirmPwd("");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdPageProvider page="account">
      <div className="min-h-screen">
      <AppHeader
        containerClass="max-w-4xl"
        rightExtra={
          <Link href="/" className="hidden rounded-pill px-3.5 py-1.5 text-[13px] font-medium text-ink-2 transition-colors hover:bg-black/5 hover:text-ink sm:inline-block">
            返回万事屋
          </Link>
        }
        session={{
          name: user.name,
          role: user.role,
          isSuperAdmin: user.isSuperAdmin,
          levelName: user.levelName,
          levelSortOrder: user.levelSortOrder,
          levelIconUrl: user.levelIconUrl,
          balance: user.balance,
        }}
        onLogout={handleLogout}
      />

      <main className="mx-auto max-w-4xl px-4 py-6 sm:px-5">
        <h1 className="text-[24px] font-semibold tracking-tight">我的账户</h1>
        <p className="mt-1 text-[13px] text-ink-3">账号信息、等级与标签、余额与流水、订单与回收记录</p>
        <div className="card mb-4 mt-5 overflow-hidden p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-4">
            <div className="flex min-w-0 items-center gap-3 sm:flex-1 sm:gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-pill bg-accent/10">
                <Wallet className="h-5 w-5 text-accent" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-[17px] font-semibold">{user.name}</p>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[12.5px] text-ink-3">
                  {user.levelName && (
                    <LevelBadge name={user.levelName} sortOrder={user.levelSortOrder} iconUrl={user.levelIconUrl} size="xs" />
                  )}
                  {markup != null && <span className="whitespace-nowrap text-[11px] text-ink-3">市场 {formatDiscountFold(markup)}</span>}
                </p>
              </div>
            </div>
            <div className="flex items-end justify-between gap-3 border-t border-line-soft pt-3 sm:flex-col sm:items-end sm:gap-2 sm:border-0 sm:pt-0">
              <div className="text-left sm:text-right">
                <p className="whitespace-nowrap text-[12px] text-ink-3">储值余额（银币）</p>
                <p className={`num text-[22px] font-semibold sm:text-[24px] ${displayBalance < 0 ? "text-danger" : ""}`}>
                  {formatNumber(displayBalance)}
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">信用额度 {formatNumber(creditLimit)}（仅可用于消费）</p>
              </div>
              <button
                type="button"
                onClick={() => setTransferOpen((v) => !v)}
                className={`inline-flex shrink-0 items-center gap-1 rounded-pill border px-2.5 py-1 text-[12px] font-medium transition ${
                  transferOpen
                    ? "border-accent bg-accent/10 text-accent"
                    : "border-line-soft text-ink-2 hover:border-accent/40 hover:bg-accent/5 hover:text-accent"
                }`}
              >
                <SendHorizontal className="h-3.5 w-3.5" /> {transferOpen ? "收起转账" : "储值转账"}
              </button>
            </div>
          </div>
          {transferOpen && (
            <div className="mt-4 border-t border-line-soft pt-4">
              <TransferCard balance={displayBalance} onDone={handleTransferDone} />
            </div>
          )}
        </div>

        {/* 数据概览 */}
        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard
            icon={<Coins className="h-4 w-4" />}
            label="累计储值"
            value={formatNumber(overview?.totalRecharge ?? 0)}
          />
          <StatCard
            icon={<TrendingUp className="h-4 w-4" />}
            label="累计消费"
            value={formatNumber(overview?.totalConsume ?? 0)}
          />
          <StatCard
            icon={<ShoppingBag className="h-4 w-4" />}
            label="有效订单"
            value={`${overview?.orderCount ?? 0} 单`}
            sub={overview?.pendingOrderCount ? `${overview.pendingOrderCount} 单进行中` : undefined}
          />
          <StatCard
            icon={<CreditCard className="h-4 w-4" />}
            label="订单金额"
            value={formatNumber(overview?.orderTotal ?? 0)}
          />
        </div>

        <div className="account-tabs scroll-thin -mx-4 mb-5 flex gap-1 overflow-x-auto rounded-pill bg-black/[0.06] px-1 py-1 sm:mx-0 sm:w-auto sm:flex-wrap [&::-webkit-scrollbar]:hidden">
          {(
            [
              ["profile", "个人信息"],
              ["equip", "装备订单"],
              ["recycle", "材料回收"],
              ["txns", "储值流水"],
              ["promo", "邀请返利"],
              ["agreements", "我的协议"],
              ["tickets", "我的工单"],
              ["notifications", "消息通知"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id} onClick={() => switchTab(id)}
              className={`shrink-0 whitespace-nowrap rounded-pill px-4 py-1.5 text-[13px] font-medium transition-all ${
                tab === id ? "bg-white text-ink shadow-sm" : "text-ink-2"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "profile" && (
          <>
            <div className="flex flex-col items-start gap-5 lg:flex-row">
            {promotions.length > 0 && (
              <div className="card mb-0 w-full max-w-lg shrink-0 p-6">
                <p className="mb-4 flex items-center gap-2 text-[15px] font-semibold">
                  <TrendingUp className="h-4 w-4" /> 晋升方案
                </p>
                <p className="mb-4 text-[12px] leading-relaxed text-ink-3">
                  达成下列任一条件即可晋升对应会员等级，尊享更优惠的购买折扣。当前等级以高亮标识。
                </p>
                <div className="space-y-2.5">
                  {promotions.map((p) => {
                    const isCurrent = p.id === user.levelId;
                    const sort = p.sortOrder;
                    return (
                      <div
                        key={p.id}
                        className={`flex items-center justify-between gap-3 rounded-pill border px-4 py-2.5 transition-colors ${
                          isCurrent
                            ? "border-accent/40 bg-accent/8"
                            : "border-line-soft"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <LevelBadge name={p.name} sortOrder={sort} iconUrl={p.iconUrl} size="sm" />
                          <span className="truncate text-[13px] font-semibold">{p.name}</span>
                          {isCurrent && (
                            <span className="rounded-full bg-accent/12 px-2 py-0.5 text-[10px] font-semibold text-accent">
                              当前
                            </span>
                          )}
                        </div>
                        <div className="shrink-0 text-right text-[11px] leading-tight text-ink-3">
                          {p.isBase ? (
                            <p className="text-ink-2">新注册默认等级（基准档）</p>
                          ) : (
                            <>
                              <p>储值 ≥ {formatNumber(p.rechargeThreshold)}</p>
                              <p>或消费 ≥ {formatNumber(p.consumeThreshold)}</p>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <form onSubmit={saveProfile} className="card flex-1 space-y-4 p-6">
            <div>
              <p className="field-label mb-1.5">会员姓名</p>
              <input value={name} onChange={(e) => setName(e.target.value)} className="input" required />
            </div>
            <div>
              <p className="field-label mb-1.5">登录用户名（可留空，留空则用姓名登录）</p>
              <input value={loginName} onChange={(e) => setLoginName(e.target.value)} className="input" placeholder="自定义登录名" />
            </div>
            <div className="border-t border-line-soft pt-4">
              <p className="mb-3 flex items-center gap-1.5 text-[13px] font-semibold">
                <ShieldCheck className="h-4 w-4" /> 修改密码
              </p>
              <div className="space-y-3">
                <PasswordInput
                  value={oldPwd}
                  onChange={(e) => setOldPwd(e.target.value)}
                  inputClassName="input"
                  placeholder="当前密码（改密码时必填）"
                  autoComplete="current-password"
                />
                <PasswordInput
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  inputClassName="input"
                  placeholder="新密码（至少 6 位）"
                  autoComplete="new-password"
                  minLength={6}
                />
                <PasswordInput
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  inputClassName="input"
                  placeholder="确认新密码（需与上方一致）"
                  autoComplete="new-password"
                />
              </div>
            </div>
            {msg && (
              <p className={`flex items-center gap-1 text-[12.5px] ${msg.kind === "ok" ? "text-success" : "text-danger"}`}>
                {msg.kind === "ok" ? <CheckCircle2 className="h-4 w-4" /> : null}
                {msg.text}
              </p>
            )}
            <button type="submit" disabled={saving} className="btn-primary disabled:opacity-60">
              {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />}
              保存
            </button>
          </form>
            </div>
          </>
        )}

        {tab === "promo" && (
          promo?.promoCode ? (
            <PromoCard promo={promo} />
          ) : (
            <p className="card p-8 text-center text-[13px] text-ink-3">
              {loadingData ? "加载中…" : "推广码生成中，请稍后刷新重试"}
            </p>
          )
        )}

        {tab === "equip" && (
          <div>
            <StatusFilterBar value={orderFilter} onChange={setOrderFilter} options={ORDER_FILTERS} />
            <div className="card p-2">
              {loadingData ? (
                <p className="p-8 text-center text-[13px] text-ink-3">加载中…</p>
              ) : orders.length === 0 ? (
                <p className="p-8 text-center text-[13px] text-ink-3">暂无装备订单记录</p>
              ) : orders.filter((o) => !orderFilter || o.status === orderFilter).length === 0 ? (
                <p className="p-8 text-center text-[13px] text-ink-3">该状态下暂无装备订单</p>
              ) : (
                orders
                  .filter((o) => !orderFilter || o.status === orderFilter)
                  .map((o) => (
                <div key={o.id} className="border-b border-line-soft last:border-0">
                  <button
                    type="button"
                    onClick={() => setOpenOrder(openOrder === o.id ? null : o.id)}
                    className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-black/[0.02]"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="num text-[13.5px] font-medium">{o.orderNo}</p>
                        <span className={`rounded-pill px-2 py-0.5 text-[11px] ${ORDER_STATUS[o.status]?.cls ?? ""}`}>
                          {ORDER_STATUS[o.status]?.label ?? o.status}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12px] text-ink-3">
                        {new Date(o.createdAt).toLocaleString("zh-CN")} ·{" "}
                        {o.paymentMethod === "balance" ? "会员储值" : "游戏内银币"}
                        {o.levelName ? ` · ${o.levelName}价` : ""}
                      </p>
                    </div>
                    <span className="num text-[15px] font-semibold text-accent">{formatNumber(o.totalPrice)}</span>
                  </button>
                  <div className="flex items-center justify-end gap-2 px-4 pb-2">
                    <button
                      type="button"
                      onClick={() => reorder(o)}
                      className="rounded-pill bg-accent/10 px-3 py-1 text-[12px] font-medium text-accent transition hover:bg-accent/20"
                    >
                      再来一单
                    </button>
                    {o.status === "pending" && (
                      <button
                        type="button"
                        onClick={() => void cancelOrder(o)}
                        disabled={reorderBusy === o.id}
                        className="rounded-pill px-3 py-1 text-[12px] font-medium text-danger/80 transition hover:bg-danger/10 hover:text-danger disabled:opacity-50"
                      >
                        {reorderBusy === o.id ? "取消中…" : "取消订单"}
                      </button>
                    )}
                  </div>
                  {openOrder === o.id && (
                    <div className="space-y-1 bg-black/[0.02] px-4 py-3 text-[13px]">
                      {o.items.map((it, i) => (
                        <div key={i} className="flex justify-between">
                          <span
                            className={`text-ink-2 ${
                              it.status === "cancelled" ? "text-ink-3 line-through" : ""
                            }`}
                          >
                            {it.equipmentName} · {it.level} × {it.quantity}
                          </span>
                          <span className="flex items-center gap-2">
                            <span className="num">{formatNumber(it.priceTotal)}</span>
                            {it.status === "cancelled" && (
                              <span className="rounded-pill bg-danger/10 px-1.5 py-0.5 text-[10.5px] text-danger">
                                {it.refunded ? "已退款" : "已取消"}
                              </span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
            </div>
          </div>
        )}

        {tab === "recycle" && (
          <div>
            <p className="mb-2 px-1 text-[13px] font-medium text-ink-2">材料回收单</p>
            <StatusFilterBar value={recFilter} onChange={setRecFilter} options={REC_FILTERS} />
            <div className="card p-2">
              {loadingData ? (
                <p className="p-8 text-center text-[13px] text-ink-3">加载中…</p>
              ) : recOrders.length === 0 ? (
                <p className="p-8 text-center text-[13px] text-ink-3">暂无材料回收单</p>
              ) : recOrders.filter((o) => !recFilter || o.status === recFilter).length === 0 ? (
                <p className="p-8 text-center text-[13px] text-ink-3">该状态下暂无材料回收单</p>
              ) : (
                recOrders
                  .filter((o) => !recFilter || o.status === recFilter)
                  .map((o) => (
                  <div key={o.id} className="border-b border-line-soft last:border-0">
                    <button
                      type="button"
                      onClick={() => setOpenRec(openRec === o.id ? null : o.id)}
                      className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-black/[0.02]"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="num text-[13.5px] font-medium">{o.order_no}</p>
                          <span className={`rounded-pill px-2 py-0.5 text-[11px] ${REC_STATUS[o.status]?.cls ?? ""}`}>
                            {REC_STATUS[o.status]?.label ?? o.status}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[12px] text-ink-3">
                          {new Date(o.created_at).toLocaleString("zh-CN")} ·{" "}
                          {REC_PAYOUT_LABEL[o.payout_method] ?? o.payout_method}
                          {o.delivery_place ? ` · ${o.delivery_place}` : ""}
                        </p>
                      </div>
                      <span className="num text-[15px] font-semibold text-accent">{formatNumber(o.total)}</span>
                    </button>
                    {openRec === o.id && (
                      <div className="space-y-1 bg-black/[0.02] px-4 py-3 text-[13px]">
                        {o.lines.map((l, i) => {
                          const editable = o.status === "pending";
                          const key = `${o.id}:${l.material}:${l.tier}`;
                          return (
                            <div key={i} className="flex items-center justify-between gap-3 text-ink-2">
                              <span className="flex-1">
                                {l.material} · {l.tier}
                              </span>
                              {editable ? (
                                <>
                                  <span className="text-ink-3">×</span>
                                  <input
                                    type="number"
                                    min={0}
                                    step={1}
                                    defaultValue={l.quantity}
                                    onChange={(e) => setRecEdit((p) => ({ ...p, [key]: e.target.value }))}
                                    className="input w-24 px-2 py-1 text-right num"
                                  />
                                  <span className="num w-24 text-right">{formatNumber(l.subtotal)}</span>
                                </>
                              ) : (
                                <>
                                  <span>× {formatNumber(l.quantity)}</span>
                                  <span className="num w-24 text-right">{formatNumber(l.subtotal)}</span>
                                </>
                              )}
                            </div>
                          );
                        })}
                        {o.delivery_time && <p className="pt-1 text-[12px] text-ink-3">可交付时间：{o.delivery_time}</p>}
                        {o.status !== "pending" && o.operator_name ? (
                          <p className="text-[12px] text-ink-3">
                            审批人：<b className="text-ink-2">{o.operator_name}</b>
                            {o.status === "cancelled" ? "（执行取消）" : ""}
                          </p>
                        ) : null}
                        {o.note && <p className="text-[12px] text-ink-3">备注：{o.note}</p>}
                        {o.status === "cancelled" && o.cancel_reason && (
                          <p className="text-[12px] text-danger">取消原因：{o.cancel_reason}</p>
                        )}
                        {o.status === "cancelled" && (
                          <div className="flex justify-end pt-1">
                            <button
                              type="button"
                              disabled={recBusy === o.id}
                              onClick={() => deleteRecOrder(o)}
                              className="rounded-pill border border-danger/30 px-4 py-1.5 text-[12.5px] font-medium text-danger transition hover:bg-danger/10 disabled:opacity-50"
                            >
                              {recBusy === o.id ? "删除中…" : "删除订单"}
                            </button>
                          </div>
                        )}
                        {o.status === "pending" && (
                          <div className="space-y-2 pt-2">
                            <input
                              type="text"
                              placeholder="取消原因（可选）"
                              defaultValue={o.cancel_reason ?? ""}
                              onChange={(e) => setRecCancel((p) => ({ ...p, [o.id]: e.target.value }))}
                              className="input w-full px-3 py-1.5 text-[12.5px]"
                            />
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={recBusy === o.id}
                                onClick={() => saveRecLines(o)}
                                className="rounded-pill bg-accent px-4 py-1.5 text-[12.5px] font-medium text-white transition hover:brightness-110 disabled:opacity-50"
                              >
                                {recBusy === o.id ? "保存中…" : "保存修改"}
                              </button>
                              <button
                                type="button"
                                disabled={recBusy === o.id}
                                onClick={() => cancelRecOrder(o)}
                                className="rounded-pill bg-danger/10 px-4 py-1.5 text-[12.5px] font-medium text-danger transition hover:bg-danger/20 disabled:opacity-50"
                              >
                                取消订单
                              </button>
                              <button
                                type="button"
                                disabled={recBusy === o.id}
                                onClick={() => deleteRecOrder(o)}
                                className="rounded-pill border border-danger/30 px-4 py-1.5 text-[12.5px] font-medium text-danger transition hover:bg-danger/10 disabled:opacity-50"
                              >
                                删除订单
                              </button>
                              <span className="self-center text-[11.5px] text-ink-3">仅待确认订单可修改/取消；待确认与已取消可删除</span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "agreements" && <AgreementsSection />}

        {tab === "tickets" && <TicketsSection />}

        {tab === "notifications" && <NotificationsSection />}

        {tab === "txns" && (
          <div className="card p-2">
            {loadingData ? (
              <p className="p-8 text-center text-[13px] text-ink-3">加载中…</p>
            ) : txns.length === 0 ? (
              <p className="p-8 text-center text-[13px] text-ink-3">暂无储值流水</p>
            ) : (
              <>
                <p className="px-4 pb-1 pt-2 text-[12px] text-ink-3">点击任一流水行可展开查看完整说明</p>
                <div className="divide-y divide-line-soft md:hidden" data-testid="ledger-cards">
                  {txns.map(t => {
                    const opened=openTxn===t.id
                    return <button key={t.id} type="button" aria-expanded={opened} onClick={()=>setOpenTxn(opened ? null : t.id)}
                      className="block w-full min-w-0 space-y-1 px-3 py-3 text-left text-[13px] [overflow-wrap:anywhere]">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                        <span className="font-medium">{TXN_LABEL[t.type] ?? t.type}</span>
                        <strong className={'num text-[15px] '+(t.amount>=0?'text-success':'text-danger')}>{t.amount>=0?'+':'−'}{formatNumber(Math.abs(t.amount))}</strong>
                      </span>
                      <span className="flex flex-wrap justify-between gap-x-2 text-[12px] text-ink-2">
                        <span>{new Date(t.createdAt).toLocaleDateString('zh-CN')}</span>
                        <span className="num">余额 {formatNumber(t.balanceAfter)}</span>
                      </span>
                      <span className="flex gap-1 text-[12px] text-ink-3">
                        <span className={opened?'whitespace-pre-wrap':'min-w-0 truncate'}>{t.remark || '—'}</span>
                        <span className="ml-auto shrink-0 text-accent">{opened?'收起':'详情'}</span>
                      </span>
                      {opened&&<span className="block text-[12px] text-ink-2">{new Date(t.createdAt).toLocaleTimeString('zh-CN',{hour12:false})} · {t.operatorName ?? '本人操作'}</span>}
                    </button>
                  })}
                </div>
                <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="text-left text-[12px] text-ink-3">
                      <th className="px-4 py-2 font-normal">时间</th>
                      <th className="px-4 py-2 font-normal">类型</th>
                      <th className="px-4 py-2 font-normal">说明</th>
                      <th className="px-4 py-2 text-right font-normal">变动</th>
                      <th className="px-4 py-2 text-right font-normal">余额</th>
                    </tr>
                  </thead>
                  <tbody>
                    {txns.map((t) => {
                      const opened = openTxn === t.id;
                      return (
                        <Fragment key={t.id}>
                          <tr
                            className={`cursor-pointer border-t border-line-soft transition-colors hover:bg-black/[0.03] ${opened ? "bg-black/[0.03]" : ""}`}
                            onClick={() => setOpenTxn(opened ? null : t.id)}
                          >
                            <td className="whitespace-nowrap px-4 py-2 text-ink-3">
                              {new Date(t.createdAt).toLocaleDateString("zh-CN")}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2">{TXN_LABEL[t.type] ?? t.type}</td>
                            <td className="max-w-[220px] truncate px-4 py-2 text-ink-3">{t.remark ?? "—"}</td>
                            <td className={`num whitespace-nowrap px-4 py-2 text-right font-medium ${t.amount >= 0 ? "text-success" : "text-danger"}`}>
                              {t.amount >= 0 ? "+" : "−"}
                              {formatNumber(Math.abs(t.amount))}
                            </td>
                            <td className={`num whitespace-nowrap px-4 py-2 text-right ${t.balanceAfter < 0 ? "text-danger" : ""}`}>
                              {formatNumber(t.balanceAfter)}
                            </td>
                          </tr>
                          {opened && (
                            <tr className="border-t border-line-soft bg-black/[0.03]">
                              <td colSpan={5} className="px-4 pb-3 pt-1">
                                <dl className="grid gap-1.5 py-1 text-[12.5px]">
                                  <div className="flex gap-2">
                                    <dt className="w-14 shrink-0 text-ink-3">详细说明</dt>
                                    <dd className="min-w-0 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{t.remark ?? "—"}</dd>
                                  </div>
                                  <div className="flex gap-2">
                                    <dt className="w-14 shrink-0 text-ink-3">发生时间</dt>
                                    <dd className="text-ink">{new Date(t.createdAt).toLocaleString("zh-CN", { hour12: false })}</dd>
                                  </div>
                                  <div className="flex gap-2">
                                    <dt className="w-14 shrink-0 text-ink-3">操作来源</dt>
                                    <dd className="text-ink">{t.operatorName ?? "本人操作"}</dd>
                                  </div>
                                </dl>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table></div>
              </>
            )}
          </div>
        )}
      </main>
      <FloatingAd />
    </div>
    </AdPageProvider>
  );
}

function StatCard({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="card p-4">
      <div className="flex items-center gap-1.5 text-[12px] text-ink-3">
        <span className="text-accent">{icon}</span>
        {label}
      </div>
      <p className="num mt-1.5 [overflow-wrap:anywhere] text-[clamp(14px,4vw,18px)] font-semibold leading-tight">{value}</p>
      {sub && <p className="mt-0.5 text-[11px] text-warning">{sub}</p>}
    </div>
  );
}

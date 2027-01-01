"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Trash2, ShoppingCart, User, Wallet, CheckCircle2, AlertTriangle, Coins, Search, Package, LogIn, Save } from "lucide-react";
import { formatNumber } from "@/lib/format";
import type { CartItem, PaymentMethod, QuoteLine } from "@/lib/calc/cart";
import { fetchQuotes } from "@/lib/quote-client";
import type { SessionUser } from "@/lib/session-client";
import { CartAdSlot } from "@/components/ads/ad-slot";
import { LevelBadge } from "@/components/shared/level-badge";
import { centerNotify } from "@/components/notify/center-notify";
import { confirmDialog } from "@/components/ui/confirm-dialog";
import { LOADOUT_SLOTS, LOADOUT_TAGS, slotMatchesEquipment, type LoadoutSlotKey, type LoadoutSlots, type LoadoutTag } from "@/lib/loadout-shared";

interface Props {
  cart: CartItem[];
  setCart: React.Dispatch<React.SetStateAction<CartItem[]>>;
  session: SessionUser | null;
  onSessionChange: () => Promise<void> | void;
  onGoAi: () => void;
  onContinue: () => void;
  onGoLoadout: () => void;
  onToast: (msg: string) => void;
  onRequireAuth: (mode: "login" | "register") => void;
}

interface MemberHit {
  id: number;
  name: string;
  balance: number;
  levelId?: number | null;
  levelName?: string | null;
  markup?: number | null;
  creditLimit?: number | null;
}

interface OrderResult {
  orderNo: string;
  totalPrice: number;
  totalCost?: number;
  paymentMethod: PaymentMethod;
  balanceAfter?: number | null;
  levelName?: string | null;
}

export function CartPanel({ cart, setCart, session, onSessionChange, onGoAi, onContinue, onGoLoadout, onToast, onRequireAuth }: Props) {
  const isAdmin = session?.role === "admin";
  // 成本可见：管理员或制造联盟等级（等级名含「制造」）
  const canSeeCost = isAdmin || Boolean(session?.levelName?.includes("制造"));
  const isMember = session?.role === "member";

  const [buyerName, setBuyerName] = useState("");
  const [member, setMember] = useState<MemberHit | null>(null);
  const [searching, setSearching] = useState(false);
  const [payment, setPayment] = useState<PaymentMethod>("silver");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OrderResult | null>(null);

  // 储值结算优先：匹配到会员（含本人会话/代客选人）时默认选中会员储值，未匹配回退游戏内银币
  const memberId = member?.id ?? null;
  useEffect(() => {
    setPayment(memberId !== null ? "balance" : "silver");
  }, [memberId]);

  // ---- B2 打造申请反向保存为配装方案 ----
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveTag, setSaveTag] = useState<LoadoutTag>("其他");
  const [savePublic, setSavePublic] = useState(false);
  const [saving, setSaving] = useState(false);

  const quoteSeq = useRef(0);
  const requestId = useRef("");
  const [revision, setRevision] = useState(0);
  // 购物篮各行的最新报价（按当前买家等级重算）
  const [lines, setLines] = useState<Record<string, QuoteLine>>({});

  const pricedItems = useMemo(
    () => cart.map((it) => ({ key: it.key, line: lines[it.key] ?? it.line })),
    [cart, lines],
  );

  const totals = useMemo(() => {
    let price = 0;
    let market = 0;
    let cost = 0;
    for (const { line } of pricedItems) {
      if (!line) continue;
      price += line.priceTotal;
      market += line.marketPriceTotal;
      cost += line.costTotal ?? 0;
    }
    return {
      price: round2(price),
      market: round2(market),
      cost: round2(cost),
      saved: round2(market - price),
    };
  }, [pricedItems]);

  // 管理员可代他：开启后输入会员姓名直接扣款；其余场景默认为本人
  const [delegate, setDelegate] = useState(false);

  // 登录用户（会员或管理员）：买家默认即本人；会员固定本人
  useEffect(() => {
    if (session) {
      setBuyerName(session.name);
      setMember({
        id: session.id,
        name: session.name,
        balance: session.balance ?? 0,
        levelId: session.levelId,
        levelName: session.levelName,
        creditLimit: session.creditLimit ?? 0,
      });
      setDelegate(false);
    } else {
      setMember(null);
      setBuyerName("");
    }
  }, [session]);

  // 会员名防抖识别（仅管理员代客场景）
  const selfHeld = !!session && !delegate;
  useEffect(() => {
    if (selfHeld) return;
    const q = buyerName.trim();
    if (!q) {
      setMember(null);
      return;
    }
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/members?name=${encodeURIComponent(q)}`, { signal: ctrl.signal });
        const json = (await res.json()) as { data?: MemberHit[] };
        setMember(json.data?.[0] ?? null);
      } catch {
        /* aborted */
      } finally {
        if (!ctrl.signal.aborted) setSearching(false);
      }
    }, 300);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [buyerName, selfHeld]);

  // 购物篮或买家等级变化 → 重新报价
  useEffect(() => {
    if (cart.length === 0) {
      setLines({});
      return;
    }
    const seq = ++quoteSeq.current;
    setLines({});
    requestId.current = "";
    const t = setTimeout(async () => {
      try {
        const data = await fetchQuotes(
          cart.map((it) => ({ equipmentId: it.equipmentId, level: it.level, quantity: it.quantity })),
          member?.levelId ?? null,
        );
        if (seq !== quoteSeq.current) return;
        const map: Record<string, QuoteLine> = {};
        cart.forEach((it, i) => {
          map[it.key] = data.lines[i];
        });
        setLines(map);
      } catch {
        if (seq === quoteSeq.current) setError("报价刷新失败，请重试");
      }
    }, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, member?.levelId, revision]);

  const balance = member?.balance ?? null;
  const creditLimit = member?.creditLimit ?? 0;
  const balanceAfter = balance === null ? null : round2(balance - totals.price);
  const overCredit = payment === "balance" && balanceAfter !== null && balanceAfter < -creditLimit;

  function updateQty(key: string, qty: number) {
    setCart((prev) =>
      prev
        .map((it) => (it.key === key ? { ...it, quantity: Math.max(1, qty) } : it))
        .filter((it) => it.quantity > 0),
    );
  }
  function remove(key: string) {
    setCart((prev) => prev.filter((it) => it.key !== key));
  }
  function clearAll() {
    setCart([]);
    setResult(null);
  }

  // ---- B2 打造申请反向保存：按装备品类反推槽位（武器→weapon、副手→offhand、帽子→head、防具→armor、鞋子→shoes；其它品类暂不入方案） ----
  function cartToSlots(): { slots: LoadoutSlots; skipped: number } {
    const slots: LoadoutSlots = {};
    let skipped = 0;
    for (const it of cart) {
      const slot = LOADOUT_SLOTS.map((s) => s.key as LoadoutSlotKey).find((k) =>
        slotMatchesEquipment(k, { category: it.category, part: it.part, name: it.equipmentName }),
      );
      if (!slot) {
        skipped += 1;
        continue;
      }
      // 同槽多件只保留第一件（方案槽位天然单件，档位取该行档位）
      if (!slots[slot]) slots[slot] = { id: it.equipmentId, level: it.level };
    }
    return { slots, skipped };
  }

  function openSaveModal() {
    if (!session) {
      onRequireAuth("login");
      onToast("请先登录后再保存配装方案");
      return;
    }
    if (cart.length === 0) return;
    const { slots } = cartToSlots();
    if (Object.keys(slots).length === 0) {
      onToast("打造申请中的装备暂不对应装备栏槽位（仅武器/头/甲/鞋/副手可保存为方案）");
      return;
    }
    setSaveName("");
    setSaveTag("其他");
    setSavePublic(false);
    setSaveOpen(true);
  }

  async function saveAsLoadout() {
    const name = saveName.trim();
    if (!name) {
      onToast("请填写方案名称");
      return;
    }
    setSaving(true);
    try {
      const { slots, skipped } = cartToSlots();
      const res = await fetch("/api/loadouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, tag: saveTag, description: "", isPublic: savePublic, slots }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        onToast(json.error ?? "保存失败");
        return;
      }
      setSaveOpen(false);
      onToast(skipped > 0 ? `已保存方案（${skipped} 件非装备栏物品未包含）` : "已保存为配装方案");
      onGoLoadout();
    } catch {
      onToast("保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  }

  async function doSubmit() {
    // 防重入：上一笔未返回前直接忽略，避免双击/网络重试产生重复订单
    if (submitting) return;
    // 仅已注册用户（登录态）可下单：未登录先引导登录/注册
    if (!session) {
      onRequireAuth("login");
      centerNotify({ type: "warn", title: "请先登录", message: "仅已注册用户可以下单结算，请先登录或注册会员账号。" });
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (cart.some(it => !lines[it.key] || lines[it.key].quantity !== it.quantity)) {
        setError("报价尚未就绪，正在重新核价，请核对后再结算");
        setRevision(n => n + 1);
        return;
      }
      if (!requestId.current) requestId.current = crypto.randomUUID();
      // 存在材料市价未维护的装备 → 不可下单，需删除
      if (cart.some((it) => lines[it.key]?.notReady)) {
        setError("存在装备的材料、神器或配方待询价，无法下单，请在打造申请中删除后再结算。");
        centerNotify({ type: "err", title: "无法下单", message: "存在装备的材料、神器或配方待询价，请在打造申请中删除后再结算。" });
        setSubmitting(false);
        return;
      }
      // 档位不在销售范围（采集非 .0 / 普通 .0）→ 不可下单，需改档或删除
      const blockedLine = cart.map((it) => lines[it.key]).find((l) => l?.saleBlocked);
      if (blockedLine) {
        setError(blockedLine.saleBlockReason ?? "存在不在销售档位的装备，请修改档位或从打造申请中删除后再结算。");
        centerNotify({ type: "err", title: "无法下单", message: blockedLine.saleBlockReason ?? "存在不在销售档位的装备，请修改档位或从打造申请中删除后再结算。" });
        setSubmitting(false);
        return;
      }
      const submitOrders = (confirmShortage?: boolean) =>
        fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            buyerName: buyerName.trim(),
            memberId: member?.id ?? null,
            requestId: requestId.current,
            paymentMethod: payment,
            source: "manual",
            items: cart.map((it) => ({
              expectedPrice: lines[it.key].priceTotal,
              equipmentId: it.equipmentId,
              level: it.level,
              quantity: it.quantity,
            })),
            ...(confirmShortage ? { confirmShortage: true } : {}),
          }),
        });

      let res = await submitOrders();
      let json = (await res.json()) as {
        data?: OrderResult;
        error?: string;
        needConfirm?: boolean;
        review?:boolean;
        reprice?: boolean;
        insufficient?: { material: string; tier: string; required: number; stock: number }[];
      };
      // 材料库存不足（软约束）：弹窗确认「交付会略慢」后可继续下单
      if (res.status === 409 && json.needConfirm) {
        const gaps = (json.insufficient ?? [])
          .slice(0, 6)
          .map((g) => `${g.tier} ${g.material}：需 ${g.required} · 库存 ${g.stock}`)
          .join("；");
        const more = (json.insufficient?.length ?? 0) > 6 ? ` 等 ${json.insufficient?.length} 项` : "";
        const ok = await confirmDialog({
          title: "确认供货时间",
          description: `${json.review?"此单需店主核实现货或外购，":"需补充材料，"}交期可能延长。接受等待后再提交。${gaps ? `\n\n缺口：${gaps}${more}` : ""}`,
          actionText: "继续下单",
        });
        if (!ok) {
          setSubmitting(false);
          return;
        }
        res = await submitOrders(true);
        json = (await res.json()) as { data?: OrderResult; error?: string };
      }
      if (json.reprice) setRevision(n => n + 1);
      if (!res.ok || !json.data) {
        const msg = res.status === 401 ? "请先登录后再结算" : res.status === 403 ? (json.error ?? "没有结算权限") : (json.error ?? "下单失败");
        setError(msg);
        centerNotify({ type: "err", title: "下单失败", message: msg });
        return;
      }
      setResult(json.data);
      setCart([]);
      centerNotify({
        type: "ok",
        title: "下单成功",
        duration: 0,
        message: (
          <>
            结算完成！订单已记录，可在个人中心查看。
            <br />
            您的下单信息已提醒交付人员
            <br />
            或在失序之地游戏内联系铁铁。
            <br />
            也可进入KOOK频道（
            <a
              href="https://kook.vip/EV07L8"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-accent underline underline-offset-2 transition hover:opacity-80"
            >
              https://kook.vip/EV07L8
            </a>
            ）联系在线管理，谢谢支持～
          </>
        ),
      });
      await onSessionChange();
    } catch {
      setError("网络错误，请重试");
      centerNotify({ type: "err", title: "下单失败", message: "网络错误，请重试。" });
    } finally {
      setSubmitting(false);
    }
  }

  function submitClick() {
    if (!session) {
      onRequireAuth("login");
      return;
    }
    if (!buyerName.trim()) {
      setError("请填写申请人 / 会员姓名");
      return;
    }
    if (payment === "balance") {
      if (!member) {
        setError("未匹配到会员，无法使用储值结算（可改用游戏内银币结算）");
        return;
      }
      if (overCredit) {
        setError(
          `超出该会员等级欠款额度：结算后欠款 ${formatNumber(balanceAfter!)}，允许欠款 ${formatNumber(-creditLimit)} 银币`,
        );
        return;
      }
    }
    void doSubmit();
  }

  if (cart.length === 0 && !result) {
    return (
      <div className="mx-auto max-w-md rounded-card border border-dashed border-line bg-white/70 p-12 text-center">
        <ShoppingCart className="mx-auto h-9 w-9 text-ink-3" strokeWidth={1.5} />
        <p className="mt-4 text-[15px] font-semibold">打造申请还是空的</p>
        <p className="mt-1 text-[13px] text-ink-3">在「单件计算」里挑选装备加入，或用「AI 录单」粘贴口语化需求；也可以直接使用其他会员分享的配装方案。</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={onContinue} className="btn-primary">
            去选装备
          </button>
          <button type="button" onClick={onGoAi} className="btn-secondary">
            AI 录单
          </button>
          <button type="button" onClick={onGoLoadout} className="btn-secondary">
            配装方案广场
          </button>
        </div>
      </div>
    );
  }

  if (result) {
    return (
      <div className="mx-auto max-w-md rounded-card border border-line-soft bg-white p-8 text-center shadow-card">
        <CheckCircle2 className="mx-auto h-12 w-12 text-success" strokeWidth={1.5} />
        <p className="mt-4 text-[17px] font-semibold">订单已创建</p>
        <p className="num mt-1 text-[13px] text-ink-3">订单号 {result.orderNo}</p>
        <div className="mt-5 rounded-control bg-black/[0.03] px-4 py-3 text-[14px]">
          {result.levelName && (
            <div className="flex justify-between py-0.5">
              <span className="text-ink-2">结算等级</span>
              <span className="font-medium">{result.levelName}</span>
            </div>
          )}
          <div className="flex justify-between py-0.5">
            <span className="text-ink-2">结算方式</span>
            <span className="font-medium">{result.paymentMethod === "balance" ? "会员储值" : "游戏内银币"}</span>
          </div>
          <div className="flex justify-between py-0.5">
            <span className="text-ink-2">应收合计</span>
            <span className="num text-[16px] font-semibold text-accent">{formatNumber(result.totalPrice)}</span>
          </div>
          {result.paymentMethod === "balance" && typeof result.balanceAfter === "number" && (
            <div className="flex justify-between py-0.5">
              <span className="text-ink-2">扣费后余额</span>
              <span className={`num font-medium ${result.balanceAfter < 0 ? "text-danger" : ""}`}>
                {formatNumber(result.balanceAfter)}
              </span>
            </div>
          )}
        </div>
        {result.paymentMethod === "balance" && (
          <p className="mt-3 text-[12.5px] text-success">已从会员余额自动扣除</p>
        )}
        <button type="button" onClick={() => setResult(null)} className="btn-primary mt-6 w-full">
          继续开单
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
      <section className="space-y-3">
        <CartAdSlot />
        <div className="card p-2">
          {cart.map((it) => {
            const line = lines[it.key] ?? it.line;
            return (
              <div
                key={it.key}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-control px-3 py-3 hover:bg-black/[0.02]"
              >
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-black/[0.03]">
                  {line?.equipment?.image_url ? (
                    <img src={line.equipment.image_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-ink-3/50">
                      <Package className="h-5 w-5" strokeWidth={1.5} />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14.5px] font-medium">
                    {it.equipmentName}
                    <span className="ml-2 rounded-pill bg-black/5 px-2 py-0.5 text-[11px] font-normal text-ink-2">
                      {it.level}
                    </span>
                    {line?.levelName && (
                      <span className="ml-1.5 rounded-pill bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                        {line.levelName}价
                      </span>
                    )}
                  </p>
                  {line?.notReady && (
                    <p className="mt-0.5 text-[12px] font-medium text-danger">
                      材料价格待确认，请联系管理员询价或移除此项
                    </p>
                  )}
                  {line?.saleBlocked && (
                    <p className="mt-0.5 text-[12px] font-medium text-warning">
                      {line.saleBlockReason ?? "该档位不在销售范围，请改档或删除"}
                    </p>
                  )}
                  {line && !line.notReady && !line.saleBlocked && (
                    <p className="mt-0.5 text-[12px] text-ink-3">
                      会员价 {formatNumber(line.pricePerUnit)} / 件
                      {line.discountRate != null && line.discountRate < 1 && (
                        <span className="text-positive">
                          {" "}
                          · 市场参考价 {formatNumber(line.marketPricePerUnit)}（{(line.discountRate * 10).toFixed(1)} 折）
                        </span>
                      )}
                    </p>
                  )}
                </div>
                <div className="cart-quantity flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="减少"
                    onClick={() => updateQty(it.key, it.quantity - 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-control bg-black/5 text-[15px] hover:bg-black/10"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    min={1}
                    aria-label="申请数量"
                    value={it.quantity}
                    onChange={(e) => updateQty(it.key, Math.max(1, Math.floor(Number(e.target.value)) || 1))}
                    className="h-8 w-16 rounded-control border border-line bg-white text-center text-[14px] tabular-nums outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    aria-label="增加"
                    onClick={() => updateQty(it.key, it.quantity + 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-control bg-black/5 text-[15px] hover:bg-black/10"
                  >
                    +
                  </button>
                  <span className="num w-24 text-right text-[14px] font-semibold">
                    {line?.notReady ? "待询价" : line ? formatNumber(line.priceTotal) : "—"}
                  </span>
                  <button
                    type="button"
                    aria-label="移除"
                    onClick={() => remove(it.key)}
                    className="ml-1 flex h-8 w-8 items-center justify-center rounded-control text-danger/70 hover:bg-danger/10 hover:text-danger"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex items-center justify-end gap-4">
          <button type="button" onClick={openSaveModal} className="flex items-center gap-1.5 text-[12.5px] text-ink-2 hover:text-accent">
            <Save className="h-3.5 w-3.5" /> 保存为配装方案
          </button>
          <button type="button" onClick={clearAll} className="text-[12.5px] text-ink-3 hover:text-danger">
            清空打造申请
          </button>
        </div>
      </section>

      <aside className="card space-y-4 p-5 lg:sticky lg:top-20">
        <div>
          <p className="field-label mb-2 flex items-center gap-1.5">
            <User className="h-3.5 w-3.5" /> 申请人 / 会员
          </p>
          {!session ? (
            <div className="rounded-control bg-black/[0.04] px-3 py-2.5">
              <p className="text-[12.5px] text-ink-3">请先登录/注册，结算将使用你的会员账号。</p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => onRequireAuth("login")} className="btn-primary flex-1 py-1.5 text-[12.5px]">
                  <LogIn className="mr-1 h-3.5 w-3.5" /> 登录
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = window.location.pathname + window.location.search;
                    window.location.assign(`/login?mode=register&next=${encodeURIComponent(next)}`);
                  }}
                  className="btn-secondary flex-1 py-1.5 text-[12.5px]"
                >
                  注册
                </button>
              </div>
            </div>
          ) : selfHeld ? (
            <div className="rounded-control bg-black/[0.04] px-3 py-2.5 text-[14px]">
              <span className="font-medium">{session.name}</span>
              {session.levelName && (
                <span className="ml-2 inline-flex align-middle">
                  <LevelBadge name={session.levelName} sortOrder={session.levelSortOrder} iconUrl={session.levelIconUrl} size="xs" />
                </span>
              )}
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setDelegate(true);
                    setBuyerName("");
                    setMember(null);
                  }}
                  className="ml-2 text-[11.5px] font-medium text-accent hover:underline"
                >
                  代他人下单
                </button>
              )}
            </div>
          ) : (
            <div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setDelegate(false);
                    if (session) {
                      setBuyerName(session.name);
                      setMember({
                        id: session.id,
                        name: session.name,
                        balance: session.balance ?? 0,
                        levelId: session.levelId,
                        levelName: session.levelName,
                        creditLimit: session.creditLimit ?? 0,
                      });
                    }
                  }}
                  className="mb-2 text-[11.5px] font-medium text-ink-3 hover:text-accent"
                >
                  ← 返回本人结算
                </button>
              )}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
                <input
                  value={buyerName}
                  onChange={(e) => setBuyerName(e.target.value)}
                  placeholder="输入会员姓名，将按该会员等级扣款"
                  className="input pl-9"
                />
              </div>
            </div>
          )}
          {!selfHeld && buyerName.trim() && (
            member ? (
              <div className="mt-2 rounded-control bg-success/[0.08] px-3 py-2 text-[12.5px]">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-success">会员「{member.name}」</span>
                  {member.levelName && <span className="text-[11px] text-accent">{member.levelName}</span>}
                </div>
                <p className={`mt-0.5 num ${member.balance < 0 ? "text-danger" : "text-ink-2"}`}>
                  储值余额 {formatNumber(member.balance)} 银币
                  {creditLimit > 0 && <span className="text-ink-3"> · 可欠 {formatNumber(creditLimit)}</span>}
                </p>
              </div>
            ) : (
              <p className="mt-1.5 flex items-center gap-1 text-[12.5px] text-ink-3">
                {searching ? "识别中…" : "未匹配到会员，将按市场散客价结算（仅支持游戏内银币）"}
              </p>
            )
          )}
        </div>

        <div>
          <p className="field-label mb-2">结算方式</p>
          <div className="grid grid-cols-2 gap-1 rounded-pill bg-black/[0.06] p-1">
            <button
              type="button"
              onClick={() => setPayment("balance")}
              disabled={!member}
              className={`flex items-center justify-center gap-1.5 rounded-pill px-2 py-2 text-[12.5px] font-medium transition-all disabled:opacity-40 ${
                payment === "balance" ? "bg-white text-ink shadow-sm" : "text-ink-2"
              }`}
            >
              <Wallet className="h-3.5 w-3.5" /> 会员储值
            </button>
            <button
              type="button"
              onClick={() => setPayment("silver")}
              className={`flex items-center justify-center gap-1.5 rounded-pill px-2 py-2 text-[12.5px] font-medium transition-all ${
                payment === "silver" ? "bg-white text-ink shadow-sm" : "text-ink-2"
              }`}
            >
              <Coins className="h-3.5 w-3.5" /> 游戏内银币
            </button>
          </div>
          {overCredit && (
            <p className="mt-1.5 flex items-center gap-1 text-[12px] text-warning">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              储值余额不足且超出欠款额度，请切换结算方式（游戏内银币）
            </p>
          )}
        </div>

        <div className="space-y-1.5 border-t border-line-soft pt-4 text-[13.5px]">
          <div className="flex justify-between text-ink-2">
            <span>市场参考价合计</span>
            <span className="num">{formatNumber(totals.market)}</span>
          </div>
          {totals.saved > 0 && (
            <div className="flex justify-between text-positive">
              <span>会员折扣节省</span>
              <span className="num">−{formatNumber(totals.saved)}</span>
            </div>
          )}
          {canSeeCost && totals.cost > 0 && (
            <div className="flex justify-between text-ink-3">
              <span>成本合计（管理员/制造联盟可见）</span>
              <span className="num">{formatNumber(totals.cost)}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between pt-1">
            <span className="font-medium">应收合计</span>
            <span className="num text-[22px] font-semibold tracking-tight text-accent">
              {formatNumber(totals.price)}
            </span>
          </div>
          {payment === "balance" && balanceAfter !== null && (
            <div className={`flex justify-between text-[12.5px] ${balanceAfter < 0 ? "text-warning" : "text-ink-3"}`}>
              <span>{balanceAfter < 0 ? "结算后欠款" : "结算后余额"}</span>
              <span className="num">{formatNumber(balanceAfter)}</span>
            </div>
          )}
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-control bg-danger/10 px-3 py-2.5 text-[12.5px] text-danger">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          onClick={submitClick}
          disabled={submitting || overCredit}
          className="btn-primary w-full disabled:opacity-60"
        >
          {submitting ? "提交中…" : overCredit ? "超出欠款额度，无法储值结算" : "确认结算并生成订单"}
        </button>
        {!session && <p className="text-center text-[11.5px] text-ink-3">结算需先登录或注册，完成后将返回本页继续下单</p>}
      </aside>

      {saveOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/30 px-4 py-4" onClick={() => setSaveOpen(false)}>
          <div
            className="my-auto max-h-[92vh] w-full max-w-sm overflow-y-auto rounded-card bg-white p-6 shadow-pop"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-[16px] font-semibold text-ink">保存为配装方案</p>
            <p className="mt-1 text-[12.5px] text-ink-3">
              将把打造申请中的 {cart.length} 件装备按装备栏槽位生成方案（同槽多件只保留一件）。
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <p className="field-label mb-1.5">方案名称</p>
                <input
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  maxLength={35}
                  placeholder="如：主T 副本套"
                  className="input"
                />
              </div>
              <div>
                <p className="field-label mb-1.5">用途标签</p>
                <select value={saveTag} onChange={(e) => setSaveTag(e.target.value as LoadoutTag)} className="input">
                  {LOADOUT_TAGS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink-2">
                <input type="checkbox" checked={savePublic} onChange={(e) => setSavePublic(e.target.checked)} className="h-4 w-4 accent-current" />
                分享到方案广场（其他会员可见）
              </label>
            </div>
            <div className="mt-5 flex gap-3">
              <button type="button" onClick={() => setSaveOpen(false)} className="btn-secondary flex-1">
                取消
              </button>
              <button type="button" onClick={() => void saveAsLoadout()} disabled={saving} className="btn-primary flex-1 disabled:opacity-60">
                {saving ? "保存中…" : "保存方案"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

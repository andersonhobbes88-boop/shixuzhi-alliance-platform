"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { centerToast } from "@/components/notify/center-toast";
import { getSalesBlock } from "@/lib/calc/sales";
import {
  type ArtifactPriceRow,
  type Equipment,
  type EquipmentLevel,
  type MarkupSettings,
  type MaterialPriceRow,
} from "@/lib/calc/types";
import type { CartItem, QuoteLine } from "@/lib/calc/cart";
import { EquipmentPicker } from "./equipment-picker";
import { LevelPicker } from "./level-picker";
import { ResultPanel } from "./result-panel";
import { CalculatorAdSlot, CalcTopAdSlot } from "@/components/ads/ad-slot";
import { FloatingAd } from "@/components/ads/floating-ad";
import { AdPageProvider } from "@/components/ads/ad-page-context";
import { CartPanel } from "./cart-panel";
import { AiOrderPanel } from "./ai-order-panel";
import { RecyclePanel } from "./recycle-panel";
import ProcessingAccess from "./processing-access";
import {PublicMarket} from "./public-market";
import { MarketPanel } from "./market-panel";
import { LoadoutPanel } from "./loadout-panel";
import { CalcHistoryPanel, pushCalcHistory, type CalcHistoryEntry } from "./calc-history";
import { useSession } from "@/lib/session-client";
import { fetchQuotes } from "@/lib/quote-client";
import { ArrowRight, LogIn, Menu } from "lucide-react";
import { AuthDialog } from "@/components/auth/auth-dialog";
import { NotificationBell } from "@/components/notify/notification-bell";
import { TicketDialog } from "@/components/support/ticket-dialog";
import { AccountBadge } from "@/components/shared/account-badge";
import { ThemeToggle } from "@/components/shared/theme-toggle";

interface Props {
  initialEquipment: Equipment[];
  initialMaterials: MaterialPriceRow[];
  initialArtifacts: ArtifactPriceRow[];
  markups: MarkupSettings;
  isAdmin: boolean;
  /** 成本可见：管理员或制造联盟等级（会员价口径不变，仅追加成本展示） */
  canSeeCost?: boolean;
  initialTab?: string;
  /** 配装方案分享链接参数（/?tab=loadout&share=<id>），用于定位并高亮该方案 */
  shareId?: string;
  /** 联盟台制造工作台变体，复用计算逻辑但使用新站头部与视觉外壳 */
  embedded?: boolean;
}

type Tab = "calc" | "cart" | "recycle" | "loadout" | "market" | "prices" | "processing";

const TAB_ALIAS: Record<string, Tab> = { calc: "calc", cart: "cart", ai: "calc", recycle: "recycle", loadout: "loadout", market: "market",prices:"prices",processing:"processing" };

export function CalculatorApp({
  initialEquipment,
  initialArtifacts,
  isAdmin,
  canSeeCost,
  initialTab,
  shareId,
  embedded = false,
}: Props) {
  const { session, refresh } = useSession();
  const router = useRouter();
  // 分享链接强制落到配装方案 Tab
  const [tab, setTab] = useState<Tab>(initialTab && TAB_ALIAS[initialTab] ? TAB_ALIAS[initialTab] : shareId ? "loadout" : "calc");
  // Tab 记忆：刷新/返回后回到上次所在页签（URL ?tab=/?share= 显式指定时优先，不受影响）
  useEffect(() => {
    try {
      localStorage.setItem("guild_calc_tab", tab);
    } catch {
      /* 隐私模式忽略 */
    }
  }, [tab]);
  const [selected, setSelected] = useState<Equipment | null>(initialEquipment[0] ?? null);
  const [level, setLevel] = useState<EquipmentLevel>("T6.0");
  const [quantity, setQuantity] = useState<number>(1);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [authOpen, setAuthOpen] = useState(false);

  const [quoteLine, setQuoteLine] = useState<QuoteLine | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const quoteSeq = useRef(0);
  // 后台「出售开关」关闭的档位（/api/quote 顶层下发），等级选择器据此显示暂不出售
  const [closedLevels, setClosedLevels] = useState<ReadonlySet<string>>(new Set());
  // 档位材料市价未维护集合（/api/quote 动态下发），等级选择器据此显示「暂无材料市价」
  const [noMarketLevels, setNoMarketLevels] = useState<ReadonlySet<string>>(new Set());
  // 销售规则开关（/api/quote 下发，与服务端拦截口径一致；缺省按开启处理）
  const [saleRules, setSaleRules] = useState<{ zeroTierBan: boolean; notReadyBlock: boolean }>({
    zeroTierBan: true,
    notReadyBlock: true,
  });
  // B3 计算历史：报价成功后写入 localStorage，histSeq 驱动历史面板刷新
  const [histSeq, setHistSeq] = useState(0);

  const requestQuote = useCallback(
    async (eqId: number, lv: EquipmentLevel, qty: number) => {
      const seq = ++quoteSeq.current;
      setQuoting(true);
      setQuoteError(null);
      try {
        const data = await fetchQuotes([{ equipmentId: eqId, level: lv, quantity: qty }]);
        if (seq === quoteSeq.current) {
          if (data.closedLevels) setClosedLevels(new Set(data.closedLevels));
          if (data.noMarketLevels) setNoMarketLevels(new Set(data.noMarketLevels));
          if (data.rules) setSaleRules(data.rules);
          const line = data.lines[0] ?? null;
          setQuoteLine(line);
          if (line && !line.notReady) {
            pushCalcHistory({
              equipmentId: line.equipment.id,
              equipmentName: line.equipment.display_name,
              level: line.level,
              quantity: line.quantity,
              priceTotal: line.priceTotal,
            });
            setHistSeq((v) => v + 1);
          }
        }
      } catch (e) {
        if (seq === quoteSeq.current) {
          setQuoteLine(null);
          setQuoteError(e instanceof Error ? e.message : "价格计算失败");
        }
      } finally {
        if (seq === quoteSeq.current) setQuoting(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!selected) return;
    const qty = Math.max(1, quantity || 1);
    // 管理员与会员统一走 /api/quote（管理员返回值额外带成本字段），保证前台可正常加购下单
    const t = setTimeout(() => requestQuote(selected.id, level, qty), 180);
    return () => clearTimeout(t);
  }, [selected, level, quantity, isAdmin, requestQuote]);

  function showToast(msg: string) {
    centerToast({ kind: "info", message: msg });
  }

  // 切换装备后，若当前档位对新装备不在销售范围（如采集工具选中 .2），自动回落到 .0 档提示改档
  function handleSelectEquipment(eq: Equipment, nextLevel?: EquipmentLevel, nextQty?: number) {
    setSelected(eq);
    const lv = nextLevel ?? level;
    setLevel(lv);
    if (getSalesBlock(eq, lv, closedLevels, saleRules).blocked) {
      const major = lv.slice(0, 2);
      setLevel(`${major}.0` as EquipmentLevel);
    }
    if (nextQty) setQuantity(Math.max(1, Math.min(999, nextQty)));
  }

  function addLineToCart(line: QuoteLine) {
    const key = `${line.equipment.id}:${line.level}`;
    setCart((prev) => {
      const exist = prev.find((p) => p.key === key);
      if (exist) {
        return prev.map((p) =>
          p.key === key
            ? { ...p, quantity: p.quantity + line.quantity, line }
            : p,
        );
      }
      return [
        ...prev,
        {
          key,
          equipmentId: line.equipment.id,
          equipmentName: line.equipment.display_name,
          category: line.equipment.category,
          part: line.equipment.part,
          level: line.level,
          quantity: line.quantity,
          line,
        },
      ];
    });
    showToast(`已加入打造申请：${line.equipment.display_name} ×${line.quantity}`);
  }

  function addToCart() {
    if (!selected) return;
    const qty = Math.max(1, quantity || 1);
    const line = quoteLine;
    if (line?.notReady) {
      showToast("材料、神器或配方待核，请先联系店主询价")
      return;
    }
    if (line?.saleBlocked) {
      showToast(line.saleBlockReason || "该档位不在销售范围，请修改档位后再加入打造申请");
      return;
    }
    if (line) {
      addLineToCart({ ...line, quantity: qty });
    } else if (!quoting) {
      requestQuote(selected.id, level, qty).then(() => showToast("价格计算中，请稍后再试"));
    }
  }

  function addRowsToCart(
    rows: { equipmentId: number; level: EquipmentLevel; quantity: number; line: QuoteLine }[],
  ) {
    setCart((prev) => {
      const next = [...prev];
      for (const r of rows) {
        const idx = next.findIndex((p) => p.key === `${r.equipmentId}:${r.level}`);
        if (idx >= 0) {
          next[idx] = { ...next[idx], quantity: next[idx].quantity + r.quantity, line: r.line };
        } else {
          next.push({
            key: `${r.equipmentId}:${r.level}`,
            equipmentId: r.equipmentId,
            equipmentName: r.line.equipment.display_name,
            category: r.line.equipment.category,
            part: r.line.equipment.part,
            level: r.level,
            quantity: r.quantity,
            line: r.line,
          });
        }
      }
      return next;
    });
  }

  // 「再来一单」落地：从个人中心订单跳转回来时，读取 localStorage 回填打造清单
  const reorderConsumedRef = useRef(false);
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem("guild_reorder");
      if (raw) localStorage.removeItem("guild_reorder");
    } catch {
      raw = null;
    }
    if (raw) reorderConsumedRef.current = true;
    if (!raw) return;
    let rows: { equipmentId: number; level: EquipmentLevel; quantity: number }[] = [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) rows = parsed as typeof rows;
    } catch {
      return;
    }
    if (rows.length === 0) return;
    void (async () => {
      try {
        const data = await fetchQuotes(rows);
        const okRows = data.lines
          .filter((l) => !l.notReady && !l.saleBlocked)
          .map((l) => ({ equipmentId: l.equipment.id, level: l.level, quantity: l.quantity, line: l }));
        const skipped = data.lines.filter((l) => l.notReady || l.saleBlocked);
        if (okRows.length > 0) {
          addRowsToCart(okRows);
          setTab("cart");
          showToast(skipped.length > 0 ? `已回填 ${okRows.length} 项到打造申请，${skipped.length} 项无法下单已跳过` : "已按订单回填打造申请");
        } else if (skipped.length > 0) {
          showToast("订单中的装备当前均无法下单（材料未维护或档位不在销售范围）");
        }
      } catch {
        showToast("回填打造申请失败，请稍后重试");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 持久化恢复：无「再来一单」任务时，还原上次未结算的打造申请（刷新/返回不丢）
  useEffect(() => {
    if (reorderConsumedRef.current) return; // 再来一单优先，避免两份数据叠加
    let raw: string | null = null;
    try {
      raw = localStorage.getItem("guild_cart_draft");
    } catch {
      raw = null;
    }
    if (!raw) return;
    let rows: { equipmentId: number; level: EquipmentLevel; quantity: number }[] = [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) rows = parsed as typeof rows;
    } catch {
      return;
    }
    rows = rows.filter((r) => Number.isFinite(r.equipmentId) && r.quantity > 0);
    if (rows.length === 0) return;
    void (async () => {
      try {
        const data = await fetchQuotes(rows);
        const okRows = data.lines
          .filter((l) => !l.notReady && !l.saleBlocked)
          .map((l) => ({ equipmentId: l.equipment.id, level: l.level, quantity: l.quantity, line: l }));
        if (okRows.length > 0) {
          addRowsToCart(okRows);
          showToast("已恢复上次未结算的打造申请");
        }
      } catch {
        // 恢复失败静默，不打扰用户
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tab 记忆恢复：无「再来一单」任务且 URL 未显式指定页签时，回到上次所在页签
  useEffect(() => {
    if (reorderConsumedRef.current) return;
    if ((initialTab && TAB_ALIAS[initialTab]) || shareId) return;
    try {
      const saved = localStorage.getItem("guild_calc_tab");
      if (saved === "calc" || saved === "cart" || saved === "recycle" || saved === "loadout" || saved === "prices" || saved === "market" || saved === "processing") {
        setTab(saved);
      }
    } catch {
      // 存储不可用时忽略
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 打造申请变化时持久化（仅存装备/档位/数量，价格按下单时实时重算）
  useEffect(() => {
    try {
      const light = cart.map((r) => ({ equipmentId: r.equipmentId, level: r.level, quantity: r.quantity }));
      localStorage.setItem("guild_cart_draft", JSON.stringify(light));
    } catch {
      // 存储不可用时忽略
    }
  }, [cart]);

  const cartCount = cart.reduce((a, b) => a + b.quantity, 0);
  const tabs: { id: Tab; label: string; badge?: number; tag?: string }[] = [
    { id: "calc", label: "装备算价" },
    { id: "cart", label: "打造申请", badge: cartCount || undefined },
    { id: "loadout", label: "配装方案" },
    { id: "recycle", label: "材料回收" },
    { id: "prices", label: "市场价格" },
    { id: "market", label: "黑市计算", tag: "专享" },
    { id: "processing", label: "加工筹备", tag:"专享" },
  ];

  // 弹窗仅承载登录；注册统一引导到 /login 完整流程（子组件 mode 参数保留兼容，此处忽略）
  const openAuth = useCallback((_mode?: "login" | "register") => {
    setAuthOpen(true);
  }, []);

  const handleAuthSuccess = useCallback(
    (name: string) => {
      setAuthOpen(false);
      refresh();
      centerToast({ kind: "ok", message: `欢迎，${name}` });
    },
    [refresh],
  );

  const handleFrontLogout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      await (await import("@/lib/idb")).clearMarketSession();
    } catch {
      /* ignore */
    }
    await refresh();
    centerToast({ kind: "ok", message: "已成功退出登录" });
    router.push("/");
  }, [refresh, router]);

  const handleSwitchAccount = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      await (await import("@/lib/idb")).clearMarketSession();
    } catch {
      /* ignore */
    }
    await refresh();
    setAuthOpen(true);
  }, [refresh]);

  const [ticketOpen, setTicketOpen] = useState(false);

  return (
    <div className={`min-h-screen alliance-calculator-app${embedded ? " is-embedded" : ""}`}>
      {embedded ? (
        <section className="alliance-calc-hero" aria-labelledby="alliance-calc-title">
          <div className="alliance-calc-hero-inner">
            <div className="alliance-calc-kicker">MANUFACTURING DESK · REAL-TIME QUOTE</div>
            <div className="alliance-calc-heading-row">
              <div>
                <h1 id="alliance-calc-title">制造与加工工作台</h1>
                <p>按联盟材料库、装备配方与市场规则计算成本，生成可追踪的打造申请。</p>
              </div>
              <span className="alliance-calc-sync"><i aria-hidden />规则已同步</span>
            </div>
          </div>
        </section>
      ) : (
      <header className="store-header glass sticky top-0 z-40 border-b border-line-soft">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-5">
          <div className="flex items-center gap-2">
            <button type="button" className="alliance-calc-menu" aria-label="打开侧边栏" onClick={() => window.dispatchEvent(new Event("alliance:toggle-sidebar"))}><Menu className="size-4" /></button>
            {/* 品牌图可点击：回到装备算价区（?tab=calc 显式页签压过 Tab 记忆，同页点击立即 setTab） */}
            <Link
              href="/?tab=calc"
              className="flex items-center transition-opacity duration-150 hover:opacity-80 active:opacity-70"
              aria-label="万事屋，回到装备算价"
              onClick={() => setTab("calc")}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/brand-logo.png"
                alt="万事屋"
                width={90}
                height={30}
                className="h-[30px] w-auto shrink-0 object-contain"
              />
            </Link>
          </div>
          <div className="flex items-center gap-2">
            {session && <NotificationBell />}
            <ThemeToggle />
            {session ? (
              <AccountBadge
                info={{
                  name: session.name,
                  role: session.role,
                  isSuperAdmin: session.isSuperAdmin,
                  levelName: session.levelName,
                  levelSortOrder: session.levelSortOrder,
                  levelIconUrl: session.levelIconUrl,
                  balance: typeof session.balance === "number" ? session.balance : null,
                }}
                onLogout={handleFrontLogout}
                onSwitchAccount={handleSwitchAccount}
                onFeedback={() => setTicketOpen(true)}
              />
            ) : (
              <Link
                href="/login"
                className="flex items-center gap-1 rounded-pill bg-black/[0.05] px-3.5 py-1.5 text-[12.5px] font-medium text-ink transition-colors hover:bg-black/[0.08]"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden />
                会员登录
              </Link>
            )}
          </div>
        </div>
      </header>
      )}
      {ticketOpen && <TicketDialog open={ticketOpen} onClose={() => setTicketOpen(false)} />}

      <AdPageProvider page={tab==="prices"||tab==="processing"?"calc":tab}>
      <main className="mx-auto max-w-6xl px-4 pb-28 pt-6 sm:px-5">
        {session?.mustChangePassword && (
          <div className="mx-auto mb-4 flex max-w-3xl items-center justify-between gap-3 rounded-control bg-warning/10 px-4 py-2.5 text-[13px] text-warning">
            <span>首次登录或密码已重置，请尽快修改登录密码。</span>
            <Link href="/account" className="font-medium underline">
              去修改
            </Link>
          </div>
        )}

        <div className="mb-6 flex justify-center">
          <div className="store-tabs inline-flex max-w-full overflow-x-auto rounded-pill bg-black/[0.06] p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {tabs.map((t) => (
              <button
                key={t.id} aria-pressed={t.id===tab}
                type="button"
                onClick={() => setTab(t.id)}
                className={`relative whitespace-nowrap rounded-pill px-3.5 py-1.5 text-[13.5px] font-medium transition-all sm:px-5 ${
                  tab === t.id ? "bg-white text-ink shadow-sm" : "text-ink-2 hover:text-ink"
                }`}
              >
                {t.label}
                {t.badge ? (
                  <span className="ml-1.5 rounded-pill bg-accent px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-white">
                    {t.badge}
                  </span>
                ) : null}
                {t.tag ? (
                  <span className="ml-1.5 rounded-pill bg-warning/20 px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-warning">
                    {t.tag}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>

        {tab === "calc" && <CalcTopAdSlot />}
          {tab === "calc" && (
            <div className="space-y-6">
            <AiOrderPanel
              equipment={initialEquipment}
              isAdmin={isAdmin}
              loggedIn={Boolean(session)}
              onAdd={(rows) => {
                addRowsToCart(rows);
                if (rows.length > 0) showToast(`已加入 ${rows.length} 项到打造申请`);
              }}
              onGoCart={() => setTab("cart")}
            />
            <div className="calc-panes grid grid-cols-1 gap-5 md:grid-cols-2 md:items-start">
              <section className="space-y-4 md:sticky md:top-20">
                <div className="card p-5">
                  <p className="field-label mb-2">选择装备</p>
                  <EquipmentPicker equipment={initialEquipment} value={selected} onChange={handleSelectEquipment} />

                  <p className="field-label mb-2 mt-5">装备等级</p>
                  <LevelPicker value={level} onChange={setLevel} equipment={selected} closedLevels={closedLevels} noMarketLevels={noMarketLevels} rules={saleRules} />

                  <p className="field-label mb-2 mt-5">制作数量</p>
                  <Stepper value={quantity} onChange={setQuantity} />

                  <button
                    type="button"
                    onClick={addToCart}
                    disabled={quoting || !quoteLine || quoteLine.notReady || quoteLine.saleBlocked}
                    className="btn-primary mt-6 w-full disabled:opacity-50"
                  >
                    {quoteLine?.notReady ? "待询价" : quoteLine?.saleBlocked ? "仅查价 · 请改选可售档" : "加入打造申请"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (cart.length === 0) {
                        showToast("请先加入购物车");
                        return;
                      }
                      setTab("cart");
                    }}
                    className="btn-secondary mt-3 flex w-full items-center justify-center gap-2"
                  >
                    <ArrowRight className="size-4" />
                    去结算
                  </button>
                </div>
              </section>
              <section>
                <ResultPanel
                  line={quoteLine}
                  loading={quoting}
                  error={quoteError}
                  canSeeCost={canSeeCost ?? isAdmin}
                  levelName={session?.levelName ?? null}
                />
                <CalcHistoryPanel
                  seq={histSeq}
                  onPick={(entry) => {
                    const eq = initialEquipment.find((e) => e.id === entry.equipmentId);
                    if (!eq) return;
                    handleSelectEquipment(eq, entry.level as typeof level, entry.quantity);
                  }}
                />
                <CalculatorAdSlot />
              </section>
            </div>
          </div>
        )}

        {tab === "cart" && (
          <CartPanel
            cart={cart}
            setCart={setCart}
            session={session}
            onRequireAuth={openAuth}
            onSessionChange={refresh}
            onGoAi={() => setTab("calc")}
            onContinue={() => setTab("calc")}
            onGoLoadout={() => setTab("loadout")}
            onToast={showToast}
          />
        )}

        {tab === "loadout" && (
          <div className="mx-auto max-w-4xl">
            <LoadoutPanel
              equipment={initialEquipment}
              session={session}
              onRequireAuth={openAuth}
              onToast={showToast}
              shareId={shareId}
              onAddRows={(rows) => {
                addRowsToCart(rows);
                setTab("cart");
              }}
            />
          </div>
        )}

        {tab === "recycle" && (
          <div className="mx-auto max-w-4xl">
            <RecyclePanel returnTab="recycle" full />
          </div>
        )}

        {tab === "prices" && <PublicMarket/>}
        {tab === "processing" && <ProcessingAccess key={session?.name??'guest'}/>}
        {tab === "market" && (
          <div className="mx-auto max-w-6xl">
            <MarketPanel key={session?.id??"guest"} equipment={initialEquipment} />
          </div>
        )}
      </main>

      <AuthDialog
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSuccess={() => {
          setAuthOpen(false);
          refresh();
        }}
      />

      <FloatingAd />
      </AdPageProvider>
    </div>
  );
}

function Stepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const v = Math.max(1, value || 1);
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        aria-label="减少数量"
        onClick={() => onChange(Math.max(1, v - 1))}
        className="flex h-10 w-10 items-center justify-center rounded-control bg-black/5 text-[18px] text-ink transition-colors hover:bg-black/10"
      >
        −
      </button>
      <input
        type="number"
        min={1}
        value={value}
        onChange={(e) => onChange(Math.max(1, Math.floor(Number(e.target.value)) || 1))}
        className="h-10 w-24 rounded-control border border-line bg-white text-center text-[16px] font-semibold tabular-nums outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
      />
      <button
        type="button"
        aria-label="增加数量"
        onClick={() => onChange(v + 1)}
        className="flex h-10 w-10 items-center justify-center rounded-control bg-black/5 text-[18px] text-ink transition-colors hover:bg-black/10"
      >
        +
      </button>
    </div>
  );
}

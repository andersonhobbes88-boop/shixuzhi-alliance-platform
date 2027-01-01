"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import Watermark from "@/components/shared/watermark";
import { centerToast, closeCenterToast } from "@/components/notify/center-toast";
import type { ArtifactPriceRow, Equipment, MarkupSettings, MaterialPriceRow } from "@/lib/calc/types";
import { MATERIAL_TIERS } from "@/lib/calc/types";
import {MasteryPanel} from "./mastery-panel";
import {Bazaar,ExtraRights} from "./bazaar";
import { MaterialsTable } from "./materials-table";
import { SemiPriceTable } from "./semi-price-table";
import { SemiMarkupCard } from "./semi-markup-card";
import { ArtifactsTable } from "./artifacts-table";
import { MarkupsPanel } from "./markups-panel";
import { MembersPanel } from "./members-panel";
import { OrdersPanel } from "./orders-panel";
import { PromotionsPanel } from "./promotions-panel";
import { LevelsPanel } from "./levels-panel";
import { RecycleRatePanel } from "./recycle-rate-panel";
import { SaleAdminPanel } from "./sale-admin-panel";
import { SaleSwitchesPanel } from "./sale-switches-panel";
import ProcessingPanel from "./processing-panel";
import { PriceExcelBar } from "./price-excel-bar";
import { EquipmentPanel } from "./equipment-panel";
import { GoodsPanel } from "./goods-panel";
import { BannersPanel } from "./banners-panel";
import { MaterialsLibraryPanel } from "./materials-library-panel";
import { DashboardPanel } from "./dashboard-panel";
import { RecycleOrdersPanel } from "./recycle-orders-panel";
import { AdminsPanel } from "./admins-panel";
import { TicketsPanel } from "./tickets-panel";
import { BannedWordsPanel } from "./banned-words-panel";
import { SharedGuidesPanel } from "./shared-guides-panel";
import { AgreementsPanel } from "./agreements-panel";
import { NotifyPanel } from "./notify-panel";
import DesignPanel from "./design-panel";
import { MarketAccessPanel } from "./market-access-panel";
import { AppHeader } from "@/components/shared/app-header";
import { FloatingAd } from "@/components/ads/floating-ad";
import { AdPageProvider } from "@/components/ads/ad-page-context";
import { ensureSensitiveByPolicy } from "@/lib/ui/sensitive";
import { canViewPrices, canEditPrices, canEditMarkups } from "@/lib/auth/permission-meta";

interface Props {
  initialMaterials: MaterialPriceRow[];
  initialArtifacts: ArtifactPriceRow[];
  markups: MarkupSettings;
  /** 半成品加成系数（key `${material}:${tierGroup}` → 百分比），仅价格权限可见 */
  initialSemiMarkups?: Record<string, number>;
  adminName: string;
  adminInfo: {
    id?: number | null;
    role?: string | null;
    levelName?: string | null;
    levelSortOrder?: number | null;
    levelIconUrl?: string | null;
    balance?: number | null;
  };
  initialEquipment: Equipment[];
  isSuperAdmin: boolean;
  adminPermissions: string[];
}

type Tab =
  | "dashboard"
  | "mastery"
  | "bazaar"
  | "materials"
  | "materialsLib"
  | "artifacts"
  | "equipment"
  | "goodsLib"
  | "levels"
  | "recycleRate"
  | "members"
  | "orders"
  | "promotions"
  | "recycle"
  | "markups"
  | "banners"
  | "admins"
  | "tickets"
  | "bannedWords"
  | "sharedGuides"
  | "agreements"
  | "notify"
  | "sensitive"
  | "adminLogs"
  | "design"
  | "inventory"
  | "saleSwitches"
  | "processing"
  | "marketAccess";

export function AdminApp({
  initialMaterials,
  initialArtifacts,
  markups,
  initialSemiMarkups,
  adminName,
  adminInfo,
  initialEquipment,
  isSuperAdmin,
  adminPermissions,
}: Props) {
  const can = (perm: string) => isSuperAdmin || adminPermissions.includes("*") || adminPermissions.includes(perm);
  // 价格查看/修改分权：查看=任一价格权限；材料神器市价=priceEdit；加成率=priceMarkupEdit（旧 price 全量兼容）
  const canViewPrice = canViewPrices(adminPermissions);
  const canEditPrice = canEditPrices(adminPermissions);
  const canEditMarkup = canEditMarkups(adminPermissions);
  type NavChild = { key: Tab; label: string; show: boolean };
  type NavItem =
    | { kind: "single"; key: Tab; label: string; show: boolean }
    | { kind: "group"; key: string; label: string; children: NavChild[] };

  const navItems: NavItem[] = [
    { kind: "single", key: "dashboard", label: "数据看板", show: isSuperAdmin },
    {
      kind: "group",
      key: "group-db",
      label: "数据库",
      children: [
        { key: "materials", label: "材料价格", show: canViewPrice },
        { key: "bazaar",label:"集市价格采集",show:canViewPrice },
        { key: "mastery",label:"制造专精",show:isSuperAdmin },
        { key: "materialsLib", label: "材料库", show: canViewPrice },
        { key: "artifacts", label: "神器价格", show: canViewPrice },
        { key: "equipment", label: "装备库", show: can("equipment") },
        { key: "goodsLib", label: "物品库", show: can("equipment") },
        { key: "sharedGuides", label: "共享攻略", show: can("loadoutPin") || can("loadoutManage") },
      ],
    },
    {
      kind: "group",
      key: "group-orders",
      label: "订单管理",
      children: [
        { key: "orders", label: "装备售卖订单", show: can("orders") },
        { key: "promotions", label: "推广订单", show: isSuperAdmin },
        { key: "recycle", label: "材料回收订单", show: can("recycle") },
      ],
    },
    {
      kind: "group",
      key: "group-sale",
      label: "库存管理",
      children: [
        { key: "inventory", label: "材料仓库", show: isSuperAdmin },
        { key: "saleSwitches", label: "出售开关", show: isSuperAdmin },
        { key: "processing", label: "加工筹备", show: isSuperAdmin },
      ],
    },
    { kind: "single", key: "members", label: "会员管理", show: can("members") },
    { kind: "single", key: "banners", label: "广告位", show: can("ads") },
    { kind: "single", key: "tickets", label: "工单反馈", show: isSuperAdmin },
    {
      kind: "group",
      key: "group-admins",
      label: "管理员",
      children: [
        { key: "admins", label: "管理授权", show: isSuperAdmin },
        { key: "notify", label: "消息推送", show: isSuperAdmin },
        { key: "sensitive", label: "敏感操作", show: isSuperAdmin },
        { key: "adminLogs", label: "管理员日志", show: isSuperAdmin },
        { key: "levels", label: "等级与标签", show: isSuperAdmin },
        { key: "markups", label: "利润率", show: isSuperAdmin },
        { key: "recycleRate", label: "回收比例", show: isSuperAdmin },
        { key: "design", label: "设计中心", show: isSuperAdmin },
        { key: "bannedWords", label: "违禁词库", show: isSuperAdmin },
        { key: "agreements", label: "协议管理", show: true },
        { key: "marketAccess", label: "专享权限", show: isSuperAdmin },
      ],
    },
  ];
  // 组内至少一个可见子页才显示整组
  const visibleNav: NavItem[] = navItems.filter((n) =>
    n.kind === "single" ? n.show : n.children.some((c) => c.show)
  );
  const allChildren: NavChild[] = navItems.flatMap((n) => (n.kind === "group" ? n.children : []));
  const TAB_LIST = [
    ...navItems.filter((n): n is Extract<NavItem, { kind: "single" }> => n.kind === "single"),
    ...allChildren,
  ].filter((t) => t.show);
  const router = useRouter();
  const searchParams = useSearchParams();
  const allowedKeys = new Set(TAB_LIST.map((t) => t.key));
  // 默认落地 Tab：取第一个可见项（超级管理员=数据看板；其他管理员=数据库）
  const fallbackTab = ((TAB_LIST[0]?.key as Tab | undefined) ?? "db") as Tab;
  const initialTab = (searchParams.get("tab") as Tab) || fallbackTab;
  const [startMarket,setStartMarket]=useState(0);
  const [tab, setTab] = useState<Tab>(allowedKeys.has(initialTab) ? initialTab : fallbackTab);

  // 数据看板卡片通过 /admin?tab=xxx 跳转：URL 变化时同步当前 Tab
  useEffect(() => {
    const next = (searchParams.get("tab") as Tab) || fallbackTab;
    if (allowedKeys.has(next)) setTab(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Tab 记忆：无显式 ?tab= 时回到上次所在页签（仅恢复当前账号可见的页签）
  useEffect(() => {
    try {
      if (!searchParams.get("tab")) {
        const saved = localStorage.getItem("guild_admin_tab");
        if (saved && allowedKeys.has(saved as Tab)) setTab(saved as Tab);
      }
    } catch {
      // 存储不可用时忽略
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("guild_admin_tab", tab);
    } catch {
      // 存储不可用时忽略
    }
  }, [tab]);

  const [baseMaterials, setBaseMaterials] = useState<MaterialPriceRow[]>(initialMaterials);
  const [baseArtifacts, setBaseArtifacts] = useState<ArtifactPriceRow[]>(initialArtifacts);
  const [materials, setMaterials] = useState<MaterialPriceRow[]>(initialMaterials);
  const [artifacts, setArtifacts] = useState<ArtifactPriceRow[]>(initialArtifacts);
  const [markupState, setMarkupState] = useState<MarkupSettings>(markups);
  const [baseSemiMarkups, setBaseSemiMarkups] = useState<Record<string, number>>(initialSemiMarkups ?? {});
  const [semiMarkups, setSemiMarkups] = useState<Record<string, number | null>>(initialSemiMarkups ?? {});

  // 成本表不再由 SSR 注入首屏 HTML；管理员挂载后按需拉取（仅 admin 接口可返回）
  useEffect(() => {
    if (!adminName) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/prices");
        if (!res.ok) return;
        const json = await res.json();
        const d = json?.data;
        if (!alive || !d || !Array.isArray(d.materials)) return;
        setBaseMaterials(d.materials);
        setBaseArtifacts(d.artifacts ?? []);
        setMaterials(d.materials);
        setArtifacts(d.artifacts ?? []);
        if (d.markups) setMarkupState(d.markups);
        const mm = (d.materialMarkups ?? {}) as Record<string, number>;
        setBaseSemiMarkups(mm);
        setSemiMarkups(mm);
      } catch {
        /* 拉取失败保留空表，用户可刷新重试 */
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminName]);

  const [saving, setSaving] = useState(false);

  const dirtyMaterials = useMemo(() => {
    const map = new Map(baseMaterials.map((m) => [`${m.material}:${m.tier}`, m.price]));
    return materials.filter((m) => map.get(`${m.material}:${m.tier}`) !== m.price);
  }, [materials, baseMaterials]);

  const dirtyArtifacts = useMemo(() => {
    const map = new Map(baseArtifacts.map((a) => [a.artifact_key, a]));
    return artifacts.filter((a) => {
      const o = map.get(a.artifact_key);
      return (
        !o ||
        o.price_t4 !== a.price_t4 ||
        o.price_t5 !== a.price_t5 ||
        o.price_t6 !== a.price_t6 ||
        o.price_t7 !== a.price_t7 ||
        o.price_t8 !== a.price_t8
      );
    });
  }, [artifacts, baseArtifacts]);

  const dirtyMarkup =
    markupState.guildMarkup !== markups.guildMarkup ||
    markupState.resellerMarkup !== markups.resellerMarkup ||
    markupState.marketMarkup !== markups.marketMarkup;

  // 半成品加成系数：与 base 比对，null 表示恢复默认（需要删除 DB 行）
  const dirtySemiMarkups = useMemo(() => {
    const keys = new Set([...Object.keys(semiMarkups), ...Object.keys(baseSemiMarkups)]);
    const out: { material: string; tierGroup: string; markupPct: number | null }[] = [];
    for (const key of keys) {
      const cur = semiMarkups[key] ?? null;
      const base = baseSemiMarkups[key] ?? null;
      if (cur !== base) {
        const [material, tierGroup] = key.split(":");
        out.push({ material, tierGroup, markupPct: cur });
      }
    }
    return out;
  }, [semiMarkups, baseSemiMarkups]);

  const priceDirty =
    (tab === "materials" && dirtyMaterials.length > 0) ||
    (tab === "artifacts" && dirtyArtifacts.length > 0) ||
    (tab === "markups" && dirtyMarkup) ||
    (tab === "materials" && dirtySemiMarkups.length > 0);

  async function save() {
    if (saving) return;
    // 查看/修改分权：无对应修改权限的脏块不提交，避免整单 403
    const submitMaterials = tab === "materials" && dirtyMaterials.length > 0 && canEditPrice;
    const submitArtifacts = tab === "artifacts" && dirtyArtifacts.length > 0 && canEditPrice;
    const submitMarkups = tab === "markups" && dirtyMarkup && canEditMarkup;
    const submitSemiMarkups = tab === "materials" && dirtySemiMarkups.length > 0 && canEditMarkup;
    const blocked: string[] = [];
    if (tab === "materials" && dirtyMaterials.length > 0 && !canEditPrice) blocked.push("材料市价");
    if (tab === "artifacts" && dirtyArtifacts.length > 0 && !canEditPrice) blocked.push("神器市价");
    if (tab === "markups" && dirtyMarkup && !canEditMarkup) blocked.push("利润率");
    if (tab === "materials" && dirtySemiMarkups.length > 0 && !canEditMarkup) blocked.push("半成品加成系数");
    if (!submitMaterials && !submitArtifacts && !submitMarkups && !submitSemiMarkups) {
      centerToast(
        blocked.length > 0
          ? { kind: "err", message: `无修改权限，未提交：${blocked.join("、")}（查看与修改已分开授权，如需请联系店主）` }
          : { kind: "err", message: "没有需要保存的修改" }
      );
      return;
    }
    setSaving(true);
    closeCenterToast();
    try {
      const token = await ensureSensitiveByPolicy("price.write", "保存价格/加成配置属于敏感操作，请输入敏感操作密码");
      if (token === null) return;
      const res = await fetch("/api/admin/prices", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Sensitive-Token": token } : {}) },
        body: JSON.stringify({
          materials: submitMaterials ? dirtyMaterials : undefined,
          artifacts: submitArtifacts ? dirtyArtifacts : undefined,
          markups: submitMarkups ? markupState : undefined,
          materialMarkups: submitSemiMarkups
            ? dirtySemiMarkups
                .filter((d): d is typeof d & { markupPct: number } => d.markupPct !== null)
                .map((d) => ({ material: d.material, tierGroup: d.tierGroup, markupPct: d.markupPct }))
            : undefined,
          clearMaterialMarkups: submitSemiMarkups
            ? dirtySemiMarkups
                .filter((d) => d.markupPct === null)
                .map((d) => ({ material: d.material, tierGroup: d.tierGroup }))
            : undefined,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        centerToast({ kind: "err", message: json.error ?? "保存失败" });
        return;
      }
      centerToast(
        blocked.length > 0
          ? { kind: "ok", message: `价格已更新（无权限未提交：${blocked.join("、")}）` }
          : { kind: "ok", message: "价格已更新" }
      );
      router.refresh();
    } catch {
      centerToast({ kind: "err", message: "网络异常，保存失败" });
    } finally {
      setSaving(false);
    }
  }

  function switchTab(next: Tab) {
    setStartMarket(0)
    setTab(next);
    router.replace(`/admin?tab=${next}`);
  }

  async function handleLogout() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      await (await import("@/lib/idb")).clearMarketSession();
    } catch {
      /* ignore */
    }
    router.replace("/");
  }

  return (
    <AdPageProvider page="admin">
      <div className="min-h-screen">
      <AppHeader
        containerClass="max-w-5xl"
        rightExtra={
          <Link href="/" className="hidden rounded-pill px-3.5 py-1.5 text-[13px] font-medium text-ink-2 transition-colors hover:bg-black/5 hover:text-ink sm:inline-block">
            返回万事屋
          </Link>
        }
        session={{ name: adminName, isSuperAdmin, ...adminInfo }}
        onLogout={handleLogout}
      />

      <main className="mx-auto max-w-5xl px-4 pb-28 pt-8 sm:px-5">
        <h1 className="text-[28px] font-semibold tracking-tight">管理后台</h1>
        <p className="mt-1.5 text-[14px] text-ink-2">
          维护原材料 / 神器价格、会员等级标签与储值、订单留痕；价格与权限仅管理员可改。
        </p>

        {/* 一级主支（上层） */}
        <div className="admin-sections mt-6 flex flex-wrap gap-2">
          {visibleNav.map((n) => {
            if (n.kind === "single") {
              return (
                <button
                  key={n.key}
                  type="button"
                  className="rounded-pill px-5 py-2 text-[14px] font-medium transition-colors data-[active=false]:text-ink-2 data-[active=false]:hover:bg-black/5 data-[active=true]:bg-ink text-surface"
                  data-active={tab === n.key}
                  onClick={() => switchTab(n.key)}
                >
                  {n.label}
                </button>
              );
            }
            const activeChild = n.children.some((c) => c.show && c.key === tab);
            return (
              <button
                key={n.key}
                type="button"
                className="rounded-pill px-5 py-2 text-[14px] font-medium transition-colors data-[active=false]:text-ink-2 data-[active=false]:hover:bg-black/5 data-[active=true]:bg-ink text-surface"
                data-active={activeChild}
                onClick={() => {
                  const first = n.children.find((c) => c.show);
                  if (first) switchTab(first.key);
                }}
              >
                {n.label}
              </button>
            );
          })}
        </div>

        {/* 二级分支（下层，仅当前主支含子页时显示） */}
        {(() => {
          const activeGroup = visibleNav.find(
            (n): n is Extract<NavItem, { kind: "group" }> =>
              n.kind === "group" && n.children.some((c) => c.show && c.key === tab),
          );
          if (!activeGroup) return null;
          const children = activeGroup.children.filter((c) => c.show);
          return (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-l-2 border-line-soft pl-3">
              <span className="mr-1 select-none text-[11px] font-medium uppercase tracking-wide text-ink-3">
                {activeGroup.label}
              </span>
              {children.map((c, i) => (
                <Fragment key={c.key}>
                  {i > 0 && <span className="select-none text-ink-3/50">/</span>}
                  <button
                    type="button"
                    className="rounded-pill px-3.5 py-1.5 text-[12.5px] font-medium transition-colors data-[active=false]:text-ink-2 data-[active=false]:hover:bg-black/5 data-[active=true]:bg-black/[0.08] data-[active=true]:text-ink dark:data-[active=true]:bg-white/10"
                    data-active={tab === c.key}
                    onClick={() => switchTab(c.key)}
                  >
                    {c.label}
                  </button>
                </Fragment>
              ))}
            </div>
          );
        })()}

        <div className="mt-5">
          {(tab === "materials" || tab === "artifacts") && (
            <div className="mb-4 flex items-center justify-end gap-2">
              {(canEditPrice || canEditMarkup) && (
                <button
                  type="button"
                  onClick={save}
                  disabled={saving || !priceDirty}
                  title={priceDirty ? "保存当前修改（需敏感操作密码）" : "暂无未保存的修改"}
                  className="h-9 rounded-pill bg-accent px-4 text-[13px] font-semibold text-white transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:brightness-100"
                >
                  {saving ? "保存中…" : "保存更改"}
                </button>
              )}
              <PriceExcelBar
                kind={tab}
                onImported={() => {
                  centerToast({ kind: "ok", message: "导入成功，正在刷新数据…" });
                  setTimeout(() => router.refresh(), 600);
                }}
              />
            </div>
          )}

          {tab === "dashboard" && isSuperAdmin && <DashboardPanel />}
          {tab==="mastery"&&isSuperAdmin&&<MasteryPanel/>}
          {tab === "bazaar" && canViewPrice && <Bazaar start={startMarket} edit={canEditPrice} dirty={dirtyMaterials.length>0||dirtyArtifacts.length>0||dirtySemiMarkups.length>0} reload={()=>location.reload()}/>}
          {tab === "materials" && (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <button className="btn-secondary" disabled={priceDirty} onClick={()=>{switchTab("bazaar");setStartMarket(4)}}>同步集市价格</button>
                <button className="btn-secondary" disabled={priceDirty} onClick={()=>{switchTab("bazaar");setStartMarket(3)}}>同步设置</button>
                <span className="text-xs text-ink-3">{priceDirty?"请先保存手动修改":"默认手动定价 · 改价后该格自动锁定"}</span>
              </div>
              <MaterialsTable rows={materials} tiers={[...MATERIAL_TIERS]} onChange={setMaterials} readOnly={!canEditPrice} />
              <SemiPriceTable rows={materials} markups={semiMarkups} />
              <SemiMarkupCard value={semiMarkups} onChange={setSemiMarkups} readOnly={!canEditMarkup} />
            </>
          )}
          {tab === "artifacts" && <ArtifactsTable rows={artifacts} onChange={setArtifacts} readOnly={!canEditPrice} />}
          {tab === "equipment" && <EquipmentPanel initial={initialEquipment} canAi={can("aiLib")} />}
          {tab === "goodsLib" && <GoodsPanel />}
          {tab === "levels" && <LevelsPanel />}
          {tab === "recycleRate" && <RecycleRatePanel />}
          {tab === "members" && <MembersPanel />}
          {tab === "orders" && <OrdersPanel />}
          {tab === "promotions" && isSuperAdmin && <PromotionsPanel />}
          {tab === "recycle" && <RecycleOrdersPanel />}
          {tab === "inventory" && isSuperAdmin && <SaleAdminPanel />}
          {tab === "saleSwitches" && isSuperAdmin && <SaleSwitchesPanel />}
          {tab === "processing" && isSuperAdmin && <ProcessingPanel />}
          {tab === "banners" && <BannersPanel />}
          {tab === "design" && <DesignPanel />}
          {tab === "materialsLib" && <MaterialsLibraryPanel canAi={can("aiLib")} />}
          {tab === "markups" && <MarkupsPanel value={markupState} onChange={setMarkupState} />}
          {tab === "admins" && isSuperAdmin && <AdminsPanel view="auth" />}
          {tab === "sensitive" && isSuperAdmin && <AdminsPanel view="sensitive" />}
          {tab === "adminLogs" && isSuperAdmin && <AdminsPanel view="logs" />}
          {tab === "tickets" && isSuperAdmin && <TicketsPanel adminId={adminInfo?.id ?? 0} />}
          {tab === "bannedWords" && isSuperAdmin && <BannedWordsPanel />}
          {tab === "agreements" && <AgreementsPanel />}
          {tab === "notify" && <NotifyPanel />}
          {tab === "marketAccess" && isSuperAdmin && <><ExtraRights/><MarketAccessPanel /></>}
          {tab === "sharedGuides" && <SharedGuidesPanel isSuperAdmin={isSuperAdmin} adminPermissions={adminPermissions} />}
        </div>
      </main>

      <Watermark />

      {priceDirty && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-start justify-center px-5 pt-[12vh]">
          <div className="pointer-events-auto animate-rise flex items-center gap-4 rounded-pill bg-ink py-2.5 pl-5 pr-2.5 text-white shadow-pop">
            <span className="text-[13px] text-white/80">有未保存的更改</span>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="rounded-pill bg-accent px-5 py-2 text-[13px] font-semibold transition-all hover:brightness-110 active:scale-95 disabled:opacity-50"
            >
              {saving ? "保存中…" : "保存更改"}
            </button>
          </div>
        </div>
      )}
      <FloatingAd />
    </div>
    </AdPageProvider>
  );
}

"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import Link from "next/link";
import { ArrowDownToLine, ArrowRight, BadgeCheck, Boxes, Check, ChevronDown, CircleHelp, ClipboardList, Coins, Factory, FileText, Filter, Image as ImageIcon, Layers3, LockKeyhole, MessageSquare, PanelLeft, Plus, Search, Settings2, ShieldCheck, ShoppingBag, Sparkles, Truck, UserRound } from "lucide-react";
import { AllianceSidebar } from "@/components/alliance/alliance-sidebar";
import { SessionIndicator } from "@/components/alliance/session-indicator";

export type AllianceWorkspaceMode = "market" | "services" | "procurement" | "materials" | "orders" | "profile" | "partners" | "console";

type MarketItem = { name: string; category: string; sell: string; buy: string; average: string; age: string; status: "fresh" | "warm" | "old" };

type AllianceOrderRow = {
  id?: string;
  order_no?: string;
  buyer_id?: string | null;
  status?: string;
  lines?: { id?: string; itemKey?: string; name?: string; quantity?: number; unitSilver?: number }[];
  assignments?: { id?: string; lineId?: string; quantity?: number; deliveredQuantity?: number; status?: string; providerId?: string | number }[];
  silver_due?: number | string;
  points_due?: number | string;
  service_fee_points?: number | string;
  allow_multiple_providers?: boolean;
  max_providers?: number | string | null;
  min_claim_quantity?: number | string;
  updated_at?: string;
  created_at?: string;
  buyer_member_id?: string | number | null;
};

const providerRatingTemplates = [
  ["efficiency_on_time", "按约定时间完成"],
  ["efficiency_fast", "响应和交付速度快"],
  ["accuracy_quantity", "交付数量准确"],
  ["accuracy_order_match", "物品与订单一致"],
  ["communication_clear", "交接信息清楚"],
  ["communication_response", "消息响应及时"],
  ["attitude_cooperative", "配合过程顺畅"],
] as const;

const requesterRatingTemplates = [
  ["requester_clear", "需求描述清楚"],
  ["requester_acceptance", "按约定完成验收"],
  ["requester_settlement", "按约定完成结算"],
  ["communication_clear", "交接信息清楚"],
  ["communication_response", "消息响应及时"],
  ["attitude_cooperative", "配合过程顺畅"],
] as const;

type CatalogLibraryRow = {
  kind?: "material" | "equipment";
  id?: string;
  name?: string;
  category?: string;
  price?: number | null;
  source?: string;
  updatedAt?: string | null;
};

const pageMeta: Record<AllianceWorkspaceMode, { kicker: string; title: string; description: string; action: string }> = {
  market: { kicker: "MARKET PRICE DESK", title: "市场价格", description: "比较材料、装备和服务的当前报价，保留数据时效和来源。", action: "保存查询" },
  services: { kicker: "SERVICE EXCHANGE", title: "服务市场", description: "发布需求、承接资源服务，并在交付完成后进行固定模板评价。", action: "发布需求" },
  procurement: { kicker: "TEAM PROCUREMENT", title: "团队采购", description: "按订单策略决定单人交付或允许多人按数量接单，所有交付批次由服务端校验。", action: "创建采购单" },
  materials: { kicker: "MATERIAL LIBRARY", title: "材料库", description: "管理失序之地的材料、装备和识别结果，所有缺口都保留来源。", action: "识别截图" },
  orders: { kicker: "ORDER DESK", title: "我的订单", description: "统一查看需求、接单、交付、验收和评价状态。", action: "查看开放需求" },
  profile: { kicker: "COMMUNITY ACCESS", title: "身份与设置", description: "管理游戏身份、KOOK 频道状态、公开范围、结算偏好和收藏。", action: "编辑设置" },
  partners: { kicker: "PARTNER CONSOLE", title: "合作伙伴控制台", description: "查看授权模块、注资比例、积分池、兑换目录和平台分成快照。", action: "登记注资" },
  console: { kicker: "PLATFORM CONTROL", title: "平台管理控制台", description: "管理模块开关、身份审核、服务订单、评价模板和安全事件。", action: "查看待办" },
};

export function AllianceWorkspace({ mode }: { mode: AllianceWorkspaceMode }) {
  const meta = pageMeta[mode];
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<MarketItem | null>(null);
  const [notice, setNotice] = useState("");
  const primary = () => { if (mode === "procurement") window.dispatchEvent(new Event("alliance:open-create-order")); else if (mode === "materials") window.location.assign("/materials/recognize"); else setNotice(`${meta.action}已打开，下一步会先确认身份、数量和结算规则。`); };
  return <div className="alliance-workspace-shell"><AllianceSidebar active={mode === "partners" ? "/partners" : mode === "console" ? "/console" : `/${mode}`} /><div className="alliance-workspace-content"><div className="alliance-workspace"><WorkspaceHeader mode={mode} /><main className="workspace-main"><div className="workspace-breadcrumb"><Link href="/">万事屋联盟台</Link><span>/</span><span>{meta.title}</span></div><section className="workspace-heading"><div><span className="market-kicker">{meta.kicker}</span><h1>{meta.title}</h1><p>{meta.description}</p></div><div className="workspace-heading-actions"><button type="button" className="workspace-secondary" onClick={() => setNotice(`${meta.title}的使用说明会随正式模块开放。当前页面只展示已接入的真实数据，并保留只读状态。`)}><CircleHelp className="size-4" />使用说明</button><button type="button" className="workspace-primary" onClick={primary}><Plus className="size-4" />{meta.action}</button></div></section>{notice && <div className="workspace-callout success" role="status" aria-live="polite"><Check className="size-4" />{notice}<button type="button" onClick={() => setNotice("")}>收起</button></div>}{mode === "market" && <MarketView query={query} setQuery={setQuery} selected={selected} setSelected={setSelected} />}{mode === "services" && <ServicesView setNotice={setNotice} />}{mode === "procurement" && <ProcurementView setNotice={setNotice} />}{mode === "materials" && <MaterialsView setNotice={setNotice} />}{mode === "orders" && <OrdersView setNotice={setNotice} />}{mode === "profile" && <ProfileView setNotice={setNotice} />}{mode === "partners" && <PartnerView />}{mode === "console" && <ConsoleView setNotice={setNotice} />}</main><footer className="workspace-footer"><span>万事屋联盟台 · 信息展示与交易磋商平台</span><span>实际价格、交付、组织关系和风险由参与方自行确认</span></footer></div></div></div>;
}

function WorkspaceHeader({ mode }: { mode: AllianceWorkspaceMode }) { return <header className="workspace-header"><div className="workspace-header-inner"><button type="button" className="workspace-menu-button" aria-label="打开侧边栏" onClick={() => window.dispatchEvent(new Event("alliance:toggle-sidebar"))}><PanelLeft className="size-4" /></button><div className="workspace-title-mark"><span className="market-brand-emblem">万</span><b>{pageMeta[mode].title}</b></div><Link href="/tools" className="workspace-tool-search" aria-label="打开制造工具"><Search className="size-4" />搜索工具 <kbd>Ctrl K</kbd></Link><div className="workspace-header-actions"><span className="market-server" role="status" aria-label="当前游戏区：失序之地"><span className="market-online-dot" />失序之地 <ChevronDown className="size-3.5" /></span><SessionIndicator /></div></div></header>; }

function MarketView({ query, setQuery, selected, setSelected }: { query: string; setQuery: (value: string) => void; selected: MarketItem | null; setSelected: (item: MarketItem) => void }) {
  const [remoteItems, setRemoteItems] = useState<MarketItem[]>([]);
  const [remoteReady, setRemoteReady] = useState(false);
  const [remoteError, setRemoteError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/alliance/catalog/items?q=${encodeURIComponent(query)}`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("目录接口暂时不可用");
      return response.json();
    }).then((payload) => {
      const rows = Array.isArray(payload?.data) ? payload.data : [];
      const next = rows.map((row: { name?: string; category?: string; price?: number | null; updatedAt?: string | null }) => {
        const price = row.price == null ? "待计算" : Math.round(Number(row.price)).toLocaleString("zh-CN");
        return { name: row.name || "未命名物品", category: row.category || "材料或装备", sell: price, buy: "—", average: price, age: row.updatedAt ? "已记录" : "待同步", status: row.updatedAt ? "fresh" as const : "old" as const };
      });
      setRemoteItems(next);
      setRemoteReady(true);
      setRemoteError("");
    }).catch((reason) => { if (reason?.name !== "AbortError") { setRemoteReady(true); setRemoteItems([]); setRemoteError("目录接口暂时不可用，当前不展示演示价格。"); } });
    return () => controller.abort();
  }, [query]);
  const shownItems = remoteReady ? remoteItems : [];
  return <div className="workspace-grid"><section className="workspace-panel"><div className="workspace-panel-toolbar"><label className="workspace-search"><Search className="size-4" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索材料、装备或服务" aria-label="搜索材料、装备或服务" /><kbd>/</kbd></label><div className="workspace-toolbar-actions"><button type="button" onClick={() => setQuery("")}><Filter className="size-3.5" />清空筛选</button><button type="button" onClick={() => setQuery(query)}><ArrowDownToLine className="size-3.5" />刷新目录</button></div></div><div className="workspace-filter-row"><span>价格类型</span><button type="button" className="selected">平台参考价</button><span className="workspace-filter-spacer" /><small>失序之地 · 万事屋目录 · 只读同步</small></div>{remoteError && <div className="workspace-callout" role="status"><LockKeyhole className="size-4" />{remoteError}</div>}<div className="workspace-table-wrap"><table className="workspace-table"><thead><tr><th>物品</th><th>当前价格</th><th>买价</th><th>平均</th><th>时效</th><th /></tr></thead><tbody>{shownItems.map((item) => <tr key={`${item.name}-${item.category}`} tabIndex={0} role="button" aria-label={`查看 ${item.name} 价格`} onClick={() => setSelected(item)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelected(item); } }}><td><strong>{item.name}</strong><small>{item.category}</small></td><td className="workspace-number">{item.sell}</td><td className="workspace-number">{item.buy}</td><td className="workspace-number muted-number">{item.average}</td><td><Freshness status={item.status} label={item.age} /></td><td><ArrowRight className="size-4 workspace-row-arrow" /></td></tr>)}</tbody></table>{!remoteReady && <div className="workspace-empty" role="status">正在读取万事屋目录…</div>}{remoteReady && shownItems.length === 0 && <div className="workspace-empty" role="status">没有匹配的目录记录</div>}</div></section><aside className="workspace-aside"><section className="workspace-panel"><PanelTitle kicker="PRICE DETAIL" title={selected?.name || "选择一个物品"} icon={<BadgeCheck className="size-4 market-cyan" />} />{selected ? <div className="workspace-detail-content"><div className="detail-price-grid"><Metric label="当前价格" value={selected.sell} /><Metric label="最高买价" value={selected.buy} /><Metric label="平均价格" value={selected.average} /></div><div className="workspace-mini-chart"><span /><span /><span /><span /><span /><span /><span /></div><p>价格数据来自万事屋目录或平台登记，当前记录状态为 {selected.age}。</p><button type="button" className="workspace-outline-action" onClick={() => setQuery(selected.name)}>重新查询 <ArrowRight className="size-3.5" /></button></div> : <div className="workspace-empty compact" role="status">点击左侧物品查看价格卡片、时效和来源。</div>}</section><section className="workspace-panel"><PanelTitle kicker="VIEW SETTINGS" title="视图设置" icon={<Settings2 className="size-4 market-gold" />} /><SettingRow label="未知价格" value="显示待同步" /><SettingRow label="数据时效提醒" value="开启" /><SettingRow label="默认价格单位" value="银币" /></section></aside></div>;
}

function ServicesView({ setNotice }: { setNotice: (value: string) => void }) {
  const [tab, setTab] = useState<"开放需求" | "我的服务" | "已完成">("开放需求");
  const [orders, setOrders] = useState<AllianceOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [claimTarget, setClaimTarget] = useState<AllianceOrderRow | null>(null);
  const [claimQuantity, setClaimQuantity] = useState("1");
  const [claimPending, setClaimPending] = useState(false);
  const [deliveryTarget, setDeliveryTarget] = useState<{ row: AllianceOrderRow; assignment: NonNullable<AllianceOrderRow["assignments"]>[number] } | null>(null);
  const [deliveryQuantity, setDeliveryQuantity] = useState("1");
  const [ratingTarget, setRatingTarget] = useState<AllianceOrderRow | null>(null);
  const [ratingStars, setRatingStars] = useState(5);
  const [ratingTemplates, setRatingTemplates] = useState<string[]>([]);
  const [actionPending, setActionPending] = useState(false);
  const claimInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    Promise.all([
      fetch("/api/alliance/orders?scope=public", { signal: controller.signal, cache: "no-store" }),
      fetch("/api/alliance/orders?scope=provider", { signal: controller.signal, cache: "no-store" }),
    ]).then(async ([publicResponse, providerResponse]) => {
      const publicPayload = publicResponse.ok ? await publicResponse.json() : null;
      const providerPayload = providerResponse.ok ? await providerResponse.json() : null;
      const merged = [...(Array.isArray(publicPayload?.data) ? publicPayload.data : []), ...(Array.isArray(providerPayload?.data) ? providerPayload.data : [])];
      setOrders([...new Map(merged.map((row: AllianceOrderRow, index: number) => [row.id || row.order_no || `row-${index}`, row])).values()]);
      if (!publicResponse.ok && publicResponse.status === 401) setError("登录后才能查看开放需求和接单，页面不会展示演示订单。");
      else if (!publicResponse.ok && publicResponse.status !== 404) setError(publicPayload?.error || "开放服务暂时无法读取");
    }).catch((reason) => { if (reason?.name !== "AbortError") setError("服务订单接口暂时不可用，请稍后重试"); }).finally(() => setLoading(false));
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!claimTarget) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !claimPending) setClaimTarget(null);
    };
    document.addEventListener("keydown", closeOnEscape);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => claimInputRef.current?.focus(), 0);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(focusTimer);
    };
  }, [claimTarget, claimPending]);
  const visibleRows = orders.filter((row) => {
    if (tab === "开放需求") return row.status === "open" || row.status === "partially_assigned";
    if (tab === "已完成") return row.status === "completed";
    return row.status === "in_progress" || row.status === "delivered";
  });
  const formatReward = (row: AllianceOrderRow) => {
    const points = Number(row.points_due || row.service_fee_points || 0);
    const silver = Number(row.silver_due || 0);
    return points > 0 ? `${points.toLocaleString("zh-CN")} 积分服务费` : silver > 0 ? `${silver.toLocaleString("zh-CN")} 银币` : "待报价";
  };
  const claimBounds = (row: AllianceOrderRow) => {
    const line = row.lines?.[0];
    const claimed = (row.assignments || []).filter((assignment) => assignment.lineId === line?.id && assignment.status !== "cancelled").reduce((sum, assignment) => sum + Number(assignment.quantity || 0), 0);
    const remaining = Math.max(0, Number(line?.quantity || 0) - claimed);
    const configuredMinimum = Math.max(1, Number(row.min_claim_quantity || 1));
    const minimum = row.allow_multiple_providers === false ? remaining : configuredMinimum;
    return { line, remaining, minimum };
  };
  const claim = (row: AllianceOrderRow) => {
    const id = row.id || row.order_no || "";
    const { line, remaining, minimum } = claimBounds(row);
    if (!id || !line?.id) { setNotice("该订单缺少可认领的物品行，请刷新后重试。"); return; }
    if (remaining < minimum || remaining <= 0) { setNotice(`该订单剩余 ${remaining} 件，低于最低接单量 ${minimum} 件，暂时无法继续接单。`); return; }
    setClaimQuantity(String(minimum));
    setClaimTarget(row);
  };
  const submitClaim = async () => {
    if (!claimTarget) return;
    const id = claimTarget.id || claimTarget.order_no || "";
    const { line, remaining, minimum } = claimBounds(claimTarget);
    const quantity = Number(claimQuantity);
    if (!id || !line?.id || !Number.isSafeInteger(quantity) || quantity < minimum || quantity > remaining) { setNotice(`接单数量必须在 ${minimum} 到 ${remaining} 件之间。`); return; }
    setClaimPending(true);
    try {
      const response = await fetch(`/api/alliance/orders/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "claim", lineId: line.id, quantity }) });
      const payload = await response.json().catch(() => null);
      setNotice(response.ok ? `${claimTarget.order_no || id} 已接取 ${quantity} 件，订单进度已更新。` : (payload?.error || "接单失败，请先完成游戏身份审核并加入 KOOK 服务频道。"));
      if (response.ok) setClaimTarget(null);
    } finally {
      setClaimPending(false);
    }
  };
  const submitDelivery = async () => {
    if (!deliveryTarget?.assignment?.id) return;
    const id = deliveryTarget.row.id || deliveryTarget.row.order_no || "";
    const quantity = Number(deliveryQuantity);
    const assigned = Number(deliveryTarget.assignment.quantity || 0);
    const delivered = Number(deliveryTarget.assignment.deliveredQuantity || 0);
    const remaining = Math.max(0, assigned - delivered);
    if (!id || !Number.isSafeInteger(quantity) || quantity <= 0 || quantity > remaining) {
      setNotice(`本次交付数量必须在 1 到 ${remaining} 件之间。`);
      return;
    }
    setActionPending(true);
    try {
      const response = await fetch(`/api/alliance/orders/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "deliver", assignmentId: deliveryTarget.assignment.id, quantity }) });
      const payload = await response.json().catch(() => null);
      setNotice(response.ok ? `${deliveryTarget.row.order_no || id} 已登记交付 ${quantity} 件，等待需求方验收。` : (payload?.error || "交付登记失败，请刷新后重试。"));
      if (response.ok) {
        setDeliveryTarget(null);
        window.location.reload();
      }
    } finally {
      setActionPending(false);
    }
  };
  const submitProviderRating = async () => {
    if (!ratingTarget) return;
    const id = ratingTarget.id || ratingTarget.order_no || "";
    if (!id) return;
    setActionPending(true);
    try {
      const response = await fetch("/api/alliance/ratings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: id, targetId: "requester", targetRole: "requester", stars: ratingStars, selectedTemplateIds: ratingTemplates }) });
      const payload = await response.json().catch(() => null);
      setNotice(response.ok ? "评价已提交，固定模板和评分已记录。" : (payload?.error || "评价提交失败，请刷新后重试。"));
      if (response.ok) setRatingTarget(null);
    } finally {
      setActionPending(false);
    }
  };
  return (
    <div className="workspace-grid">
      <section className="workspace-panel">
        <div className="workspace-panel-toolbar">
          <div className="workspace-tabs" role="tablist" aria-label="服务订单状态">
            {(["开放需求", "我的服务", "已完成"] as const).map((item) => (
              <button type="button" role="tab" aria-selected={tab === item} className={tab === item ? "active" : ""} key={item} onClick={() => setTab(item)}>{item}</button>
            ))}
          </div>
          <button type="button" className="workspace-filter-button" onClick={() => setNotice("筛选条件已打开。下一步会按服务类型、数量、地点和结算方式筛选。")}><Filter className="size-3.5" />筛选条件</button>
        </div>
        {error && <div className="workspace-callout" role="status"><LockKeyhole className="size-4" />{error}</div>}
        <div className="service-list">
          {loading ? <div className="workspace-empty" role="status">正在读取服务订单…</div> : visibleRows.map((row) => {
            const id = row.order_no || row.id || "订单";
            const line = row.lines?.[0];
            const claimed = (row.assignments || []).filter((assignment) => assignment.lineId === line?.id && assignment.status !== "cancelled").reduce((sum, assignment) => sum + Number(assignment.quantity || 0), 0);
            const remaining = Math.max(0, Number(line?.quantity || 0) - claimed);
            const quantity = line?.quantity ? String(line.quantity.toLocaleString("zh-CN")) + " 件，剩余 " + String(remaining.toLocaleString("zh-CN")) + " 件" : "数量待确认";
            const title = line?.name || "联盟服务订单";
            const state = row.status === "completed" ? "已完成" : row.status === "delivered" ? "待验收" : "开放接单";
            const policy = row.allow_multiple_providers === false ? "单人交付" : "多人可接" + (row.max_providers ? " · 最多 " + String(row.max_providers) + " 人" : " · 不设人数上限");
            const minimum = claimBounds(row).minimum;
            const ownAssignments = row.assignments || [];
            return (
              <article className="service-row" key={id}>
                <div className="service-row-main">
                  <div className="service-icon"><Truck className="size-4" /></div>
                  <div>
                    <div className="service-row-title"><strong>{title}</strong><span className={"status-pill " + (state === "已完成" ? "verified" : state === "待验收" ? "warm" : "neutral")}>{state}</span></div>
                    <p>资源或装备交付 · {quantity} · {policy} · 最低 {minimum} 件</p>
                    <small>{id} · {tab === "开放需求" ? "需求方：匿名展示" : "服务参与记录"}</small>
                  </div>
                </div>
                <div className="service-row-reward">
                  <b>{formatReward(row)}</b>
                  {tab === "开放需求" && <button type="button" className="workspace-outline-action" onClick={() => claim(row)}>选择数量并接单 <ArrowRight className="size-3.5" /></button>}
                  {tab === "我的服务" && ownAssignments.map((assignment) => {
                    const assigned = Number(assignment.quantity || 0);
                    const delivered = Number(assignment.deliveredQuantity || 0);
                    const canDeliver = assignment.status !== "cancelled" && assignment.status !== "delivered" && delivered < assigned && row.status !== "completed";
                    return canDeliver ? (
                      <button type="button" className="workspace-outline-action" key={assignment.id} onClick={() => { setDeliveryTarget({ row, assignment }); setDeliveryQuantity(String(Math.max(1, assigned - delivered))); }}>
                        登记交付（剩余 {Math.max(0, assigned - delivered)} 件） <ArrowRight className="size-3.5" />
                      </button>
                    ) : <span className="workspace-muted" key={assignment.id}>{assignment.status === "delivered" || row.status === "delivered" ? "等待需求方验收" : assignment.status === "cancelled" ? "批次已取消" : "已交付"}</span>;
                  })}
                  {tab === "已完成" && <button type="button" className="workspace-outline-action" onClick={() => { setRatingTarget(row); setRatingStars(5); setRatingTemplates([]); }}>评价需求方 <MessageSquare className="size-3.5" /></button>}
                </div>
              </article>
            );
          })}
          {!loading && visibleRows.length === 0 && <div className="workspace-empty" role="status">这个状态下没有真实订单记录</div>}
        </div>
      </section>
      <aside className="workspace-aside">
        <section className="workspace-panel"><PanelTitle kicker="SERVICE RANK" title="我的服务等级" icon={<BadgeCheck className="size-4 market-cyan" />} /><div className="rank-score"><strong>待统计</strong><small>完成真实交付后按月计算</small></div><div className="progress-line"><i style={{ width: "0%" }} /></div><p className="workspace-help">服务等级只根据已完成订单和固定评价模板计算，不使用演示分数。</p></section>
        <section className="workspace-panel"><PanelTitle kicker="SERVICE RULES" title="接单限制" icon={<LockKeyhole className="size-4 market-gold" />} /><SettingRow label="每日接单上限" value="由后台配置" /><SettingRow label="KOOK 频道" value="接单前检查" /><SettingRow label="匿名需求" value="由服务者选择" /></section>
      </aside>
      {claimTarget && <div className="workspace-modal-backdrop" role="presentation" onClick={() => !claimPending && setClaimTarget(null)}><section className="workspace-modal" role="dialog" aria-modal="true" aria-labelledby="claim-dialog-title" aria-describedby="claim-dialog-description" tabIndex={-1} onKeyDown={trapDialogTab} onClick={(event) => event.stopPropagation()}><div className="workspace-modal-head"><div><span className="market-kicker">CLAIM QUANTITY</span><h2 id="claim-dialog-title">选择接取数量</h2></div><button type="button" className="workspace-text-action" onClick={() => !claimPending && setClaimTarget(null)} disabled={claimPending}>关闭</button></div><p id="claim-dialog-description" className="workspace-help">{claimTarget.lines?.[0]?.name || "订单物品"} · {claimTarget.allow_multiple_providers === false ? "单人交付，必须一次接满 " + String(claimBounds(claimTarget).remaining) + " 件" : claimTarget.max_providers ? "最多 " + String(claimTarget.max_providers) + " 名服务者" : "不设服务者人数上限"} · 最低接单量 {claimBounds(claimTarget).minimum} 件 · 剩余可接 {claimBounds(claimTarget).remaining} 件</p><label className="workspace-field-label" htmlFor="claim-quantity">接取数量</label><input ref={claimInputRef} id="claim-quantity" className="workspace-number-input" type="number" step="1" required min={claimBounds(claimTarget).minimum} max={claimBounds(claimTarget).remaining} value={claimQuantity} onChange={(event) => setClaimQuantity(event.target.value)} /><div className="workspace-modal-actions"><button type="button" className="workspace-secondary" onClick={() => !claimPending && setClaimTarget(null)} disabled={claimPending}>取消</button><button type="button" className="workspace-primary" onClick={submitClaim} disabled={claimPending} aria-busy={claimPending}>{claimPending ? "提交中…" : "确认接单"}</button></div></section></div>}
      {deliveryTarget && <div className="workspace-modal-backdrop" role="presentation" onClick={() => !actionPending && setDeliveryTarget(null)}><section className="workspace-modal" role="dialog" aria-modal="true" aria-labelledby="delivery-dialog-title" onKeyDown={trapDialogTab} onClick={(event) => event.stopPropagation()}><div className="workspace-modal-head"><div><span className="market-kicker">DELIVERY REGISTER</span><h2 id="delivery-dialog-title">登记服务交付</h2></div><button type="button" className="workspace-text-action" onClick={() => !actionPending && setDeliveryTarget(null)} disabled={actionPending}>关闭</button></div><p className="workspace-help">登记后订单会进入待验收状态。请只填写本次实际交付数量，服务端会校验批次归属和剩余数量。</p><label className="workspace-field-label" htmlFor="delivery-quantity">本次交付数量<input id="delivery-quantity" className="workspace-number-input" type="number" min="1" step="1" value={deliveryQuantity} onChange={(event) => setDeliveryQuantity(event.target.value)} /></label><div className="workspace-modal-actions"><button type="button" className="workspace-secondary" onClick={() => !actionPending && setDeliveryTarget(null)} disabled={actionPending}>取消</button><button type="button" className="workspace-primary" onClick={submitDelivery} disabled={actionPending} aria-busy={actionPending}>{actionPending ? "提交中…" : "确认交付"}</button></div></section></div>}
      {ratingTarget && <RatingDialog title="评价需求方" templates={requesterRatingTemplates} stars={ratingStars} selected={ratingTemplates} pending={actionPending} onStarsChange={setRatingStars} onSelectedChange={setRatingTemplates} onClose={() => !actionPending && setRatingTarget(null)} onSubmit={submitProviderRating} />}
    </div>
  );
}

function ProcurementView({ setNotice }: { setNotice: (value: string) => void }) {
  const [orders, setOrders] = useState<AllianceOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [createPending, setCreatePending] = useState(false);
  const [draft, setDraft] = useState({ orderNo: "", itemKey: "", name: "", quantity: "", unitSilver: "", settlementMethod: "silver" as "silver" | "points", allowMultipleProviders: true, maxProviders: "", minClaimQuantity: "1" });
  const createNameRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/alliance/orders", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const payload = await response.json().catch(() => null);
      if (!response.ok) { setError(response.status === 401 ? "登录后才能查看自己的采购单。" : payload?.error || "采购订单暂时无法读取"); return; }
      setOrders(Array.isArray(payload?.data) ? payload.data : []);
    }).catch((reason) => { if (reason?.name !== "AbortError") setError("采购订单接口暂时不可用，请稍后重试"); }).finally(() => setLoading(false));
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const open = () => setCreateOpen(true);
    window.addEventListener("alliance:open-create-order", open);
    return () => window.removeEventListener("alliance:open-create-order", open);
  }, []);
  useEffect(() => {
    if (!createOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !createPending) setCreateOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => createNameRef.current?.focus(), 0);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(focusTimer);
    };
  }, [createOpen, createPending]);
  const progressFor = (row: AllianceOrderRow) => {
    const total = (row.lines || []).reduce((sum, line) => sum + Math.max(0, Number(line.quantity) || 0), 0);
    const delivered = (row.assignments || []).reduce((sum, assignment) => sum + Math.max(0, Number(assignment.deliveredQuantity) || 0), 0);
    return total > 0 ? Math.min(100, Math.round(delivered / total * 100)) : row.status === "completed" ? 100 : 0;
  };
  const statusLabel = (status?: string) => ({ draft: "待补全价格", open: "开放接单", partially_assigned: "部分接单", in_progress: "交付中", delivered: "待验收", completed: "已完成", cancelled: "已取消" }[status || ""] || "待确认");
  const submitOrder = async () => {
    const quantity = Number(draft.quantity);
    const unitSilver = Number(draft.unitSilver || 0);
    const minClaimQuantity = Number(draft.minClaimQuantity || 1);
    if (!draft.itemKey.trim() || !draft.name.trim() || !Number.isSafeInteger(quantity) || quantity <= 0 || !Number.isSafeInteger(unitSilver) || unitSilver < 0 || !Number.isSafeInteger(minClaimQuantity) || minClaimQuantity <= 0) { setNotice("请填写物品、数量、单价和有效的最低接单量。"); return; }
    if (!draft.allowMultipleProviders && minClaimQuantity > quantity) { setNotice("单人交付订单的最低接单量不能超过订单数量。"); return; }
    setCreatePending(true);
    try {
      const response = await fetch("/api/alliance/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderNo: draft.orderNo.trim() || `ORDER-${Date.now()}`, lines: [{ itemKey: draft.itemKey.trim(), name: draft.name.trim(), quantity, unitSilver }], settlementMethod: draft.settlementMethod, allowMultipleProviders: draft.allowMultipleProviders, maxProviders: draft.allowMultipleProviders && draft.maxProviders.trim() ? Number(draft.maxProviders) : null, minClaimQuantity }) });
      const payload = await response.json().catch(() => null);
      if (!response.ok) { setNotice(payload?.error || "创建采购单失败，请确认已登录并完成价格核对。"); return; }
      setNotice(payload?.data?.status === "draft" ? "采购单已保存为待核价草稿，价格确认后才会公开接单。" : "采购单已创建，接单规则已生效。服务者可以按数量接单。" );
      setCreateOpen(false);
      setDraft({ orderNo: "", itemKey: "", name: "", quantity: "", unitSilver: "", settlementMethod: "silver", allowMultipleProviders: true, maxProviders: "", minClaimQuantity: "1" });
      window.location.reload();
    } finally {
      setCreatePending(false);
    }
  };
  return <div className="workspace-grid"><section className="workspace-panel"><div className="workspace-panel-toolbar"><div><span className="market-kicker">BATCH ORDERS</span><h2>团队采购批次</h2></div><button type="button" className="workspace-filter-button" onClick={() => setCreateOpen(true)}><Plus className="size-3.5" />创建采购单</button></div>{error && <div className="workspace-callout" role="status"><LockKeyhole className="size-4" />{error}</div>}<div className="procurement-list">{loading ? <div className="workspace-empty" role="status">正在读取采购订单…</div> : orders.map((row) => { const id = row.order_no || row.id || "订单"; const progress = progressFor(row); const items = (row.lines || []).map((line) => `${line.name || line.itemKey || "物品"} ${line.quantity || 0} 件`).join(" · ") || "待补充物品"; return <article className="procurement-card" key={id}><div className="procurement-card-head"><div><span className="procurement-id">{id}</span><h3>团队采购订单</h3><p>{items}</p></div><span className="status-pill neutral">{statusLabel(row.status)}</span></div><div className="procurement-progress"><div><span>交付进度</span><b>{progress}%</b></div><div className="progress-line"><i style={{ width: `${progress}%` }} /></div><small>创建时间：{row.created_at || row.updated_at || "待记录"}</small></div><div className="procurement-actions"><button type="button" className="workspace-outline-action" onClick={() => setNotice(`${id} 的真实订单明细已载入。当前接单策略：${row.allow_multiple_providers === false ? "单人交付" : "允许多人按数量接单"}。`)}>查看接单策略 <ArrowRight className="size-3.5" /></button><button type="button" className="workspace-text-action" onClick={() => setNotice(`订单 ${id} 当前状态：${statusLabel(row.status)}。`)}>查看明细</button></div></article>; })}{!loading && orders.length === 0 && <div className="workspace-empty" role="status">没有真实采购订单记录</div>}</div></section><aside className="workspace-aside"><section className="workspace-panel"><PanelTitle kicker="PROCUREMENT SUMMARY" title="采购总览" icon={<ShoppingBag className="size-4 market-gold" />} /><div className="summary-stat-grid"><Metric label="订单数量" value={String(orders.length)} /><Metric label="待验收" value={String(orders.filter((row) => row.status === "delivered").length)} /><Metric label="累计物品行" value={String(orders.reduce((sum, row) => sum + (row.lines?.length || 0), 0))} /></div><p className="workspace-help">交付进度按实际交付批次计算。下单时可选择单人交付或允许多人接单，并设置最多人数和最低接单量。</p></section><section className="workspace-panel"><PanelTitle kicker="SETTLEMENT" title="结算提示" icon={<Coins className="size-4 market-cyan" />} /><p className="workspace-help">选择积分结算后，请不要再次使用银币支付同一批次。价格未同步的订单会停留在草稿状态，不能公开接单。</p></section></aside>{createOpen && <div className="workspace-modal-backdrop" role="presentation" onClick={() => !createPending && setCreateOpen(false)}><section className="workspace-modal workspace-modal-wide" role="dialog" aria-modal="true" aria-labelledby="create-order-title" aria-describedby="create-order-description" tabIndex={-1} onKeyDown={trapDialogTab} onClick={(event) => event.stopPropagation()}><div className="workspace-modal-head"><div><span className="market-kicker">CREATE PROCUREMENT</span><h2 id="create-order-title">创建团队采购单</h2></div><button type="button" className="workspace-text-action" onClick={() => !createPending && setCreateOpen(false)} disabled={createPending}>关闭</button></div><p id="create-order-description" className="workspace-help">填写物品、数量、单价和接单策略。服务器会再次核验目录、价格与身份资格。</p><div className="workspace-form-grid"><label className="workspace-field-label" htmlFor="procurement-name">物品名称<input id="procurement-name" ref={createNameRef} className="workspace-number-input" value={draft.name} required onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="例如：铁锭" /></label><label className="workspace-field-label" htmlFor="procurement-item-key">目录 itemKey<input id="procurement-item-key" className="workspace-number-input" value={draft.itemKey} required onChange={(event) => setDraft({ ...draft, itemKey: event.target.value })} placeholder="例如：material:铁矿:2.0" /></label><label className="workspace-field-label" htmlFor="procurement-quantity">数量<input id="procurement-quantity" className="workspace-number-input" type="number" step="1" min="1" value={draft.quantity} required onChange={(event) => setDraft({ ...draft, quantity: event.target.value })} /></label><label className="workspace-field-label" htmlFor="procurement-unit-silver">单价（银币）<input id="procurement-unit-silver" className="workspace-number-input" type="number" step="1" min="0" value={draft.unitSilver} required onChange={(event) => setDraft({ ...draft, unitSilver: event.target.value })} placeholder="服务端会优先重算" /></label><label className="workspace-field-label" htmlFor="procurement-settlement">结算方式<select id="procurement-settlement" className="workspace-number-input" value={draft.settlementMethod} onChange={(event) => setDraft({ ...draft, settlementMethod: event.target.value as "silver" | "points" })}><option value="silver">银币</option><option value="points">积分</option></select></label><label className="workspace-field-label" htmlFor="procurement-min-quantity">最低接单量<input id="procurement-min-quantity" className="workspace-number-input" type="number" step="1" min="1" value={draft.minClaimQuantity} required onChange={(event) => setDraft({ ...draft, minClaimQuantity: event.target.value })} /></label></div><label className="workspace-check-row"><input type="checkbox" checked={draft.allowMultipleProviders} onChange={(event) => setDraft({ ...draft, allowMultipleProviders: event.target.checked })} />允许多人按数量接单</label>{draft.allowMultipleProviders && <label className="workspace-field-label" htmlFor="procurement-max-providers">最多服务者人数（留空表示不设上限）<input id="procurement-max-providers" className="workspace-number-input" type="number" step="1" min="1" max="100" value={draft.maxProviders} onChange={(event) => setDraft({ ...draft, maxProviders: event.target.value })} /></label>}<div className="workspace-modal-actions"><button type="button" className="workspace-secondary" onClick={() => !createPending && setCreateOpen(false)} disabled={createPending}>取消</button><button type="button" className="workspace-primary" onClick={submitOrder} disabled={createPending} aria-busy={createPending}>{createPending ? "创建中…" : "创建采购单"}</button></div></section></div>}</div>;
}

function MaterialsView({ setNotice }: { setNotice: (value: string) => void }) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<CatalogLibraryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    fetch(`/api/alliance/catalog/items?q=${encodeURIComponent(query)}`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      const payload = await response.json().catch(() => null);
      if (!response.ok) { setError(payload?.error || "材料与装备目录暂时无法读取"); return; }
      setRows(Array.isArray(payload?.data) ? payload.data.filter((row: CatalogLibraryRow) => row.kind === "material" || row.kind === "equipment") : []);
      setError("");
    }).catch((reason) => { if (reason?.name !== "AbortError") setError("材料目录接口暂时不可用，请稍后重试"); }).finally(() => setLoading(false));
    return () => controller.abort();
  }, [query]);
  return <div className="workspace-grid"><section className="workspace-panel"><div className="workspace-panel-toolbar"><label className="workspace-search"><Search className="size-4" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索材料、装备、类别或来源" aria-label="搜索材料、装备、类别或来源" /><kbd>/</kbd></label><div className="workspace-toolbar-actions"><button type="button" onClick={() => setNotice("筛选条件已打开。目录筛选按名称、分类和来源执行。")}><Filter className="size-3.5" />筛选</button><button type="button" onClick={() => setNotice("导出功能会在确定筛选条件后生成当前目录结果。")}><ArrowDownToLine className="size-3.5" />导出</button></div></div>{error && <div className="workspace-callout" role="status"><LockKeyhole className="size-4" />{error}</div>}<div className="workspace-table-wrap"><table className="workspace-table"><thead><tr><th>物品</th><th>类型</th><th>当前价格</th><th>目录状态</th><th>来源</th></tr></thead><tbody>{loading ? <tr><td colSpan={5}>正在读取万事屋材料与装备目录…</td></tr> : rows.map((row) => { const price = row.price == null ? "待同步" : `${Math.round(Number(row.price)).toLocaleString("zh-CN")} 银币`; return <tr key={`${row.kind}-${row.id}`}><td><strong>{row.name || "未命名物品"}</strong></td><td>{row.category || (row.kind === "equipment" ? "装备" : "材料")}</td><td className="workspace-number">{price}</td><td><span className={row.price == null ? "status-pill warm" : "status-pill verified"}>{row.price == null ? "价格待同步" : "已导入"}</span></td><td>{row.source || "万事屋目录"}<small>{row.updatedAt ? `更新于 ${row.updatedAt}` : "仅目录数据"}</small></td></tr>; })}</tbody></table>{!loading && rows.length === 0 && <div className="workspace-empty" role="status">没有匹配的材料或装备目录记录</div>}</div></section><aside className="workspace-aside"><section className="workspace-panel recognition-card" id="recognition"><PanelTitle kicker="READ ONLY AI" title="材料截图识别" icon={<ImageIcon className="size-4 market-cyan" />} /><div className="recognition-drop"><ImageIcon className="size-6" /><strong>拖入游戏截图</strong><small>只返回候选物品、数量和置信度</small><Link href="/materials/recognize" className="workspace-outline-action">选择图片 <ArrowRight className="size-3.5" /></Link></div></section><section className="workspace-panel"><PanelTitle kicker="LIBRARY RULES" title="材料库规则" icon={<FileText className="size-4 market-gold" />} /><SettingRow label="未知价格" value="显示待同步" /><SettingRow label="装备品质" value="不参与数量验收" /><SettingRow label="识别写入" value="必须人工确认" /></section></aside></div>;
}

function OrdersView({ setNotice }: { setNotice: (value: string) => void }) {
  const [tab, setTab] = useState("全部");
  const [remoteRows, setRemoteRows] = useState<AllianceOrderRow[]>([]);
  const [pointsBalance, setPointsBalance] = useState<number | null>(null);
  const [ledgerReady, setLedgerReady] = useState(true);
  const [ordersReady, setOrdersReady] = useState(true);
  const [actionPending, setActionPending] = useState(false);
  const [ratingTarget, setRatingTarget] = useState<{ order: AllianceOrderRow; providerId: string } | null>(null);
  const [ratingStars, setRatingStars] = useState(5);
  const [ratingTemplates, setRatingTemplates] = useState<string[]>([]);
  const tabs = ["全部", "待验收", "进行中", "已完成"];
  useEffect(() => {
    Promise.all([
      fetch("/api/alliance/orders", { cache: "no-store" }).then((response) => response.ok ? response.json() : null),
      fetch("/api/alliance/points", { cache: "no-store" }).then((response) => response.ok ? response.json() : null),
    ]).then(([orderPayload, pointsPayload]) => {
      if (Array.isArray(orderPayload?.data)) setRemoteRows(orderPayload.data as AllianceOrderRow[]);
      else if (orderPayload?.error) setOrdersReady(false);
      if (pointsPayload?.data?.snapshot) setPointsBalance(Number(pointsPayload.data.snapshot.balance) || 0);
      else if (pointsPayload?.error) setLedgerReady(false);
    }).catch(() => { setLedgerReady(false); setOrdersReady(false); });
  }, []);
  const statusLabel = (status?: string) => ({ draft: "待补全价格", open: "开放接单", partially_assigned: "部分接单", in_progress: "交付中", delivered: "待验收", completed: "已完成", cancelled: "已取消" }[status || ""] || "待确认");
  const rows = tab === "全部" ? remoteRows : remoteRows.filter((row) => tab === "待验收" ? row.status === "delivered" : tab === "进行中" ? ["open", "partially_assigned", "in_progress"].includes(row.status || "") : row.status === "completed");
  const completeOrder = async (row: AllianceOrderRow) => {
    const id = row.id || row.order_no || "";
    if (!id) return;
    setActionPending(true);
    try {
      const response = await fetch("/api/alliance/orders/" + encodeURIComponent(id), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "complete" }) });
      const payload = await response.json().catch(() => null);
      setNotice(response.ok ? (row.order_no || id) + " 已确认完成，结算流水已由服务端记录。" : (payload?.error || "确认完成失败，请确认所有批次已交付。"));
      if (response.ok) window.location.reload();
    } finally {
      setActionPending(false);
    }
  };
  const submitBuyerRating = async () => {
    if (!ratingTarget) return;
    const id = ratingTarget.order.id || ratingTarget.order.order_no || "";
    setActionPending(true);
    try {
      const response = await fetch("/api/alliance/ratings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: id, targetId: ratingTarget.providerId, targetRole: "provider", stars: ratingStars, selectedTemplateIds: ratingTemplates }) });
      const payload = await response.json().catch(() => null);
      setNotice(response.ok ? "服务者评价已提交，固定模板和评分已记录。" : (payload?.error || "评价提交失败，请刷新后重试。"));
      if (response.ok) setRatingTarget(null);
    } finally {
      setActionPending(false);
    }
  };
  return <div className="workspace-grid"><section className="workspace-panel"><div className="workspace-panel-toolbar"><div className="workspace-tabs" role="tablist" aria-label="订单状态">{tabs.map((item) => <button type="button" role="tab" aria-selected={tab === item} key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}</div><button type="button" className="workspace-filter-button" onClick={() => setNotice("订单筛选会按状态和交付进度执行。当前已按所选订单状态展示记录。")}><Filter className="size-3.5" />筛选</button></div>{!ledgerReady && <div className="workspace-callout"><LockKeyhole className="size-4" />积分台账迁移尚未执行，当前订单页不展示预览数据，请先运行联盟迁移。</div>}{!ordersReady && <div className="workspace-callout"><LockKeyhole className="size-4" />订单接口暂时不可用或尚未登录，当前页面不会填充演示订单。</div>}<div className="order-list">{rows.map((row) => { const id = row.order_no || row.id || "订单"; const title = row.lines?.[0]?.name || "团队采购"; const quantity = row.lines?.reduce((sum, line) => sum + Number(line.quantity || 0), 0) || 0; const providers = Array.from(new Set((row.assignments || []).filter((assignment) => assignment.status !== "cancelled" && assignment.providerId).map((assignment) => String(assignment.providerId)))); return <article className="order-row" key={id}><div className="order-icon"><ClipboardList className="size-4" /></div><div className="order-main"><div><span className="order-id">{id}</span><strong>{title}</strong></div><p>需求方 · {quantity.toLocaleString("zh-CN")} 件 · 服务者 {providers.length || "待接单"} 人</p><small>{row.updated_at || row.created_at || "刚刚"}</small></div><div className="order-status"><span className={"status-pill " + (row.status === "completed" ? "verified" : row.status === "delivered" ? "warm" : "neutral")}>{statusLabel(row.status)}</span>{row.status === "delivered" && <button type="button" className="workspace-outline-action" onClick={() => completeOrder(row)} disabled={actionPending}>确认完成 <Check className="size-3.5" /></button>}{row.status === "delivered" && <button type="button" className="workspace-text-action" onClick={() => setNotice("如交付数量或物品不符，请联系平台处理争议。当前系统不会伪造拒收状态，也不会在未接入争议审计表前自动改写结算。")}>联系平台处理</button>}{row.status === "completed" && providers.map((providerId) => <button type="button" className="workspace-text-action" key={providerId} onClick={() => { setRatingTarget({ order: row, providerId }); setRatingStars(5); setRatingTemplates([]); }}>评价服务者 <MessageSquare className="size-3.5" /></button>)}</div></article>; })}</div>{rows.length === 0 && <div className="workspace-empty" role="status">这个状态下没有真实订单记录</div>}</section><aside className="workspace-aside"><section className="workspace-panel"><PanelTitle kicker="SETTLEMENT LEDGER" title="积分和银币" icon={<Coins className="size-4 market-gold" />} /><div className="summary-stat-grid"><Metric label="可用积分" value={pointsBalance == null ? "待同步" : pointsBalance.toLocaleString("zh-CN")} /><Metric label="待结算" value="待确认" /><Metric label="本月服务" value="待统计" /></div><Link href="/profile" className="workspace-outline-action block-action">查看账户和兑换 <ArrowRight className="size-3.5" /></Link></section><section className="workspace-panel"><PanelTitle kicker="RATING" title="待评价" icon={<MessageSquare className="size-4 market-cyan" />} /><p className="workspace-help">完成订单后可提交五星评分和固定勾选评论，评论展示时必须显示评论人。</p><button type="button" className="workspace-outline-action" onClick={() => setNotice("请在已完成订单的服务者行内提交评价。评价仅支持五星和固定勾选评论，并显示评价人。")}>查看已完成订单 <ArrowRight className="size-3.5" /></button></section></aside>{ratingTarget && <RatingDialog title="评价服务者" templates={providerRatingTemplates} stars={ratingStars} selected={ratingTemplates} pending={actionPending} onStarsChange={setRatingStars} onSelectedChange={setRatingTemplates} onClose={() => !actionPending && setRatingTarget(null)} onSubmit={submitBuyerRating} />}</div>;
}
function ProfileView({ setNotice }: { setNotice: (value: string) => void }) {
  const [kook, setKook] = useState<{ configured: boolean; binding: { joined_guild: boolean; guild_name: string; kook_username: string } | null } | null>(null);
  const [identity, setIdentity] = useState<{ game_id?: string; current_guild?: string; guild_visible?: boolean; status?: string } | null>(null);
  useEffect(() => {
    let active = true;
    fetch("/api/kook/status", { cache: "no-store" }).then((response) => response.json()).then((payload) => {
      if (active && payload?.data) setKook({ configured: Boolean(payload.data.config?.configured), binding: payload.data.binding ?? null });
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => {
    fetch("/api/alliance/identity", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((payload) => { if (payload?.data) setIdentity(payload.data); }).catch(() => undefined);
  }, []);
  const kookDetail = !kook ? "正在读取 KOOK 绑定状态" : !kook.configured ? "等待平台配置 KOOK OAuth" : kook.binding?.joined_guild ? `已绑定 ${kook.binding.kook_username || "KOOK 用户"} · 已加入 ${kook.binding.guild_name}` : kook.binding ? "已绑定 KOOK · 尚未加入服务频道" : "尚未绑定 KOOK 身份";
  const kookAction = kook?.binding?.joined_guild ? "管理频道" : "去绑定";
  const bindKook = () => { if (kook?.configured) window.location.href = "/api/kook/oauth/start"; else setNotice("KOOK OAuth 尚未配置，凭据注入后即可从这里完成绑定。"); };
  const identityStatus = identity?.status === "verified" ? "游戏身份已验证" : identity?.status === "pending" ? "身份审核中" : identity?.status === "rejected" ? "身份需要重新提交" : "尚未提交游戏身份";
  return <div className="workspace-grid"><section className="workspace-panel"><PanelTitle kicker="VERIFIED IDENTITY" title="我的身份" icon={<BadgeCheck className="size-4 market-cyan" />} /><div className="profile-identity"><div className="profile-avatar">万</div><div><h2>当前登录用户</h2><p>游戏 ID：{identity?.game_id || "待提交"} · 当前工会：{identity?.guild_visible ? (identity.current_guild || "未填写") : "选择隐藏"}</p><span className={`status-pill ${identity?.status === "verified" ? "verified" : "warm"}`}><Check className="size-3" />{identityStatus}</span></div></div><div className="settings-grid"><SettingCard icon={<ShieldCheck className="size-4" />} title="游戏身份" detail={identity ? `${identityStatus} · ${identity.current_guild || "未填写当前工会"}` : "正在读取身份状态"} action="重新验证" onAction={() => setNotice("身份提交表单将在下一步打开。提交后会进入人工审核，不会自动获得服务资格。")} /><SettingCard icon={<MessageSquare className="size-4" />} title="KOOK 绑定" detail={kookDetail} action={kookAction} onAction={bindKook} /><SettingCard icon={<UserRound className="size-4" />} title="公开范围" detail={identity?.guild_visible ? "当前工会公开" : "当前工会隐藏"} action="编辑" onAction={() => setNotice("公开范围设置会在身份编辑表单中保存。")} /><SettingCard icon={<Coins className="size-4" />} title="默认结算" detail="积分结算提示已开启" action="修改" onAction={() => setNotice("结算方式在每笔订单创建时确认，默认偏好只影响表单预选。")} /></div></section><aside className="workspace-aside"><section className="workspace-panel"><PanelTitle kicker="FAVORITES" title="我的收藏" icon={<Sparkles className="size-4 market-gold" />} /><div className="favorite-list"><div><strong>目录查询</strong><small>收藏功能将在登录状态下保存</small></div><div><strong>采购模板</strong><small>创建真实采购单后可复用</small></div></div><button type="button" className="workspace-outline-action" onClick={() => setNotice("收藏和偏好保存接口待接入后端，当前不会伪造保存成功。")}>管理收藏 <ArrowRight className="size-3.5" /></button></section><section className="workspace-panel"><PanelTitle kicker="SERVICE PREFERENCES" title="服务偏好" icon={<Settings2 className="size-4 market-cyan" />} /><SettingRow label="接受匿名需求" value="由服务者选择" /><SettingRow label="每日接单上限" value="由后台配置" /><SettingRow label="通知提醒" value="KOOK + 站内" /></section></aside></div>;
}

function PartnerView() {
  const [targetMemberId, setTargetMemberId] = useState("");
  const [action, setAction] = useState<"issue_silver" | "issue_material" | "redeem">("issue_silver");
  const [silver, setSilver] = useState("");
  const [points, setPoints] = useState("");
  const [itemKey, setItemKey] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unitSilver, setUnitSilver] = useState("");
  const [memo, setMemo] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const submitEntry = async () => {
    const memberId = Number(targetMemberId);
    const payload: Record<string, unknown> = { action, targetMemberId: memberId, sourceRef: "partner-console:" + String(memberId) + ":" + String(Date.now()), idempotencyKey: "partner-" + String(memberId) + "-" + String(Date.now()), memo };
    if (!Number.isSafeInteger(memberId) || memberId <= 0) { setNotice("请填写有效的目标会员 ID。"); return; }
    if (action === "issue_silver") payload.silver = Number(silver);
    if (action === "issue_material") { payload.itemKey = itemKey.trim(); payload.quantity = Number(quantity); payload.unitSilver = Number(unitSilver); }
    if (action === "redeem") { payload.points = Number(points); payload.metadata = { redemptionItemKey: itemKey.trim(), redemptionQuantity: Number(quantity) || null }; }
    setPending(true);
    try {
      const response = await fetch("/api/alliance/points", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json().catch(() => null);
      setNotice(response.ok ? "积分台账已写入，目标账户和幂等键已记录。" : (result?.error || "积分台账写入失败，请检查权限和迁移状态。"));
      if (response.ok) { setSilver(""); setPoints(""); setItemKey(""); setQuantity(""); setUnitSilver(""); setMemo(""); }
    } finally {
      setPending(false);
    }
  };
  return <div className="workspace-grid"><section className="workspace-panel"><PanelTitle kicker="PARTNER ASSETS" title="合作伙伴资产快照" icon={<ShieldCheck className="size-4 market-cyan" />} /><div className="partner-metrics"><Metric label="已注资物资折算" value="待同步" /><Metric label="有效积分池" value="待同步" /><Metric label="可兑换额度" value="待同步" /><Metric label="注资比例上限" value="后台配置" /></div><div className="workspace-callout"><LockKeyhole className="size-4" />合作伙伴资产只在授权模块和受限区域展示。完成合作伙伴迁移与权限绑定后，这里会读取真实注资流水，不展示演示余额。</div><div className="workspace-panel-head"><div><span className="market-kicker">POINT LEDGER ENTRY</span><h2>合作伙伴注资与兑换</h2></div><Coins className="size-4 market-gold" /></div><p className="workspace-help">仅管理员可提交。银币按 10,000 银币 = 1 积分写入目标账户。物资注资按后台核准的市场单价折算。兑换会扣除目标账户积分，所有写入使用幂等键。兑换物品和数量写入 metadata，实际出库仍需平台人员审核。</p>{notice && <div className="workspace-callout success" role="status">{notice}</div>}<div className="workspace-form-grid"><label className="workspace-field-label" htmlFor="partner-member-id">目标会员 ID<input id="partner-member-id" className="workspace-number-input" type="number" min="1" value={targetMemberId} onChange={(event) => setTargetMemberId(event.target.value)} /></label><label className="workspace-field-label" htmlFor="partner-entry-action">流水类型<select id="partner-entry-action" className="workspace-number-input" value={action} onChange={(event) => setAction(event.target.value as typeof action)}><option value="issue_silver">银币注资</option><option value="issue_material">物资注资</option><option value="redeem">积分兑换（扣除）</option></select></label>{action === "issue_silver" && <label className="workspace-field-label" htmlFor="partner-silver">银币金额<input id="partner-silver" className="workspace-number-input" type="number" min="10000" step="10000" value={silver} onChange={(event) => setSilver(event.target.value)} placeholder="至少 10000" /></label>}{action === "issue_material" && <><label className="workspace-field-label" htmlFor="partner-item-key">物品 itemKey<input id="partner-item-key" className="workspace-number-input" value={itemKey} onChange={(event) => setItemKey(event.target.value)} /></label><label className="workspace-field-label" htmlFor="partner-quantity">数量<input id="partner-quantity" className="workspace-number-input" type="number" min="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label><label className="workspace-field-label" htmlFor="partner-unit-silver">核准单价（银币）<input id="partner-unit-silver" className="workspace-number-input" type="number" min="1" value={unitSilver} onChange={(event) => setUnitSilver(event.target.value)} /></label></>}{action === "redeem" && <><label className="workspace-field-label" htmlFor="partner-points">兑换积分数量<input id="partner-points" className="workspace-number-input" type="number" min="1" value={points} onChange={(event) => setPoints(event.target.value)} /></label><label className="workspace-field-label" htmlFor="partner-redeem-item-key">兑换物品 itemKey（可选）<input id="partner-redeem-item-key" className="workspace-number-input" value={itemKey} onChange={(event) => setItemKey(event.target.value)} /></label><label className="workspace-field-label" htmlFor="partner-redeem-quantity">兑换数量（可选）<input id="partner-redeem-quantity" className="workspace-number-input" type="number" min="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label></>}<label className="workspace-field-label" htmlFor="partner-memo">备注（可选）<input id="partner-memo" className="workspace-number-input" value={memo} onChange={(event) => setMemo(event.target.value)} maxLength={255} /></label></div><button type="button" className="workspace-primary" onClick={submitEntry} disabled={pending}>{pending ? "写入中…" : "写入积分台账"}</button></section><aside className="workspace-aside"><section className="workspace-panel"><PanelTitle kicker="REVENUE SPLIT" title="分配规则" icon={<Coins className="size-4 market-gold" />} /><SplitBar label="平台运营费" value="30%" /><SplitBar label="发展与福利" value="20%" /><SplitBar label="合作伙伴分成" value="50%" /><p className="workspace-help">个人、团队和服务用户的积分不参与收益分成，只有合作伙伴按有效积分池比例参与。</p></section><section className="workspace-panel"><PanelTitle kicker="AUTHORIZED MODULES" title="我的授权模块" icon={<LockKeyhole className="size-4 market-cyan" />} /><SettingRow label="服务交付" value="等待授权" /><SettingRow label="物资兑换" value="等待授权" /><SettingRow label="受限仓储" value="仅受限可见" /><SettingRow label="平台分成" value="只读快照" /></section></aside></div>;
}
function ConsoleView({ setNotice }: { setNotice: (value: string) => void }) {
  const modules = [["服务市场", "已启用", "公开"], ["团队采购", "已启用", "已验证用户"], ["材料识别", "只读", "已验证用户"], ["积分兑换", "审核中", "合作伙伴"], ["合作伙伴后台", "已启用", "内部"], ["冲突性服务", "禁用", "不公开"]];
  const [summary, setSummary] = useState<{ connected: boolean; sources: { name: string; count: number; connected: boolean }[] } | null>(null);
  useEffect(() => {
    fetch("/api/alliance/catalog/summary", { cache: "no-store" }).then((response) => response.json()).then((payload) => {
      if (payload?.data) setSummary(payload.data);
    }).catch(() => undefined);
  }, []);
  const connectedCount = summary?.sources.filter((source) => source.connected).length ?? 0;
  const totalSources = summary?.sources.length ?? 6;
  const equipmentCount = summary?.sources.find((source) => source.name === "equipment")?.count;
  const goodsCount = summary?.sources.find((source) => source.name === "goods")?.count;
  return <div className="workspace-grid"><section className="workspace-panel"><PanelTitle kicker="OPERATIONS OVERVIEW" title="平台运行概览" icon={<PanelLeft className="size-4 market-gold" />} /><div className="console-stat-grid"><Metric label="待审核身份" value="待读取" /><Metric label="开放服务" value="待读取" /><Metric label="材料与装备源" value={summary ? `${connectedCount}/${totalSources}` : "读取中"} /><Metric label="风险提示" value="待审计" /></div><div className="queue-list"><QueueRow icon={<BadgeCheck className="size-4" />} title="游戏身份和 KOOK 验证" detail="需要接入真实审核队列后显示" action="去审核" onAction={() => setNotice("身份审核队列将在后端审核接口接入后开放。")}/><QueueRow icon={<Truck className="size-4" />} title="服务订单异常" detail="需要接入真实订单统计后显示" action="查看" onAction={() => setNotice("订单异常列表将在订单与交付统计接入后开放。")}/><QueueRow icon={<MessageSquare className="size-4" />} title="评价模板维护" detail="固定模板已锁定，等级统计待接入" action="配置" onAction={() => setNotice("固定评价模板已锁定，后续只配置模板版本和生效时间。")}/></div></section><aside className="workspace-aside"><section className="workspace-panel"><PanelTitle kicker="MODULE REGISTRY" title="模块注册表" icon={<Settings2 className="size-4 market-cyan" />} /><div className="module-list">{modules.map(([name, status, access]) => <div className="module-row" key={name}><span><strong>{name}</strong><small>{access}</small></span><span className={status === "禁用" ? "status-pill neutral" : status === "审核中" ? "status-pill warm" : "status-pill verified"}>{status}</span></div>)}<div className="module-row"><span><strong>万事屋材料库</strong><small>{goodsCount == null ? "等待数据" : `${goodsCount} 件物品 · ${equipmentCount ?? 0} 件装备`}</small></span><span className={summary?.connected ? "status-pill verified" : "status-pill warm"}>{summary?.connected ? "已连接" : "待检查"}</span></div></div></section><section className="workspace-panel"><PanelTitle kicker="SECURITY GATE" title="安全审查状态" icon={<LockKeyhole className="size-4 market-gold" />} /><div className="security-score"><strong>生产门禁</strong><span>以验收报告为准</span></div><p className="workspace-help">平台会在迁移、KOOK、价格源、密钥、网关和审计日志全部就绪后开放正式服务。</p></section></aside></div>;
}

function PanelTitle({ kicker, title, icon }: { kicker: string; title: string; icon: ReactNode }) { return <div className="workspace-panel-head"><div><span className="market-kicker">{kicker}</span><h2>{title}</h2></div>{icon}</div>; }
function RatingDialog({ title, templates, stars, selected, pending, onStarsChange, onSelectedChange, onClose, onSubmit }: { title: string; templates: readonly (readonly [string, string])[]; stars: number; selected: string[]; pending: boolean; onStarsChange: (value: number) => void; onSelectedChange: (value: string[]) => void; onClose: () => void; onSubmit: () => void }) {
  const toggleTemplate = (id: string) => onSelectedChange(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]);
  return <div className="workspace-modal-backdrop" role="presentation" onClick={onClose}><section className="workspace-modal workspace-modal-wide" role="dialog" aria-modal="true" aria-labelledby="rating-dialog-title" onKeyDown={trapDialogTab} onClick={(event) => event.stopPropagation()}><div className="workspace-modal-head"><div><span className="market-kicker">FIXED TEMPLATE RATING</span><h2 id="rating-dialog-title">{title}</h2></div><button type="button" className="workspace-text-action" onClick={onClose} disabled={pending}>关闭</button></div><p className="workspace-help">评价人会随登录账户记录。评论只能勾选固定模板，提交后会显示评价人，不能自由编辑文字。</p><div className="rating-stars" role="radiogroup" aria-label="五星评分">{[1, 2, 3, 4, 5].map((value) => <button type="button" key={value} className={value <= stars ? "rating-star active" : "rating-star"} role="radio" aria-checked={stars === value} onClick={() => onStarsChange(value)} aria-label={`${value} 星`}>★</button>)}</div><div className="rating-template-list">{templates.map(([id, label]) => <label className="workspace-check-row" key={id}><input type="checkbox" checked={selected.includes(id)} onChange={() => toggleTemplate(id)} />{label}</label>)}</div><div className="workspace-modal-actions"><button type="button" className="workspace-secondary" onClick={onClose} disabled={pending}>取消</button><button type="button" className="workspace-primary" onClick={onSubmit} disabled={pending} aria-busy={pending}>{pending ? "提交中…" : "提交评价"}</button></div></section></div>;
}
function trapDialogTab(event: ReactKeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab") return;
  const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'));
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
function Metric({ label, value }: { label: string; value: string }) { return <div className="workspace-metric"><small>{label}</small><strong>{value}</strong></div>; }
function Freshness({ status, label }: { status: MarketItem["status"]; label: string }) { return <span className={`market-age ${status}`}><i />{label}</span>; }
function SettingRow({ label, value }: { label: string; value: string }) { return <div className="workspace-setting-row"><span>{label}</span><b>{value}</b><ChevronDown className="size-3.5" /></div>; }
function SettingCard({ icon, title, detail, action, onAction }: { icon: ReactNode; title: string; detail: string; action: string; onAction?: () => void }) { return <div className="setting-card"><span className="setting-card-icon">{icon}</span><div><strong>{title}</strong><small>{detail}</small></div><button type="button" onClick={onAction}>{action}</button></div>; }
function SplitBar({ label, value }: { label: string; value: string }) { return <div className="split-bar-row"><div><span>{label}</span><b>{value}</b></div><div className="split-bar"><i style={{ width: value }} /></div></div>; }
function QueueRow({ icon, title, detail, action, onAction }: { icon: ReactNode; title: string; detail: string; action: string; onAction?: () => void }) { return <div className="queue-row"><span className="queue-icon">{icon}</span><span><strong>{title}</strong><small>{detail}</small></span><button type="button" onClick={onAction}>{action}<ArrowRight className="size-3.5" /></button></div>; }

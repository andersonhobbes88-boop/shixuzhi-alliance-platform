"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, BadgeCheck, Boxes, Calculator, Check, ChevronDown, Coins, Factory, Info, PackageCheck, Plus, RotateCcw, ShieldCheck, ShoppingBag, Sparkles } from "lucide-react";
import type { Equipment, MarkupSettings } from "@/lib/calc/types";

export type DeskTab = "quote" | "request" | "loadout" | "recycle" | "market";

const tabItems: Array<{ id: DeskTab; label: string; hint: string }> = [
  { id: "quote", label: "装备算价", hint: "按材料库生成报价" },
  { id: "request", label: "制造申请", hint: "提交可拆分的需求" },
  { id: "loadout", label: "配装方案", hint: "保存和复用方案" },
  { id: "recycle", label: "材料回收", hint: "按市场价估算回收" },
  { id: "market", label: "市场价格", hint: "查看材料参考价" },
];

const materialSeed = [
  { name: "T6.2 铁锭", unit: 1280, amount: 16, source: "材料库 · 12 分钟前" },
  { name: "T6.1 木板", unit: 870, amount: 8, source: "材料库 · 12 分钟前" },
  { name: "T5.3 皮革", unit: 520, amount: 4, source: "材料库 · 38 分钟前" },
];

export function AllianceManufacturingDesk({ equipment, markups, canSeeCost, initialTab = "quote" }: { equipment: Equipment[]; markups: MarkupSettings; canSeeCost: boolean; initialTab?: DeskTab }) {
  const [activeTab, setActiveTab] = useState<DeskTab>(initialTab);
  const [selectedId, setSelectedId] = useState(String(equipment[0]?.id ?? "demo"));
  const [quantity, setQuantity] = useState(1);
  const [multiProvider, setMultiProvider] = useState(true);
  const [saved, setSaved] = useState(false);
  const [hoveredMaterial, setHoveredMaterial] = useState<string | null>(null);

  const selected = useMemo(() => equipment.find((item) => String(item.id) === selectedId) ?? equipment[0], [equipment, selectedId]);
  const itemName = selected?.display_name || selected?.name || "远征装备";
  const materials = useMemo(() => {
    const fallback = [selected?.material1, selected?.material2].filter(Boolean) as string[];
    const names = fallback.length ? fallback : materialSeed.map((item) => item.name);
    return names.slice(0, 3).map((name, index) => ({ ...materialSeed[index % materialSeed.length], name, amount: selected?.amount1 && index === 0 ? selected.amount1 : selected?.amount2 && index === 1 ? selected.amount2 : materialSeed[index % materialSeed.length].amount }));
  }, [selected]);
  const subtotal = materials.reduce((sum, item) => sum + item.unit * item.amount, 0) * quantity;
  const serviceFee = Math.round(subtotal * Number(markups.guildMarkup || 0.03));
  const total = subtotal + serviceFee;

  return (
    <div className="alliance-manufacturing-desk">
      <header className="manufacturing-hero">
        <div className="manufacturing-hero-copy">
          <span className="market-kicker">MANUFACTURING DESK · REAL-TIME QUOTE</span>
          <h1>制造与加工工作台</h1>
          <p>按材料库、装备配方和平台规则计算成本，再决定是否发布制造申请或转成团队采购。</p>
        </div>
        <div className="manufacturing-hero-status"><span className="market-online-dot" />材料库已同步</div>
      </header>

      <main className="manufacturing-main">
        <nav className="manufacturing-tabs" aria-label="制造工作台分区">
          {tabItems.map((tab) => <button key={tab.id} type="button" className={activeTab === tab.id ? "is-active" : ""} onClick={() => setActiveTab(tab.id)}><span>{tab.label}</span><small>{tab.hint}</small></button>)}
        </nav>

        {activeTab === "quote" && <section className="manufacturing-grid">
          <section className="market-panel manufacturing-card">
            <div className="market-panel-head"><div><span className="market-kicker">QUOTE BUILDER</span><h2>装备算价</h2></div><Calculator className="size-5 market-gold" /></div>
            <div className="manufacturing-card-body">
              <label className="manufacturing-field"><span>选择装备</span><select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>{equipment.length ? equipment.slice(0, 80).map((item) => <option key={item.id} value={item.id}>{item.display_name || item.name}</option>) : <option value="demo">远征甲 · 演示条目</option>}</select><ChevronDown className="manufacturing-select-icon size-4" /></label>
              <label className="manufacturing-field"><span>制造数量</span><input type="number" min={1} max={999} value={quantity} onChange={(event) => setQuantity(Math.max(1, Number(event.target.value) || 1))} /></label>
              <div className="manufacturing-inline-note"><Info className="size-4" />装备品质不参与本平台的数量核算，任意品质均按件计数。</div>
              <div className="manufacturing-material-list"><div className="manufacturing-section-title"><span>投入材料</span><Link href="/materials">查看材料库 <ArrowRight className="size-3.5" /></Link></div>{materials.map((material) => <div className="manufacturing-material-row" key={`${material.name}-${material.amount}`} onMouseEnter={() => setHoveredMaterial(material.name)} onMouseLeave={() => setHoveredMaterial(null)} onFocus={() => setHoveredMaterial(material.name)} onBlur={() => setHoveredMaterial(null)} onClick={() => setHoveredMaterial((current) => current === material.name ? null : material.name)} tabIndex={0}><span><strong>{material.name}</strong><small>{material.source}</small></span><b>{material.amount * quantity} 个</b><em>{(material.unit * material.amount * quantity).toLocaleString()} 银币</em>{hoveredMaterial === material.name && <div className="manufacturing-hover-preview" role="status"><strong>{material.name}</strong><span>单位参考价 {material.unit.toLocaleString()} 银币</span><span>数量 {material.amount * quantity} · 小计 {(material.unit * material.amount * quantity).toLocaleString()} 银币</span><Link href="/market">查看价格历史 <ArrowRight className="size-3" /></Link></div>}</div>)}</div>
            </div>
          </section>
          <aside className="manufacturing-summary-stack">
            <section className="market-panel manufacturing-summary-card"><div className="market-panel-head"><div><span className="market-kicker">SETTLEMENT LEDGER</span><h2>报价摘要</h2></div><Coins className="size-5 market-gold" /></div><div className="manufacturing-summary-body"><div className="manufacturing-summary-total"><small>估算总成本</small><strong>{total.toLocaleString()} <span>银币</span></strong><p>含 {Math.round(Number(markups.guildMarkup || 0.03) * 100)}% 平台服务费 · 仅作磋商参考</p></div><div className="manufacturing-summary-pairs"><span><small>材料小计</small><b>{subtotal.toLocaleString()}</b></span><span><small>平台服务费</small><b>{serviceFee.toLocaleString()}</b></span></div><div className="manufacturing-actions"><Link href="/procurement" className="market-primary-button"><ShoppingBag className="size-4" />发布团队采购</Link><button type="button" className="market-secondary-button" onClick={() => setSaved(true)}>{saved ? <Check className="size-4" /> : <Plus className="size-4" />}{saved ? "已保存方案" : "保存方案"}</button></div>{saved && <p className="manufacturing-saved-note"><BadgeCheck className="size-4" />方案已保存在当前浏览器，可在配装方案中继续编辑。</p>}</div></section>
            <section className="market-panel manufacturing-callout"><ShieldCheck className="size-5" /><div><strong>成本可见性</strong><p>{canSeeCost ? "当前身份可以查看完整成本拆分。" : "登录并完成身份验证后可查看完整成本拆分。"}</p></div></section>
          </aside>
        </section>}

        {activeTab === "request" && <section className="manufacturing-simple-grid"><section className="market-panel manufacturing-card"><div className="market-panel-head"><div><span className="market-kicker">REQUEST DESK</span><h2>发布制造申请</h2></div><PackageCheck className="size-5 market-gold" /></div><div className="manufacturing-card-body"><div className="manufacturing-request-banner"><Sparkles className="size-5" /><div><strong>从算价结果直接转成需求</strong><p>平台会保留材料明细、数量、服务费规则和交付备注。</p></div></div><label className="manufacturing-field"><span>需求标题</span><input defaultValue={`${itemName} · 制造申请`} /></label><div className="manufacturing-two-col"><label className="manufacturing-field"><span>目标数量</span><input type="number" min={1} defaultValue={quantity} /></label><label className="manufacturing-field"><span>最低接单量</span><input type="number" min={1} defaultValue={Math.max(1, Math.ceil(quantity / 3))} /></label></div><label className="manufacturing-switch"><input type="checkbox" checked={multiProvider} onChange={(event) => setMultiProvider(event.target.checked)} /><span><b>允许多人按数量接单</b><small>{multiProvider ? "最多 3 人接单，交付总量达到目标后自动停止接单。" : "仅允许一名服务者完成全部数量。"}</small></span></label><div className="manufacturing-actions"><Link href="/procurement" className="market-primary-button">继续到团队采购 <ArrowRight className="size-4" /></Link><button type="button" className="market-secondary-button"><RotateCcw className="size-4" />重置</button></div></div></section><aside className="market-panel manufacturing-rule-panel"><div className="market-panel-head"><div><span className="market-kicker">ORDER RULES</span><h2>接单规则预览</h2></div></div><ul className="manufacturing-rule-list"><li><span>最大接单人数</span><b>{multiProvider ? "3 人" : "1 人"}</b></li><li><span>最低接单量</span><b>{Math.max(1, Math.ceil(quantity / 3))} 个</b></li><li><span>服务费</span><b>{Math.round(Number(markups.guildMarkup || 0.03) * 100)}%</b></li><li><span>结算方式</span><b>银币或积分</b></li></ul><p className="manufacturing-inline-note"><Info className="size-4" />积分结算时不要重复使用银币支付同一笔服务费。</p></aside></section>}

        {activeTab === "loadout" && <section className="market-panel manufacturing-card"><div className="market-panel-head"><div><span className="market-kicker">LOADOUTS</span><h2>配装方案</h2></div><Link href="/tools?tab=loadout" className="market-panel-link">打开我的方案 <ArrowRight className="size-3.5" /></Link></div><div className="manufacturing-card-body"><div className="loadout-grid">{["远征运输护航", "采集护卫", "团队制造基础套"].map((name, index) => <article className="loadout-card" key={name}><div className={`loadout-art loadout-art-${index + 1}`}><Factory className="size-6" /></div><div><span className="market-kicker">方案 {String(index + 1).padStart(2, "0")}</span><h3>{name}</h3><p>{index === 0 ? "远程护送 · 5 个槽位" : index === 1 ? "资源服务 · 3 个槽位" : "生产制造 · 6 个槽位"}</p></div><button type="button" aria-label={`使用${name}`}>使用方案 <ArrowRight className="size-3.5" /></button></article>)}</div></div></section>}

        {activeTab === "recycle" && <section className="manufacturing-simple-grid"><section className="market-panel manufacturing-card"><div className="market-panel-head"><div><span className="market-kicker">MATERIAL RECYCLE</span><h2>材料回收估价</h2></div><Boxes className="size-5 market-gold" /></div><div className="manufacturing-card-body"><p className="manufacturing-muted">按当前材料库的参考价估算可兑换积分。实际兑换以合作伙伴确认的库存和后台规则为准。</p>{materials.map((material) => <div className="recycle-row" key={material.name}><span><strong>{material.name}</strong><small>参考价 · {material.unit.toLocaleString()} 银币 / 个</small></span><input type="number" min={0} defaultValue={material.amount} /><b>{(material.unit * material.amount).toLocaleString()}</b></div>)}<div className="recycle-total"><span>预计可兑换价值</span><strong>{materials.reduce((sum, item) => sum + item.unit * item.amount, 0).toLocaleString()} 银币</strong></div></div></section><aside className="market-panel manufacturing-rule-panel"><div className="market-panel-head"><div><span className="market-kicker">POINTS RULE</span><h2>积分规则</h2></div><Coins className="size-5 market-gold" /></div><ul className="manufacturing-rule-list"><li><span>基础换算</span><b>10,000 银币 = 1 积分</b></li><li><span>积分转让</span><b>不可转让</b></li><li><span>积分有效期</span><b>长期有效</b></li><li><span>亏损扣减</span><b>不扣减</b></li></ul></aside></section>}

        {activeTab === "market" && <section className="market-panel manufacturing-card"><div className="market-panel-head"><div><span className="market-kicker">MARKET REFERENCE</span><h2>材料价格参考</h2></div><Link href="/market" className="market-panel-link">进入市场价格 <ArrowRight className="size-3.5" /></Link></div><div className="market-panel-note"><span>失序之地 · 材料库 · 最近同步 12 分钟前</span><span>价格仅供磋商参考</span></div><div className="market-price-cards">{materials.map((material, index) => <article className="market-price-card" key={material.name}><span>{material.name}</span><strong>{material.unit.toLocaleString()} <small>银币</small></strong><em className={index === 2 ? "down" : "up"}>{index === 2 ? "−1.8%" : "+2.4%"}</em><p>24 小时变化 · {material.source}</p></article>)}</div><div className="market-mini-chart" aria-label="材料价格趋势示意图"><span style={{ height: "35%" }} /><span style={{ height: "48%" }} /><span style={{ height: "42%" }} /><span style={{ height: "62%" }} /><span style={{ height: "56%" }} /><span style={{ height: "72%" }} /><span style={{ height: "68%" }} /><span style={{ height: "84%" }} /><span style={{ height: "76%" }} /></div></section>}
      </main>
    </div>
  );
}

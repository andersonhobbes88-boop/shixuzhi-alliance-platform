"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Bell, Boxes, Calculator, Coins, Factory, Image as ImageIcon, Menu, Search, ShieldCheck, ShoppingBag, Truck, Users, X } from "lucide-react";
import { AllianceSidebar } from "@/components/alliance/alliance-sidebar";
import { SessionIndicator } from "@/components/alliance/session-indicator";

type MarketRow = { name: string; category: string; sell: number | null; buy: number | null; age: string; historical: boolean };

const toolCards = [
  { title: "制造成本", detail: "查看扣除材料费和手续费后的结果", icon: Factory, href: "/tools" },
  { title: "服务市场", detail: "按数量、地点和时间筛选开放需求", icon: Truck, href: "/services" },
  { title: "材料图像识别", detail: "上传截图，返回候选物品和数量", icon: ImageIcon, href: "/materials/recognize" },
  { title: "团队采购", detail: "把批量需求拆成可交付的订单", icon: ShoppingBag, href: "/procurement" },
];

export function AllianceMarketHall() {
  const [query, setQuery] = useState("");
  const [marketRows, setMarketRows] = useState<MarketRow[]>([]);
  const [catalogSource, setCatalogSource] = useState("等待目录同步");
  const [catalogGeneratedAt, setCatalogGeneratedAt] = useState<string | null>(null);
  const [platformStats, setPlatformStats] = useState({ verifiedUsers: null as number | null, serviceOrders: null as number | null, pointsPool: null as number | null, available: false });
  const [commandOpen, setCommandOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/alliance/home", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("home data")))
      .then((payload) => {
        if (!active || !payload?.data) return;
        setMarketRows(Array.isArray(payload.data.rows) ? payload.data.rows : []);
        setCatalogSource(payload.data.sourceName || "联盟目录快照");
        setCatalogGeneratedAt(payload.data.generatedAt || null);
      })
      .catch(() => { if (active) setCatalogSource("目录暂时不可用"); });
    fetch("/api/alliance/platform-stats", { cache: "no-store" })
      .then((response) => response.json().catch(() => null).then((payload) => ({ response, payload })))
      .then(({ response, payload }) => {
        if (!active || !payload?.data) return;
        setPlatformStats({
          verifiedUsers: Number.isFinite(Number(payload.data.verifiedUsers)) ? Number(payload.data.verifiedUsers) : null,
          serviceOrders: Number.isFinite(Number(payload.data.serviceOrders)) ? Number(payload.data.serviceOrders) : null,
          pointsPool: Number.isFinite(Number(payload.data.pointsPool)) ? Number(payload.data.pointsPool) : null,
          available: response.ok && payload.data.available === true,
        });
      })
      .catch(() => { /* unavailable is rendered explicitly below */ });
    return () => { active = false; };
  }, []);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return marketRows;
    return marketRows.filter((item) => `${item.name} ${item.category}`.toLowerCase().includes(q));
  }, [marketRows, query]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen(true);
      }
      if (event.key === "Escape") { setCommandOpen(false); setActivityOpen(false); }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  return (
    <div className="alliance-market-shell">
      <AllianceSidebar active="home" />
      <div className="alliance-market-content">
    <div className="alliance-market-hall">
      <header className="market-header">
        <div className="market-header-inner">
          <button type="button" className="market-top-menu" aria-label="打开侧边栏" onClick={() => window.dispatchEvent(new Event("alliance:toggle-sidebar"))}><Menu className="size-4" /></button>
          <Link href="/" className="market-brand" aria-label="万事屋联盟台">
            <span className="market-brand-emblem">万</span>
            <span><b>EXPEDITION EXCHANGE</b><small>失序之地中立服务平台</small></span>
          </Link>
          <nav className="market-nav" aria-label="平台导航">
            <Link href="/market">市场</Link><Link href="/services">服务</Link><Link href="/tools?tab=processing">制造</Link><Link href="/profile">我的</Link>
          </nav>
          <button type="button" className="market-tool-search" onClick={() => setCommandOpen(true)}><Search className="size-3.5" />搜索工具 <kbd>Ctrl K</kbd></button>
          <div className="market-header-actions"><button type="button" className="market-activity-trigger" onClick={() => setActivityOpen(true)} aria-label="打开最新动态"><Bell className="size-4" /><span>最新动态</span></button><SessionIndicator /></div>
        </div>
      </header>

      <main className="market-main">
        <section className="market-hero"><div className="market-hero-bg" aria-hidden="true" />
          <span className="market-kicker">COMMUNITY MARKET · SERVICE DESK</span>
          <h1>失序之地市场工具</h1>
          <p>查询材料和装备价格，也可以发布服务、拆分采购和确认交付。</p>
          <form className="market-search" onSubmit={(event) => event.preventDefault()}>
            <Search className="size-5" aria-hidden />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索材料、装备或服务" aria-label="搜索材料、装备或服务" />
            <button type="submit">查价格</button>
          </form>
          <div className="market-suggestions"><span>试试</span><button type="button" onClick={() => setQuery("T6.2 铁锭")}>T6.2 铁锭</button><button type="button" onClick={() => setQuery("T5.3 斩春剑")}>T5.3 斩春剑</button><button type="button" onClick={() => setQuery("远征运输护航")}>远征运输护航</button></div>
          <section className="market-stats" aria-label="平台统计">
            <Stat icon={<Users className="size-4" />} label="已核验用户" value={formatPlatformStat(platformStats.verifiedUsers)} />
            <Stat icon={<ShoppingBag className="size-4" />} label="累计服务订单" value={formatPlatformStat(platformStats.serviceOrders)} />
            <Stat icon={<Coins className="size-4" />} label="积分池积分" value={formatPlatformStat(platformStats.pointsPool)} />
          </section>
        </section>

        <div className="market-layout">
          <section className="market-panel" id="market">
            <div className="market-panel-head"><div><span className="market-kicker">MARKET OVERVIEW</span><h2>热门物品</h2></div><Link href="/tools" className="market-panel-link">价格查询 <ArrowRight className="size-3.5" /></Link></div>
            <div className="market-panel-note"><span>价格单位为银币 · 失序之地 · 目录样本</span><span>{catalogGeneratedAt ? `目录生成于 ${new Date(catalogGeneratedAt).toLocaleDateString("zh-CN")}` : catalogSource}</span></div>
            <div className="market-table-wrap"><table className="market-table"><thead><tr><th>物品</th><th>参考价格</th><th>买价</th><th>来源</th></tr></thead><tbody>{filtered.map((item) => <tr key={item.name}><td><strong>{item.name}</strong><small>{item.category}</small></td><td className="market-number">{item.sell == null ? "—" : item.sell.toLocaleString()}</td><td className="market-number">{item.buy == null ? "—" : item.buy.toLocaleString()}</td><td><span className="market-age warm"><i />{item.historical ? "历史参考" : "目录样本"}</span></td></tr>)}</tbody></table></div>
            {filtered.length === 0 && <div className="market-empty">目录正在同步，暂时没有可展示的价格样本</div>}
          </section>

          <aside className="market-side">
            <section className="market-panel" id="services"><div className="market-panel-head"><div><span className="market-kicker">PLAYER TOOLS</span><h2>常用工具</h2></div><Boxes className="size-4 market-gold" /></div><div className="market-tool-list">{toolCards.map((tool) => { const Icon = tool.icon; return <Link href={tool.href} className="market-tool-row" key={tool.title}><span className="market-tool-icon"><Icon className="size-4" /></span><span><strong>{tool.title}</strong><small>{tool.detail}</small></span><ArrowRight className="size-3.5 market-muted" /></Link>; })}</div></section>
            <section className="market-panel market-account" id="account"><div className="market-panel-head"><div><span className="market-kicker">COMMUNITY ACCESS</span><h2>身份状态</h2></div><ShieldCheck className="size-4 market-gold" /></div><p>登录后可以保存常用物品、查看服务订单和管理团队采购。</p><div className="market-account-actions"><Link href="/login">登录账户</Link><span>游戏身份 + KOOK 绑定</span></div></section>
          </aside>
        </div>

        <section className="market-categories" id="manufacture"><div><span className="market-kicker">EXPLORE TOOLS</span><h2>从这里开始</h2></div><div className="market-category-grid"><Category href="/tools?tab=processing" icon={<Calculator className="size-4" />} title="制造与加工" detail="材料成本、生产数量、交付记录" /><Category href="/services" icon={<Truck className="size-4" />} title="服务磋商" detail="资源服务、运输护航、定点集结" /><Category href="/procurement" icon={<ShoppingBag className="size-4" />} title="团队采购" detail="批量需求、拆单、交付验收" /></div></section>
      </main>

      {commandOpen && <div className="market-command-backdrop" role="presentation" onClick={() => setCommandOpen(false)}><section className="market-command" role="dialog" aria-modal="true" aria-label="搜索工具" onClick={(event) => event.stopPropagation()}><div className="market-command-head"><span className="market-kicker">TOOL DIRECTORY</span><button type="button" onClick={() => setCommandOpen(false)}>Esc</button></div><label className="market-command-input"><Search className="size-4" /><input autoFocus placeholder="搜索市场、制造、服务工具" onChange={(event) => setQuery(event.target.value)} value={query} /></label><div className="market-command-list"><CommandLink href="/market" title="材料与装备价格" detail="查看热门物品、最低卖价、最高买价和时效" onChoose={() => setCommandOpen(false)} /><CommandLink href="/services" title="服务市场" detail="筛选开放需求、运输护航和资源服务" onChoose={() => setCommandOpen(false)} /><CommandLink href="/procurement" title="制造与团队采购" detail="计算材料成本并拆分批量交付" onChoose={() => setCommandOpen(false)} /><CommandLink href="/tools" title="装备与制造计算器" detail="进入现有工具页查看装备与加成" onChoose={() => setCommandOpen(false)} /></div></section></div>}
      {activityOpen && <div className="market-activity-backdrop" role="presentation" onClick={() => setActivityOpen(false)}><aside className="market-activity-drawer" role="dialog" aria-modal="true" aria-label="最新动态" onClick={(event) => event.stopPropagation()}><div className="market-activity-head"><div><span className="market-kicker">COMMUNITY UPDATES</span><h2>最新动态</h2></div><button type="button" onClick={() => setActivityOpen(false)} aria-label="关闭最新动态"><X className="size-4" /></button></div><section className="market-activity-section"><div className="market-activity-section-title"><span>联盟服务状态</span><b>在线</b></div><p>市场目录、制造工具和服务磋商入口正常运行。</p></section><section className="market-activity-section"><div className="market-activity-section-title"><span>本周变化</span><span className="market-activity-date">2027-01-02</span></div><ul><li>制造工作台接入原万事屋装备目录。</li><li>服务订单支持多人按数量接单。</li><li>KOOK 绑定入口已加入身份设置。</li></ul></section><Link className="market-activity-more" href="/updates" onClick={() => setActivityOpen(false)}>查看完整更新日志 <ArrowRight className="size-4" /></Link></aside></div>}

      <footer className="market-footer"><div className="market-footer-grid"><div><b>万事屋联盟台</b><small>失序之地中立服务与制造联盟</small></div><div><strong>市场</strong><Link href="/market">市场价格</Link><Link href="/materials">物品与材料库</Link></div><div><strong>服务</strong><Link href="/services">服务市场</Link><Link href="/procurement">团队采购</Link></div><div><strong>工具</strong><Link href="/tools">制造计算器</Link><Link href="/materials/recognize">材料识别</Link></div><div><strong>平台</strong><Link href="/profile">身份与 KOOK</Link><Link href="/console">管理入口</Link></div></div><div className="market-footer-bottom"><span>只提供信息展示与交易磋商</span><span>实际价格、交付、组织关系和风险由参与方自行确认</span><span>用户协议 · 隐私政策 · 关于本站</span></div></footer>
    </div>
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return <div className="market-stat"><span>{icon}</span><div><small>{label}</small><strong>{value}</strong></div></div>;
}

function formatPlatformStat(value: number | null) {
  return value == null ? "待同步" : value.toLocaleString("zh-CN");
}

function Category({ href, icon, title, detail }: { href: string; icon: ReactNode; title: string; detail: string }) {
  return <Link href={href} className="market-category"><span>{icon}</span><div><strong>{title}</strong><small>{detail}</small></div><ArrowRight className="size-4" /></Link>;
}

function CommandLink({ href, title, detail, onChoose }: { href: string; title: string; detail: string; onChoose: () => void }) {
  return <Link href={href} className="market-command-row" onClick={onChoose}><span><strong>{title}</strong><small>{detail}</small></span><ArrowRight className="size-3.5" /></Link>;
}


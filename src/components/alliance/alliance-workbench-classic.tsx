"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useState } from "react";
import {
  ArrowUpRight,
  BadgeCheck,
  Boxes,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Coins,
  Eye,
  Factory,
  Handshake,
  Image as ImageIcon,
  LayoutDashboard,
  PackageCheck,
  ShieldCheck,
  Truck,
  UserRound,
  UsersRound,
  WalletCards,
} from "lucide-react";
import { ALLIANCE_MODULES, type AllianceModuleKey } from "@/lib/platform/module-registry";

type WorkbenchTab = AllianceModuleKey;

const moduleIcons = {
  overview: LayoutDashboard,
  services: ClipboardList,
  procurement: UsersRound,
  materials: Boxes,
  partners: Handshake,
} as const;

const tabs = ALLIANCE_MODULES.filter((module) => module.enabled).map((module) => ({
  ...module,
  id: module.key,
  icon: moduleIcons[module.key],
}));

const queue = [
  { name: "T6.2 铁锭", detail: "团队采购 · 还缺 18 组", status: "可接单", tone: "blue", meta: "18 组" },
  { name: "远征运输护航", detail: "服务订单 · 预计 2 小时内", status: "待确认", tone: "gold", meta: "2 小时" },
  { name: "T5.3 斩春剑", detail: "装备需求 · 任意品质均计 1 件", status: "已核验", tone: "green", meta: "5 件" },
  { name: "定点集结服务", detail: "团队服务 · 等待服务者响应", status: "匹配中", tone: "red", meta: "3 人" },
];

export function AllianceWorkbenchClassic() {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("overview");
  const activeModule = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];
  const ActiveIcon = activeModule.icon;

  return (
    <div className="alliance-workbench alliance-classic min-h-screen">
      <header className="classic-topbar">
        <div className="classic-topbar-inner">
          <Link href="/" className="classic-brand" aria-label="回到万事屋联盟台">
            <span className="classic-brand-emblem">万</span>
            <span className="classic-brand-copy"><b>EXPEDITION EXCHANGE</b><small>失序之地中立服务平台</small></span>
          </Link>
          <div className="classic-topbar-tools">
            <span className="classic-top-status"><span className="classic-status-dot" />服务运行中</span>
            <span className="classic-readonly"><Eye className="size-3.5" />只读预览</span>
            <Link href="/login" className="classic-login">登录账户</Link>
          </div>
        </div>
      </header>

      <main className="classic-shell">
        <aside className="classic-sidebar" aria-label="工作台导航">
          <div>
            <div className="classic-sidebar-heading">
              <span className="classic-mark"><ShieldCheck className="size-4" /></span>
              <div><span>失序之地</span><strong>中立服务网络</strong></div>
            </div>
            <nav className="classic-nav" aria-label="联盟模块">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <button key={tab.id} type="button" data-active={activeTab === tab.id} aria-pressed={activeTab === tab.id} onClick={() => setActiveTab(tab.id)}>
                    <Icon className="size-4" aria-hidden />
                    <span>{tab.label}</span>
                    {tab.id === "services" && <i>08</i>}
                  </button>
                );
              })}
            </nav>
          </div>
          <div className="classic-sidebar-bottom">
            <div className="classic-today-card">
              <span className="classic-eyebrow">今日工作</span>
              <strong>12 项需求</strong>
              <span>3 项等待确认</span>
              <div className="classic-progress"><span style={{ width: "72%" }} /></div>
            </div>
            <p>平台提供信息展示、交易磋商和资源服务。实际交付与风险由参与方自行确认。</p>
          </div>
        </aside>

        <section className="classic-main">
          <section className="classic-hero">
            <div className="classic-hero-copy">
              <span className="classic-eyebrow">ALLIANCE DESK / 2027.01</span>
              <h1>万事屋联盟台</h1>
              <p>把材料、服务和订单放在同一个可核验的工作区里。</p>
              <div className="classic-hero-actions">
                <button type="button" className="classic-primary-action"><ClipboardList className="size-4" />查看开放订单</button>
                <button type="button" className="classic-secondary-action"><ImageIcon className="size-4" />识别物品截图</button>
              </div>
            </div>
            <div className="classic-hero-clock"><span>今日可交付</span><strong>12</strong><small>项服务需求</small></div>
          </section>

          <section className="classic-metric-strip" aria-label="平台概览">
            <Metric icon={<Coins className="size-4" />} label="平台积分" value="24,680" note="可用于服务费与兑换" tone="red" />
            <Metric icon={<PackageCheck className="size-4" />} label="进行中交付" value="08" note="其中 3 项等待确认" tone="black" />
            <Metric icon={<Factory className="size-4" />} label="材料需求" value="18 组" note="T6.2 铁锭优先" tone="blue" />
            <Metric icon={<BadgeCheck className="size-4" />} label="身份资格" value="已核验" note="游戏身份 + KOOK" tone="green" />
          </section>

          <div className="classic-content-grid">
            <section className="classic-panel classic-orders">
              <div className="classic-panel-head"><div><span className="classic-eyebrow">{activeModule.label}</span><h2>当前工作区</h2></div><button type="button" className="classic-text-button">查看全部 <ArrowUpRight className="size-3.5" /></button></div>
              <div className="classic-panel-subhead"><span><ActiveIcon className="size-4" />公开需求队列</span><span>只读样例 · 2027.01.01</span></div>
              <div className="classic-order-list">
                {queue.map((item) => (
                  <button type="button" className="classic-order-row" key={item.name}>
                    <span className={`classic-order-band ${item.tone}`} />
                    <span className="classic-order-copy"><strong>{item.name}</strong><small>{item.detail}</small></span>
                    <span className="classic-order-meta"><b>{item.meta}</b><em className={item.tone}>{item.status}</em></span>
                    <ChevronRight className="size-4 classic-row-chevron" />
                  </button>
                ))}
              </div>
            </section>

            <aside className="classic-side-column">
              <section className="classic-panel classic-account-card">
                <div className="classic-panel-head"><div><span className="classic-eyebrow">账户状态</span><h2>身份与权限</h2></div><UserRound className="size-5" /></div>
                <div className="classic-account-row"><span className="classic-avatar">万</span><div><strong>访客预览账户</strong><small>个人用户 · 只读</small></div><CheckCircle2 className="size-4 classic-green" /></div>
                <div className="classic-check-list"><span><CheckCircle2 className="size-3.5" />游戏身份已核验</span><span><CheckCircle2 className="size-3.5" />KOOK 已绑定</span><span><WalletCards className="size-3.5" />服务资格待真实接入</span></div>
              </section>
              <section className="classic-panel classic-quick-panel">
                <div className="classic-panel-head"><div><span className="classic-eyebrow">快速入口</span><h2>下一步</h2></div></div>
                <QuickAction icon={<Truck className="size-4" />} title="接一笔资源订单" detail="按数量、地点和时间筛选" />
                <QuickAction icon={<Boxes className="size-4" />} title="查询材料库" detail="单位、价格和可用额度" />
                <QuickAction icon={<Handshake className="size-4" />} title="查看合作伙伴" detail="受限模块需要额外资格" />
              </section>
            </aside>
          </div>

          <section className="classic-bottom-grid">
            <InfoPanel icon={<ClipboardList className="size-4" />} title="交易磋商" detail="平台提供展示与撮合，参与方自行确认交付条件和风险。" tone="red" />
            <InfoPanel icon={<ImageIcon className="size-4" />} title="AI 识别能力" detail="仅返回物品、装备、数量和候选匹配，结果需人工确认。" tone="blue" />
            <InfoPanel icon={<ShieldCheck className="size-4" />} title="固定评价" detail="五星评价配合系统勾选项，公开展示时显示评价人。" tone="gold" />
          </section>
        </section>
      </main>
    </div>
  );
}

function Metric({ icon, label, value, note, tone }: { icon: ReactNode; label: string; value: string; note: string; tone: "red" | "black" | "blue" | "green" }) {
  return <section className={`classic-metric ${tone}`}><span className="classic-metric-icon">{icon}</span><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></section>;
}

function QuickAction({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return <button type="button" className="classic-quick-action"><span>{icon}</span><div><strong>{title}</strong><small>{detail}</small></div><ChevronRight className="size-4" /></button>;
}

function InfoPanel({ icon, title, detail, tone }: { icon: ReactNode; title: string; detail: string; tone: "red" | "blue" | "gold" }) {
  return <section className={`classic-info-panel ${tone}`}><span className="classic-info-icon">{icon}</span><div><strong>{title}</strong><p>{detail}</p></div></section>;
}

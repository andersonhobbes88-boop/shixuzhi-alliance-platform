"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, BadgeCheck, Boxes, ClipboardList, Coins, Eye, Image, LayoutDashboard, PackageCheck, ShieldCheck, UsersRound } from "lucide-react";
import { ALLIANCE_MODULES, type AllianceModuleKey } from "@/lib/platform/module-registry";

type WorkbenchTab = AllianceModuleKey;

const moduleIcons = { overview: LayoutDashboard, services: ClipboardList, procurement: UsersRound, materials: Boxes, partners: ShieldCheck } as const;
const tabs = ALLIANCE_MODULES.filter((module) => module.enabled).map((module) => ({ ...module, id: module.key, icon: moduleIcons[module.key] }));

const queue = [
  { name: "T6.2 铁锭", detail: "团队采购 · 还缺 18 组", status: "可接单", tone: "info" },
  { name: "远征运输护航", detail: "服务订单 · 预计 2 小时内", status: "待确认", tone: "warning" },
  { name: "T5.3 斩春剑", detail: "装备需求 · 任意品质均计 1 件", status: "已核验", tone: "success" },
];

export function AllianceWorkbench() {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>("overview");

  return (
    <div className="alliance-workbench min-h-screen">
      <header className="store-header glass sticky top-0 z-40 border-b border-line-soft">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-3" aria-label="回到万事屋联盟台">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand-logo.png" alt="万事屋" width={90} height={30} className="h-[30px] w-auto" />
            <span className="hidden border-l border-line-soft pl-3 text-[12px] text-ink-2 sm:inline">联盟平台工作台</span>
          </Link>
          <div className="flex items-center gap-2"><span className="ledger-status" data-tone="info"><Eye className="size-3.5" />只读预览</span><Link href="/login" className="btn-ghost">登录账户</Link></div>
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] px-4 pb-24 pt-5 sm:px-6 lg:pt-7">
        <div className="ledger-shell">
          <aside className="ledger-rail" aria-label="工作台导航">
            <div>
              <div className="ledger-rail-top"><div className="ledger-rail-mark"><ShieldCheck className="size-5" /></div><div><p className="ledger-kicker">Neutral service network</p><p className="mt-1 text-[15px] font-semibold text-ink">万事屋联盟台</p></div></div>
              <nav className="ledger-rail-nav" aria-label="工作台模块">
                {tabs.map((tab) => { const Icon = tab.icon; return <button key={tab.id} type="button" data-active={activeTab === tab.id} aria-pressed={activeTab === tab.id} onClick={() => setActiveTab(tab.id)}><Icon className="size-4" aria-hidden /><span>{tab.label}</span></button>; })}
              </nav>
            </div>
            <div className="border-t border-line-soft px-4 py-4"><p className="text-[11px] leading-5 text-ink-3">平台提供信息展示、交易磋商和资源服务。实际交付与风险由参与方自行确认。</p></div>
          </aside>

          <section className="ledger-content">
            <section className="ledger-hero">
              <div className="relative z-10 max-w-2xl"><p className="ledger-kicker">Alliance desk / 2027.01</p><h1 className="ledger-title mt-4 text-3xl leading-tight text-ink sm:text-4xl">把材料、服务和订单，放进同一本账。</h1><p className="mt-4 max-w-xl text-[14px] leading-7 text-ink-2">面向个人、团队、服务者与合作伙伴的中立交易工作台。先看清楚，再决定是否接单、兑换或交付。</p><div className="mt-6 flex flex-wrap gap-2"><button type="button" className="ledger-action"><ClipboardList className="size-4" />查看开放订单</button><button type="button" className="btn-ghost border border-line-soft">识别物品截图 <Image className="size-4" /></button></div></div>
              <div className="absolute bottom-6 right-7 z-10 hidden text-right sm:block"><p className="ledger-kicker">今日可交付</p><p className="ledger-number mt-2 text-5xl font-semibold text-accent">12</p><p className="mt-1 text-[12px] text-ink-2">项服务需求</p></div>
            </section>

            <div className="ledger-grid"><MetricSheet icon={<Coins className="size-4" />} label="平台积分" value="24,680" note="可用于服务费与兑换" tone="accent" /><MetricSheet icon={<PackageCheck className="size-4" />} label="进行中交付" value="08" note="其中 3 项等待确认" tone="info" /><MetricSheet icon={<BadgeCheck className="size-4" />} label="身份状态" value="已核验" note="游戏身份 + KOOK 已绑定" tone="success" /></div>

            <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(280px,.65fr)]">
              <section className="ledger-sheet"><div className="ledger-sheet-head"><div><p className="ledger-kicker">{tabs.find((tab) => tab.id === activeTab)?.label}</p><h2 className="ledger-title mt-1 text-xl text-ink">当前工作区</h2></div><span className="text-[12px] text-ink-3">只读样例</span></div><div className="ledger-sheet-body"><div className="grid gap-3 md:grid-cols-2"><div className="rounded-control border border-line-soft bg-black/10 p-4"><p className="text-[12px] text-ink-2">{activeTab === "overview" ? "平台状态" : "模块状态"}</p><p className="mt-3 text-[16px] font-semibold text-ink">交易磋商服务正常</p><p className="mt-2 text-[12px] leading-5 text-ink-3">信息展示、身份验证和服务资格会在真实接入后由后端接口实时判断。</p></div><div className="rounded-control border border-line-soft bg-black/10 p-4"><p className="text-[12px] text-ink-2">AI 识别能力</p><p className="mt-3 text-[16px] font-semibold text-ink">图片识别 · 只读</p><p className="mt-2 text-[12px] leading-5 text-ink-3">仅返回物品、装备、数量和匹配建议，不直接修改平台数据。</p></div></div><div className="mt-5 overflow-x-auto"><table className="w-full min-w-[560px] text-left text-[13px]"><thead className="text-[11px] text-ink-3"><tr className="border-b border-line-soft"><th className="pb-3 font-medium">服务或物品</th><th className="pb-3 font-medium">来源</th><th className="pb-3 text-right font-medium">状态</th><th className="pb-3 text-right font-medium">操作</th></tr></thead><tbody>{queue.map((item) => <tr key={item.name} className="border-b border-line-soft/70 last:border-0"><td className="py-4"><p className="font-medium text-info">{item.name}</p><p className="mt-1 text-[11px] text-ink-3">{item.detail}</p></td><td className="py-4 text-ink-2">公开需求</td><td className="py-4 text-right"><span className="ledger-status" data-tone={item.tone}>{item.status}</span></td><td className="py-4 text-right"><button type="button" className="btn-ghost px-2 text-accent">查看 <ArrowUpRight className="size-3.5" /></button></td></tr>)}</tbody></table></div></div></section>

              <aside className="space-y-4"><section className="ledger-sheet"><div className="ledger-sheet-head"><div><p className="ledger-kicker">快速入口</p><h2 className="ledger-title mt-1 text-xl text-ink">先做一件事</h2></div></div><div className="ledger-sheet-body grid gap-2"><QuickAction icon={<Image className="size-4" />} title="识别物品截图" detail="只读识别，结果需确认" /><QuickAction icon={<ClipboardList className="size-4" />} title="查看开放订单" detail="按类型、数量和地点筛选" /><QuickAction icon={<Boxes className="size-4" />} title="查询材料库" detail="查看单位、价格和可用额度" /></div></section><section className="ledger-sheet"><div className="ledger-sheet-head"><div><p className="ledger-kicker">操作原则</p><h2 className="ledger-title mt-1 text-xl text-ink">看清再确认</h2></div></div><div className="ledger-sheet-body"><ul className="space-y-3 text-[12px] leading-5 text-ink-2"><li className="flex gap-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />积分、订单和权限由服务端接口控制。</li><li className="flex gap-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />匿名展示只影响公开信息，内部仍需完成身份验证。</li><li className="flex gap-2"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />服务评价使用五星和固定勾选模板。</li></ul></div></section></aside>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

function MetricSheet({ icon, label, value, note, tone }: { icon: ReactNode; label: string; value: string; note: string; tone: "accent" | "info" | "success" }) {
  const colorClass = tone === "info" ? "text-info" : tone === "success" ? "text-success" : "text-accent";
  return <section className="ledger-sheet"><div className="ledger-sheet-body"><div className="flex items-center justify-between gap-3"><span className={colorClass}>{icon}</span><span className="text-[12px] text-ink-3">{label}</span></div><p className={`ledger-number mt-4 text-3xl font-semibold ${colorClass}`}>{value}</p><p className="mt-2 text-[12px] text-ink-2">{note}</p></div></section>;
}

function QuickAction({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return <button type="button" className="group flex items-center gap-3 rounded-control border border-line-soft bg-black/10 p-3 text-left transition-colors hover:border-accent/40 hover:bg-accent/5"><span className="grid size-9 shrink-0 place-items-center rounded-control border border-accent/25 bg-accent/10 text-accent">{icon}</span><span className="min-w-0"><span className="block text-[13px] font-semibold text-ink">{title}</span><span className="mt-1 block text-[11px] text-ink-3">{detail}</span></span><ArrowUpRight className="ml-auto size-4 shrink-0 text-ink-3 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent" /></button>;
}


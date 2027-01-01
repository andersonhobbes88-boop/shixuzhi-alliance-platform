"use client";

import Link from "next/link";
import { ArrowRight, BookOpen, CircleHelp, ClipboardCheck, ShieldCheck, UsersRound } from "lucide-react";
import { AllianceSidebar } from "@/components/alliance/alliance-sidebar";

const guideCards = [
  { title: "先完成身份验证", body: "绑定游戏身份和 KOOK 后，才可以提交服务、接单和参加组织采购。", href: "/profile", icon: ShieldCheck },
  { title: "查询市场与材料", body: "从市场价格和材料库开始，查看来源、时效和平台参考价。", href: "/market", icon: BookOpen },
  { title: "发布或接取服务", body: "服务订单支持多人按数量接单。接单前请确认最低数量、人数上限和结算方式。", href: "/services", icon: UsersRound },
  { title: "创建团队采购", body: "团队可以选择单人交付或允许多人分批交付，并在完成后统一验收。", href: "/procurement", icon: ClipboardCheck },
];

export function GuideDesk() {
  return <div className="alliance-workspace-shell"><AllianceSidebar active="/guide" /><div className="alliance-workspace-content"><div className="alliance-workspace"><header className="workspace-header"><div className="workspace-header-inner"><button type="button" className="workspace-menu-button" aria-label="打开侧边栏" onClick={() => window.dispatchEvent(new Event("alliance:toggle-sidebar"))}>☰</button><div className="workspace-title-mark"><span className="market-brand-emblem">万</span><b>指南与帮助</b></div><div className="workspace-header-actions"><span className="market-server" role="status"><span className="market-online-dot" />失序之地</span></div></div></header><main className="workspace-main"><div className="workspace-breadcrumb"><Link href="/">万事屋联盟台</Link><span>/</span><span>指南与帮助</span></div><section className="workspace-heading"><div><span className="market-kicker">GETTING STARTED</span><h1>指南与帮助</h1><p>按照身份、市场、服务和组织采购的顺序开始使用联盟平台。</p></div></section><section className="workspace-panel guide-desk-panel"><div className="guide-desk-intro"><CircleHelp className="size-5" /><div><h2>平台使用路径</h2><p>信息展示和交易磋商由平台提供，实际交付、价格和风险由参与方自行确认。</p></div></div><div className="guide-desk-grid">{guideCards.map(({ title, body, href, icon: Icon }) => <Link href={href} className="guide-desk-card" key={title}><span className="guide-desk-icon"><Icon className="size-4" /></span><span><strong>{title}</strong><small>{body}</small></span><ArrowRight className="size-4" /></Link>)}</div></section></main><footer className="workspace-footer"><span>万事屋联盟台 · 使用指南</span><span>需要进一步协助时，请通过 KOOK 频道联系平台管理员</span></footer></div></div></div>;
}


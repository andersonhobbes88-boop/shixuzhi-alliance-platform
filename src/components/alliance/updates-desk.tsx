"use client";

import Link from "next/link";
import { PanelLeft, ScrollText } from "lucide-react";
import { AllianceSidebar } from "@/components/alliance/alliance-sidebar";

const updates = [
  { version: "0.4.0", date: "2027-01-02", title: "联盟台导航与身份状态复核", body: "修正指南入口、材料识别归属、登录状态提示和收藏星标交互。" },
  { version: "0.3.0", date: "2027-01-01", title: "制造工作台目录接入", body: "接入原万事屋材料、装备、价格和制造目录的只读副本。" },
  { version: "0.2.0", date: "2026-12-31", title: "服务与团队采购初版", body: "支持团队采购的多人按数量接单规则和交付进度展示。" },
];

export function UpdatesDesk() {
  return <div className="alliance-workspace-shell"><AllianceSidebar active="/updates" /><div className="alliance-workspace-content"><div className="alliance-workspace"><header className="workspace-header"><div className="workspace-header-inner"><button type="button" className="workspace-menu-button" aria-label="打开侧边栏" onClick={() => window.dispatchEvent(new Event("alliance:toggle-sidebar"))}><PanelLeft className="size-4" /></button><div className="workspace-title-mark"><span className="market-brand-emblem">万</span><b>更新日志</b></div></div></header><main className="workspace-main"><div className="workspace-breadcrumb"><Link href="/">万事屋联盟台</Link><span>/</span><span>更新日志</span></div><section className="workspace-heading"><div><span className="market-kicker">RELEASE NOTES</span><h1>更新日志</h1><p>记录联盟平台的可见功能、数据接入和交互修复。</p></div></section><section className="workspace-panel updates-list"><div className="updates-list-head"><ScrollText className="size-5" /><div><h2>版本记录</h2><p>开发阶段版本会优先记录影响用户操作的变化。</p></div></div>{updates.map((item) => <article className="update-entry" key={item.version}><div className="update-version">{item.version}</div><div><div className="update-entry-head"><h3>{item.title}</h3><time dateTime={item.date}>{item.date}</time></div><p>{item.body}</p></div></article>)}</section></main><footer className="workspace-footer"><span>万事屋联盟台 · 更新日志</span><span>当前为开发阶段版本</span></footer></div></div></div>;
}


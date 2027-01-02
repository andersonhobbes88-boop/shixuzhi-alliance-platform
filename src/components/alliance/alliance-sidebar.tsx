"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, CircleHelp, Factory, Heart, Layers3, Menu, MessageCircle, PanelLeftClose, ScrollText, Shield, ShoppingBag, Sparkles, Star, Truck, UserRound, UsersRound } from "lucide-react";
import { CityThemeSwitcher } from "@/components/theme/city-theme-switcher";

type SidebarProps = { active?: string; compact?: boolean };

const groups: { title: string; icon: typeof ShoppingBag; links: [string, string][] }[] = [
  { title: "市场", icon: ShoppingBag, links: [["市场价格", "/market"], ["物品与材料库", "/materials"], ["材料识别", "/materials/recognize"], ["热门交易物品", "/market?view=hot"], ["积分兑换目录", "/profile?tab=points"]] },
  { title: "服务", icon: Truck, links: [["服务市场", "/services"], ["团队采购", "/procurement"], ["我的订单", "/orders"]] },
  { title: "制造", icon: Factory, links: [["制造计算器", "/tools?tab=calc"], ["材料回收", "/tools?tab=recycle"], ["加工筹备", "/tools?tab=processing"]] },
  { title: "平台", icon: UsersRound, links: [["合作伙伴", "/partners"], ["平台控制台", "/console"]] },
];

export function AllianceSidebar({ active, compact = false }: SidebarProps) {
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(compact);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [favorites, setFavorites] = useState<[string, string][]>([]);
  const [session, setSession] = useState<{ user: { name?: string | null; role?: string | null } | null; admin: boolean }>({ user: null, admin: false });
  const [favoritesReady, setFavoritesReady] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({ 市场: true, 服务: true, 制造: false, 平台: false });
  const [openGroupsReady, setOpenGroupsReady] = useState(false);
  useEffect(() => {
    const toggle = () => setMobileOpen((value) => !value);
    const close = () => setMobileOpen(false);
    window.addEventListener("alliance:toggle-sidebar", toggle);
    window.addEventListener("alliance:close-sidebar", close);
    return () => {
      window.removeEventListener("alliance:toggle-sidebar", toggle);
      window.removeEventListener("alliance:close-sidebar", close);
    };
  }, []);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("alliance:favorites");
      const parsed = raw ? JSON.parse(raw) as unknown : [];
      if (Array.isArray(parsed)) {
        setFavorites(parsed.filter((item): item is [string, string] => Array.isArray(item) && typeof item[0] === "string" && typeof item[1] === "string"));
      }
    } catch {
      // 本地收藏损坏时回到空列表，不影响页面导航
    }
    setFavoritesReady(true);
    try {
      const rawGroups = window.localStorage.getItem("alliance:sidebar-open-groups");
      const parsedGroups = rawGroups ? JSON.parse(rawGroups) as unknown : null;
      if (parsedGroups && typeof parsedGroups === "object" && !Array.isArray(parsedGroups)) {
        const nextGroups = parsedGroups as Record<string, unknown>;
        setOpenGroups({
          市场: nextGroups["市场"] !== false,
          服务: nextGroups["服务"] !== false,
          制造: nextGroups["制造"] === true,
          平台: nextGroups["平台"] === true,
        });
      }
    } catch {
      // 展开状态损坏时回到稳定默认值，不影响导航。
    }
    setOpenGroupsReady(true);
    fetch("/api/auth/session", { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<{ data?: { user?: { name?: string | null; role?: string | null } | null; admin?: boolean } }> : null)
      .then((payload) => setSession({ user: payload?.data?.user ?? null, admin: Boolean(payload?.data?.admin) }))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!favoritesReady) return;
    try {
      window.localStorage.setItem("alliance:favorites", JSON.stringify(favorites));
    } catch {
      // 隐私模式或禁用存储时继续提供导航，不让收藏写入打断页面。
    }
  }, [favorites, favoritesReady]);

  useEffect(() => {
    if (!openGroupsReady) return;
    try {
      window.localStorage.setItem("alliance:sidebar-open-groups", JSON.stringify(openGroups));
    } catch {
      // 隐私模式或禁用存储时使用当前会话状态，不让写入异常冒泡。
    }
  }, [openGroups, openGroupsReady]);

  const closeMobileAfterNavigation = () => {
    setMobileOpen(false);
  };

  const toggleFavorite = (label: string, href: string) => {
    setFavorites((current) => current.some(([currentLabel, currentHref]) => currentLabel === label && currentHref === href)
      ? current.filter(([currentLabel, currentHref]) => currentLabel !== label || currentHref !== href)
      : [...current, [label, href]]);
  };

  const handleGroupClick = (groupTitle: string, visibleLinks: [string, string][]) => {
    // 桌面收起态只有图标可见。点击分组图标时，先恢复完整侧栏，再进入首个可见工具。
    // 移动端抽屉打开后已经是可操作的完整导航，不自动跳转，避免误触。
    if (collapsed && !mobileOpen) {
      setCollapsed(false);
      setOpenGroups((current) => ({ ...current, [groupTitle]: true }));
      const firstLink = visibleLinks[0];
      if (firstLink) router.push(firstLink[1]);
      return;
    }
    setOpenGroups((current) => ({ ...current, [groupTitle]: !current[groupTitle] }));
  };

  return <>
  <aside className={`alliance-sidebar ${collapsed ? "is-collapsed" : ""} ${mobileOpen ? "is-mobile-open" : ""}`}>
    <div className="alliance-sidebar-head"><Link href="/" className="alliance-sidebar-brand"><span className="alliance-sidebar-emblem">万</span><span><strong>万事屋联盟台</strong><small>失序之地中立服务平台</small></span></Link><button type="button" className="alliance-sidebar-toggle" onClick={() => setCollapsed((value) => !value)} aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"}>{collapsed ? <Menu className="size-4" /> : <PanelLeftClose className="size-4" />}</button></div>
    <div className="alliance-sidebar-subscribe"><Heart className="size-4" /><span><b>联盟服务状态</b><small>公开服务正常运行</small></span><i>在线</i></div>
    <nav className="alliance-sidebar-nav" aria-label="联盟平台侧边导航">
      <Link href="/" onClick={closeMobileAfterNavigation} className={active === "home" ? "active sidebar-home" : "sidebar-home"}><Sparkles className="size-4" /><span>平台总览</span></Link>
      <div className="alliance-sidebar-favorites"><div><span>收藏</span><span className="alliance-sidebar-favorite-count">{favorites.length ? `${favorites.length} 项` : "未添加"}</span></div>{favorites.length ? <div className="alliance-sidebar-favorite-list">{favorites.map(([label, href]) => <div className="alliance-sidebar-favorite-row" key={`favorite-${label}-${href}`}><Link href={href} onClick={closeMobileAfterNavigation}><span>{label}</span></Link><button type="button" aria-label={`取消收藏 ${label}`} onClick={() => toggleFavorite(label, href)}><Star className="size-3.5" fill="currentColor" /></button></div>)}</div> : <p>在工具右侧点击星标，把常用页面固定在这里。</p>}</div>
      {groups.map((group) => { const Icon = group.icon; const isOpen = openGroups[group.title]; const visibleLinks = group.title === "平台" ? (session.admin ? group.links : []) : group.links.filter(([, href]) => session.user || (!href.startsWith("/orders") && !href.startsWith("/profile"))); if (!visibleLinks.length) return null; return <section className="alliance-sidebar-group" key={group.title}><button type="button" aria-expanded={isOpen} onClick={() => handleGroupClick(group.title, visibleLinks)}><Icon className="size-4" /><span>{group.title}</span>{isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}</button>{isOpen && <div className="alliance-sidebar-links">{visibleLinks.map(([label, href]) => { const route = href.split("?")[0]; const isActive = active === route; const isFavorite = favorites.some(([favoriteLabel, favoriteHref]) => favoriteLabel === label && favoriteHref === href); return <div className={`alliance-sidebar-link-row ${isActive ? "active" : ""}`} key={`${group.title}-${label}`}><Link href={href} onClick={closeMobileAfterNavigation}><span>{label}</span></Link><button type="button" className={`alliance-sidebar-star ${isFavorite ? "is-favorite" : ""}`} aria-label={isFavorite ? `取消收藏 ${label}` : `收藏 ${label}`} aria-pressed={isFavorite} onClick={() => toggleFavorite(label, href)}><Star className="size-3.5" fill={isFavorite ? "currentColor" : "none"} /></button></div>; })}</div>}</section>; })}
      <div className="alliance-sidebar-help"><Link href="/guide"><CircleHelp className="size-4" /><span>指南与帮助</span></Link><Link href="/profile"><UserRound className="size-4" /><span>{session.user ? "身份与设置" : "登录与身份"}</span></Link></div>
    </nav>
    <div className="alliance-sidebar-foot">{session.admin && <Link href="/console" onClick={closeMobileAfterNavigation}><Shield className="size-4" /><span>管理入口</span></Link>}{session.user && !session.admin && <Link href="/account" onClick={closeMobileAfterNavigation}><Layers3 className="size-4" /><span>个人后台</span></Link>}{session.user && <Link href="/profile?tab=kook" onClick={closeMobileAfterNavigation}><MessageCircle className="size-4" /><span>KOOK 绑定</span></Link>}<Link href="/updates" onClick={closeMobileAfterNavigation}><ScrollText className="size-4" /><span>更新日志</span></Link><CityThemeSwitcher /></div>
  </aside><button type="button" className="alliance-sidebar-backdrop" aria-label="关闭侧边栏" onClick={() => setMobileOpen(false)} /></>;
}

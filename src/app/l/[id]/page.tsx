import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Backpack,
  Clock,
  Crown,
  ExternalLink,
  Heart,
  LayoutGrid,
  ShieldAlert,
  ThumbsDown,
  User,
} from "lucide-react";
import { getSession } from "@/lib/auth/admin";
import { AppHeader } from "@/components/shared/app-header";
import { EquipmentGrid } from "@/components/calculator/equipment-grid";
import { getLoadout } from "@/lib/data/loadouts";
import { listEquipment } from "@/lib/data/pricing";
import { LOADOUT_SLOTS, type LoadoutSlotKey } from "@/lib/loadout-shared";

/** 同一渲染请求内 metadata 与页面共用一次查询 */
const getLoadoutOnce = cache(getLoadout);

/** 微信/OG 分享摘要：标题=方案名，描述=方案简介（无简介时回退通用文案） */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id: idRaw } = await params;
  const id = Number(idRaw);
  const loadout = Number.isFinite(id) && id > 0 ? await getLoadoutOnce(id) : null;
  if (!loadout || !(loadout.isPublic || loadout.adminUnshared)) {
    return {
      title: "配装方案详情",
      description: "失序之地装备配装方案分享，点击查看完整装备配置与背包携带。",
      robots: { index: false, follow: false },
    };
  }
  const intro = (loadout.description ?? "").trim();
  const desc = intro.length > 0 ? (intro.length > 120 ? `${intro.slice(0, 120)}…` : intro) : "作者暂未填写方案简介，点击查看完整配装方案。";
  const fullTitle = `${loadout.name} · 万事屋`;
  // 注意：Next metadata 浅合并——子页定义 openGraph/twitter 会整体覆盖父级，
  // 必须显式带上主页同款 1:1 og 图，否则微信分享卡缩略图为空
  const ogImage = [{ url: "/og-share.jpg", width: 1024, height: 1024, alt: "万事屋" }];
  return {
    // 页面 title 走根模板拼站名；openGraph.title 为绝对值需自行拼全，避免重复
    title: loadout.name,
    description: desc,
    openGraph: {
      title: fullTitle,
      description: desc,
      type: "website",
      siteName: "万事屋",
      locale: "zh_CN",
      images: ogImage,
    },
    twitter: {
      title: fullTitle,
      description: desc,
      images: ["/og-share.jpg"],
    },
    robots: { index: false, follow: false },
  };
}

export const dynamic = "force-dynamic";

/** 格式化时间（服务端一次性渲染，无 hydration 风险） */
function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export default async function LoadoutDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: idRaw } = await params;
  const id = Number(idRaw);
  const session = await getSession();
  // 顶栏账号胶囊信息（与售卖屋同源：昵称/等级徽章/余额；未登录时不渲染胶囊与铃铛）
  const badgeInfo = session
    ? {
        name: session.name,
        role: session.role,
        isSuperAdmin: session.id === 1,
        levelName: session.levelName,
        levelSortOrder: session.levelSortOrder,
        levelIconUrl: session.levelIconUrl,
        balance: session.balance,
      }
    : null;
  const loadout = Number.isFinite(id) && id > 0 ? await getLoadoutOnce(id) : null;
  const visible = !!loadout && (loadout.isPublic || loadout.adminUnshared);

  if (!visible) {
    return (
      <>
        <AppHeader session={badgeInfo} />
        <main className="mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center px-5 pb-16">
          <div className="card w-full p-8 text-center">
            <p className="hud-label text-ink-3">Loadout Not Found</p>
            <h1 className="gold-title mt-2 font-serif-gold text-2xl">方案不存在或未公开</h1>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-2">
              该配装方案可能已被作者删除、转为仅自己可见，或链接有误。
            </p>
            <Link href="/?tab=loadout" className="btn-primary mt-6 inline-flex items-center gap-1.5">
              <ArrowLeft className="h-4 w-4" /> 返回共享配装方案
            </Link>
          </div>
        </main>
      </>
    );
  }

  const l = loadout!;
  const archived = !l.isPublic && l.adminUnshared;
  const eqMap = new Map((await listEquipment()).map((e) => [e.id, e]));
  const eqName = (eqId: number | null, fallback?: string): string => {
    if (eqId != null) {
      const e = eqMap.get(eqId);
      if (e) return e.display_name || e.name;
    }
    return fallback?.trim() || "未收录物品";
  };
  const slotRows = LOADOUT_SLOTS.map(({ key, label }) => ({
    key: key as LoadoutSlotKey,
    label,
    ref: l.slots[key as LoadoutSlotKey] ?? null,
  })).filter((r) => r.ref);

  return (
    <>
      <AppHeader session={badgeInfo} />
      <main className="mx-auto w-full max-w-2xl px-4 pb-14 pt-5 sm:px-6">
        {/* 顶部导航：回广场 + 去万事屋 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/?tab=loadout"
            className="inline-flex items-center gap-1.5 rounded-pill border border-line-soft bg-card px-3.5 py-1.5 text-[12.5px] font-medium text-ink-2 transition-colors hover:border-accent/50 hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> 返回共享配装方案
          </Link>
          <Link
            href={`/?tab=loadout&share=${l.id}`}
            className="inline-flex items-center gap-1.5 rounded-pill bg-accent px-3.5 py-1.5 text-[12.5px] font-medium text-accent-fg shadow-card transition-opacity hover:opacity-90"
          >
            <ExternalLink className="h-3.5 w-3.5" /> 在万事屋中打开
          </Link>
        </div>

      {/* 方案头卡 */}
      <section className="card relative mt-4 overflow-hidden p-5 sm:p-6">
        <span className="hairline-gold" aria-hidden />
        <p className="hud-label text-ink-3">配装方案 #{l.id}</p>
        <h1 className="gold-title mt-1.5 font-serif-gold text-[22px] leading-snug sm:text-[26px]">{l.name}</h1>
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-ink-3">
          <span className="inline-flex items-center gap-1">
            <User className="h-3.5 w-3.5" /> {l.memberName}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" /> 更新于 {fmtTime(l.updatedAt)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Heart className="h-3.5 w-3.5" /> {l.likes}
          </span>
          <span className="inline-flex items-center gap-1">
            <ThumbsDown className="h-3.5 w-3.5" /> {l.dislikes}
          </span>
          {l.tipsTotal > 0 && <span className="text-warning">获打赏 {l.tipsTotal} 银币</span>}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {l.adminPinned && (
            <span className="inline-flex items-center gap-1 rounded-pill bg-warning/12 px-2.5 py-0.5 text-[11px] font-medium text-warning">
              <Crown className="h-3 w-3" /> 精选
            </span>
          )}
          {l.tags.map((t) => (
            <span key={t} className="rounded-pill bg-black/5 px-2.5 py-0.5 text-[11px] text-ink-2 dark:bg-white/8">
              {t}
            </span>
          ))}
        </div>
        {archived && (
          <div className="mt-4 flex items-start gap-2 rounded-lg bg-danger/10 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-danger">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            该方案已被管理员下架，以下内容仅作存档展示，无法在广场查看。
          </div>
        )}
      </section>

      {/* 装备配置 */}
      <section className="card mt-4 p-5 sm:p-6">
        <p className="hud-label flex items-center gap-1.5 text-ink-3">
          <LayoutGrid className="h-3.5 w-3.5" /> 装备配置
        </p>
        {/* 装备栏图示（复刻游戏内装备栏，只读展示） */}
        <div className="mx-auto mt-4 max-w-[340px]">
          <EquipmentGrid slots={l.slots} equipment={[...eqMap.values()]} />
        </div>
        {slotRows.length === 0 ? (
          <p className="mt-3 text-[13px] text-ink-3">该方案未配置装备槽位。</p>
        ) : (
          <div className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {slotRows.map(({ key, label, ref }) => (
              <div key={key} className="flex items-center justify-between gap-3 border-b border-line-soft pb-2.5">
                <span className="shrink-0 text-[12px] text-ink-3">{label}</span>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[13.5px] font-medium text-ink">{eqName(ref!.id, ref!.label)}</span>
                  {ref!.level && (
                    <span className="shrink-0 rounded-pill bg-accent/12 px-2 py-0.5 text-[11px] font-semibold text-accent">
                      {ref!.level}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 背包携带 */}
      {l.backpack.length > 0 && (
        <section className="card mt-4 p-5 sm:p-6">
          <p className="hud-label flex items-center gap-1.5 text-ink-3">
            <Backpack className="h-3.5 w-3.5" /> 背包携带
          </p>
          <div className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {l.backpack.map((b) => (
              <div key={`${b.id}-${b.level}-${b.quantity}`} className="flex items-center justify-between gap-3 border-b border-line-soft pb-2.5">
                <span className="truncate text-[13.5px] font-medium text-ink">
                  {b.custom ? b.name || "自定义物品" : eqName(b.id)}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {b.level && (
                    <span className="rounded-pill bg-accent/12 px-2 py-0.5 text-[11px] font-semibold text-accent">{b.level}</span>
                  )}
                  <span className="text-[12px] text-ink-3">×{b.quantity}</span>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 方案简介 */}
      {l.description.trim().length > 0 && (
        <section className="card mt-4 p-5 sm:p-6">
          <p className="hud-label text-ink-3">方案简介</p>
          <p className="mt-3 whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink-2">{l.description}</p>
        </section>
      )}

      {/* 底部 CTA */}
      <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
        <Link
          href="/?tab=loadout"
          className="btn-secondary inline-flex items-center justify-center gap-1.5 px-5"
        >
          <ArrowLeft className="h-4 w-4" /> 回到共享配装方案
        </Link>
        <Link
          href={`/?tab=loadout&share=${l.id}`}
          className="btn-primary inline-flex items-center justify-center gap-1.5 px-5"
        >
          <ExternalLink className="h-4 w-4" /> 在万事屋中查看完整报价
        </Link>
      </div>
      <p className="mt-4 text-center text-[11.5px] text-ink-3">
        点赞、收藏与一键打造等互动需在万事屋内的共享配装方案页进行
      </p>
    </main>
    </>
  );
}

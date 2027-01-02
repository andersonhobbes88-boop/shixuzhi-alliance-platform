import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import Protectors from "@/components/protectors";
import { CenterNotifyHost } from "@/components/notify/center-notify";
import { CenterToastHost } from "@/components/notify/center-toast";
import { SensitiveHost } from "@/lib/ui/sensitive";
import { TierTheme } from "@/components/theme/tier-theme";
import InviteCapture from "@/components/shared/invite-capture";
import { getDesignCss } from "@/lib/data/design-settings";
import { ConfirmHost } from "@/components/ui/confirm-dialog";

const siteDescription =
  "失序之地中立服务与制造联盟平台 · 身份验证、服务磋商、材料查询与团队采购";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.COZE_PROJECT_DOMAIN_DEFAULT || "http://localhost:3010"),
  title: {
    default: "万事屋联盟平台",
    template: "%s · 万事屋联盟平台",
  },
  description: siteDescription,
  applicationName: "万事屋联盟平台",
  keywords: ["万事屋", "万事屋", "失序之地", "装备制造", "工会装备", "铁铁",
    "装备成本", "装备售价", "会员折扣"],
  openGraph: {
    title: "万事屋联盟平台",
    description: siteDescription,
    type: "website",
    locale: "zh_CN",
    siteName: "万事屋联盟平台",
    images: [
      {
        url: "/og-share.jpg",
        width: 1024,
        height: 1024,
        alt: "万事屋",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "万事屋联盟平台",
    description: siteDescription,
    images: ["/og-share.jpg"],
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.png", type: "image/png", sizes: "192x192" },
    ],
    shortcut: "/favicon.ico",
    apple: "/apple-touch-icon.png",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#15110e",
};

/** 服务端 <html> 直接携带 dark（全局默认黑夜）；脚本按用户记忆双向同步——仅显式选过 light 才回亮色 */
const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem("guild_theme");document.documentElement.classList.toggle("dark",t!=="light");var c=localStorage.getItem("alliance:city-theme");if(["atum","wangdi","danfeng","geli"].indexOf(c)>=0)document.documentElement.setAttribute("data-city-theme",c);else document.documentElement.setAttribute("data-city-theme","atum")}catch(e){document.documentElement.setAttribute("data-city-theme","atum")}`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // 读取 cookies 使布局按请求动态渲染：设计中心保存的 --ov-* Token 才能每次注入最新值
  const cookieStore = await cookies();
  void cookieStore;
  const designCss = await getDesignCss();
  return (
    <html lang="zh-CN" className="dark" suppressHydrationWarning>
      <body>
        {/* 主题引导与设计 Token 内联在 body 最前：先于内容解析执行，避免主题闪烁 */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        {designCss ? <style id="design-tokens" dangerouslySetInnerHTML={{ __html: designCss }} /> : null}
        <Protectors />
        <TierTheme />
        <InviteCapture />
        {children}
        <CenterNotifyHost />
        <CenterToastHost />
        <SensitiveHost />
        <ConfirmHost />
      </body>
    </html>
  );
}



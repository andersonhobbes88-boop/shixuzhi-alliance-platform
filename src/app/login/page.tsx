import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSession } from "@/lib/auth/admin";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = { title: "登录" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const session = await getSession();
  // 已登录则进入对应后台：管理员进管理后台，会员进会员首页
  if (session) redirect(session.role === "admin" ? "/admin" : "/");

  return (
    <main className="alliance-auth-shell">
      <div className="alliance-auth-glow" aria-hidden />
      <div className="alliance-auth-layout">
        <section className="alliance-auth-intro" aria-label="万事屋联盟台介绍">
          <div className="alliance-auth-brand-mark" aria-hidden>万</div>
          <p className="alliance-auth-kicker">SHIXU · COMMUNITY MARKET</p>
          <h1>进入万事屋联盟台</h1>
          <p>身份验证后，你可以查询材料行情、发布服务需求，并参与制造与交付协作。</p>
          <div className="alliance-auth-signals" aria-label="平台能力">
            <span><i aria-hidden />游戏身份核验</span>
            <span><i aria-hidden />积分与银币台账</span>
            <span><i aria-hidden />KOOK 社区连接</span>
          </div>
        </section>
        <section className="alliance-auth-form" aria-label="登录与注册">
          <Suspense fallback={null}>
            <LoginForm />
          </Suspense>
        </section>
      </div>
    </main>
  );
}

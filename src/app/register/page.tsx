import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSession } from "@/lib/auth/admin";
import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = { title: "注册会员" };
export const dynamic = "force-dynamic";

/**
 * 注册使用与登录相同的身份验证壳，但首次打开直接进入注册态。
 * 保留 /login?mode=register 作为兼容入口，避免用户从分享链接进入时再点一次切换。
 */
export default async function RegisterPage() {
  const session = await getSession();
  if (session) redirect(session.role === "admin" ? "/admin" : "/");

  return (
    <main className="alliance-auth-shell">
      <div className="alliance-auth-glow" aria-hidden />
      <div className="alliance-auth-layout">
        <section className="alliance-auth-intro" aria-label="万事屋联盟台介绍">
          <div className="alliance-auth-brand-mark" aria-hidden>万</div>
          <p className="alliance-auth-kicker">SHIXU · COMMUNITY MARKET</p>
          <h1>加入万事屋联盟台</h1>
          <p>完成游戏身份核验后，你可以查询材料行情、发布服务需求，并参与制造与交付协作。</p>
          <div className="alliance-auth-signals" aria-label="平台能力">
            <span><i aria-hidden />游戏身份核验</span>
            <span><i aria-hidden />积分与银币台账</span>
            <span><i aria-hidden />KOOK 社区连接</span>
          </div>
        </section>
        <section className="alliance-auth-form" aria-label="注册会员">
          <Suspense fallback={null}>
            <LoginForm initialMode="register" />
          </Suspense>
        </section>
      </div>
    </main>
  );
}

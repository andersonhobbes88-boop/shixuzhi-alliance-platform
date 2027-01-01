import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/admin";
import { AdminLoginForm } from "@/components/auth/admin-login-form";

export const metadata: Metadata = { title: "管理员登录", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AdminLoginPage(props: { searchParams?: Promise<{ next?: string }> }) {
  const session = await getSession();
  // 已是管理员直接进后台；会员误入则跳会员首页，不得进入后台登录
  if (session) {
    redirect(session.role === "admin" ? "/admin" : "/");
  }

  const requested = (await props.searchParams)?.next;
  // 只接受站内绝对路径，避免管理员登录回跳成为开放重定向。
  const redirectTo = requested && requested.startsWith("/") && !requested.startsWith("//") ? requested : "/admin";

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <AdminLoginForm redirectTo={redirectTo} />
    </main>
  );
}

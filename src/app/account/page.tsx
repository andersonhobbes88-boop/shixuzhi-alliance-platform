import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSession } from "@/lib/auth/admin";
import { AccountApp } from "@/components/account/account-app";

export const metadata: Metadata = { title: "我的账户" };
export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const session = await getSession();
  if (!session) redirect("/login");

  return (
    <Suspense fallback={<div className="min-h-dvh bg-background p-4 text-muted-foreground">加载中…</div>}>
      <AccountApp
        user={{
          id: session.id,
          name: session.name,
          loginName: session.loginName,
          role: session.role,
          levelId: session.levelId,
          levelName: session.levelName,
          levelSortOrder: session.levelSortOrder,
          levelIconUrl: session.levelIconUrl,
          balance: session.balance,
          mustChangePassword: session.mustChangePassword,
          creditLimit: session.creditLimit,
          canRecycle: session.canRecycle,
        }}
      />
    </Suspense>
  );
}

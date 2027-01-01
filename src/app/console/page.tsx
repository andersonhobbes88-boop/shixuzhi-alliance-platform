import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/admin";
import { AllianceWorkspace } from "@/components/alliance/alliance-workspace";
export const dynamic = "force-dynamic";

export default async function ConsolePage() {
  const session = await getSession();
  if (!session) redirect("/admin/login?next=%2Fconsole");
  // 目前成员表只有 admin/member 两种持久化角色，平台控制台仅允许管理员。
  if (session.role !== "admin") redirect("/");
  return <AllianceWorkspace mode="console" />;
}

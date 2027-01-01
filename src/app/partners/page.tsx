import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/admin";
import { AllianceWorkspace } from "@/components/alliance/alliance-workspace";
export const dynamic = "force-dynamic";

export default async function PartnersPage() {
  const session = await getSession();
  if (!session) redirect("/login?next=%2Fpartners");
  // 合作伙伴独立角色尚未在当前迁移中持久化，先沿用管理员作为受保护的授权角色。
  // 普通会员不会获得合作伙伴资产、积分池或受限模块快照。
  if (session.role !== "admin") redirect("/");
  return <AllianceWorkspace mode="partners" />;
}

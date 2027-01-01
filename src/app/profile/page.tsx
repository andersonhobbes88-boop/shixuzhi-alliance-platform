import { redirect } from "next/navigation";
import { AllianceWorkspace } from "@/components/alliance/alliance-workspace";
import { getSession } from "@/lib/auth/admin";
export const dynamic = "force-dynamic";
export default async function ProfilePage() {
  const session = await getSession();
  if (!session) redirect("/login?next=%2Fprofile");
  return <AllianceWorkspace mode="profile" />;
}

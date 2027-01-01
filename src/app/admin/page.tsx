import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getAdminSession, ADMIN_PERMISSIONS, canViewPrices, canEditPrices, canEditMarkups, type AdminPermission } from "@/lib/auth/permissions";
import { AdminApp } from "@/components/admin/admin-app";
import { getMaterialMarkupMap, getMarkupSettings, listArtifactPrices, listEquipment, listMaterialPrices } from "@/lib/data/pricing";
import { bootstrapGoodsAndEquipmentIcons } from "@/lib/data/bootstrap-goods";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const admin = await getAdminSession();
  if (!admin) {
    redirect("/admin/login");
  }
  const can = (p: AdminPermission) => admin.isSuperAdmin || admin.permissions.includes(p);
  const perms = admin.isSuperAdmin ? ["*"] : admin.permissions;
  const canPriceView = canViewPrices(perms);
  const canPrice = canPriceView;
  const canEquipment = can(ADMIN_PERMISSIONS.equipment);
  // 成本相关数据仅授予价格权限的管理员可见
  const [materials, artifacts, equipmentList, semiMarkups] = await Promise.all([
    canPrice ? listMaterialPrices() : Promise.resolve([]),
    canPrice ? listArtifactPrices() : Promise.resolve([]),
    canEquipment ? listEquipment() : Promise.resolve([]),
    canPrice ? getMaterialMarkupMap() : Promise.resolve({} as Record<string, number>),
  ]);
  const markups = await getMarkupSettings();

  // 部署后自动引导（幂等）：物品库为空则从内置 seed 初始化；装备缺图则从内置 xlsx 回灌图标。
  // 仅管理员进入后台时触发一次，失败不影响页面渲染。
  if (canEquipment) {
    if (process.env.SX_ALLOW_BOOTSTRAP === "1") void bootstrapGoodsAndEquipmentIcons();
  }

  return (
    <Suspense>
      <AdminApp
        adminName={admin.name}
        adminInfo={{
          id: admin.id,
          role: admin.role,
          levelName: admin.levelName,
          levelSortOrder: admin.levelSortOrder,
          levelIconUrl: admin.levelIconUrl,
          balance: admin.balance,
        }}
        isSuperAdmin={admin.isSuperAdmin}
        adminPermissions={admin.isSuperAdmin ? ["*"] : admin.permissions}
        initialMaterials={materials.map((m) => ({
          material: m.material,
          tier: m.tier,
          price: typeof m.price === "number" ? m.price : Number(m.price),
        }))}
        initialArtifacts={artifacts.map((a) => ({
          artifact_key: a.artifact_key,
          series: a.series,
          price_t4: typeof a.price_t4 === "number" ? a.price_t4 : Number(a.price_t4),
          price_t5: typeof a.price_t5 === "number" ? a.price_t5 : Number(a.price_t5),
          price_t6: typeof a.price_t6 === "number" ? a.price_t6 : Number(a.price_t6),
          price_t7: typeof a.price_t7 === "number" ? a.price_t7 : Number(a.price_t7),
          price_t8: typeof a.price_t8 === "number" ? a.price_t8 : Number(a.price_t8),
        }))}
        markups={markups}
        initialSemiMarkups={semiMarkups}
        initialEquipment={equipmentList}
      />
    </Suspense>
  );
}

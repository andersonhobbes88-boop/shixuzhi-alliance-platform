import { listEquipment, getMarkupSettings } from "@/lib/data/pricing";
import { getSession } from "@/lib/auth/admin";
import { canSeeCost } from "@/lib/auth/cost-visibility";
import type { Equipment, MarkupSettings } from "@/lib/calc/types";
import { AllianceSidebar } from "@/components/alliance/alliance-sidebar";
import { AllianceManufacturingDesk, type DeskTab } from "@/components/alliance/alliance-manufacturing-desk";

export const dynamic = "force-dynamic";

const DEMO_EQUIPMENT: Equipment[] = [
  {
    id: 1,
    category: "武器",
    part: "剑",
    name: "Claymore",
    display_name: "大剑",
    alias: "演示条目",
    material1: "铁",
    amount1: 16,
    material2: "木",
    amount2: 8,
    artifact_key: "",
    artifact_amount: 0,
    sort_order: 1,
    image_url: "",
  },
];

const DEMO_MARKUPS: MarkupSettings = {
  guildMarkup: 1,
  resellerMarkup: 1,
  marketMarkup: 1,
};

type ToolsPageProps = { searchParams?: Promise<{ tab?: string | string[] }> };

const tabMap: Record<string, DeskTab> = {
  calc: "quote",
  quote: "quote",
  request: "request",
  loadout: "loadout",
  recycle: "recycle",
  market: "market",
  // “加工筹备”沿用制造申请工作流，避免旧链接落回默认报价页。
  processing: "request",
};

export default async function ToolsPage({ searchParams }: ToolsPageProps) {
  const params = await searchParams;
  const rawTab = Array.isArray(params?.tab) ? params.tab[0] : params?.tab;
  const initialTab = tabMap[rawTab ?? "calc"] ?? "quote";
  // 新站可以在没有 Coze/Supabase 环境变量时先打开界面，接入线上数据后会自动使用真实数据。
  let session = null;
  try {
    session = await getSession();
  } catch {
    session = null;
  }
  const seeCost = canSeeCost(session?.role, session?.levelName);
  let equipment = DEMO_EQUIPMENT;
  let markups = DEMO_MARKUPS;
  try {
    const [loadedEquipment, loadedMarkups] = await Promise.all([listEquipment(), getMarkupSettings()]);
    // 空库不应清空工作台。没有真实库或迁移尚未完成时，保留随包目录或最小演示条目。
    if (loadedEquipment.length > 0) equipment = loadedEquipment;
    markups = loadedMarkups;
  } catch {
    // 保留可浏览的演示态，避免新站预览因尚未配置数据库而返回 500。
  }
  return <div className="alliance-workspace-shell alliance-tools-shell"><AllianceSidebar active="/tools" /><div className="alliance-workspace-content"><AllianceManufacturingDesk equipment={equipment} markups={markups} canSeeCost={seeCost} initialTab={initialTab} /></div></div>;
}

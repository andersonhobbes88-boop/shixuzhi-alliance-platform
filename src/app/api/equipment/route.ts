import { NextResponse } from "next/server";
import { listEquipment } from "@/lib/data/pricing";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const items = await listEquipment();
    return NextResponse.json({ data: items });
  } catch (err) {
    console.error("[equipment] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "读取装备库失败" }, { status: 500 });
  }
}

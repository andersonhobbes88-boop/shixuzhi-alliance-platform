import { NextRequest, NextResponse } from "next/server";
import { listGoodsLite } from "@/lib/data/goods-admin";
import { GOODS_CATS } from "@/lib/goods-cats";

export const dynamic = "force-dynamic";

/**
 * 物品库公开只读接口（配装方案槽位用）：
 * - ?cats=坐骑,补给品  按一级分类取候选（坐骑/补给品两类，供槽位选择器）
 * - ?ids=1,2,3        按条目 id 精确取（供方案网格渲染已引用物品的图标）
 * 不传参数默认返回坐骑+补给品两类。无敏感字段，无需登录。
 */
export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const idsParam = (sp.get("ids") || "").trim();
    const catsParam = (sp.get("cats") || "").trim();
    const iconsParam = sp.get("icons");

    let ids: number[] = [];
    if (idsParam) {
      ids = idsParam
        .split(",")
        .map((s) => Number.parseInt(s, 10))
        .filter((n) => Number.isInteger(n) && n > 0)
        .slice(0, 500);
    }

    const validCat1 = Object.keys(GOODS_CATS);
    const cats = catsParam
      ? catsParam
          .split(",")
          .map((s) => s.trim())
          .filter((c) => validCat1.includes(c))
      : [];
    const finalCats = cats.length > 0 ? cats : ["坐骑", "补给品"];

    const items = await listGoodsLite(
      ids.length > 0 ? { ids, icons: iconsParam !== "0" } : { cat1: finalCats, icons: iconsParam !== "0" },
    );
    return NextResponse.json({ data: items });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "读取物品库失败" }, { status: 500 });
  }
}

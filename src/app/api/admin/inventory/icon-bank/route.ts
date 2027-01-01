import "server-only";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { getAdminSession } from "@/lib/auth/permissions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const admin = await getAdminSession();
    if (!admin?.isSuperAdmin) return Response.json({ error: "无权限" }, { status: 403 });
    const data = await readFile(join(process.cwd(), "src/lib/ai/vision-data/sx-icons-v2.bin"));
    if (createHash("sha256").update(data).digest("hex") !== "69aec94b450fce161dc2e1f14000e3fb5588a9dc5a47e2e67a81da13badeda47")
      throw Error("校验失败");
    return new Response(new Uint8Array(data), { headers: {
      "Content-Type": "application/octet-stream", "Content-Encoding": "gzip",
      "Cache-Control": "private, no-store", "Vary": "Cookie",
    } });
  } catch {
    return Response.json({ error: "图标库未安装或版本有误" }, { status: 503 });
  }
}

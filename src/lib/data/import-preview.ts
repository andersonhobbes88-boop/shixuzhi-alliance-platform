import "server-only";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

// 每次提交重新读底表并生成差异，不信任从浏览器传回的修改行。
export function preview(form: FormData, source: unknown, changes: string[], impact: string[] = [], zeros = 0) {
  const revision = createHash("sha256").update(JSON.stringify([source, changes, impact, zeros])).digest("hex");
  if (form.get("revision") == null) {
    return NextResponse.json({preview: {revision,changes,impact,zeros}});
  }
  if (form.get("revision") !== revision) {
    return NextResponse.json({error:"源数据发生变化，请重新预览后确认"}, {status:409});
  }
  if (zeros && form.get("confirmZero") !== "1") return NextResponse.json({error:"清零操作尚未确认"}, {status:422});
  return null;
}

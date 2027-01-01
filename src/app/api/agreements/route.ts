import { NextRequest, NextResponse } from "next/server";
import { getCurrentAgreement, type AgreementKind } from "@/lib/data/agreements";

export const dynamic = "force-dynamic";

// 公开读取当前生效协议（注册页/共享弹窗用，未登录可访问）
export async function GET(request: NextRequest) {
  const kind=request.nextUrl.searchParams.get("kind")??"register"
  if(!["register","loadout_share","privacy","third_party","about"].includes(kind))return NextResponse.json({error:"协议类型错误"},{status:400})
  const agreement = await getCurrentAgreement(kind as AgreementKind);
  return NextResponse.json({
    data: {
      kind: agreement.kind,
      version: agreement.version,
      title: agreement.title,
      content: agreement.content,
      publishedAt: agreement.publishedAt,
    },
  });
}

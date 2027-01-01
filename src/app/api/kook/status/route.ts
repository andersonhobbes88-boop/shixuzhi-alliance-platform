import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/admin";
import { getKookBinding, getKookConfig, verifyKookGuildMembership } from "@/lib/alliance/kook";

export const dynamic = "force-dynamic";

export async function GET() {
  const config = getKookConfig();
  // 仅返回前端需要的非敏感状态，不暴露回调地址、频道 ID、OAuth scopes 等部署细节。
  const publicConfig = { configured: config.configured, guildName: config.guildName };
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ data: { config: publicConfig, authenticated: false, binding: null } });
  }
  let binding = null;
  try {
    binding = await getKookBinding(session.id);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "读取 KOOK 状态失败" }, { status: 500 });
  }
  return NextResponse.json({
    data: {
      config: publicConfig,
      authenticated: true,
      binding,
      serviceEligible: (await verifyKookGuildMembership(session.id)).joinedGuild,
    },
  });
}

import { NextResponse } from "next/server";
import { getKookGatewayStatus } from "@/lib/alliance/kook-worker";

export const dynamic = "force-dynamic";

export async function GET() {
  const status = getKookGatewayStatus();
  return NextResponse.json({
    data: {
      enabled: status.enabled,
      running: status.running,
      connected: status.connected,
      connecting: status.connecting,
      startedAt: status.startedAt,
      lastConnectedAt: status.lastConnectedAt,
      lastMessageAt: status.lastMessageAt,
      lastError: status.lastError,
      reconnectCount: status.reconnectCount,
      heartbeatIntervalMs: status.heartbeatIntervalMs,
      sequence: status.sequence,
      tokenConfigured: status.tokenConfigured,
    },
  }, { headers: { "Cache-Control": "no-store" } });
}

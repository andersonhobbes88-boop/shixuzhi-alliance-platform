import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/auth/admin";
import { rejectCrossOriginRequest } from "@/lib/auth/request-security";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const originError = rejectCrossOriginRequest(request);
  if (originError) return originError;
  await clearSessionCookie();
  return NextResponse.json({ data: { ok: true } });
}

import { NextResponse } from "next/server";
import { allianceBuildInfo } from "@/lib/build-info";

export const dynamic = "force-static";

/**
 * A safe, read-only marker for comparing Code Lite preview and production.
 * It intentionally contains no environment values other than an explicit
 * public commit/build marker.
 */
export function GET() {
  const response = NextResponse.json({ data: allianceBuildInfo });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Alliance-Build-Commit", allianceBuildInfo.commit);
  response.headers.set("X-Alliance-Build-Source", allianceBuildInfo.source);
  return response;
}

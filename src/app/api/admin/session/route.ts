import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  return NextResponse.json({
    data: {
      admin: !!session?.admin,
      user: session
        ? {
            id: session.id,
            name: session.name,
            loginName: session.loginName,
            role: session.role,
            levelName: session.levelName,
            balance: session.balance,
            mustChangePassword: session.mustChangePassword,
          }
        : null,
    },
  });
}

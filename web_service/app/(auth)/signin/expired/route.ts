// GET /signin/expired?next=…: a session the API refused (a server component can't change cookies), so both cookies
// go and the browser lands on /signin with the same `next`, saying "Session ended" (RedesignAssistantGlobal G13).
import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/jwt";
import { ACCESS_COOKIE, REFRESH_COOKIE, publicOrigin } from "@/lib/session";

export function GET(req: NextRequest) {
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  const res = NextResponse.redirect(
    new URL(`/signin?next=${encodeURIComponent(next)}&ended=1`, publicOrigin(req)),
  );
  res.cookies.delete(ACCESS_COOKIE);
  res.cookies.delete(REFRESH_COOKIE);
  return res;
}

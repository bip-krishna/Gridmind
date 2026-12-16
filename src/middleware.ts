import { NextResponse, type NextRequest } from "next/server";

// The local operator API does not authenticate agent sessions. Never treat a
// request carrying an agent bearer token as a privileged dashboard request.
export function middleware(req: NextRequest) {
  if (/^Bearer\s/i.test(req.headers.get("authorization") ?? "") &&
      !/^\/api\/projects\/[^/]+\/memory\/context\/?$/.test(req.nextUrl.pathname)) {
    return NextResponse.json({ error: "Use the agent API for session requests." }, { status: 403 });
  }
  return NextResponse.next();
}

export const config = { matcher: ["/api/projects/:path*", "/api/integrations/:path*"] };

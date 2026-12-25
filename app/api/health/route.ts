import { resolveOrigin } from "@/lib/origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return Response.json({
    ok: true,
    phase: 2,
    origin: resolveOrigin(request),
  });
}

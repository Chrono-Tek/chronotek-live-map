export function trustedMutation(request: Request, expectedOrigin: string): boolean {
  const site = request.headers.get("sec-fetch-site")?.toLowerCase() ?? null;
  if (site === "cross-site" || site === "same-site") return false;
  if (site === "same-origin" || site === "none") return true;

  const origin = request.headers.get("origin");
  if (!origin) return true;
  return origin === expectedOrigin;
}

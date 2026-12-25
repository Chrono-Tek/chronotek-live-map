import { CommandCenter } from "@/components/CommandCenter";
import { cookies } from "next/headers";
import { readSessionFromCookieHeader, sessionIsAuthenticated } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{
    oauth_error?: string;
    oauth_error_description?: string;
    auth?: string;
  }>;
}) {
  const params = await searchParams;
  const cookieStore = await cookies();
  const cookieHeader = cookieStore
    .getAll()
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
  const authenticated = sessionIsAuthenticated(readSessionFromCookieHeader(cookieHeader));

  return (
    <CommandCenter
      initialAuthenticated={authenticated}
      oauthError={params.oauth_error ?? null}
      oauthErrorDescription={params.oauth_error_description ?? null}
      authOk={params.auth === "ok"}
    />
  );
}

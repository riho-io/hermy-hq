import { NextResponse } from "next/server";
import { requireSession } from "@/lib/require-session";
import { postkastToken } from "@/lib/postkast-token";

export const dynamic = "force-dynamic";

// Letters stay on the Argo server: this app only signs a five-minute pass for the logged-in owner, and the browser
// then talks to that server directly over Tailscale. Nothing from the mailbox passes through or is stored here.
export async function GET() {
  const denied = await requireSession();
  if (denied) return denied;
  const url = process.env.KESKUS_PUBLIC_URL;
  const secret = process.env.KESKUS_HQ_SECRET;
  if (!url || !secret) return NextResponse.json({ error: "Postkast on seadistamata." }, { status: 503 });
  return NextResponse.json({ url, ...postkastToken(secret) }, { headers: { "Cache-Control": "no-store" } });
}

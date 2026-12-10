import { NextResponse, type NextRequest } from "next/server";
import { verifySignature } from "@/lib/domain/replibee";
import { getReplibeeConfig, handleReplibeeEvent } from "@/lib/server/services/replibee";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Replibee webhook (public URL; Replibee signs every delivery). Paste https://<this site>/api/replibee/webhook into
 * Replibee → Settings → API & Webhook → Webhook, with the order events, and its signing secret (whsec_…) into
 * WhatsApp Follow-up → Sync → Replibee connection.
 */
export async function POST(request: NextRequest) {
  const body = await request.text();
  if (body.length > 1_000_000) return NextResponse.json({ ok: false, error: "too large" }, { status: 413 });
  const config = await getReplibeeConfig();
  if (!config.webhookSecrets.length) return NextResponse.json({ ok: false, error: "webhook not set up" }, { status: 503 });
  const problem = verifySignature(request.headers.get("x-webhook-signature"), body, config.webhookSecrets, new Date());
  // 401 is not retried by Replibee — right for a forged or misconfigured call.
  if (problem) return NextResponse.json({ ok: false, error: problem }, { status: 401 });
  let event: { id?: unknown; event?: unknown };
  try {
    event = JSON.parse(body);
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }
  if (typeof event.id !== "string" || typeof event.event !== "string") return NextResponse.json({ ok: false, error: "not an event" }, { status: 400 });
  const result = await handleReplibeeEvent(event as Parameters<typeof handleReplibeeEvent>[0]);
  return NextResponse.json({ ok: true, result });
}

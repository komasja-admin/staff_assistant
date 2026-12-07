import Anthropic from "@anthropic-ai/sdk";
import { runChat, type ChatEvent } from "@/lib/agent";
import { requireApiAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isStaffId } from "@/lib/staff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function friendlyError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "Kunci API Claude tidak sah. Semak ANTHROPIC_API_KEY dalam fail .env.";
  if (e instanceof Anthropic.PermissionDeniedError) return "Kunci API tiada kebenaran untuk model ini. Semak ANTHROPIC_MODEL.";
  if (e instanceof Anthropic.RateLimitError) return "Had penggunaan API dicapai. Tunggu sebentar dan cuba lagi.";
  if (e instanceof Anthropic.BadRequestError) {
    if (/credit balance/i.test(e.message)) return "Baki kredit API Claude tidak mencukupi. Tambah kredit di platform.claude.com.";
    return `Permintaan ditolak oleh API: ${e.message}`;
  }
  if (e instanceof Anthropic.APIError && e.status === 413) {
    return "Perbualan ini terlalu besar (banyak dokumen dibaca secara visual). Mulakan 'Arahan baharu' dan lampirkan semula dokumen yang perlu.";
  }
  if (e instanceof Anthropic.InternalServerError) return "Pelayan AI sedang sibuk. Cuba lagi sebentar.";
  if (e instanceof Anthropic.APIConnectionError) return "Tidak dapat menyambung ke pelayan AI. Semak sambungan internet.";
  if (e instanceof Anthropic.APIError) return `Ralat API (${e.status}): ${e.message}`;
  return e instanceof Error ? e.message : "Ralat tidak diketahui.";
}

export async function POST(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;

  const body = (await req.json().catch(() => ({}))) as {
    staf?: string;
    perbualanId?: string;
    mesej?: string;
    lampiran?: string[];
  };
  if (!isStaffId(body.staf)) return Response.json({ ralat: "Staf tidak sah." }, { status: 400 });
  const mesej = String(body.mesej ?? "").slice(0, 100_000);
  const ids = Array.isArray(body.lampiran) ? body.lampiran.filter((x) => typeof x === "string").slice(0, 20) : [];
  const attachments = ids
    .map((id) => db().prepare("SELECT id, nama FROM rujukan WHERE id = ?").get(id) as { id: string; nama: string } | undefined)
    .filter((x): x is { id: string; nama: string } => !!x);
  if (!mesej.trim() && !attachments.length) return Response.json({ ralat: "Mesej kosong." }, { status: 400 });

  const encoder = new TextEncoder();
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: ChatEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          /* pelayar sudah tutup sambungan */
        }
      };
      try {
        await runChat({
          staff: body.staf as "hr" | "admin" | "it",
          conversationId: body.perbualanId || undefined,
          message: mesej,
          attachments,
          emit,
          signal: abort.signal,
        });
      } catch (e) {
        if (!abort.signal.aborted) {
          console.error("[chat]", e);
          emit({ type: "ralat", mesej: friendlyError(e) });
        }
      } finally {
        emit({ type: "selesai" });
        try {
          controller.close();
        } catch {
          /* sudah ditutup */
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache, no-transform" },
  });
}

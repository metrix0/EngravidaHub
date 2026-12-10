// app/api/inbox/whatsapp-transfer/route.ts
import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAttendantFromRequest } from "@/lib/attendants/getCurrentAttendantFromRequest";
import { supabase } from "@/lib/supabase/client";
import { WHATSAPP_TRANSFER_TOKEN } from "@/lib/inbox/whatsappTransfer";

export const dynamic = "force-dynamic";

const schema = z.discriminatedUnion("action", [
    z.object({ action: z.literal("generate"), threadId: z.string().uuid() }),
    z.object({ action: z.literal("review"), threadId: z.string().uuid(), token: z.string().regex(WHATSAPP_TRANSFER_TOKEN),
        clientId: z.string().uuid(), confirm: z.boolean() }),
]);
function failure(error: string, status: number) {
    return NextResponse.json({ error }, { status });
}
type Access = { ok: true; thread: { id: string; instagram_user_id: string } } | { ok: false; error: NextResponse };
async function authorize(threadId: string): Promise<Access> {
    const { user, attendant } = await getCurrentAttendantFromRequest();
    if (!user) return { ok: false, error: failure("Não autenticado.", 401) };
    if (!attendant?.is_online) return { ok: false, error: failure("Atendimento indisponível.", 403) };
    // Social inbox threads use the same access rule as message sending.
    const { data, error } = await supabase.from("thread")
        .select("id,instagram_user_id,channel").eq("id", threadId)
        .in("channel", ["Instagram", "Facebook"]).maybeSingle();
    if (error) throw error;
    if (!data?.instagram_user_id) return { ok: false, error: failure("Conversa social não encontrada.", 404) };
    return { ok: true, thread: data };
}

export async function POST(request: NextRequest) {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return failure("Dados inválidos.", 400);
    try {
        const access = await authorize(parsed.data.threadId);
        if (!access.ok) return access.error;
        if (parsed.data.action === "review") {
            const { token, clientId, threadId, confirm } = parsed.data;
            const { data, error } = await supabase.rpc("whatsapp_transfer_review", {
                p_token: token, p_client: clientId, p_thread: threadId, p_confirm: confirm,
            });
            if (error) throw error;
            if (!data) return failure("O vínculo não está mais disponível. Atualize a conversa.", 409);
            return NextResponse.json({ ok: true });
        }
        const token = randomBytes(16).toString("hex");
        const origin = process.env.WHATSAPP_TRANSFER_BASE_URL?.trim() || request.nextUrl.origin;
        const link = new URL("/api/whatsapp-transfer/" + token, origin);
        if (link.protocol !== "https:" && link.hostname !== "localhost") {
            throw new Error("Invalid WhatsApp transfer origin");
        }
        const { error } = await supabase.from("whatsapp_transfer_links").insert({
            token, instagram_user_id: access.thread.instagram_user_id, thread_id: access.thread.id,
        });
        if (error) throw error;
        return NextResponse.json({ link: link.toString() }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
        console.error("[inbox/whatsapp-transfer] failed", error instanceof Error ? error.message : "database error");
        return failure("Não foi possível preparar o vínculo.", 500);
    }
}

type Candidate = {
    token: string; client_id: string; score: number; signals: string[];
    clients: { name: string | null; phone: string | null };
};
export async function GET(request: NextRequest) {
    const threadId = z.string().uuid().safeParse(request.nextUrl.searchParams.get("threadId"));
    if (!threadId.success) return failure("Conversa inválida.", 400);
    try {
        const access = await authorize(threadId.data);
        if (!access.ok) return access.error;
        const { data, error } = await supabase.from("whatsapp_transfer_matches")
            .select("token,client_id,score,signals,clients!inner(name,phone),whatsapp_transfer_links!inner(thread_id)")
            .eq("whatsapp_transfer_links.thread_id", threadId.data).eq("status", "pending").gte("score", 35)
            .order("score", { ascending: false }).limit(20).returns<Candidate[]>();
        if (error) throw error;
        const matches = [...new Map((data ?? []).slice().reverse().map(row => [row.client_id, row])).values()]
            .sort((a,b) => b.score-a.score).map(row => ({
                token: row.token, clientId: row.client_id, name: row.clients.name ?? "Sem nome",
                phone: row.clients.phone, signals: row.signals,
            }));
        return NextResponse.json({ matches }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
        console.error("[inbox/whatsapp-transfer] candidates failed", error instanceof Error ? error.message : "database error");
        return failure("Não foi possível consultar os vínculos.", 500);
    }
}

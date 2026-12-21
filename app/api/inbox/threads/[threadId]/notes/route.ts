// app/api/inbox/threads/[threadId]/notes/route.ts
import { NextResponse } from "next/server";

import { supabase } from "@/lib";
import type { ClientNote } from "@/types/inbox";
import { getCurrentAttendantFromRequest } from "@/lib/attendants/getCurrentAttendantFromRequest";

export async function POST(
    request: Request,
    { params }: { params: Promise<{ threadId: string }> },
) {
    const { threadId: itemId } = await params;
    const isHistory = new URL(request.url).searchParams.get("item_type") === "conversation";
    const body = await request.json().catch(() => null);
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text) {
        return NextResponse.json({ ok: false, error: "Escreva uma nota." }, { status: 400 });
    }

    const { attendant } = await getCurrentAttendantFromRequest();
    if (!attendant || !attendant.is_online) {
        return NextResponse.json({ ok: false, error: "Acesso não permitido." }, { status: 403 });
    }

    const { data: item, error: itemError } = await supabase
        .from(isHistory ? "conversations" : "thread")
        .select(`id, client_id, instagram_user_id, instagram_user:instagram_users!${isHistory ? "conversations" : "thread"}_instagram_user_id_fkey(client_id)`)
        .eq("id", itemId)
        .or(`channel.in.(Instagram,Facebook),${isHistory ? "attendant_id" : "assigned_attendant_id"}.eq.${attendant.id}`)
        .maybeSingle();

    if (itemError) {
        return NextResponse.json({ ok: false, error: "Não foi possível localizar a conversa." }, { status: 500 });
    }
    if (!item) {
        return NextResponse.json({ ok: false, error: "Conversa não encontrada." }, { status: 404 });
    }
    const socialContact = Array.isArray(item.instagram_user) ? item.instagram_user[0] : item.instagram_user;
    const clientId = item.client_id ?? socialContact?.client_id ?? null;
    if (!clientId && !item.instagram_user_id) {
        return NextResponse.json({ ok: false, error: "Contato não encontrado." }, { status: 422 });
    }

    const noteId = body?.note_id;
    if (noteId !== undefined && (typeof noteId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(noteId))) {
        return NextResponse.json({ ok: false, error: "Identificador de nota inválido." }, { status: 400 });
    }
    const note: ClientNote = {
        id: noteId ?? crypto.randomUUID(),
        author_name: attendant.name,
        text,
        created_at: new Date().toISOString(),
    };

    const { data: saved, error } = await supabase.rpc("append_inbox_contact_note", {
        p_client_id: clientId,
        p_instagram_user_id: clientId ? null : item.instagram_user_id,
        p_note: note,
    });
    if (error || !saved) {
        console.error("[inbox] failed to save comment", error);
        return NextResponse.json({ ok: false, error: "Não foi possível adicionar a nota." }, { status: 500 });
    }

    return NextResponse.json({ ok: true, note });
}

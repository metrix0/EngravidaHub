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

    const contact = await findNoteContact(itemId, isHistory, attendant.id);
    if ("response" in contact) return contact.response;
    const { clientId, instagramUserId } = contact;

    const noteId = body?.note_id;
    if (noteId !== undefined && (typeof noteId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(noteId))) {
        return NextResponse.json({ ok: false, error: "Identificador de nota inválido." }, { status: 400 });
    }
    const note: ClientNote = {
        id: noteId ?? crypto.randomUUID(),
        author_name: attendant.name,
        author_id: attendant.id,
        text,
        created_at: new Date().toISOString(),
    };

    const { data: saved, error } = await supabase.rpc("append_inbox_contact_note", {
        p_client_id: clientId,
        p_instagram_user_id: clientId ? null : instagramUserId,
        p_note: note,
    });
    if (error || !saved) {
        console.error("[inbox] failed to save comment", error);
        return NextResponse.json({ ok: false, error: "Não foi possível adicionar a nota." }, { status: 500 });
    }

    return NextResponse.json({ ok: true, note });
}

export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ threadId: string }> },
) {
    const { threadId: itemId } = await params;
    const { searchParams } = new URL(request.url);
    const noteId = searchParams.get("note_id");
    if (!noteId || noteId.length > 128) {
        return NextResponse.json({ ok: false, error: "Identificador de nota inválido." }, { status: 400 });
    }

    const { attendant } = await getCurrentAttendantFromRequest();
    if (!attendant || !attendant.is_online) {
        return NextResponse.json({ ok: false, error: "Acesso não permitido." }, { status: 403 });
    }

    const contact = await findNoteContact(itemId, searchParams.get("item_type") === "conversation", attendant.id);
    if ("response" in contact) return contact.response;

    const { data: deleted, error } = await supabase.rpc("delete_inbox_contact_note", {
        p_client_id: contact.clientId,
        p_instagram_user_id: contact.instagramUserId,
        p_note_id: noteId,
        p_attendant_id: attendant.id,
    });
    if (error) {
        console.error("[inbox] failed to delete note", error);
        return NextResponse.json({ ok: false, error: "Não foi possível excluir a nota." }, { status: 500 });
    }
    if (!deleted) {
        return NextResponse.json({ ok: false, error: "Nota não encontrada ou não pertence a você." }, { status: 403 });
    }

    return NextResponse.json({ ok: true });
}

async function findNoteContact(
    itemId: string,
    isHistory: boolean,
    attendantId: string,
): Promise<{ response: NextResponse } | { clientId: string | null; instagramUserId: string | null }> {
    const { data: item, error: itemError } = await supabase
        .from(isHistory ? "conversations" : "thread")
        .select(`id, client_id, instagram_user_id, instagram_user:instagram_users!${isHistory ? "conversations" : "thread"}_instagram_user_id_fkey(client_id)`)
        .eq("id", itemId)
        .or(`channel.in.(Instagram,Facebook),${isHistory ? "attendant_id" : "assigned_attendant_id"}.eq.${attendantId}`)
        .maybeSingle();

    if (itemError) {
        return { response: NextResponse.json({ ok: false, error: "Não foi possível localizar a conversa." }, { status: 500 }) };
    }
    if (!item) {
        return { response: NextResponse.json({ ok: false, error: "Conversa não encontrada." }, { status: 404 }) };
    }
    const socialContact = Array.isArray(item.instagram_user) ? item.instagram_user[0] : item.instagram_user;
    const clientId = item.client_id ?? socialContact?.client_id ?? null;
    if (!clientId && !item.instagram_user_id) {
        return { response: NextResponse.json({ ok: false, error: "Contato não encontrado." }, { status: 422 }) };
    }

    return { clientId, instagramUserId: item.instagram_user_id ?? null };
}

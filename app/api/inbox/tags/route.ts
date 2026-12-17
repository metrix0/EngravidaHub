import { NextRequest, NextResponse } from "next/server";
import { getServerTabAccess } from "@/lib/auth/getServerTabAccess";
import { getCurrentAttendantFromRequest } from "@/lib/attendants/getCurrentAttendantFromRequest";
import { supabase } from "@/lib/supabase/client";
import { isInboxTagColor } from "@/lib/inbox/tagColors";

export const dynamic = "force-dynamic";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

async function allowSettings() {
    const access = await getServerTabAccess("configuracoes_inbox");
    return access.ok === false ? fail(access.error, access.status) : null;
}

async function allowInbox() {
    const access = await getServerTabAccess("inbox");
    if (access.ok === false) return fail(access.error, access.status);
    const { attendant } = await getCurrentAttendantFromRequest();
    return !attendant?.is_online ? fail("Atendente offline ou indisponível.", 403) : null;
}

async function allowCatalog() {
    const access = await getServerTabAccess("inbox");
    if (access.ok === true) return null;
    if (access.status !== 403) return fail(access.error, access.status);
    return allowSettings();
}

async function parse(request: NextRequest): Promise<Record<string, unknown>> {
    const data: unknown = await request.json().catch(() => null);
    return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
}

function tagName(body: Record<string, unknown>) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    return name && name.length <= 40 ? name : null;
}

function writeError(error: { code?: string }) {
    if (error.code === "23505") return fail("Já existe uma tag com este nome.", 409);
    if (error.code === "23503") return fail("Tag ou contato não encontrado.", 404);
    return fail("Não foi possível salvar a tag.", 500);
}

export async function GET(request: NextRequest) {
    const contactId = request.nextUrl.searchParams.get("contact_id");
    const denied = contactId !== null ? await allowInbox() : await allowCatalog();
    if (denied) return denied;
    if (contactId !== null && !validId(contactId)) return fail("Contato inválido.", 400);

    const [catalog, assignments] = await Promise.all([
        supabase.from("inbox_tags").select("id,name,color").order("name").order("id"),
        contactId ? supabase.from("inbox_contact_tags").select("tag_id").eq("instagram_user_id", contactId) : Promise.resolve(null),
    ]);
    if (catalog.error || assignments?.error) return fail("Não foi possível carregar as tags.", 500);
    return respond({ tags: catalog.data ?? [], assignedIds: assignments?.data?.map((row) => row.tag_id) ?? [] });
}

export async function POST(request: NextRequest) {
    const denied = await allowSettings();
    if (denied) return denied;
    const body = await parse(request);
    const name = tagName(body);
    const color = body.color === undefined ? "gray" : body.color;
    if (!name) return fail("Informe um nome de até 40 caracteres.", 400);
    if (!isInboxTagColor(color)) return fail("Cor da tag inválida.", 400);
    const { data, error } = await supabase.from("inbox_tags").insert({ name, color }).select("id,name,color").single();
    return error ? writeError(error) : respond({ tag: data }, 201);
}

export async function PATCH(request: NextRequest) {
    const denied = await allowSettings();
    if (denied) return denied;
    const body = await parse(request);
    const name = tagName(body);
    if (!name || !validId(body.id)) return fail("Dados da tag inválidos.", 400);
    const color = body.color;
    if (color !== undefined && !isInboxTagColor(color)) return fail("Cor da tag inválida.", 400);
    const { data, error } = await supabase.from("inbox_tags").update({ name, ...(color === undefined ? {} : { color }) }).eq("id", body.id).select("id,name,color").maybeSingle();
    if (error) return writeError(error);
    return data ? respond({ tag: data }) : fail("Tag não encontrada.", 404);
}

export async function DELETE(request: NextRequest) {
    const denied = await allowSettings();
    if (denied) return denied;
    const id = request.nextUrl.searchParams.get("id");
    if (!validId(id)) return fail("Tag inválida.", 400);
    const { data, error } = await supabase.from("inbox_tags").delete().eq("id", id).select("id").maybeSingle();
    if (error) return fail("Não foi possível remover a tag.", 500);
    return data ? respond({ ok: true }) : fail("Tag não encontrada.", 404);
}

export async function PUT(request: NextRequest) {
    const denied = await allowInbox();
    if (denied) return denied;
    const { contactId, tagId, assigned } = await parse(request);
    if (!validId(contactId) || !validId(tagId) || typeof assigned !== "boolean") return fail("Dados da tag inválidos.", 400);

    const { data: contact, error: contactError } = await supabase.from("instagram_users").select("id").eq("id", contactId).maybeSingle();
    if (contactError) return fail("Não foi possível localizar o contato.", 500);
    if (!contact) return fail("Contato não encontrado.", 404);

    const { error } = assigned
        ? await supabase.from("inbox_contact_tags").upsert({ instagram_user_id: contactId, tag_id: tagId }, { onConflict: "instagram_user_id,tag_id", ignoreDuplicates: true })
        : await supabase.from("inbox_contact_tags").delete().eq("instagram_user_id", contactId).eq("tag_id", tagId);
    return error ? writeError(error) : respond({ ok: true });
}

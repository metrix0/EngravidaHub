// app/api/inbox/threads/[threadId]/route.ts
import { NextResponse } from "next/server";

import { getCurrentAttendantFromRequest } from "@/lib/attendants/getCurrentAttendantFromRequest";
import { isPreservedMessageText } from "@/lib/messages/preservedMessage";
import { supabase } from "@/lib/supabase/client";
import type {
    ClientNote,
    InboxChannel,
    InboxItemType,
    InboxMessage,
    InboxNote,
    InboxTag,
    InboxThreadDetail,
    InboxThreadDetailResponse,
} from "@/types/inbox";

import { getInboxReplyState } from "@/lib/inbox/replyWindow";

export async function GET(
    request: Request,
    { params }: { params: Promise<{ threadId: string }> },
) {
    const { threadId: itemId } = await params;
    const { searchParams } = new URL(request.url);
    const itemType = normalizeItemType(searchParams.get("item_type"));

    const { attendant } = await getCurrentAttendantFromRequest();

    if (!attendant || !attendant.is_online) {
        return NextResponse.json(
            { ok: false, error: "Not allowed" },
            { status: 403 },
        );
    }

    return itemType === "conversation"
        ? loadConversationDetail({
            conversationId: itemId,
            attendantId: attendant.id,
            attendantName: attendant.name,
        })
        : loadThreadDetail({
            threadId: itemId,
            attendantId: attendant.id,
            attendantName: attendant.name,
        });
}

export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ threadId: string }> },
) {
    const { threadId } = await params;
    const body = await request.json();

    const { attendant } = await getCurrentAttendantFromRequest();

    if (!attendant || !attendant.is_online) {
        return NextResponse.json(
            { ok: false, error: "Not allowed" },
            { status: 403 },
        );
    }

    if (typeof body.manually_unread === "boolean") {
        let query = supabase
            .from("thread")
            .update({ manually_unread: body.manually_unread })
            .eq("id", threadId)
            .or(`channel.in.(Instagram,Facebook),assigned_attendant_id.eq.${attendant.id}`);

        query = typeof body.conversation_id === "string"
            ? query.eq("status", "closed").eq("latest_conversation_id", body.conversation_id)
            : query.eq("status", "open");

        if (body.manually_unread) {
            query = query.eq("unread_count", 0);
        }

        const { data, error } = await query.select("id").maybeSingle();
        if (error || !data) {
            return NextResponse.json(
                { ok: false, error: error?.message ?? "Conversation is no longer eligible" },
                { status: error ? 500 : 409 },
            );
        }
    }

    if (body.read === true) {
        const { error } = await supabase
            .from("thread")
            .update({ unread_count: 0 })
            .gt("unread_count", 0)
            .eq("id", threadId)
            .eq("status", "open")
            .or(`channel.in.(Instagram,Facebook),assigned_attendant_id.eq.${attendant.id}`);

        if (error) {
            return NextResponse.json(
                { ok: false, error: error.message },
                { status: 500 },
            );
        }
    }

    if (body.funnel_stage_id) {
        const result = await moveClientToStage({
            threadId,
            toStageId: body.funnel_stage_id,
            attendantId: attendant.id,
        });

        if (!result.ok) {
            return NextResponse.json(
                { ok: false, error: result.error },
                { status: 500 },
            );
        }
    }

    if (body.stage_action === "previous" || body.stage_action === "next") {
        const result = await moveClientByDirection({
            threadId,
            direction: body.stage_action,
            attendantId: attendant.id,
        });

        if (!result.ok) {
            return NextResponse.json(
                { ok: false, error: result.error },
                { status: 500 },
            );
        }
    }

    return NextResponse.json({ ok: true });
}

async function loadThreadDetail({
    threadId,
    attendantId,
    attendantName,
}: {
    threadId: string;
    attendantId: string;
    attendantName: string;
}) {
    const { data: thread, error: threadError } = await supabase
        .from("thread")
        .select(`
            *,
            clients (
                id,
                name,
                phone,
                email,
                state,
                country,
                unit_id,
                units (
                    id,
                    name
                ),
                utm_source,
                utm_campaign,
                funnel_stage_id,
                notes,
                funnel_stages (
                    id,
                    name,
                    position,
                    color,
                    funnels (
                        id,
                        name
                    )
                )
            ),
            instagram_user:instagram_users!thread_instagram_user_id_fkey (
                id,
                client_id,
                username,
                display_name,
                notes,
                inbox_contact_tags(tag:inbox_tags(id,name,color)),
                linked_client:clients!instagram_users_client_id_fkey (
                    id,
                    name,
                    phone,
                    email,
                    state,
                    country,
                    unit_id,
                    units (
                        id,
                        name
                    ),
                    last_origin,
                    last_tunnel,
                    utm_campaign,
                    funnel_stage_id,
                    notes,
                    funnel_stages (
                        id,
                        name,
                        position,
                        color,
                        funnels (
                            id,
                            name
                        )
                    )
                )
            ),
            attendants (
                id,
                name
            ),
            conversations (
                id,
                tunnel,
                origin,
                conversation_analysis_id,
                analysis:conversation_analysis!conversations_conversation_analysis_id_fkey (
                    id,
                    conversation_goal,
                    customer_start_intent,
                    customer_final_state,
                    short_label
                )
            ),
            messages!messages_thread_id_fkey (
                id,
                sender_type,
                sender_name,
                text,
                sent_at,
                sequence_index,
                external_id,
                external_contact_id
            )
        `)
        .eq("id", threadId)
        .eq("status", "open")
        .or(`channel.in.(Instagram,Facebook),assigned_attendant_id.eq.${attendantId}`)
        .is("messages.conversation_id", null)
        .order("sent_at", { ascending: true, referencedTable: "messages" })
        .order("sequence_index", { ascending: true, referencedTable: "messages" })
        .maybeSingle();

    if (threadError) {
        return NextResponse.json(
            { ok: false, error: threadError.message },
            { status: 500 },
        );
    }

    if (!thread) {
        return NextResponse.json(
            { ok: false, error: "Thread not found" },
            { status: 404 },
        );
    }

    const { messages, ...threadDetails } = thread;
    const mappedMessages = (messages ?? []).map(mapMessage);
    const historyBefore = mappedMessages[0]?.sent_at ?? new Date().toISOString();
    const [hasOlder] = await Promise.all([
        hasOlderConversations({
            clientId: thread.client_id ?? null,
            instagramUserId: thread.instagram_user_id ?? null,
            before: historyBefore,
        }),
        thread.unread_count > 0
            ? supabase.from("thread").update({ unread_count: 0 })
                .eq("id", thread.id).eq("status", "open").gt("unread_count", 0)
                .or(`channel.in.(Instagram,Facebook),assigned_attendant_id.eq.${attendantId}`)
            : Promise.resolve(),
    ]);
    const replyState = getInboxReplyState(thread.last_client_message_at, thread.channel === "Instagram" || thread.channel === "Facebook" || thread.source === "zernio");

    const response: InboxThreadDetailResponse = {
        item: {
            ...mapThreadBase(threadDetails),
            item_type: "thread",
            id: thread.id,
            thread_id: thread.id,
            conversation_id: null,
            status: "open",
            messages: mappedMessages,
            notes: await mapContactNotes(thread, attendantId, attendantName),
            can_reply: replyState.canReply,
            reply_window_ends_at: replyState.windowEndsAt,
            has_older_conversations: hasOlder,
            history_before: historyBefore,
        },
    };

    return NextResponse.json(response);
}

async function loadConversationDetail({
    conversationId,
    attendantId,
    attendantName,
}: {
    conversationId: string;
    attendantId: string;
    attendantName: string;
}) {
    const { data: conversation, error: conversationError } = await supabase
        .from("conversations")
        .select(`
            id,
            client_id,
            instagram_user_id,
            thread_id,
            source,
            channel,
            started_at,
            ended_at,
            attendant_id,
            attendant_chat_name,
            last_message_text,
            last_message_at,
            conversation_analysis_id,
            clients (
                id,
                name,
                phone,
                email,
                state,
                country,
                unit_id,
                units (
                    id,
                    name
                ),
                utm_source,
                utm_campaign,
                funnel_stage_id,
                notes,
                funnel_stages (
                    id,
                    name,
                    position,
                    color,
                    funnels (
                        id,
                        name
                    )
                )
            ),
            instagram_user:instagram_users!conversations_instagram_user_id_fkey (
                id,
                client_id,
                username,
                display_name,
                notes,
                inbox_contact_tags(tag:inbox_tags(id,name,color)),
                linked_client:clients!instagram_users_client_id_fkey (
                    id,
                    name,
                    phone,
                    email,
                    state,
                    country,
                    unit_id,
                    units (
                        id,
                        name
                    ),
                    last_origin,
                    last_tunnel,
                    utm_campaign,
                    funnel_stage_id,
                    notes,
                    funnel_stages (
                        id,
                        name,
                        position,
                        color,
                        funnels (
                            id,
                            name
                        )
                    )
                )
            ),
            attendants (
                id,
                name
            ),
            analysis:conversation_analysis!conversations_conversation_analysis_id_fkey (
                id,
                conversation_goal,
                customer_start_intent,
                customer_final_state,
                short_label
            )
        `)
        .eq("id", conversationId)
        .or(`channel.in.(Instagram,Facebook),attendant_id.eq.${attendantId}`)
        .maybeSingle();

    if (conversationError) {
        return NextResponse.json(
            { ok: false, error: conversationError.message },
            { status: 500 },
        );
    }

    if (!conversation) {
        return NextResponse.json(
            { ok: false, error: "Conversation not found" },
            { status: 404 },
        );
    }

    const historyBefore = conversation.started_at;
    const [{ data: messages, error: messagesError }, thread, hasOlder] = await Promise.all([
        supabase
            .from("messages")
            .select("*")
            .eq("conversation_id", conversation.id)
            .order("sent_at", { ascending: true })
            .order("sequence_index", { ascending: true }),
        findThreadForConversation(conversation),
        hasOlderConversations({
            clientId: conversation.client_id ?? null,
            instagramUserId: conversation.instagram_user_id ?? null,
            before: historyBefore,
        }),
    ]);

    if (messagesError) {
        return NextResponse.json(
            { ok: false, error: messagesError.message },
            { status: 500 },
        );
    }

    if (
        (conversation.channel === "Instagram" || conversation.channel === "Facebook") &&
        thread?.status === "closed" &&
        thread.latest_conversation_id === conversation.id &&
        thread.unread_count > 0
    ) {
        const { error } = await supabase
            .from("thread")
            .update({ unread_count: 0 })
            .gt("unread_count", 0)
            .eq("id", thread.id)
            .eq("status", "closed")
            .eq("latest_conversation_id", conversation.id)
            .eq("updated_at", thread.updated_at);

        if (error) {
            return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
        }
    }

    const replyState = getInboxReplyState(thread?.last_client_message_at ?? null, thread?.channel === "Instagram" || thread?.channel === "Facebook" || thread?.source === "zernio");
    const canReply =
        Boolean(thread) &&
        thread?.status === "closed" &&
        (thread?.assigned_attendant_id === attendantId || thread?.channel === "Instagram" || thread?.channel === "Facebook") &&
        replyState.canReply;

    const mappedMessages = (messages ?? []).map(mapMessage);

    if (mappedMessages[0]) {
        mappedMessages[0] = {
            ...mappedMessages[0],
            conversation_boundary_label: formatConversationLabel(
                conversation.started_at,
                conversation.ended_at,
            ),
        };
    }

    const response: InboxThreadDetailResponse = {
        item: {
            ...mapConversationBase(conversation, thread),
            item_type: "conversation",
            id: conversation.id,
            thread_id: thread?.id ?? conversation.thread_id ?? null,
            conversation_id: conversation.id,
            status: "closed",
            messages: mappedMessages,
            notes: await mapContactNotes(conversation, attendantId, attendantName),
            can_reply: canReply,
            reply_window_ends_at: replyState.windowEndsAt,
            has_older_conversations: hasOlder,
            history_before: historyBefore,
        },
    };

    return NextResponse.json(response);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function findThreadForConversation(conversation: any) {
    let query = supabase
        .from("thread")
        .select("*")
        .limit(1);

    query = conversation.thread_id
        ? query.eq("id", conversation.thread_id)
        : conversation.client_id
          ? query.eq("client_id", conversation.client_id)
          : query.eq(
                "instagram_user_id",
                conversation.instagram_user_id,
            );

    const { data, error } = await query.maybeSingle();

    if (error) {
        throw error;
    }

    return data;
}

async function hasOlderConversations({
    clientId,
    instagramUserId,
    before,
}: {
    clientId: string | null;
    instagramUserId: string | null;
    before: string;
}) {
    if (!clientId && !instagramUserId) return false;

    let query = supabase
        .from("conversations")
        .select("id")
        .lt("started_at", before)
        .order("started_at", { ascending: false })
        .limit(1);

    query = instagramUserId
        ? query.eq("instagram_user_id", instagramUserId)
        : query.eq("client_id", clientId);

    const { data, error } = await query.maybeSingle();

    if (error) {
        throw error;
    }

    return Boolean(data);
}

async function moveClientByDirection({
    threadId,
    direction,
    attendantId,
}: {
    threadId: string;
    direction: "previous" | "next";
    attendantId: string;
}) {
    const { data: thread, error: threadError } = await supabase
        .from("thread")
        .select(`
            id,
            client_id,
            assigned_attendant_id,
            clients (
                id,
                funnel_stage_id,
                funnel_stages (
                    id,
                    funnel_id,
                    position
                )
            )
        `)
        .eq("id", threadId)
        .or(`channel.in.(Instagram,Facebook),assigned_attendant_id.eq.${attendantId}`)
        .maybeSingle();

    if (threadError) {
        return { ok: false, error: threadError.message };
    }

    if (!thread) {
        return { ok: false, error: "Thread not found" };
    }
    if (!thread.client_id) {
        return {
            ok: false,
            error: "Social users do not have a CRM funnel stage",
        };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const client = thread.clients as any;
    const currentStage = client?.funnel_stages;

    if (!client?.funnel_stage_id || !currentStage?.funnel_id) {
        return { ok: false, error: "Client has no current funnel stage" };
    }

    let query = supabase
        .from("funnel_stages")
        .select("*")
        .eq("funnel_id", currentStage.funnel_id)
        .order("position", { ascending: direction === "next" })
        .limit(1);

    query =
        direction === "next"
            ? query.gt("position", currentStage.position)
            : query.lt("position", currentStage.position);

    const { data: stages, error: stageError } = await query;

    if (stageError) {
        return { ok: false, error: stageError.message };
    }

    const nextStage = stages?.[0];

    if (!nextStage) {
        return { ok: true };
    }

    return moveClientToStage({
        threadId,
        toStageId: nextStage.id,
        attendantId,
    });
}

async function moveClientToStage({
    threadId,
    toStageId,
    attendantId,
}: {
    threadId: string;
    toStageId: string;
    attendantId: string;
}) {
    const { data: thread, error: threadError } = await supabase
        .from("thread")
        .select(`
            id,
            client_id,
            assigned_attendant_id,
            clients (
                id,
                funnel_stage_id
            )
        `)
        .eq("id", threadId)
        .or(`channel.in.(Instagram,Facebook),assigned_attendant_id.eq.${attendantId}`)
        .maybeSingle();

    if (threadError) {
        return { ok: false, error: threadError.message };
    }

    if (!thread) {
        return { ok: false, error: "Thread not found" };
    }
    if (!thread.client_id) {
        return {
            ok: false,
            error: "Social users do not have a CRM funnel stage",
        };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const client = thread.clients as any;
    const fromStageId = client?.funnel_stage_id ?? null;

    const { data: toStage, error: toStageError } = await supabase
        .from("funnel_stages")
        .select("id, funnel_id")
        .eq("id", toStageId)
        .maybeSingle();

    if (toStageError) {
        return { ok: false, error: toStageError.message };
    }

    if (!toStage) {
        return { ok: false, error: "Funnel stage not found" };
    }

    const { error: updateError } = await supabase
        .from("clients")
        .update({ funnel_stage_id: toStageId })
        .eq("id", thread.client_id);

    if (updateError) {
        return { ok: false, error: updateError.message };
    }

    await supabase.from("funnel_history").insert({
        client_id: thread.client_id,
        funnel_id: toStage.funnel_id,
        from_stage_id: fromStageId,
        to_stage_id: toStageId,
        moved_by_attendant_id: thread.assigned_attendant_id ?? null,
        note: "Movido pelo Inbox",
    });

    return { ok: true };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapThreadBase(row: any): Omit<
    InboxThreadDetail,
    | "id"
    | "item_type"
    | "thread_id"
    | "conversation_id"
    | "status"
    | "messages"
    | "notes"
    | "can_reply"
    | "reply_window_ends_at"
    | "has_older_conversations"
    | "history_before"
> {
    const instagramUser = normalizeRelation(row.instagram_user);
    const client = getEffectiveClient(row);
    const attendant = normalizeRelation(row.attendants);
    const latestConversation = normalizeRelation(row.conversations);
    const analysis = normalizeRelation(latestConversation?.analysis);
    const stage = normalizeRelation(client?.funnel_stages);
    const funnel = normalizeRelation(stage?.funnels);
    const channel = normalizeChannel(row.channel);
    const isSocial = channel === "Instagram" || channel === "Facebook";
    const name = getIdentityName(client, instagramUser, channel);

    return {
        client_id: row.client_id ?? instagramUser?.client_id ?? null,
        instagram_user_id: row.instagram_user_id ?? null,
        tags: mapTags(instagramUser?.inbox_contact_tags),
        identity_type: isSocial ? "instagram" : "client",
        instagram_username: instagramUser?.username ?? null,
        name,
        initials: getInitials(name),
        phone: client?.phone ?? null,
        channel,
        preview: cleanMessagePreview(row.last_message_text, "Sem mensagens"),
        time: formatTimeAgo(row.last_message_at ?? row.updated_at),
        unread: row.unread_count ?? 0,
        city: client?.state ?? null,
        unit_name: getUnitName(client?.units),
        funnel: isSocial ? "Não se aplica" : funnel?.name ?? "Sem funil",
        funnelStage: isSocial
            ? getSocialUserLabel(channel)
            : stage?.name ?? "Sem etapa",
        funnel_stage_id: client?.funnel_stage_id ?? null,
        intent:
            analysis?.customer_start_intent ??
            analysis?.conversation_goal ??
            null,
        origin: isSocial
            ? null
            : latestConversation?.origin ?? client?.utm_source ?? null,
        campaign: isSocial ? null : client?.utm_campaign ?? null,
        responsible: attendant?.name ?? null,
        lastContact: formatTimeAgo(row.last_message_at ?? row.updated_at),
    };
}

function mapConversationBase(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    conversation: any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    thread: any,
): Omit<
    InboxThreadDetail,
    | "id"
    | "item_type"
    | "thread_id"
    | "conversation_id"
    | "status"
    | "messages"
    | "notes"
    | "can_reply"
    | "reply_window_ends_at"
    | "has_older_conversations"
    | "history_before"
> {
    const instagramUser = normalizeRelation(conversation.instagram_user);
    const client = getEffectiveClient(conversation);
    const attendant = normalizeRelation(conversation.attendants);
    const analysis = normalizeRelation(conversation.analysis);
    const stage = normalizeRelation(client?.funnel_stages);
    const funnel = normalizeRelation(stage?.funnels);
    const channel = normalizeChannel(
        conversation.channel ?? thread?.channel,
    );
    const isSocial =
        channel === "Instagram" ||
        channel === "Facebook" ||
        conversation.source === "zernio";
    const name = getIdentityName(client, instagramUser, channel);
    const lastActivity =
        conversation.last_message_at ??
        conversation.ended_at ??
        conversation.started_at;

    return {
        client_id: conversation.client_id ?? instagramUser?.client_id ?? null,
        instagram_user_id: conversation.instagram_user_id ?? null,
        tags: mapTags(instagramUser?.inbox_contact_tags),
        identity_type: isSocial ? "instagram" : "client",
        instagram_username: instagramUser?.username ?? null,
        name,
        initials: getInitials(name),
        phone: client?.phone ?? null,
        channel,
        preview: cleanMessagePreview(
            conversation.last_message_text,
            cleanMessageText(
                analysis?.short_label ?? "Conversa finalizada",
            ),
        ),
        time: formatTimeAgo(lastActivity),
        unread: 0,
        city: client?.state ?? null,
        unit_name: getUnitName(client?.units),
        funnel: isSocial ? "Não se aplica" : funnel?.name ?? "Sem funil",
        funnelStage: isSocial
            ? getSocialUserLabel(channel)
            : stage?.name ?? "Sem etapa",
        funnel_stage_id: client?.funnel_stage_id ?? null,
        intent:
            analysis?.customer_start_intent ??
            analysis?.conversation_goal ??
            null,
        origin: isSocial
            ? null
            : conversation.source ?? client?.utm_source ?? null,
        campaign: isSocial ? null : client?.utm_campaign ?? null,
        responsible:
            attendant?.name ?? conversation.attendant_chat_name ?? null,
        lastContact: formatTimeAgo(lastActivity),
    };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapMessage(message: any): InboxMessage {
    return {
        id: message.id,
        from: message.sender_type === "client" ? "client" : "attendant",
        sender_type: message.sender_type,
        sender_name: message.sender_name ?? null,
        text: cleanMessageText(message.text),
        time: formatMessageTime(message.sent_at),
        sent_at: message.sent_at,
        sequence_index: message.sequence_index ?? null,
        external_id: message.external_id ?? null,
        external_contact_id: message.external_contact_id ?? null,
    };
}

function mapTags(value: { tag: InboxTag | InboxTag[] | null }[] | null | undefined): InboxTag[] {
    return (value ?? []).flatMap((entry) => {
        const tag = normalizeRelation(entry.tag);
        return tag ? [tag] : [];
    }).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

function normalizeRelation<T>(value: T | T[] | null | undefined) {
    return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

function getEffectiveClient(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    row: any,
) {
    const directClient = normalizeRelation(row.clients);
    if (directClient) return directClient;

    const instagramUser = normalizeRelation(row.instagram_user);
    return normalizeRelation(instagramUser?.linked_client);
}

function getIdentityName(
    client: { name?: string | null } | null,
    instagramUser: {
        display_name?: string | null;
        username?: string | null;
    } | null,
    channel: InboxChannel,
) {
    return (
        client?.name?.trim() ||
        instagramUser?.display_name?.trim() ||
        (instagramUser?.username
            ? `@${instagramUser.username.replace(/^@+/, "")}`
            : null) ||
        (instagramUser ? getSocialUserLabel(channel) : "Cliente sem nome")
    );
}

function getSocialUserLabel(channel: InboxChannel) {
    return channel === "Facebook"
        ? "Usuário do Facebook"
        : "Usuário do Instagram";
}

// Keep existing CRM notes visible alongside comments added on a social contact.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function mapContactNotes(row: any, attendantId: string, attendantName: string): Promise<InboxNote[]> {
    const clientNotes = getEffectiveClient(row)?.notes;
    const socialNotes = normalizeRelation(row.instagram_user)?.notes;
    const notes: ClientNote[] = [
        ...(Array.isArray(clientNotes) ? clientNotes : []),
        ...(Array.isArray(socialNotes) ? socialNotes : []),
    ];
    let canDeleteLegacy = false;
    if (notes.some((note) => note.author_id == null && note.author_name === attendantName)) {
        const { count, error } = await supabase.from("attendants")
            .select("id", { count: "exact", head: true })
            .eq("name", attendantName);
        canDeleteLegacy = !error && count === 1;
    }

    return [...new Map(notes.map((note) => [note.id, note])).values()]
        .map((note) => ({
            id: note.id,
            author: note.author_name ?? "Atendente",
            author_id: note.author_id,
            can_delete: note.author_id != null
                ? note.author_id === attendantId
                : canDeleteLegacy && note.author_name === attendantName,
            time: formatTimeAgo(note.created_at),
            text: note.text,
            created_at: note.created_at,
        }))
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

function getUnitName(value: unknown) {
    if (Array.isArray(value)) {
        const first = value[0] as { name?: unknown } | undefined;
        return typeof first?.name === "string" ? first.name : null;
    }

    if (value && typeof value === "object") {
        const name = (value as { name?: unknown }).name;
        return typeof name === "string" ? name : null;
    }

    return null;
}

function normalizeItemType(value: string | null): InboxItemType {
    return value === "conversation" ? "conversation" : "thread";
}

function normalizeChannel(value: string | null): InboxChannel {
    if (value === "Instagram" || value === "Facebook" || value === "WhatsApp") {
        return value;
    }

    return "WhatsApp";
}

function formatConversationLabel(startedAt: string, endedAt: string | null) {
    const start = new Intl.DateTimeFormat("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
    }).format(new Date(startedAt));

    if (!endedAt) return `Conversa de ${start}`;

    const end = new Intl.DateTimeFormat("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
    }).format(new Date(endedAt));

    return start === end
        ? `Conversa de ${start}`
        : `Conversa de ${start} a ${end}`;
}

function getInitials(name: string) {
    return name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => word[0]?.toUpperCase())
        .join("");
}

function formatTimeAgo(value: string | null) {
    if (!value) return "-";

    const date = new Date(value);
    const diffMs = Date.now() - date.getTime();
    const diffSeconds = Math.max(0, Math.floor(diffMs / 1000));
    const diffMinutes = Math.floor(diffSeconds / 60);
    const diffHours = Math.floor(diffMinutes / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffSeconds < 30) return "agora";
    if (diffMinutes < 1) return "há menos de 1 min";
    if (diffMinutes === 1) return "1 min";
    if (diffMinutes < 60) return `${diffMinutes} min`;
    if (diffHours === 1) return "1 h";
    if (diffHours < 24) return `${diffHours} h`;
    if (diffDays === 1) return "1 d";

    return `${diffDays} d`;
}

function formatMessageTime(value: string) {
    return new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        hour: "2-digit",
        minute: "2-digit",
    }).format(new Date(value));
}

function cleanMessageText(text: string) {
    return text
        .replace(/<\/?b>/gi, "")
        .replace(/<\/?strong>/gi, "")
        .trim();
}

function cleanMessagePreview(
    text: string | null | undefined,
    fallback: string,
) {
    const cleaned = cleanMessageText(text ?? "");
    return cleaned && !isPreservedMessageText(cleaned) ? cleaned : fallback;
}

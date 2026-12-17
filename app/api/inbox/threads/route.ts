// app/api/inbox/threads/route.ts
import { NextResponse } from "next/server";

import { getCurrentAttendantFromRequest } from "@/lib/attendants/getCurrentAttendantFromRequest";
import { isPreservedMessageText } from "@/lib/messages/preservedMessage";
import { supabase } from "@/lib/supabase/client";
import type {
    InboxChannel,
    InboxStatus,
    InboxTag,
    InboxThreadListItem,
    InboxThreadsResponse,
} from "@/types/inbox";

const PAGE_SIZE_DEFAULT = 10;
const MAX_FETCH = 5000;
type SearchPage = { ids: string[]; total: number };
type ListWindow = { channel: "all" | "Instagram" | "Facebook"; from: number; size: number; searchPage?: SearchPage };

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, Number(searchParams.get("page") ?? 1));
    const pageSize = Math.max(
        1,
        Math.min(100, Number(searchParams.get("page_size") ?? PAGE_SIZE_DEFAULT)),
    );
    const status = normalizeStatus(searchParams.get("status")) ?? "open";
    const search = searchParams.get("search")?.trim().toLowerCase() ?? "";
    const { attendant } = await getCurrentAttendantFromRequest();

    if (!attendant || !attendant.is_online) {
        return NextResponse.json({
            items: [],
            total: 0,
            page,
            page_size: pageSize,
        });
    }

    const channelParam = searchParams.get("channel");
    const channel = channelParam === "all" || channelParam === "Instagram" || channelParam === "Facebook" ? channelParam : null;
    const tagId = searchParams.get("tag_id");
    if (tagId && (!channel || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tagId))) {
        return NextResponse.json({ error: "Tag inválida." }, { status: 400 });
    }
    const window: ListWindow | undefined = channel ? { channel, from: (page - 1) * pageSize, size: pageSize } : undefined;
    const unreadOnly = searchParams.get("unread") === "true";
    if (unreadOnly && !window) {
        return NextResponse.json({ error: "A social channel is required" }, { status: 400 });
    }

    const term = search.replace(/[%,()*"\\]/g, " ").trim().replace(/\s+/g, " ");
    if (window && (term || tagId)) {
        const { data, error } = await supabase.rpc("inbox_search_page", {
            p_channel: window.channel,
            p_closed: status === "closed",
            p_unread: unreadOnly,
            p_term: term,
            p_offset: window.from,
            p_limit: window.size,
            p_tag_id: tagId,
        });
        if (error) {
            return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
        }
        window.searchPage = data as SearchPage;
        if (!window.searchPage.ids.length) {
            return NextResponse.json({ items: [], total: window.searchPage.total, page, page_size: pageSize });
        }
    }

    const result = status === "closed" && !unreadOnly
        ? await loadClosedConversations(attendant.id, window)
        : await loadThreads(attendant.id, window, unreadOnly);

    if (!result.ok) return result.response;

    const filtered = search && !channel
        ? result.items.filter((item) =>
              [
                  item.name,
                  item.phone,
                  item.preview,
                  item.city,
                  item.unit_name,
                  item.origin,
                  item.campaign,
                  item.responsible,
                  item.funnel,
                  item.funnelStage,
              ]
                  .filter(Boolean)
                  .some((value) =>
                      String(value).toLowerCase().includes(search),
                  ),
          )
        : result.items;
    const start = (page - 1) * pageSize;
    const end = start + pageSize;
    const response: InboxThreadsResponse = {
        items: channel ? filtered : filtered.slice(start, end),
        total: channel ? result.total ?? 0 : filtered.length,
        page,
        page_size: pageSize,
    };

    return NextResponse.json(response);
}

async function loadThreads(attendantId: string, window?: ListWindow, unreadOnly = false) {
    let query = supabase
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
                last_origin,
                last_tunnel,
                utm_campaign,
                funnel_stage_id,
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
                started_at,
                last_message_at,
                last_message_text,
                attendant_chat_name,
                attendants (id, name),
                analysis:conversation_analysis!conversations_conversation_analysis_id_fkey (
                    id,
                    conversation_goal,
                    customer_start_intent,
                    customer_final_state,
                    short_label
                )
            )
        `, { count: "exact" })
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false });
    query = unreadOnly
        ? query.or("unread_count.gt.0,manually_unread.eq.true").or("status.eq.open,latest_conversation_id.not.is.null")
        : query.eq("status", "open");
    query = window ? (window.channel === "all" ? query.in("channel", ["Instagram", "Facebook"]) : query.eq("channel", window.channel)) : query.eq("assigned_attendant_id", attendantId).limit(MAX_FETCH);
    if (window && !window.searchPage) query = query.range(window.from, window.from + window.size - 1);
    if (window?.searchPage) query = query.in("id", window.searchPage.ids);
    const { data, error, count } = await query;

    if (error) {
        return {
            ok: false as const,
            response: NextResponse.json(
                { ok: false, error: error.message },
                { status: 500 },
            ),
        };
    }

    return {
        ok: true as const,
        items: (data ?? []).map((row) => {
            if (row.status === "open") return mapOpenThread(row);

            const conversation = normalizeRelation(row.conversations);
            return mapClosedConversation(
                { ...row, ...conversation, id: row.latest_conversation_id, thread_id: row.id },
                row.unread_count,
                row.manually_unread,
                true,
            );
        }),
        total: window?.searchPage?.total ?? count,
    };
}

async function loadClosedConversations(attendantId: string, window?: ListWindow) {
    let query = supabase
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
            tunnel,
            origin,
            latest_thread:thread!thread_latest_conversation_id_fkey(unread_count,manually_unread),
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
                last_origin,
                last_tunnel,
                utm_campaign,
                funnel_stage_id,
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
        `, { count: "exact" })
        .not("ended_at", "is", null)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false });
    query = window ? (window.channel === "all" ? query.in("channel", ["Instagram", "Facebook"]) : query.eq("channel", window.channel)) : query.eq("attendant_id", attendantId).limit(MAX_FETCH);
    if (window && !window.searchPage) query = query.range(window.from, window.from + window.size - 1);
    if (window) {
        query = query.eq("latest_thread.status", "closed");
    }
    if (window?.searchPage) query = query.in("id", window.searchPage.ids);
    const { data, error, count } = await query;

    if (error) {
        return {
            ok: false as const,
            response: NextResponse.json(
                { ok: false, error: error.message },
                { status: 500 },
            ),
        };
    }

    return {
        ok: true as const,
        items: (data ?? []).map((row) => {
            const latestThread = window ? normalizeRelation(row.latest_thread) : null;
            return mapClosedConversation(row, latestThread?.unread_count ?? 0, latestThread?.manually_unread ?? false, !!latestThread);
        }),
        total: window?.searchPage?.total ?? count,
    };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapOpenThread(row: any): InboxThreadListItem {
    const instagramUser = normalizeRelation(row.instagram_user);
    const client =
        normalizeRelation(row.clients) ??
        normalizeRelation(instagramUser?.linked_client);
    const attendant = row.attendants;
    const latestConversation = normalizeRelation(row.conversations);
    const analysis = normalizeRelation(latestConversation?.analysis);
    const stage = normalizeRelation(client?.funnel_stages);
    const funnel = normalizeRelation(stage?.funnels);
    const channel = normalizeChannel(row.channel);
    const isSocial = channel === "Instagram" || channel === "Facebook";
    const name = getIdentityName(client, instagramUser, channel);

    return {
        id: row.id,
        item_type: "thread",
        thread_id: row.id,
        client_id: row.client_id ?? instagramUser?.client_id ?? null,
        instagram_user_id: row.instagram_user_id ?? null,
        tags: mapTags(instagramUser?.inbox_contact_tags),
        identity_type: isSocial ? "instagram" : "client",
        instagram_username: instagramUser?.username ?? null,
        conversation_id: null,
        name,
        initials: getInitials(name),
        phone: client?.phone ?? null,
        channel,
        preview: cleanMessagePreview(row.last_message_text, "Sem mensagens"),
        time: formatTimeAgo(row.last_message_at ?? row.updated_at),
        unread: row.unread_count ?? 0,
        manually_unread: row.manually_unread ?? false,
        can_mark_unread: true,
        status: "open",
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
            : latestConversation?.origin ?? client?.last_origin ?? null,
        campaign: isSocial ? null : client?.utm_campaign ?? null,
        responsible: attendant?.name ?? null,
        lastContact: formatTimeAgo(row.last_message_at ?? row.updated_at),
    };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapClosedConversation(row: any, unread: number, manuallyUnread = false, canMarkUnread = false): InboxThreadListItem {
    const instagramUser = normalizeRelation(row.instagram_user);
    const client =
        normalizeRelation(row.clients) ??
        normalizeRelation(instagramUser?.linked_client);
    const attendant = row.attendants;
    const analysis = row.analysis;
    const stage = normalizeRelation(client?.funnel_stages);
    const funnel = normalizeRelation(stage?.funnels);
    const channel = normalizeChannel(row.channel);
    const isSocial =
        channel === "Instagram" ||
        channel === "Facebook" ||
        row.source === "zernio";
    const name = getIdentityName(client, instagramUser, channel);
    const lastActivity = row.last_message_at ?? row.ended_at ?? row.started_at;

    return {
        id: row.id,
        item_type: "conversation",
        thread_id: row.thread_id ?? null,
        client_id: row.client_id ?? instagramUser?.client_id ?? null,
        instagram_user_id: row.instagram_user_id ?? null,
        tags: mapTags(instagramUser?.inbox_contact_tags),
        identity_type: isSocial ? "instagram" : "client",
        instagram_username: instagramUser?.username ?? null,
        conversation_id: row.id,
        name,
        initials: getInitials(name),
        phone: client?.phone ?? null,
        channel,
        preview: cleanMessagePreview(
            row.last_message_text,
            cleanMessageText(analysis?.short_label ?? "Conversa finalizada"),
        ),
        time: formatTimeAgo(lastActivity),
        unread,
        manually_unread: manuallyUnread,
        can_mark_unread: canMarkUnread,
        status: "closed",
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
        origin: isSocial ? null : row.origin ?? client?.last_origin ?? null,
        campaign: isSocial ? null : client?.utm_campaign ?? null,
        responsible: attendant?.name ?? row.attendant_chat_name ?? null,
        lastContact: formatTimeAgo(lastActivity),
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

function normalizeStatus(value: string | null): InboxStatus | null {
    if (value === "open" || value === "closed") return value;
    return null;
}

function normalizeChannel(value: string | null): InboxChannel {
    if (value === "Instagram" || value === "Facebook" || value === "WhatsApp") {
        return value;
    }

    return "WhatsApp";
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

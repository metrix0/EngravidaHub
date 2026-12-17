// lib/inbox/inboxApi.ts
import type {
    ClientNote,
    InboxHistoryResponse,
    InboxItemType,
    InboxMessage,
    InboxNote,
    InboxStatus,
    InboxThreadDetailResponse,
    InboxThreadListItem,
    InboxThreadsResponse,
} from "@/types/inbox";
import { applyInboxTagChanges, type InboxTagChange } from "@/lib/inbox/tagAssignments";

export const INBOX_THREAD_CACHE_CHANGED_EVENT =
    "inbox-thread-cache-changed";

const OPTIMISTIC_CACHE_TTL_MS = 5_000;
const SEND_REQUEST_TIMEOUT_MS = 15_000;
const SEND_VERIFICATION_TIMEOUT_MS = 4_000;

type AddClientNoteResponse = {
    ok: boolean;
    note: ClientNote;
};

type OptimisticAddClientNoteResponse = {
    ok: true;
    optimistic: true;
};

type PersistedInboxMessageRow = {
    id: string;
    external_id?: string | null;
    external_contact_id?: string | null;
    sender_type?: string | null;
    sender_name?: string | null;
    text?: string | null;
    sent_at?: string | null;
    sequence_index?: number | null;
};

export type SendInboxMessageResponse = {
    ok: true;
    message: PersistedInboxMessageRow | null;
    messages?: PersistedInboxMessageRow[];
    thread_id: string;
    reopened: boolean;
    persisted?: boolean;
    provider_external_id?: string;
    blip_message_id?: string;
    zernio_message_ids?: string[];
};

type FinalizeInboxThreadResponse = {
    ok: true;
    conversation_id: string | null;
};

type ThreadListCacheEntry = {
    response: InboxThreadsResponse;
    freshUntil: number;
};

type ThreadListOptimisticSnapshot = {
    cacheKey: string;
    item: InboxThreadListItem;
    optimisticItem: InboxThreadListItem;
};

type OptimisticMessageContext = {
    cacheKey: string;
    optimisticId: string;
    threadId: string;
    previousDetail: InboxThreadDetailResponse | null;
    listSnapshots: ThreadListOptimisticSnapshot[];
};

const threadDetailCache = new Map<string, InboxThreadDetailResponse>();
const threadDetailMutationVersion = new Map<string, number>();
const threadDetailFreshUntil = new Map<string, number>();
const threadListCache = new Map<string, ThreadListCacheEntry>();
const pendingNoteIdsByThread = new Map<string, Set<string>>();
const pendingMessageIdsByThread = new Map<string, Set<string>>();
const recentSendsByDetail = new Map<string, Map<string, { message: InboxMessage; expiresAt: number }>>();

function getDetailCacheKey(itemId: string, itemType: InboxItemType) {
    return `${itemType}:${itemId}`;
}

export function getCachedInboxThread(itemId: string, itemType: InboxItemType) {
    const cached = threadDetailCache.get(getDetailCacheKey(itemId, itemType));
    return cached ? cloneThreadResponse(cached) : null;
}

/** Preserve confirmed tag changes in cached lists/details, without touching pending sends. */
export function updateCachedInboxContactTag(change: InboxTagChange) {
    for (const [key, response] of threadDetailCache) {
        if (response.item.instagram_user_id !== change.contactId) continue;
        threadDetailCache.set(key, { ...response, item: applyInboxTagChanges(response.item, [change]) });
        threadDetailFreshUntil.delete(key);
    }
    for (const [key, entry] of threadListCache) {
        threadListCache.set(key, {
            response: { ...entry.response, items: entry.response.items.map((item) => applyInboxTagChanges(item, [change])) },
            // Tagged-filter membership may have changed, so always revalidate.
            freshUntil: 0,
        });
    }
}

function getThreadListCacheKey(params: URLSearchParams) {
    return params.toString();
}

export async function fetchInboxThreads({
    status,
    search,
    page,
    pageSize,
    channel,
    unreadOnly,
    tagId,
}: {
    channel?: "all" | "Instagram" | "Facebook";
    tagId?: string | null;
    unreadOnly?: boolean;
    status: InboxStatus;
    search: string;
    page: number;
    pageSize: number;
}) {
    const params = new URLSearchParams();

    params.set("status", status);
    if (channel) params.set("channel", channel);
    if (unreadOnly) params.set("unread", "true");
    if (tagId) params.set("tag_id", tagId);
    params.set("page", String(page));
    params.set("page_size", String(pageSize));

    if (search.trim()) {
        params.set("search", search.trim());
    }

    const cacheKey = getThreadListCacheKey(params);
    const cached = threadListCache.get(cacheKey);

    if (cached && cached.freshUntil > Date.now()) {
        return cloneThreadsResponse(cached.response);
    }

    const response = await fetch(`/api/inbox/threads?${params.toString()}`, {
        credentials: "include",
        cache: "no-store",
    });
    const json = await response.json();

    if (!response.ok) {
        throw new Error(json.error ?? "Failed to load inbox items");
    }

    const threadsResponse = json as InboxThreadsResponse;

    threadListCache.set(cacheKey, {
        response: threadsResponse,
        freshUntil: 0,
    });

    return cloneThreadsResponse(threadsResponse);
}

export async function fetchInboxThread(
    itemId: string,
    itemType: InboxItemType = "thread",
    { force = false }: { force?: boolean } = {},
) {
    const cacheKey = getDetailCacheKey(itemId, itemType);
    const cachedThread = threadDetailCache.get(cacheKey);
    const cachedThreadId = cachedThread?.item.thread_id ?? null;
    const freshUntil = threadDetailFreshUntil.get(cacheKey) ?? 0;

    if (
        !force && cachedThread &&
        ((cachedThreadId && hasPendingNotes(cachedThreadId)) ||
            (cachedThreadId && hasPendingMessages(cachedThreadId)) ||
            freshUntil > Date.now())
    ) {
        return cloneThreadResponse(cachedThread);
    }

    const mutationVersion = threadDetailMutationVersion.get(cacheKey) ?? 0;
    const params = new URLSearchParams({ item_type: itemType });
    const response = await fetch(
        `/api/inbox/threads/${itemId}?${params.toString()}`,
        {
            credentials: "include",
            cache: "no-store",
        },
    );
    const json = await response.json();

    // A history request started before a send must not replace its optimistic
    // message or the provider's confirmation with an older snapshot.
    const currentThread = threadDetailCache.get(cacheKey);
    if (
        currentThread &&
        (threadDetailMutationVersion.get(cacheKey) ?? 0) !== mutationVersion
    ) {
        return cloneThreadResponse(currentThread);
    }

    if (!response.ok) {
        throw new Error(json.error ?? "Failed to load inbox item");
    }

    const threadResponse = json as InboxThreadDetailResponse;
    // A server refresh may arrive while a send is waiting on Meta. Keep only
    // pending local rows alongside the fresh server messages, never hide inbound messages.
    const pendingIds = cachedThreadId ? pendingMessageIdsByThread.get(cachedThreadId) : null;
    const serverIds = new Set(threadResponse.item.messages.map((message) => message.id));
    if (currentThread && pendingIds?.size) {
        threadResponse.item.messages.push(...currentThread.item.messages.filter(
            (message) => pendingIds.has(message.id) && !serverIds.has(message.id),
        ));
    }
    const recentSends = recentSendsByDetail.get(cacheKey);
    if (recentSends) {
        const externalIds = new Set(threadResponse.item.messages.map((message) => message.external_id));
        for (const [id, { message, expiresAt }] of recentSends) {
            const persisted = serverIds.has(id) || (message.external_id && externalIds.has(message.external_id));
            if (expiresAt <= Date.now() || (persisted && message.local_send_state === "accepted")) {
                recentSends.delete(id);
            } else if (!persisted) {
                threadResponse.item.messages.push(message);
            }
        }
        if (!recentSends.size) recentSendsByDetail.delete(cacheKey);
    }
    if (currentThread && cachedThreadId && hasPendingNotes(cachedThreadId)) {
        threadResponse.item.notes = currentThread.item.notes;
    }

    threadDetailCache.set(cacheKey, threadResponse);
    threadDetailFreshUntil.delete(cacheKey);

    return cloneThreadResponse(threadResponse);
}

export class InboxSendUncertainError extends Error {
    constructor(readonly verify: () => Promise<SendInboxMessageResponse>) {
        super("Envio não confirmado. Verifique antes de enviar novamente.");
        this.name = "InboxSendUncertainError";
    }
}

// Retries always use the same durable submission ID. A network failure says
// nothing about whether the provider accepted the original request.
export async function postInboxSend(
    itemId: string,
    body: Record<string, unknown>,
    onVerifying?: () => void,
): Promise<SendInboxMessageResponse> {
    const submissionId = globalThis.crypto.randomUUID();
    const payload = JSON.stringify({ ...body, submission_id: submissionId });
    let uncertain = false;
    async function verify(): Promise<SendInboxMessageResponse> {
        for (const delay of [0, 500, 1000, 2000, 4000, 8000]) {
            if (delay) await new Promise(resolve => setTimeout(resolve, delay));
            let response: Response | undefined;
            let json: Record<string, unknown> | undefined;
            try {
                response = await fetch(`/api/inbox/threads/${encodeURIComponent(itemId)}/messages`, {
                    method: "POST", credentials: "include",
                    headers: { "Content-Type": "application/json" }, body: payload,
                    signal: AbortSignal.timeout(uncertain ? SEND_VERIFICATION_TIMEOUT_MS : SEND_REQUEST_TIMEOUT_MS),
                });
                json = await response.json();
            } catch {
                // A disconnected browser or unreadable response is ambiguous.
            }
            if (response?.ok && json?.ok === true && json.send_state !== "pending") {
                return json as unknown as SendInboxMessageResponse;
            }
            if (json?.send_state === "failed" || (!uncertain && json && response && response.status >= 400 &&
                response.status < 500 && response.status !== 408 && json?.send_state !== "pending")) {
                throw new Error(typeof json?.error === "string" ? json.error : "Não foi possível enviar a mensagem.");
            }
            if (!uncertain) onVerifying?.();
            uncertain = true;
        }
        throw new InboxSendUncertainError(verify);
    }
    return verify();
}

export async function sendInboxMessage({
    itemId,
    itemType,
    text,
    onVerifying,
    waitFor,
}: {
    itemId: string;
    itemType: InboxItemType;
    text: string;
    onVerifying?: () => void;
    waitFor?: Promise<void>;
}) {
    const normalizedText = text.trim();

    if (!normalizedText) {
        throw new Error("Failed to send empty message");
    }

    const optimisticContext = addOptimisticMessage({
        itemId,
        itemType,
        text: normalizedText,
    });

    try {
        if (waitFor) await waitFor;
        const result = await postInboxSend(itemId, { text: normalizedText, item_type: itemType }, onVerifying);

        confirmOptimisticMessage(optimisticContext, result);
        finishOptimisticMessage(optimisticContext, { invalidate: result.reopened || result.persisted === false });

        return result;
    } catch (error) {
        if (error instanceof InboxSendUncertainError) {
            // Do not restore a stale snapshot over a real provider echo.
            removeOptimisticMessage(optimisticContext);
            finishOptimisticMessage(optimisticContext, { invalidate: true });
        } else rollbackOptimisticMessage(optimisticContext);
        throw error;
    }
}

export async function finalizeInboxThread(threadId: string) {
    const response = await fetch(
        `/api/inbox/threads/${threadId}/finalize`,
        {
            method: "POST",
            credentials: "include",
        },
    );

    const json = await response.json();

    if (!response.ok) {
        throw new Error(json.error ?? "Failed to finalize conversation");
    }

    return json as FinalizeInboxThreadResponse;
}

export async function fetchPreviousInboxConversation({
    clientId,
    instagramUserId,
    before,
}: {
    clientId: string | null;
    instagramUserId: string | null;
    before: string;
}) {
    const params = new URLSearchParams({ before });

    if (instagramUserId) {
        params.set("instagram_user_id", instagramUserId);
    } else if (clientId) {
        params.set("client_id", clientId);
    }

    const response = await fetch(`/api/inbox/history?${params.toString()}`, {
        credentials: "include",
        cache: "no-store",
    });
    const json = await response.json();

    if (!response.ok) {
        throw new Error(json.error ?? "Failed to load conversation history");
    }

    return json as InboxHistoryResponse;
}

export async function addClientNote({
    threadId,
    text,
    authorName,
}: {
    threadId: string;
    text: string;
    authorName?: string;
}): Promise<AddClientNoteResponse | OptimisticAddClientNoteResponse> {
    const normalizedText = text.trim();
    const cachedThread = findCachedThreadByThreadId(threadId);

    if (!cachedThread) {
        return persistClientNote({
            threadId,
            text: normalizedText,
            authorName,
        });
    }

    const optimisticId = createOptimisticNoteId();
    const createdAt = new Date().toISOString();

    const optimisticNote: InboxNote = {
        id: optimisticId,
        author:
            authorName ??
            cachedThread.item.responsible ??
            "Atendente",
        time: "agora",
        text: normalizedText,
        created_at: createdAt,
    };

    replaceCachedThread(cachedThread.cacheKey, {
        ...cachedThread.response,
        item: {
            ...cachedThread.response.item,
            notes: [optimisticNote, ...cachedThread.response.item.notes],
        },
    });

    markNotePending(threadId, optimisticId);

    void persistClientNote({
        threadId,
        text: normalizedText,
        authorName,
    })
        .then((result) => {
            replaceOptimisticNote(
                threadId,
                optimisticId,
                mapClientNote(result.note),
            );
        })
        .catch((error) => {
            removeOptimisticNote(threadId, optimisticId);
            console.error("[inbox] failed to persist optimistic note", error);
        })
        .finally(() => {
            unmarkNotePending(threadId, optimisticId);
            notifyThreadCacheChanged(threadId);
        });

    return {
        ok: true,
        optimistic: true,
    };
}

export async function updateInboxThread({
    threadId,
    read,
    manuallyUnread,
    conversationId,
    stageAction,
    funnelStageId,
}: {
    threadId: string;
    read?: boolean;
    manuallyUnread?: boolean;
    conversationId?: string;
    stageAction?: "previous" | "next";
    funnelStageId?: string;
}) {
    const response = await fetch(`/api/inbox/threads/${threadId}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            read,
            manually_unread: manuallyUnread,
            conversation_id: conversationId,
            stage_action: stageAction,
            funnel_stage_id: funnelStageId,
        }),
    });

    const json = await response.json();

    if (!response.ok) {
        throw new Error(json.error ?? "Failed to update thread");
    }

    if (manuallyUnread !== undefined) {
        for (const entry of threadListCache.values()) {
            entry.freshUntil = 0;
        }
    }

    return json;
}

export function isInboxOptimisticSendPending(
    threadId: string | null | undefined,
) {
    if (!threadId) return false;
    return (pendingMessageIdsByThread.get(threadId)?.size ?? 0) > 0;
}

async function persistClientNote({
    threadId,
    text,
    authorName,
}: {
    threadId: string;
    text: string;
    authorName?: string;
}): Promise<AddClientNoteResponse> {
    const response = await fetch(`/api/inbox/threads/${threadId}/notes`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            text,
            author_name: authorName,
        }),
    });

    const json = await response.json();

    if (!response.ok) {
        throw new Error(json.error ?? "Failed to add note");
    }

    return json as AddClientNoteResponse;
}

function addOptimisticMessage({
    itemId,
    itemType,
    text,
}: {
    itemId: string;
    itemType: InboxItemType;
    text: string;
}): OptimisticMessageContext {
    const cacheKey = getDetailCacheKey(itemId, itemType);
    const cachedThread = threadDetailCache.get(cacheKey) ?? null;
    const previousDetail = cachedThread;
    const optimisticId = createOptimisticMessageId();
    const sentAt = new Date().toISOString();
    const threadId = cachedThread?.item.thread_id ?? itemId;

    if (cachedThread) {
        const lastSequenceIndex = cachedThread.item.messages.reduce(
            (highest, message) =>
                Math.max(highest, message.sequence_index ?? -1),
            -1,
        );

        const optimisticMessage: InboxMessage = {
            id: optimisticId,
            local_send_state: "sending",
            from: "attendant",
            sender_type: "attendant",
            sender_name: cachedThread.item.responsible ?? "Atendente",
            text,
            time: formatMessageTime(sentAt),
            sent_at: sentAt,
            sequence_index: lastSequenceIndex + 1,
        };

        replaceCachedThread(cacheKey, {
            ...cachedThread,
            item: {
                ...cachedThread.item,
                preview: text,
                time: "agora",
                lastContact: "agora",
                messages: [...cachedThread.item.messages, optimisticMessage],
            },
        });

        threadDetailFreshUntil.set(
            cacheKey,
            Date.now() + OPTIMISTIC_CACHE_TTL_MS,
        );
    }

    const listSnapshots = updateCachedThreadListsOptimistically(itemId, text);

    markMessagePending(threadId, optimisticId);
    notifyThreadCacheChanged(threadId);

    return {
        cacheKey,
        optimisticId,
        threadId,
        previousDetail,
        listSnapshots,
    };
}

function confirmOptimisticMessage(
    context: OptimisticMessageContext,
    result: SendInboxMessageResponse,
) {
    const cachedThread = threadDetailCache.get(context.cacheKey);
    if (!cachedThread) return;
    const optimistic = cachedThread.item.messages.find(message => message.id === context.optimisticId);
    if (!optimistic) return;

    const savedMessages = result.messages ?? (result.message ? [result.message] : []);
    const confirmed: InboxMessage[] = savedMessages.map((savedMessage) => {
        const sentAt = savedMessage.sent_at ?? optimistic.sent_at;
        return {
            ...optimistic,
            id: savedMessage.id,
            local_send_state: undefined,
            external_id: savedMessage.external_id,
            external_contact_id: savedMessage.external_contact_id,
            sender_name: savedMessage.sender_name ?? optimistic.sender_name,
            text: savedMessage.text ?? optimistic.text,
            sent_at: sentAt,
            time: formatMessageTime(sentAt),
            sequence_index:
                savedMessage.sequence_index ?? optimistic.sequence_index ?? null,
        };
    });
    if (!confirmed.length) {
        confirmed.push({ ...optimistic, local_send_state: "accepted", external_id: result.provider_external_id });
    }

    const messages = new Map(cachedThread.item.messages
        .filter(message => message.id !== context.optimisticId)
        .map(message => [message.id, message]));
    const targetKey = result.reopened ? getDetailCacheKey(result.thread_id, "thread") : context.cacheKey;
    const recent = recentSendsByDetail.get(targetKey) ?? new Map();
    const existingExternalIds = new Set(cachedThread.item.messages.map(message => message.external_id));
    for (const message of confirmed) {
        if (message.local_send_state === "accepted" && message.external_id && existingExternalIds.has(message.external_id)) continue;
        messages.set(message.id, messages.get(message.id) ?? message);
        recent.set(message.id, {
            message,
            expiresAt: message.local_send_state === "accepted" && message.external_id
                ? Infinity
                : Date.now() + OPTIMISTIC_CACHE_TTL_MS,
        });
    }
    if (recent.size) recentSendsByDetail.set(targetKey, recent);
    replaceCachedThread(context.cacheKey, {
        ...cachedThread,
        item: {
            ...cachedThread.item,
            messages: [...messages.values()],
        },
    });

    threadDetailFreshUntil.set(
        context.cacheKey,
        Date.now() + OPTIMISTIC_CACHE_TTL_MS,
    );
}

function removeOptimisticMessage(context: OptimisticMessageContext) {
    const cached = threadDetailCache.get(context.cacheKey);
    if (!cached) return;
    const optimistic = cached.item.messages.find(message => message.id === context.optimisticId);
    if (!optimistic) return;
    const previous = context.previousDetail?.item;
    const restorePreview = previous && cached.item.preview === optimistic.text;
    replaceCachedThread(context.cacheKey, {
        ...cached,
        item: {
            ...cached.item,
            ...(restorePreview ? { preview: previous.preview, time: previous.time, lastContact: previous.lastContact } : {}),
            messages: cached.item.messages.filter(message => message.id !== context.optimisticId),
        },
    });
}

function finishOptimisticMessage(
    context: OptimisticMessageContext,
    { invalidate = false }: { invalidate?: boolean } = {},
) {
    unmarkMessagePending(context.threadId, context.optimisticId);

    if (invalidate) {
        threadDetailFreshUntil.delete(context.cacheKey);
        invalidateThreadListFreshness(context.listSnapshots);
    } else {
        threadDetailFreshUntil.set(
            context.cacheKey,
            Date.now() + OPTIMISTIC_CACHE_TTL_MS,
        );
        extendThreadListFreshness(context.listSnapshots);
    }

    notifyThreadCacheChanged(context.threadId);
}

function rollbackOptimisticMessage(context: OptimisticMessageContext) {
    unmarkMessagePending(context.threadId, context.optimisticId);

    removeOptimisticMessage(context);
    threadDetailFreshUntil.delete(context.cacheKey);

    restoreCachedThreadLists(context.listSnapshots);
    notifyThreadCacheChanged(context.threadId);
}

function updateCachedThreadListsOptimistically(
    itemId: string,
    text: string,
): ThreadListOptimisticSnapshot[] {
    const snapshots: ThreadListOptimisticSnapshot[] = [];
    const freshUntil = Date.now() + OPTIMISTIC_CACHE_TTL_MS;

    for (const [cacheKey, entry] of threadListCache.entries()) {
        const existingItem = entry.response.items.find(
            (item) => item.id === itemId,
        );

        if (!existingItem) continue;

        const optimisticItem = {
            ...existingItem,
            preview: text,
            time: "agora",
            lastContact: "agora",
        };
        snapshots.push({
            cacheKey,
            item: existingItem,
            optimisticItem,
        });

        threadListCache.set(cacheKey, {
            response: {
                ...entry.response,
                items: entry.response.items.map((item) =>
                    item.id === itemId
                        ? optimisticItem
                        : item,
                ),
            },
            freshUntil,
        });
    }

    return snapshots;
}

function restoreCachedThreadLists(
    snapshots: ThreadListOptimisticSnapshot[],
) {
    for (const snapshot of snapshots) {
        const entry = threadListCache.get(snapshot.cacheKey);
        if (!entry) continue;

        threadListCache.set(snapshot.cacheKey, {
            response: {
                ...entry.response,
                items: entry.response.items.map((item) =>
                    item === snapshot.optimisticItem
                        ? snapshot.item
                        : item,
                ),
            },
            freshUntil: Date.now() + OPTIMISTIC_CACHE_TTL_MS,
        });
    }
}

function extendThreadListFreshness(
    snapshots: ThreadListOptimisticSnapshot[],
) {
    const freshUntil = Date.now() + OPTIMISTIC_CACHE_TTL_MS;

    for (const snapshot of snapshots) {
        const entry = threadListCache.get(snapshot.cacheKey);
        if (!entry) continue;

        threadListCache.set(snapshot.cacheKey, {
            ...entry,
            freshUntil,
        });
    }
}

function invalidateThreadListFreshness(
    snapshots: ThreadListOptimisticSnapshot[],
) {
    for (const snapshot of snapshots) {
        const entry = threadListCache.get(snapshot.cacheKey);
        if (!entry) continue;

        threadListCache.set(snapshot.cacheKey, {
            ...entry,
            freshUntil: 0,
        });
    }
}

function cloneThreadsResponse(
    response: InboxThreadsResponse,
): InboxThreadsResponse {
    return {
        ...response,
        items: response.items.map((item) => ({ ...item })),
    };
}

function cloneThreadResponse(
    response: InboxThreadDetailResponse,
): InboxThreadDetailResponse {
    return {
        ...response,
        item: {
            ...response.item,
            messages: response.item.messages.map((message) => ({ ...message })),
            notes: response.item.notes.map((note) => ({ ...note })),
        },
    };
}

function mapClientNote(note: ClientNote): InboxNote {
    return {
        id: note.id,
        author: note.author_name ?? "Atendente",
        time: "agora",
        text: note.text,
        created_at: note.created_at,
    };
}

function findCachedThreadByThreadId(threadId: string) {
    for (const [cacheKey, response] of threadDetailCache.entries()) {
        if (response.item.thread_id === threadId) {
            return {
                cacheKey,
                response,
                item: response.item,
            };
        }
    }

    return null;
}

function replaceCachedThread(
    cacheKey: string,
    response: InboxThreadDetailResponse,
) {
    threadDetailMutationVersion.set(
        cacheKey,
        (threadDetailMutationVersion.get(cacheKey) ?? 0) + 1,
    );
    threadDetailCache.set(cacheKey, response);
}

function replaceOptimisticNote(
    threadId: string,
    optimisticId: string,
    savedNote: InboxNote,
) {
    const cachedThread = findCachedThreadByThreadId(threadId);
    if (!cachedThread) return;

    replaceCachedThread(cachedThread.cacheKey, {
        ...cachedThread.response,
        item: {
            ...cachedThread.response.item,
            notes: cachedThread.response.item.notes.map((note) =>
                note.id === optimisticId ? savedNote : note,
            ),
        },
    });
}

function removeOptimisticNote(threadId: string, optimisticId: string) {
    const cachedThread = findCachedThreadByThreadId(threadId);
    if (!cachedThread) return;

    replaceCachedThread(cachedThread.cacheKey, {
        ...cachedThread.response,
        item: {
            ...cachedThread.response.item,
            notes: cachedThread.response.item.notes.filter(
                (note) => note.id !== optimisticId,
            ),
        },
    });
}

function markNotePending(threadId: string, noteId: string) {
    const pendingIds = pendingNoteIdsByThread.get(threadId) ?? new Set<string>();

    pendingIds.add(noteId);
    pendingNoteIdsByThread.set(threadId, pendingIds);
}

function unmarkNotePending(threadId: string, noteId: string) {
    const pendingIds = pendingNoteIdsByThread.get(threadId);

    if (!pendingIds) return;

    pendingIds.delete(noteId);

    if (pendingIds.size === 0) {
        pendingNoteIdsByThread.delete(threadId);
    }
}

function hasPendingNotes(threadId: string) {
    return (pendingNoteIdsByThread.get(threadId)?.size ?? 0) > 0;
}

function markMessagePending(threadId: string, messageId: string) {
    const pendingIds =
        pendingMessageIdsByThread.get(threadId) ?? new Set<string>();

    pendingIds.add(messageId);
    pendingMessageIdsByThread.set(threadId, pendingIds);
}

function unmarkMessagePending(threadId: string, messageId: string) {
    const pendingIds = pendingMessageIdsByThread.get(threadId);

    if (!pendingIds) return;

    pendingIds.delete(messageId);

    if (pendingIds.size === 0) {
        pendingMessageIdsByThread.delete(threadId);
    }
}

function hasPendingMessages(threadId: string) {
    return (pendingMessageIdsByThread.get(threadId)?.size ?? 0) > 0;
}

function notifyThreadCacheChanged(threadId: string) {
    if (typeof window === "undefined") return;

    window.dispatchEvent(
        new CustomEvent(INBOX_THREAD_CACHE_CHANGED_EVENT, {
            detail: { threadId },
        }),
    );
}

function createOptimisticNoteId() {
    const randomId = globalThis.crypto?.randomUUID?.() ??
        `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    return `optimistic-note-${randomId}`;
}

function createOptimisticMessageId() {
    const randomId = globalThis.crypto?.randomUUID?.() ??
        `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    return `optimistic-message-${randomId}`;
}

function formatMessageTime(value: string) {
    return new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        hour: "2-digit",
        minute: "2-digit",
    }).format(new Date(value));
}

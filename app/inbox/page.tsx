// app/inbox/page.tsx
"use client";

import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {
    Bot,
    Archive,
    CalendarCheck,
    ChevronLeft,
    ChevronRight,
    Clock,
    FileText,
    Filter,
    Funnel,
    MapPin,
    LoaderCircle,
    Mail,
    MessagesSquare,
    Paperclip, Pin,
    PanelRightClose,
    PanelRightOpen,
    Search,
    Send,
    ArrowLeftRight,
    Smile,
    UserRound,
    X,
} from "lucide-react";
import {FaFacebookF, FaFacebookMessenger, FaInstagram, FaWhatsapp} from "react-icons/fa6";

import {Badge, Card, Skeleton} from "@/components";
import AdvancedFilterButton from "@/components/ui/AdvancedFilterButton";
import InboxContactTagsDropdown from "@/components/inbox/InboxContactTagsDropdown";
import { fetchInboxTags, setInboxContactTag } from "@/lib/inbox/tagsApi";
import { applyInboxTagChanges, type InboxTagChange } from "@/lib/inbox/tagAssignments";
import { getInboxTagColor } from "@/lib/inbox/tagColors";
import {InitialsAvatar} from "@/components/conversations/InitialsAvatar";
import {openClientProfile} from "@/components/clientes/PermanentClientProfilePanel";
import { ChatMessageList } from "@/components/conversations/ChatMessageList";
import { openFloatingConversation } from "@/components/conversations/FloatingConversationPanel";
import SchedulingPanel from "@/components/inbox/SchedulingPanel";
import TransferConversationModal from "@/components/inbox/TransferConversationModal";
import SidePanel from "@/components/layout/SidePanel";
import { supabase } from "@/lib/supabase/client";

import {
    addClientNote,
    fetchInboxThread,
    fetchInboxThreads,
    updateCachedInboxContactTag,
    getCachedInboxThread,
    fetchPreviousInboxConversation,
    finalizeInboxThread,
    sendInboxMessage,
    postInboxSend,
    InboxSendUncertainError,
    type SendInboxMessageResponse,
    updateInboxThread,
} from "@/lib/inbox/inboxApi";
import {
    claimNextInboxConversation,
    claimNextSocialInboxConversation,
    fetchInboxQueueCount,
} from "@/lib/inbox/queueApi";
import {useInboxRealtime} from "@/lib/inbox/useInboxRealtime";
import {
    fetchCurrentAttendant,
    setCurrentAttendantOnline,
    type CurrentAttendant,
} from "@/lib/attendants/currentAttendantApi";
import type {
    InboxChannel,
    InboxHistoryConversation,
    InboxItemType,
    InboxMessage,
    InboxStatus,
    InboxTag,
    InboxThreadDetail,
    InboxThreadListItem,
} from "@/types/inbox";

type Conversation = InboxThreadDetail;

const PAGE_SIZE = 50;
const CUSTOMER_PANEL_STORAGE_KEY = "engravidahub:inbox:customer-panel-open";
const LOAD_MORE_DISTANCE = 240;
const INITIAL_THREAD_FILTERS: ThreadFilters = {status: "open", channel: "all", search: "", unreadOnly: false, tagId: null};
type ThreadFilters = {
    status: InboxStatus;
    channel: "all" | "Instagram" | "Facebook";
    tagId: string | null;
    search: string;
    unreadOnly: boolean;
};
const MAX_ATTACHMENT_BYTES = 16 * 1024 * 1024;
const SUPPORTED_ATTACHMENT_MIME_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "video/mp4",
    "video/3gpp",
    "audio/aac",
    "audio/amr",
    "audio/mpeg",
    "audio/mp4",
    "audio/ogg",
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "text/plain",
    "text/csv",
]);
const ATTACHMENT_ACCEPT = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "video/mp4",
    "video/3gpp",
    "audio/aac",
    "audio/amr",
    "audio/mpeg",
    "audio/mp4",
    "audio/ogg",
    ".pdf",
    ".doc",
    ".docx",
    ".xls",
    ".xlsx",
    ".ppt",
    ".pptx",
    ".txt",
    ".csv",
].join(",");
const COMMON_EMOJIS = [
    "😀", "😂", "😊", "😍", "🥰", "😘", "😉", "🙂",
    "😅", "😢", "😭", "😔", "🤔", "🙌", "👏", "🙏",
    "👍", "👎", "❤️", "💙", "💚", "💛", "✨", "🎉",
    "✅", "❌", "📅", "⏰", "📍", "📎", "📞", "💬",
];

type InboxSendResult = SendInboxMessageResponse;

type PreparedAttachment = {
    ok: true;
    bucket: string;
    path: string;
    token: string;
    thread_id: string;
};

const scrollbarClass =
    "[scrollbar-width:thin] [scrollbar-color:#cbd5e1_transparent]";

export default function InboxPage() {
    const [filters, setFilters] = useState<ThreadFilters>(INITIAL_THREAD_FILTERS);
    const {status, channel: socialChannel, search, unreadOnly, tagId} = filters;
    const [tagCatalog, setTagCatalog] = useState<InboxTag[]>([]);
    const [tagCatalogError, setTagCatalogError] = useState<string | null>(null);
    const [tagCatalogLoaded, setTagCatalogLoaded] = useState(false);
    const [pendingTagChanges, setPendingTagChanges] = useState<InboxTagChange[]>([]);
    const pendingTagChangesRef = useRef<InboxTagChange[]>([]);
    const [tagAssignmentError, setTagAssignmentError] = useState<string | null>(null);
    const [searchDraft, setSearchDraft] = useState(search);
    const searchDraftRef = useRef(search);
    const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [selectedItemType, setSelectedItemType] =
        useState<InboxItemType>("thread");

    const [threads, setThreads] = useState<InboxThreadListItem[]>([]);
    const [hasMoreThreads, setHasMoreThreads] = useState(false);
    const [isLoadingMoreThreads, setIsLoadingMoreThreads] = useState(false);
    const [loadMoreError, setLoadMoreError] = useState(false);
    const threadListRef = useRef({
        filters: INITIAL_THREAD_FILTERS,
        pages: 0,
        total: 0,
        request: null as Promise<InboxThreadListItem[] | null> | null,
    });
    const [selectedThread, setSelectedThread] = useState<InboxThreadDetail | null>(null);
    const [schedulingPanelOpen, setSchedulingPanelOpen] = useState(false);
    const [customerPanelOpen, setCustomerPanelOpen] = useState(false);

    useEffect(() => {
        try {
            setCustomerPanelOpen(window.localStorage.getItem(CUSTOMER_PANEL_STORAGE_KEY) === "true");
        } catch { /* Storage may be unavailable. Keep the default. */ }
    }, []);

    function toggleCustomerPanel() {
        const next = !customerPanelOpen;
        setCustomerPanelOpen(next);
        try {
            window.localStorage.setItem(CUSTOMER_PANEL_STORAGE_KEY, String(next));
        } catch { /* The toggle still works for this session. */ }
    }
    const [transferModalOpen, setTransferModalOpen] = useState(false);

    const [isLoadingThreads, setIsLoadingThreads] = useState(true);
    const [isLoadingSelectedThread, setIsLoadingSelectedThread] = useState(false);

    const [currentAttendant, setCurrentAttendant] =
        useState<CurrentAttendant | null>(null);
    const [isLoadingCurrentAttendant, setIsLoadingCurrentAttendant] = useState(true);
    const [isSettingOnline, setIsSettingOnline] = useState(false);

    const [queueCount, setQueueCount] = useState(0);
    const [socialQueueCount, setSocialQueueCount] = useState(0);
    const [isPullingConversation, setIsPullingConversation] = useState(false);
    const [isFinalizingConversation, setIsFinalizingConversation] = useState(false);

    const [historyConversations, setHistoryConversations] =
        useState<InboxHistoryConversation[]>([]);
    const [historyBefore, setHistoryBefore] = useState<string | null>(null);
    const [hasOlderConversations, setHasOlderConversations] = useState(false);
    const [isLoadingHistory, setIsLoadingHistory] = useState(false);
    const [historyLoadFailed, setHistoryLoadFailed] = useState(false);
    const historyLoadedRef = useRef(false);
    const forcedSelectionRef = useRef<{
        id: string;
        itemType: InboxItemType;
    } | null>(null);
    const selectedThreadRequestRef = useRef(0);
    const finalizingThreadIdRef = useRef<string | null>(null);
    const refreshAfterReadRef = useRef<(() => Promise<void>) | null>(null);

    const isNotLinkedToAttendant =
        !isLoadingCurrentAttendant && !currentAttendant;

    const isCurrentAttendantOffline =
        !isLoadingCurrentAttendant &&
        !!currentAttendant &&
        !currentAttendant.is_online;

    const canShowInbox =
        !isLoadingCurrentAttendant &&
        !!currentAttendant &&
        currentAttendant.is_online;

    const loadTagCatalog = useCallback(() => {
        void fetchInboxTags().then(({ tags }) => {
            setTagCatalog(tags);
            setTagCatalogLoaded(true);
            setTagCatalogError(null);
        }).catch((error: unknown) => {
            setTagCatalogError(error instanceof Error ? error.message : "Não foi possível carregar as tags.");
        });
    }, []);

    useEffect(() => {
        if (canShowInbox) loadTagCatalog();
    }, [canShowInbox, loadTagCatalog]);

    function changeThreadFilters(next: Partial<ThreadFilters>) {
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
        const nextFilters = {...threadListRef.current.filters, search: searchDraftRef.current, ...next};
        searchDraftRef.current = nextFilters.search;
        setSearchDraft(nextFilters.search);
        threadListRef.current = {filters: nextFilters, pages: 0, total: 0, request: null};
        setIsLoadingThreads(true);
        setHasMoreThreads(false);
        setIsLoadingMoreThreads(false);
        setLoadMoreError(false);
        setFilters(nextFilters);
    }

    useEffect(() => () => {
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    }, []);

    const loadThreads = useCallback(async ({
        append = false,
        showLoading = false,
    }: {
        append?: boolean;
        showLoading?: boolean;
    } = {}) => {
        const list = threadListRef.current;
        if (filters !== list.filters) return null;

        if (append) {
            const loadedPages = list.pages;
            while (list.request) {
                await list.request;
                if (list !== threadListRef.current || list.pages !== loadedPages) return null;
            }
            if (list.pages * PAGE_SIZE >= list.total) return null;
            setIsLoadingMoreThreads(true);
            setLoadMoreError(false);
        } else if (list.request) {
            await list.request;
            if (list !== threadListRef.current) return null;
            if (list.request) return list.request;
        }

        if (showLoading) setIsLoadingThreads(true);

        // Refresh the loaded window so realtime changes can reorder conversations
        // without dropping batches the attendant already scrolled through.
        const pages = append
            ? [list.pages + 1]
            : Array.from({length: Math.max(1, list.pages)}, (_, index) => index + 1);

        const request = Promise.all(pages.map((page) => fetchInboxThreads({
            ...filters,
            page,
            pageSize: PAGE_SIZE,
        }))).then((responses) => {
            if (list !== threadListRef.current) return null;

            list.total = responses[0].total;
            list.pages = Math.min(pages[pages.length - 1], Math.max(1, Math.ceil(list.total / PAGE_SIZE)));
            setHasMoreThreads(list.pages * PAGE_SIZE < list.total);

            const items = [...new Map(
                responses.flatMap((response) => response.items).map((item) => [item.id, item]),
            ).values()];

            if (append) {
                setThreads((current) => {
                    const ids = new Set(current.map((item) => item.id));
                    return [...current, ...items.filter((item) => !ids.has(item.id))];
                });
                return items;
            }

            setThreads(items);
            if (filters.unreadOnly) return items;

            setSelectedId((currentSelectedId) => {
                const expectedItemType: InboxItemType =
                    filters.status === "closed" ? "conversation" : "thread";
                const forcedSelection = forcedSelectionRef.current;

                if (forcedSelection?.itemType === expectedItemType) {
                    setSelectedItemType(forcedSelection.itemType);
                    return forcedSelection.id;
                }

                // The left-side list can change while the middle panel stays open.
                if (currentSelectedId) return currentSelectedId;

                const firstItem = items[0];
                setSelectedItemType(firstItem?.item_type ?? expectedItemType);
                return firstItem?.id ?? null;
            });
            return items;
        }).catch((error) => {
            if (list !== threadListRef.current) return null;
            console.error("[inbox] failed to load threads", error);

            if (append) {
                setLoadMoreError(true);
            } else if (showLoading) {
                setThreads([]);
            }
            return null;
        }).finally(() => {
            list.request = null;
            if (list !== threadListRef.current) return;
            if (append) setIsLoadingMoreThreads(false);
            if (showLoading) setIsLoadingThreads(false);
        });

        list.request = request;
        return request;
    }, [filters]);

    const loadTagThreadsRef = useRef(loadThreads);
    useLayoutEffect(() => {
        loadTagThreadsRef.current = loadThreads;
    }, [loadThreads]);

    const loadMoreThreads = useCallback(() => {
        void loadThreads({ append: true });
    }, [loadThreads]);

    useEffect(() => {
        refreshAfterReadRef.current = unreadOnly
            ? async () => { await loadThreads(); }
            : null;
    }, [unreadOnly, loadThreads]);

    const loadQueueCount = useCallback(async () => {
        try {
            const response = await fetchInboxQueueCount();
            setQueueCount(response.count);
            setSocialQueueCount(response.social_count);
        } catch (error) {
            console.error("[inbox] failed to load queue count", error);
            setQueueCount(0);
            setSocialQueueCount(0);
        }
    }, []);

    const loadSelectedThread = useCallback(async ({
        force = false,
        cacheOnly = false,
    }: { force?: boolean; cacheOnly?: boolean } = {}) => {
        if (
            selectedItemType === "thread" &&
            selectedId !== null &&
            selectedId === finalizingThreadIdRef.current
        ) {
            return;
        }

        if (cacheOnly) {
            const cached = selectedId && getCachedInboxThread(selectedId, selectedItemType);
            if (cached) setSelectedThread(cached.item);
            return;
        }

        const requestId = ++selectedThreadRequestRef.current;

        if (!selectedId) {
            setSelectedThread(null);
            setIsLoadingSelectedThread(false);
            return;
        }

        setIsLoadingSelectedThread(true);

        try {
            const response = await fetchInboxThread(
                selectedId,
                selectedItemType,
                { force },
            );

            if (requestId !== selectedThreadRequestRef.current) {
                return;
            }

            setSelectedThread(response.item);

            if (!historyLoadedRef.current) {
                setHistoryBefore(response.item.history_before);
                setHasOlderConversations(
                    response.item.has_older_conversations,
                );
            }

            void refreshAfterReadRef.current?.();
        } catch (error) {
            if (requestId !== selectedThreadRequestRef.current) {
                return;
            }

            console.error("[inbox] failed to load selected thread", error);
        } finally {
            if (requestId === selectedThreadRequestRef.current) {
                setIsLoadingSelectedThread(false);
            }
        }
    }, [selectedId, selectedItemType]);

    const sendSelectionRef = useRef({
        id: selectedId,
        itemType: selectedItemType,
        reload: loadSelectedThread,
    });
    const historyRequestRef = useRef<typeof sendSelectionRef.current | null>(null);

    useLayoutEffect(() => {
        sendSelectionRef.current = {
            id: selectedId,
            itemType: selectedItemType,
            reload: loadSelectedThread,
        };
    }, [selectedId, selectedItemType, loadSelectedThread]);

    useEffect(() => {
        historyLoadedRef.current = false;
        setHistoryConversations([]);
        setIsLoadingHistory(false);
        setHistoryLoadFailed(false);
        setHistoryBefore(null);
        setHasOlderConversations(false);
    }, [selectedId, selectedItemType]);

    useEffect(() => {
        let isMounted = true;

        async function loadCurrentAttendant() {
            setIsLoadingCurrentAttendant(true);

            try {
                const response = await fetchCurrentAttendant({ force: true });

                if (!isMounted) return;

                setCurrentAttendant(response.attendant);
            } catch (error) {
                console.error("[inbox] failed to load current attendant", error);

                if (!isMounted) return;

                setCurrentAttendant(null);
            } finally {
                if (!isMounted) return;

                setIsLoadingCurrentAttendant(false);
            }
        }

        loadCurrentAttendant();

        return () => {
            isMounted = false;
        };
    }, []);

    useEffect(() => {
        if (!canShowInbox) return;

        void loadThreads({ showLoading: true });
    }, [canShowInbox, loadThreads]);

    useEffect(() => {
        if (canShowInbox) void loadQueueCount();
    }, [canShowInbox, loadQueueCount]);

    useEffect(() => {
        if (!canShowInbox) return;

        loadSelectedThread();
    }, [canShowInbox, loadSelectedThread]);

    const handleRealtimeThreadChange = useCallback(() => {
        void Promise.all([
            loadThreads(),
            loadQueueCount(),
        ]);
    }, [loadQueueCount, loadThreads]);

    useInboxRealtime({
        attendantId: canShowInbox ? currentAttendant?.id ?? null : null,
        selectedItemId: canShowInbox ? selectedId : null,
        selectedItemType,
        selectedThreadId: canShowInbox
            ? selectedThread?.thread_id ?? null
            : null,
        selectedClientId: canShowInbox
            ? selectedThread?.client_id ?? null
            : null,
        onThreadChange: handleRealtimeThreadChange,
        onSelectedThreadChange: loadSelectedThread,
        onTagsChange: loadTagCatalog,
    });

    async function setConversationManualUnread(item: InboxThreadListItem, manuallyUnread: boolean) {
        if (!item.thread_id) return;

        try {
            await updateInboxThread({
                threadId: item.thread_id,
                manuallyUnread,
                conversationId: item.item_type === "conversation" ? item.id : undefined,
            });
            setThreads((current) => current.map((thread) =>
                thread.id === item.id ? { ...thread, manually_unread: manuallyUnread } : thread,
            ));
            void loadThreads();
        } catch (error) {
            console.error("[inbox] failed to update manual unread status", error);
            void loadThreads();
            window.alert("Não foi possível atualizar o status de leitura da conversa.");
        }
    }

    function handleSelectThread(item: InboxThreadListItem) {
        if (item.manually_unread) {
            void setConversationManualUnread(item, false);
            if (selectedId === item.id && selectedItemType === item.item_type) return;
        }

        forcedSelectionRef.current = null;
        selectedThreadRequestRef.current += 1;

        setSelectedId(item.id);
        setSelectedItemType(item.item_type);
        setSelectedThread(null);

        setThreads((currentThreads) =>
            currentThreads.map((thread) =>
                thread.id === item.id
                    ? {
                        ...thread,
                        unread: 0,
                    }
                    : thread,
            ),
        );
    }

    function handleApplyFilters(next: Pick<ThreadFilters, "channel" | "status" | "tagId">) {
        if (next.status === status && next.channel === socialChannel && next.tagId === tagId) return;
        forcedSelectionRef.current = null;
        changeThreadFilters({ ...next, unreadOnly: next.status === status && unreadOnly });
    }

    function handleToggleUnread() {
        forcedSelectionRef.current = null;
        changeThreadFilters({unreadOnly: !unreadOnly});
    }

    async function focusOpenThread(threadId: string, sentMessages?: InboxMessage[]) {
        forcedSelectionRef.current = { id: threadId, itemType: "thread" };
        selectedThreadRequestRef.current += 1;

        const currentFilters = threadListRef.current.filters;
        const filtersChanged = currentFilters.status !== "open" || currentFilters.search !== "" || searchDraftRef.current !== "";
        if (filtersChanged) changeThreadFilters({status: "open", search: ""});
        setSelectedId(threadId);
        setSelectedItemType("thread");
        // A reply to a closed conversation reuses the current composer while the open thread loads.
        setSelectedThread((currentThread) => sentMessages && currentThread ? {
            ...currentThread,
            id: threadId,
            thread_id: threadId,
            item_type: "thread",
            conversation_id: null,
            status: "open",
            can_reply: true,
            preview: getMessagePreview(sentMessages.at(-1)?.text ?? ""),
            messages: sentMessages,
        } : null);

        if (!filtersChanged) await loadThreads();
    }

    async function handlePullConversation() {
        if (isPullingConversation || queueCount <= 0) return;

        setIsPullingConversation(true);

        try {
            const result = await claimNextInboxConversation();

            await loadQueueCount();

            if (!result.thread_id) {
                return;
            }

            await focusOpenThread(result.thread_id);
        } catch (error) {
            console.error("[inbox] failed to claim conversation", error);
        } finally {
            setIsPullingConversation(false);
        }
    }

    async function handlePullSocialConversation() {
        if (isPullingConversation || socialQueueCount <= 0) return;

        setIsPullingConversation(true);

        try {
            const result = await claimNextSocialInboxConversation();

            setQueueCount(result.count);
            setSocialQueueCount(result.social_count);

            if (!result.thread_id) {
                return;
            }

            await focusOpenThread(result.thread_id);
        } catch (error) {
            console.error("[inbox] failed to claim conversation", error);
        } finally {
            setIsPullingConversation(false);
        }
    }

    async function handleFinalizeConversation() {
        const threadId = selectedThread?.thread_id;

        if (
            !threadId ||
            selectedItemType !== "thread" ||
            isFinalizingConversation
        ) {
            return;
        }

        const selectedIndex = Math.max(
            0,
            threads.findIndex((thread) => thread.id === selectedId),
        );

        finalizingThreadIdRef.current = threadId;
        selectedThreadRequestRef.current += 1;
        setIsLoadingSelectedThread(false);
        setIsFinalizingConversation(true);

        try {
            const result = await finalizeInboxThread(threadId);

            if (unreadOnly) {
                forcedSelectionRef.current = null;
                setSelectedId(null);
                setSelectedThread(null);
                await Promise.all([loadThreads(), loadQueueCount()]);
                return;
            }

            const items = await loadThreads();

            // Never automatically open the conversation that was just closed.
            const availableItems = (items ?? threads).filter(
                (item) => item.id !== result.conversation_id && item.id !== threadId,
            );
            const nextItem =
                availableItems[Math.min(selectedIndex, availableItems.length - 1)] ?? null;

            selectedThreadRequestRef.current += 1;

            if (nextItem) {
                forcedSelectionRef.current = {
                    id: nextItem.id,
                    itemType: nextItem.item_type,
                };

                setSelectedId(nextItem.id);
                setSelectedItemType(nextItem.item_type);
                setSelectedThread(null);
            } else {
                forcedSelectionRef.current = null;

                setSelectedId(null);
                setSelectedThread(null);
                setSelectedItemType(
                    status === "closed" ? "conversation" : "thread",
                );
            }

            await loadQueueCount();
        } catch (error) {
            console.error("[inbox] failed to finalize conversation", error);
        } finally {
            if (finalizingThreadIdRef.current === threadId) {
                finalizingThreadIdRef.current = null;
            }

            setIsFinalizingConversation(false);
        }
    }

    async function handleConversationTransferred() {
        setTransferModalOpen(false);
        selectedThreadRequestRef.current += 1;
        forcedSelectionRef.current = null;
        setSelectedId(null);
        setSelectedThread(null);
        await Promise.all([loadThreads(), loadQueueCount()]);
    }

    async function handleStayOnline() {
        if (isSettingOnline) return;

        setIsSettingOnline(true);

        try {
            const response = await setCurrentAttendantOnline();

            setCurrentAttendant(response.attendant);
        } catch (error) {
            console.error("[inbox] failed to set attendant online", error);
        } finally {
            setIsSettingOnline(false);
        }
    }

    async function applySendResult(result: InboxSendResult) {
        const selection = sendSelectionRef.current;
        const sourceIsSelected =
            selection.id === selectedId && selection.itemType === selectedItemType;
        const sentThreadIsSelected =
            selection.id === result.thread_id && selection.itemType === "thread";

        if (result.reopened && sourceIsSelected) {
            const messages = (result.messages ?? [result.message])
                .map(mapPersistedSentMessage)
                .filter((message) => message !== null);
            if (!messages.length && selectedId && result.provider_external_id) {
                const cached = getCachedInboxThread(selectedId, selectedItemType);
                const sentMessage = cached?.item.messages.find(message => message.external_id === result.provider_external_id);
                if (sentMessage) messages.push(sentMessage);
            }
            void focusOpenThread(result.thread_id, messages);
            return;
        }

        if ((result.messages?.length ?? 0) > 1) {
            const lastMessage = result.messages?.[result.messages.length - 1] ?? null;
            const preview = getMessagePreview(lastMessage?.text ?? "");

            if (sourceIsSelected || sentThreadIsSelected) void selection.reload();

            if (preview) {
                setThreads((currentThreads) =>
                    currentThreads.map((thread) =>
                        thread.id === result.thread_id ||
                        thread.thread_id === result.thread_id
                            ? {
                                  ...thread,
                                  preview,
                                  time: "agora",
                                  lastContact: "agora",
                                  unread: 0,
                              }
                            : thread,
                    ),
                );
            }

            return;
        }

        const sentMessage = mapPersistedSentMessage(result.message);

        if (!sentMessage) {
            if (sourceIsSelected || sentThreadIsSelected) void selection.reload({ force: true });
            return;
        }

        const preview = getMessagePreview(sentMessage.text);

        setSelectedThread((currentThread) => {
            if (
                !currentThread ||
                currentThread.item_type !== "thread" ||
                currentThread.id !== result.thread_id ||
                currentThread.messages.some((message) => message.id === sentMessage.id)
            ) {
                return currentThread;
            }

            return {
                ...currentThread,
                preview,
                time: "agora",
                lastContact: "agora",
                messages: [...currentThread.messages, sentMessage],
            };
        });

        setThreads((currentThreads) =>
            currentThreads.map((thread) =>
                thread.id === result.thread_id ||
                thread.thread_id === result.thread_id
                    ? {
                        ...thread,
                        preview,
                        time: "agora",
                        lastContact: "agora",
                        unread: 0,
                    }
                    : thread,
            ),
        );
    }

    async function applyConfirmedSendResult(result: InboxSendResult) {
        try { await applySendResult(result); }
        catch (error) { console.error("[inbox] Unable to refresh confirmed send", error); }
    }

    async function handleSendMessage(text: string, onVerifying: () => void, waitFor?: Promise<void>) {
        const itemId = selectedId;
        const itemType = selectedItemType;
        if (!itemId || !text.trim()) return;

        const result = await sendInboxMessage({
            itemId,
            itemType,
            text,
            onVerifying,
            waitFor,
        });

        await applyConfirmedSendResult(result);
    }

    async function handleSendAttachment(file: File, onVerifying: () => void) {
        const itemId = selectedId;
        const itemType = selectedItemType;
        if (!itemId) return;

        const mimeType = getAttachmentMimeType(file);
        const validationError = validateAttachmentFile(file, mimeType);
        if (validationError) throw new Error(validationError);

        const prepareResponse = await fetch(
            `/api/inbox/threads/${encodeURIComponent(itemId)}/messages`,
            {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "prepare_attachment",
                    item_type: itemType,
                    file_name: file.name,
                    mime_type: mimeType,
                    size: file.size,
                }),
            },
        );
        const prepareJson = await prepareResponse.json();

        if (!prepareResponse.ok) {
            throw new Error(prepareJson.error ?? "Não foi possível preparar o anexo.");
        }

        const prepared = prepareJson as PreparedAttachment;
        const { error: uploadError } = await supabase.storage
            .from(prepared.bucket)
            .uploadToSignedUrl(prepared.path, prepared.token, file, {
                contentType: mimeType,
                upsert: false,
            });

        if (uploadError) {
            throw new Error(`Não foi possível enviar o arquivo: ${uploadError.message}`);
        }

        const result = await postInboxSend(itemId, {
            action: "send_attachment",
            item_type: itemType,
            attachment: {
                path: prepared.path,
                name: file.name,
                mime_type: mimeType,
                size: file.size,
            },
        }, onVerifying);
        await applyConfirmedSendResult(result);
    }

    const handleLoadPreviousConversation = useCallback(async () => {
        const selection = sendSelectionRef.current;
        if (
            !selectedThread ||
            selectedThread.id !== selection.id ||
            selectedThread.item_type !== selection.itemType ||
            !historyBefore ||
            !hasOlderConversations ||
            isLoadingHistory ||
            historyRequestRef.current === selection
        ) {
            return;
        }

        historyRequestRef.current = selection;
        setIsLoadingHistory(true);
        setHistoryLoadFailed(false);

        try {
            const response = await fetchPreviousInboxConversation({
                clientId: selectedThread.client_id,
                instagramUserId: selectedThread.instagram_user_id,
                before: historyBefore,
            });
            if (selection !== sendSelectionRef.current) return;

            historyLoadedRef.current = true;

            if (!response.item) {
                setHasOlderConversations(false);
                return;
            }

            setHistoryConversations((current) => [
                response.item!,
                ...current,
            ]);
            setHistoryBefore(response.next_before);
            setHasOlderConversations(response.has_more);
        } catch (error) {
            console.error("[inbox] failed to load previous conversation", error);
            if (selection === sendSelectionRef.current) setHistoryLoadFailed(true);
        } finally {
            if (historyRequestRef.current === selection) historyRequestRef.current = null;
            if (selection === sendSelectionRef.current) setIsLoadingHistory(false);
        }
    }, [selectedThread, historyBefore, hasOlderConversations, isLoadingHistory]);

    async function handleMoveStage(direction: "previous" | "next") {
        const threadId = selectedThread?.thread_id;
        if (!threadId) return;

        await updateInboxThread({
            threadId,
            stageAction: direction,
        });

        await Promise.all([loadThreads(), loadSelectedThread()]);
    }

    async function handleAddNote(text: string) {
        const threadId = selectedThread?.thread_id;
        if (!threadId || !text.trim()) return;

        await addClientNote({
            threadId,
            text,
        });

        await loadSelectedThread();
    }

    const isOpeningPage =
        canShowInbox && isLoadingThreads && threads.length === 0 && !selectedThread;

    const visibleThreads = useMemo(
        () => threads.map((thread) => applyInboxTagChanges(thread, pendingTagChanges)).filter((thread) =>
            (!unreadOnly || thread.unread > 0 || thread.manually_unread) &&
            (!tagId || !pendingTagChanges.some((change) => change.contactId === thread.instagram_user_id && change.tag.id === tagId && !change.assigned)),
        ),
        [threads, unreadOnly, tagId, pendingTagChanges],
    );

    const selectedListThread =
        threads.find((thread) => thread.id === selectedId && thread.item_type === selectedItemType) ?? null;

    const selectedThreadMatchesSelection =
        !!selectedThread &&
        selectedThread.id === selectedId &&
        selectedThread.item_type === selectedItemType;

    const taggableConversation = selectedThreadMatchesSelection ? selectedThread : selectedListThread;
    const tagContactId = taggableConversation?.instagram_user_id ?? null;
    const tagSource = selectedListThread ?? taggableConversation;
    const headerTags = tagSource ? applyInboxTagChanges(tagSource, pendingTagChanges).tags ?? [] : [];
    const selectedTagContactRef = useRef(tagContactId);
    useLayoutEffect(() => {
        selectedTagContactRef.current = tagContactId;
    }, [tagContactId]);

    async function toggleContactTag(tag: InboxTag, assigned: boolean) {
        if (!tagContactId || pendingTagChangesRef.current.some((change) => change.contactId === tagContactId && change.tag.id === tag.id)) return;

        const change: InboxTagChange = { contactId: tagContactId, tag, assigned };
        pendingTagChangesRef.current = [...pendingTagChangesRef.current, change];
        setPendingTagChanges(pendingTagChangesRef.current);
        setTagAssignmentError(null);

        try {
            await setInboxContactTag(change.contactId, tag.id, assigned);
            // Only commit the changed tag, never overwrite other tags or message state.
            updateCachedInboxContactTag(change);
            setThreads((current) => current.map((thread) => applyInboxTagChanges(thread, [change])));
            setSelectedThread((current) => current ? applyInboxTagChanges(current, [change]) : current);
            // Keep the optimistic overlay until the post-write refresh finishes.
            await Promise.all([
                loadTagThreadsRef.current(),
                selectedTagContactRef.current === change.contactId
                    ? sendSelectionRef.current.reload({ force: true })
                    : Promise.resolve(),
            ]);
        } catch (error) {
            const message = error instanceof Error ? error.message : "Não foi possível atualizar a tag.";
            setTagAssignmentError(message);
            // The overlay rolls back without reverting any other successful changes.
            void loadTagThreadsRef.current();
        } finally {
            pendingTagChangesRef.current = pendingTagChangesRef.current.filter((entry) => entry !== change);
            setPendingTagChanges(pendingTagChangesRef.current);
        }
    }

    const displayedMessages = useMemo<InboxMessage[]>(() => {
        return [
            ...historyConversations.flatMap((item) => item.messages),
            ...(selectedThreadMatchesSelection && selectedThread
                ? selectedThread.messages
                : []),
        ];
    }, [historyConversations, selectedThread, selectedThreadMatchesSelection]);

    const isClientLoading =
        canShowInbox &&
        !!selectedId &&
        (isLoadingSelectedThread || !selectedThreadMatchesSelection);

    const selectedClientId =
        selectedThreadMatchesSelection && selectedThread
            ? selectedThread.client_id
            : selectedListThread?.client_id ?? null;
    const selectedProfileId = selectedClientId ?? (
        taggableConversation?.instagram_user_id
            ? `social:${taggableConversation.instagram_user_id}`
            : null
    );

    return (
        <main data-inbox-page className="flex h-screen w-screen overflow-hidden bg-white text-slate-900">
            <style>{`
                body:has([data-inbox-page]) button[aria-label="Abrir chats e assistente IA"] {
                    transition: bottom 220ms ease, background-color 150ms ease, box-shadow 150ms ease, scale 150ms ease;
                }

                body:has([data-inbox-page] [data-inbox-layout][data-customer-panel-open="false"]) button[aria-label="Abrir chats e assistente IA"] {
                    bottom: calc(5.75rem + env(safe-area-inset-bottom, 0px));
                }

                [data-inbox-customer-column] {
                    transition: opacity 220ms ease, transform 220ms ease, visibility 220ms;
                }

                [data-inbox-customer-column][data-open="false"] {
                    opacity: 0;
                    visibility: hidden;
                    pointer-events: none;
                    transform: translateX(calc(100% + 12px));
                }

                @media (min-width: 1024px) {
                    [data-inbox-layout] {
                        grid-template-columns: minmax(282px, calc(22vw + 12px)) minmax(0, 1fr) 0px;
                        column-gap: 0;
                        transition: grid-template-columns 220ms ease;
                    }

                    [data-inbox-layout][data-customer-panel-open="true"] {
                        grid-template-columns: minmax(282px, calc(22vw + 12px)) minmax(0, 1fr) max(297px, calc(22vw + 12px));
                    }

                    [data-inbox-list-column] {
                        margin-right: 12px;
                    }

                    [data-inbox-customer-column] {
                        overflow: hidden;
                    }

                    [data-inbox-customer-column][data-open="false"] {
                        transform: none;
                    }

                    [data-inbox-customer-content] {
                        width: max(285px, 22vw);
                        height: 100%;
                        margin-left: 12px;
                    }
                }

                @media (prefers-reduced-motion: reduce) {
                    [data-inbox-layout], [data-inbox-customer-column],
                    body:has([data-inbox-page]) button[aria-label="Abrir chats e assistente IA"] {
                        transition: none;
                    }
                }
            `}</style>
            <SidePanel affectLayout={false} defaultExpanded={false}/>

            <section
                data-inbox-layout
                data-customer-panel-open={customerPanelOpen}
                className="flex h-full min-w-0 flex-1 snap-x snap-mandatory overflow-x-auto gap-3 px-3 py-3 md:grid md:h-screen md:snap-none md:grid-cols-[minmax(270px,22vw)_minmax(0,1fr)] md:overflow-x-visible"
            >
                {isLoadingCurrentAttendant ? (
                    <>
                        <ConversationListSkeleton />
                        <ChatPanelSkeleton />
                        {customerPanelOpen && <div className="hidden min-h-0 min-w-0 lg:block"><div data-inbox-customer-content><CustomerPanelSkeleton /></div></div>}
                    </>
                ) : isNotLinkedToAttendant ? (
                    <InboxAccessState
                        title="Você não é atendente"
                        description="Seu usuário ainda não está vinculado a um atendente do CRM."
                    />
                ) : isCurrentAttendantOffline ? (
                    <InboxAccessState
                        title="Você está offline"
                        description="Fique online para receber e atender conversas no Inbox."
                        actionLabel={isSettingOnline ? "Entrando..." : "Ficar online"}
                        onAction={handleStayOnline}
                        disabled={isSettingOnline}
                    />
                ) : isOpeningPage ? (
                    <>
                        <ConversationListSkeleton />
                        <ChatPanelSkeleton />
                        {customerPanelOpen && <div className="hidden min-h-0 min-w-0 lg:block"><div data-inbox-customer-content><CustomerPanelSkeleton /></div></div>}
                    </>
                ) : (
                    <>
                        <ConversationListPanel
                            channel={socialChannel}
                            status={status}
                            tagId={tagId}
                            tagCatalog={tagCatalog}
                            tagCatalogError={tagCatalogError}
                            onOpenFilters={loadTagCatalog}
                            onApplyFilters={handleApplyFilters}
                            unreadOnly={unreadOnly}
                            onToggleUnread={handleToggleUnread}
                            queueCount={queueCount}
                            socialQueueCount={socialQueueCount}
                            isPullingConversation={isPullingConversation}
                            onPullConversation={handlePullConversation}
                            onPullSocialConversation={handlePullSocialConversation}
                            search={searchDraft}
                            onSearchChange={(value) => {
                                forcedSelectionRef.current = null;
                                searchDraftRef.current = value;
                                setSearchDraft(value);
                                if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
                                searchTimerRef.current = setTimeout(() => changeThreadFilters({search: value}), value.trim() ? 250 : 0);
                            }}
                            conversations={visibleThreads}
                            hasMore={hasMoreThreads}
                            isLoadingMore={isLoadingMoreThreads}
                            loadMoreError={loadMoreError}
                            onLoadMore={loadMoreThreads}
                            selectedConversationId={selectedId ?? ""}
                            onSelectConversation={handleSelectThread}
                            onMarkUnread={(item) => void setConversationManualUnread(item, true)}
                            isLoading={isLoadingThreads || searchDraft !== search}
                        />

                        {selectedId ? (
                            <>
                                <ChatPanel
                                    conversation={selectedThreadMatchesSelection ? selectedThread : null}
                                    headerConversation={taggableConversation}
                                    headerTags={headerTags}
                                    clientId={selectedClientId}
                                    itemId={selectedId}
                                    itemType={selectedItemType}
                                    composerId={
                                        (selectedThreadMatchesSelection ? selectedThread?.thread_id : null) ??
                                        selectedListThread?.thread_id ??
                                        selectedId
                                    }
                                    displayMessages={displayedMessages}
                                    onSendMessage={handleSendMessage}
                                    onSendAttachment={handleSendAttachment}
                                    onConfirmSend={applyConfirmedSendResult}
                                    onFinalizeConversation={handleFinalizeConversation}
                                    onTransferConversation={() => setTransferModalOpen(true)}
                                    tagContactId={tagContactId}
                                    tagCatalog={tagCatalog}
                                    tagCatalogLoaded={tagCatalogLoaded}
                                    tagCatalogError={tagCatalogError}
                                    pendingTagIds={pendingTagChanges.filter((change) => change.contactId === tagContactId).map((change) => change.tag.id)}
                                    tagAssignmentError={tagAssignmentError}
                                    onOpenTags={loadTagCatalog}
                                    onToggleTag={toggleContactTag}
                                    onSchedule={() => setSchedulingPanelOpen(true)}
                                    customerPanelOpen={customerPanelOpen}
                                    onToggleCustomerPanel={toggleCustomerPanel}
                                    canFinalize={
                                        selectedItemType === "thread" &&
                                        selectedThreadMatchesSelection &&
                                        selectedThread?.status === "open"
                                    }
                                    isFinalizingConversation={isFinalizingConversation}
                                    onLoadPreviousConversation={handleLoadPreviousConversation}
                                    hasOlderConversations={hasOlderConversations}
                                    isLoadingHistory={isLoadingHistory}
                                    historyLoadFailed={historyLoadFailed}
                                    historyPageCount={historyConversations.length}
                                    isLoading={isClientLoading}
                                    canOpenClientProfile={Boolean(selectedProfileId)}
                                    onOpenClientProfile={() => {
                                        if (selectedProfileId) openClientProfile(selectedProfileId);
                                    }}
                                />

                                <div
                                    id="inbox-customer-panel"
                                    data-inbox-customer-column
                                    data-open={customerPanelOpen}
                                    aria-hidden={!customerPanelOpen}
                                    inert={!customerPanelOpen}
                                    className="fixed inset-y-3 right-3 z-40 w-[min(320px,calc(100vw-24px))] min-h-0 min-w-0 lg:static lg:z-auto lg:w-auto"
                                >
                                    <div data-inbox-customer-content className="h-full">
                                    <CustomerPanel
                                        conversation={selectedThreadMatchesSelection ? selectedThread : null}
                                        headerConversation={
                                            selectedThreadMatchesSelection ? selectedThread : selectedListThread
                                        }
                                        clientId={selectedClientId}
                                        onMoveStage={handleMoveStage}
                                        onAddNote={handleAddNote}
                                        onClose={toggleCustomerPanel}
                                        canOpenClientProfile={Boolean(selectedProfileId)}
                                        onOpenClientProfile={() => {
                                            if (selectedProfileId) openClientProfile(selectedProfileId);
                                        }}
                                    />
                                    </div>
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-slate-200 text-sm text-slate-400">
                                    Selecione uma conversa
                                </div>

                                {customerPanelOpen && <div className="hidden min-w-0 lg:block"><div data-inbox-customer-content className="rounded-2xl border border-slate-200 bg-white"/></div>}
                            </>
                        )}
                    </>
                )}
            </section>

            <TransferConversationModal
                open={transferModalOpen}
                threadId={selectedThreadMatchesSelection ? selectedThread?.thread_id ?? null : null}
                currentAttendantId={currentAttendant?.id ?? null}
                onClose={() => setTransferModalOpen(false)}
                onTransferred={handleConversationTransferred}
            />
            <SchedulingPanel
                open={schedulingPanelOpen}
                threadId={
                    selectedThreadMatchesSelection
                        ? selectedThread?.thread_id ?? null
                        : selectedListThread?.thread_id ?? null
                }
                clientId={selectedClientId}
                instagramUserId={
                    selectedThreadMatchesSelection
                        ? selectedThread?.instagram_user_id ?? null
                        : selectedListThread?.instagram_user_id ?? null
                }
                instagramName={
                    selectedThreadMatchesSelection
                        ? selectedThread?.name ?? null
                        : selectedListThread?.name ?? null
                }
                selectClient={!selectedClientId}
                onClose={() => setSchedulingPanelOpen(false)}
                onCreated={() => {
                    void Promise.all([
                        loadThreads(),
                        loadSelectedThread(),
                    ]);
                }}
                onOpenClientProfile={(clientId) => {
                    setSchedulingPanelOpen(false);
                    openClientProfile(clientId);
                }}
                client={
                    selectedClientId
                        ? selectedThreadMatchesSelection && selectedThread
                            ? {
                                name: selectedThread.name,
                                phone: selectedThread.phone,
                                city: selectedThread.city,
                                channel: selectedThread.channel,
                            }
                            : selectedListThread
                                ? {
                                    name: selectedListThread.name,
                                    phone: selectedListThread.phone,
                                    city: selectedListThread.city,
                                    channel: selectedListThread.channel,
                                }
                                : null
                        : null
                }
            />
        </main>
    );
}

function ConversationListPanel({
                                   channel,
                                   status,
                                   tagId,
                                   tagCatalog,
                                   tagCatalogError,
                                   onOpenFilters,
                                   onApplyFilters,
                                   unreadOnly,
                                   onToggleUnread,
                                   queueCount,
                                   socialQueueCount,
                                   isPullingConversation,
                                   onPullConversation,
                                   onPullSocialConversation,
                                   search,
                                   onSearchChange,
                                   conversations,
                                   hasMore,
                                   isLoadingMore,
                                   loadMoreError,
                                   onLoadMore,
                                   selectedConversationId,
                                   onSelectConversation,
                                   onMarkUnread,
                                   isLoading,
                               }: {
    channel: ThreadFilters["channel"];
    status: InboxStatus;
    tagId: string | null;
    tagCatalog: InboxTag[];
    tagCatalogError: string | null;
    onOpenFilters: () => void;
    onApplyFilters: (filters: Pick<ThreadFilters, "channel" | "status" | "tagId">) => void;
    unreadOnly: boolean;
    onToggleUnread: () => void;
    queueCount: number;
    socialQueueCount: number;
    isPullingConversation: boolean;
    onPullConversation: () => void;
    onPullSocialConversation: () => void;
    search: string;
    onSearchChange: (value: string) => void;
    conversations: InboxThreadListItem[];
    hasMore: boolean;
    isLoadingMore: boolean;
    loadMoreError: boolean;
    onLoadMore: () => void;
    selectedConversationId: string;
    onSelectConversation: (item: InboxThreadListItem) => void;
    onMarkUnread: (item: InboxThreadListItem) => void;
    isLoading: boolean;
}) {
    const listRef = useRef<HTMLDivElement>(null);
    const sentinelRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const root = listRef.current;
        const sentinel = sentinelRef.current;
        if (!root || !sentinel || !hasMore || isLoading || isLoadingMore || loadMoreError) return;

        const observer = new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) onLoadMore();
        }, { root, rootMargin: `0px 0px ${LOAD_MORE_DISTANCE}px 0px` });
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [conversations, hasMore, isLoading, isLoadingMore, loadMoreError, onLoadMore]);

    return (
        <section data-inbox-list-column className="flex h-full min-h-0 min-w-full snap-start flex-col overflow-hidden md:h-[calc(100%+var(--spacing)*3)] md:min-w-0">
            <div className="mb-4 flex shrink-0 items-center justify-between gap-2">
                <h1 className="text-3xl font-bold tracking-tight text-slate-950">
                    Inbox
                </h1>
                <AdvancedFilterButton
                    label="Filtros"
                    widthClassName="w-[126px]"
                    dropdownWidthClassName="w-[250px]"
                    onOpen={onOpenFilters}
                    onApply={(values) => onApplyFilters({
                        channel: values.channel?.[0] === "Instagram" ? "Instagram" : values.channel?.[0] === "Facebook" ? "Facebook" : "all",
                        status: values.status?.[0] === "closed" ? "closed" : "open",
                        tagId: values.tags?.[0] ?? null,
                    })}
                    sections={[
                        { id: "channel", title: "Canal", multi: false, defaultValues: ["all"], values: [channel], options: [
                            { value: "all", label: "Todos os canais" }, { value: "Instagram", label: "Instagram" }, { value: "Facebook", label: "Messenger" },
                        ] },
                        { id: "status", title: "Status", multi: false, defaultValues: ["open"], values: [status], options: [
                            { value: "open", label: "Abertas" }, { value: "closed", label: "Fechadas" },
                        ] },
                        { id: "tags", title: "Tags", multi: false, values: tagId ? [tagId] : [], options: tagCatalog.map((tag) => ({ value: tag.id, label: tag.name })), emptyLabel: tagCatalogError ?? "Nenhuma tag cadastrada." },
                    ]}
                />
            </div>

            {/* The pull workflow remains available in code for a future return. */}
            <div className="hidden">
                <div className="flex items-center justify-left gap-3">
                    <button
                        type="button"
                        onClick={onPullConversation}
                        disabled={queueCount <= 0 || isPullingConversation}
                        className="hidden h-10 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-brand px-4 text-sm font-bold text-white shadow-sm transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 disabled:shadow-none"
                    >
                        {isPullingConversation ? "Puxando..." : "Puxar conversa"}
                    </button>
                    <button
                        type="button"
                        onClick={onPullSocialConversation}
                        disabled={socialQueueCount <= 0 || isPullingConversation}
                        aria-label="Puxar próxima conversa do Instagram ou Facebook"
                        className="flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white shadow-sm transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 disabled:shadow-none"
                    >
                        {isPullingConversation ? (
                            "Puxando..."
                        ) : (
                            <>
                                <span>Puxar</span>
                                <FaInstagram size={15}/>
                                <span className="font-medium">ou</span>
                                <FaFacebookMessenger size={15}/>
                            </>
                        )}
                    </button>
                    <div className="min-w-0">
                        <div className="text-sm text-slate-500">
                            {socialQueueCount} na fila
                        </div>
                    </div>


                </div>
            </div>

            <div className="mb-4 flex shrink-0 gap-3">
                <div
                    className="flex h-11 min-w-0 flex-1 items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 shadow-sm">
                    <Search size={18} className="shrink-0 text-slate-400"/>

                    <input
                        value={search}
                        onChange={(event) => onSearchChange(event.target.value)}
                        placeholder="Buscar conversas..."
                        className="min-w-0 flex-1 bg-transparent text-sm text-slate-700 outline-none placeholder:text-slate-400"
                    />
                </div>

                <button
                    type="button"
                    aria-label="Não lidos"
                    aria-pressed={unreadOnly}
                    title="Não lidos"
                    onClick={onToggleUnread}
                    className={`flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border shadow-sm transition-colors ${
                        unreadOnly
                            ? "border-brand bg-brand text-white hover:bg-brand/90"
                            : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                >
                    <span className="relative" aria-hidden="true">
                        <Mail size={18} />
                        <span
                            className={`absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-current ring-2 ${
                                unreadOnly ? "ring-brand" : "ring-white"
                            }`}
                        />
                    </span>
                </button>
            </div>

            <div
                key={`${channel}:${status}:${unreadOnly}:${search}:${tagId ?? ""}`}
                ref={listRef}
                className={`min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 ${scrollbarClass}`}
            >
                {isLoading && <ConversationItemsSkeleton />}

                {!isLoading &&
                    conversations.map((conversation) => (
                        <ConversationListItem
                            key={conversation.id}
                            conversation={conversation}
                            active={conversation.id === selectedConversationId}
                            onClick={() => onSelectConversation(conversation)}
                            onMarkUnread={() => onMarkUnread(conversation)}
                        />
                    ))}

                {!isLoading && conversations.length === 0 && (
                    <div
                        className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-400">
                        Nenhuma conversa encontrada.
                    </div>
                )}

                {!isLoading && hasMore && (
                    <div ref={sentinelRef} className="min-h-px">
                        {isLoadingMore && (
                            <div role="status" className="flex items-center justify-center gap-2 py-3 text-sm text-slate-500">
                                <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
                                Carregando mais conversas…
                            </div>
                        )}
                        {loadMoreError && (
                            <button
                                type="button"
                                onClick={onLoadMore}
                                className="mx-auto flex items-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50"
                            >
                                Tentar carregar mais conversas
                            </button>
                        )}
                    </div>
                )}
            </div>
        </section>
    );
}

function ConversationListItem({
                                  conversation,
                                  active,
                                  onClick,
                                  onMarkUnread,
                              }: {
    conversation: InboxThreadListItem;
    active: boolean;
    onClick: () => void;
    onMarkUnread: () => void;
}) {
    return (
        <div className="group relative">
        <button
            data-manually-unread={conversation.manually_unread ? "true" : undefined}
            type="button"
            onClick={onClick}
            className={`grid w-full cursor-pointer grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-0 rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                active
                    ? "border-brand bg-brand-soft/50 shadow-sm"
                    : "border-slate-200 bg-white hover:bg-slate-50"
            }`}
        >
            <span className="relative inline-flex w-9">
                <InitialsAvatar name={conversation.name}/>
                <ChannelBadge channel={conversation.channel} avatarOverlay />
            </span>

            <div className="col-span-2 min-w-0">
                <div className="flex h-5 min-w-0 items-center gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <div title={conversation.name} className="min-w-0 truncate text-sm font-bold text-slate-950">
                            {conversation.name}
                        </div>
                        {!!conversation.tags?.length && (
                            <span className="flex min-w-0 max-w-[65%] shrink-0 items-center gap-1" title={conversation.tags.map((tag) => tag.name).join(", ")}>
                                <Badge value="inbox-tag" label={conversation.tags[0].name} style={getInboxTagColor(conversation.tags[0].color).style} className="inline-block! h-4 min-w-0 truncate px-1.5! py-0! text-[10px]! leading-4!" />
                                {conversation.tags.length > 1 && <Badge value="inbox-tag" label={`+${conversation.tags.length - 1}`} title={conversation.tags.slice(1).map((tag) => tag.name).join(", ")} className="inline-block! h-4 shrink-0 px-1! py-0! text-[10px]! leading-4!" />}
                            </span>
                        )}
                    </div>
                    <span
                        title={conversation.time}
                        className={`shrink-0 whitespace-nowrap text-xs font-medium ${
                            active ? "text-brand" : "text-slate-500"
                        }`}
                    >
                        {compactConversationTime(conversation.time)}
                    </span>
                </div>

                <div className="mt-0.5 flex min-h-5 min-w-0 items-center gap-2">
                    <div title={conversation.preview} className="min-w-0 flex-1 truncate text-xs text-slate-500">
                        {conversation.preview}
                    </div>
                    {conversation.unread ? (
                        <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-brand px-1 text-[10px] font-bold leading-none tabular-nums text-white">
                            {conversation.unread}
                        </span>
                    ) : conversation.manually_unread ? (
                        <div className="size-5 shrink-0 rounded-full bg-brand" aria-label="Não lida" />
                    ) : conversation.can_mark_unread ? (
                        <span className="size-5 shrink-0" aria-hidden="true" />
                    ) : null}
                </div>
            </div>
        </button>
        {!conversation.unread && !conversation.manually_unread && conversation.can_mark_unread && (
            <button
                type="button"
                aria-label="Marcar como não lida"
                title="Marcar como não lida"
                onClick={onMarkUnread}
                className="absolute right-[13px] bottom-[11px] flex size-5 cursor-pointer appearance-none items-center justify-center rounded-full border-0 p-0 text-slate-400 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:text-slate-600"
                style={{background: "transparent", boxShadow: "none"}}
            >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <circle cx="10" cy="10" r="9.5" fill="none" stroke="currentColor" />
                </svg>
            </button>
        )}
        </div>
    );
}

function compactConversationTime(time: string) {
    if (time === "há menos de 1 min" || time === "agora") return "Agora";
    return time.replace(/^(\d+)\s+min$/, "$1m").replace(/^(\d+)\s+([hd])$/, "$1$2");
}

function ChatPanel({
                       conversation,
                       headerConversation,
                       headerTags,
                       clientId,
                       itemId,
                       itemType,
                       composerId,
                       displayMessages,
                       onSendMessage,
                       onSendAttachment,
                       onConfirmSend,
                       onFinalizeConversation,
                       onTransferConversation,
                       tagContactId,
                       tagCatalog,
                       tagCatalogLoaded,
                       tagCatalogError,
                       pendingTagIds,
                       tagAssignmentError,
                       onOpenTags,
                       onToggleTag,
                       onSchedule,
                       customerPanelOpen,
                       onToggleCustomerPanel,
                       canFinalize,
                       isFinalizingConversation,
                       onLoadPreviousConversation,
                       hasOlderConversations,
                       isLoadingHistory,
                       historyLoadFailed,
                       historyPageCount,
                       isLoading,
                       canOpenClientProfile,
                       onOpenClientProfile,
                   }: {
    conversation: Conversation | null;
    headerConversation: InboxThreadListItem | null;
    headerTags: InboxTag[];
    clientId: string | null;
    itemId: string | null;
    itemType: InboxItemType;
    composerId: string;
    displayMessages: InboxMessage[];
    onSendMessage: (text: string, onVerifying: () => void, waitFor?: Promise<void>) => Promise<void>;
    onSendAttachment: (file: File, onVerifying: () => void) => Promise<void>;
    onConfirmSend: (result: InboxSendResult) => Promise<void>;
    onFinalizeConversation: () => Promise<void>;
    onTransferConversation: () => void;
    tagContactId: string | null;
    tagCatalog: InboxTag[];
    tagCatalogLoaded: boolean;
    tagCatalogError: string | null;
    pendingTagIds: string[];
    tagAssignmentError: string | null;
    onOpenTags: () => void;
    onToggleTag: (tag: InboxTag, assigned: boolean) => Promise<void>;
    onSchedule: () => void;
    customerPanelOpen: boolean;
    onToggleCustomerPanel: () => void;
    canFinalize: boolean;
    isFinalizingConversation: boolean;
    onLoadPreviousConversation: () => Promise<void>;
    hasOlderConversations: boolean;
    isLoadingHistory: boolean;
    historyLoadFailed: boolean;
    historyPageCount: number;
    isLoading: boolean;
    canOpenClientProfile: boolean;
    onOpenClientProfile: () => void;
}) {
    const [messageText, setMessageText] = useState("");
    const [selectedQuote, setSelectedQuote] = useState<{ itemId: string | null; text: string } | null>(null);
    const [selectedAttachment, setSelectedAttachment] = useState<File | null>(null);
    const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
    const [sendError, setSendError] = useState<string | null>(null);
    const [pendingConversations, setPendingConversations] = useState<Set<string>>(new Set());
    const [uploadingConversations, setUploadingConversations] = useState<Set<string>>(new Set());
    const [verifyingConversations, setVerifyingConversations] = useState<Set<string>>(new Set());
    const [failedSends, setFailedSends] = useState<{
        id: string;
        composerId: string;
        text: string;
        quote: string | null;
        attachment: File | null;
        error: string;
        verify: InboxSendUncertainError["verify"] | null;
        checking?: boolean;
    }[]>([]);
    const sendQueuesRef = useRef(new Map<string, Promise<void>>());
    const typingSentAtRef = useRef<Map<string, number> | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const headerName = headerConversation?.name ?? "Carregando conversa";
    const headerChannel = headerConversation?.channel;
    const headerStatus = headerConversation?.status ?? (itemType === "conversation" ? "closed" : "open");
    const canSchedule = Boolean(headerConversation && (clientId || headerChannel === "Instagram" || headerChannel === "Facebook"));
    const isSending = pendingConversations.has(composerId);
    // A closed item can temporarily report can_reply=false while its thread reopens.
    const canReply = conversation?.can_reply || (
        isSending && itemType === "conversation" && conversation?.thread_id === composerId
    );
    const canQuote = canReply && (conversation?.channel === "Instagram" || conversation?.channel === "Facebook");
    const quote = canQuote && selectedQuote?.itemId === itemId ? selectedQuote.text : null;
    const hasDraft = Boolean(messageText.trim() || selectedAttachment || quote);
    const canSend = canReply && Boolean(messageText.trim() || (selectedAttachment && !quote));

    useEffect(() => {
        setMessageText("");
        setSelectedQuote(null);
        setSelectedAttachment(null);
        setEmojiPickerOpen(false);
        setSendError(null);
    }, [composerId]);

    useLayoutEffect(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;

        textarea.style.height = "auto";
        if (messageText) textarea.style.height = `${textarea.scrollHeight}px`;
    }, [messageText]);

    function notifyTyping(text: string) {
        const threadId = conversation?.thread_id;
        if (!canQuote || !threadId || !text.trim()) return;

        // At most one request per active thread every 15 seconds; no polling or state updates.
        const sentAt = typingSentAtRef.current ??= new Map<string, number>();
        const now = Date.now();
        if (now - (sentAt.get(threadId) ?? 0) < 15_000) return;
        for (const [id, at] of sentAt) {
            if (now - at >= 15_000) sentAt.delete(id);
        }
        sentAt.set(threadId, now);

        void fetch(`/api/inbox/threads/${encodeURIComponent(threadId)}/typing`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
            signal: AbortSignal.timeout(4_000),
        }).catch(() => {});
    }

    function selectQuote(text: string) {
        setSelectedQuote({ itemId, text });
        textareaRef.current?.focus({ preventScroll: true });
    }

    function insertEmoji(emoji: string) {
        const textarea = textareaRef.current;
        const selectionStart = textarea?.selectionStart ?? messageText.length;
        const selectionEnd = textarea?.selectionEnd ?? selectionStart;
        const nextText =
            messageText.slice(0, selectionStart) +
            emoji +
            messageText.slice(selectionEnd);

        setMessageText(nextText);
        setSendError(null);

        window.requestAnimationFrame(() => {
            const nextPosition = selectionStart + emoji.length;
            textarea?.focus();
            textarea?.setSelectionRange(nextPosition, nextPosition);
        });
    }

    function selectAttachment(file: File | null) {
        if (!file) return;

        const mimeType = getAttachmentMimeType(file);
        const validationError = validateAttachmentFile(file, mimeType);

        if (validationError) {
            setSelectedAttachment(null);
            setSendError(validationError);
            return;
        }

        setSelectedAttachment(file);
        setSendError(null);
    }

    function handleSubmit() {
        const text = messageText.trim();
        const attachment = selectedAttachment;

        if (!canSend) return;

        setMessageText("");
        setSelectedQuote(null);
        setSelectedAttachment(null);
        setSendError(null);
        textareaRef.current?.focus({preventScroll: true});

        // The provider and history must receive messages in submission order.
        const previousSend = sendQueuesRef.current.get(composerId);
        const onVerifying = () => setVerifyingConversations(current => new Set(current).add(composerId));
        const textSend = text
            ? onSendMessage(quote ? `Sobre “${quote}”\n\n${text}` : text, onVerifying, previousSend)
            : null;
        const send = (previousSend ?? Promise.resolve()).then(async () => {
            let unsentText = text;
            try {
                if (textSend) {
                    await textSend;
                    unsentText = "";
                }
                if (attachment) {
                    setUploadingConversations(current => new Set(current).add(composerId));
                    try {
                        await onSendAttachment(attachment, onVerifying);
                    } finally {
                        setUploadingConversations(current => {
                            const next = new Set(current);
                            next.delete(composerId);
                            return next;
                        });
                    }
                }
            } catch (error) {
                const failure = {
                    id: crypto.randomUUID(),
                    composerId,
                    text: unsentText,
                    quote: unsentText ? quote : null,
                    attachment,
                    verify: error instanceof InboxSendUncertainError ? error.verify : null,
                    error: error instanceof Error
                        ? error.message
                        : "Não foi possível enviar a mensagem.",
                };
                setFailedSends((current) => [...current, failure]);
            }
        }).finally(() => {
            setVerifyingConversations(current => {
                const next = new Set(current); next.delete(composerId); return next;
            });
            if (sendQueuesRef.current.get(composerId) !== send) return;
            sendQueuesRef.current.delete(composerId);
            setPendingConversations((current) => {
                const next = new Set(current);
                next.delete(composerId);
                return next;
            });
        });

        sendQueuesRef.current.set(composerId, send);
        if (!previousSend) {
            setPendingConversations((current) => new Set(current).add(composerId));
        }
    }

    return (
        <Card className="flex h-full min-h-0 min-w-full snap-start flex-col overflow-hidden p-0! md:min-w-0">
            <div
                className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-100 px-4 py-2.5">
                <div className="flex min-w-0 flex-auto items-center gap-2">
                    <button
                        type="button"
                        disabled={!canOpenClientProfile}
                        onClick={onOpenClientProfile}
                        title={canOpenClientProfile ? `Abrir perfil de ${headerName}` : undefined}
                        className={`flex min-w-0 items-center gap-2 text-left ${
                            canOpenClientProfile
                                ? "cursor-pointer transition-opacity hover:opacity-80"
                                : "cursor-default"
                        }`}
                    >
                        <span className="relative inline-flex w-9 shrink-0">
                            <InitialsAvatar name={headerName}/>
                            {headerChannel && <ChannelBadge channel={headerChannel} avatarOverlay />}
                        </span>

                        <div title={headerName} className="min-w-0 truncate text-base font-bold text-slate-950">
                            {headerName}
                        </div>
                    </button>

                    <div className="flex min-w-0 shrink-0 items-center gap-1.5">
                        <span
                            className={`whitespace-nowrap rounded-full px-2 py-1 text-xs font-bold ${
                                headerStatus === "closed"
                                    ? "bg-slate-100 text-slate-600"
                                    : "bg-green-soft text-green"
                            }`}
                        >
                            {headerStatus === "closed" ? "Fechada" : "Aberto"}
                        </span>

                        {headerTags.length > 0 && (
                            <span className="flex min-w-0 max-w-[120px] items-center gap-1" title={headerTags.map((tag) => tag.name).join(", ")}>
                                <Badge value="inbox-tag" label={headerTags[0].name} style={getInboxTagColor(headerTags[0].color).style} className="inline-block! min-w-0 truncate rounded-full! px-2! py-1! text-xs!" />
                                {headerTags.length > 1 && <Badge value="inbox-tag" label={`+${headerTags.length - 1}`} className="shrink-0 rounded-full! px-1.5! py-1! text-xs!" />}
                            </span>
                        )}
                    </div>
                </div>

                <div className="ml-auto flex shrink-0 items-center gap-2">
                    {(canSchedule || !headerConversation) && (
                        <button
                            type="button"
                            disabled={!canSchedule}
                            onClick={onSchedule}
                            title="Agendar"
                            aria-label="Agendar"
                            className="flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-brand px-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50 max-sm:w-9 max-sm:px-0"
                        >
                            <CalendarCheck size={15}/>
                            <span className="hidden sm:inline">Agendar</span>
                        </button>
                    )}
                    <div role="group" aria-label="Ações da conversa" className="flex shrink-0 items-center">
                    <InboxContactTagsDropdown
                        key={tagContactId ?? "no-contact"}
                        disabled={!tagContactId}
                        tags={tagCatalog}
                        assigned={headerTags}
                        loaded={tagCatalogLoaded}
                        error={tagCatalogError}
                        pendingIds={pendingTagIds}
                        onOpen={onOpenTags}
                        onToggle={onToggleTag}
                    />

                    <button
                        type="button"
                        disabled={!itemId}
                        title="Fixar conversa"
                        onClick={() => {
                            if (!itemId) return;
                            openFloatingConversation({type: itemType, id: itemId});
                        }}
                        className="flex h-8 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        <Pin size={16} className={"rotate-45 "}/>
                    </button>

                    {itemType === "thread" && (
                        <button
                            type="button"
                            disabled={!canFinalize || !itemId || isFinalizingConversation || isSending}
                            title="Transferir atendimento"
                            aria-label="Transferir atendimento"
                            onClick={onTransferConversation}
                            className="flex h-8 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            <ArrowLeftRight size={16}/>
                        </button>
                    )}

                    {itemType === "thread" && (
                        <button
                            type="button"
                            disabled={!canFinalize || !itemId || isFinalizingConversation || isSending}
                            title="Finalizar conversa"
                            onClick={() => void onFinalizeConversation()}
                            className="flex h-8 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition hover:bg-red-soft hover:text-red disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {isFinalizingConversation ? (
                                <LoaderCircle size={16} className="animate-spin"/>
                            ) : (
                                <Archive size={16}/>
                            )}
                        </button>
                    )}
                    </div>
                    <div className="ml-0.5 flex shrink-0 items-center border-l border-slate-200 pl-1">
                        <button
                            type="button"
                            title={customerPanelOpen ? "Ocultar painel do cliente" : "Mostrar painel do cliente"}
                            aria-label={customerPanelOpen ? "Ocultar painel do cliente" : "Mostrar painel do cliente"}
                            aria-expanded={customerPanelOpen}
                            aria-controls="inbox-customer-panel"
                            onClick={onToggleCustomerPanel}
                            className="flex h-8 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
                        >
                            {customerPanelOpen ? <PanelRightClose size={16}/> : <PanelRightOpen size={16}/>}
                        </button>
                    </div>
                </div>
            </div>

            {tagAssignmentError && <p role="alert" className="shrink-0 bg-red-soft px-4 py-2 text-xs text-red">{tagAssignmentError}</p>}
            <ChatMessageList
                key={`${itemType}:${itemId}`}
                className="min-h-0 flex-1 overflow-y-auto bg-slate-50/40 px-3 py-4"
                transferThreadId={conversation?.instagram_user_id ? conversation.thread_id : null}
                messages={displayMessages}
                isLoading={isLoading && !conversation}
                skeleton={<ChatMessagesSkeleton />}
                emptyMessage="Nenhuma mensagem nesta conversa."
                scrollbarClassName={scrollbarClass}
                onQuoteMessage={canQuote ? selectQuote : undefined}
                historyPagination={{
                    hasMore: Boolean(conversation && hasOlderConversations),
                    isLoading: isLoadingHistory,
                    failed: historyLoadFailed,
                    pageCount: historyPageCount,
                    onLoadMore: onLoadPreviousConversation,
                }}
            />

            <div className="shrink-0 border-t border-slate-100 p-2">
                {sendError ? (
                    <div className="mb-2 rounded-xl bg-red-soft px-3 py-2 text-xs font-semibold text-red">
                        {sendError}
                    </div>
                ) : null}

                {verifyingConversations.has(composerId) && (
                    <div role="status" className="mb-2 rounded-xl bg-orange-soft px-3 py-2 text-xs font-semibold text-orange">Verificando envio...</div>
                )}
                {failedSends.filter((failure) => failure.composerId === composerId).map((failure) => (
                    <div key={failure.id} role={failure.verify ? "status" : "alert"} className={`mb-2 rounded-xl px-3 py-2 text-xs font-semibold ${failure.verify ? "bg-orange-soft text-orange" : "bg-red-soft text-red"}`}>
                        <p>{failure.error}</p>
                        {(failure.text || failure.attachment) && (
                            <div className="mt-1 rounded-lg bg-slate-50 px-2 py-1 font-normal text-slate-600">
                                {failure.text && <p className="truncate">Rascunho: {failure.text}</p>}
                                {failure.attachment && <p className="truncate">Anexo: {failure.attachment.name}</p>}
                            </div>
                        )}
                        {failure.verify ? (
                            <button type="button" className="mt-1 cursor-pointer underline disabled:opacity-50" disabled={failure.checking} onClick={async () => {
                                const verify = failure.verify;
                                if (!verify) return;
                                setFailedSends(current => current.map(entry => entry.id === failure.id ? { ...entry, checking: true } : entry));
                                try {
                                    const result = await verify();
                                    await onConfirmSend(result);
                                    setFailedSends(current => failure.text && failure.attachment
                                        ? current.map(entry => entry.id === failure.id ? { ...entry, text: "", quote: null, verify: null, checking: false, error: "O anexo ainda não foi enviado." } : entry)
                                        : current.filter(entry => entry.id !== failure.id));
                                } catch (error) {
                                    setFailedSends(current => current.map(entry => entry.id === failure.id ? {
                                        ...entry, checking: false, verify: error instanceof InboxSendUncertainError ? error.verify : null,
                                        error: error instanceof Error ? error.message : "Não foi possível verificar o envio.",
                                    } : entry));
                                }
                            }}>{failure.checking ? "Verificando envio..." : "Verificar envio"}</button>
                        ) : <button
                            type="button"
                            disabled={hasDraft || !canReply}
                            className="mt-1 cursor-pointer underline disabled:cursor-not-allowed disabled:opacity-50"
                            onClick={() => {
                                setMessageText(failure.text);
                                setSelectedQuote(failure.quote ? { itemId, text: failure.quote } : null);
                                setSelectedAttachment(failure.attachment);
                                setFailedSends((current) => current.filter((entry) => entry.id !== failure.id));
                                textareaRef.current?.focus({preventScroll: true});
                            }}
                        >
                            Recuperar rascunho
                        </button>}
                    </div>
                ))}

                {quote ? (
                    <div className="mb-2 flex items-center gap-2 rounded-lg border-l-2 border-l-brand bg-slate-50 px-3 py-1">
                        <div className="min-w-0 flex-1 text-xs">
                            <div className="font-semibold text-slate-700">Citando mensagem</div>
                            <div title={quote} className="truncate text-slate-600">{quote}</div>
                        </div>
                        <button
                            type="button"
                            aria-label="Remover citação"
                            title="Remover citação"
                            onClick={() => {
                                setSelectedQuote(null);
                                textareaRef.current?.focus({ preventScroll: true });
                            }}
                            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
                        >
                            <X size={16} />
                        </button>
                    </div>
                ) : null}

                {selectedAttachment ? (
                    <div className="mb-2 flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                        <Paperclip size={16} className="shrink-0 text-slate-500" />
                        <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-slate-700">
                                {selectedAttachment.name}
                            </div>
                            <div className="text-xs text-slate-400">
                                {formatAttachmentSize(selectedAttachment.size)}
                            </div>
                        </div>
                        <button
                            type="button"
                            title="Remover anexo"
                            onClick={() => setSelectedAttachment(null)}
                            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-white hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            <X size={16} />
                        </button>
                    </div>
                ) : null}

                <div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                    <textarea
                        ref={textareaRef}
                        rows={1}
                        value={messageText}
                        disabled={!canReply}
                        onChange={(event) => {
                            setMessageText(event.target.value);
                            setSendError(null);
                            notifyTyping(event.target.value);
                        }}
                        onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                handleSubmit();
                            }
                        }}
                        placeholder={
                            conversation && !canReply
                                ? (conversation.channel === "Instagram" || conversation.channel === "Facebook" ? "Janela de 7 dias encerrada" : "Janela de 24h encerrada")
                                : quote
                                ? "Escreva uma resposta..."
                                : "Responder como atendente..."
                        }
                        className="max-h-28 min-h-[34px] min-w-0 flex-1 resize-none bg-transparent py-2 text-sm leading-relaxed outline-none placeholder:text-slate-400"
                    />

                    <div className="flex shrink-0 items-center gap-1 pb-1">
                        <div className="relative">
                            <button
                                type="button"
                                title="Emoji"
                                disabled={!canReply}
                                onClick={() => setEmojiPickerOpen((current) => !current)}
                                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-50 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                <Smile size={18}/>
                            </button>

                            {emojiPickerOpen ? (
                                <div className="absolute bottom-11 right-0 z-30 w-[272px] rounded-2xl border border-slate-200 bg-white p-3 shadow-xl">
                                    <div className="mb-2 flex items-center justify-between px-1">
                                        <span className="text-xs font-bold text-slate-500">
                                            Emojis
                                        </span>
                                        <button
                                            type="button"
                                            title="Fechar emojis"
                                            onClick={() => setEmojiPickerOpen(false)}
                                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                                        >
                                            <X size={15}/>
                                        </button>
                                    </div>

                                    <div className="grid grid-cols-8 gap-1">
                                        {COMMON_EMOJIS.map((emoji) => (
                                            <button
                                                key={emoji}
                                                type="button"
                                                onClick={() => insertEmoji(emoji)}
                                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-lg transition hover:bg-slate-100"
                                            >
                                                {emoji}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ) : null}
                        </div>

                        <button
                            type="button"
                            title="Template"
                            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-50 hover:text-slate-700"
                        >
                            <FileText size={18}/>
                        </button>

                        <input
                            ref={fileInputRef}
                            type="file"
                            accept={ATTACHMENT_ACCEPT}
                            className="hidden"
                            onChange={(event) => {
                                selectAttachment(event.target.files?.[0] ?? null);
                                event.currentTarget.value = "";
                            }}
                        />
                        <button
                            type="button"
                            title="Anexo"
                            disabled={!canReply}
                            onClick={() => {
                                fileInputRef.current?.click();
                            }}
                            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-50 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            <Paperclip size={18}/>
                        </button>

                        <button
                            type="button"
                            title="Enviar"
                            disabled={!canSend}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={handleSubmit}
                            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg bg-brand text-white shadow-sm transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {uploadingConversations.has(composerId) && !hasDraft ? (
                                <LoaderCircle size={17} className="animate-spin" />
                            ) : (
                                <Send size={17}/>
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </Card>
    );
}

function CustomerPanel({
                           conversation,
                           headerConversation,
                           clientId,
                           onMoveStage,
                           onAddNote,
                           onClose,
                           canOpenClientProfile,
                       onOpenClientProfile,
                       }: {
    conversation: Conversation | null;
    headerConversation: InboxThreadListItem | null;
    clientId: string | null;
    onMoveStage: (direction: "previous" | "next") => Promise<void>;
    onAddNote: (text: string) => Promise<void>;
    onClose: () => void;
    canOpenClientProfile: boolean;
    onOpenClientProfile: () => void;
}) {
    const [noteText, setNoteText] = useState("");
    const [isSavingNote, setIsSavingNote] = useState(false);

    const headerName = headerConversation?.name ?? "Carregando cliente";
    const headerChannel = headerConversation?.channel;

    async function handleAddNote() {
        const text = noteText.trim();

        if (!conversation || !text || isSavingNote) return;

        setIsSavingNote(true);

        try {
            setNoteText("");
            await onAddNote(text);
        } finally {
            setIsSavingNote(false);
        }
    }

    return (
        <aside
            className={`h-full min-h-0 min-w-0 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${scrollbarClass}`}
        >
            <div className="mb-4 flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-slate-950">
                    {headerChannel === "Instagram"
                        ? "Usuário do Instagram"
                        : "Cliente"}
                </h2>
                <button type="button" onClick={onClose} title="Ocultar painel do cliente" aria-label="Ocultar painel do cliente" className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 lg:hidden">
                    <X size={18}/>
                </button>
            </div>

            <button
                type="button"
                onClick={onOpenClientProfile}
                disabled={!canOpenClientProfile}
                title={canOpenClientProfile ? `Abrir perfil de ${headerName}` : undefined}
                className={`mb-5 flex w-full items-center justify-between px-1 py-2 text-left ${
                    canOpenClientProfile
                        ? "cursor-pointer transition-opacity hover:opacity-80"
                        : "cursor-default"
                }`}>
                <div className="flex min-w-0 items-center gap-2">
                    <span className="relative inline-flex w-9 shrink-0">
                        <InitialsAvatar name={headerName}/>
                        {headerChannel && <ChannelBadge channel={headerChannel} avatarOverlay />}
                    </span>

                    <div className="min-w-0">
                        <div
                            title={headerName}
                            className="truncate text-sm font-bold text-slate-950"
                        >
                            {headerName}
                        </div>

                        {headerConversation ? (
                            <>
                                <div className="mt-1 text-sm text-slate-500">
                                    {headerChannel === "Instagram"
                                        ? headerConversation.instagram_username
                                            ? `@${headerConversation.instagram_username.replace(/^@+/, "")}`
                                            : "Instagram"
                                        : headerConversation.phone ?? "Sem telefone"}
                                </div>

                                <div className="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-slate-500">
                                    <MapPin size={13} className="shrink-0"/>
                                    <span className="truncate">{headerConversation.unit_name ?? "Sem unidade"}</span>
                                </div>
                            </>
                        ) : (
                            <>
                                <Skeleton className="mt-2 h-4 w-36 rounded-lg" />
                                <Skeleton className="mt-2 h-4 w-28 rounded-lg" />
                            </>
                        )}

                    </div>
                </div>

                {canOpenClientProfile ? (
                    <ChevronRight
                        size={18}
                        className="shrink-0 text-slate-400"
                    />
                ) : null}
            </button>

            {conversation ? (
                <>
                    {clientId ? (
                        <>
                    <PanelBlock>
                        <div className="group/funnel relative px-1 py-2">
                            <div
                                className="pointer-events-none absolute right-3 top-3 z-30 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover/funnel:pointer-events-auto group-hover/funnel:opacity-100">
                                <button
                                    type="button"
                                    title="Retroceder"
                                    onClick={() => onMoveStage("previous")}
                                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 shadow-md transition-colors hover:bg-slate-50 hover:text-slate-900"
                                >
                                    <ChevronLeft size={16}/>
                                </button>

                                <button
                                    type="button"
                                    title="Avançar"
                                    onClick={() => onMoveStage("next")}
                                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 shadow-md transition-colors hover:bg-slate-50 hover:text-slate-900"
                                >
                                    <ChevronRight size={16}/>
                                </button>
                            </div>

                            <div className="flex min-w-0 items-center gap-3">
                                <div
                                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                                    <Funnel size={18}/>
                                </div>

                                <div className="min-w-0 flex-1">
                                    <div
                                        title={conversation.funnel}
                                        className="text-sm font-bold text-slate-950"
                                    >
                                        {conversation.funnel}
                                    </div>

                                    <div
                                        title={conversation.funnelStage}
                                        className="mt-1 text-sm text-slate-500"
                                    >
                                        {conversation.funnelStage}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </PanelBlock>

                    <PanelBlock title="Notas internas">
                        <div className="rounded-2xl border border-slate-200 p-4">
                            {conversation.notes.length > 0 ? (
                                <div className="space-y-3">
                                    {conversation.notes.map((note) => (
                                        <div key={note.id} className="flex gap-3">
                                            <div
                                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-purple-soft text-xs font-bold text-purple">
                                                {getInitials(note.author)}
                                            </div>

                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center justify-between gap-3">
                                                    <div
                                                        title={note.author}
                                                        className="truncate text-xs font-bold text-slate-800"
                                                    >
                                                        {note.author}
                                                    </div>

                                                    <div className="shrink-0 text-xs text-slate-400">
                                                        {note.time}
                                                    </div>
                                                </div>

                                                <p className="mt-1 text-sm leading-relaxed text-slate-500">
                                                    {note.text}
                                                </p>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="text-sm text-slate-400">
                                    Nenhuma nota interna.
                                </p>
                            )}

                            <div className="mt-4 flex gap-2">
                                <input
                                    value={noteText}
                                    onChange={(event) => setNoteText(event.target.value)}
                                    onKeyDown={(event) => {
                                        if (event.key === "Enter") {
                                            event.preventDefault();
                                            handleAddNote();
                                        }
                                    }}
                                    placeholder="Adicionar nota..."
                                    className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 px-3 text-sm outline-none placeholder:text-slate-400"
                                />

                                <button
                                    type="button"
                                    disabled={isSavingNote || !noteText.trim()}
                                    onClick={handleAddNote}
                                    className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-slate-50 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    {isSavingNote ? (
                                        <LoaderCircle size={16} className="animate-spin"/>
                                    ) : (
                                        <Send size={16}/>
                                    )}
                                </button>
                            </div>
                        </div>
                    </PanelBlock>

                    <PanelBlock title="Dados CRM">
                        <div className="space-y-3 rounded-2xl border border-slate-200 p-4 text-sm">
                            <CrmDataRow icon={<Bot size={16}/>} label="Origem:" value={conversation.origin}/>
                            <CrmDataRow icon={<Filter size={16}/>} label="Campanha:" value={conversation.campaign}/>
                            <CrmDataRow icon={<Clock size={16}/>} label="Último contato:" value={conversation.lastContact}/>
                            <CrmDataRow icon={<UserRound size={16}/>} label="Último responsável:" value={conversation.responsible}/>
                        </div>
                    </PanelBlock>
                        </>
                    ) : null}
                </>
            ) : (
                <CustomerPanelBodySkeleton />
            )}
        </aside>
    );
}

function InboxAccessState({
                              title,
                              description,
                              actionLabel,
                              onAction,
                              disabled,
                          }: {
    title: string;
    description: string;
    actionLabel?: string;
    onAction?: () => void;
    disabled?: boolean;
}) {
    return (
        <div className="col-span-full flex h-full items-center justify-center">
            <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
                <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                    <MessagesSquare size={24}/>
                </div>

                <h1 className="text-xl font-bold text-slate-950">
                    {title}
                </h1>

                <p className="mt-2 text-sm leading-relaxed text-slate-500">
                    {description}
                </p>

                {actionLabel && onAction && (
                    <button
                        type="button"
                        disabled={disabled}
                        onClick={onAction}
                        className="mt-6 h-11 rounded-xl cursor-pointer bg-brand px-5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        {actionLabel}
                    </button>
                )}
            </div>
        </div>
    );
}

function ConversationListSkeleton() {
    return (
        <section data-inbox-list-column className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
            <div className="mb-4 flex shrink-0 items-center justify-between gap-2">
                <Skeleton className="h-9 w-28 rounded-lg" />
                <Skeleton className="h-11 w-[126px] rounded-xl" />
            </div>

            <div className="mb-4 flex shrink-0 gap-3">
                <Skeleton className="h-11 min-w-0 flex-1 rounded-xl" />
                <Skeleton className="h-11 w-11 rounded-xl" />
            </div>

            <ConversationItemsSkeleton />
        </section>
    );
}

function ConversationItemsSkeleton() {
    return (
        <div className={`min-h-0 flex-1 space-y-2 overflow-hidden pr-1 ${scrollbarClass}`}>
            {Array.from({length: 8}).map((_, index) => (
                <div
                    key={index}
                    className="grid w-full grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-0 rounded-2xl border border-slate-200 bg-white px-3 py-2.5"
                >
                    <Skeleton className="h-9 w-9 rounded-full" />

                    <div className="col-span-2 min-w-0">
                        <div className="flex h-5 items-center justify-between gap-2">
                            <Skeleton className="h-4 w-32 max-w-full rounded-lg" />
                            <Skeleton className="h-3 w-8 shrink-0 rounded-lg" />
                        </div>
                        <div className="mt-0.5 flex h-5 items-center gap-2">
                            <Skeleton className="h-3.5 min-w-0 flex-1 rounded-lg" />
                            <Skeleton className="h-5 w-5 shrink-0 rounded-full" />
                        </div>
                    </div>
                </div>
            ))}
        </div>
    );
}

function getAttachmentMimeType(file: File) {
    if (file.type) return file.type.toLowerCase();

    const extension = file.name.split(".").pop()?.toLowerCase();
    const mimeByExtension: Record<string, string> = {
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        png: "image/png",
        webp: "image/webp",
        gif: "image/gif",
        mp4: "video/mp4",
        "3gp": "video/3gpp",
        aac: "audio/aac",
        amr: "audio/amr",
        mp3: "audio/mpeg",
        m4a: "audio/mp4",
        ogg: "audio/ogg",
        pdf: "application/pdf",
        doc: "application/msword",
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        xls: "application/vnd.ms-excel",
        xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ppt: "application/vnd.ms-powerpoint",
        pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        txt: "text/plain",
        csv: "text/csv",
    };

    return extension ? mimeByExtension[extension] ?? "" : "";
}

function validateAttachmentFile(file: File, mimeType: string) {
    if (!mimeType || !SUPPORTED_ATTACHMENT_MIME_TYPES.has(mimeType)) {
        return "Este tipo de arquivo não é compatível com este canal.";
    }

    if (file.size <= 0) return "O anexo está vazio.";
    if (file.size > MAX_ATTACHMENT_BYTES) {
        return "O anexo deve ter no máximo 16 MB.";
    }

    return null;
}

function formatAttachmentSize(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ChatPanelSkeleton() {
    return (
        <Card className="flex h-full min-h-0 min-w-full snap-start flex-col overflow-hidden p-0! md:min-w-0">
            <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-100 px-4 py-2.5">
                <div className="flex min-w-[110px] flex-1 items-center gap-2">
                    <Skeleton className="h-9 w-9 shrink-0 rounded-full" />

                    <div className="min-w-0">
                        <Skeleton className="h-5 w-40 max-w-full rounded-lg" />
                    </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                    <Skeleton className="h-6 w-14 rounded-full" />
                    <Skeleton className="h-6 w-10 rounded-full" />
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-2">
                    <Skeleton className="h-8 w-20 rounded-lg max-sm:w-9" />
                    {Array.from({length: 5}, (_, index) => (
                        <Skeleton key={index} className="h-8 w-9 rounded-lg" />
                    ))}
                </div>
            </div>

            <div className="min-h-0 flex-1 space-y-6 overflow-hidden bg-slate-50/40 px-3 py-4">
                <div className="flex items-center justify-center gap-4">
                    <Skeleton className="h-px w-44 rounded-lg" />
                    <Skeleton className="h-6 w-16 rounded-lg" />
                    <Skeleton className="h-px w-44 rounded-lg" />
                </div>

                <div className="space-y-6">
                    <Skeleton className="h-20 w-[min(72%,520px)] rounded-2xl" />
                    <Skeleton className="ml-auto h-24 w-[min(72%,520px)] rounded-2xl" />
                    <Skeleton className="h-16 w-[min(62%,460px)] rounded-2xl" />
                    <Skeleton className="ml-auto h-20 w-[min(68%,500px)] rounded-2xl" />
                </div>
            </div>

            <div className="shrink-0 border-t border-slate-100 p-2">
                <div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                    <Skeleton className="h-10 min-w-0 flex-1 rounded-lg" />

                    <div className="flex shrink-0 items-center gap-1 pb-1">
                        <Skeleton className="h-9 w-9 rounded-lg" />
                        <Skeleton className="h-9 w-9 rounded-lg" />
                        <Skeleton className="h-9 w-9 rounded-lg" />
                        <Skeleton className="h-9 w-9 rounded-lg" />
                    </div>
                </div>
            </div>
        </Card>
    );
}

function ChatMessagesSkeleton() {
    return (
        <div className="space-y-6">
            <Skeleton className="h-20 w-[min(72%,520px)] rounded-2xl" />
            <Skeleton className="ml-auto h-24 w-[min(72%,520px)] rounded-2xl" />
            <Skeleton className="h-16 w-[min(62%,460px)] rounded-2xl" />
            <Skeleton className="ml-auto h-20 w-[min(68%,500px)] rounded-2xl" />
        </div>
    );
}

function CustomerPanelSkeleton() {
    return (
        <aside
            className={`h-full min-h-0 min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${scrollbarClass}`}
        >
            <Skeleton className="mb-4 h-6 w-20 rounded-lg" />

            <div className="mb-5 flex w-full items-center justify-between rounded-2xl border border-slate-200 p-4">
                <div className="flex min-w-0 items-center gap-4">
                    <Skeleton className="h-11 w-11 rounded-full" />

                    <div className="min-w-0">
                        <Skeleton className="h-4 w-32 rounded-lg" />
                        <Skeleton className="mt-2 h-4 w-36 rounded-lg" />
                        <Skeleton className="mt-2 h-4 w-28 rounded-lg" />
                        <Skeleton className="mt-3 h-6 w-24 rounded-lg" />
                    </div>
                </div>

                <Skeleton className="h-5 w-5 rounded-lg" />
            </div>

            <CustomerPanelBodySkeleton />
        </aside>
    );
}

function CustomerPanelBodySkeleton() {
    return (
        <>
            <div className="mb-4 rounded-2xl border border-slate-200 p-4">
                <div className="flex min-w-0 items-center gap-3">
                    <Skeleton className="h-11 w-11 rounded-full" />

                    <div className="min-w-0 flex-1">
                        <Skeleton className="h-4 w-28 rounded-lg" />
                        <Skeleton className="mt-2 h-4 w-40 rounded-lg" />
                    </div>
                </div>
            </div>

            <div className="mb-4">
                <Skeleton className="mb-2.5 h-5 w-32 rounded-lg" />

                <div className="rounded-2xl border border-slate-200 p-4">
                    <div className="space-y-3">
                        <div className="flex gap-3">
                            <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
                            <div className="min-w-0 flex-1">
                                <Skeleton className="h-3 w-32 rounded-lg" />
                                <Skeleton className="mt-2 h-4 w-full rounded-lg" />
                                <Skeleton className="mt-1 h-4 w-2/3 rounded-lg" />
                            </div>
                        </div>
                    </div>

                    <div className="mt-4 flex gap-2">
                        <Skeleton className="h-10 min-w-0 flex-1 rounded-xl" />
                        <Skeleton className="h-10 w-10 rounded-xl" />
                    </div>
                </div>
            </div>

            <div>
                <Skeleton className="mb-2.5 h-5 w-24 rounded-lg" />

                <div className="space-y-3 rounded-2xl border border-slate-200 p-4">
                    <Skeleton className="h-4 w-full rounded-lg" />
                    <Skeleton className="h-4 w-11/12 rounded-lg" />
                    <Skeleton className="h-4 w-10/12 rounded-lg" />
                    <Skeleton className="h-4 w-full rounded-lg" />
                </div>
            </div>
        </>
    );
}

function ChannelBadge({
                          channel,
                          avatarOverlay = false,
                      }: {
    channel: InboxChannel;
    avatarOverlay?: boolean;
}) {
    const className =
        channel === "WhatsApp"
            ? "bg-green-soft text-green"
            : channel === "Instagram"
                ? "bg-pink-soft text-pink"
                : "bg-blue-soft text-blue";

    return (
        <span
            className={`inline-flex items-center ${className} ${
                avatarOverlay
                    ? "pointer-events-none absolute -right-1 -bottom-1 size-5 justify-center rounded-full"
                    : "gap-1.5 rounded-lg px-2 py-1 text-xs font-bold"
            }`}
        >
            <ChannelIcon channel={channel} avatarOverlay={avatarOverlay}/>
            {avatarOverlay && (
                <span className="sr-only">{channel === "Facebook" ? "Messenger" : channel}</span>
            )}
        </span>
    );
}

function ChannelIcon({channel, avatarOverlay}: { channel: InboxChannel; avatarOverlay: boolean }) {
    if (channel === "WhatsApp") {
        return <FaWhatsapp size={14}/>;
    }

    if (channel === "Instagram") {
        return <FaInstagram size={14}/>;
    }

    return <FaFacebookF size={avatarOverlay ? 10 : 13}/>;
}

function PanelBlock({
                        title,
                        children,
                    }: {
    title?: string | null;
    children: React.ReactNode;
}) {
    return (
        <div className="mb-6">
            {title && (
                <h3 className="mb-2.5 text-base font-bold text-slate-950">{title}</h3>
            )}

            {children}
        </div>
    );
}

function CrmDataRow({
                        icon,
                        label,
                        value,
                    }: {
    icon: React.ReactNode;
    label: string;
    value: string | null;
}) {
    return (
        <div className="grid grid-cols-[22px_1fr_1.25fr] items-center gap-2">
            <div className="text-slate-400">{icon}</div>
            <div className="text-slate-500">{label}</div>
            <div title={value ?? "-"} className="truncate font-bold text-slate-700">
                {value ?? "-"}
            </div>
        </div>
    );
}

function mapPersistedSentMessage(
    message: InboxSendResult["message"],
): InboxMessage | null {
    if (!message?.id) return null;

    const sentAt = message.sent_at ?? new Date().toISOString();
    const senderType =
        message.sender_type === "client" ||
        message.sender_type === "bot" ||
        message.sender_type === "system"
            ? message.sender_type
            : "attendant";

    return {
        id: message.id,
        external_id: message.external_id,
        external_contact_id: message.external_contact_id,
        from: senderType === "client" ? "client" : "attendant",
        sender_type: senderType,
        sender_name: message.sender_name ?? null,
        text: message.text ?? "",
        time: new Intl.DateTimeFormat("pt-BR", {
            hour: "2-digit",
            minute: "2-digit",
        }).format(new Date(sentAt)),
        sent_at: sentAt,
        sequence_index: message.sequence_index ?? null,
    };
}

function getMessagePreview(text: string) {
    const legacyAttachmentMarker = "\n::engravida-attachment::";
    const markerIndex = text.indexOf(legacyAttachmentMarker);
    const withoutLegacyMetadata =
        markerIndex >= 0 ? text.slice(0, markerIndex) : text;

    return withoutLegacyMetadata
        .replace(/[\u{E0020}-\u{E007F}]/gu, "")
        .trim();
}

function getInitials(name: string) {
    const words = name.trim().split(/\s+/);

    return words
        .slice(0, 2)
        .map((word) => word[0]?.toUpperCase())
        .join("");
}

// app/mensagem-ativa/page.tsx
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
    Bar,
    BarChart,
    CartesianGrid,
    ComposedChart,
    Line,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from "recharts";
import {
    Check,
    ChartNoAxesCombined,
    ChevronDown,
    Clock3,
    FileText,
    FileUp,
    Info,
    LoaderCircle,
    MessageSquareText,
    Minus,
    Send,
    Users,
    X,
} from "lucide-react";

import {
    AdvancedFilterButton,
    Badge,
    CalendarButton,
    DataTable,
    DropdownSelect,
    HoverBadgeList,
    InfoTooltip,
    Modal,
    Pagination,
    SearchFilter,
    SidePanel,
    Skeleton,
    type DataTableColumn,
    type DateRange,
} from "@/components";
import { openClientProfile } from "@/components/clientes/PermanentClientProfilePanel";
import { InitialsAvatar } from "@/components/conversations/InitialsAvatar";
import { openFloatingConversation } from "@/components/conversations/FloatingConversationPanel";
import { CadencedDeliveryToggle } from "@/components/active-messages/CadencedDeliveryToggle";
import {
    SpreadsheetImportModal,
    type SpreadsheetImportSendPayload,
    type SpreadsheetImportClient,
} from "@/components/active-messages/SpreadsheetImportModal";
import { useDashboardDateFilter } from "@/components/dashboard/DashboardHeader";
import ButtonGroup from "@/components/ui/ButtonGroup";
import {
    TemplatesUsedCard as SharedTemplatesUsedCard,
    VolumeResultsCard as SharedVolumeResultsCard,
    CadencedMessagesCard as SharedCadencedMessagesCard,
    ResgateLeadsCard as SharedResgateLeadsCard,
    HistoryTable as SharedHistoryTable,
} from "@/components/personal-dashboard/ExactMensagemAtivaDashboardGraphs";

import {
    DEFAULT_CALENDAR_PRESETS,
    applyCalendarDateParams,
} from "@/components/ui/CalendarButton";
import type { ActiveMessageTemplate } from "@/lib/active-messages/templates";
import type {
    ActiveMessageClient,
    ActiveMessageFunnelStage,
    ActiveMessageSendHistory,
    ActiveMessageSendResponse,
    ActiveMessageTemplateSender,
    ActiveMessageTemplateSenderOption,
    ActiveMessagesPageResponse,
} from "@/types/activeMessages";

const CLIENTS_PER_PAGE = 10;
const HISTORY_PER_PAGE = 10;
const MAX_CLIENTS_PER_SEND = 500;

type ClientRow = {
    client: ActiveMessageClient;
    stage: ActiveMessageFunnelStage | null;
};

type SendFeedback = {
    tone: "success" | "warning" | "error";
    title: string;
    description: string;
};

type DynamicTemplateField = {
    key: string;
    field_id: string;
    label: string;
    placeholder?: string;
    default_value?: string;
    required?: boolean;
};

type SpreadsheetImportClientsResponse = {
    ok: boolean;
    requested_count: number;
    created_count: number;
    existing_count: number;
    client_ids: string[];
};

type ActiveMessageAnalyticsHistoryItem = {
    id: string;
    template_id: string;
    template_name: string;
    sent_count: number;
    response_count: number;
    schedule_count: number;
    created_at: string;
    automation: string | null;
    cadence_id: string | null;
    cadence_label: string | null;
};

type ActiveMessageAnalyticsResponse = {
    history: ActiveMessageAnalyticsHistoryItem[];
    landing_page_history?: ActiveMessageAnalyticsHistoryItem[];
    landing_page_error?: string;
};

type ActiveMessageCadenceResponse = {
    ok: boolean;
    cadence_id: string;
    status: "scheduled";
    requested_count: number;
    messages_per_day: number;
};

type ActiveMessageDeliveryMode = "immediate" | "cadenced";

type RecipientFilters = {
    search?: string;
    stages?: string[];
    tunnels?: string[];
    origins?: string[];
    closing_tags?: string[];
    windows?: string[];
    active_sends?: string[];
    date_start?: string | null;
    date_end?: string | null;
    requested_id?: string;
    requested_phone?: string;
};

type RecipientPageData = Omit<ActiveMessagesPageResponse, "history"> & {
    total: number;
    selectable_count: number;
    page: number;
    selected_ids: string[];
    filter_options: { tunnels: string[]; origins: string[]; closing_tags: string[] } | null;
    requested_client: ActiveMessageClient | null;
};

type RecipientQuery = {
    mode?: "page" | "selection" | "intersection" | "import";
    page?: number;
    filters?: RecipientFilters;
    include_options?: boolean;
    selected_ids?: string[];
};

async function requestRecipients<T>(query: RecipientQuery, signal?: AbortSignal): Promise<T> {
    const response = await fetch("/api/mensagem-ativa", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(query),
        signal,
    });
    const json = await response.json();
    if (!response.ok) throw new Error(json.error ?? "Não foi possível carregar os destinatários");
    return json as T;
}

async function loadRecipientCollection<T>(
    mode: "selection" | "import",
    filters: RecipientFilters,
    key: "selection" | "clients",
    pageSize: number,
    signal?: AbortSignal,
): Promise<T[]> {
    type Result = { total: number } & Partial<Record<typeof key, T[]>>;
    const first = await requestRecipients<Result>({ mode, filters, page: 1 }, signal);
    const items = [...(first[key] ?? [])];
    const pages = Math.ceil(first.total / pageSize);
    for (let start = 2; start <= pages; start += 4) {
        const batch = await Promise.all(Array.from(
            { length: Math.min(4, pages - start + 1) },
            (_, index) => requestRecipients<Result>({ mode, filters, page: start + index }, signal),
        ));
        for (const result of batch) {
            if (result.total !== first.total) throw new Error("A lista de clientes mudou. Tente novamente.");
            items.push(...(result[key] ?? []));
        }
    }
    if (items.length !== first.total) throw new Error("A lista de clientes mudou. Tente novamente.");
    return items;
}

export default function MensagemAtivaPage() {
    const [data, setData] = useState<RecipientPageData | null>(null);
    const [loadedKey, setLoadedKey] = useState("");
    const [refreshVersion, setRefreshVersion] = useState(0);
    const [history, setHistory] = useState<ActiveMessageSendHistory[]>([]);
    const [historyLoading, setHistoryLoading] = useState(true);
    const [historyError, setHistoryError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [templateId, setTemplateId] = useState("");
    const [templateSender, setTemplateSender] =
        useState<ActiveMessageTemplateSender>("secondary");
    const [dynamicValuesByTemplate, setDynamicValuesByTemplate] = useState<
        Record<string, Record<string, string>>
    >({});
    const [selectedClientIds, setSelectedClientIds] = useState<Map<string, boolean>>(
        () => new Map(),
    );
    const [selectedMatchingIds, setSelectedMatchingIds] = useState<Set<string>>(() => new Set());
    const [selectionLoading, setSelectionLoading] = useState(false);
    const selectionAbortRef = useRef<AbortController | null>(null);
    const selectionRef = useRef(selectedClientIds);
    const metadataLoadedRef = useRef(false);

    const [search, setSearch] = useState("");
    const [stageValues, setStageValues] = useState<string[]>([]);
    const [tunnelValues, setTunnelValues] = useState<string[]>([]);
    const [originValues, setOriginValues] = useState<string[]>([]);
    const [closingTagValues, setClosingTagValues] = useState<string[]>([]);
    const [lastClientMessageRange, setLastClientMessageRange] =
        useState<DateRange>({
            start: null,
            end: null,
        });
    const [windowValues, setWindowValues] = useState<string[]>([]);
    const [activeSendValues, setActiveSendValues] = useState<string[]>([]);
    const [currentPage, setCurrentPage] = useState(1);

    const [confirmationOpen, setConfirmationOpen] = useState(false);
    const [spreadsheetImportOpen, setSpreadsheetImportOpen] = useState(false);
    const [spreadsheetPreparing, setSpreadsheetPreparing] = useState(false);
    const [sending, setSending] = useState(false);
    const [feedback, setFeedback] = useState<SendFeedback | null>(null);
    const deepLinkAppliedRef = useRef(false);

    function resetPageAndSet<T>(setter: (value: T) => void) {
        return (value: T) => {
            setCurrentPage(1);
            setter(value);
        };
    }

    const filters = useMemo<RecipientFilters>(() => ({
        search: normalize(search),
        stages: stageValues,
        tunnels: tunnelValues,
        origins: originValues,
        closing_tags: closingTagValues,
        windows: windowValues,
        active_sends: activeSendValues,
        date_start: lastClientMessageRange.start,
        date_end: lastClientMessageRange.end,
    }), [search, stageValues, tunnelValues, originValues, closingTagValues, windowValues, activeSendValues, lastClientMessageRange]);
    const queryKey = JSON.stringify([filters, currentPage, refreshVersion]);
    const recipientLoading = loadedKey !== queryKey;
    const recipientsReady = !recipientLoading && !loadError && !selectionLoading;

    useEffect(() => {
        selectionRef.current = selectedClientIds;
    }, [selectedClientIds]);

    useEffect(() => {
        const controller = new AbortController();
        const signal = controller.signal;
        async function loadPage() {
            setLoadError(null);
            try {
                const selectedIds = [...selectionRef.current.keys()];
                const params = new URLSearchParams(window.location.search);
                const requestedPhone = !deepLinkAppliedRef.current ? params.get("phone")?.trim() ?? "" : "";
                const requestedId = !deepLinkAppliedRef.current ? params.get("client_id")?.trim() ?? "" : "";
                const nextData = await requestRecipients<RecipientPageData>({
                    filters: { ...filters, requested_id: requestedId, requested_phone: normalizePhone(requestedPhone) },
                    page: currentPage,
                    include_options: !metadataLoadedRef.current,
                    selected_ids: selectedIds.slice(0, 10000),
                }, signal);
                const matching = [...nextData.selected_ids];
                for (let offset = 10000; offset < selectedIds.length; offset += 10000) {
                    const extra = await requestRecipients<{ selected_ids: string[] }>({
                        mode: "intersection", filters, selected_ids: selectedIds.slice(offset, offset + 10000),
                    }, signal);
                    matching.push(...extra.selected_ids);
                }
                if (signal.aborted) return;
                if (nextData.filter_options) metadataLoadedRef.current = true;
                setData((current) => ({
                    ...nextData,
                    templates: nextData.templates ?? current?.templates ?? [],
                    template_senders: nextData.template_senders ?? current?.template_senders ?? [],
                    stages: nextData.stages ?? current?.stages ?? [],
                    filter_options: nextData.filter_options ?? current?.filter_options ?? null,
                }));
                setSelectedMatchingIds(new Set(matching.filter((id) => selectionRef.current.has(id))));
                if (nextData.templates) {
                    setTemplateId((current) => current && nextData.templates.some((item) => item.id === current)
                        ? current : nextData.templates[0]?.id ?? "");
                    setTemplateSender((current) => nextData.template_senders.some((option) => option.value === current)
                        ? current : nextData.template_senders[0]?.value ?? "secondary");
                }
                setLoadedKey(queryKey);
                if (!deepLinkAppliedRef.current) {
                    deepLinkAppliedRef.current = true;
                    const requestedClient = nextData.requested_client;
                    const phoneForSearch = requestedPhone || requestedClient?.phone?.trim() || "";
                    if (phoneForSearch) setSearch(phoneForSearch);
                    if (requestedClient?.phone?.trim()) {
                        setSelectedClientIds(new Map([[requestedClient.id, requestedClient.whatsapp_window_open]]));
                    }
                }
            } catch (error) {
                if (signal.aborted) return;
                console.error("[mensagem-ativa] failed to load", error);
                setLoadError(error instanceof Error ? error.message : "Não foi possível carregar a Mensagem Ativa");
                setLoadedKey(queryKey);
            } finally {
                if (!signal.aborted) setLoading(false);
            }
        }
        const timer = setTimeout(() => void loadPage(), metadataLoadedRef.current ? 120 : 0);
        return () => {
            clearTimeout(timer);
            controller.abort();
            selectionAbortRef.current?.abort();
        };
    }, [filters, currentPage, queryKey]);

    useEffect(() => {
        const controller = new AbortController();
        async function loadHistory() {
            setHistoryLoading(true);
            setHistoryError(null);
            try {
                const response = await fetch("/api/mensagem-ativa?scope=history", {
                    credentials: "include", cache: "no-store", signal: controller.signal,
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error ?? "Não foi possível carregar o histórico de envios");
                if (!controller.signal.aborted) setHistory(result.history);
            } catch (error) {
                if (!controller.signal.aborted) setHistoryError(error instanceof Error ? error.message : "Não foi possível carregar o histórico de envios");
            } finally {
                if (!controller.signal.aborted) setHistoryLoading(false);
            }
        }
        void loadHistory();
        return () => controller.abort();
    }, [refreshVersion]);

    const stageById = useMemo(
        () =>
            new Map(
                (data?.stages ?? []).map((stage) => [stage.id, stage]),
            ),
        [data?.stages],
    );

    const selectedTemplate = useMemo(
        () =>
            data?.templates.find(
                (template) => template.id === templateId,
            ) ?? null,
        [data?.templates, templateId],
    );

    const dynamicFields = useMemo(
        () => getTemplateDynamicFields(selectedTemplate),
        [selectedTemplate],
    );

    const dynamicValues = templateId
        ? dynamicValuesByTemplate[templateId] ?? {}
        : {};

    const templateFieldsComplete = dynamicFields.every((field) =>
        field.required
            ? Boolean(
                  dynamicValues[field.field_id]?.trim() ||
                      field.default_value?.trim(),
              )
            : true,
    );

    const tunnelOptions = useMemo(() => [...(data?.filter_options?.tunnels ?? [])]
        .sort((first, second) => first.localeCompare(second, "pt-BR"))
        .map((value) => ({ label: value, value })), [data?.filter_options]);
    const originOptions = useMemo(() => [...(data?.filter_options?.origins ?? [])]
        .sort((first, second) => first.localeCompare(second, "pt-BR"))
        .map((value) => ({ label: value === "__NULL__" ? "Sem origem" : value, value })), [data?.filter_options]);
    const closingTagOptions = useMemo(() => [...(data?.filter_options?.closing_tags ?? [])]
        .sort((first, second) => first.localeCompare(second, "pt-BR"))
        .map((value) => ({ label: value, value })), [data?.filter_options]);

    const stageFilterSections = useMemo(() => {
        const groups = new Map<
            string,
            {
                funnelId: string;
                funnelName: string;
                stages: ActiveMessageFunnelStage[];
            }
        >();

        for (const stage of data?.stages ?? []) {
            const funnelId = stage.funnel_id || "without-funnel";
            const current = groups.get(funnelId) ?? {
                funnelId,
                funnelName: stage.funnel_name?.trim() || "Sem funil",
                stages: [],
            };

            current.stages.push(stage);
            groups.set(funnelId, current);
        }

        return [...groups.values()]
            .sort((first, second) =>
                first.funnelName.localeCompare(
                    second.funnelName,
                    "pt-BR",
                ),
            )
            .map((group) => {
                const stageIds = new Set(
                    group.stages.map((stage) => stage.id),
                );

                return {
                    id: `funnel-${group.funnelId}`,
                    title: `${group.funnelName} — Estágios`,
                    values: stageValues.filter((stageId) =>
                        stageIds.has(stageId),
                    ),
                    onChange: (nextValues: string[]) => {
                        setCurrentPage(1);
                        setStageValues((currentValues) => [
                            ...currentValues.filter(
                                (stageId) => !stageIds.has(stageId),
                            ),
                            ...nextValues,
                        ]);
                    },
                    options: [...group.stages]
                        .sort(
                            (first, second) =>
                                first.position - second.position,
                        )
                        .map((stage) => ({
                            label: stage.name,
                            value: stage.id,
                        })),
                };
            });
    }, [data?.stages, stageValues]);

    const filteredCount = data?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(filteredCount / CLIENTS_PER_PAGE));
    const visiblePage = data?.page ?? currentPage;
    const pageRows = useMemo<ClientRow[]>(() => (data?.clients ?? []).map((client) => ({
        client,
        stage: client.funnel_stage_id ? stageById.get(client.funnel_stage_id) ?? null : null,
    })), [data?.clients, stageById]);

    const selectedCount = selectedClientIds.size;
    const selectedInFilterCount = selectedMatchingIds.size;
    const selectableCount = data?.selectable_count ?? 0;
    const allFilteredSelected = selectableCount > 0 && selectedInFilterCount === selectableCount;
    const someFilteredSelected = selectedInFilterCount > 0 && !allFilteredSelected;
    const openWindowCount = useMemo(() => [...selectedClientIds.values()].filter(Boolean).length, [selectedClientIds]);
    const templateWindowCount = selectedCount - openWindowCount;

    const columns: DataTableColumn<ClientRow>[] = [
        {
            id: "selection",
            label: (
                <SelectionCheckbox
                    checked={allFilteredSelected}
                    indeterminate={someFilteredSelected}
                    title={
                        selectedInFilterCount > 0
                            ? "Desmarcar clientes filtrados"
                            : "Selecionar todos os clientes filtrados"
                    }
                    disabled={!recipientsReady || selectableCount === 0}
                    onChange={() => void toggleAllFiltered()}
                />
            ),
            width: "5%",
            render: ({ client }) => (
                <SelectionCheckbox
                    checked={selectedClientIds.has(client.id)}
                    disabled={!recipientsReady || !client.phone?.trim()}
                    title={
                        client.phone?.trim()
                            ? `Selecionar ${client.name ?? "cliente"}`
                            : "Cliente sem telefone"
                    }
                    onChange={() => toggleClient(client)}
                />
            ),
        },
        {
            id: "client",
            label: "Cliente",
            width: "20%",
            render: ({ client }) => (
                <button
                    type="button"
                    onClick={() => openClientProfile(client.id)}
                    title={`Abrir perfil de ${client.name ?? "cliente"}`}
                    className="flex w-full min-w-0 max-w-full cursor-pointer items-center gap-3 overflow-hidden text-left transition-opacity hover:opacity-80"
                >
                    <InitialsAvatar
                        name={client.name ?? "Cliente"}
                    />
                    <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-slate-700">
                            {client.name ?? "Cliente sem nome"}
                        </div>
                    </div>
                </button>
            ),
        },
        {
            id: "phone",
            label: "Telefone",
            width: "13%",
            render: ({ client }) => (
                <span
                    className={
                        client.phone
                            ? "truncate text-slate-700"
                            : "text-slate-400"
                    }
                >
                    {formatPhone(client.phone)}
                </span>
            ),
        },
        {
            id: "funnel",
            label: "Funil",
            width: "13%",
            render: ({ stage }) => (
                <Badge value={stage?.funnel_name ?? null} />
            ),
        },
        {
            id: "stage",
            label: "Estágio",
            width: "15%",
            render: ({ stage }) => (
                <Badge value={stage?.name ?? null} />
            ),
        },
        {
            id: "window",
            label: "Última mensagem do cliente",
            width: "17%",
            render: ({ client }) => (
                <WindowStatus
                    timestamp={client.last_client_message_at}
                    open={client.whatsapp_window_open}
                />
            ),
        },
        {
            id: "last_active_send",
            label: "Última mensagem ativa enviada em",
            width: "17%",
            render: ({ client }) => (
                <span className="truncate text-slate-700">
                    {formatDateTime(
                        client.last_active_message_sent_at,
                    )}
                </span>
            ),
        },
    ];

    async function submitSend({
        clientIds,
        filters,
        deliveryMode = "immediate",
        messagesPerDay,
    }: {
        clientIds: string[];
        filters: Record<string, unknown>;
        deliveryMode?: ActiveMessageDeliveryMode;
        messagesPerDay?: number;
    }) {
        if (
            !selectedTemplate ||
            !templateFieldsComplete ||
            clientIds.length === 0 ||
            sending
        ) {
            return false;
        }

        setSending(true);
        setFeedback(null);

        try {
            const response = await fetch(
                "/api/mensagem-ativa/send",
                {
                    method: "POST",
                    credentials: "include",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        template_id: selectedTemplate.id,
                        client_ids: clientIds,
                        filters,
                        dynamic_values: dynamicValues,
                        template_sender: templateSender,
                        delivery_mode: deliveryMode,
                        messages_per_day:
                            deliveryMode === "cadenced"
                                ? messagesPerDay
                                : undefined,
                    }),
                },
            );
            const json = (await response.json()) as
                | ActiveMessageSendResponse
                | ActiveMessageCadenceResponse
                | { error?: string };

            if (!response.ok) {
                throw new Error(
                    "error" in json && json.error
                        ? json.error
                        : "Não foi possível concluir o envio",
                );
            }

            if ("cadence_id" in json) {
                const cadence = json as ActiveMessageCadenceResponse;
                setFeedback({
                    tone: "success",
                    title: "Envio cadenciado agendado",
                    description: `${cadence.requested_count} clientes agendados, com limite de ${cadence.messages_per_day} mensagens por dia, distribuídas entre 11h, 12h, 13h e 14h.`,
                });
                return true;
            }

            const result = json as ActiveMessageSendResponse;

            setFeedback({
                tone:
                    result.failed_count === 0
                        ? "success"
                        : "warning",
                title:
                    result.failed_count === 0
                        ? "Envio concluído"
                        : "Envio concluído com falhas",
                description: `${result.sent_count} de ${result.requested_count} mensagens enviadas. ${result.normal_message_count} dentro da janela de 24h e ${result.template_message_count} por template.${
                    result.failed_count > 0
                        ? ` ${result.failed_count} falharam.`
                        : ""
                }`,
            });
            metadataLoadedRef.current = false;
            setRefreshVersion((current) => current + 1);
            return true;
        } catch (error) {
            console.error("[mensagem-ativa] send failed", error);
            setFeedback({
                tone: "error",
                title: "Não foi possível enviar",
                description:
                    error instanceof Error
                        ? error.message
                        : "Ocorreu uma falha inesperada no envio.",
            });
            return false;
        } finally {
            setSending(false);
        }
    }

    async function handleSend({
        deliveryMode,
        messagesPerDay,
    }: {
        deliveryMode: ActiveMessageDeliveryMode;
        messagesPerDay?: number;
    }) {
        const sent = await submitSend({
            clientIds: [...selectedClientIds.keys()],
            filters: {
                search: search.trim() || null,
                funnel_stage_ids: stageValues,
                tunnels: tunnelValues,
                origins: originValues,
                closing_tags: closingTagValues,
                last_client_message_date_range:
                    lastClientMessageRange,
                whatsapp_window: windowValues,
                active_send_history: activeSendValues,
            },
            deliveryMode,
            messagesPerDay,
        });

        setConfirmationOpen(false);
        if (sent) clearSelection();
    }

    async function handleSpreadsheetSend(
        payload: SpreadsheetImportSendPayload,
    ) {
        setSpreadsheetPreparing(true);

        try {
            let importedClientIds: string[] = [];
            let createdClientCount = 0;
            let existingClientCount = 0;

            if (payload.newClients.length > 0) {
                const response = await fetch(
                    "/api/mensagem-ativa/import-clients",
                    {
                        method: "POST",
                        credentials: "include",
                        headers: {
                            "Content-Type": "application/json",
                        },
                        body: JSON.stringify({
                            clients: payload.newClients,
                        }),
                    },
                );
                const json = (await response.json()) as
                    | SpreadsheetImportClientsResponse
                    | { error?: string };

                if (!response.ok) {
                    throw new Error(
                        "error" in json && json.error
                            ? json.error
                            : "Não foi possível criar os novos clientes",
                    );
                }

                const importResult = json as SpreadsheetImportClientsResponse;
                importedClientIds = importResult.client_ids;
                createdClientCount = importResult.created_count;
                existingClientCount = importResult.existing_count;
            }

            const clientIds = [
                ...new Set([...payload.clientIds, ...importedClientIds]),
            ];

            const sent = await submitSend({
                clientIds,
                filters: {
                    source: "spreadsheet_import",
                    files: payload.fileNames,
                    scanned_count: payload.scannedCount,
                    matched_count: payload.matchedCount,
                    created_client_count: createdClientCount,
                    existing_client_count: existingClientCount,
                    whatsapp_window: {
                        open: payload.openWindowCount,
                        expired:
                            payload.templateWindowCount +
                            importedClientIds.length,
                    },
                },
                deliveryMode: payload.deliveryMode,
                messagesPerDay: payload.messagesPerDay,
            });

            if (sent) setSpreadsheetImportOpen(false);
            return sent;
        } catch (error) {
            console.error("[mensagem-ativa] spreadsheet import failed", error);
            setFeedback({
                tone: "error",
                title: "Não foi possível importar",
                description:
                    error instanceof Error
                        ? error.message
                        : "Ocorreu uma falha inesperada na importação.",
            });
            return false;
        } finally {
            setSpreadsheetPreparing(false);
        }
    }

    function toggleClient(client: ActiveMessageClient) {
        if (!recipientsReady || !client.phone?.trim()) return;
        const next = new Map(selectedClientIds);
        const matching = new Set(selectedMatchingIds);
        if (next.has(client.id)) {
            next.delete(client.id);
            matching.delete(client.id);
        } else {
            next.set(client.id, client.whatsapp_window_open);
            matching.add(client.id);
        }
        setSelectedClientIds(next);
        setSelectedMatchingIds(matching);
    }

    async function toggleAllFiltered() {
        if (!recipientsReady) return;
        if (selectedInFilterCount > 0) {
            setSelectedClientIds((current) => {
                const next = new Map(current);
                for (const id of selectedMatchingIds) next.delete(id);
                return next;
            });
            setSelectedMatchingIds(new Set());
            return;
        }
        const controller = new AbortController();
        selectionAbortRef.current = controller;
        setSelectionLoading(true);
        try {
            const rows = await loadRecipientCollection<[string, boolean]>("selection", filters, "selection", 10000, controller.signal);
            if (controller.signal.aborted) return;
            const matching = new Set(rows.map(([id]) => id));
            if (matching.size !== rows.length) throw new Error("A lista de clientes mudou. Tente novamente.");
            setSelectedClientIds((current) => new Map([...current, ...rows]));
            setSelectedMatchingIds(matching);
        } catch (error) {
            if (!controller.signal.aborted) setFeedback({
                tone: "error", title: "Não foi possível selecionar os destinatários",
                description: error instanceof Error ? error.message : "Tente novamente.",
            });
        } finally {
            if (selectionAbortRef.current === controller) {
                selectionAbortRef.current = null;
                setSelectionLoading(false);
            }
        }
    }

    function clearSelection() {
        selectionAbortRef.current?.abort();
        selectionRef.current = new Map();
        setSelectedClientIds(new Map());
        setSelectedMatchingIds(new Set());
    }

    async function loadSpreadsheetClients() {
        const clients = await loadRecipientCollection<SpreadsheetImportClient>("import", {}, "clients", 5000);
        if (new Set(clients.map((client) => client.id)).size !== clients.length) {
            throw new Error("A lista de clientes mudou. Tente novamente.");
        }
        return clients;
    }

    function updateDynamicValue(
        fieldId: string,
        value: string,
    ) {
        if (!templateId) {
            return;
        }

        setDynamicValuesByTemplate((current) => ({
            ...current,
            [templateId]: {
                ...(current[templateId] ?? {}),
                [fieldId]: value,
            },
        }));
    }

    if (loading) {
        return <MensagemAtivaSkeleton />;
    }

    return (
        <main className="flex h-full w-full md:h-screen md:w-screen overflow-y-scroll bg-white text-slate-900">
            <SidePanel />

            <section className="min-w-0 flex-1 px-4 py-5 pb-16 md:px-8 md:py-8">
                <header className="mb-8">
                    <h1 className="text-2xl font-bold tracking-tight text-slate-950 md:text-3xl">
                        Mensagem Ativa
                    </h1>
                    <p className="mt-2 text-sm text-slate-500">
                        Envie mensagens proativas pelo WhatsApp com
                        seleção e segmentação de clientes.
                    </p>
                </header>

                {loadError ? (
                    <div className="mb-6 rounded-2xl border border-red/20 bg-red-soft px-5 py-4 text-sm font-bold text-red">
                        {loadError}
                    </div>
                ) : null}

                {feedback ? (
                    <FeedbackBanner feedback={feedback} />
                ) : null}

                <TemplateCard
                    templates={data?.templates ?? []}
                    selectedTemplate={selectedTemplate}
                    value={templateId}
                    dynamicFields={dynamicFields}
                    dynamicValues={dynamicValues}
                    senderOptions={data?.template_senders ?? []}
                    senderValue={templateSender}
                    onChange={setTemplateId}
                    onSenderChange={setTemplateSender}
                    onDynamicValueChange={updateDynamicValue}
                />

                <section className="mt-8">
                    <div className="border-b border-slate-100">
                        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-5 pb-2 sm:px-6">
                            <h2 className="text-lg font-bold text-text">
                                Destinatários{" "}
                                <span className="text-slate-500">
                                    {recipientLoading ? "" : "(" + filteredCount + ")"}
                                </span>
                            </h2>

                            <div className="flex flex-wrap items-center justify-end gap-2">
                                <SearchFilter
                                    value={search}
                                    onChange={resetPageAndSet(setSearch)}
                                    placeholder="Buscar por nome, telefone ou e-mail..."
                                    widthClassName="w-full sm:w-[360px]"
                                />

                                <AdvancedFilterButton
                                    label="Filtros"
                                    widthClassName="w-[120px]"
                                    dropdownWidthClassName="w-[360px]"
                                    sections={[
                                        ...stageFilterSections,
                                        {
                                            id: "tunnel",
                                            title: "Túneis",
                                            values: tunnelValues,
                                            onChange: resetPageAndSet(setTunnelValues),
                                            options: tunnelOptions,
                                        },
                                        {
                                            id: "source",
                                            title: "Origem",
                                            values: originValues,
                                            onChange: resetPageAndSet(setOriginValues),
                                            options: originOptions,
                                        },
                                        {
                                            id: "closing-tag",
                                            title: "Tag de fechamento",
                                            values: closingTagValues,
                                            onChange: resetPageAndSet(setClosingTagValues),
                                            options: closingTagOptions,
                                        },
                                        {
                                            id: "window",
                                            title: "Janela do WhatsApp",
                                            values: windowValues,
                                            onChange: resetPageAndSet(setWindowValues),
                                            options: [
                                                {
                                                    label: "Dentro das últimas 24h",
                                                    value: "open",
                                                },
                                                {
                                                    label: "Fora da janela de 24h",
                                                    value: "expired",
                                                },
                                            ],
                                        },
                                        {
                                            id: "active-send",
                                            title: "Mensagem ativa",
                                            values: activeSendValues,
                                            onChange: resetPageAndSet(setActiveSendValues),
                                            options: [
                                                {
                                                    label: "Já recebeu mensagem ativa",
                                                    value: "sent",
                                                },
                                                {
                                                    label: "Nunca recebeu mensagem ativa",
                                                    value: "never",
                                                },
                                            ],
                                        },
                                    ]}
                                />

                                <CalendarButton
                                    value={lastClientMessageRange}
                                    onChange={resetPageAndSet(setLastClientMessageRange)}
                                    className="shrink-0"
                                />
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-start gap-2 px-4 pt-1 pb-4 sm:px-6 md:justify-end">
                            <SelectionSummary
                                count={selectedCount}
                                onClear={clearSelection}
                            />

                            {!selectedTemplate ||
                            !templateFieldsComplete ? (
                                <InfoTooltip
                                    text="Selecione um template e preencha os campos obrigatórios para importar uma planilha."
                                    portal
                                    fitContent
                                >
                                    <span className="inline-flex">
                                        <button
                                            type="button"
                                            disabled
                                            className="flex h-11 cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-100 px-4 text-sm font-semibold text-slate-400 shadow-none"
                                        >
                                            <FileUp size={17} />
                                            Importar planilha
                                        </button>
                                    </span>
                                </InfoTooltip>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() =>
                                        setSpreadsheetImportOpen(true)
                                    }
                                    className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 shadow-sm transition hover:bg-selection focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/30"
                                >
                                    <FileUp size={17} />
                                    Importar planilha
                                </button>
                            )}

                            {!selectedTemplate ||
                            !templateFieldsComplete ? (
                                <InfoTooltip
                                    text="Selecione um template e preencha os campos obrigatórios para enviar."
                                    portal
                                    fitContent
                                >
                                    <span className="inline-flex">
                                        <button
                                            type="button"
                                            disabled
                                            className="flex h-11 min-w-[120px] cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-slate-100 px-5 text-sm font-bold text-slate-400 shadow-none"
                                        >
                                            <Send size={17} />
                                            Enviar
                                        </button>
                                    </span>
                                </InfoTooltip>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() =>
                                        setConfirmationOpen(true)
                                    }
                                    disabled={
                                        selectedCount === 0 || sending || !recipientsReady
                                    }
                                    className="flex h-11 min-w-[120px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-bold text-white shadow-sm transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none"
                                >
                                    {sending ? (
                                        <LoaderCircle
                                            size={17}
                                            className="animate-spin"
                                        />
                                    ) : (
                                        <Send size={17} />
                                    )}
                                    {sending ? "Enviando..." : "Enviar"}
                                </button>
                            )}
                        </div>
                    </div>

                    {recipientLoading ? (
                        <Skeleton className="m-4 h-[520px] rounded-xl" />
                    ) : (
                        <DataTable
                            columns={columns}
                            rows={loadError ? [] : pageRows}
                            getRowKey={(row: ClientRow) => row.client.id}
                            emptyMessage={loadError ? "Não foi possível carregar os destinatários." : "Nenhum cliente encontrado."}
                        />
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 px-6 py-5">
                        <div className="text-sm text-slate-500">
                            {recipientLoading ? "Carregando..." : selectionLoading ? "Selecionando destinatários..." : filteredCount === 0
                                ? "Nenhum resultado"
                                : `Mostrando ${
                                      (visiblePage - 1) *
                                          CLIENTS_PER_PAGE +
                                      1
                                  }–${Math.min(
                                      visiblePage *
                                          CLIENTS_PER_PAGE,
                                      filteredCount,
                                  )} de ${
                                      filteredCount
                                  }`}
                        </div>

                        {!recipientLoading && !loadError && totalPages > 1 ? (
                            <Pagination
                                totalPages={totalPages}
                                currentPage={visiblePage}
                                onPageChange={setCurrentPage}
                            />
                        ) : null}
                    </div>
                </section>

                {historyLoading ? <Skeleton className="mt-10 h-72 rounded-2xl" /> : historyError ? (
                    <div className="mt-10 rounded-xl border border-red/20 bg-red-soft px-4 py-3 text-sm font-bold text-red">{historyError}</div>
                ) : <HistoryTable key={history[0]?.id ?? "empty-history"} history={history} />}
                <ActiveMessageAnalytics refreshKey={refreshVersion} />
                <div className="pt-16" />
            </section>

            <SendConfirmationModal
                open={confirmationOpen}
                sending={sending}
                template={selectedTemplate}
                selectedCount={selectedCount}
                normalCount={openWindowCount}
                templateCount={templateWindowCount}
                onClose={() => {
                    if (!sending) {
                        setConfirmationOpen(false);
                    }
                }}
                onConfirm={(options) => void handleSend(options)}
            />

            <SpreadsheetImportModal
                open={spreadsheetImportOpen}
                loadClients={loadSpreadsheetClients}
                templateName={selectedTemplate?.name ?? null}
                templateReady={Boolean(
                    selectedTemplate && templateFieldsComplete,
                )}
                templateCategory={selectedTemplate?.category ?? null}
                sending={sending || spreadsheetPreparing}
                maxClients={MAX_CLIENTS_PER_SEND}
                onClose={() => {
                    if (!sending && !spreadsheetPreparing) {
                        setSpreadsheetImportOpen(false);
                    }
                }}
                onSend={handleSpreadsheetSend}
            />
        </main>
    );
}

function TemplateCard({
    templates,
    selectedTemplate,
    value,
    dynamicFields,
    dynamicValues,
    senderOptions,
    senderValue,
    onChange,
    onSenderChange,
    onDynamicValueChange,
}: {
    templates: ActiveMessageTemplate[];
    selectedTemplate: ActiveMessageTemplate | null;
    value: string;
    dynamicFields: DynamicTemplateField[];
    dynamicValues: Record<string, string>;
    senderOptions: ActiveMessageTemplateSenderOption[];
    senderValue: ActiveMessageTemplateSender;
    onChange: (value: string) => void;
    onSenderChange: (value: ActiveMessageTemplateSender) => void;
    onDynamicValueChange: (
        fieldId: string,
        value: string,
    ) => void;
}) {
    return (
        <section className="grid gap-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
            <div className="min-w-0">
                <div className="flex items-start gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-purple-soft text-purple">
                        <FileText size={21} />
                    </div>
                    <div className="min-w-0">
                        <h2 className="text-lg font-bold text-slate-950">
                            Template da mensagem
                        </h2>
                        <p className="mt-1 text-sm leading-relaxed text-slate-500">
                            Selecione e customize o template.
                        </p>
                    </div>
                </div>

                <div className="mt-5 space-y-4">
                    <DropdownSelect
                        value={value}
                        onChange={onChange}
                        options={templates.map((template) => ({
                            label: template.name,
                            value: template.id,
                        }))}
                        placeholder="Selecionar template"
                        icon={
                            <MessageSquareText size={17} />
                        }
                        widthClassName="w-full"
                        dropdownWidthClassName="w-full"
                    />

                    {dynamicFields.length > 0 ? (
                        <div className="space-y-3">
                            {dynamicFields.map((field) => (
                                <label
                                    key={field.field_id}
                                    className="block"
                                >
                                    <span className="mb-1.5 block text-xs font-bold text-slate-600">
                                        {field.label}
                                        {field.required ? (
                                            <span className="ml-1 text-red">
                                                *
                                            </span>
                                        ) : null}
                                    </span>
                                    <input
                                        type="text"
                                        value={
                                            dynamicValues[
                                                field.field_id
                                            ] ??
                                            field.default_value ??
                                            ""
                                        }
                                        onChange={(event) =>
                                            onDynamicValueChange(
                                                field.field_id,
                                                event.target.value,
                                            )
                                        }
                                        placeholder={
                                            field.placeholder
                                        }
                                        maxLength={500}
                                        className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-700 outline-none transition placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand/10"
                                    />
                                </label>
                            ))}
                        </div>
                    ) : null}

                    <div className="border-t border-slate-100 pt-4">
                        <label className="mb-1.5 block text-xs font-bold text-slate-600">
                            Número para envios por template
                        </label>
                        <DropdownSelect
                            value={senderValue}
                            onChange={(value) =>
                                onSenderChange(
                                    value as ActiveMessageTemplateSender,
                                )
                            }
                            options={senderOptions.map((option) => ({
                                label: option.label,
                                value: option.value,
                            }))}
                            placeholder="Selecionar número"
                            widthClassName="w-full"
                            dropdownWidthClassName="w-full"
                        />
                    </div>
                </div>
            </div>

            {selectedTemplate ? (
                <div className="min-w-0 self-stretch whitespace-pre-wrap rounded-xl border border-slate-100 bg-slate-50 px-5 py-5 text-sm leading-7 text-slate-700">
                    {renderTemplatePreview(
                        selectedTemplate,
                        dynamicValues,
                    )}
                </div>
            ) : null}
        </section>
    );
}

function ActiveMessageAnalytics({ refreshKey }: { refreshKey: number }) {
    const [analyticsHistory, setAnalyticsHistory] = useState<ActiveMessageAnalyticsHistoryItem[]>([]);
    const [landingPageHistory, setLandingPageHistory] = useState<ActiveMessageAnalyticsHistoryItem[]>([]);
    const [landingPageError, setLandingPageError] = useState<string | null>(null);
    const [analyticsLoading, setAnalyticsLoading] = useState(true);
    const [analyticsError, setAnalyticsError] = useState<string | null>(null);
    const { period, setPeriod, selectedRange, setSelectedRange, ready: dateFilterReady } = useDashboardDateFilter("30");
    const analyticsQuery = useMemo(() => {
        if (!dateFilterReady) return "";
        const params = new URLSearchParams();
        applyCalendarDateParams({ params, selectedRange, selectedPreset: period });
        params.set("include_landing_page", "1");
        return params.toString();
    }, [dateFilterReady, period, selectedRange]);

    useEffect(() => {
        if (!analyticsQuery) return;
        const controller = new AbortController();
        setAnalyticsLoading(true);
        setAnalyticsError(null);
        async function loadAnalytics() {
            try {
                const response = await fetch(`/api/mensagem-ativa/analytics?${analyticsQuery}`, { credentials: "include", cache: "no-store", signal: controller.signal });
                const json = (await response.json()) as ActiveMessageAnalyticsResponse | { error?: string };
                if (!response.ok) throw new Error("error" in json && json.error ? json.error : "Não foi possível carregar o desempenho dos envios");
                const result = json as ActiveMessageAnalyticsResponse;
                setAnalyticsHistory(result.history);
                setLandingPageHistory(result.landing_page_history ?? []);
                setLandingPageError(result.landing_page_error ?? null);
            } catch (error) {
                if (controller.signal.aborted) return;
                console.error("[mensagem-ativa] failed to load analytics", error);
                setAnalyticsError(error instanceof Error ? error.message : "Não foi possível carregar o desempenho dos envios");
            } finally {
                if (!controller.signal.aborted) setAnalyticsLoading(false);
            }
        }
        void loadAnalytics();
        return () => controller.abort();
    }, [analyticsQuery, refreshKey]);
    const initialAnalyticsLoading = analyticsLoading && analyticsHistory.length === 0;
    return (
        <section className="mt-10">
            <div className="mb-4 flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand"><ChartNoAxesCombined size={19} /></div><div><h2 className="font-bold text-slate-950">Desempenho dos envios</h2><p className="mt-1 text-sm text-slate-500">Uso dos templates, volume enviado e resultados.</p></div></div>
            <div aria-hidden={!dateFilterReady} className={`mb-6 flex flex-wrap items-center justify-end gap-2 ${dateFilterReady ? "" : "invisible pointer-events-none select-none"}`}><ButtonGroup value={period} onChange={(value) => { setPeriod(value); setSelectedRange({ start: null, end: null }); }} options={DEFAULT_CALENDAR_PRESETS.map((preset) => ({ value: preset.value, label: preset.label }))}><CalendarButton value={selectedRange} onChange={setSelectedRange} onApply={(range) => { if (range.start) { setPeriod(null); return; } setPeriod(DEFAULT_CALENDAR_PRESETS[0]?.value ?? "yesterday"); }} /></ButtonGroup></div>
            {analyticsError ? <div className="mb-6 rounded-xl border border-red/20 bg-red-soft px-4 py-3 text-sm font-bold text-red">{analyticsError}</div> : null}
            <div className="grid items-start gap-6 xl:grid-cols-2"><SharedTemplatesUsedCard history={analyticsHistory} loading={initialAnalyticsLoading} /><SharedVolumeResultsCard history={analyticsHistory} loading={initialAnalyticsLoading} /><SharedResgateLeadsCard history={analyticsHistory} loading={initialAnalyticsLoading} />{landingPageError ? <div className="rounded-xl border border-red/20 bg-red-soft px-4 py-3 text-sm font-bold text-red">{landingPageError}</div> : <SharedVolumeResultsCard history={landingPageHistory} loading={analyticsLoading && landingPageHistory.length === 0} title="Fluxo de Resgate de Formulários LP" infoText="Mostra, por dia, os envios automáticos de resgate dos formulários de landing pages, respostas por WhatsApp em até 24 horas e agendamentos registrados em até 30 dias." showTemplateFilter={false} />}<SharedCadencedMessagesCard history={analyticsHistory} loading={initialAnalyticsLoading} /></div>
        </section>
    );
}

function ActiveMessageTotal({
    label,
    value,
    color,
}: {
    label: string;
    value: number;
    color: string;
}) {
    return (
        <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                />
                {label}
            </div>
            <div className="mt-1 text-xl font-bold text-slate-900">
                {value.toLocaleString("pt-BR")}
            </div>
        </div>
    );
}

function shortTemplateSelectorLabel(name: string) {
    const [, ...suffixParts] = name.split("—");
    const suffix = suffixParts.join("—").trim();
    return suffix || name.trim();
}

function ActiveMessageChartEmpty() {
    return (
        <div className="mt-5 flex h-[280px] items-center justify-center rounded-xl bg-slate-50 px-6 text-center text-sm text-slate-500">
            Os gráficos serão preenchidos após os primeiros envios.
        </div>
    );
}

function HistoryTable({ history }: { history: ActiveMessageSendHistory[] }) {
    return <div className="mt-10"><SharedHistoryTable history={history} /></div>;
}

function SendConfirmationModal({
    open,
    sending,
    template,
    selectedCount,
    normalCount,
    templateCount,
    onClose,
    onConfirm,
}: {
    open: boolean;
    sending: boolean;
    template: ActiveMessageTemplate | null;
    selectedCount: number;
    normalCount: number;
    templateCount: number;
    onClose: () => void;
    onConfirm: (options: {
        deliveryMode: ActiveMessageDeliveryMode;
        messagesPerDay?: number;
    }) => void;
}) {
    const [deliveryMode, setDeliveryMode] =
        useState<ActiveMessageDeliveryMode>("immediate");
    const [messagesPerDay, setMessagesPerDay] = useState("100");

    useEffect(() => {
        if (!open) return;
        setDeliveryMode(
            selectedCount > MAX_CLIENTS_PER_SEND
                ? "cadenced"
                : "immediate",
        );
        setMessagesPerDay(String(Math.min(100, Math.max(1, selectedCount))));
    }, [open, selectedCount]);

    const parsedMessagesPerDay = Number(messagesPerDay);
    const cadenceValid =
        Number.isInteger(parsedMessagesPerDay) &&
        parsedMessagesPerDay >= 1 &&
        parsedMessagesPerDay <= MAX_CLIENTS_PER_SEND;
    const cadenceSlices = cadenceValid
        ? splitCadenceDailyLimit(parsedMessagesPerDay)
        : [0, 0, 0, 0];
    const selectionTooLarge =
        deliveryMode === "immediate" &&
        selectedCount > MAX_CLIENTS_PER_SEND;

    return (
        <Modal
            open={open}
            onClose={onClose}
            width={560}
            height="auto"
            maxHeight="calc(100vh - 48px)"
            closeOnOverlayClick={!sending}
            closeOnEscape={!sending}
            showCloseButton={!sending}
            ariaLabelledBy="active-message-confirm-title"
        >
            <div className="p-7">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                    <Send size={22} />
                </div>
                <h2
                    id="active-message-confirm-title"
                    className="mt-5 text-xl font-bold text-slate-950"
                >
                    Confirmar envio
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-500">
                    Você enviará{" "}
                    <strong>
                        {template?.name ?? "o template"}
                    </strong>{" "}
                    para {selectedCount} cliente
                    {selectedCount === 1 ? "" : "s"}.
                </p>

                <div className="mt-5 grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-green/15 bg-green-soft p-4">
                        <div className="text-2xl font-bold text-green">
                            {normalCount}
                        </div>
                        <div className="mt-1 text-xs font-semibold text-green">
                            Mensagem normal
                        </div>
                    </div>
                    <div className="rounded-xl border border-purple/15 bg-purple-soft p-4">
                        <div className="text-2xl font-bold text-purple">
                            {templateCount}
                        </div>
                        <div className="mt-1 text-xs font-semibold text-purple">
                            Template aprovado
                        </div>
                    </div>
                </div>

                <CadencedDeliveryToggle
                    checked={deliveryMode === "cadenced"}
                    disabled={sending}
                    onChange={(checked) =>
                        setDeliveryMode(
                            checked ? "cadenced" : "immediate",
                        )
                    }
                    className="mt-5"
                >
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <label className="block">
                            <span className="mb-1.5 block text-xs font-bold text-slate-600">
                                Mensagens por dia
                            </span>
                            <input
                                type="number"
                                min={1}
                                max={MAX_CLIENTS_PER_SEND}
                                step={1}
                                value={messagesPerDay}
                                disabled={
                                    deliveryMode !== "cadenced" || sending
                                }
                                onChange={(event) =>
                                    setMessagesPerDay(event.target.value)
                                }
                                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-700 outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/10 disabled:cursor-not-allowed disabled:opacity-60"
                            />
                        </label>
                        {cadenceValid ? (
                            <p className="mt-2 text-xs leading-relaxed text-slate-500">
                                {parsedMessagesPerDay.toLocaleString("pt-BR")}
                                /dia → {cadenceSlices[0]} às 11h,{" "}
                                {cadenceSlices[1]} às 12h,{" "}
                                {cadenceSlices[2]} às 13h e{" "}
                                {cadenceSlices[3]} às 14h, até terminar a lista.
                            </p>
                        ) : (
                            <p className="mt-2 text-xs font-semibold text-red">
                                Informe um valor entre 1 e {MAX_CLIENTS_PER_SEND}.
                            </p>
                        )}
                    </div>
                </CadencedDeliveryToggle>

                {selectionTooLarge ? (
                    <p className="mt-2 text-xs font-semibold text-red">
                        Envios imediatos aceitam até{" "}
                        {MAX_CLIENTS_PER_SEND} clientes. Use Envio
                        cadenciado para esta seleção.
                    </p>
                ) : null}

                <p className="mt-4 text-xs leading-relaxed text-slate-400">
                    O sistema recalcula a janela de 24 horas para
                    cada cliente no momento do envio.
                </p>

                <div className="mt-7 flex justify-end gap-3">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={sending}
                        className="h-11 cursor-pointer rounded-xl px-5 text-sm font-bold text-slate-500 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        Cancelar
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            onConfirm({
                                deliveryMode,
                                messagesPerDay:
                                    deliveryMode === "cadenced"
                                        ? parsedMessagesPerDay
                                        : undefined,
                            })
                        }
                        disabled={
                            sending ||
                            selectionTooLarge ||
                            (deliveryMode === "cadenced" && !cadenceValid)
                        }
                        className="flex h-11 min-w-[150px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-bold text-white transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-70"
                    >
                        {sending ? (
                            <LoaderCircle
                                size={17}
                                className="animate-spin"
                            />
                        ) : (
                            <Send size={17} />
                        )}
                        {sending
                            ? deliveryMode === "cadenced"
                                ? "Agendando..."
                                : "Enviando..."
                            : deliveryMode === "cadenced"
                              ? "Iniciar envio cadenciado"
                              : "Confirmar envio"}
                    </button>
                </div>
            </div>
        </Modal>
    );
}

function splitCadenceDailyLimit(messagesPerDay: number) {
    const base = Math.floor(messagesPerDay / 4);
    const remainder = messagesPerDay % 4;

    return [0, 1, 2, 3].map(
        (slotIndex) => base + (slotIndex < remainder ? 1 : 0),
    );
}

function SelectionCheckbox({
    checked,
    indeterminate = false,
    disabled = false,
    title,
    onChange,
}: {
    checked: boolean;
    indeterminate?: boolean;
    disabled?: boolean;
    title: string;
    onChange: () => void;
}) {
    return (
        <button
            type="button"
            title={title}
            disabled={disabled}
            onClick={onChange}
            className={`flex h-5 w-5 items-center justify-center rounded-md border transition ${
                disabled
                    ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-300"
                    : checked || indeterminate
                      ? "cursor-pointer border-brand bg-brand text-white"
                      : "cursor-pointer border-slate-300 bg-white text-transparent hover:border-brand"
            }`}
        >
            {indeterminate ? (
                <Minus size={13} />
            ) : (
                <Check size={13} />
            )}
        </button>
    );
}

function SelectionSummary({
    count,
    onClear,
}: {
    count: number;
    onClear: () => void;
}) {
    return (
        <div
            className={`inline-flex h-10 items-center gap-2 rounded-xl bg-brand-soft text-sm font-bold text-brand ${
                count > 0 ? "pl-3 pr-1" : "px-3"
            }`}
        >
            <Users size={16} />
            <span>
                {count} selecionado{count === 1 ? "" : "s"}
            </span>

            {count > 0 ? (
                <button
                    type="button"
                    title="Desmarcar tudo"
                    aria-label="Desmarcar todos os clientes"
                    onClick={onClear}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-brand transition duration-200 hover:text-red-700"
                >
                    <X size={15} />
                </button>
            ) : null}
        </div>
    );
}

function WindowStatus({
    timestamp,
    open,
}: {
    timestamp: string | null;
    open: boolean;
}) {

    return (
        <div className="min-w-0">
            <div className="truncate text-slate-700">
                {formatDateTime(timestamp)}
            </div>
            <div
                className={`mt-1 inline-flex items-center gap-1.5 text-[11px] font-bold ${
                    open ? "text-green" : "text-orange"
                }`}
            >
                <span
                    className={`h-1.5 w-1.5 rounded-full ${
                        open ? "bg-green" : "bg-orange"
                    }`}
                />
                {open ? "Dentro da janela" : "Usará template"}
            </div>
        </div>
    );
}

function HistoryStatus({
    status,
}: {
    status: ActiveMessageSendHistory["status"];
}) {
    const styles = {
        processing: "bg-blue-soft text-blue",
        completed: "bg-green-soft text-green",
        partial: "bg-orange-soft text-orange",
        failed: "bg-red-soft text-red",
    }[status];

    const label = {
        processing: "Enviando",
        completed: "Concluído",
        partial: "Parcial",
        failed: "Falhou",
    }[status];

    return (
        <span
            className={`inline-flex rounded-xl px-2.5 py-1 text-xs font-bold ${styles}`}
        >
            {label}
        </span>
    );
}

function FeedbackBanner({
    feedback,
}: {
    feedback: SendFeedback;
}) {
    const classes = {
        success: "border-green/20 bg-green-soft text-green",
        warning: "border-orange/20 bg-orange-soft text-orange",
        error: "border-red/20 bg-red-soft text-red",
    }[feedback.tone];

    return (
        <div
            className={`mb-6 rounded-2xl border px-5 py-4 ${classes}`}
        >
            <div className="font-bold">{feedback.title}</div>
            <div className="mt-1 text-sm leading-relaxed">
                {feedback.description}
            </div>
        </div>
    );
}

function MensagemAtivaSkeleton() {
    return (
        <main className="flex h-full w-full md:h-screen md:w-screen overflow-y-scroll bg-white text-slate-900">
            <SidePanel />
            <section className="min-w-0 flex-1 px-4 py-5 pb-16 md:px-8 md:py-8">
                <header className="mb-8">
                    <h1 className="text-2xl font-bold tracking-tight text-slate-950 md:text-3xl">Mensagem Ativa</h1>
                    <p className="mt-2 text-sm text-slate-500">Envie mensagens proativas pelo WhatsApp com seleção e segmentação de clientes.</p>
                </header>
                <Skeleton className="h-56 rounded-2xl" />
                <Skeleton className="mt-8 h-[520px] rounded-2xl" />
                <Skeleton className="mt-10 h-72 rounded-2xl" />
            </section>
        </main>
    );
}

function getTemplateDynamicFields(
    template: ActiveMessageTemplate | null,
): DynamicTemplateField[] {
    if (!template) {
        return [];
    }

    return template.parameters.flatMap((parameter) =>
        parameter.source.type === "dynamic"
            ? [
                  {
                      key: parameter.key,
                      ...parameter.source,
                  },
              ]
            : [],
    );
}

function renderTemplatePreview(
    template: ActiveMessageTemplate,
    dynamicValues: Record<string, string>,
) {
    const parameterByKey = new Map(
        template.parameters.map((parameter) => [
            parameter.key,
            parameter,
        ]),
    );
    const segments = template.preview.split(
        /(\{\{[^{}]+\}\})/g,
    );

    return segments.map((segment, index) => {
        const match = segment.match(/^\{\{([^{}]+)\}\}$/);

        if (!match) {
            return segment;
        }

        const key = match[1];
        const parameter = parameterByKey.get(key);

        if (!parameter) {
            return (
                <TemplateParameterBadge
                    key={`${key}-${index}`}
                    tone="neutral"
                    value={`Parâmetro ${key}`}
                />
            );
        }

        if (parameter.source.type === "database") {
            return (
                <TemplateParameterBadge
                    key={`${key}-${index}`}
                    tone="database"
                    value={getDatabaseParameterLabel(
                        parameter.source.field,
                    )}
                />
            );
        }

        if (parameter.source.type === "static") {
            return (
                <TemplateParameterBadge
                    key={`${key}-${index}`}
                    tone="neutral"
                    value={parameter.source.value}
                />
            );
        }

        const dynamicValue =
            dynamicValues[
                parameter.source.field_id
            ]?.trim() ||
            parameter.source.default_value?.trim() ||
            parameter.source.label;

        return (
            <TemplateParameterBadge
                key={`${key}-${index}`}
                tone="neutral"
                value={dynamicValue}
            />
        );
    });
}

function TemplateParameterBadge({
    value,
    tone,
}: {
    value: string;
    tone: "database" | "neutral";
}) {
    return (
        <span
            className={`mx-0.5 inline-flex max-w-full items-center rounded-md border px-1.5 py-0.5 align-baseline text-xs font-bold leading-5 ${
                tone === "database"
                    ? "border-purple/15 bg-purple-soft text-purple"
                    : "border-slate-200 bg-slate-100 text-slate-600"
            }`}
        >
            {value}
        </span>
    );
}

function getDatabaseParameterLabel(field: string) {
    if (field === "client_first_name") {
        return "Primeiro nome";
    }

    return String(field);
}

function normalizePhone(value: string | null | undefined) {
    return value?.replace(/\D/g, "") ?? "";
}

function formatPhone(value: string | null) {
    if (!value) {
        return "—";
    }

    const digits = value.replace(/\D/g, "");
    const local = digits.startsWith("55")
        ? digits.slice(2)
        : digits;

    if (local.length === 11) {
        return `(${local.slice(0, 2)}) ${local.slice(
            2,
            7,
        )}-${local.slice(7)}`;
    }

    if (local.length === 10) {
        return `(${local.slice(0, 2)}) ${local.slice(
            2,
            6,
        )}-${local.slice(6)}`;
    }

    return value;
}

function formatDateTime(value: string | null) {
    if (!value) {
        return "—";
    }

    const date = new Date(value);

    if (!Number.isFinite(date.getTime())) {
        return "—";
    }

    return new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
    }).format(date);
}

function formatChartDate(value: string) {
    const date = new Date(`${value}T12:00:00-03:00`);

    if (!Number.isFinite(date.getTime())) {
        return value;
    }

    return new Intl.DateTimeFormat("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        timeZone: "America/Sao_Paulo",
    }).format(date);
}

function normalize(value: string) {
    return value
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "");
}

// app/clientes/page.tsx
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
    CalendarCheck,
    ChevronRight,
    Clock,
    Filter,
    Users,
} from "lucide-react";

import {
    AdvancedFilterButton,
    Badge,
    DashboardHeader,
    DashboardFilterBar,
    DashboardFilterBarSkeleton,
    HorizontalScroller,
    KpiCard,
    MainFilters,
    Pagination,
    Skeleton,
    DataTable,
    TableHeaderPreset,
    type DataTableColumn,
} from "@/components";

import SidePanel from "@/components/layout/SidePanel";

import {
    getDateRangeFromPreset,
    type CalendarPreset,
    CalendarPresetValue,
    type DateRange,
} from "@/components/ui/CalendarButton";
import type { FiltersResponse } from "@/types";
import { InitialsAvatar } from "@/components/conversations/InitialsAvatar";
import { ConversationPanel } from "@/components/conversations/ConversationPanel";
import { openClientProfile } from "@/components/clientes/PermanentClientProfilePanel";
import { useDashboardDateFilter } from "@/components/dashboard/DashboardHeader";
import {
    getNormalizedUrlOptionNames,
    normalizeUrlFilterName,
    readUrlFilterValue,
    readUrlFilterValues,
    replaceUrlFilterParams,
    resolveUrlOptionValues,
} from "@/lib/dashboard/urlFilterParams";

type FunnelStage = {
    id: string;
    funnel_id: string;
    name: string;
    position: number;
    color: string | null;
    funnel_name?: string | null;
    funnel?: {
        id: string;
        name: string | null;
    } | null;
};

type Client = {
    id: string;
    name: string | null;
    phone: string | null;
    email: string | null;
    funnel_stage_id: string | null;
    unit_id: string | null;
    last_closing_tag: string | null;
    first_seen_at: string;
    last_interaction_at: string;
    utm_source: string | null;
    utm_medium: string | null;
    utm_campaign: string | null;
    last_tunnel: string | null;
    attendant_name: string | null;
    booking_channels: string[];
};

type ClientsResponse = {
    clients: Client[];
    stages: FunnelStage[];
    total: number;
    withoutFunnel: number;
    scheduled: number;
    withoutInteraction: number;
    page: number;
    closingTags: string[];
};

type ClientTableRow = {
    client: Client;
    stage: FunnelStage | null;
};

const CLIENTS_PER_PAGE = 100;
const SEARCH_DEBOUNCE_MS = 300;

const CLIENTES_DATE_PRESETS: CalendarPreset[] = [
    {
        label: "Sempre",
        value: "always",
        startOffsetDays: 0,
        endOffsetDays: 0,
    },
    {
        label: "Ontem",
        value: "yesterday",
        startOffsetDays: -1,
        endOffsetDays: -1,
    },
    {
        label: "7 dias",
        value: "7",
        startOffsetDays: -6,
        endOffsetDays: 0,
    },
    {
        label: "30 dias",
        value: "30",
        startOffsetDays: -29,
        endOffsetDays: 0,
    },
    {
        label: "Mês atual",
        value: "current_month",
        startOffsetDays: 0,
        endOffsetDays: 0,
    },
    {
        label: "Mês anterior",
        value: "previous_month",
        startOffsetDays: 0,
        endOffsetDays: 0,
    },
];


const CLIENT_COLUMNS: DataTableColumn<ClientTableRow>[] = [
    {
        id: "client",
        label: "Cliente",
        width: "22%",
        render: ({client}) => (
            <div className="flex min-w-0 items-center gap-3">
                <InitialsAvatar name={client.name ?? "Cliente"}/>

                <span
                    title={client.name ?? "Cliente sem nome"}
                    className="truncate font-medium text-slate-700"
                >
                    {client.name ?? "Cliente sem nome"}
                </span>
            </div>
        ),
    },
    {
        id: "phone",
        label: "Telefone",
        width: "12%",
        render: ({client}) => (
            <div className="truncate text-slate-700">
                {formatPhone(client.phone)}
            </div>
        ),
    },
    {
        id: "funnel",
        label: "Funil",
        width: "14%",
        render: ({stage}) => {
            const funnelName = getFunnelName(stage);

            return (
                <div title={funnelName} className="min-w-0">
                    <Badge value={stage?.name ?? null} />
                </div>
            );
        },
    },
    {
        id: "origin",
        label: "Origem",
        width: "11%",
        render: ({client}) => (
            <Badge value={client.utm_source} />
        ),
    },
    {
        id: "tunnel",
        label: "Túnel",
        width: "11%",
        render: ({client}) => <Badge value={client.last_tunnel} />,
    },
    {
        id: "last_interaction",
        label: "Última interação",
        width: "15%",
        render: ({client}) => (
            <div className="truncate text-slate-700">
                {timeAgo(client.last_interaction_at)}
            </div>
        ),
    },
    {
        id: "attendant",
        label: "Último Atendente",
        width: "15%",
        render: ({client}) => (
            <div className="truncate text-slate-700">
                {client.attendant_name ?? "—"}
            </div>
        ),
    },
    {
        id: "action",
        label: "",
        width: "4%",
        align: "right",
        render: () => (
            <div className="flex justify-end">
                <ChevronRight
                    size={16}
                    className="text-slate-400 transition-colors group-hover:text-slate-700"
                />
            </div>
        ),
    },
];


export default function ClientesPage() {
    const [clients, setClients] = useState<Client[]>([]);
    const [stages, setStages] = useState<FunnelStage[]>([]);
    const [filters, setFilters] = useState<FiltersResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadingFilters, setLoadingFilters] = useState(true);
    const [pageStats, setPageStats] = useState({
        total: 0, withoutFunnel: 0, scheduled: 0, withoutInteraction: 0, page: 1,
    });
    const [closingTagLabels, setClosingTagLabels] = useState<string[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState(false);
    const [retryCount, setRetryCount] = useState(0);

    const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);

    const {
        period,
        setPeriod,
        selectedRange,
        setSelectedRange,
        ready: dateFilterReady,
    } = useDashboardDateFilter("always", CLIENTES_DATE_PRESETS, {
        syncUrl: true,
    });

    const [currentPage, setCurrentPage] = useState(1);
    const [urlFiltersReady, setUrlFiltersReady] = useState(false);
    const initialUnitUrlValuesRef = useRef<string[]>([]);
    const initialClosingTagUrlValuesRef = useRef<string[] | null>(null);

    const [stageValues, setStageValues] = useState<string[]>([]);
    const [unitValues, setUnitValues] = useState<string[]>([]);
    const [closingTagValues, setClosingTagValues] = useState<string[]>([]);
    const [sourceValues, setSourceValues] = useState<string[]>([]);
    const [tunnelValues, setTunnelValues] = useState<string[]>([]);
    const [bookingChannelValues, setBookingChannelValues] = useState<string[]>([]);
    const [paidTreatmentValues, setPaidTreatmentValues] = useState<string[]>([]);
    const [trackedWhatsappValues, setTrackedWhatsappValues] = useState<string[]>([]);
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");

    function resetPageAndSet<T>(setter: (value: T) => void) {
        return (value: T) => {
            setCurrentPage(1);
            setter(value);
        };
    }

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);

        initialUnitUrlValuesRef.current = readUrlFilterValues(params, [
            "unit",
            "units",
            "unit_id",
            "unit_ids",
        ]);
        setStageValues(
            readUrlFilterValues(params, [
                "stage",
                "stages",
                "stage_id",
                "stage_ids",
            ]),
        );
        initialClosingTagUrlValuesRef.current = readUrlFilterValues(
            params,
            ["closing_tag", "closing_tags"],
        );
        setClosingTagValues(initialClosingTagUrlValuesRef.current.map(normalizeUrlFilterName).filter(Boolean));
        setSourceValues(
            readUrlFilterValues(params, ["origin", "origins"]),
        );
        setTunnelValues(
            readUrlFilterValues(params, ["tunnel", "tunnels"]),
        );
        setBookingChannelValues(readUrlFilterValues(params, ["booking_channel"]));
        setPaidTreatmentValues(readUrlFilterValues(params, ["paid_treatment"]));
        setTrackedWhatsappValues(readUrlFilterValues(params, ["tracked_whatsapp"]));
        const initialSearch =
            readUrlFilterValue(params, ["search", "q"]) ?? "";
        setSearch(initialSearch);
        setDebouncedSearch(initialSearch);
    }, []);

    useEffect(() => {
        const debounceId = window.setTimeout(() => {
            if (search !== debouncedSearch) {
                setCurrentPage(1);
                setDebouncedSearch(search);
            }
        }, SEARCH_DEBOUNCE_MS);

        return () => window.clearTimeout(debounceId);
    }, [search, debouncedSearch]);

    const normalizedUnitUrlValues = useMemo(
        () =>
            getNormalizedUrlOptionNames(
                unitValues,
                filters?.units ?? [],
            ),
        [filters?.units, unitValues],
    );

    useEffect(() => {
        if (!urlFiltersReady || !dateFilterReady) return;

        replaceUrlFilterParams([
            { key: "booking_channel", value: bookingChannelValues },
            { key: "paid_treatment", value: paidTreatmentValues },
            { key: "tracked_whatsapp", value: trackedWhatsappValues },
            {
                key: "unit",
                value: normalizedUnitUrlValues,
                aliases: ["units", "unit_id", "unit_ids"],
            },
            {
                key: "stage",
                value: stageValues,
                aliases: ["stages", "stage_id", "stage_ids"],
            },
            {
                key: "closing_tag",
                value: closingTagValues,
                aliases: ["closing_tags"],
            },
            {
                key: "origin",
                value: sourceValues,
                aliases: ["origins"],
            },
            {
                key: "tunnel",
                value: tunnelValues,
                aliases: ["tunnels"],
            },
            {
                key: "search",
                value: debouncedSearch.trim() || null,
                aliases: ["q"],
            },
        ]);
    }, [
        bookingChannelValues,
        closingTagValues,
        paidTreatmentValues,
        trackedWhatsappValues,
        dateFilterReady,
        debouncedSearch,
        sourceValues,
        stageValues,
        tunnelValues,
        normalizedUnitUrlValues,
        urlFiltersReady,
    ]);

    useEffect(() => {
        const controller = new AbortController();

        async function loadFilters() {
            try {
                const response = await fetch(
                    "/api/dashboard/filters?entities=units,attendants,origins,tunnels",
                    { signal: controller.signal },
                );
                if (!response.ok) {
                    throw new Error("Falha ao carregar filtros de clientes.");
                }
                const json: FiltersResponse = await response.json();

                setFilters(json);
                setUnitValues(
                    resolveUrlOptionValues(
                        initialUnitUrlValuesRef.current,
                        json.units ?? [],
                    ),
                );
            } catch (error) {
                if (controller.signal.aborted) return;
                console.error("[clientes] filters failed", error);
            } finally {
                if (!controller.signal.aborted) {
                    setUrlFiltersReady(true);
                    setLoadingFilters(false);
                }
            }
        }

        void loadFilters();
        return () => controller.abort();
    }, []);

    const interactionDateRange = useMemo(() => {
        return getInteractionDateRange(period, selectedRange);
    }, [period, selectedRange]);

    const listQuery = useMemo(() => {
        const params = new URLSearchParams({ page: String(currentPage) });
        if (interactionDateRange) {
            params.set("start", interactionDateRange.start);
            params.set("end", interactionDateRange.end);
        }
        const term = debouncedSearch.trim();
        if (term) params.set("search", term);
        const selections = {
            unit: unitValues,
            stage: stageValues,
            closing_tag: closingTagValues,
            origin: sourceValues,
            tunnel: tunnelValues,
            booking_channel: bookingChannelValues,
            paid_treatment: paidTreatmentValues,
            tracked_whatsapp: trackedWhatsappValues,
        };
        for (const [key, values] of Object.entries(selections)) {
            for (const value of values) params.append(key, value);
        }
        return params.toString();
    }, [currentPage, interactionDateRange, debouncedSearch, unitValues, stageValues,
        closingTagValues, sourceValues, tunnelValues, bookingChannelValues, paidTreatmentValues, trackedWhatsappValues]);

    useEffect(() => {
        if (!dateFilterReady || !urlFiltersReady) return;
        const controller = new AbortController();

        async function loadClients() {
            setRefreshing(true);
            setLoadError(false);
            try {
                const response = await fetch("/api/clientes?" + listQuery, {
                    cache: "no-store",
                    signal: controller.signal,
                });
                if (!response.ok) throw new Error("Não foi possível carregar os clientes.");
                const data = await response.json() as ClientsResponse;
                if (controller.signal.aborted) return;
                if (!Array.isArray(data.clients) || !Array.isArray(data.stages) ||
                    !Array.isArray(data.closingTags) || typeof data.total !== "number") {
                    throw new Error("Resposta inválida de clientes.");
                }
                setClients(data.clients);
                setStages(data.stages);
                setClosingTagLabels(data.closingTags);
                setPageStats({
                    total: data.total, withoutFunnel: data.withoutFunnel,
                    scheduled: data.scheduled, withoutInteraction: data.withoutInteraction,
                    page: data.page,
                });
                if (initialClosingTagUrlValuesRef.current !== null) {
                    const options = data.closingTags.map(label => ({ label, value: normalizeUrlFilterName(label) }));
                    const resolved = resolveUrlOptionValues(initialClosingTagUrlValuesRef.current, options);
                    initialClosingTagUrlValuesRef.current = null;
                    setClosingTagValues(current => current.join("\u0000") === resolved.join("\u0000") ? current : resolved);
                }
            } catch (error) {
                if (controller.signal.aborted) return;
                console.error("[clientes] unexpected load error", error);
                setLoadError(true);
            } finally {
                if (!controller.signal.aborted) {
                    setLoading(false);
                    setRefreshing(false);
                }
            }
        }

        void loadClients();
        return () => controller.abort();
    }, [dateFilterReady, urlFiltersReady, listQuery, retryCount]);

    const stageById = useMemo(() => {
        return new Map(stages.map((stage) => [stage.id, stage]));
    }, [stages]);

    const closingTagOptions = useMemo(() => {
        const labelByNormalizedName = new Map<string, string>();

        for (const tag of closingTagLabels) {
            const label = tag.trim();
            if (!label) continue;

            const normalizedName = normalizeUrlFilterName(label);
            if (normalizedName && !labelByNormalizedName.has(normalizedName)) {
                labelByNormalizedName.set(normalizedName, label);
            }
        }

        return [...labelByNormalizedName.entries()]
            .sort(([, firstLabel], [, secondLabel]) =>
                firstLabel.localeCompare(secondLabel, "pt-BR"),
            )
            .map(([value, label]) => ({ label, value }));
    }, [closingTagLabels]);

    const stageFilterSections = useMemo(() => {
        const groups = new Map<
            string,
            {
                funnelId: string;
                funnelName: string;
                stages: FunnelStage[];
            }
        >();

        for (const stage of stages) {
            const funnelId = stage.funnel_id || "without-funnel";
            const current = groups.get(funnelId) ?? {
                funnelId,
                funnelName: getFunnelName(stage),
                stages: [],
            };

            current.stages.push(stage);
            groups.set(funnelId, current);
        }

        return [...groups.values()]
            .sort((first, second) =>
                first.funnelName.localeCompare(second.funnelName, "pt-BR"),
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
    }, [stages, stageValues]);

    const { total: totalClients, withoutFunnel, scheduled, withoutInteraction } = pageStats;
    const totalPages = Math.max(1, Math.ceil(totalClients / CLIENTS_PER_PAGE));
    const visiblePage = pageStats.page;
    const paginatedClientRows = useMemo(() => {
        return clients.map((client) => ({
            client,
            stage: client.funnel_stage_id
                ? stageById.get(client.funnel_stage_id) ?? null
                : null,
        }));
    }, [clients, stageById]);
    const pageStart = totalClients === 0 ? 0 : (visiblePage - 1) * CLIENTS_PER_PAGE + 1;
    const pageEnd = Math.min(visiblePage * CLIENTS_PER_PAGE, totalClients);

    if (
        loading ||
        loadingFilters ||
        !dateFilterReady ||
        !urlFiltersReady
    ) {
        return (
            <main className="flex h-full w-full md:h-screen md:w-screen overflow-y-scroll bg-white text-slate-900">
                <SidePanel />

                <section className="min-w-0 flex-1 px-4 py-5 md:px-8 md:py-8">
                    <DashboardHeader title="Clientes" description="Visualize e gerencie todos os clientes do CRM" period={period} setPeriod={resetPageAndSet(setPeriod)} selectedRange={selectedRange} setSelectedRange={resetPageAndSet(setSelectedRange)} presets={CLIENTES_DATE_PRESETS} storageManaged storageReady />
                    <DashboardFilterBarSkeleton widths={["w-[230px]", "w-[230px]", "w-[150px]"]} />

                    <section className="mb-8 grid grid-cols-1 gap-5">
                        <HorizontalScroller scrollAmount={400}>
                            {Array.from({length: 4}).map((_, index) => (
                                <Skeleton key={index} className="h-32 min-w-[310px] rounded-2xl" />
                            ))}
                        </HorizontalScroller>
                    </section>

                    <section className="overflow-x-auto rounded-2xl border border-slate-100 md:overflow-hidden">
                        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5">
                            <Skeleton className="h-6 w-[150px]" />
                            <div className="flex items-center gap-3">
                                <Skeleton className="h-11 w-[310px] rounded-xl" />
                                <Skeleton className="h-11 w-[120px] rounded-xl" />
                            </div>
                        </div>

                        <div className="grid min-w-[860px] grid-cols-[1.6fr_0.9fr_1fr_0.8fr_0.8fr_1.1fr_1.1fr_48px] gap-4 border-b border-slate-100 bg-slate-50 px-6 py-3">
                            {Array.from({length: 8}).map((_, index) => (
                                <Skeleton key={index} className="h-3 w-[70%]" />
                            ))}
                        </div>

                        {Array.from({length: 7}).map((_, rowIndex) => (
                            <div key={rowIndex} className="grid min-w-[860px] grid-cols-[1.6fr_0.9fr_1fr_0.8fr_0.8fr_1.1fr_1.1fr_48px] items-center gap-4 border-b border-slate-100 px-6 py-4">
                                <div className="flex items-center gap-3">
                                    <Skeleton className="h-9 w-9 rounded-full" />
                                    <Skeleton className="h-4 w-[110px]" />
                                </div>
                                <Skeleton className="h-4 w-[90px]" />
                                <Skeleton className="h-6 w-[88px] rounded-lg" />
                                <Skeleton className="h-6 w-[72px] rounded-lg" />
                                <Skeleton className="h-6 w-[72px] rounded-lg" />
                                <Skeleton className="h-4 w-[90px]" />
                                <Skeleton className="h-4 w-[105px]" />
                                <Skeleton className="ml-auto h-5 w-5 rounded-full" />
                            </div>
                        ))}
                    </section>
                </section>
            </main>
        );
    }

    return (
        <main className="flex h-full w-full md:h-screen md:w-screen overflow-y-scroll bg-white text-slate-900">
            <SidePanel />

            <section className="min-w-0 flex-1 px-4 py-5 md:px-8 md:py-8">
                <DashboardHeader
                    title="Clientes"
                    description="Visualize e gerencie todos os clientes do CRM"
                    period={period}
                    setPeriod={resetPageAndSet(setPeriod)}
                    selectedRange={selectedRange}
                    setSelectedRange={resetPageAndSet(setSelectedRange)}
                    presets={CLIENTES_DATE_PRESETS}
                    storageManaged
                    storageReady={dateFilterReady}
                />

                <DashboardFilterBar>
                    <MainFilters
                        units={filters?.units}
                        attendants={filters?.attendants}
                        tunnels={filters?.tunnels}
                        origins={filters?.origins}
                        unitValues={unitValues}
                        setUnitValues={resetPageAndSet(setUnitValues)}
                        originValues={sourceValues}
                        setOriginValues={resetPageAndSet(setSourceValues)}
                        tunnelValues={tunnelValues}
                        setTunnelValues={resetPageAndSet(setTunnelValues)}
                        show={{
                            units: true,
                            attendants: true,
                            tunnels: false,
                            origins: false,
                        }}
                        widths={{
                            units: "w-[230px]",
                            attendants: "w-[230px]",
                            tunnels: "w-[230px]",
                            origins: "w-[230px]",
                        }}
                    />

                    <AdvancedFilterButton
                        dropdownWidthClassName="w-[360px]"
                        sections={[
                            { id: "tunnels", title: "Túnel", options: filters?.tunnels ?? [], values: tunnelValues, onChange: resetPageAndSet(setTunnelValues) },
                            { id: "origins", title: "Origem", options: filters?.origins ?? [], values: sourceValues, onChange: resetPageAndSet(setSourceValues) },
                            { id: "paid-treatment", title: "Tratamento pago (NF-e)", values: paidTreatmentValues, onChange: resetPageAndSet(setPaidTreatmentValues),
                                options: [{ label: "Sim", value: "yes" }, { label: "Não", value: "no" }] },
                            { id: "tracked-whatsapp", title: "WhatsApp rastreado", values: trackedWhatsappValues, onChange: resetPageAndSet(setTrackedWhatsappValues),
                                options: [{ label: "Sim", value: "yes" }, { label: "Não", value: "no" }] },
                            { id: "booking-channel", title: "Consultas marcadas pelo Hub", values: bookingChannelValues, onChange: resetPageAndSet(setBookingChannelValues),
                                options: [{ label: "Instagram Direct", value: "Instagram" }, { label: "Messenger", value: "Messenger" }] },
                            ...stageFilterSections,
                            {
                                id: "closing-tag",
                                title: "Tag de fechamento",
                                values: closingTagValues,
                                onChange: resetPageAndSet(setClosingTagValues),
                                options: closingTagOptions,
                            },
                        ]}
                    />
                </DashboardFilterBar>

                {loadError && (
                    <div role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                        Não foi possível carregar os clientes.{" "}
                        <button type="button" className="font-semibold underline" onClick={() => setRetryCount(count => count + 1)}>Tentar novamente</button>
                    </div>
                )}

                <section className="mb-8 grid grid-cols-1 gap-5">
                    <HorizontalScroller scrollAmount={400}>
                        <div className="min-w-[310px]">
                            <KpiCard
                                icon={<Users size={26} />}
                                label="Clientes totais"
                                currentValue={totalClients}
                                previousValue={null}
                                color="pink"
                            />
                        </div>

                        <div className="min-w-[310px]">
                            <KpiCard
                                icon={<Filter size={26} />}
                                label="Sem funil"
                                currentValue={withoutFunnel}
                                previousValue={null}
                                color="green"
                            />
                        </div>

                        <div className="min-w-[310px]">
                            <KpiCard
                                icon={<CalendarCheck size={26} />}
                                label="Agendados"
                                currentValue={scheduled}
                                previousValue={null}
                                color="blue"
                            />
                        </div>

                        <div className="min-w-[310px]">
                            <KpiCard
                                icon={<Clock size={26} />}
                                label="Sem interação"
                                currentValue={withoutInteraction}
                                previousValue={null}
                                color="orange"
                            />
                        </div>
                    </HorizontalScroller>
                </section>

                <section>
                    <TableHeaderPreset
                        title="Clientes"
                        count={totalClients}
                        searchValue={search}
                        onSearchChange={setSearch}
                        searchPlaceholder="Buscar por cliente ou telefone..."
                    />

                    <DataTable
                        columns={CLIENT_COLUMNS}
                        rows={refreshing ? [] : paginatedClientRows}
                        emptyMessage={refreshing ? "Carregando clientes..." : loadError ? "Não foi possível carregar os clientes." : "Nenhum item encontrado."}
                        getRowKey={({client}) => client.id}
                        onRowClick={({client}) => openClientProfile(client.id)}
                    />
                    {totalClients > CLIENTS_PER_PAGE ? (
                        <div className="mt-5 flex flex-col gap-4 pb-16 sm:flex-row sm:items-center sm:justify-between">
                            <p className="text-sm font-medium text-muted">
                                Mostrando {pageStart}–{pageEnd} de {totalClients}{" "}
                                clientes
                            </p>

                            <Pagination
                                totalPages={totalPages}
                                currentPage={visiblePage}
                                onPageChange={setCurrentPage}
                            />
                        </div>
                    ) : (
                        <div className="pb-12" />
                    )}
                </section>
            </section>

            <ConversationPanel
                conversationId={selectedConversationId}
                onClose={() => setSelectedConversationId(null)}
            />


        </main>
    );
}

function getFunnelName(stage: FunnelStage | null) {
    if (!stage) return "Sem funil";

    return stage.funnel_name ?? stage.funnel?.name ?? "Funil não informado";
}

function formatPhone(phone: string | null) {
    if (!phone) return "Sem telefone";

    return phone.split("+55")[1] ?? phone;
}

function timeAgo(date: string) {
    const diff = Date.now() - new Date(date).getTime();
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (minutes < 60) return `${Math.max(minutes, 1)} min`;
    if (hours < 24) return `${hours} h`;
    return `${days} dia${days > 1 ? "s" : ""}`;
}

function getInteractionDateRange(
    period: CalendarPresetValue | null,
    selectedRange: DateRange,
): { start: string; end: string } | null {
    if (selectedRange.start) {
        return {
            start: selectedRange.start,
            end: selectedRange.end ?? selectedRange.start,
        };
    }

    if (!period || period === "always") {
        return null;
    }

    const preset = CLIENTES_DATE_PRESETS.find(
        (candidate) => candidate.value === period,
    );
    return preset ? getDateRangeFromPreset(preset) : null;
}


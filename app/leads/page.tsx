"use client";

import { useEffect, useState } from "react";
import { UserPlus, MessageCircle, CalendarDays, HeartPulse, RefreshCw, Layers3, Eye } from "lucide-react";

import Card from "@/components/ui/Card";
import Skeleton from "@/components/ui/Skeleton";
import { DashboardFilterBar, DashboardFilterBarSkeleton } from "@/components/dashboard/DashboardFilterBar";
import KpiCard from "@/components/ui/KpiCard";
import ButtonGroup from "@/components/ui/ButtonGroup";
import Pagination from "@/components/ui/Pagination";
import PercentageBar from "@/components/ui/PercentageBar";
import { DropdownSelect } from "@/components/ui/DropdownSelect";
import { SearchFilter } from "@/components/ui/SearchFilter";
import { DataTable, type DataTableColumn } from "@/components/table/DataTable";
import { LEADS_PAGE_SIZE, leadConversion, leadSourceLabel, type LeadPeriod, type LeadRow, type LeadsDashboard, type LeadBreakdown } from "@/lib/leads/types";

const formatCount = (value: number) => value.toLocaleString("pt-BR");
const formatPercent = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
const formatDateTime = (value: string) => new Date(value).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
});
const formatDate = (value: string) => new Date(value + "T12:00:00-03:00").toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
});
const formatOrigin = (origin: string) => origin.replace(/^\//, "").replace(/-hub-form$/, "").replace(/-/g, " ");

function OutcomeDate({ value, timestamp = false }: { value: string | null; timestamp?: boolean }) {
    return value ? <span className="font-medium text-green">{timestamp ? formatDateTime(value) : formatDate(value)}</span>
        : <span className="text-slate-400">—</span>;
}

function Rate({ count, total, color }: { count: number; total: number; color: "green" | "blue" | "purple" }) {
    const percentage = leadConversion(count, total);
    return <div className="space-y-1.5 pr-2">
        <div className="flex items-center justify-between gap-1 text-xs">
            <span className="font-semibold text-slate-700">{formatPercent(percentage)}</span>
            <span className="text-slate-500">{formatCount(count)}</span>
        </div>
        <PercentageBar value={percentage} color={color} />
    </div>;
}

const leadColumns: DataTableColumn<LeadRow>[] = [
    { id: "name", label: "Lead", width: "18%", render: (row) => row.name || "Sem nome" },
    { id: "phone", label: "Telefone", width: "15%", render: (row) => row.phone ? "+" + row.phone : "—" },
    { id: "origin", label: "Origem", width: "18%", render: (row) => <span title={row.origin} className="capitalize">{formatOrigin(row.origin)}</span> },
    { id: "date", label: "Cadastro", width: "15%", render: (row) => formatDateTime(row.created_at) },
    { id: "whatsapp", label: "WhatsApp", width: "14%", render: (row) => <OutcomeDate value={row.whatsapp_at} timestamp /> },
    { id: "consultation", label: "Consulta", width: "10%", render: (row) => <OutcomeDate value={row.consultation_date} /> },
    { id: "procedure", label: "Procedimento", width: "10%", render: (row) => <OutcomeDate value={row.procedure_date} /> },
];

const breakdownColumns: DataTableColumn<LeadBreakdown>[] = [
    { id: "origin", label: "Origem", width: "30%", render: (row) => <div><div className="font-semibold capitalize" title={row.origin}>{formatOrigin(row.origin)}</div><div className="text-xs text-slate-500">{leadSourceLabel(row.source)}</div></div> },
    { id: "leads", label: "Leads", width: "10%", render: (row) => formatCount(row.leads) },
    { id: "whatsapp", label: "WhatsApp", width: "20%", render: (row) => <Rate count={row.whatsapp} total={row.leads} color="green" /> },
    { id: "consultation", label: "Consultas", width: "20%", render: (row) => <Rate count={row.consultation} total={row.leads} color="blue" /> },
    { id: "procedure", label: "Procedimentos", width: "20%", render: (row) => <Rate count={row.procedure} total={row.leads} color="purple" /> },
];

function LeadsKpiSkeleton() {
    return (
        <Card className="h-full">
            <div className="flex items-center gap-5">
                <Skeleton className="h-14 w-14 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1">
                    <Skeleton className="h-3 w-[75%]" />
                    <Skeleton className="mt-3 h-8 w-[55%]" />
                </div>
            </div>
        </Card>
    );
}

function LeadsTableSkeleton<T>({ columns, count, minWidth }: { columns: DataTableColumn<T>[]; count: number; minWidth?: number }) {
    return (
        <DataTable<number>
            columns={columns.map(({ id, label, width, align }) => ({
                id, label, width, align,
                render: () => <Skeleton className="h-4 w-[75%]" />,
            }))}
            rows={Array.from({ length: count }, (_, index) => index)}
            getRowKey={(row) => String(row)}
            minWidth={minWidth}
            cardPadding={false}
        />
    );
}

export default function LeadsPage() {
    const [period, setPeriod] = useState<LeadPeriod>("30");
    const [source, setSource] = useState("");
    const [origin, setOrigin] = useState("");
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [revision, setRevision] = useState(0);
    const [data, setData] = useState<LeadsDashboard | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setError(null);
        const timeout = setTimeout(() => {
            const params = new URLSearchParams({ period, source, origin, search, page: String(page) });
            fetch("/api/leads?" + params, { signal: controller.signal, cache: "no-store" })
                .then(async (response) => {
                    const result = await response.json();
                    if (!response.ok) throw new Error(result.error || "Erro ao carregar leads.");
                    if (!controller.signal.aborted) setData(result);
                })
                .catch((reason) => {
                    if (!controller.signal.aborted) {
                        setError(reason instanceof Error ? reason.message : "Erro ao carregar leads.");
                        setData(null);
                    }
                })
                .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        }, 200);
        return () => { clearTimeout(timeout); controller.abort(); };
    }, [period, source, origin, search, page, revision]);

    const totals = data?.totals;
    const rate = (key: "whatsapp" | "consultation" | "procedure") =>
        totals && totals.leads > 0 ? formatPercent(leadConversion(totals[key], totals.leads)) : null;
    const sources = Array.from(new Set([...(data?.sources ?? []), ...(source ? [source] : [])]));
    const origins = Array.from(new Set([...(data?.origins ?? []), ...(origin ? [origin] : [])]));
    const emptyMessage = error ? "Não foi possível carregar." : "Nenhum lead encontrado neste período.";

    return (
        <main className="h-full overflow-y-auto p-4 md:p-8">
            <div className="mx-auto max-w-7xl space-y-6">
                <header className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight text-slate-950 md:text-3xl">Leads</h1>
                        <p className="mt-2 text-sm text-slate-500">Acompanhe a captação e a conversão dos leads em atendimentos.</p>
                    </div>
                    <div className="flex max-w-full flex-wrap items-center gap-2">
                        <ButtonGroup<LeadPeriod> value={period} options={[{ value: "7", label: "7 dias" }, { value: "30", label: "30 dias" }, { value: "90", label: "90 dias" }, { value: "all", label: "Todo o período" }]} onChange={(value) => { setPeriod(value); setPage(1); }} />
                        <button type="button" aria-label="Atualizar dados" disabled={loading} onClick={() => setRevision((value) => value + 1)} className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={18} className={loading ? "animate-spin" : ""} /></button>
                    </div>
                </header>
                {loading && !data ? <DashboardFilterBarSkeleton widths={["w-[240px]", "w-[240px]"]} className="!mb-8" /> : <DashboardFilterBar className="!mb-8">
                    <DropdownSelect icon={<Layers3 size={16} />} value={source} onChange={(value) => { setSource(value); setOrigin(""); setPage(1); }} options={[{ value: "", label: "Todas as fontes" }, ...sources.map((value) => ({ value, label: leadSourceLabel(value) }))]} />
                    <DropdownSelect icon={<Eye size={16} />} value={origin} onChange={(value) => { setOrigin(value); setPage(1); }} options={[{ value: "", label: "Todas as origens" }, ...origins.map((value) => ({ value, label: formatOrigin(value) }))]} />
                </DashboardFilterBar>}
                {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    {loading ? Array.from({ length: 4 }, (_, index) => <LeadsKpiSkeleton key={index} />) : <>
                    <KpiCard icon={<UserPlus size={24} />} label="Leads captados" currentValue={totals?.leads ?? null} formatter={formatCount} color="brand" tooltipText="Contatos únicos por telefone, na data da primeira captação." />
                    <KpiCard icon={<MessageCircle size={24} />} label="WhatsApp" currentValue={totals?.whatsapp ?? null} formatter={formatCount} valueAddon={rate("whatsapp")} color="green" tooltipText="Ao menos uma mensagem recebida do contato após a captação; não apenas uma mensagem enviada pela clínica." />
                    <KpiCard icon={<CalendarDays size={24} />} label="Consultas" currentValue={totals?.consultation ?? null} formatter={formatCount} valueAddon={rate("consultation")} color="blue" tooltipText="Consultas e avaliações com status Atendido no CliniSys, a partir da data da captação." />
                    <KpiCard icon={<HeartPulse size={24} />} label="Procedimentos" currentValue={totals?.procedure ?? null} formatter={formatCount} valueAddon={rate("procedure")} color="purple" tooltipText="Procedimentos clínicos com status Atendido no CliniSys, excluindo consultas e registros administrativos." />
                    </>}
                </div>
                <Card>
                    <h2 className="mb-1 text-lg font-bold">Conversão por origem</h2>
                    <p className="mb-4 text-sm text-slate-500">Percentuais sobre os leads captados no período. Resultados acompanhados até hoje; as conversões podem se sobrepor.</p>
                    {loading ? <LeadsTableSkeleton columns={breakdownColumns} count={data?.breakdown.length || 3} /> : <DataTable columns={breakdownColumns} rows={data?.breakdown ?? []} getRowKey={(row) => JSON.stringify([row.source, row.origin])} emptyMessage={emptyMessage} cardPadding={false} />}
                </Card>
                <Card>
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                        <div><h2 className="text-lg font-bold">Leads captados</h2><p className="mt-1 text-sm text-slate-500">{loading ? "Contatos e primeira conversão" : data ? formatCount(data.total_rows) + " contatos" : "Contatos e primeira conversão"}</p></div>
                        <SearchFilter value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="Buscar por nome ou telefone..." />
                    </div>
                    {loading ? <LeadsTableSkeleton columns={leadColumns} count={7} minWidth={1000} /> : <DataTable columns={leadColumns} rows={data?.rows ?? []} getRowKey={(row) => row.id} emptyMessage={emptyMessage} minWidth={1000} cardPadding={false} />}
                    {!loading && data && data.total_rows > LEADS_PAGE_SIZE && <div className="mt-4 flex justify-end"><Pagination currentPage={page} totalPages={Math.ceil(data.total_rows / LEADS_PAGE_SIZE)} onPageChange={setPage} activeTone="brand" /></div>}
                    <p className="mt-3 text-xs text-slate-500">Datas clínicas têm precisão de dia. A correspondência é feita pelo telefone; resultados posteriores não comprovam atribuição causal.</p>
                </Card>
            </div>
        </main>
    );
}

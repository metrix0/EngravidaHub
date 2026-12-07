// app/robo-atendimento/page.tsx
"use client";

import { useEffect, useState } from "react";
import { Bot, CalendarDays, CheckCircle, Headset, RefreshCw } from "lucide-react";
import Card from "@/components/ui/Card";
import KpiCard from "@/components/ui/KpiCard";
import ButtonGroup from "@/components/ui/ButtonGroup";
import Pagination from "@/components/ui/Pagination";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { DataTable, type DataTableColumn } from "@/components/table/DataTable";

type Conversation = { id: string; session_key: string | null; started_at: string; updated_at: string; stage: string; status: string; turn_count: number };
type NameRelation = { name: string } | { name: string }[] | null;
type Appointment = { id: string; patient_name: string | null; patient_phone: string | null; starts_at: string; status: string; units: NameRelation; doctors: NameRelation };
type Turn = { id: number; created_at: string; message: string; reply: string; action: string; options: { id: string; label: string }[] };
type Dashboard = { conversations: Conversation[]; appointments: Appointment[]; totals: { conversations: number; handoffs: number; ended: number; appointments: number } };
const PAGE_SIZE = 25;
const formatDate = (value: string) => new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const phone = (row: Conversation) => row.session_key?.replace(/^whatsapp:/, "") || "Não identificado";
const relationName = (value: NameRelation) => (Array.isArray(value) ? value[0]?.name : value?.name) ?? "—";
const statusLabel: Record<string, string> = { active: "Sem encerramento", handoff: "Encaminhada", ended: "Encerrada" };
const stageLabel: Record<string, string> = { menu: "Menu", infertilidade: "Infertilidade", congelamento: "Congelamento" };
const appointmentStatus: Record<string, string> = { scheduled: "Agendado", cancelled: "Cancelado", canceled: "Cancelado", completed: "Realizado", confirmed: "Confirmado", no_show: "Não compareceu" };

export default function RoboAtendimentoPage() {
    const [days, setDays] = useState<"7" | "30">("30");
    const [page, setPage] = useState(1);
    const [appointmentPage, setAppointmentPage] = useState(1);
    const [revision, setRevision] = useState(0);
    const [data, setData] = useState<Dashboard | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [selected, setSelected] = useState<Conversation | null>(null);
    const [turnPage, setTurnPage] = useState(1);
    const [turns, setTurns] = useState<Turn[]>([]);
    const [turnTotal, setTurnTotal] = useState(0);
    const [turnLoading, setTurnLoading] = useState(false);
    const [turnError, setTurnError] = useState<string | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setError(null);
        fetch(`/api/robo-atendimento?days=${days}&page=${page}&appointmentPage=${appointmentPage}`, { signal: controller.signal, cache: "no-store" })
            .then(async (response) => {
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || "Erro ao carregar dados.");
                if (!controller.signal.aborted) setData(result);
            }).catch((reason) => {
                if (!controller.signal.aborted) { setError(String(reason.message || reason)); setData(null); }
            }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [days, page, appointmentPage, revision]);

    useEffect(() => {
        if (!selected) return;
        const controller = new AbortController();
        setTurnLoading(true);
        setTurnError(null);
        setTurns([]);
        fetch(`/api/robo-atendimento?conversation=${selected.id}&turnPage=${turnPage}`, { signal: controller.signal, cache: "no-store" })
            .then(async (response) => {
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || "Erro ao carregar histórico.");
                if (!controller.signal.aborted) { setTurns(result.turns); setTurnTotal(result.total); }
            }).catch((reason) => { if (!controller.signal.aborted) setTurnError(String(reason.message || reason)); })
            .finally(() => { if (!controller.signal.aborted) setTurnLoading(false); });
        return () => controller.abort();
    }, [selected, turnPage]);

    const conversationColumns: DataTableColumn<Conversation>[] = [
        { id: "phone", label: "Contato", width: "22%", render: phone },
        { id: "date", label: "Última interação", width: "24%", render: (row) => formatDate(row.updated_at) },
        { id: "stage", label: "Assunto", width: "19%", render: (row) => stageLabel[row.stage] ?? row.stage },
        { id: "status", label: "Status", width: "25%", render: (row) => <Badge value={row.status === "ended" ? "resolvida" : row.status === "handoff" ? "parcial" : "active"} label={statusLabel[row.status] ?? row.status} /> },
        { id: "turns", label: "Interações", width: "10%", align: "right", render: (row) => row.turn_count },
    ];
    const appointmentColumns: DataTableColumn<Appointment>[] = [
        { id: "patient", label: "Paciente", width: "25%", render: (row) => row.patient_name ?? "—" },
        { id: "phone", label: "Telefone", width: "17%", render: (row) => row.patient_phone ?? "—" },
        { id: "unit", label: "Unidade", width: "18%", render: (row) => relationName(row.units) },
        { id: "doctor", label: "Médico", width: "16%", render: (row) => relationName(row.doctors) },
        { id: "date", label: "Consulta", width: "15%", render: (row) => formatDate(row.starts_at) },
        { id: "status", label: "Status", width: "9%", render: (row) => <Badge value={appointmentStatus[row.status] ?? row.status} /> },
    ];
    const totals = data?.totals;
    return (
        <main className="h-full overflow-y-auto p-4 md:p-8">
            <div className="mx-auto max-w-7xl space-y-6">
                <header className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight text-slate-950 md:text-3xl">Robô Atendimento</h1>
                        <p className="mt-2 text-sm text-slate-500">Acompanhe as conversas e os agendamentos do robô de WhatsApp.</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <ButtonGroup value={days} options={[{ value: "7", label: "7 dias" }, { value: "30", label: "30 dias" }]} onChange={(value) => { setDays(value); setPage(1); setAppointmentPage(1); }} />
                        <button type="button" aria-label="Atualizar dados" disabled={loading} onClick={() => setRevision((value) => value + 1)} className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={18} className={loading ? "animate-spin" : ""} /></button>
                    </div>
                </header>
                {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <KpiCard icon={<Bot size={24} />} label="Conversas atendidas" currentValue={totals?.conversations ?? null} color="blue" />
                    <KpiCard icon={<Headset size={24} />} label="Encaminhadas ao time" currentValue={totals?.handoffs ?? null} color="orange" />
                    <KpiCard icon={<CheckCircle size={24} />} label="Conversas encerradas" currentValue={totals?.ended ?? null} color="purple" />
                    <KpiCard icon={<CalendarDays size={24} />} label="Agendamentos criados" currentValue={totals?.appointments ?? null} color="green" />
                </div>
                <Card>
                    <h2 className="mb-1 text-lg font-bold">Conversas</h2>
                    <p className="mb-4 text-sm text-slate-500">Clique em uma conversa para visualizar o histórico.</p>
                    <DataTable columns={conversationColumns} rows={data?.conversations ?? []} getRowKey={(row) => row.id} onRowClick={(row) => { setTurnPage(1); setTurnTotal(0); setTurns([]); setTurnError(null); setTurnLoading(true); setSelected(row); }} emptyMessage={loading ? "Carregando conversas..." : error ? "Não foi possível carregar." : "Nenhuma conversa registrada neste período."} />
                    {totals && totals.conversations > PAGE_SIZE && <div className="mt-4 flex justify-end"><Pagination totalPages={Math.ceil(totals.conversations / PAGE_SIZE)} currentPage={page} onPageChange={setPage} activeTone="brand" /></div>}
                </Card>
                <Card>
                    <h2 className="mb-4 text-lg font-bold">Agendamentos</h2>
                    <DataTable columns={appointmentColumns} rows={data?.appointments ?? []} getRowKey={(row) => row.id} emptyMessage={loading ? "Carregando agendamentos..." : error ? "Não foi possível carregar." : "Nenhum agendamento criado pelo robô neste período."} />
                    {totals && totals.appointments > PAGE_SIZE && <div className="mt-4 flex justify-end"><Pagination totalPages={Math.ceil(totals.appointments / PAGE_SIZE)} currentPage={appointmentPage} onPageChange={setAppointmentPage} activeTone="brand" /></div>}
                </Card>
            </div>
            <Modal open={selected !== null} onClose={() => setSelected(null)} ariaLabelledBy="chatbot-history-title">
                <div className="border-b border-slate-100 p-5 pr-16"><h2 id="chatbot-history-title" className="text-xl font-bold">Histórico da conversa</h2><p className="mt-1 text-sm text-slate-500">{selected && phone(selected)}</p></div>
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
                    {turnLoading ? <p className="text-sm text-slate-500">Carregando histórico...</p> : turnError ? <p role="alert" className="text-sm text-red-700">{turnError}</p> : turns.length === 0 ? <p className="text-sm text-slate-500">Nenhuma interação registrada.</p> : turns.map((turn) => (
                        <div key={turn.id} className="space-y-2">
                            <p className="text-center text-xs text-slate-400">{formatDate(turn.created_at)}</p>
                            {turn.message !== "__initial__" && <div className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-xl bg-slate-100 p-3 text-sm"><p className="mb-1 text-xs font-bold text-slate-500">Contato</p>{turn.message}</div>}
                            <div className="mr-auto max-w-[85%] whitespace-pre-wrap break-words rounded-xl bg-brand-soft p-3 text-sm"><p className="mb-1 text-xs font-bold text-brand">Robô</p>{turn.reply}{turn.options.length > 0 && <div className="mt-2 space-y-1">{turn.options.map((option) => <div key={option.id} className="rounded-md border border-white/80 px-2 py-1 text-xs">{option.label}</div>)}</div>}</div>
                        </div>
                    ))}
                </div>
                {turnTotal > PAGE_SIZE && <div className="border-t border-slate-100 p-4"><Pagination totalPages={Math.ceil(turnTotal / PAGE_SIZE)} currentPage={turnPage} onPageChange={setTurnPage} activeTone="brand" /></div>}
            </Modal>
        </main>
    );
}

// components/dashboard/BookingRevenueCards.tsx
"use client";

import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";
import { Card, Skeleton } from "@/components";

type BookingRow = {
    booking_month: string;
    tunnel: string;
    patients: number;
    investment: number | null;
    revenue: number;
    mature7: number;
    revenue7: number;
    mature30: number;
    revenue30: number;
};
type BookingData = { cutoff: string; rows: BookingRow[] };
type Window = "7" | "30" | "all";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const monthLabel = (date: string) => date.slice(5, 7) + "/" + date.slice(0, 4);
const dateLabel = (date: string) => date.split("-").reverse().join("/");
const tunnelLabel = (name: string) => ({ "Bio Instagram": "Bio do Instagram", "Site - Home | Engravida": "Home do site", "Entrada Organica": "Entrada orgânica", "__NULL__": "Sem identificação" } as Record<string, string>)[name] ?? name;

function totals(rows: BookingRow[]): BookingRow {
    return rows.reduce<BookingRow>((total, row) => ({
        ...total,
        patients: total.patients + row.patients,
        investment: row.investment === null ? total.investment : (total.investment ?? 0) + row.investment,
        revenue: total.revenue + row.revenue,
        mature7: total.mature7 + row.mature7,
        revenue7: total.revenue7 + row.revenue7,
        mature30: total.mature30 + row.mature30,
        revenue30: total.revenue30 + row.revenue30,
    }), { booking_month: "", tunnel: "Total", patients: 0, investment: null, revenue: 0, mature7: 0, revenue7: 0, mature30: 0, revenue30: 0 });
}

function RevenueCells({ row }: { row: BookingRow }) {
    const cells = [
        row.patients.toLocaleString("pt-BR"),
        row.investment === null ? "—" : money.format(row.investment),
        row.investment !== null && row.patients > 0 ? money.format(row.investment / row.patients) : "—",
        money.format(row.revenue),
        row.mature7.toLocaleString("pt-BR"),
        row.mature7 > 0 ? money.format(row.revenue7) : "—",
        row.mature30.toLocaleString("pt-BR"),
        row.mature30 > 0 ? money.format(row.revenue30) : "—",
        row.investment !== null && row.investment > 0 ? (row.revenue / row.investment).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "×" : "—",
    ];
    return <>{cells.map((cell, i) => <td key={i} className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{cell}</td>)}</>;
}

export default function BookingRevenueCards({ queryKey }: { queryKey: string }) {
    const [data, setData] = useState<BookingData | null>(null);
    const [failed, setFailed] = useState(false);
    const [window, setWindow] = useState<Window>("7");

    useEffect(() => {
        const controller = new AbortController();
        fetch("/api/dashboard/financeiro/booking-revenue?" + queryKey, { cache: "no-store", signal: controller.signal })
            .then(async (response) => {
                if (!response.ok) throw new Error("booking revenue");
                const result = await response.json() as BookingData;
                if (!controller.signal.aborted) setData(result);
            })
            .catch(() => { if (!controller.signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [queryKey]);

    const months = useMemo(() => {
        const grouped = new Map<string, BookingRow[]>();
        for (const row of data?.rows ?? []) {
            const rows = grouped.get(row.booking_month) ?? [];
            rows.push(row);
            grouped.set(row.booking_month, rows);
        }
        return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, rows]) => ({
            month,
            rows: [...rows].sort((a, b) => (b.investment ?? -1) - (a.investment ?? -1) || b.patients - a.patients),
            total: totals(rows),
        }));
    }, [data]);

    if (!data) return <Card className="mb-5 min-w-0">
        <h3 className="mb-4 text-lg font-bold text-slate-900">Retorno por mês de agendamento</h3>
        {failed ? <p className="text-sm text-slate-500">Não foi possível carregar o retorno por agendamento.</p> : <Skeleton className="h-52 w-full rounded-xl" />}
    </Card>;

    const chart = months.map(({ month, total }) => ({
        month: monthLabel(month),
        investment: total.investment,
        revenue: window === "7" ? (total.mature7 ? total.revenue7 : null) : window === "30" ? (total.mature30 ? total.revenue30 : null) : total.revenue,
    }));
    const hasInvestment = chart.some((row) => row.investment !== null);

    return <div className="mb-5 space-y-5 min-w-0">
        <Card className="min-w-0">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h3 className="text-lg font-bold text-slate-900">Investimento × faturamento por agendamento</h3>
                    <p className="mt-1 text-xs text-slate-500">Receita de procedimentos por mês da marcação da primeira avaliação, até {dateLabel(data.cutoff)}.</p>
                </div>
                <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1" aria-label="Janela de faturamento">
                    {([["7", "7 dias"], ["30", "30 dias"], ["all", "Acumulado"]] as const).map(([value, label]) =>
                        <button key={value} type="button" aria-pressed={window === value} onClick={() => setWindow(value)}
                            className={"rounded-md px-3 py-1.5 text-xs font-semibold transition-colors " + (window === value ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-900")}>{label}</button>
                    )}
                </div>
            </div>
            {months.length ? <>
                <div className="h-[300px] w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={chart} margin={{ top: 8, right: 12, left: 8, bottom: 0 }}>
                            <CartesianGrid stroke="#e2e8f0" vertical={false} strokeDasharray="3 3" />
                            <XAxis dataKey="month" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                            <YAxis tickFormatter={(value) => "R$ " + compact.format(value)} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={85} />
                            <Tooltip formatter={(value) => money.format(Number(value))} />
                            <Legend wrapperStyle={{ fontSize: 12 }} />
                            {hasInvestment && <Bar dataKey="investment" name="Investimento" fill="#1683ff" radius={[4, 4, 0, 0]} />}
                            <Bar dataKey="revenue" name="Faturamento" fill="#0fbb73" radius={[4, 4, 0, 0]} />
                        </BarChart>
                    </ResponsiveContainer>
                </div>
                <p className="mt-2 text-xs text-slate-500">As janelas de 7 e 30 dias incluem apenas avaliações com a janela completa. O investimento corresponde ao período selecionado, não apenas aos pacientes elegíveis.</p>
            </> : <p className="py-8 text-center text-sm text-slate-500">Nenhum agendamento ou investimento no período.</p>}
        </Card>
        <Card className="min-w-0">
            <h3 className="text-lg font-bold text-slate-900">Retorno por mês de agendamento</h3>
            <p className="mb-4 mt-1 text-xs text-slate-500">Pacientes únicos por mês, com faturamento atribuído somente à primeira marcação no período. NFS-e autorizadas de procedimentos após avaliação atendida. Avaliações, exames, anuidades e outros itens sem procedimento identificado ficam de fora.</p>
            {!hasInvestment && <p className="mb-3 text-xs text-slate-500">Investimento indisponível ou não comparável com os filtros selecionados.</p>}
            {months.map(({ month, rows, total }) => <section key={month} className="mb-5 last:mb-0">
                <h4 className="mb-2 text-sm font-semibold text-slate-800">{monthLabel(month)}</h4>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 text-xs font-bold text-slate-600">
                            <tr><th scope="col" className="px-3 py-3">Túnel ou origem</th>{["Pacientes", "Investido", "Custo/agend.", "Faturamento", "Aval. 7d", "Fatur. 7d", "Aval. 30d", "Fatur. 30d", "Razão"].map((label) => <th key={label} scope="col" className="whitespace-nowrap px-3 py-3 text-right">{label}</th>)}</tr>
                        </thead>
                        <tbody>{rows.map((row) => <tr key={row.tunnel} className="border-t border-slate-100 text-slate-700 hover:bg-slate-50">
                            <th scope="row" className="px-3 py-3 font-semibold text-slate-800">{tunnelLabel(row.tunnel)}</th><RevenueCells row={row} />
                        </tr>)}</tbody>
                        <tfoot><tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900"><th scope="row" className="px-3 py-3">Total</th><RevenueCells row={total} /></tr></tfoot>
                    </table>
                </div>
            </section>)}
            {!months.length && <p className="py-6 text-center text-sm text-slate-500">Nenhum dado no período.</p>}
            <p className="mt-3 text-xs text-slate-500">Fonte: agendamentos e NFS-e vinculados no Hub. Túnel identificado pela conversa anterior à marcação, com perfil como alternativa. Pacientes que aparecem em mais de um mês são contados em cada mês, mas sua receita não é duplicada.</p>
        </Card>
    </div>;
}

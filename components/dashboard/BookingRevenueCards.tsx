// components/dashboard/BookingRevenueCards.tsx
"use client";

import { useEffect, useMemo, useState } from "react";
import { Bar, ComposedChart, Line, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, DropdownSelect, Skeleton } from "@/components";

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
type MonthResult = { key: string; data: BookingData | null };

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const compact = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 });
const monthLabel = (date: string) => date.slice(5, 7) + "/" + date.slice(0, 4);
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
    ];
    return <>{cells.map((cell, i) => <td key={i} className={`whitespace-nowrap px-3 py-3 text-right ${i === 1 ? "font-semibold text-slate-700" : "text-slate-600"}`}>{cell}</td>)}</>;
}

function historyQuery(queryKey: string) {
    const today = new Date(Date.now() - 3 * 3600000);
    const year = today.getUTCFullYear();
    const month = today.getUTCMonth();
    const params = new URLSearchParams(queryKey);
    params.delete("days");
    params.set("start_date", new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10));
    params.set("end_date", new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10));
    return params.toString();
}

function bookingMonthOptions(today: string) {
    const [year, month] = today.split("-").map(Number);
    const formatter = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
    return [
        { value: "", label: "Período do filtro" },
        ...Array.from({ length: 13 }, (_, index) => {
            const date = new Date(Date.UTC(year, month - 1 - index, 1));
            const label = formatter.format(date);
            return { value: date.toISOString().slice(0, 7), label: label.charAt(0).toUpperCase() + label.slice(1) };
        }),
    ];
}

function bookingMonthQuery(queryKey: string, month: string, today: string) {
    const params = new URLSearchParams(queryKey);
    const [year, monthNumber] = month.split("-").map(Number);
    const end = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
    params.delete("days");
    params.set("start_date", month + "-01");
    params.set("end_date", end > today ? today : end);
    return params.toString();
}

export default function BookingRevenueCards({ queryKey }: { queryKey: string }) {
    const [data, setData] = useState<BookingData | null>(null);
    const [failed, setFailed] = useState(false);
    const [history, setHistory] = useState<BookingData | null>(null);
    const [historyFailed, setHistoryFailed] = useState(false);
    const [selectedMonth, setSelectedMonth] = useState("");
    const [today] = useState(() => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10));
    const [monthResult, setMonthResult] = useState<MonthResult | null>(null);
    const monthKey = selectedMonth ? bookingMonthQuery(queryKey, selectedMonth, today) : queryKey;
    const monthOptions = bookingMonthOptions(today);

    useEffect(() => {
        const controller = new AbortController();
        const historyKey = historyQuery(queryKey);
        const load = async (key: string) => {
            const response = await fetch("/api/dashboard/financeiro/booking-revenue?" + key, { cache: "no-store", signal: controller.signal });
            if (!response.ok) throw new Error("booking revenue");
            return await response.json() as BookingData;
        };
        const run = async () => {
            let result: BookingData | null = null;
            try {
                result = await load(queryKey);
                if (!controller.signal.aborted) setData(result);
            } catch {
                if (!controller.signal.aborted) setFailed(true);
            }
            if (controller.signal.aborted) return;
            try {
                const historyResult = historyKey === queryKey && result ? result : await load(historyKey);
                if (!controller.signal.aborted) setHistory(historyResult);
            } catch {
                if (!controller.signal.aborted) setHistoryFailed(true);
            }
        };
        void run();
        return () => controller.abort();
    }, [queryKey]);

    useEffect(() => {
        if (monthKey === queryKey) return;
        const controller = new AbortController();
        const load = async () => {
            try {
                const response = await fetch("/api/dashboard/financeiro/booking-revenue?" + monthKey, { cache: "no-store", signal: controller.signal });
                if (!response.ok) throw new Error("booking revenue");
                const result = await response.json() as BookingData;
                if (!controller.signal.aborted) setMonthResult({ key: monthKey, data: result });
            } catch {
                if (!controller.signal.aborted) setMonthResult({ key: monthKey, data: null });
            }
        };
        void load();
        return () => controller.abort();
    }, [monthKey, queryKey]);

    const tableData = monthKey === queryKey ? data : monthResult?.key === monthKey ? monthResult.data : null;
    const tableFailed = monthKey === queryKey ? failed : monthResult?.key === monthKey && !monthResult.data;

    const months = useMemo(() => {
        const grouped = new Map<string, BookingRow[]>();
        for (const row of tableData?.rows ?? []) {
            const rows = grouped.get(row.booking_month) ?? [];
            rows.push(row);
            grouped.set(row.booking_month, rows);
        }
        return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, rows]) => ({
            month,
            rows: [...rows].sort((a, b) => (b.investment ?? -1) - (a.investment ?? -1) || b.patients - a.patients),
            total: totals(rows),
        }));
    }, [tableData]);

    if (!data) return <Card className="mb-5 min-w-0">
        <h3 className="mb-4 text-lg font-bold text-slate-900">Retorno por mês de agendamento</h3>
        {failed ? <p className="text-sm text-slate-500">Não foi possível carregar o retorno por agendamento.</p> : <Skeleton className="h-52 w-full rounded-xl" />}
    </Card>;

    const historyMonths = new Map<string, BookingRow[]>();
    for (const row of history?.rows ?? []) {
        const rows = historyMonths.get(row.booking_month) ?? [];
        rows.push(row);
        historyMonths.set(row.booking_month, rows);
    }
    const chart = [...historyMonths.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, rows]) => {
        const total = totals(rows);
        return { month: monthLabel(month), investment: total.investment, revenue: total.revenue };
    });
    const hasInvestment = chart.some((row) => row.investment !== null);
    const tableHasInvestment = months.some(({ total }) => total.investment !== null);

    return <div className="mb-5 space-y-5 min-w-0">
        <Card className="min-w-0">
            <h3 className="mb-5 text-lg font-bold text-slate-900">Investimento × faturamento por agendamento — 3 meses</h3>
            <div className="mb-4 flex flex-wrap items-center gap-5 text-xs text-slate-500">
                <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full bg-[#1683ff]" />
                    <span>Faturamento</span>
                </div>
                {hasInvestment && <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full bg-[#d97706]" />
                    <span>Investimento</span>
                </div>}
            </div>
            {!history && !historyFailed ? <Skeleton className="h-[335px] w-full rounded-xl" /> : chart.length ? (
                <div className="h-[335px] min-w-0">
                    <ResponsiveContainer width="100%" height="100%" debounce={200}>
                        <ComposedChart data={chart} margin={{ top: 10, right: 8, bottom: 0, left: 0 }}>
                            <CartesianGrid strokeDasharray="4 4" stroke="#e2e8f0" />
                            <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="#94a3b8" minTickGap={24} />
                            <YAxis tickFormatter={(value) => compact.format(value)} tick={{ fontSize: 10 }} stroke="#94a3b8" width={66} />
                            <Tooltip formatter={(value) => money.format(Number(value))} contentStyle={{ borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12 }} />
                            <Bar dataKey="revenue" name="Faturamento" fill="#1683ff" radius={[5, 5, 0, 0]} maxBarSize={56} isAnimationActive={false} />
                            {hasInvestment && <Line dataKey="investment" name="Investimento" type="monotone" stroke="#d97706" strokeWidth={3} dot={{ r: 3, fill: "#d97706" }} isAnimationActive={false} />}
                        </ComposedChart>
                    </ResponsiveContainer>
                </div>
            ) : <p className="py-8 text-center text-sm text-slate-500">{historyFailed ? "Não foi possível carregar o histórico." : "Nenhum agendamento ou investimento no período."}</p>}
        </Card>
        <Card className="min-w-0">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-lg font-bold text-slate-900">Retorno por mês de agendamento</h3>
                <DropdownSelect
                    value={selectedMonth}
                    onChange={(value) => {
                        if (value === selectedMonth) return;
                        setMonthResult(null);
                        setSelectedMonth(value);
                    }}
                    options={monthOptions}
                    widthClassName="w-full sm:w-[240px]"
                    dynamic
                />
            </div>
            {tableData && !tableHasInvestment && <p className="mb-3 text-xs text-slate-500">Investimento indisponível ou não comparável com os filtros selecionados.</p>}
            {months.map(({ month, rows, total }) => <section key={month} className="mb-5 last:mb-0">
                {months.length > 1 && <h4 className="mb-2 text-sm font-semibold text-slate-800">{monthLabel(month)}</h4>}
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 text-xs font-bold text-slate-500">
                            <tr><th scope="col" className="px-3 py-3">Túnel ou origem</th>{["Pacientes", "Investido", "Custo/agend.", "Faturamento", "Aval. 7d", "Fatur. 7d", "Aval. 30d", "Fatur. 30d"].map((label) => <th key={label} scope="col" className="whitespace-nowrap px-3 py-3 text-right">{label}</th>)}</tr>
                        </thead>
                        <tbody>{rows.map((row) => <tr key={row.tunnel} className="border-t border-slate-100 text-sm hover:bg-slate-50">
                            <th scope="row" className="px-3 py-3 font-medium text-slate-700">{tunnelLabel(row.tunnel)}</th><RevenueCells row={row} />
                        </tr>)}</tbody>
                        <tfoot><tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900"><th scope="row" className="px-3 py-3">Total</th><RevenueCells row={total} /></tr></tfoot>
                    </table>
                </div>
            </section>)}
            {!tableData ? (tableFailed ? <p className="py-6 text-center text-sm text-slate-500">Não foi possível carregar o retorno por agendamento.</p> : <Skeleton className="h-52 w-full rounded-xl" />) : !months.length && <p className="py-6 text-center text-sm text-slate-500">Nenhum dado no período.</p>}
        </Card>
    </div>;
}

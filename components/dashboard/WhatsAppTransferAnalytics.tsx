"use client";

import { useEffect, useState } from "react";
import { Eye, MousePointerClick, MessageCircleCheck } from "lucide-react";
import { Card, KpiCard, Skeleton } from "@/components";

type TransferRow = {
    template_command: string;
    tunnel: string | null;
    page_views: number;
    clicks: number;
    attributions: number;
};

const labels: Record<string, string> = {
    "/whatsapp_novo": "Geral",
    "/whatsapp_novo_fiv": "FIV",
    "/whatsapp_novo_congelamento": "Congelamento",
    "/whatsapp_novo_lgbt": "LGBT",
    "/whatsapp_novo_laqueadura": "Laqueadura",
    "/whatsapp_novo_ovodoacao": "Ovodoação",
};

const format = (value: number) => value.toLocaleString("pt-BR");

export default function WhatsAppTransferAnalytics({ query }: { query: string }) {
    const [result, setResult] = useState<{ query: string; rows: TransferRow[] } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                setError(null);
                const response = await fetch("/api/dashboard/whatsapp-transfers?" + query, { signal: controller.signal });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || "Não foi possível carregar os links.");
                if (!controller.signal.aborted) setResult({ query, rows: data.rows });
            } catch (error) {
                if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Não foi possível carregar os links.");
            }
        }
        void load();
        return () => controller.abort();
    }, [query, attempt]);

    const rows = result?.query === query ? result.rows : null;
    const totals = rows?.reduce((total, row) => ({
        page_views: total.page_views + row.page_views,
        clicks: total.clicks + row.clicks,
        attributions: total.attributions + row.attributions,
    }), { page_views: 0, clicks: 0, attributions: 0 });
    const tunnels = new Map<string, number>();
    for (const row of rows ?? []) {
        const tunnel = row.tunnel ?? "Sem túnel definido";
        tunnels.set(tunnel, (tunnels.get(tunnel) ?? 0) + row.attributions);
    }

    return (
        <Card>
            <h2 className="text-lg font-bold text-slate-900">Links de transferência para WhatsApp</h2>
            <p className="mb-5 mt-1 text-sm text-slate-500">
                Instagram e Messenger · dados globais por período e túnel.
            </p>
            {error ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                    {error} <button className="ml-2 font-semibold underline" onClick={() => setAttempt(value => value + 1)}>Tentar novamente</button>
                </div>
            ) : !totals ? <Skeleton className="h-52 w-full" /> : (
                <>
                    <div className="mb-5 grid gap-4 sm:grid-cols-3">
                        <KpiCard icon={<Eye size={22} />} label="Visualizações da página" currentValue={totals.page_views} formatter={format} color="blue" />
                        <KpiCard icon={<MousePointerClick size={22} />} label="Cliques para WhatsApp" currentValue={totals.clicks} formatter={format} color="green" />
                        <KpiCard icon={<MessageCircleCheck size={22} />} label="Atribuições" currentValue={totals.attributions} formatter={format} color="purple"
                            tooltipText="Contatos que enviaram uma mensagem com o código de transferência reconhecido pelo sistema." />
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[620px] text-left text-sm">
                            <thead className="bg-slate-50 text-xs text-slate-500">
                                <tr>{["Template", "Túnel", "Visualizações", "Cliques", "Atribuições"].map(label => <th className="px-3 py-3 font-bold" key={label}>{label}</th>)}</tr>
                            </thead>
                            <tbody>
                                {rows?.map(row => (
                                    <tr key={row.template_command} className="border-t border-slate-100 text-slate-600">
                                        <td className="px-3 py-3 font-semibold text-slate-900" title={row.template_command}>{labels[row.template_command] ?? row.template_command}</td>
                                        <td className="px-3 py-3">{row.tunnel ?? "—"}</td>
                                        <td className="px-3 py-3 tabular-nums">{format(row.page_views)}</td>
                                        <td className="px-3 py-3 tabular-nums">{format(row.clicks)}</td>
                                        <td className="px-3 py-3 tabular-nums font-semibold">{format(row.attributions)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <h3 className="mb-3 mt-6 text-sm font-bold text-slate-900">Atribuições por túnel</h3>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        {[...tunnels.entries()].map(([tunnel, count]) => (
                            <div key={tunnel} className="rounded-xl border border-slate-200 px-3 py-3">
                                <div className="text-xs text-slate-500">{tunnel}</div>
                                <div className="mt-1 text-xl font-bold tabular-nums">{format(count)}</div>
                            </div>
                        ))}
                    </div>
                </>
            )}
        </Card>
    );
}

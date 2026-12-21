"use client";

import { useEffect, useState } from "react";
import { Eye, MousePointerClick, MessageCircleCheck, HelpCircle } from "lucide-react";
import { Card, InfoTooltip, Skeleton } from "@/components";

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
                    <dl className="mb-5 grid gap-4 border-y border-slate-100 py-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-slate-100">
                        <div className="sm:pr-6">
                            <dt className="flex items-center gap-2 text-xs font-medium text-slate-500"><Eye size={16} className="text-blue" /> Visualizações da página</dt>
                            <dd className="mt-1 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">{format(totals.page_views)}</dd>
                        </div>
                        <div className="sm:px-6">
                            <dt className="flex items-center gap-2 text-xs font-medium text-slate-500"><MousePointerClick size={16} className="text-green" /> Cliques para WhatsApp</dt>
                            <dd className="mt-1 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">{format(totals.clicks)}</dd>
                        </div>
                        <div className="sm:pl-6">
                            <dt className="flex items-center gap-2 text-xs font-medium text-slate-500">
                                <MessageCircleCheck size={16} className="text-purple" />
                                Atribuições
                                <InfoTooltip text="Contatos que enviaram uma mensagem com o código de transferência reconhecido pelo sistema." portal fitContent>
                                    <HelpCircle size={13} className="text-slate-400" />
                                </InfoTooltip>
                            </dt>
                            <dd className="mt-1 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">{format(totals.attributions)}</dd>
                        </div>
                    </dl>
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
                    <h3 className="mb-3 mt-5 border-t border-slate-100 pt-4 text-sm font-bold text-slate-900">Atribuições por túnel</h3>
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 lg:grid-cols-5">
                        {[...tunnels.entries()].map(([tunnel, count]) => (
                            <div key={tunnel}>
                                <dt className="text-xs text-slate-500">{tunnel}</dt>
                                <dd className="mt-1 text-xl font-bold tabular-nums">{format(count)}</dd>
                            </div>
                        ))}
                    </dl>
                </>
            )}
        </Card>
    );
}

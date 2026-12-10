// components/inbox/WhatsAppTransferMatches.tsx
"use client";

import { useState } from "react";
import { FaWhatsapp } from "react-icons/fa6";
import { LoaderCircle } from "lucide-react";

type Match = { token: string; clientId: string; name: string; phone: string | null; signals: string[] };
const labels: Record<string,string> = {
    codigo: "Link identificado", nome: "Nome", usuario: "Usuário", horario: "Horário",
    cidade: "Cidade", mensagem: "Mensagem inicial", telefone: "Telefone",
    agendamento: "Agendamento", email: "E-mail", cpf: "CPF", novo_contato: "Novo contato",
};

export default function WhatsAppTransferMatches({ threadId, onLinked }: {
    threadId: string; onLinked: () => Promise<void>;
}) {
    const [matches, setMatches] = useState<Match[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [confirming, setConfirming] = useState<string | null>(null);

    async function load() {
        setBusy(true);
        setError(null);
        try {
            const response = await fetch("/api/inbox/whatsapp-transfer?threadId=" + encodeURIComponent(threadId), { cache: "no-store" });
            const body = await response.json();
            if (!response.ok) throw new Error(body.error);
            setMatches(body.matches ?? []);
        } catch (error) {
            setError(error instanceof Error ? error.message : "Erro ao consultar vínculos.");
        } finally { setBusy(false); }
    }

    async function review(match: Match, confirm: boolean) {
        setBusy(true);
        setError(null);
        try {
            const response = await fetch("/api/inbox/whatsapp-transfer", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "review", threadId, token: match.token, clientId: match.clientId, confirm }),
            });
            const body = await response.json();
            if (!response.ok) throw new Error(body.error);
            setMatches(current => current?.filter(item => item.clientId !== match.clientId) ?? []);
            setConfirming(null);
            if (confirm) await onLinked();
        } catch (error) {
            setError(error instanceof Error ? error.message : "Erro ao revisar vínculo.");
        } finally { setBusy(false); }
    }

    return <div className="mb-5 rounded-xl border border-slate-200 p-3">
        <button type="button" disabled={busy} onClick={() => void load()}
            className="flex w-full items-center gap-2 text-left text-sm font-semibold text-slate-700 disabled:opacity-50">
            {busy ? <LoaderCircle size={16} className="animate-spin"/> : <FaWhatsapp size={16} className="text-green"/>}
            Possíveis vínculos WhatsApp
        </button>
        {error && <p role="alert" className="mt-2 text-xs text-red">{error}</p>}
        {matches?.length === 0 && <p className="mt-2 text-xs text-slate-500">Nenhum vínculo pendente.</p>}
        {matches?.map(match => <div key={match.clientId} className="mt-3 border-t border-slate-100 pt-3">
            <p className="text-sm font-semibold text-slate-900">{match.name}</p>
            <p className="text-xs text-slate-500">{match.phone ?? "Sem telefone"}</p>
            <p className="mt-1 text-xs text-slate-500">{match.signals.map(signal => labels[signal] ?? signal).join(" · ")}</p>
            {confirming === match.clientId && <p className="mt-2 text-xs font-semibold text-orange">Confirme a identidade do cliente antes de vincular.</p>}
            <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => confirming === match.clientId ? void review(match, true) : setConfirming(match.clientId)}
                    className="rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                    {confirming === match.clientId ? "Confirmar vínculo" : "Vincular"}
                </button>
                <button type="button" disabled={busy} onClick={() => confirming === match.clientId ? setConfirming(null) : void review(match, false)}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 disabled:opacity-50">
                    {confirming === match.clientId ? "Cancelar" : "Descartar"}
                </button>
            </div>
        </div>)}
    </div>;
}

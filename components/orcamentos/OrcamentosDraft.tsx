"use client";

import { useEffect, useRef, useState } from "react";
import {
    CheckCircle2,
    Circle,
    FileText,
    LoaderCircle,
    Search,
    Send,
} from "lucide-react";

import Card from "@/components/ui/Card";
import { DropdownSelect } from "@/components/ui/DropdownSelect";
import { Modal } from "@/components/ui/Modal";
import { formatSystemUserName } from "@/lib/users/formatSystemUserName";
import { budgetExpiration, budgetModels, budgetSchema, budgetUnits, currency, type BudgetPatient } from "@/lib/orcamentos/budget";

const fieldClass =
    "h-11 w-full min-w-0 rounded-xl border border-border bg-white px-3.5 text-sm text-slate-700 outline-none transition focus:border-brand placeholder:text-slate-400";
const labelClass = "mb-2 block text-xs font-semibold text-slate-600";
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

export default function OrcamentosDraft({ lockedUnit, defaultResponsible }: { lockedUnit: string | null; defaultResponsible: string }) {
    const [patientSearch, setPatientSearch] = useState("");
    const [model, setModel] = useState("fiv");
    const [unit, setUnit] = useState(lockedUnit || "");
    const [issueDate, setIssueDate] = useState(today);
    const responsible = formatSystemUserName(defaultResponsible);
    const selectedModel = budgetModels.find((option) => option.value === model) ?? budgetModels[0];
    const validUntil = budgetExpiration(issueDate, selectedModel.validityDays);

    const [patients, setPatients] = useState<BudgetPatient[]>([]);
    const [patient, setPatient] = useState<BudgetPatient | null>(null);
    const [code, setCode] = useState("");
    const [busy, setBusy] = useState<"pdf" | "send" | null>(null);
    const [searchLoading, setSearchLoading] = useState(false);
    const [searchError, setSearchError] = useState("");
    const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const searchRequest = useRef<AbortController | null>(null);
    const pending = useRef(false);
    const [searched, setSearched] = useState<"local" | "clinisys" | null>(null);
    const [attempted, setAttempted] = useState(false);
    const [saved, setSaved] = useState("");
    const [error, setError] = useState("");
    const [pdfUrl, setPdfUrl] = useState("");
    const [previewOpen, setPreviewOpen] = useState(false);
    const objectUrl = useRef("");
    useEffect(() => () => {
        if (searchTimer.current) clearTimeout(searchTimer.current);
        searchRequest.current?.abort();
    }, []);
    useEffect(() => () => { if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); }, []);

    const candidate = { code, record: patient?.record ?? "", model, unit, issueDate, responsible };
    const snapshot = JSON.stringify(candidate);
    const fields = budgetSchema.shape;
    const patientReady = fields.record.safeParse(candidate.record).success && fields.code.safeParse(code).success;
    const identificationReady = fields.model.safeParse(model).success && fields.unit.safeParse(unit).success && fields.responsible.safeParse(responsible).success;
    const datesReady = fields.issueDate.safeParse(issueDate).success;
    const summaryChecks = [
        { ready: patientReady, label: patientReady ? "Paciente selecionado" : "Selecionar paciente" },
        { ready: identificationReady, label: identificationReady ? "Identificação preenchida" : "Conferir identificação e unidade" },
        { ready: datesReady, label: datesReady ? "Data válida" : "Conferir data de emissão" },
    ];

    function cancelPatientSearch() {
        if (searchTimer.current) clearTimeout(searchTimer.current);
        searchTimer.current = null;
        searchRequest.current?.abort();
        searchRequest.current = null;
    }

    async function searchPatients(term: string, source: "local" | "clinisys") {
        if (pending.current || attempted || term.trim().length < 3) return;
        cancelPatientSearch();
        const controller = new AbortController();
        searchRequest.current = controller;
        setSearchLoading(true);
        setSearchError("");
        setSearched(null);
        setPatients([]);
        try {
            const response = await fetch("/api/orcamentos", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "search", q: term.trim(), source }),
                signal: controller.signal,
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Não foi possível buscar pacientes.");
            if (controller.signal.aborted) return;
            setPatients(data.patients);
            setSearched(source);
        } catch (err) {
            if (controller.signal.aborted) return;
            setSearchError(err instanceof Error ? err.message : "Não foi possível buscar pacientes.");
            if (source === "clinisys") setSearched("local");
        } finally {
            if (!controller.signal.aborted) setSearchLoading(false);
        }
    }

    function changePatientSearch(value: string) {
        cancelPatientSearch();
        setPatientSearch(value);
        setPatients([]);
        setSearched(null);
        setSearchError("");
        // Selecting another patient must not leave the previous patient's budget active.
        setPatient(null);
        setCode("");
        setError("");
        const term = value.trim();
        setSearchLoading(term.length >= 3);
        if (term.length >= 3) {
            searchTimer.current = setTimeout(() => void searchPatients(term, "local"), 300);
        }
    }

    function selectPatient(result: BudgetPatient) {
        if (pending.current || attempted) return;
        if (patient?.record !== result.record) {
            setCode("HUB-" + crypto.randomUUID());
            setUnit(lockedUnit || (budgetUnits.some((option) => option.value === result.unit) ? result.unit : ""));
        }
        cancelPatientSearch();
        setSearchLoading(false);
        setSearchError("");
        setPatient(result);
        setPatientSearch(result.name);
        setPatients([]);
        setSearched(null);
        setError("");
    }

    function resetBudget() {
        cancelPatientSearch();
        setSearchLoading(false);
        setSearchError("");
        setPatientSearch("");
        setPatients([]);
        setPatient(null);
        setCode("");
        setSearched(null);
        setAttempted(false);
        setSaved("");
        setError("");
        setUnit(lockedUnit || "");
        setIssueDate(today());
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
        objectUrl.current = "";
        setPdfUrl("");
        setPreviewOpen(false);
    }

    async function submitBudget(action: "pdf" | "send") {
        if (pending.current) return;
        setError("");
        const parsed = budgetSchema.safeParse(candidate);
        if (!parsed.success) {
            setError("Selecione o paciente, o modelo e a unidade e confira a data de emissão.");
            return;
        }
        pending.current = true;
        if (action === "send") setAttempted(true);
        setBusy(action);
        try {
            const response = await fetch("/api/orcamentos", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action, budget: parsed.data }),
            });
            if (!response.ok) {
                const data = await response.json().catch(() => null);
                throw new Error(data?.error || "Não foi possível concluir a operação.");
            }
            if (action === "pdf") {
                if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
                const url = URL.createObjectURL(await response.blob());
                objectUrl.current = url;
                setPdfUrl(url);
                setPreviewOpen(true);
            } else setSaved(snapshot);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Não foi possível concluir a operação.");
        } finally {
            pending.current = false;
            setBusy(null);
        }
    }


    return (
        <main className="h-full w-full overflow-y-auto bg-background px-4 py-5 md:px-8 md:py-8">
            <div className="mx-auto max-w-7xl space-y-6 pb-12">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
                    Orçamentos
                </h1>

                <form onSubmit={(event) => event.preventDefault()} className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
                    <div className="min-w-0 space-y-6">
                        <Card>
                            <h2 className="text-lg font-bold text-slate-900">1. Paciente</h2>
                            <div className="mt-5">
                                <DropdownSelect
                                    value={patient?.record ?? ""}
                                    onChange={(value) => {
                                        if (value === "clinisys-search") {
                                            void searchPatients(patientSearch, "clinisys");
                                            return;
                                        }
                                        const result = patients.find((entry) => entry.record === value);
                                        if (result) selectPatient(result);
                                    }}
                                    options={[
                                        ...patients.map((result) => ({
                                            value: result.record, label: result.name,
                                            description: "Prontuário " + result.record + " · " + result.unitName,
                                        })),
                                        ...(searched === "local" && !patients.length ? [{
                                            value: "clinisys-search", label: "Buscar no Clinisys",
                                            description: "Nenhum paciente encontrado no Hub", keepOpen: true,
                                        }] : []),
                                    ]}
                                    searchable searchValue={patientSearch} onSearchChange={changePatientSearch}
                                    searchPlaceholder="Digite nome, CPF, telefone, e-mail ou prontuário"
                                    icon={<Search size={16} />}
                                    loading={searchLoading} loadingLabel="Buscando pacientes..."
                                    emptyLabel={patientSearch.trim().length < 3 ? "Digite pelo menos três caracteres." : patient ? "Paciente selecionado." : searchError || "Nenhum paciente encontrado."}
                                    disabled={!!busy || attempted} widthClassName="w-full" dropdownWidthClassName="w-full"
                                    dynamic
                                />
                                {searchError && <p className="mt-2 text-xs text-red-600">{searchError}</p>}
                            </div>
                            {patient && <div className="mt-4 grid gap-3 rounded-xl border border-dashed border-border bg-slate-50 p-4 text-sm sm:grid-cols-2">
                                <div>
                                    <p className="text-xs font-medium text-slate-500">Paciente selecionado</p>
                                    <p className="mt-1 font-semibold text-slate-700">{patient?.name ?? "Nenhum"}</p>
                                </div>
                                <div>
                                    <p className="text-xs font-medium text-slate-500">Prontuário Clinisys</p>
                                    <p className="mt-1 font-semibold text-slate-700">{patient?.record ?? "—"}</p>
                                </div>
                            </div>}
                        </Card>

                        <Card>
                            <h2 className="text-lg font-bold text-slate-900">2. Modelo e identificação</h2>
                            <div className="mt-5 grid gap-4 sm:grid-cols-2">
                                <div className="sm:col-span-2">
                                    <label className={labelClass}>Modelo de orçamento</label>
                                    <DropdownSelect
                                        value={model}
                                        onChange={setModel}
                                        options={[...budgetModels]} disabled={!!busy}
                                        widthClassName="w-full"
                                    />
                                </div>
                                <div className="sm:col-span-2">
                                    <label htmlFor="orcamentos-unidade" className={labelClass}>Unidade</label>
                                    <DropdownSelect value={unit} onChange={setUnit} options={budgetUnits.filter((option) => !lockedUnit || option.value === lockedUnit)} placeholder="Selecionar unidade" disabled={!!busy || lockedUnit !== null} widthClassName="w-full" />
                                </div>
                                <div>
                                    <label htmlFor="orcamentos-data" className={labelClass}>Data de emissão</label>
                                    <input id="orcamentos-data" type="date" disabled={!!busy} className={fieldClass} value={issueDate} onChange={(event) => setIssueDate(event.target.value)} />
                                </div>
                                <div>
                                    <label htmlFor="orcamentos-validade" className={labelClass}>Validade</label>
                                    <input id="orcamentos-validade" type="date" className={fieldClass} value={validUntil} readOnly />
                                </div>
                                <div className="sm:col-span-2">
                                    <label htmlFor="orcamentos-responsavel" className={labelClass}>Responsável pela emissão</label>
                                    <input id="orcamentos-responsavel" className={fieldClass} readOnly value={responsible} />
                                </div>
                            </div>
                        </Card>

                        <Card>
                            <h2 className="text-lg font-bold text-slate-900">3. Condições do modelo oficial</h2>
                            <div className="mt-5 rounded-xl border border-border bg-slate-50 p-4 text-sm">
                                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-900">
                                    <span>{selectedModel.baseDescription}</span>
                                    <span>{currency.format(selectedModel.basePrice)}</span>
                                </div>
                                <p className="mt-3 text-slate-600">{selectedModel.conditions}</p>
                                <p className="mt-2 text-xs text-slate-500">Os valores, a validade e as condições são definidos pelo PDF oficial do modelo.</p>
                            </div>
                        </Card>
                    </div>

                    <div className="min-w-0 space-y-6 xl:sticky xl:top-2">
                        <Card>
                            <h2 className="text-lg font-bold text-slate-900">Resumo do orçamento</h2>
                            <div className="mt-4">
                                <p className="text-xs font-medium text-slate-500">Paciente</p>
                                <p className="mt-1 break-words text-sm font-semibold text-slate-900">{patient?.name ?? "Nenhum paciente selecionado"}</p>
                                <p className="mt-1 break-words text-xs text-slate-500">
                                    {budgetModels.find((option) => option.value === model)?.label ?? "Modelo não selecionado"}
                                    {" · "}
                                    {budgetUnits.find((option) => option.value === unit)?.label ?? "Unidade não selecionada"}
                                </p>
                            </div>
                            <div className="mt-4 border-t border-border pt-4">
                                <p className="text-xs font-medium text-slate-500">Valor do tratamento</p>
                                <p className="mt-1 break-words text-2xl font-bold tracking-tight tabular-nums text-green">{currency.format(selectedModel.basePrice)}</p>
                                <p className="mt-2 text-xs text-slate-500">Medicações e TED cobradas separadamente, conforme o modelo.</p>
                            </div>
                            <ul className="mt-4 space-y-2 border-t border-border pt-4 text-xs">
                                {summaryChecks.map(({ ready, label }) => (
                                    <li key={label} className={`flex items-center gap-2 ${ready ? "text-green" : "text-slate-500"}`}>
                                        {ready ? <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" /> : <Circle size={16} className="shrink-0" aria-hidden="true" />}
                                        <span>{label}</span>
                                    </li>
                                ))}
                            </ul>
                            <button type="button" onClick={() => submitBudget("pdf")} disabled={!!busy || !patient} className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
                                {busy === "pdf" ? <LoaderCircle size={16} className="animate-spin" /> : <FileText size={16} />} Gerar PDF
                            </button>
                            <button type="button" onClick={() => submitBudget("send")} disabled={!!busy || !patient} className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50">
                                {busy === "send" ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />} {saved ? "Atualizar no Clinisys" : "Salvar e enviar ao Clinisys"}
                            </button>
                            {saved && <p role="status" className={snapshot === saved ? "mt-3 rounded-xl bg-green-soft p-3 text-sm text-green" : "mt-3 rounded-xl bg-orange-soft p-3 text-sm text-orange"}>{snapshot === saved ? "Orçamento salvo no Clinisys." : "Alterações ainda não enviadas."} O reenvio utiliza o mesmo código.</p>}
                            {attempted && !saved && <p className="mt-3 text-xs text-slate-500">Em caso de falha, reenvie com o mesmo código para evitar duplicidade.</p>}
                            {error && <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
                            {patient && <button type="button" disabled={!!busy} onClick={() => { if (window.confirm("Iniciar outro orçamento? As alterações não enviadas serão descartadas.")) resetBudget(); }} className="mt-4 w-full rounded-xl border border-border bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Novo orçamento</button>}
                        </Card>
                    </div>
                </form>
                <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} ariaLabelledBy="orcamentos-pdf-title">
                    <div className="flex h-full flex-col gap-4 p-4 md:p-6">
                        <div className="flex flex-wrap items-center gap-3 pr-10">
                            <h2 id="orcamentos-pdf-title" className="text-lg font-bold text-slate-900">PDF do orçamento</h2>
                            {pdfUrl && <a href={pdfUrl} download={code + ".pdf"} className="rounded-xl border border-border px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Baixar PDF</a>}
                        </div>
                        {pdfUrl && <iframe title="PDF do orçamento" src={pdfUrl} className="min-h-0 flex-1 rounded-xl border border-border" />}
                    </div>
                </Modal>
            </div>
        </main>
    );
}

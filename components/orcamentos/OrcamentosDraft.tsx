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

import { InitialsAvatar } from "@/components/conversations/InitialsAvatar";
import Card from "@/components/ui/Card";
import { CalendarDatePicker } from "@/components/ui/CalendarDatePicker";
import { DropdownSelect } from "@/components/ui/DropdownSelect";
import { Modal } from "@/components/ui/Modal";
import { formatSystemUserName } from "@/lib/users/formatSystemUserName";
import { brazilianDate, budgetExpiration, budgetModels, budgetSchema, budgetUnits, currency, type BudgetPatient } from "@/lib/orcamentos/budget";

const fieldClass =
    "h-11 w-full min-w-0 rounded-xl border border-border bg-white px-3.5 text-sm text-slate-700 outline-none transition focus:border-brand placeholder:text-slate-400";
const labelClass = "mb-2 block text-xs font-semibold text-slate-600";
const paymentOptions = [
    { value: "", label: "Não definido" },
    { value: "Pix", label: "Pix" },
    { value: "Cartão de crédito", label: "Cartão de crédito" },
    { value: "Cartão de débito", label: "Cartão de débito" },
    { value: "Boleto", label: "Boleto" },
    { value: "Dinheiro", label: "Dinheiro" },
    { value: "custom", label: "Outro / pagamento combinado" },
];
const installmentOptions = [
    { value: "", label: "Não definido" },
    { value: "À vista", label: "À vista" },
    ...Array.from({ length: 11 }, (_, index) => {
        const count = index + 2;
        return { value: `${count}x`, label: `${count} parcelas` };
    }),
    { value: "custom", label: "Condições personalizadas" },
];
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

function patientDisplayName(value: string) {
    const name = value.trim().replace(/^[`´\s]+/, "").replace(/\s+/g, " ");
    const particles = new Set(["da", "das", "de", "do", "dos", "e"]);
    return name.split(" ").map((word, index) => {
        const lower = word.toLocaleLowerCase("pt-BR");
        if (index > 0 && particles.has(lower)) return lower;
        if (word !== word.toLocaleUpperCase("pt-BR") && word !== lower) return word;
        return lower.replace(/(^|[-'’])\p{L}/gu, letter => letter.toLocaleUpperCase("pt-BR"));
    }).join(" ");
}

function patientPhone(value: string) {
    const digits = value.replace(/\D/g, "");
    const normalized = (digits.length === 12 || digits.length === 13) && digits.startsWith("55") ? digits.slice(2) : digits;
    return normalized.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
}

export default function OrcamentosDraft({ lockedUnit, defaultResponsible }: { lockedUnit: string | null; defaultResponsible: string }) {
    const [patientSearch, setPatientSearch] = useState("");
    const [model, setModel] = useState("fiv");
    const [unit, setUnit] = useState(lockedUnit || "");
    const [issueDate, setIssueDate] = useState(today);
    const responsible = formatSystemUserName(defaultResponsible);
    const selectedModel = budgetModels.find((option) => option.value === model) ?? budgetModels[0];
    const validUntil = budgetExpiration(issueDate, selectedModel.validityDays);
    const [paymentOption, setPaymentOption] = useState<string>(budgetModels[0].defaultPaymentMethod);
    const [customPayment, setCustomPayment] = useState("");
    const [installmentOption, setInstallmentOption] = useState<string>(budgetModels[0].defaultInstallments);
    const [customInstallments, setCustomInstallments] = useState("");
    const [notes, setNotes] = useState<string>(budgetModels[0].defaultNotes);
    const paymentMethod = paymentOption === "custom" ? customPayment.trim() : paymentOption;
    const installments = installmentOption === "custom" ? customInstallments.trim() : installmentOption;
    const customTermsReady = (paymentOption !== "custom" || !!paymentMethod) && (installmentOption !== "custom" || !!installments);

    function resetCommercialFields(template: typeof selectedModel) {
        setPaymentOption(template.defaultPaymentMethod);
        setCustomPayment("");
        setInstallmentOption(template.defaultInstallments);
        setCustomInstallments("");
        setNotes(template.defaultNotes);
    }

    function changeModel(value: string) {
        if (value === model) return;
        const next = budgetModels.find((option) => option.value === value);
        if (!next) return;
        setModel(value);
        resetCommercialFields(next);
    }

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

    const candidate = { code, record: patient?.record ?? "", model, unit, issueDate, responsible, paymentMethod, installments, notes };
    const snapshot = JSON.stringify(candidate);
    const fields = budgetSchema.shape;
    const patientReady = fields.record.safeParse(candidate.record).success && fields.code.safeParse(code).success;
    const identificationReady = fields.model.safeParse(model).success && fields.unit.safeParse(unit).success && fields.responsible.safeParse(responsible).success;
    const datesReady = fields.issueDate.safeParse(issueDate).success;
    const commercialReady = customTermsReady && fields.paymentMethod.safeParse(paymentMethod).success && fields.installments.safeParse(installments).success && fields.notes.safeParse(notes).success;
    const summaryChecks = [
        { ready: patientReady, label: patientReady ? "Paciente selecionado" : "Selecionar paciente" },
        { ready: identificationReady, label: identificationReady ? "Identificação preenchida" : "Conferir identificação e unidade" },
        { ready: datesReady, label: datesReady ? "Data válida" : "Conferir data de emissão" },
        ...(!commercialReady ? [{ ready: false, label: "Conferir condições comerciais" }] : []),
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
        setPatientSearch(patientDisplayName(result.name));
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
        resetCommercialFields(selectedModel);
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
        objectUrl.current = "";
        setPdfUrl("");
        setPreviewOpen(false);
    }

    async function submitBudget(action: "pdf" | "send") {
        if (pending.current) return;
        setError("");
        if (!customTermsReady) {
            setError("Preencha as condições comerciais personalizadas ou selecione outra opção.");
            return;
        }
        const parsed = budgetSchema.safeParse(candidate);
        if (!parsed.success) {
            setError("Selecione o paciente, o modelo e a unidade e confira a data de emissão e as condições comerciais.");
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
        <main className="h-full w-full overflow-y-auto bg-white px-4 py-5 md:px-8 md:py-8">
            <div className="mx-auto max-w-7xl space-y-6 pb-12">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
                    Orçamentos
                </h1>

                <form onSubmit={(event) => event.preventDefault()} className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
                    <div className="min-w-0 space-y-6">
                        <section aria-label="Paciente">
                            <div>
                                <span className={labelClass}>Paciente</span>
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
                                            value: result.record, label: patientDisplayName(result.name),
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
                                    dynamic optionTone="primary"
                                />
                                {searchError && <p className="mt-2 text-xs text-red-600">{searchError}</p>}
                            </div>
                            {patient && (
                                <Card key={patient.record} className="mt-4 animate-modal-pop space-y-3 text-sm motion-reduce:!animate-none">
                                    <div className="flex min-w-0 items-center gap-3">
                                        <InitialsAvatar name={patientDisplayName(patient.name)} conversationState={null} />
                                        <div className="min-w-0">
                                            <p className="text-xs font-medium text-slate-500">Paciente selecionado</p>
                                            <p className="break-words text-base font-bold text-slate-900">{patientDisplayName(patient.name)}</p>
                                        </div>
                                    </div>
                                    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                                        {[
                                            { label: "Prontuário Clinisys", value: patient.record },
                                            { label: "Unidade de cadastro", value: patient.unitName },
                                            { label: "Data de cadastro", value: patient.registeredOn ? brazilianDate(patient.registeredOn) : null },
                                            { label: "Telefone", value: patient.phone ? patientPhone(patient.phone) : null },
                                            { label: "E-mail", value: patient.email },
                                        ].filter(item => item.value).map(item => (
                                            <div key={item.label} className="min-w-0">
                                                <dt className="text-xs font-medium text-slate-500">{item.label}</dt>
                                                <dd className="mt-1 break-words font-semibold text-slate-700">{item.value}</dd>
                                            </div>
                                        ))}
                                    </dl>
                                </Card>
                            )}
                        </section>

                        <section aria-label="Modelo e identificação">
                            <div className="grid gap-4 sm:grid-cols-2">
                                <div className="sm:col-span-2">
                                    <label className={labelClass}>Modelo de orçamento</label>
                                    <DropdownSelect
                                        value={model}
                                        onChange={changeModel}
                                        options={[...budgetModels]} disabled={!!busy}
                                        widthClassName="w-full"
                                    />
                                </div>
                                <div className="sm:col-span-2">
                                    <label htmlFor="orcamentos-unidade" className={labelClass}>Unidade</label>
                                    <DropdownSelect value={unit} onChange={setUnit} options={budgetUnits.filter((option) => !lockedUnit || option.value === lockedUnit)} placeholder="Selecionar unidade" disabled={!!busy || lockedUnit !== null} widthClassName="w-full" />
                                </div>
                                <div>
                                    <span className={labelClass}>Data de emissão</span>
                                    <CalendarDatePicker value={issueDate} onChange={setIssueDate} disabled={!!busy} />
                                </div>
                                <div>
                                    <span className={labelClass}>Validade</span>
                                    <CalendarDatePicker value={validUntil} onChange={() => {}} disabled clearable={false} align="right" />
                                </div>
                                <div className="sm:col-span-2">
                                    <label htmlFor="orcamentos-responsavel" className={labelClass}>Responsável pela emissão</label>
                                    <input id="orcamentos-responsavel" className={fieldClass} readOnly value={responsible} />
                                </div>
                            </div>
                        </section>

                        <section aria-label="Condições comerciais">
                            <Card>
                                <div className="flex flex-wrap items-center justify-between gap-3 text-sm font-semibold text-slate-900">
                                    <span>{selectedModel.baseDescription}</span>
                                    <span className="shrink-0 tabular-nums">{currency.format(selectedModel.basePrice)}</span>
                                </div>
                                <p className="mt-2 text-sm text-slate-600">{selectedModel.conditions}</p>
                            </Card>
                            <div className="mt-5 grid gap-4 sm:grid-cols-2">
                                <div className="min-w-0">
                                    <label className={labelClass}>Forma de pagamento <span className="font-medium text-slate-400">(opcional)</span></label>
                                    <DropdownSelect value={paymentOption} onChange={(value) => { setPaymentOption(value); setCustomPayment(""); }} options={paymentOptions} disabled={!!busy} widthClassName="w-full" dynamic />
                                    {paymentOption === "custom" && (
                                        <div className="mt-3">
                                            <label htmlFor="orcamentos-pagamento" className={labelClass}>Detalhar pagamento</label>
                                            <input id="orcamentos-pagamento" className={fieldClass} placeholder="Ex.: entrada via Pix + cartão" maxLength={200} disabled={!!busy} value={customPayment} onChange={(event) => setCustomPayment(event.target.value)} />
                                        </div>
                                    )}
                                </div>
                                <div className="min-w-0">
                                    <label className={labelClass}>Parcelamento <span className="font-medium text-slate-400">(opcional)</span></label>
                                    <DropdownSelect value={installmentOption} onChange={(value) => { setInstallmentOption(value); setCustomInstallments(""); }} options={[{ value: selectedModel.defaultInstallments, label: selectedModel.defaultInstallments }, ...installmentOptions]} disabled={!!busy} widthClassName="w-full" dynamic />
                                    {installmentOption === "custom" && (
                                        <div className="mt-3">
                                            <label htmlFor="orcamentos-parcelamento" className={labelClass}>Detalhar parcelamento</label>
                                            <input id="orcamentos-parcelamento" className={fieldClass} placeholder="Ex.: entrada + 6 parcelas, juros negociados" maxLength={200} disabled={!!busy} value={customInstallments} onChange={(event) => setCustomInstallments(event.target.value)} />
                                        </div>
                                    )}
                                </div>
                                <div className="sm:col-span-2">
                                    <label htmlFor="orcamentos-observacoes" className={labelClass}>Observações <span className="font-medium text-slate-400">(opcional)</span></label>
                                    <textarea id="orcamentos-observacoes" rows={4} className="w-full rounded-xl border border-border bg-white px-3.5 py-3 text-sm text-slate-700 outline-none transition focus:border-brand placeholder:text-slate-400" placeholder="Ex.: condições negociadas, juros, prazos ou informações adicionais" maxLength={4000} disabled={!!busy} value={notes} onChange={(event) => setNotes(event.target.value)} />
                                </div>
                                <div className="sm:col-span-2 flex justify-end">
                                    <button type="button" onClick={() => resetCommercialFields(selectedModel)} disabled={!!busy} className="cursor-pointer text-xs font-semibold text-brand hover:underline disabled:opacity-50 disabled:cursor-not-allowed">Restaurar padrão do modelo</button>
                                </div>
                            </div>
                        </section>
                    </div>

                    <aside className="min-w-0 xl:sticky xl:top-2">
                        <Card>
                            <h2 className="text-lg font-bold text-slate-900">Resumo do orçamento</h2>
                            <div className="mt-4">
                                <p className="text-xs font-medium text-slate-500">Paciente</p>
                                <p className="mt-1 break-words text-sm font-semibold text-slate-900">{patient ? patientDisplayName(patient.name) : "Nenhum paciente selecionado"}</p>
                                <p className="mt-1 break-words text-xs text-slate-500">
                                    {budgetModels.find((option) => option.value === model)?.label ?? "Modelo não selecionado"}
                                    {" · "}
                                    {budgetUnits.find((option) => option.value === unit)?.label ?? "Unidade não selecionada"}
                                </p>
                            </div>
                            <div className="mt-4">
                                <p className="text-xs font-medium text-slate-500">Valor do tratamento</p>
                                <p className="mt-1 break-words text-2xl font-bold tracking-tight tabular-nums text-green">{currency.format(selectedModel.basePrice)}</p>
                            </div>
                            <ul className="mt-4 space-y-2 text-xs">
                                {summaryChecks.map(({ ready, label }) => (
                                    <li key={label} className={`flex items-center gap-2 ${ready ? "text-green" : "text-slate-500"}`}>
                                        {ready ? <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" /> : <Circle size={16} className="shrink-0" aria-hidden="true" />}
                                        <span>{label}</span>
                                    </li>
                                ))}
                            </ul>
                            <button type="button" onClick={() => submitBudget("pdf")} disabled={!!busy || !patient} className="cursor-pointer mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
                                {busy === "pdf" ? <LoaderCircle size={16} className="animate-spin" /> : <FileText size={16} />} Gerar PDF
                            </button>
                            <button type="button" onClick={() => submitBudget("send")} disabled={!!busy || !patient} className="cursor-pointer mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50">
                                {busy === "send" ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />} {saved ? "Atualizar no Clinisys" : "Salvar e enviar ao Clinisys"}
                            </button>
                            {saved && <p role="status" className={snapshot === saved ? "mt-3 rounded-xl bg-green-soft p-3 text-sm text-green" : "mt-3 rounded-xl bg-orange-soft p-3 text-sm text-orange"}>{snapshot === saved ? "Orçamento salvo no Clinisys." : "Alterações ainda não enviadas."} O reenvio utiliza o mesmo código.</p>}
                            {attempted && !saved && <p className="mt-3 text-xs text-slate-500">Em caso de falha, reenvie com o mesmo código para evitar duplicidade.</p>}
                            {error && <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
                        </Card>
                        <div
                            aria-hidden={!patient}
                            inert={!patient}
                            className={`grid transition-[grid-template-rows,opacity] duration-300 ease-in-out motion-reduce:transition-none ${patient ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
                        >
                            <div className="min-h-0 overflow-hidden">
                                <div className="pt-4">
                                    <button type="button" disabled={!!busy || !patient} onClick={() => { if (window.confirm("Iniciar outro orçamento? As alterações não enviadas serão descartadas.")) resetBudget(); }} className="cursor-pointer w-full rounded-xl border border-border bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed">Novo orçamento</button>
                                </div>
                            </div>
                        </div>
                    </aside>
                </form>
                <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} ariaLabelledBy="orcamentos-pdf-title">
                    <div className="flex h-full flex-col gap-4 p-4 md:p-6">
                        <div className="flex flex-wrap items-center gap-3 pr-10">
                            <h2 id="orcamentos-pdf-title" className="text-lg font-bold text-slate-900">PDF do orçamento</h2>
                            {pdfUrl && <a href={pdfUrl} download={code + ".pdf"} className="cursor-pointer rounded-xl border border-border px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Baixar PDF</a>}
                        </div>
                        {pdfUrl && <iframe title="PDF do orçamento" src={pdfUrl} className="min-h-0 flex-1 rounded-xl border border-border" />}
                    </div>
                </Modal>
            </div>
        </main>
    );
}

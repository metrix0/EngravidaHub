"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarCheck2, LoaderCircle, PencilLine, Plus, Trash2, X } from "lucide-react";
import { DataTable, DropdownSelect, Modal, SearchFilter, Skeleton, type DataTableColumn } from "@/components";
import FilterButton from "@/components/ui/FilterButton";
import { SCHEDULING_TIME_OPTIONS } from "@/lib/scheduling/options";
import { normalizeRaName, type RaRule, type RaRules } from "@/lib/scheduling/raAvailability";
import type { SchedulingDoctorOption, SchedulingUnitOption } from "@/types/scheduling";

type Filter = { rules: RaRules; revision: number };
type TimeRange = { start: string; end: string };
type DayDraft = { enabled: boolean; ranges: TimeRange[]; morning: string; afternoon: string };
type RuleRow = { unit: string; doctor: string; label: string; rule: RaRule };
const days = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const dayOrder = [1, 2, 3, 4, 5, 6, 0];
const shortDays = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const inputClass = "h-10 w-full rounded-xl border border-border px-3 text-sm outline-none focus:ring-2 focus:ring-brand/30";
const primary = "flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white disabled:opacity-50";
const pretty = (value: string) => value.replace(/\b\w/g, letter => letter.toUpperCase());


function clockMinutes(clock: string): number{return Number(clock.slice(0,2))*60+Number(clock.slice(3,5))}

function formatClock(value: number): string{return String(Math.floor(value/60)).padStart(2,"0")+":"+String(value%60).padStart(2,"0")}

function toRanges(starts: string[], duration: number): TimeRange[]{const result: TimeRange[] = [];for(const time of [...new Set(starts)].sort()){const previous=result.at(-1);if(previous&&clockMinutes(time)-clockMinutes(previous.end)===duration)previous.end=time;else result.push({start:time,end:time});}return result}

function fromRanges(ranges: TimeRange[], duration: number): string[]{const result=new Set<string>();for(const range of ranges){if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(range.start)||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(range.end))throw Error("Preencha o início e o fim.");const start=clockMinutes(range.start),end=clockMinutes(range.end);if(end<start)throw Error("O fim deve ser igual ou posterior ao início.");if((end-start)%duration!==0)throw Error("O último horário não coincide com a duração da consulta.");for(let time=start;time<=end;time+=duration)result.add(formatClock(time));}if(result.size>96)throw Error("Máximo de 96 horários por dia.");return [...result].sort()}

function timeOptions(query: string) {
    const complete = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(query);
    const options = SCHEDULING_TIME_OPTIONS.filter(option => complete || option.value.includes(query));
    if (complete && !options.some(option => option.value === query)) options.push({ value: query, label: query });
    return options.sort((a, b) => a.value.localeCompare(b.value));
}
const compactTimeClass = "w-[112px] [&>div:first-child]:h-8! [&>div:first-child]:rounded-lg! [&>div:first-child]:px-2! [&>div:first-child]:gap-1! [&>div:first-child]:text-xs! [&>div:first-child]:shadow-none! [&>div:first-child>button]:h-6! [&>div:first-child>button]:w-5!";

export default function RaFilterSettings() {
    const [filter, setFilter] = useState<Filter | null>(null);
    const [units, setUnits] = useState<SchedulingUnitOption[]>([]);
    const [doctors, setDoctors] = useState<SchedulingDoctorOption[]>([]);
    const [unit, setUnit] = useState("");
    const [doctorSelection, setDoctorSelection] = useState<string[] | null>(null);
    const [draft, setDraft] = useState<DayDraft[]>([]);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [confirmation, setConfirmation] = useState<"save" | "remove" | null>(null);
    const [loading, setLoading] = useState(true);
    const [editing, setEditing] = useState(false);
    const [unitFilter, setUnitFilter] = useState("");
    const [search, setSearch] = useState("");
    const [limitAppointments, setLimitAppointments] = useState(false);
    const [formError, setFormError] = useState("");

    useEffect(() => {
        let active = true;
        void (async () => {
            try {
                const [response, options] = await Promise.all([
                    fetch("/api/inbox/ra-filter", { cache: "no-store" }),
                    fetch("/api/scheduling/options", { cache: "no-store" }),
                ]);
                const data = await response.json();
                if (!response.ok) throw new Error(data.error ?? "Erro ao carregar o filtro RA.");
                if (!active) return;
                setFilter(data);
                if (options.ok) {
                    const list = await options.json();
                    if (active) { setUnits(list.units ?? []); setDoctors(list.doctors ?? []); }
                } else if (active) setError("Não foi possível carregar os médicos disponíveis. As regras existentes continuam editáveis.");
            } catch (cause) {
                if (active) setError(cause instanceof Error ? cause.message : "Erro ao carregar o filtro RA.");
            } finally { if (active) setLoading(false); }
        })();
        return () => { active = false; };
    }, []);

    const unitOptions = useMemo(() => {
        const values = new Map<string, string>();
        for (const name of Object.keys(filter?.rules ?? {})) values.set(name, pretty(name));
        for (const item of units) values.set(normalizeRaName(item.name), item.name);
        return [...values].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
    }, [filter, units]);

    const doctorsByUnit = useMemo(() => {
        const values = new Map<string, Map<string, string>>();
        function add(unitName: string, doctorName: string, label: string) {
            if (!values.has(unitName)) values.set(unitName, new Map());
            values.get(unitName)!.set(doctorName, label);
        }
        for (const [unitName, entries] of Object.entries(filter?.rules ?? {})) {
            for (const doctorName of Object.keys(entries)) add(unitName, doctorName, pretty(doctorName));
        }
        for (const doctor of doctors) {
            const linkedUnit = units.find(item => item.id === doctor.unit_id);
            if (!linkedUnit) continue;
            const unitName = normalizeRaName(linkedUnit.name);
            const doctorName = normalizeRaName(doctor.name);
            add(unitName, doctorName, doctor.name);
        }
        return values;
    }, [filter, units, doctors]);

    const doctorOptions = [...(doctorsByUnit.get(unit) ?? new Map<string, string>())]
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
    const selectedDoctors = doctorOptions.map(option => option.value).filter(value => doctorSelection === null || doctorSelection.includes(value));
    const existingCount = selectedDoctors.filter(value => Boolean(filter?.rules[unit]?.[value])).length;
    const hasScope = Boolean(unit && selectedDoctors.length);

    function selectScope(nextUnit: string, nextSelection: string[] | null) {
        const names = [...(doctorsByUnit.get(nextUnit)?.keys() ?? [])].filter(name => nextSelection === null || nextSelection.includes(name));
        const rules = names.map(name => filter?.rules[nextUnit]?.[name]);
        const rule = rules.length && rules.every(item => JSON.stringify(item) === JSON.stringify(rules[0])) ? rules[0] : undefined;
        setUnit(nextUnit);
        setDoctorSelection(nextSelection);
        setDraft(days.map((_, day) => ({
            enabled: rule?.days[day] !== undefined,
            ranges: toRanges(rule?.days[day] ?? [], rule?.duration ?? 45),
            morning: rule?.quotas?.[day]?.morning?.toString() ?? "",
            afternoon: rule?.quotas?.[day]?.afternoon?.toString() ?? "",
        })));
        setLimitAppointments(Object.values(rule?.quotas ?? {}).some(quota => quota?.morning !== undefined || quota?.afternoon !== undefined));
        setFormError(""); setNotice("");
    }

    function openEditor(nextUnit = "", selection: string[] | null = null) {
        selectScope(nextUnit, selection);
        setConfirmation(null);
        setEditing(true);
    }

    function changeDay(day: number, patch: Partial<DayDraft>) {
        setDraft(current => current.map((entry, index) => index === day ? { ...entry, ...patch } : entry));
        setNotice(""); setFormError("");
    }

    function changeRange(day: number, index: number, patch: Partial<TimeRange>) {
        changeDay(day, { ranges: draft[day].ranges.map((range, i) => i === index ? { ...range, ...patch } : range) });
    }

    async function save(remove = false) {
        if (!filter || !unit || !selectedDoctors.length || saving) return;
        setConfirmation(null);
        setFormError(""); setNotice("");
        const rules = structuredClone(filter.rules);
        if (remove) {
            for (const doctor of selectedDoctors) if (rules[unit]) delete rules[unit][doctor];
            if (rules[unit] && !Object.keys(rules[unit]).length) delete rules[unit];
        } else {
            const quotas: NonNullable<RaRule["quotas"]> = {};
            if (limitAppointments) {
                for (const [day, entry] of draft.entries()) {
                    for (const period of ["morning", "afternoon"] as const) {
                        if (entry[period] === "") continue;
                        const quota = Number(entry[period]);
                        if (!Number.isInteger(quota) || quota < 0 || quota > 96) { setFormError(days[day] + ": informe um limite entre 0 e 96."); return; }
                        quotas[day] = { ...quotas[day], [period]: quota };
                    }
                }
            }
            rules[unit] = { ...rules[unit] };
            for (const doctor of selectedDoctors) {
                const duration = filter.rules[unit]?.[doctor]?.duration ?? 45;
                const rule: RaRule = { duration, days: {} };
                if (Object.keys(quotas).length) rule.quotas = quotas;
                for (const [day, entry] of draft.entries()) {
                    if (!entry.enabled) continue;
                    try {
                        rule.days[day] = fromRanges(entry.ranges, duration);
                    } catch (cause) {
                        setFormError(days[day] + " — " + (doctorsByUnit.get(unit)?.get(doctor) ?? pretty(doctor)) + ": " + (cause instanceof Error ? cause.message : "Horário inválido."));
                        return;
                    }
                }
                rules[unit][doctor] = rule;
            }
        }
        setSaving(true);
        try {
            const response = await fetch("/api/inbox/ra-filter", {
                method: "PATCH", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ rules, revision: filter.revision }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error ?? "Não foi possível salvar.");
            setFilter(data);
            setEditing(false);
            setNotice(remove ? "Regra removida." : "Filtro RA salvo.");
        } catch (cause) {
            setFormError(cause instanceof Error ? cause.message : "Não foi possível salvar.");
            setConfirmation(null);
        } finally { setSaving(false); }
    }

    const rows: RuleRow[] = unitOptions.flatMap(option => {
        if (unitFilter && option.value !== unitFilter) return [];
        return Object.entries(filter?.rules[option.value] ?? {}).map(([doctor, rule]) => ({
            unit: option.value, doctor, rule, label: doctorsByUnit.get(option.value)?.get(doctor) ?? pretty(doctor),
        })).filter(row => !search.trim() || normalizeRaName(option.label + " " + row.label).includes(normalizeRaName(search)))
            .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
    });

    function renderDay(rule: RaRule, day: number) {
        const times = rule.days[day];
        const quotas = rule.quotas?.[day];
        return (
            <div className="space-y-1 text-xs">
                {times === undefined ? <span className="text-slate-400">Só exceções</span> : times.length ? (
                    <div className="space-y-1 tabular-nums text-slate-700">
                        {toRanges(times, rule.duration).map(range => <div key={range.start} className="whitespace-nowrap">{range.start === range.end ? range.start : range.start + "–" + range.end}</div>)}
                    </div>
                ) : <span className="text-slate-400">Bloqueado</span>}
                {quotas?.morning !== undefined && <p className="font-medium text-slate-600">Máx. {quotas.morning} antes de 12h</p>}
                {quotas?.afternoon !== undefined && <p className="font-medium text-slate-600">Máx. {quotas.afternoon} a partir de 12h</p>}
            </div>
        );
    }

    const columns: DataTableColumn<RuleRow>[] = [
        { id: "unit", label: "Unidade", width: "12%", render: row => <span className="text-sm font-semibold text-slate-700">{unitOptions.find(option => option.value === row.unit)?.label ?? pretty(row.unit)}</span> },
        { id: "doctor", label: "Médico", width: "17%", render: row => <div><p className="text-sm font-semibold text-slate-900">{row.label}</p></div> },
        ...dayOrder.map(day => ({ id: String(day), label: shortDays[day], width: "9%" as const, render: (row: RuleRow) => renderDay(row.rule, day) })),
        { id: "actions", label: "Ações", width: "8%", align: "right", render: row => (
            <div className="flex justify-end">
                <button type="button" title="Editar regra" aria-label={"Editar " + row.label} onClick={() => openEditor(row.unit, [row.doctor])} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-selection"><PencilLine size={16} /></button>
            </div>
        ) },
    ];

    return (
        <section id="inbox-settings-ra" className="mt-10">
            <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex items-center gap-2.5 text-xl font-bold text-slate-900"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-green-soft text-green"><CalendarCheck2 size={19} aria-hidden="true" /></span>Filtro de RA</h2>
                <button type="button" disabled={!filter || loading} onClick={() => openEditor(unitFilter)} className={primary}><Plus size={16} />Nova regra</button>
            </header>
            <div className="mb-4 flex flex-wrap items-center gap-3">
                <FilterButton label="Todas as unidades" singleSelect searchable searchPlaceholder="Buscar unidade..." values={unitFilter ? [unitFilter] : []} onChange={values => setUnitFilter(values[0] ?? "")} options={unitOptions} dynamic widthClassName="w-full sm:w-[230px]" disabled={loading} />
                <SearchFilter value={search} onChange={setSearch} placeholder="Buscar médico..." widthClassName="w-[300px]" />
                <span className="ml-auto text-sm text-slate-500">{rows.length} regras</span>
            </div>
            {error && <p role="alert" className="mb-4 text-sm text-red">{error}</p>}
            {notice && <p role="status" className="mb-4 text-sm text-green">{notice}</p>}
            {loading ? <div className="space-y-3">{[1,2,3].map(value => <Skeleton key={value} className="h-12 w-full" />)}</div> : filter && (
                <DataTable columns={columns} rows={rows} getRowKey={row => row.unit + ":" + row.doctor} minWidth={1100} cardPadding={false} emptyMessage="Nenhuma regra encontrada." />
            )}

            <Modal open={editing} onClose={() => { if (!saving) { setEditing(false); setConfirmation(null); } }} width={confirmation ? 480 : 980} height={confirmation ? "auto" : hasScope ? "82vh" : "min(480px, 82vh)"} maxHeight="82vh" ariaLabelledBy="ra-editor-title" closeOnEscape={!saving} closeOnOverlayClick={!saving}>
                <div className="flex min-h-0 flex-1 flex-col">
                    <header className="shrink-0 px-5 pt-5 pb-4 md:px-7 md:pt-6">
                        <h2 id="ra-editor-title" className="pr-10 text-xl font-bold text-slate-900">{confirmation === "remove" ? "Remover regra" : confirmation === "save" ? "Aplicar regras" : "Regra de RA"}</h2>
                    </header>
                    {!confirmation && (
                        <div className="relative z-20 grid shrink-0 gap-3 px-5 pb-4 sm:grid-cols-2 md:px-7">
                            <DropdownSelect value={unit} onChange={value => selectScope(value, null)} options={unitOptions} placeholder="Selecione a unidade" dynamic withinScrollParent widthClassName="w-full" disabled={saving} />
                            <FilterButton values={selectedDoctors} onChange={values => selectScope(unit, values)} options={doctorOptions} label="Todos os médicos" searchable searchPlaceholder="Buscar médico..." explicitSelection dynamic withinScrollParent widthClassName="w-full" disabled={saving || !unit} />
                        </div>
                    )}
                    <div className={`min-h-0 flex-1 px-5 pb-5 md:px-7 ${!confirmation && hasScope ? "overflow-y-auto" : ""}`}>
                        {confirmation ? (
                            <p className="text-sm text-slate-700">{confirmation === "remove" ? `Remover as regras de ${existingCount} médico(s)?` : `Substituir as regras dos ${selectedDoctors.length} médicos selecionados?`}</p>
                        ) : hasScope && (
                                    <>
                                        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                                            <label className="flex h-11 cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                                                <input type="checkbox" className="h-4 w-4 accent-brand" checked={limitAppointments} disabled={saving} onChange={event => setLimitAppointments(event.target.checked)} />
                                                Máximo de atendimentos
                                            </label>
                                        </div>
                                        <div className="mt-5 divide-y divide-slate-100 border-y border-slate-100">
                                            <div className={`hidden gap-3 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-500 sm:grid ${limitAppointments ? "sm:grid-cols-[120px_minmax(0,1fr)_110px_110px]" : "sm:grid-cols-[120px_minmax(0,1fr)]"}`}>
                                                <span>Dia</span><span>Primeiro e último horário</span>
                                                {limitAppointments && <><span>Máx. antes das 12h</span><span>Máx. a partir das 12h</span></>}
                                            </div>
                                            {dayOrder.map(day => (
                                                <div key={day} className={`grid gap-3 px-3 py-3 sm:items-center ${limitAppointments ? "sm:grid-cols-[120px_minmax(0,1fr)_110px_110px]" : "sm:grid-cols-[120px_minmax(0,1fr)]"}`}>
                                                    <div className="space-y-1">
                                                        <p className="text-sm font-semibold text-slate-800">{days[day]}</p>
                                                        <label className="flex items-center gap-1.5 text-xs text-slate-500">
                                                            <input type="checkbox" className="h-4 w-4 accent-brand" checked={draft[day].enabled} disabled={saving} onChange={event => changeDay(day, { enabled: event.target.checked })} />Horários fixos
                                                        </label>
                                                    </div>
                                                    {draft[day].enabled ? (
                                                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                                            {draft[day].ranges.map((range, index) => (
                                                                <div key={index} className="flex max-w-full shrink-0 flex-wrap items-center gap-1.5" role="group" aria-label={days[day] + " — período " + (index + 1)}>
                                                                    <DropdownSelect value={range.start} onChange={value => changeRange(day, index, { start: value })} options={timeOptions(range.start)} searchable searchValue={range.start} onSearchChange={value => changeRange(day, index, { start: value })} searchPlaceholder="Início" dynamic withinScrollParent disabled={saving} widthClassName={compactTimeClass} dropdownWidthClassName="w-[120px]" />
                                                                    <span className="text-xs text-slate-400">até</span>
                                                                    <DropdownSelect value={range.end} onChange={value => changeRange(day, index, { end: value })} options={timeOptions(range.end)} searchable searchValue={range.end} onSearchChange={value => changeRange(day, index, { end: value })} searchPlaceholder="Fim" dynamic withinScrollParent disabled={saving} widthClassName={compactTimeClass} dropdownWidthClassName="w-[120px]" />
                                                                    <button type="button" disabled={saving} onClick={() => changeDay(day, { ranges: draft[day].ranges.filter((_, i) => i !== index) })} aria-label={"Remover período " + (index + 1) + " de " + days[day]} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-brand"><X size={15} /></button>
                                                                </div>
                                                            ))}
                                                            <button type="button" disabled={saving} onClick={() => changeDay(day, { ranges: [...draft[day].ranges, { start: "", end: "" }] })} className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-semibold text-slate-600 transition hover:bg-selection"><Plus size={14} />Adicionar período</button>
                                                            {!draft[day].ranges.length && <span className="text-xs text-slate-400">Bloqueado</span>}
                                                        </div>
                                                    ) : <span className="pt-2 text-xs text-slate-400">Conforme escala</span>}
                                                        {limitAppointments && <>
                                                            <label className="flex items-center gap-2 sm:block"><span className="text-xs text-slate-500 sm:hidden">Máx. antes das 12h</span><input aria-label={"Máximo de atendimentos antes das 12h — " + days[day]} className={inputClass} type="number" min={0} max={96} placeholder="Sem limite" value={draft[day].morning} disabled={saving} onChange={event => changeDay(day, { morning: event.target.value })} /></label>
                                                            <label className="flex items-center gap-2 sm:block"><span className="text-xs text-slate-500 sm:hidden">Máx. a partir das 12h</span><input aria-label={"Máximo de atendimentos a partir das 12h — " + days[day]} className={inputClass} type="number" min={0} max={96} placeholder="Sem limite" value={draft[day].afternoon} disabled={saving} onChange={event => changeDay(day, { afternoon: event.target.value })} /></label>
                                                        </>}
                                                </div>
                                            ))}
                                        </div>
                                    </>
                        )}
                        {formError && <p role="alert" className="mt-3 text-sm text-red">{formError}</p>}
                    </div>
                    <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-100 px-5 py-4 md:px-7">
                        {!confirmation && existingCount > 0 && <button type="button" disabled={saving} onClick={() => setConfirmation("remove")} className="mr-auto flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold text-red"><Trash2 size={16} />Remover</button>}
                        <button type="button" disabled={saving} onClick={() => confirmation ? setConfirmation(null) : setEditing(false)} className="h-10 cursor-pointer rounded-xl border border-border px-4 text-sm font-semibold text-slate-700">Cancelar</button>
                        <button type="button" disabled={saving || !unit || !selectedDoctors.length} onClick={() => confirmation ? void save(confirmation === "remove") : selectedDoctors.length > 1 ? setConfirmation("save") : void save()} className={primary}>{saving && <LoaderCircle size={16} className="animate-spin" />}{confirmation === "remove" ? "Remover" : confirmation === "save" ? "Aplicar" : "Salvar"}</button>
                    </footer>
                </div>
            </Modal>
        </section>
    );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { LoaderCircle, Trash2 } from "lucide-react";
import { Card, DropdownSelect, Modal, Skeleton } from "@/components";
import { normalizeRaName, type RaRule, type RaRules } from "@/lib/scheduling/raAvailability";
import type { SchedulingDoctorOption, SchedulingUnitOption } from "@/types/scheduling";

type Filter = { rules: RaRules; revision: number };
type DayDraft = { enabled: boolean; times: string; morning: string; afternoon: string };
const days = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const dayOrder = [1, 2, 3, 4, 5, 6, 0];
const inputClass = "h-10 w-full rounded-xl border border-border px-3 text-sm outline-none focus:ring-2 focus:ring-brand/30";
const primary = "flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white disabled:opacity-50";
const pretty = (value: string) => value.replace(/\b\w/g, letter => letter.toUpperCase());
const key = (unit: string, doctor: string) => JSON.stringify([unit, doctor]);

export default function RaFilterSettings() {
    const [filter, setFilter] = useState<Filter | null>(null);
    const [units, setUnits] = useState<SchedulingUnitOption[]>([]);
    const [doctors, setDoctors] = useState<SchedulingDoctorOption[]>([]);
    const [selection, setSelection] = useState("");
    const [duration, setDuration] = useState("45");
    const [draft, setDraft] = useState<DayDraft[]>([]);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [removing, setRemoving] = useState(false);
    const [loading, setLoading] = useState(true);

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

    const choices = useMemo(() => {
        const values = new Map<string, { value: string; label: string }>();
        for (const [unit, entries] of Object.entries(filter?.rules ?? {})) {
            for (const doctor of Object.keys(entries)) {
                const value = key(unit, doctor);
                values.set(value, { value, label: pretty(unit) + " — " + pretty(doctor) });
            }
        }
        for (const doctor of doctors) {
            const unit = units.find(item => item.id === doctor.unit_id);
            if (!unit) continue;
            const value = key(normalizeRaName(unit.name), normalizeRaName(doctor.name));
            const exists = values.has(value);
            values.set(value, { value, label: unit.name + " — " + doctor.name + (exists ? "" : " (sem regra)") });
        }
        return [...values.values()].sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
    }, [filter, units, doctors]);

    const [unit, doctor] = selection ? JSON.parse(selection) as [string, string] : ["", ""];
    const existing = filter?.rules[unit]?.[doctor];

    function select(value: string) {
        const [selectedUnit, selectedDoctor] = JSON.parse(value) as [string, string];
        const rule = filter?.rules[selectedUnit]?.[selectedDoctor];
        setSelection(value);
        setDuration(String(rule?.duration ?? 45));
        setDraft(days.map((_, day) => ({
            enabled: rule?.days[day] !== undefined,
            times: rule?.days[day]?.join(", ") ?? "",
            morning: rule?.quotas?.[day]?.morning?.toString() ?? "",
            afternoon: rule?.quotas?.[day]?.afternoon?.toString() ?? "",
        })));
        setError(""); setNotice("");
    }

    function changeDay(day: number, patch: Partial<DayDraft>) {
        setDraft(current => current.map((entry, index) => index === day ? { ...entry, ...patch } : entry));
        setNotice("");
    }

    async function save(remove = false) {
        if (!filter || !selection || saving) return;
        setError(""); setNotice("");
        const rules = structuredClone(filter.rules);
        if (remove) {
            delete rules[unit][doctor];
            if (!Object.keys(rules[unit]).length) delete rules[unit];
        } else {
            const minutes = Number(duration);
            if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) { setError("Informe uma duração válida."); return; }
            const rule: RaRule = { duration: minutes, days: {}, quotas: {} };
            for (const [day, entry] of draft.entries()) {
                if (entry.enabled) {
                    const times = entry.times.split(/[,;\s]+/).filter(Boolean);
                    if (times.some(time => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) { setError(days[day] + ": use horários no formato HH:MM."); return; }
                    rule.days[day] = [...new Set(times)].sort();
                }
                for (const period of ["morning", "afternoon"] as const) {
                    if (entry[period] === "") continue;
                    const quota = Number(entry[period]);
                    if (!Number.isInteger(quota) || quota < 0 || quota > 96) { setError(days[day] + ": informe um limite entre 0 e 96."); return; }
                    rule.quotas![day] = { ...rule.quotas![day], [period]: quota };
                }
            }
            if (!Object.keys(rule.quotas!).length) delete rule.quotas;
            rules[unit] = { ...rules[unit], [doctor]: rule };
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
            if (remove) { setSelection(""); setRemoving(false); }
            setNotice(remove ? "Regra removida." : "Filtro RA salvo.");
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Não foi possível salvar.");
            setRemoving(false);
        } finally { setSaving(false); }
    }

    return (
        <Card className="mt-8">
            <h2 className="text-xl font-bold text-slate-900">Filtro de RA</h2>
            <p className="mt-2 mb-5 text-sm text-slate-500">Defina os horários de início e os limites de consultas permitidos para RA por unidade e médico. O filtro continua sujeito à disponibilidade do CliniSYS.</p>
            {loading ? <Skeleton className="h-11 w-full" /> : filter && (
                <div className="space-y-5">
                    <DropdownSelect value={selection} onChange={select} options={choices} placeholder="Selecionar unidade e médico" widthClassName="w-full md:w-[440px]" disabled={saving} dynamic />
                    {selection && (
                        <>
                            <label className="block max-w-48 space-y-2 text-sm font-semibold text-slate-700">
                                <span>Duração (minutos)</span>
                                <input className={inputClass} type="number" min={1} max={1440} value={duration} disabled={saving} onChange={event => { setDuration(event.target.value); setNotice(""); }} />
                            </label>
                            <p className="text-xs text-slate-500">Marque os dias para definir os horários (HH:MM, separados por vírgulas). Dia marcado sem horários bloqueia o dia; dia desmarcado mantém apenas aberturas excepcionais existentes. Limite vazio = sem limite.</p>
                            <div className="space-y-3">
                                {dayOrder.map(day => (
                                    <div key={day} className="grid gap-3 rounded-xl border border-border p-3 md:grid-cols-[160px_minmax(180px,1fr)_110px_110px] md:items-end">
                                        <label className="flex min-h-10 items-center gap-2 text-sm font-semibold text-slate-700">
                                            <input type="checkbox" className="accent-brand" checked={draft[day].enabled} disabled={saving} onChange={event => changeDay(day, { enabled: event.target.checked })} />
                                            {days[day]}
                                        </label>
                                        <label className="space-y-1 text-xs font-medium text-slate-500">
                                            <span>Horários permitidos</span>
                                            <input className={inputClass} value={draft[day].times} placeholder="08:00, 08:45" disabled={!draft[day].enabled || saving} onChange={event => changeDay(day, { times: event.target.value })} />
                                        </label>
                                        <label className="space-y-1 text-xs font-medium text-slate-500">
                                            <span>Limite manhã</span>
                                            <input className={inputClass} type="number" min={0} max={96} placeholder="Sem limite" value={draft[day].morning} disabled={saving} onChange={event => changeDay(day, { morning: event.target.value })} />
                                        </label>
                                        <label className="space-y-1 text-xs font-medium text-slate-500">
                                            <span>Limite tarde</span>
                                            <input className={inputClass} type="number" min={0} max={96} placeholder="Sem limite" value={draft[day].afternoon} disabled={saving} onChange={event => changeDay(day, { afternoon: event.target.value })} />
                                        </label>
                                    </div>
                                ))}
                            </div>
                            <div className="flex flex-wrap justify-end gap-3">
                                {existing && <button type="button" disabled={saving} onClick={() => setRemoving(true)} className="flex h-10 items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold text-red"><Trash2 size={16} />Remover regra</button>}
                                <button type="button" disabled={saving} onClick={() => void save()} className={primary}>{saving && <LoaderCircle size={16} className="animate-spin" />}Salvar filtro</button>
                            </div>
                        </>
                    )}
                </div>
            )}
            {error && <p role="alert" className="mt-3 text-sm text-red">{error}</p>}
            {notice && <p role="status" className="mt-3 text-sm text-green">{notice}</p>}
            <Modal open={removing} onClose={() => { if (!saving) setRemoving(false); }} width={480} height="auto" ariaLabelledBy="remove-ra-title">
                <div className="p-6">
                    <h2 id="remove-ra-title" className="mb-3 pr-8 text-xl font-bold">Remover regra RA?</h2>
                    <p className="mb-6 text-sm text-slate-600">Os horários deste médico nesta unidade deixarão de ser permitidos pelo filtro RA.</p>
                    <div className="flex justify-end gap-3">
                        <button type="button" disabled={saving} onClick={() => setRemoving(false)} className="h-10 rounded-xl border border-border px-4 text-sm font-semibold">Cancelar</button>
                        <button type="button" disabled={saving} onClick={() => void save(true)} className={primary}>Remover</button>
                    </div>
                </div>
            </Modal>
        </Card>
    );
}

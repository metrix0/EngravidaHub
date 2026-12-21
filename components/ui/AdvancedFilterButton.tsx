// components/ui/AdvancedFilterButton.tsx
"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, SlidersHorizontal, X } from "lucide-react";

export type AdvancedFilterOption = {
    label: string;
    value: string;
};

export type AdvancedFilterSection = {
    id: string;
    title: string;
    options: AdvancedFilterOption[];
    values: string[];
    onChange?: (values: string[]) => void;
    defaultValues?: string[];
    emptyLabel?: string;
    multi?: boolean;
};

type AdvancedFilterButtonProps = {
    icon?: ReactNode;
    label?: string;
    sections: AdvancedFilterSection[];
    widthClassName?: string;
    dropdownWidthClassName?: string;
    onOpen?: () => void;
    onApply?: (values: Record<string, string[]>) => void;
};

export default function AdvancedFilterButton({
    icon = <SlidersHorizontal size={16} />,
    label = "Mais filtros",
    sections,
    widthClassName = "w-[150px]",
    dropdownWidthClassName = "w-[320px]",
    onOpen,
    onApply,
}: AdvancedFilterButtonProps) {
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);

    const [open, setOpen] = useState(false);
    const [draftValuesBySection, setDraftValuesBySection] = useState<
        Record<string, string[]>
    >({});

    const activeCount = sections.reduce(
        (total, section) => total + (section.defaultValues && section.values.length === section.defaultValues.length && section.values.every((value) => section.defaultValues!.includes(value)) ? 0 : section.values.length),
        0
    );
    const showClear = activeCount > 0;

    const displayLabel =
        activeCount === 0
            ? label
            : activeCount === 1
                ? `${activeCount} filtro`
                : `${activeCount} filtros`;

    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (!wrapperRef.current) return;

            if (!wrapperRef.current.contains(event.target as Node)) {
                setOpen(false);
            }
        }

        if (open) {
            document.addEventListener("mousedown", handleClickOutside);
        }

        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
        };
    }, [open]);

    function handleToggleOpen() {
        if (!open) {
            setDraftValuesBySection(buildDraftValues(sections));
            onOpen?.();
        }
        setOpen((current) => !current);
    }

    function toggleOption(section: AdvancedFilterSection, value: string) {
        const currentValues = draftValuesBySection[section.id] ?? [];

        const nextValues = section.multi === false
            ? toggleSingleValue(currentValues, value)
            : toggleValue(currentValues, value);

        setDraftValuesBySection((current) => ({
            ...current,
            [section.id]: nextValues,
        }));
    }

    function applySelection() {
        if (onApply) onApply(draftValuesBySection);
        else for (const section of sections) {
            section.onChange?.(draftValuesBySection[section.id] ?? []);
        }

        setOpen(false);
    }

    function clearSelection() {
        const emptyDrafts: Record<string, string[]> = {};

        for (const section of sections) {
            emptyDrafts[section.id] = section.defaultValues ?? [];
            if (!onApply) section.onChange?.(emptyDrafts[section.id]);
        }
        onApply?.(emptyDrafts);

        setDraftValuesBySection(emptyDrafts);
        setOpen(false);
        triggerRef.current?.focus();
    }

    return (
        <div ref={wrapperRef} className={`relative inline-block max-w-full ${widthClassName}`}>
            <button
                ref={triggerRef}
                type="button"
                onClick={handleToggleOpen}
                aria-expanded={open}
                className={`flex h-11 w-full cursor-pointer items-center justify-center rounded-xl border border-border bg-white text-sm font-semibold text-slate-600 shadow-sm transition-all duration-150 ease-out hover:bg-selection focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/30 motion-reduce:transition-none ${showClear ? "gap-1.5 !border-brand !bg-brand pl-2 pr-7 text-white" : `gap-2 px-4 ${open ? "!bg-slate-200 hover:!bg-selection" : ""}`}`}
            >
                <span className="flex shrink-0 items-center text-current">
                    {icon}
                </span>
                <span key={displayLabel} className="min-w-0 truncate motion-safe:animate-[modal-fade-in_150ms_ease-out_both]">{displayLabel}</span>
            </button>

            <button
                type="button"
                onClick={clearSelection}
                disabled={!showClear}
                aria-hidden={!showClear}
                aria-label="Limpar filtros"
                title="Limpar filtros"
                className={`absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-white transition duration-150 ease-out hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white motion-reduce:transition-none ${showClear ? "scale-100 opacity-100" : "pointer-events-none scale-75 opacity-0"}`}
            >
                <X size={14} aria-hidden="true" />
            </button>

            <div
                className={`absolute right-0 z-50 mt-2 max-w-[calc(100vw-2rem)] origin-top overflow-hidden rounded-xl border border-border bg-card shadow-lg transition-all duration-150 ${dropdownWidthClassName} ${
                    open
                        ? "pointer-events-auto translate-y-0 scale-100 opacity-100"
                        : "pointer-events-none -translate-y-1 scale-98 opacity-0"
                }`}
            >
                <div className="max-h-[420px] overflow-y-auto p-3">
                    {sections.map((section) => {
                        const draftValues = draftValuesBySection[section.id] ?? [];

                        return (
                            <div
                                key={section.id}
                                className="border-b border-slate-100 py-3 last:border-b-0"
                            >
                                <div className="mb-2 px-1 text-xs font-bold uppercase tracking-wide text-slate-400">
                                    {section.title}
                                </div>

                                <div className="space-y-1">
                                    {section.options.length === 0 && section.emptyLabel && <p className="px-3 py-2 text-sm text-slate-500">{section.emptyLabel}</p>}
                                    {section.options.map((option) => {
                                        const selected = draftValues.includes(option.value);

                                        return (
                                            <button
                                                key={option.value}
                                                type="button"
                                                onClick={() => toggleOption(section, option.value)}
                                                className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-slate-50"
                                                style={{
                                                    color: selected
                                                        ? "var(--color-brand)"
                                                        : "var(--color-muted)",
                                                }}
                                            >
                                                <span
                                                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded border"
                                                    style={{
                                                        borderColor: selected
                                                            ? "var(--color-brand)"
                                                            : "var(--color-border)",
                                                        backgroundColor: selected
                                                            ? "var(--color-brand)"
                                                            : "transparent",
                                                    }}
                                                >
                                                    {selected && <Check size={12} className="text-white" />}
                                                </span>

                                                <span className="truncate">{option.label}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        );
                    })}
                </div>

                <div className="flex items-center justify-between border-t border-border p-2">
                    <button
                        type="button"
                        onClick={clearSelection}
                        className="cursor-pointer rounded-lg px-3 py-2 text-xs font-medium text-muted transition hover:bg-slate-50"
                    >
                        Limpar
                    </button>

                    <button
                        type="button"
                        onClick={applySelection}
                        className="cursor-pointer rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white transition hover:opacity-90"
                    >
                        Aplicar
                    </button>
                </div>
            </div>
        </div>
    );
}

function toggleValue(values: string[], value: string) {
    if (values.includes(value)) {
        return values.filter((item) => item !== value);
    }

    return [...values, value];
}

function toggleSingleValue(values: string[], value: string) {
    if (values.includes(value)) return [];

    return [value];
}

function buildDraftValues(sections: AdvancedFilterSection[]) {
    return Object.fromEntries(
        sections.map((section) => [section.id, [...section.values]]),
    );
}

export const __uiDemo = {
    element: (
        <AdvancedFilterButton
            sections={[
                {
                    id: "status",
                    title: "Status",
                    values: [],
                    onChange: () => {},
                    options: [
                        { label: "Ativo", value: "active" },
                        { label: "Inativo", value: "inactive" },
                    ],
                },
                {
                    id: "type",
                    title: "Tipo",
                    values: [],
                    onChange: () => {},
                    multi: false,
                    options: [
                        { label: "Lead", value: "lead" },
                        { label: "Agendamento", value: "schedule" },
                    ],
                },
            ]}
        />
    ),
};

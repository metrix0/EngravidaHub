// components/ui/DropdownSelect.tsx
"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, LoaderCircle } from "lucide-react";

export type DropdownSelectOption = {
    label: string;
    value: string;
    description?: string;
    disabled?: boolean;
    strikethrough?: boolean;
    keepOpen?: boolean;
};

type DropdownSelectProps = {
    value: string;
    onChange: (value: string) => void;
    options: DropdownSelectOption[];
    placeholder?: string;
    icon?: ReactNode;
    disabled?: boolean;
    widthClassName?: string;
    dropdownWidthClassName?: string;
    searchable?: boolean;
    searchValue?: string;
    onSearchChange?: (value: string) => void;
    searchPlaceholder?: string;
    loading?: boolean;
    loadingLabel?: string;
    emptyLabel?: string;
    invalid?: boolean;
    dynamic?: boolean;
    withinScrollParent?: boolean;
    optionTone?: "default" | "primary";
};

export function DropdownSelect({
    value,
    onChange,
    options,
    placeholder = "Selecionar",
    icon,
    disabled = false,
    widthClassName = "w-[240px]",
    dropdownWidthClassName = "w-full",
    searchable = false,
    searchValue = "",
    onSearchChange,
    searchPlaceholder = "Buscar",
    loading = false,
    loadingLabel = "Carregando...",
    emptyLabel = "Nenhuma opção encontrada.",
    invalid = false,
    dynamic = false,
    withinScrollParent = false,
    optionTone = "default",
}: DropdownSelectProps) {
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const [open, setOpen] = useState(false);
    const [menuSpace, setMenuSpace] = useState<{ above: boolean; height: number } | null>(null);

    const selectedOption = options.find((option) => option.value === value);
    const displayLabel = selectedOption?.label ?? placeholder;

    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (!wrapperRef.current) return;
            if (!wrapperRef.current.contains(event.target as Node)) setOpen(false);
        }

        if (open) document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [open]);

    useLayoutEffect(() => {
        if (!dynamic || !open) return;

        function updateMenuSpace() {
            const rect = wrapperRef.current?.getBoundingClientRect();
            if (!rect) return;
            let top = 20;
            let bottom = window.innerHeight - 20;
            if (withinScrollParent) {
                for (let ancestor = wrapperRef.current?.parentElement; ancestor; ancestor = ancestor.parentElement) {
                    if (!/auto|scroll|hidden|clip/.test(window.getComputedStyle(ancestor).overflowY)) continue;
                    const bounds = ancestor.getBoundingClientRect();
                    top = Math.max(top, bounds.top);
                    bottom = Math.min(bottom, bounds.bottom);
                }
            }
            const below = bottom - rect.bottom;
            const above = rect.top - top;
            const openAbove = below < 290 && above > below;
            setMenuSpace({
                above: openAbove,
                height: Math.max(0, Math.min(288, Math.floor((openAbove ? above : below) - (withinScrollParent ? 10 : 2)))),
            });
        }

        updateMenuSpace();
        window.addEventListener("resize", updateMenuSpace);
        window.addEventListener("scroll", updateMenuSpace, true);
        return () => {
            window.removeEventListener("resize", updateMenuSpace);
            window.removeEventListener("scroll", updateMenuSpace, true);
        };
    }, [dynamic, open, withinScrollParent]);

    function selectValue(option: DropdownSelectOption) {
        if (option.disabled) return;
        onChange(option.value);
        if (!option.keepOpen) setOpen(false);
    }

    return (
        <div ref={wrapperRef} className={`relative inline-block max-w-full ${widthClassName}`}>
            {searchable ? (
                <div className={`flex h-11 w-full items-center gap-2 rounded-xl border bg-white px-4 text-sm font-semibold text-slate-600 shadow-sm transition ${invalid ? "border-red" : "border-border focus-within:border-brand"}`}>
                    {icon}
                    <input
                        value={searchValue}
                        disabled={disabled}
                        autoComplete="off"
                        placeholder={searchPlaceholder}
                        onFocus={() => setOpen(true)}
                        onChange={(event) => {
                            onSearchChange?.(event.target.value);
                            setOpen(true);
                        }}
                        className="min-w-0 flex-1 bg-transparent font-medium text-slate-700 outline-none placeholder:text-slate-400 disabled:cursor-not-allowed"
                    />
                    <button
                        type="button"
                        disabled={disabled}
                        onClick={() => setOpen((current) => !current)}
                        className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-50 hover:text-slate-700 disabled:cursor-not-allowed"
                        aria-label={open ? "Fechar opções" : "Abrir opções"}
                    >
                        <ChevronDown size={16} className={`transition-transform duration-150 ${open ? "rotate-180" : "rotate-0"}`} />
                    </button>
                </div>
            ) : (
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() => setOpen((current) => !current)}
                    className={`group flex h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border bg-white px-4 text-sm font-semibold text-slate-600 shadow-sm outline-none transition hover:bg-selection disabled:cursor-not-allowed disabled:opacity-60 ${invalid ? "border-red" : "border-border"}`}
                >
                    <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-left">
                        {icon}
                        <span className="min-w-0 flex-1 truncate text-left">{displayLabel}</span>
                    </span>
                    <ChevronDown size={16} className={`shrink-0 cursor-pointer text-slate-400 transition-all group-hover:text-slate-700 ${open ? "rotate-180" : "rotate-0"}`} />
                </button>
            )}

            <div className={`absolute right-0 z-[80] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-card shadow-lg transition-all duration-150 ${dynamic && menuSpace?.above ? "bottom-full mb-2 origin-bottom" : "mt-2 origin-top"} ${dropdownWidthClassName} ${withinScrollParent && !open ? "hidden" : ""} ${open ? "pointer-events-auto translate-y-0 scale-100 opacity-100" : "pointer-events-none -translate-y-1 scale-[0.98] opacity-0"}`}>
                <div className="max-h-72 overflow-y-auto py-1" style={dynamic && menuSpace ? { maxHeight: menuSpace.height } : undefined}>
                    {loading ? (
                        <div className="flex items-center gap-2 px-4 py-3 text-sm font-medium text-muted">
                            <LoaderCircle size={15} className="animate-spin" />
                            {loadingLabel}
                        </div>
                    ) : options.length === 0 ? (
                        <div className="px-4 py-3 text-sm font-medium text-slate-400">{emptyLabel}</div>
                    ) : (
                        options.map((option) => {
                            const selected = option.value === value;
                            return (
                                <button
                                    key={option.value}
                                    type="button"
                                    disabled={option.disabled}
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => selectValue(option)}
                                    className={`flex w-full flex-col items-start px-4 py-2.5 text-left transition ${
                                        option.disabled
                                            ? "cursor-not-allowed bg-slate-50/70 text-slate-300"
                                            : `cursor-pointer hover:bg-slate-50 ${selected ? "text-brand" : optionTone === "primary" ? "text-slate-700" : "text-muted"}`
                                    }`}
                                >
                                    <span className={`w-full truncate text-sm font-medium ${option.strikethrough ? "line-through decoration-1" : ""}`}>
                                        {option.label}
                                    </span>
                                    {option.description ? (
                                        <span className={`mt-0.5 w-full truncate text-xs font-normal ${option.disabled ? "text-slate-300" : optionTone === "primary" ? "text-slate-500" : "text-slate-400"}`}>
                                            {option.description}
                                        </span>
                                    ) : null}
                                </button>
                            );
                        })
                    )}
                </div>
            </div>
        </div>
    );
}

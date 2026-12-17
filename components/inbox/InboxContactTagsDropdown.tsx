"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Tag } from "lucide-react";
import { Badge, Skeleton } from "@/components";
import { getInboxTagColor } from "@/lib/inbox/tagColors";
import type { InboxTag } from "@/types/inbox";

export default function InboxContactTagsDropdown({ disabled, tags, assigned, loaded, error, pendingIds, onOpen, onToggle }: {
    disabled: boolean;
    tags: InboxTag[];
    assigned: InboxTag[];
    loaded: boolean;
    error: string | null;
    pendingIds: string[];
    onOpen: () => void;
    onToggle: (tag: InboxTag, assigned: boolean) => Promise<void>;
}) {
    const triggerRef = useRef<HTMLButtonElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const id = useId();
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState({ left: 12, top: 12, width: 240, maxHeight: 320 });

    const updatePosition = useCallback(() => {
        const rect = triggerRef.current?.getBoundingClientRect();
        if (!rect) return;
        const width = Math.min(240, Math.max(0, window.innerWidth - 24));
        const height = Math.min(320, Math.max(0, window.innerHeight - rect.bottom - 20));
        setPosition({
            left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)),
            top: rect.bottom + 8,
            width,
            maxHeight: height,
        });
    }, []);

    useLayoutEffect(() => {
        if (!open) return;
        updatePosition();
        dropdownRef.current?.focus({ preventScroll: true });
    }, [open, updatePosition]);

    useEffect(() => {
        if (!open) return;
        const outside = (event: PointerEvent) => {
            const target = event.target as Node;
            if (!triggerRef.current?.contains(target) && !dropdownRef.current?.contains(target)) setOpen(false);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                setOpen(false);
                triggerRef.current?.focus();
            }
        };
        document.addEventListener("pointerdown", outside);
        document.addEventListener("keydown", escape);
        window.addEventListener("resize", updatePosition);
        window.addEventListener("scroll", updatePosition, true);
        return () => {
            document.removeEventListener("pointerdown", outside);
            document.removeEventListener("keydown", escape);
            window.removeEventListener("resize", updatePosition);
            window.removeEventListener("scroll", updatePosition, true);
        };
    }, [open, updatePosition]);

    const assignedIds = new Set(assigned.map((tag) => tag.id));
    // Keep assigned tags selectable even while the catalog is refreshing.
    const options = [...new Map([...assigned, ...tags].map((tag) => [tag.id, tag])).values()]
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                disabled={disabled}
                title="Tags"
                aria-label="Tags"
                aria-expanded={open}
                aria-controls={open ? id : undefined}
                onClick={() => {
                    if (!open) {
                        updatePosition();
                        onOpen();
                    }
                    setOpen(!open);
                }}
                className={`flex h-8 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50 ${open ? "bg-slate-100 text-slate-900" : ""}`}
            >
                <Tag size={16} />
            </button>
            {open && !disabled && createPortal(
                <div id={id} ref={dropdownRef} role="group" aria-label="Tags da conversa" tabIndex={-1}
                    className="fixed z-[100] overflow-y-auto rounded-xl border border-border bg-card p-2 shadow-lg outline-none"
                    style={position}
                    onBlur={(event) => {
                        if (event.relatedTarget && !dropdownRef.current?.contains(event.relatedTarget as Node) && !triggerRef.current?.contains(event.relatedTarget as Node)) setOpen(false);
                    }}>
                    <div className="px-2 py-1 text-xs font-bold text-slate-500">Tags</div>
                    {options.map((tag) => {
                        const active = assignedIds.has(tag.id);
                        const pending = pendingIds.includes(tag.id);
                        return (
                            <button key={tag.id} type="button" aria-pressed={active} aria-disabled={pending} title={tag.name}
                                onClick={() => { if (!pending) void onToggle(tag, !active); }}
                                className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-selection focus-visible:outline-2 focus-visible:outline-brand">
                                <span className={`flex size-4 shrink-0 items-center justify-center rounded border ${active ? "border-brand bg-brand text-white" : "border-border"}`}>
                                    {active && <Check size={12} />}
                                </span>
                                <Badge value="inbox-tag" label={tag.name} style={getInboxTagColor(tag.color).style} className="inline-block! min-w-0 truncate" />
                            </button>
                        );
                    })}
                    {!options.length && !loaded && !error && <div className="space-y-2 p-2"><Skeleton className="h-7 w-full rounded-lg" /><Skeleton className="h-7 w-full rounded-lg" /></div>}
                    {!options.length && loaded && !error && <p className="p-2 text-xs text-slate-500">Nenhuma tag cadastrada. Adicione tags em Configurações Inbox.</p>}
                    {error && <div className="p-2 text-xs text-red" role="alert">{error} <button type="button" onClick={onOpen} className="cursor-pointer font-semibold underline">Tentar novamente</button></div>}
                </div>, document.body)}
        </>
    );
}

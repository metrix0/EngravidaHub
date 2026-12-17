"use client";

import { useEffect, useState } from "react";
import { Check, LoaderCircle, Tag } from "lucide-react";
import { Modal, Skeleton } from "@/components";
import { fetchInboxTags, setInboxContactTag } from "@/lib/inbox/tagsApi";
import type { InboxTag } from "@/types/inbox";
import { getInboxTagColor } from "@/lib/inbox/tagColors";

export default function InboxContactTagsModal({ contactId, contactName, onClose, onUpdated }: {
    contactId: string;
    contactName: string;
    onClose: () => void;
    onUpdated: () => void;
}) {
    const [tags, setTags] = useState<InboxTag[]>([]);
    const [assigned, setAssigned] = useState<string[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        void fetchInboxTags(contactId).then(({ tags, assignedIds }) => {
            if (!active) return;
            setTags(tags);
            setAssigned(assignedIds);
        }).catch((cause: unknown) => {
            if (active) setError(cause instanceof Error ? cause.message : "Não foi possível carregar as tags.");
        }).finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [contactId]);

    async function toggle(tag: InboxTag) {
        if (saving) return;
        const next = !assigned.includes(tag.id);
        setSaving(tag.id);
        setError(null);
        try {
            await setInboxContactTag(contactId, tag.id, next);
            setAssigned((current) => next ? [...current, tag.id] : current.filter((id) => id !== tag.id));
            onUpdated();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Não foi possível atualizar a tag.");
        } finally {
            setSaving(null);
        }
    }

    return (
        <Modal open onClose={onClose} width={440} height="auto" maxHeight="82vh" ariaLabelledBy="inbox-contact-tags-title" closeOnEscape={!saving} closeOnOverlayClick={!saving}>
            <div className="min-h-0 overflow-y-auto p-6">
                <h2 id="inbox-contact-tags-title" className="pr-8 text-xl font-bold text-slate-900">Tags</h2>
                <p className="mt-1 truncate text-sm text-slate-500">{contactName}</p>
                <div className="mt-5 space-y-2">
                    {loading ? [1, 2, 3].map((n) => <Skeleton key={n} className="h-11 w-full rounded-xl" />) : tags.map((tag) => {
                        const active = assigned.includes(tag.id);
                        return (
                            <button key={tag.id} type="button" aria-pressed={active} disabled={!!saving} onClick={() => void toggle(tag)}
                                className={"flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm transition disabled:opacity-60 " + (active ? "border-brand bg-brand-soft text-brand" : "border-border text-slate-700 hover:bg-selection")}>
                                <span className="flex size-7 shrink-0 items-center justify-center rounded-md" style={getInboxTagColor(tag.color).style}><Tag size={16} /></span>
                                <span className="min-w-0 flex-1 break-words font-semibold">{tag.name}</span>
                                {saving === tag.id ? <LoaderCircle size={16} className="animate-spin" /> : active ? <Check size={16} /> : null}
                            </button>
                        );
                    })}
                    {!loading && !tags.length && !error && <p className="py-5 text-center text-sm text-slate-500">Nenhuma tag cadastrada. Adicione tags em Configurações Inbox.</p>}
                    {error && <p role="alert" className="text-sm text-red">{error}</p>}
                </div>
                <div className="mt-5 flex justify-end">
                    <button type="button" disabled={!!saving} onClick={onClose} className="h-10 cursor-pointer rounded-xl bg-brand px-4 text-sm font-bold text-white disabled:opacity-50">Concluir</button>
                </div>
            </div>
        </Modal>
    );
}

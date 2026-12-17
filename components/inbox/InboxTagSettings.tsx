"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, PencilLine, Plus, Tag, Trash2 } from "lucide-react";
import { Badge, DataTable, Modal, Skeleton, type DataTableColumn } from "@/components";
import { deleteInboxTag, fetchInboxTags, saveInboxTag } from "@/lib/inbox/tagsApi";
import type { InboxTag } from "@/types/inbox";
import { getInboxTagColor, INBOX_TAG_COLORS, type InboxTagColor } from "@/lib/inbox/tagColors";

export default function InboxTagSettings() {
    const [tags, setTags] = useState<InboxTag[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<InboxTag | "new" | null>(null);
    const [deleting, setDeleting] = useState<InboxTag | null>(null);
    const [name, setName] = useState("");
    const [color, setColor] = useState<InboxTagColor>("gray");
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        void fetchInboxTags().then(({ tags }) => {
            if (active) setTags(tags);
        }).catch((cause: unknown) => {
            if (active) setError(cause instanceof Error ? cause.message : "Não foi possível carregar as tags.");
        }).finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, []);

    function openEditor(tag: InboxTag | "new") {
        setEditing(tag);
        setName(tag === "new" ? "" : tag.name);
        setColor(tag === "new" ? "gray" : getInboxTagColor(tag.color).value);
        setFormError(null);
    }

    async function save() {
        if (!editing || saving || !name.trim()) return;
        setSaving(true);
        setFormError(null);
        try {
            const { tag } = await saveInboxTag(name.trim(), editing === "new" ? undefined : editing.id, color);
            setTags((current) => [...current.filter((item) => item.id !== tag.id), tag].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")));
            setEditing(null);
        } catch (cause) {
            setFormError(cause instanceof Error ? cause.message : "Não foi possível salvar a tag.");
        } finally { setSaving(false); }
    }

    async function remove() {
        if (!deleting || saving) return;
        setSaving(true);
        setFormError(null);
        try {
            await deleteInboxTag(deleting.id);
            setTags((current) => current.filter((tag) => tag.id !== deleting.id));
            setDeleting(null);
        } catch (cause) {
            setFormError(cause instanceof Error ? cause.message : "Não foi possível remover a tag.");
        } finally { setSaving(false); }
    }

    const columns: DataTableColumn<InboxTag>[] = [
        { id: "name", label: "Tag", width: "80%", render: (tag) => <Badge value="inbox-tag" label={tag.name} style={getInboxTagColor(tag.color).style} /> },
        { id: "actions", label: "Ações", width: "20%", align: "right", render: (tag) => (
            <div className="flex justify-end gap-2">
                <button type="button" onClick={() => openEditor(tag)} title="Editar tag" aria-label={"Editar " + tag.name} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-selection"><PencilLine size={16} /></button>
                <button type="button" onClick={() => { setDeleting(tag); setFormError(null); }} title="Remover tag" aria-label={"Remover " + tag.name} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-slate-200 text-red hover:bg-red-soft"><Trash2 size={16} /></button>
            </div>
        ) },
    ];

    return (
        <section id="inbox-settings-tags" className="mt-10">
            <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="flex items-center gap-2.5 text-xl font-bold text-slate-900"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-purple-soft text-purple"><Tag size={19} aria-hidden="true" /></span>Tags</h2>
                    <p className="mt-1 text-sm text-slate-500">Gerencie as tags compartilhadas entre os atendentes do Inbox.</p>
                </div>
                <button type="button" onClick={() => openEditor("new")} className="flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white shadow-sm hover:opacity-90"><Plus size={16} />Adicionar tag</button>
            </header>
            {error && <p role="alert" className="mb-4 text-sm text-red">{error}</p>}
            {loading ? <div className="space-y-3">{[1, 2, 3].map((n) => <Skeleton key={n} className="h-12 w-full" />)}</div> : (
                <DataTable columns={columns} rows={tags} getRowKey={(tag) => tag.id} emptyMessage="Nenhuma tag cadastrada." />
            )}
            <Modal open={editing !== null} onClose={() => { if (!saving) setEditing(null); }} width={480} height="auto" maxHeight="82vh" ariaLabelledBy="inbox-tag-editor-title" closeOnEscape={!saving} closeOnOverlayClick={!saving}>
                <div className="p-6 md:p-8">
                    <h2 id="inbox-tag-editor-title" className="mb-6 pr-8 text-xl font-bold">{editing === "new" ? "Adicionar tag" : "Editar tag"}</h2>
                    <form onSubmit={(event) => { event.preventDefault(); void save(); }} className="space-y-5">
                        <label className="block space-y-2 text-sm font-semibold text-slate-700">
                            <span>Nome</span>
                            <input required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Aguardando confirmação" className="h-11 w-full rounded-xl border border-border px-4 text-sm font-normal outline-none focus:ring-2 focus:ring-brand/30" />
                        </label>
                        <fieldset disabled={saving} className="space-y-2">
                            <legend className="text-sm font-semibold text-slate-700">Cor</legend>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                {INBOX_TAG_COLORS.map((option) => (
                                    <label key={option.value} className={`flex min-h-10 cursor-pointer items-center justify-center rounded-lg border p-1.5 transition focus-within:ring-2 focus-within:ring-brand/30 ${color === option.value ? "border-brand ring-1 ring-brand" : "border-border hover:bg-selection"}`}>
                                        <input type="radio" name="inbox-tag-color" value={option.value} checked={color === option.value} onChange={() => setColor(option.value)} className="sr-only" />
                                        <Badge value="inbox-tag" label={option.label} style={option.style} />
                                    </label>
                                ))}
                            </div>
                        </fieldset>
                        {formError && <p role="alert" className="text-sm text-red">{formError}</p>}
                        <div className="flex justify-end gap-3">
                            <button type="button" disabled={saving} onClick={() => setEditing(null)} className="h-10 cursor-pointer rounded-xl border border-border px-4 text-sm font-semibold text-slate-700 disabled:opacity-50">Cancelar</button>
                            <button type="submit" disabled={saving || !name.trim()} className="flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-brand px-5 text-sm font-bold text-white disabled:opacity-50">{saving && <LoaderCircle size={16} className="animate-spin" />}Salvar</button>
                        </div>
                    </form>
                </div>
            </Modal>
            <Modal open={deleting !== null} onClose={() => { if (!saving) setDeleting(null); }} width={480} height="auto" maxHeight="82vh" ariaLabelledBy="inbox-tag-delete-title" closeOnEscape={!saving} closeOnOverlayClick={!saving}>
                <div className="p-6 md:p-8">
                    <h2 id="inbox-tag-delete-title" className="mb-3 pr-8 text-xl font-bold">Remover tag?</h2>
                    <p className="mb-6 text-sm text-slate-600">A tag <strong>{deleting?.name}</strong> será removida de todos os contatos e deixará de estar disponível.</p>
                    {formError && <p role="alert" className="mb-4 text-sm text-red">{formError}</p>}
                    <div className="flex justify-end gap-3">
                        <button type="button" disabled={saving} onClick={() => setDeleting(null)} className="h-10 cursor-pointer rounded-xl border border-border px-4 text-sm font-semibold text-slate-700 disabled:opacity-50">Cancelar</button>
                        <button type="button" disabled={saving} onClick={() => void remove()} className="flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-red px-4 text-sm font-bold text-white disabled:opacity-50">{saving && <LoaderCircle size={16} className="animate-spin" />}Remover</button>
                    </div>
                </div>
            </Modal>
        </section>
    );
}

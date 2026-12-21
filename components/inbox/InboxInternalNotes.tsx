// components/inbox/InboxInternalNotes.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, MessageSquarePlus, Send, X } from "lucide-react";
import { getInitialsAvatarColor } from "@/components/conversations/InitialsAvatar";
import type { InboxNote } from "@/types/inbox";

function NoteBubble({ note, preview = false }: { note: InboxNote; preview?: boolean }) {
    return (
        <div className={`min-w-0 rounded-xl px-3 py-2 text-left ${getInitialsAvatarColor(note.author)}`}>
            <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
                <span className="truncate font-bold" title={note.author}>{note.author}</span>
                {note.pending
                    ? <span role="status" className="shrink-0 text-[10px] opacity-75">Enviando...</span>
                    : <time className="shrink-0 text-[10px] opacity-75" dateTime={note.created_at}>{note.time}</time>}
            </div>
            <p className={`mt-1 break-words whitespace-pre-wrap text-xs leading-5 ${preview ? "line-clamp-2" : ""}`}>
                {note.text}
            </p>
        </div>
    );
}

const NOTE_PREVIEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const NOTE_DISMISSAL_STORAGE_PREFIX = "engravida:inbox:ignored-notes:";

type DismissedNotes = {
    latestNoteId: string | null;
    latestMessageId: string | null;
};

function readDismissedNotes(storageKey: string): DismissedNotes | null {
    try {
        const value = window.localStorage.getItem(storageKey);
        return value ? JSON.parse(value) as DismissedNotes : null;
    } catch {
        return null;
    }
}

export function InboxNotePreviews({
    notes,
    conversationKey,
    latestMessageId,
    visible,
    onOpen,
    onAdd,
}: {
    notes: InboxNote[];
    conversationKey: string;
    latestMessageId: string | null;
    visible: boolean;
    onOpen: () => void;
    onAdd: (text: string, noteId: string) => Promise<void>;
}) {
    const storageKey = NOTE_DISMISSAL_STORAGE_PREFIX + conversationKey;
    const [dismissed, setDismissed] = useState(() => readDismissedNotes(storageKey));
    const [composerOpen, setComposerOpen] = useState(false);
    const [now, setNow] = useState(() => Date.now());
    const addButtonRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 60_000);
        return () => window.clearInterval(timer);
    }, []);

    const latestNoteId = notes[0]?.id ?? null;
    const isDismissed = dismissed?.latestNoteId === latestNoteId
        && dismissed?.latestMessageId === latestMessageId;
    const recentNotes = notes
        .filter((note) => Date.parse(note.created_at) >= now - NOTE_PREVIEW_WINDOW_MS)
        .slice(0, 3);
    const showNotes = recentNotes.length > 0 && !isDismissed;

    function ignoreNotes() {
        const next = { latestNoteId, latestMessageId };
        setDismissed(next);
        try {
            window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch { /* Keep the dismissal for this session if storage is unavailable. */ }
    }

    function closeComposer() {
        setComposerOpen(false);
        if (visible) addButtonRef.current?.focus({ preventScroll: true });
    }

    return (
        <div
            aria-hidden={!visible}
            inert={!visible}
            className={`pointer-events-none absolute inset-y-3 right-3 z-10 flex w-56 max-w-[58%] flex-col items-end gap-1.5 transition-[opacity,transform,visibility] duration-200 ease-out motion-reduce:transition-none ${visible ? "visible translate-x-0 opacity-100" : "invisible translate-x-3 opacity-0"}`}
        >
            {showNotes && (
                <div className="pointer-events-auto min-h-0 w-full space-y-1.5 overflow-y-auto rounded-xl [scrollbar-width:thin]">
                    {recentNotes.map((note) => (
                        <button
                            key={note.id}
                            type="button"
                            title={`${note.author}: ${note.text}`}
                            aria-label={`Abrir nota interna de ${note.author}`}
                            onClick={onOpen}
                            className="block w-full cursor-pointer rounded-xl shadow-sm ring-1 ring-black/5 transition hover:shadow-md focus-visible:outline-brand"
                        >
                            <NoteBubble note={note} preview />
                        </button>
                    ))}
                </div>
            )}
            <div className="pointer-events-auto flex max-w-full shrink-0 flex-wrap justify-end gap-1">
                <button
                    ref={addButtonRef}
                    type="button"
                    aria-expanded={composerOpen}
                    aria-controls="inbox-floating-note-composer"
                    onClick={() => setComposerOpen((open) => !open)}
                    className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-500 shadow-sm transition hover:bg-slate-50 hover:text-slate-900"
                >
                    <MessageSquarePlus size={14} />
                    Adicionar nota
                </button>
                {showNotes && (
                    <button
                        type="button"
                        onClick={ignoreNotes}
                        title="Ocultar prévias até uma nova mensagem ou nota"
                        className="cursor-pointer rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-500 shadow-sm transition hover:bg-slate-50 hover:text-slate-900"
                    >
                        Ignorar
                    </button>
                )}
            </div>
            <div
                id="inbox-floating-note-composer"
                hidden={!composerOpen}
                onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        closeComposer();
                    }
                }}
                className="pointer-events-auto w-full shrink-0 rounded-xl border border-slate-200 bg-white p-2.5 shadow-md"
            >
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">Nota interna</span>
                    <button
                        type="button"
                        aria-label="Fechar editor de nota"
                        onClick={closeComposer}
                        className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                    >
                        <X size={14} />
                    </button>
                </div>
                <NoteComposer
                    compact
                    focusRequest={visible && composerOpen ? 1 : null}
                    onAdd={onAdd}
                    onSent={closeComposer}
                />
            </div>
        </div>
    );
}

export function InboxInternalNotes({
    notes,
    focusRequest,
    onAdd,
}: {
    notes: InboxNote[];
    focusRequest: number | null;
    onAdd: (text: string, noteId: string) => Promise<void>;
}) {
    return (
        <div id="inbox-internal-notes" className="rounded-2xl border border-slate-200 p-3">
            {notes.length > 0 ? (
                <div className="space-y-2">
                    {notes.map((note) => <NoteBubble key={note.id} note={note} />)}
                </div>
            ) : (
                <p className="text-sm text-slate-400">Nenhuma nota interna.</p>
            )}
            <NoteComposer focusRequest={focusRequest} onAdd={onAdd} />
        </div>
    );
}

function NoteComposer({
    focusRequest,
    onAdd,
    onSent,
    compact = false,
}: {
    focusRequest: number | null;
    onAdd: (text: string, noteId: string) => Promise<void>;
    onSent?: () => void;
    compact?: boolean;
}) {
    const [text, setText] = useState("");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const submittingRef = useRef(false);
    const attemptRef = useRef<{ text: string; id: string } | null>(null);

    useEffect(() => {
        if (focusRequest === null) return;
        const input = inputRef.current;
        if (!input) return;
        let focused = false;
        const focusInput = () => {
            if (focused || getComputedStyle(input).visibility !== "visible") return;
            input.focus({ preventScroll: true });
            focused = document.activeElement === input;
            if (focused) input.scrollIntoView({ block: "nearest", inline: "nearest" });
        };
        const frame = window.requestAnimationFrame(focusInput);
        const timer = window.setTimeout(focusInput, 240);
        return () => {
            window.cancelAnimationFrame(frame);
            window.clearTimeout(timer);
        };
    }, [focusRequest]);

    async function submit() {
        const comment = text.trim();
        if (!comment || submittingRef.current) return;
        submittingRef.current = true;
        setSaving(true);
        setError(null);
        const attempt = attemptRef.current?.text === comment
            ? attemptRef.current
            : { text: comment, id: crypto.randomUUID() };
        attemptRef.current = attempt;
        setText("");
        try {
            await onAdd(comment, attempt.id);
            attemptRef.current = null;
            onSent?.();
        } catch (reason) {
            setText(comment);
            setError(reason instanceof Error ? reason.message : "Não foi possível adicionar a nota.");
        } finally {
            submittingRef.current = false;
            setSaving(false);
        }
    }

    return (
        <>
            <form onSubmit={(event) => { event.preventDefault(); void submit(); }} className={`flex items-end gap-1.5 ${compact ? "mt-1" : "mt-3"}`}>
                <textarea
                    ref={inputRef}
                    aria-label="Escrever nota interna"
                    placeholder="Adicionar nota..."
                    value={text}
                    disabled={saving}
                    onChange={(event) => setText(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            void submit();
                        }
                    }}
                    rows={2}
                    className={`min-h-10 min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 outline-none placeholder:text-slate-400 focus:border-brand ${compact ? "resize-none text-xs" : "resize-y text-sm"}`}
                />
                <button
                    type="submit"
                    aria-label="Enviar nota interna"
                    title="Enviar nota interna"
                    disabled={saving || !text.trim()}
                    className={`flex shrink-0 cursor-pointer items-center justify-center rounded-xl bg-brand text-white transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50 ${compact ? "h-9 w-9" : "h-10 w-10"}`}
                >
                    {saving ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />}
                </button>
            </form>
            {error && <p role="alert" className="mt-2 text-xs text-red">{error}</p>}
        </>
    );
}

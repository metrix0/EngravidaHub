// components/inbox/InboxPrewrittenMessagesController.tsx
"use client";

import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type RefObject,
} from "react";
import {createPortal} from "react-dom";
import {LoaderCircle, Send} from "lucide-react";
import {usePathname} from "next/navigation";
import {WHATSAPP_TRANSFER_COMMANDS} from "@/lib/inbox/whatsappTransfer";

export type PrewrittenMessage = {
    id: string;
    command: string;
    text: string;
};

type ComposerElements = {
    container: HTMLElement;
    textarea: HTMLTextAreaElement;
    shortcutButton: HTMLButtonElement;
};

type MenuPosition = {
    left: number;
    bottom: number;
    width: number;
};

export default function InboxPrewrittenMessagesController({
    messageListRef,
    composerContainerRef,
    transferThreadId,
}: {
    messageListRef: RefObject<HTMLDivElement | null>;
    composerContainerRef?: RefObject<HTMLDivElement | null>;
    transferThreadId?: string | null;
}) {
    const pathname = usePathname();
    const isInbox = pathname === "/inbox" || pathname.startsWith("/inbox/");

    const [composer, setComposer] = useState<ComposerElements | null>(null);
    const [openSource, setOpenSource] = useState<"shortcut" | "slash" | null>(null);
    const isOpen = openSource !== null;
    const [query, setQuery] = useState("");
    const [baseMessages, setMessages] = useState<PrewrittenMessage[]>([]);
    const [transferTemplates, setTransferTemplates] = useState<{ threadId: string; messages: PrewrittenMessage[] } | null>(null);
    const [messagesLoading, setMessagesLoading] = useState(true);
    const [messagesError, setMessagesError] = useState<string | null>(null);
    const [sendingMessageId, setSendingMessageId] = useState<string | null>(null);
    const [sendError, setSendError] = useState<string | null>(null);
    const [position, setPosition] = useState<MenuPosition | null>(null);

    const popupRef = useRef<HTMLDivElement>(null);
    const composerRef = useRef<ComposerElements | null>(null);

    useEffect(() => {
        if (!isInbox) return;
        let cancelled = false;
        const load = () => {
            void (async () => {
                try {
                    const response = await fetch("/api/inbox/message-templates", { cache: "no-store" });
                    const body: { templates?: PrewrittenMessage[]; error?: string } = await response.json();
                    if (!response.ok) throw new Error(body.error ?? "Erro ao carregar mensagens prontas");
                    if (!cancelled) setMessages(body.templates ?? []);
                } catch (error) {
                    if (!cancelled) {
                        setMessagesError(error instanceof Error ? error.message : "Erro ao carregar mensagens prontas");
                    }
                } finally {
                    if (!cancelled) setMessagesLoading(false);
                }
            })();
        };

        // Only one request per mount, scheduled after the Inbox has rendered.
        if ("requestIdleCallback" in window) {
            const id = window.requestIdleCallback(load, { timeout: 1500 });
            return () => { cancelled = true; window.cancelIdleCallback(id); };
        }
        const id = setTimeout(load, 0);
        return () => { cancelled = true; clearTimeout(id); };
    }, [isInbox]);

    const hasTransferTemplate = baseMessages.some(message => WHATSAPP_TRANSFER_COMMANDS.includes(message.command));
    useEffect(() => {
        if (!isInbox || !transferThreadId || !hasTransferTemplate) return;
        const controller = new AbortController();
        void (async () => {
            try {
                const response = await fetch("/api/inbox/message-templates?threadId=" + encodeURIComponent(transferThreadId), {
                    cache: "no-store", signal: controller.signal,
                });
                if (!response.ok) return;
                const body: { templates?: PrewrittenMessage[] } = await response.json();
                if (!controller.signal.aborted) {
                    setTransferTemplates({ threadId: transferThreadId, messages: body.templates ?? [] });
                }
            } catch (error) {
                if (!controller.signal.aborted) console.error("[inbox] WhatsApp template loading failed", error);
            }
        })();
        return () => controller.abort();
    }, [isInbox, transferThreadId, hasTransferTemplate]);

    const messages = useMemo(() => {
        if (!transferThreadId) return baseMessages;
        const personalized = transferTemplates?.threadId === transferThreadId
            ? new Map(transferTemplates.messages.map(message => [message.id, message]))
            : new Map();
        return baseMessages.flatMap(message => {
            if (!WHATSAPP_TRANSFER_COMMANDS.includes(message.command)) return [message];
            const resolved = personalized.get(message.id);
            return resolved ? [resolved] : [];
        });
    }, [baseMessages, transferThreadId, transferTemplates]);

    const filteredMessages = useMemo(() => {
        const trimmedQuery = query.trim();

        if (!trimmedQuery.startsWith("/")) {
            return messages;
        }

        const normalizedQuery = normalize(trimmedQuery);

        const exactMatches: PrewrittenMessage[] = [];
        const commandMatches: PrewrittenMessage[] = [];
        const textMatches: PrewrittenMessage[] = [];

        for (const message of messages) {
            const command = normalize(message.command);
            if (command === normalizedQuery) {
                exactMatches.push(message);
            } else if (command.startsWith(normalizedQuery)) {
                commandMatches.push(message);
            } else if (normalize(message.text).includes(normalizedQuery.slice(1))) {
                textMatches.push(message);
            }
        }

        return [...exactMatches, ...commandMatches, ...textMatches];
    }, [query, messages]);

    const sendImmediately = useCallback(async (message: PrewrittenMessage) => {
        const currentComposer = composerRef.current;

        if (
            !currentComposer ||
            currentComposer.textarea.disabled ||
            sendingMessageId
        ) {
            return;
        }

        setSendingMessageId(message.id);
        setSendError(null);
        setComposerValue(currentComposer.textarea, message.text);
        setQuery(message.text);

        const sent = await clickSendWhenReady(currentComposer.container);

        if (sent) {
            setOpenSource(null);
        } else {
            setSendError(
                "A mensagem foi aplicada, mas não foi possível acionar o envio automaticamente.",
            );
            currentComposer.textarea.focus();
        }

        setSendingMessageId(null);
    }, [sendingMessageId]);

    useEffect(() => {
        if (!isInbox) {
            composerRef.current = null;
            setComposer(null);
            setOpenSource(null);
            return;
        }

        const messageList = messageListRef.current;
        const container = composerContainerRef ? composerContainerRef.current : messageList?.parentElement;

        if (!container) return;

        function syncComposer() {
            const textarea = container!.querySelector<HTMLTextAreaElement>(
                composerContainerRef
                    ? "textarea"
                    : 'textarea[placeholder="Responder como atendente..."], textarea[placeholder="Janela de 24h encerrada"], textarea[placeholder="Janela de 7 dias encerrada"]',
            );
            const shortcutButton = container!.querySelector<HTMLButtonElement>(
                'button[title="Template"], button[title="Mensagens prontas"]',
            );

            if (!textarea || !shortcutButton) {
                composerRef.current = null;
                setComposer(null);
                return;
            }

            const nextComposer = {container: container!, textarea, shortcutButton};
            composerRef.current = nextComposer;
            setComposer((current) => {
                if (
                    current?.container === nextComposer.container &&
                    current.textarea === nextComposer.textarea &&
                    current.shortcutButton === nextComposer.shortcutButton
                ) {
                    return current;
                }

                return nextComposer;
            });
            setQuery(textarea.value);
        }

        syncComposer();

        const observer = new MutationObserver(syncComposer);
        observer.observe(container, {
            attributes: true,
            attributeFilter: ["disabled", "placeholder", "title"],
            childList: true,
            subtree: true,
        });

        return () => observer.disconnect();
    }, [isInbox, messageListRef, composerContainerRef]);

    useEffect(() => {
        if (!composer) return;

        const {shortcutButton, textarea} = composer;
        const originalTitle = shortcutButton.title;
        const originalAriaLabel = shortcutButton.getAttribute("aria-label");

        shortcutButton.title = "Mensagens prontas";
        shortcutButton.setAttribute("aria-label", "Abrir mensagens prontas");

        function handleShortcutClick(event: MouseEvent) {
            event.preventDefault();
            event.stopPropagation();
            setQuery(textarea.value);
            setSendError(null);
            setOpenSource((current) => current ? null : "shortcut");
        }

        function handleTextareaInput(event: Event) {
            const inputEvent = event as InputEvent;
            const value = textarea.value;

            if (!inputEvent.isComposing) {
                const message = resolvePrewrittenMessage(value, messages, { allowLongerMatches: false });

                if (message) {
                    setComposerValue(textarea, message.text);
                    setQuery(message.text);
                    setSendError(null);
                    setOpenSource(null);
                    textarea.focus();
                    textarea.setSelectionRange(message.text.length, message.text.length);
                    return;
                }
            }

            setQuery(value);

            if (isSlashQuery(value)) {
                setSendError(null);
                setOpenSource("slash");
            } else if (event instanceof InputEvent) {
                // Programmatic template insertion leaves dismissal to the apply or send handler.
                setOpenSource((current) => current === "slash" ? null : current);
            }
        }

        function handleTextareaKeyDown(event: KeyboardEvent) {
            if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;

            const message = resolvePrewrittenMessage(textarea.value, messages);
            if (!message) return;

            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            void sendImmediately(message);
        }

        shortcutButton.addEventListener("click", handleShortcutClick, true);
        textarea.addEventListener("input", handleTextareaInput);
        textarea.addEventListener("keydown", handleTextareaKeyDown, true);

        return () => {
            shortcutButton.removeEventListener("click", handleShortcutClick, true);
            textarea.removeEventListener("input", handleTextareaInput);
            textarea.removeEventListener("keydown", handleTextareaKeyDown, true);

            if (shortcutButton.title === "Mensagens prontas") {
                shortcutButton.title = originalTitle;
            }

            if (originalAriaLabel === null) {
                shortcutButton.removeAttribute("aria-label");
            } else {
                shortcutButton.setAttribute("aria-label", originalAriaLabel);
            }
        };
    }, [composer, sendImmediately, messages]);

    useEffect(() => {
        if (!composer) return;

        composer.shortcutButton.setAttribute("aria-expanded", String(isOpen));
        return () => composer.shortcutButton.removeAttribute("aria-expanded");
    }, [composer, isOpen]);

    useEffect(() => {
        if (!isOpen || !composer) {
            setPosition(null);
            return;
        }

        function updatePosition() {
            const rect = composer!.shortcutButton.getBoundingClientRect();
            const width = Math.min(440, Math.max(280, window.innerWidth - 32));
            const left = Math.min(
                Math.max(16, rect.right - width),
                Math.max(16, window.innerWidth - width - 16),
            );

            setPosition({
                left,
                bottom: Math.max(16, window.innerHeight - rect.top + 8),
                width,
            });
        }

        updatePosition();
        window.addEventListener("resize", updatePosition);
        window.addEventListener("scroll", updatePosition, true);

        return () => {
            window.removeEventListener("resize", updatePosition);
            window.removeEventListener("scroll", updatePosition, true);
        };
    }, [composer, isOpen]);

    useEffect(() => {
        if (!isOpen || !composer) return;

        function handlePointerDown(event: MouseEvent) {
            const target = event.target as Node;

            if (
                popupRef.current?.contains(target) ||
                composer!.shortcutButton.contains(target)
            ) {
                return;
            }

            setOpenSource(null);
        }

        function handleEscape(event: KeyboardEvent) {
            if (event.key === "Escape") setOpenSource(null);
        }

        document.addEventListener("mousedown", handlePointerDown);
        document.addEventListener("keydown", handleEscape);

        return () => {
            document.removeEventListener("mousedown", handlePointerDown);
            document.removeEventListener("keydown", handleEscape);
        };
    }, [composer, isOpen]);

    function applyMessage(message: PrewrittenMessage) {
        const currentComposer = composerRef.current;
        if (!currentComposer || currentComposer.textarea.disabled) return;

        setComposerValue(currentComposer.textarea, message.text);
        setQuery(message.text);
        setSendError(null);
        setOpenSource(null);
        currentComposer.textarea.focus();
    }

    if (!isInbox || !composer || !isOpen || !position) return null;

    const menu = (
        <div
            ref={popupRef}
            role="dialog"
            aria-label="Mensagens prontas"
            className="fixed z-[100] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
            style={{left: position.left, bottom: position.bottom, width: position.width}}
        >
            <div className="max-h-[min(320px,60vh)] overflow-y-auto p-2 [scrollbar-color:#cbd5e1_transparent] [scrollbar-width:thin]">
                {filteredMessages.length > 0 ? (
                    <div className="space-y-2">
                        {filteredMessages.map((message) => {
                            const isSending = sendingMessageId === message.id;
                            const disabled = composer.textarea.disabled || !!sendingMessageId;

                            return (
                                <div
                                    key={message.id}
                                    className="relative min-w-0 rounded-xl border border-slate-200 transition-colors hover:border-slate-300"
                                >
                                    <button
                                        type="button"
                                        title="Aplicar no campo"
                                        disabled={disabled}
                                        onClick={() => applyMessage(message)}
                                        className="flex min-h-[52px] w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl py-2 pl-2 pr-[52px] text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        <span title={message.text} className="min-w-0 flex-1 truncate text-sm text-slate-600">
                                            {message.text}
                                        </span>
                                        <code title={message.command} className="block max-w-[45%] shrink-0 truncate rounded-md bg-brand-soft px-2 py-1 text-xs font-bold text-brand">
                                            {message.command}
                                        </code>
                                    </button>
                                    <button
                                        type="button"
                                        title="Enviar imediatamente"
                                        aria-label="Enviar mensagem imediatamente"
                                        disabled={disabled}
                                        onClick={() => void sendImmediately(message)}
                                        className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg bg-brand text-white shadow-sm transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        {isSending ? (
                                            <LoaderCircle size={14} className="animate-spin"/>
                                        ) : (
                                            <Send size={14}/>
                                        )}
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="px-4 py-8 text-center text-sm text-slate-500">
                        {messagesLoading ? "Carregando mensagens prontas..." : messagesError ?? "Nenhum comando encontrado."}
                    </div>
                )}

                {sendError ? (
                    <div className="mx-1 mt-2 rounded-lg bg-red-soft px-3 py-2 text-xs font-semibold text-red">
                        {sendError}
                    </div>
                ) : null}
            </div>
        </div>
    );

    return createPortal(menu, document.body);
}

export function resolvePrewrittenMessage(
    value: string,
    messages: PrewrittenMessage[],
    { allowLongerMatches = true } = {},
) {
    const normalizedValue = normalize(value);

    const exactMatch = messages.find(
        (message) => normalize(message.command) === normalizedValue,
    );

    if (exactMatch && !allowLongerMatches && messages.some((message) => {
        const command = normalize(message.command);
        return command.length > normalizedValue.length && command.startsWith(normalizedValue);
    })) {
        return undefined;
    }

    return exactMatch;
}

function isSlashQuery(value: string) {
    const trimmed = value.trim();
    return trimmed.startsWith("/") && !trimmed.includes("\n");
}

function normalize(value: string) {
    return value
        .trim()
        .toLocaleLowerCase("pt-BR")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
}

function setComposerValue(textarea: HTMLTextAreaElement, value: string) {
    const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
    )?.set;

    if (valueSetter) {
        valueSetter.call(textarea, value);
    } else {
        textarea.value = value;
    }

    textarea.dispatchEvent(new Event("input", {bubbles: true}));
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
}

function clickSendWhenReady(container: HTMLElement) {
    return new Promise<boolean>((resolve) => {
        let attempts = 0;
        const maximumAttempts = 18;

        function attemptSend() {
            const sendButton = container.querySelector<HTMLButtonElement>(
                'button[title="Enviar"]',
            );

            if (sendButton && !sendButton.disabled) {
                sendButton.click();
                resolve(true);
                return;
            }

            attempts += 1;

            if (attempts >= maximumAttempts) {
                resolve(false);
                return;
            }

            window.requestAnimationFrame(attemptSend);
        }

        window.requestAnimationFrame(attemptSend);
    });
}

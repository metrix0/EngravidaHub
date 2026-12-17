// components/conversations/ChatMessageBubble.tsx
"use client";

import Image from "next/image";
import { Download, ExternalLink, FileAudio, FileText, LoaderCircle, Reply } from "lucide-react";
import { useState } from "react";

import { isPreservedMessageText } from "@/lib/messages/preservedMessage";
import { parseInstagramReelMessage } from "@/lib/messages/instagramReel";

export type SharedChatMessage = {
    id: string;
    local_send_state?: "sending" | "accepted";
    text: string;
    from?: string | null;
    sender_type?: string | null;
    sender_name?: string | null;
    sender_label?: string | null;
    sent_at?: string | null;
    time?: string | null;
    sequence_index?: number | null;
    conversation_boundary_label?: string | null;
    external_id?: string | null;
    external_contact_id?: string | null;
};

type ChatMessageBubbleProps = {
    message: SharedChatMessage;
    attachmentAccess?: "inbox" | "conversation";
    onQuoteMessage?: (quote: string) => void;
};

type MessageAttachment = {
    path: string | null;
    legacyMessageId: string | null;
    name: string;
    mimeType: string;
    size: number | null;
    imageHint: boolean;
};

const LEGACY_ATTACHMENT_MARKER = "\n::engravida-attachment::";
const ATTACHMENT_METADATA_PREFIX = "engravida-attachment:";
const TAG_CHARACTER_PATTERN = /[\u{E0020}-\u{E007E}]+\u{E007F}/u;
const LEGACY_MEDIA_PATTERN =
    /^\[(Imagem|Vídeo|Áudio|Arquivo) enviado\](?:\s+([\s\S]+))?$/i;
const MAX_QUOTE_LENGTH = 160;

export function ChatMessageBubble({
    message,
    attachmentAccess = "inbox",
    onQuoteMessage,
}: ChatMessageBubbleProps) {
    if (isPreservedMessageText(message.text)) return null;

    const isAttendant = isAttendantMessage(message);
    const senderLabel = getSenderLabel(message, isAttendant);
    const timeLabel = getTimeLabel(message);
    const attachmentMessage = parseAttachmentMessage(message);
    const quote = onQuoteMessage && message.sender_type !== "system"
        ? getQuoteSnippet(message.text, attachmentMessage?.attachment.name)
        : "";

    return (
        <div className={`group/quote flex ${isAttendant ? "justify-end" : "justify-start"}`}>
            <div
                className={`min-w-0 max-w-[min(72%,520px)] overflow-hidden rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm ${
                    isAttendant
                        ? "rounded-br-sm bg-brand text-white"
                        : "rounded-bl-sm bg-white text-slate-800"
                }`}
            >
                <div
                    className={`mb-1 text-[11px] font-bold ${
                        isAttendant ? "text-white/75" : "text-slate-400"
                    }`}
                >
                    {senderLabel}
                </div>

                <ChatMessageContent
                    message={message}
                    isAttendant={isAttendant}
                    attachmentAccess={attachmentAccess}
                    attachmentMessage={attachmentMessage}
                />

                <div
                    className={`mt-1 text-right text-xs ${
                        isAttendant ? "text-white/80" : "text-slate-400"
                    }`}
                >
                    {message.local_send_state === "sending" ? (
                        <span role="status" aria-label="Enviando mensagem" title="Enviando mensagem" className="inline-flex align-middle">
                            <LoaderCircle size={12} className="animate-spin" aria-hidden="true" />
                        </span>
                    ) : timeLabel}
                </div>
            </div>

            {quote && onQuoteMessage ? (
                <div className={`relative w-0 shrink-0 self-start ${isAttendant ? "order-first" : ""}`}>
                    <button
                        type="button"
                        aria-label="Citar mensagem"
                        title="Citar mensagem"
                        onClick={() => onQuoteMessage(quote)}
                        className={`absolute top-0 flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:opacity-100 group-hover/quote:opacity-100 [@media(hover:hover)]:opacity-0 ${
                            isAttendant ? "right-0" : "left-0"
                        }`}
                    >
                        <Reply size={15} aria-hidden="true" />
                    </button>
                </div>
            ) : null}
        </div>
    );
}

function getQuoteSnippet(text: string, attachmentName?: string) {
    const snippet = (attachmentName ?? text.split(LEGACY_ATTACHMENT_MARKER, 1)[0])
        .replace(TAG_CHARACTER_PATTERN, "")
        .replace(/\s+/g, " ")
        .trim();
    const characters = Array.from(snippet);
    return characters.length > MAX_QUOTE_LENGTH
        ? `${characters.slice(0, MAX_QUOTE_LENGTH - 1).join("").trimEnd()}…`
        : snippet;
}

export function ChatMessageContent({
    message,
    isAttendant = false,
    attachmentAccess = "inbox",
    attachmentMessage = parseAttachmentMessage(message),
}: {
    message: SharedChatMessage;
    isAttendant?: boolean;
    attachmentAccess?: "inbox" | "conversation";
    attachmentMessage?: ReturnType<typeof parseAttachmentMessage>;
}) {
    if (isPreservedMessageText(message.text)) return null;

    const reel = !attachmentMessage ? parseInstagramReelMessage(message.text) : null;
    if (reel) {
        return (
            <div className="min-w-0">
                {reel.caption ? <p className="mb-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{reel.caption}</p> : null}
                <a href={reel.url} target="_blank" rel="noopener noreferrer"
                    className={`flex min-w-0 items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${isAttendant ? "border-white/20 bg-white/10 hover:bg-white/15" : "border-slate-200 bg-slate-50 hover:bg-slate-100"}`}>
                    <ExternalLink size={16} className="shrink-0" aria-hidden="true" />
                    <span>Abrir Reel no Instagram</span>
                </a>
            </div>
        );
    }

    return attachmentMessage ? (
        <AttachmentContent
            attachment={attachmentMessage.attachment}
            isAttendant={isAttendant}
            attachmentAccess={attachmentAccess}
        />
    ) : (
        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
            {message.text}
        </p>
    );
}

function AttachmentContent({
    attachment,
    isAttendant,
    attachmentAccess,
}: {
    attachment: MessageAttachment;
    isAttendant: boolean;
    attachmentAccess: "inbox" | "conversation";
}) {
    const [imageFailed, setImageFailed] = useState(false);
    const [audioFailed, setAudioFailed] = useState(false);
    const [videoFailed, setVideoFailed] = useState(false);
    const [audioOnlyVideo, setAudioOnlyVideo] = useState(false);
    const attachmentUrl = attachment.path
        ? attachmentAccess === "conversation"
            ? `/api/conversations/media?path=${encodeURIComponent(attachment.path)}`
            : `/api/inbox/attachments?path=${encodeURIComponent(attachment.path)}`
        : `/api/conversations/media?message_id=${encodeURIComponent(
              attachment.legacyMessageId ?? "",
          )}`;
    const isImage = isImageAttachment(attachment);
    const isAudio = attachment.mimeType.startsWith("audio/");
    const isVideo = attachment.mimeType.startsWith("video/");

    if (isAudio || audioOnlyVideo) {
        return (
            <div className="min-w-0">
                <div
                    className={`rounded-xl border p-2 ${
                        isAttendant
                            ? "border-white/20 bg-white"
                            : "border-slate-200 bg-slate-50"
                    }`}
                >
                    {audioFailed ? (
                        <div className="flex min-h-10 items-center gap-2 px-2 text-xs font-semibold text-slate-500">
                            <FileAudio size={15} className="shrink-0" />
                            <span>Não foi possível reproduzir este áudio.</span>
                        </div>
                    ) : (
                        <audio
                            controls
                            preload="metadata"
                            src={attachmentUrl}
                            onError={() => setAudioFailed(true)}
                            className="block h-10 w-[320px] max-w-full"
                        >
                            Seu navegador não oferece suporte à reprodução de áudio.
                        </audio>
                    )}
                </div>
            </div>
        );
    }

    if (isVideo && !videoFailed) {
        return (
            <video
                controls
                preload="metadata"
                src={attachmentUrl}
                onLoadedMetadata={(event) => {
                    if (event.currentTarget.videoWidth === 0) {
                        setAudioOnlyVideo(true);
                    }
                }}
                onError={() => {
                    if (attachment.mimeType === "video/mp4") {
                        setAudioOnlyVideo(true);
                    } else {
                        setVideoFailed(true);
                    }
                }}
                className="block max-h-72 w-[320px] max-w-full rounded-xl bg-black"
            >
                Seu navegador não oferece suporte à reprodução de vídeo.
            </video>
        );
    }

    return (
        <div className="min-w-0 max-w-full overflow-hidden">
            {isImage && !imageFailed ? (
                <a
                    href={attachmentUrl}
                    target="_blank"
                    rel="noreferrer"
                    title="Abrir imagem"
                    className="block max-w-full overflow-hidden rounded-xl bg-white"
                >
                    <Image
                        src={attachmentUrl}
                        alt={attachment.name}
                        width={640}
                        height={480}
                        unoptimized
                        onError={() => setImageFailed(true)}
                        className="block h-auto max-h-72 w-full max-w-full object-contain"
                    />
                </a>
            ) : (
                <a
                    href={attachmentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className={`flex min-w-0 items-center gap-3 rounded-xl border px-3 py-3 transition ${
                        isAttendant
                            ? "border-white/20 bg-white/10 hover:bg-white/15"
                            : "border-slate-200 bg-slate-50 hover:bg-slate-100"
                    }`}
                >
                    <span
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                            isAttendant
                                ? "bg-white/15 text-white"
                                : "bg-white text-slate-500"
                        }`}
                    >
                        {isAudio ? (
                            <FileAudio size={19} />
                        ) : (
                            <FileText size={19} />
                        )}
                    </span>

                    <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">
                            {attachment.name}
                        </span>
                        {attachment.size ? (
                            <span
                                className={`mt-0.5 block text-xs ${
                                    isAttendant
                                        ? "text-white/70"
                                        : "text-slate-400"
                                }`}
                            >
                                {formatAttachmentSize(attachment.size)}
                            </span>
                        ) : null}
                    </span>

                    <Download size={17} className="shrink-0" />
                </a>
            )}
        </div>
    );
}

export function isAttendantMessage(message: SharedChatMessage) {
    const from = normalize(message.from ?? "");
    const senderType = normalize(message.sender_type ?? "");

    return (
        from === "attendant" ||
        senderType.includes("attendant") ||
        senderType.includes("atendente") ||
        senderType.includes("bot") ||
        senderType.includes("system") ||
        senderType.includes("sistema")
    );
}

function getSenderLabel(message: SharedChatMessage, isAttendant: boolean) {
    const explicitLabel = message.sender_label?.trim();
    if (explicitLabel) return explicitLabel;

    if (!isAttendant) return "Cliente";

    const rawName = message.sender_name?.trim();

    if (!rawName || isEmail(rawName)) {
        if (normalize(message.sender_type ?? "").includes("bot")) return "Bot";
        if (normalize(message.sender_type ?? "").includes("system")) {
            return "Sistema";
        }
        return "Atendente";
    }

    return rawName;
}

function getTimeLabel(message: SharedChatMessage) {
    if (message.time) return message.time;
    if (!message.sent_at) return "";

    return new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        hour: "2-digit",
        minute: "2-digit",
    }).format(new Date(message.sent_at));
}

function parseAttachmentMessage(message: SharedChatMessage) {
    const metadataText = readAttachmentMetadata(message.text);
    if (!metadataText) return parseLegacyMediaMessage(message);

    const params = new URLSearchParams(metadataText);
    const path = params.get("path")?.trim() ?? "";
    const name = params.get("name")?.trim() ?? "";
    const mimeType = params.get("mime_type")?.trim().toLowerCase() ?? "";
    const rawSize = Number(params.get("size") ?? 0);

    if (!path || !name || !mimeType) return null;

    return {
        attachment: {
            path,
            legacyMessageId: null,
            name,
            mimeType,
            size: Number.isFinite(rawSize) && rawSize > 0 ? rawSize : null,
            imageHint: /^📷\s*Imagem\b/i.test(message.text.trim()),
        } satisfies MessageAttachment,
    };
}

function parseLegacyMediaMessage(message: SharedChatMessage) {
    if (!message.external_id || !message.external_contact_id) return null;

    const match = LEGACY_MEDIA_PATTERN.exec(message.text.trim());
    if (!match) return null;

    const kind = normalize(match[1]);
    const suppliedName = match[2]?.trim() || null;
    const properties = {
        imagem: { name: "Imagem recebida", mimeType: "image/legacy" },
        video: { name: "Vídeo recebido", mimeType: "video/legacy" },
        audio: { name: "Áudio recebido", mimeType: "audio/legacy" },
        arquivo: {
            name: "Arquivo recebido",
            mimeType: "application/octet-stream",
        },
    }[kind];

    if (!properties) return null;

    return {
        attachment: {
            path: null,
            legacyMessageId: message.id,
            name: suppliedName ?? properties.name,
            mimeType: properties.mimeType,
            size: null,
            imageHint: kind === "imagem",
        } satisfies MessageAttachment,
    };
}

function readAttachmentMetadata(text: string) {
    const legacyMarkerIndex = text.indexOf(LEGACY_ATTACHMENT_MARKER);

    if (legacyMarkerIndex >= 0) {
        return text.slice(
            legacyMarkerIndex + LEGACY_ATTACHMENT_MARKER.length,
        );
    }

    const tagMatch = text.match(TAG_CHARACTER_PATTERN)?.[0];
    if (!tagMatch) return null;

    const decoded = [...tagMatch]
        .filter((character) => character.codePointAt(0) !== 0xe007f)
        .map((character) =>
            String.fromCharCode((character.codePointAt(0) ?? 0) - 0xe0000),
        )
        .join("");

    if (!decoded.startsWith(ATTACHMENT_METADATA_PREFIX)) return null;

    return decoded.slice(ATTACHMENT_METADATA_PREFIX.length);
}

function formatAttachmentSize(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;

    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageAttachment(attachment: MessageAttachment) {
    if (attachment.imageHint || attachment.mimeType.startsWith("image/")) {
        return true;
    }

    return /\.(?:avif|bmp|gif|heic|heif|jpe?g|png|svg|webp)$/i.test(
        attachment.name.split(/[?#]/, 1)[0] ?? "",
    );
}

function isEmail(value: string) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function normalize(value: string) {
    return value
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "");
}

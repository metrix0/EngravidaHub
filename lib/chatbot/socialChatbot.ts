// lib/chatbot/socialChatbot.ts
import { randomUUID } from "node:crypto";

import { isChatbotEnabled, recordChatbotAttendance } from "@/lib/chatbot/runtime";
import type { ChatbotOption } from "@/lib/chatbot/outOfHoursChatbot";
import type { ParsedZernioMessage } from "@/lib/importers/zernio/parseZernioWebhook";
import { getInboxReplyState } from "@/lib/inbox/replyWindow";
import { supabase } from "@/lib/supabase/client";
import { parseInstagramReelMessage } from "@/lib/messages/instagramReel";
import { sendZernioInboxMessage } from "@/lib/zernio/client";
import { socialZernioExternalMessageId, splitInstagramMessage } from "@/lib/zernio/messageText";

const BOT_NAME = "Assistente Virtual da Engravida";
const BRAZIL_CLOCK = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Sao_Paulo", hourCycle: "h23", hour: "2-digit",
    minute: "2-digit", second: "2-digit",
});
const MAX_EVENT_AGE_MS = 5 * 60_000;

export function socialChatbotNightStart(now = new Date()): string | null {
    const [hour, minute, second] = BRAZIL_CLOCK.format(now).split(":").map(Number);
    if (hour >= 7 && hour < 22) return null;
    const elapsedHours = hour >= 22 ? hour - 22 : hour + 2;
    return new Date(now.getTime() - ((elapsedHours * 60 + minute) * 60 + second) * 1000 - now.getMilliseconds()).toISOString();
}

function messageText(text: string) {
    const cleaned = text.replace(/[\u{E0000}-\u{E007F}]/gu, "").trim();
    const reel = parseInstagramReelMessage(cleaned);
    if (reel) return reel.caption.trim();
    return /^\[(?:Mensagem do (?:Instagram|Facebook)|Imagem enviada|Vídeo enviado|Áudio enviado|Arquivo enviado)\]$/u.test(cleaned)
        || (cleaned !== text.trim() && /^(?:📷 Imagem|🎥 Vídeo|🎵 Áudio|📎 .+)$/u.test(cleaned))
        ? "" : cleaned;
}

export function shouldHandleSocialChatbotMessage(message: ParsedZernioMessage, now = new Date()) {
    if (!isChatbotEnabled() || message.sender_type !== "client" || message.edit ||
        !messageText(message.text) || !message.external_thread_id || !message.external_account_id) return false;
    const start = socialChatbotNightStart(now);
    const sent = Date.parse(message.sent_at);
    return Boolean(start && sent >= Date.parse(start) && sent <= now.getTime() + 60_000 &&
        now.getTime() - sent <= MAX_EVENT_AGE_MS);
}

export function renderSocialChatbotReply(reply: string, options: ChatbotOption[]) {
    if (!options.length) return reply;
    return [reply, ...options.map((option, index) => (index + 1) + ". " + option.label),
        "Responda com o número da opção ou escreva sua dúvida."].filter(Boolean).join("\n\n");
}

export function resolveSocialChatbotOption(message: string, options: ChatbotOption[]) {
    const normalized = message.trim();
    if (/^\d{1,2}$/.test(normalized)) {
        return options[Number(normalized) - 1]?.id ?? message;
    }
    const matches = options.filter(option => option.label.localeCompare(normalized, "pt-BR", { sensitivity: "base" }) === 0);
    return matches.length === 1 ? matches[0].id : message;
}

type Claim = { status: "ready"; messages: Array<{ text: string }>; phone: string | null } |
    { status: "busy" | "skip" };

async function previousTurn(sessionKey: string, nightStart: string) {
    const { data, error } = await supabase.from("chatbot_attendance_conversations")
        .select("id,stage,status").eq("session_key", sessionKey).gte("updated_at", nightStart)
        .order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    if (!data || data.status !== "active") return { stage: "menu", options: [] as ChatbotOption[] };
    const { data: turn, error: turnError } = await supabase.from("chatbot_attendance_turns")
        .select("options").eq("conversation_id", data.id).order("id", { ascending: false }).limit(1).maybeSingle();
    if (turnError) throw turnError;
    const options: ChatbotOption[] = Array.isArray(turn?.options) ? turn.options.filter(
        (option: ChatbotOption) => typeof option?.id === "string" && typeof option?.label === "string",
    ) : [];
    return { stage: data.stage, options };
}

async function canSend(threadId: string, message: ParsedZernioMessage, nightStart: string, token: string) {
    if (!isChatbotEnabled() || socialChatbotNightStart() !== nightStart) return false;
    const { data, error } = await supabase.rpc("can_send_social_chatbot_turn", {
        p_thread_id: threadId, p_token: token,
    });
    if (error) throw error;
    if (!data || data.channel !== message.channel || data.external_thread_id !== message.external_thread_id ||
        data.external_account_id !== message.external_account_id) return false;
    const window = getInboxReplyState(data.last_client_message_at, true);
    return window.canReply && !window.humanAgent;
}

async function persistReply(threadId: string, message: ParsedZernioMessage, text: string,
    sent: Awaited<ReturnType<typeof sendZernioInboxMessage>>) {
    const externalId = socialZernioExternalMessageId(sent.id, message.channel);
    // Retry only local persistence; never re-send an accepted provider message.
    for (let attempt = 0; attempt < 3; attempt++) {
        const { data, error } = await supabase.rpc("persist_zernio_message", {
            p_thread_id: threadId,
            p_message: {
                sender_type: "attendant", sender_name: BOT_NAME, text, sent_at: sent.sentAt,
                external_id: externalId, external_thread_id: message.external_thread_id,
            },
        });
        if (!error && data?.message?.id) {
            const { error: markError } = await supabase.from("messages").update({ sender_type: "bot" })
                .eq("id", data.message.id).eq("thread_id", threadId).eq("sender_name", BOT_NAME);
            if (!markError) return;
        }
    }
    throw new Error("Social chatbot reply accepted but local persistence failed");
}

export async function handleSocialChatbotMessage(threadId: string, messageId: string, message: ParsedZernioMessage) {
    if (!shouldHandleSocialChatbotMessage(message)) return;
    const nightStart = socialChatbotNightStart();
    if (!nightStart) return;
    const sessionKey = message.platform + ":" + threadId;
    const deadline = AbortSignal.timeout(52_000);
    // A persistent lease serializes concurrent webhooks across server instances.
    // The owner also drains messages received while it was answering.
    while (!deadline.aborted && isChatbotEnabled() && socialChatbotNightStart() === nightStart) {
        const token = randomUUID();
        let claimed = false;
        let handoff = true;
        try {
            const { data, error } = await supabase.rpc("claim_social_chatbot_turn", {
                p_thread_id: threadId, p_message_id: messageId, p_night_start: nightStart, p_token: token,
            });
            if (error) throw error;
            const claim = data as Claim;
            if (claim.status !== "ready") return;
            claimed = true;
            const incoming = claim.messages.map(row => messageText(row.text)).filter(Boolean).join("\n");
            if (!incoming || incoming.length > 2000 || !await canSend(threadId, message, nightStart, token)) return;
            const previous = await previousTurn(sessionKey, nightStart);
            const { processChatbotMessage } = await import("@/lib/chatbot/processChatbotMessage");
            const response = await processChatbotMessage({
                message: resolveSocialChatbotOption(incoming, previous.options),
                stage: previous.stage, phone: claim.phone, sessionKey,
                signal: AbortSignal.any([deadline, AbortSignal.timeout(25_000)]),
            });
            if (deadline.aborted || !await canSend(threadId, message, nightStart, token)) return;
            const reply = renderSocialChatbotReply(response.reply, response.options);
            // Messenger also accepts these chunks; use the existing Instagram
            // splitter for both channels to stay within provider text limits.
            for (const text of splitInstagramMessage(reply)) {
                if (deadline.aborted || !await canSend(threadId, message, nightStart, token)) return;
                const sent = await sendZernioInboxMessage({
                    conversationId: message.external_thread_id, accountId: message.external_account_id,
                    message: text, humanAgent: false, signal: AbortSignal.any([deadline, AbortSignal.timeout(20_000)]),
                });
                await persistReply(threadId, message, text, sent);
            }
            const recorded = await recordChatbotAttendance(sessionKey, incoming, response);
            handoff = !recorded || response.action === "queue_human";
        } catch (error) {
            // The original inbound message is already safely in the human Inbox.
            // On uncertainty do not retry delivery or continue the bot conversation.
            console.error("[social-chatbot] turn failed", threadId, error instanceof Error ? error.name : "database_error");
            return;
        } finally {
            if (claimed) {
                try {
                    const { error } = await supabase.from("chatbot_social_state")
                        .update({ lease_token: null, lease_until: null, handed_off: handoff })
                        .eq("thread_id", threadId).eq("lease_token", token);
                    if (error) throw error;
                } catch {
                    console.error("[social-chatbot] lease release failed", threadId);
                    handoff = true;
                }
            }
        }
        if (handoff) return;
    }
}

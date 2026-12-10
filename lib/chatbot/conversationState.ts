// lib/chatbot/conversationState.ts
import { supabase } from "@/lib/supabase/client";

const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export type ChatbotConversationTurn = {
    message: string;
    reply: string;
};

const MAX_HISTORY_TURNS = 10;

export type ChatbotConversationState = {
    clarification_pending: boolean;
    awaiting_schedule_interest: boolean;
    history: ChatbotConversationTurn[];
};

const EMPTY_STATE: ChatbotConversationState = {
    clarification_pending: false,
    awaiting_schedule_interest: false,
    history: [],
};

export async function loadChatbotConversationState(
    sessionKey: string | null | undefined,
): Promise<ChatbotConversationState> {
    if (!sessionKey) return EMPTY_STATE;

    const { data, error } = await supabase
        .from("chatbot_conversation_sessions")
        .select(
            "clarification_pending, awaiting_schedule_interest, history, updated_at",
        )
        .eq("session_key", sessionKey)
        .maybeSingle();

    if (error) throw error;
    if (!data) return EMPTY_STATE;

    const updatedAt = new Date(data.updated_at).getTime();
    if (
        Number.isFinite(updatedAt) &&
        Date.now() - updatedAt > SESSION_MAX_AGE_MS
    ) {
        await resetChatbotConversationState(sessionKey);
        return EMPTY_STATE;
    }

    return {
        clarification_pending: data.clarification_pending === true,
        awaiting_schedule_interest:
            data.awaiting_schedule_interest === true,
        history: sanitizeHistory(data.history),
    };
}

export async function saveChatbotConversationState(
    sessionKey: string | null | undefined,
    state: ChatbotConversationState,
) {
    if (!sessionKey) return;

    const now = new Date().toISOString();
    const { error } = await supabase
        .from("chatbot_conversation_sessions")
        .upsert(
            {
                session_key: sessionKey,
                clarification_pending: state.clarification_pending,
                awaiting_schedule_interest:
                    state.awaiting_schedule_interest,
                history: sanitizeHistory(state.history),
                updated_at: now,
            },
            { onConflict: "session_key" },
        );

    if (error) throw error;
}

export async function resetChatbotConversationState(
    sessionKey: string | null | undefined,
) {
    if (!sessionKey) return;

    const { error } = await supabase
        .from("chatbot_conversation_sessions")
        .delete()
        .eq("session_key", sessionKey);

    if (error) throw error;
}

function sanitizeHistory(value: unknown): ChatbotConversationTurn[] {
    if (!Array.isArray(value)) return [];
    return value
        .filter((turn): turn is ChatbotConversationTurn =>
            !!turn && typeof turn.message === "string" && typeof turn.reply === "string")
        .slice(-MAX_HISTORY_TURNS)
        .map(({ message, reply }) => ({ message: message.slice(0, 2000), reply: reply.slice(0, 3800) }));
}

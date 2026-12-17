// lib/chatbot/runtime.ts
import { supabase } from "@/lib/supabase/client";
import type { processChatbotMessage } from "@/lib/chatbot/processChatbotMessage";

export function isChatbotEnabled() {
    return (process.env.CHATBOT_ENABLED ?? "false").trim().toLowerCase() === "true";
}

export async function recordChatbotAttendance(
    sessionKey: string | null,
    message: string,
    response: Awaited<ReturnType<typeof processChatbotMessage>>,
) {
    try {
        const { error } = await supabase.rpc("record_chatbot_attendance", {
            p_session_key: sessionKey,
            p_message: message,
            p_reply: response.reply,
            p_action: response.action,
            p_stage: response.stage,
            p_options: response.options,
            p_subject: response.subject ?? (response.scheduling && response.stage === "menu" ? "Agendamento" : null),
        }).abortSignal(AbortSignal.timeout(1500));
        if (error) console.error("[chatbot] attendance tracking failed", error.code);
        return !error;
    } catch {
        console.error("[chatbot] attendance tracking failed");
        return false;
    }
}

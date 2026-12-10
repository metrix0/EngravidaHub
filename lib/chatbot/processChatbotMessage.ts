// lib/chatbot/processChatbotMessage.ts
import { normalizePhoneIdentity } from "@/lib/clients/phoneIdentity";
import {
    buildChatbotReply,
    normalizeChatbotStage,
    routeOutOfHoursChatbot,
    type ChatbotStage,
    type OutOfHoursChatbotReply,
} from "@/lib/chatbot/outOfHoursChatbot";
import {
    loadChatbotConversationState,
    resetChatbotConversationState,
    saveChatbotConversationState,
    type ChatbotConversationState,
} from "@/lib/chatbot/conversationState";
import {
    handleChatbotScheduling,
    hasActiveChatbotSchedulingSession,
    resetChatbotSchedulingSession,
    startChatbotScheduling,
} from "@/lib/chatbot/scheduling";

export const INITIAL_CHATBOT_MESSAGE = "__initial__";

const INITIAL_PROMPT_MESSAGE =
    "Olá sou a Assistente Virtual da Engravida! 😊 Nosso time técnico está fora do horário de atendimento, mas posso adiantar seu atendimento agora. Sobre qual assunto você quer falar?";

type ProcessedChatbotReply = Omit<OutOfHoursChatbotReply, "action"> & {
    action: OutOfHoursChatbotReply["action"] | "end_conversation";
} & Record<string, unknown>;

export async function processChatbotMessage({
    message,
    stage: rawStage,
    phone,
    sessionKey,
    signal,
}: {
    message: string;
    stage?: string | null;
    phone?: string | null;
    sessionKey?: string | null;
    signal?: AbortSignal;
}): Promise<ProcessedChatbotReply> {
    const stage = normalizeChatbotStage(rawStage);
    const isInitialPrompt = message === INITIAL_CHATBOT_MESSAGE;
    const conversationState = await loadChatbotConversationState(sessionKey);

    if (isInitialPrompt) {
        if (sessionKey) {
            await Promise.all([
                resetChatbotSchedulingSession(sessionKey),
                resetChatbotConversationState(sessionKey),
            ]);
        }

        const response = buildInitialPromptResponse(buildChatbotReply({
            action: "reply",
            route: "deterministic",
            stage: "menu",
            reply: INITIAL_PROMPT_MESSAGE,
            options: [],
        }));
        await rememberTurn(sessionKey, { ...conversationState, history: [] }, "Início da conversa", response);
        return response;
    }

    if (isEndConversationRequest(message)) {
        if (sessionKey) {
            await Promise.all([
                resetChatbotSchedulingSession(sessionKey),
                resetChatbotConversationState(sessionKey),
            ]);
        }
        return buildEndConversationResponse(stage);
    }

    if (sessionKey && (await hasActiveChatbotSchedulingSession(sessionKey))) {
        const schedulingResponse = await handleChatbotScheduling({ sessionKey, message });
        if (schedulingResponse) return schedulingResponse;
    }

    const legacyScheduleConfirmation = message.trim() === "common:schedule" ||
        (conversationState.awaiting_schedule_interest && !conversationState.history.length &&
            /^(sim|sim quero|quero|tenho interesse|tenho sim|pode ser|claro|gostaria|vamos|bora|quero agendar|quero marcar)$/.test(normalizeMessage(message)));
    const response: OutOfHoursChatbotReply = legacyScheduleConfirmation
        ? { ...buildChatbotReply({ action: "reply", route: "deterministic", stage, reply: "", options: [] }), schedule_requested: true }
        : await routeOutOfHoursChatbot({
            message,
            stage,
            history: conversationState.history,
            allowScheduling: true,
            signal,
        });

    if (response.schedule_requested) {
        await saveChatbotConversationState(sessionKey, {
            ...conversationState,
            clarification_pending: false,
            awaiting_schedule_interest: false,
        });

        if (!sessionKey) {
            return buildChatbotReply({
                action: "queue_human",
                route: "deterministic",
                stage: response.stage,
                reply: "Não consegui identificar seu contato para manter o agendamento com segurança. Vou encaminhar para nosso time concluir com você.",
                options: [],
            });
        }

        return { ...await startChatbotScheduling({
            sessionKey,
            phone: normalizePhoneIdentity(phone),
            topicStage: response.stage,
        }), subject: response.subject };
    }

    if (response.action === "queue_human") {
        if (response.handoff_reason === "unclear") {
            if (!conversationState.clarification_pending) {
                const clarification = { ...buildClarificationResponse(response.stage, response.ai_used ? response.reply : undefined), subject: response.subject };
                await rememberTurn(sessionKey, conversationState, message, clarification, true);
                return clarification;
            }
            await resetChatbotConversationState(sessionKey);
            return { ...buildUnresolvedHandoffResponse(response.stage), subject: response.subject };
        }
        await resetChatbotConversationState(sessionKey);
        return response.ai_used ? addAiEmoji(response) : response;
    }

    const finalResponse = response.ai_used ? addAiEmoji(response) : response;
    await rememberTurn(sessionKey, conversationState, message, finalResponse);
    return finalResponse;
}

async function rememberTurn(
    sessionKey: string | null | undefined,
    state: ChatbotConversationState,
    message: string,
    response: OutOfHoursChatbotReply,
    clarificationPending = false,
) {
    await saveChatbotConversationState(sessionKey, {
        clarification_pending: clarificationPending,
        awaiting_schedule_interest: response.awaiting_schedule_interest === true,
        history: [...state.history, { message, reply: response.reply }],
    });
}

export function buildChatbotSessionKey(phone: string | null | undefined) {
    const identity = normalizePhoneIdentity(phone);
    return identity ? `whatsapp:${identity}` : null;
}

function buildInitialPromptResponse<
    T extends { blip_message: { content: string } },
>(response: T) {
    return {
        ...response,
        reply: INITIAL_PROMPT_MESSAGE,
        initial_prompt: true,
        blip_message: {
            ...response.blip_message,
            content: INITIAL_PROMPT_MESSAGE,
        },
    };
}

function buildClarificationResponse(stage: ChatbotStage, reply?: string) {
    return buildChatbotReply({
        action: "reply",
        route: "fallback",
        stage,
        reply: reply ?? "Não entendi bem. Você pode me explicar de outra forma?",
        options: [],
    });
}

function buildUnresolvedHandoffResponse(stage: ChatbotStage) {
    return buildChatbotReply({
        action: "queue_human",
        route: "fallback",
        stage,
        reply:
            "Ainda não consegui entender sua dúvida com segurança. Vou encaminhar sua conversa para nosso time continuar o atendimento assim que estiver disponível.",
        options: [],
    });
}

function buildEndConversationResponse(stage: ChatbotStage) {
    const reply = "Certo! 😊";

    return {
        ok: true as const,
        action: "end_conversation" as const,
        route: "deterministic" as const,
        stage,
        reply,
        options: [],
        has_options: false,
        ai_used: false,
        knowledge_ids: [],
        blip_message: {
            type: "text/plain" as const,
            content: reply,
        },
        blip_menu_content: null,
    };
}

function addAiEmoji<T extends { reply: string; blip_message: { content: string } }>(
    response: T,
) {
    const reply = /[✨💙😊📌💬]/u.test(response.reply)
        ? response.reply
        : `✨ ${response.reply}`;

    return {
        ...response,
        reply,
        blip_message: {
            ...response.blip_message,
            content: reply,
        },
    };
}

function isEndConversationRequest(message: string) {
    const normalized = normalizeMessage(message);

    return /\b(encerrar|encerra|encerro|encerrar conversa|finalizar|finaliza|finalizar atendimento|tchau|ate mais|pode encerrar|pode finalizar|quero sair|sair)\b/.test(
        normalized,
    );
}

function normalizeMessage(message: string) {
    return message
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[!?.,;:]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

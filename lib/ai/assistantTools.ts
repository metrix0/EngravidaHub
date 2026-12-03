// Tool definitions reused by the assistant's presentation cards.
export const ASSISTANT_TOOLS = [
    {
        type: "function",
        name: "get_client_context",
        description:
            "Carrega o perfil completo, próximos agendamentos ativos, histórico de situação da agenda, thread aberta e conversas recentes. Também gera o card clicável do cliente. Sempre use para perguntas sobre uma pessoa específica.",
        strict: true,
        parameters: {
            type: "object",
            properties: {
                client_id: { type: "string" },
            },
            required: ["client_id"],
            additionalProperties: false,
        },
    },
    {
        type: "function",
        name: "get_conversation_context",
        description:
            "Carrega análise e transcrição de uma conversa e gera seu card clicável. Use para validar exemplos e evidências.",
        strict: true,
        parameters: {
            type: "object",
            properties: {
                conversation_id: { type: "string" },
            },
            required: ["conversation_id"],
            additionalProperties: false,
        },
    },
] as const;

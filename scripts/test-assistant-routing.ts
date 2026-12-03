// scripts/test-assistant-routing.ts
import assert from "node:assert/strict";

import { summarizeConversationAnalysisPipeline } from "../lib/ai/assistantAnalysisPipeline";
import {
    ASSISTANT_HUB_KNOWLEDGE_BASE,
    findInternalTechnicalTerms,
    replaceInternalTechnicalTerms,
} from "../lib/ai/assistantHubKnowledge";
import { summarizeFirstHumanResponseTimes } from "../lib/ai/assistantMetrics";
import { toStatelessContinuationItems } from "../lib/ai/assistantResponseState";
import { applyAssistantUnitScope } from "../lib/ai/assistantToolContext";
const firstResponse = summarizeFirstHumanResponseTimes([
    60,
    120,
    7_200,
    7_201,
    null,
]);
assert.equal(firstResponse.first_human_response_observed, 4);
assert.equal(firstResponse.first_human_response_included_in_average, 3);
assert.equal(firstResponse.first_human_response_excluded_over_2h, 1);
assert.equal(firstResponse.average_first_human_response_seconds, 2_460);
assert.equal(firstResponse.raw_average_first_human_response_seconds, 3_645);

const pipelineSummary = summarizeConversationAnalysisPipeline(
    [
        {
            analysis_status: "pending",
            analysis_claimed_at: null,
            analysis_error: null,
            started_at: "2026-09-01T10:00:00.000Z",
            ended_at: null,
        },
        {
            analysis_status: "pending",
            analysis_claimed_at: null,
            analysis_error: null,
            started_at: "2026-09-01T09:00:00.000Z",
            ended_at: "2026-09-01T10:00:00.000Z",
        },
        {
            analysis_status: "processing",
            analysis_claimed_at: "2026-09-01T13:30:00.000Z",
            analysis_error: null,
            started_at: "2026-09-01T08:00:00.000Z",
            ended_at: "2026-09-01T09:00:00.000Z",
        },
        {
            analysis_status: "processing",
            analysis_claimed_at: "2026-09-01T11:00:00.000Z",
            analysis_error: null,
            started_at: "2026-09-01T08:00:00.000Z",
            ended_at: "2026-09-01T09:00:00.000Z",
        },
        {
            analysis_status: "processing",
            analysis_claimed_at: "2026-09-01T00:00:00.000Z",
            analysis_error: null,
            started_at: "2026-08-31T20:00:00.000Z",
            ended_at: "2026-08-31T21:00:00.000Z",
        },
        {
            analysis_status: "processing",
            analysis_claimed_at: "2026-08-30T10:00:00.000Z",
            analysis_error: null,
            started_at: "2026-08-30T08:00:00.000Z",
            ended_at: "2026-08-30T09:00:00.000Z",
        },
        {
            analysis_status: "processing",
            analysis_claimed_at: null,
            analysis_error: null,
            started_at: "2026-08-30T08:00:00.000Z",
            ended_at: "2026-08-30T09:00:00.000Z",
        },
        {
            analysis_status: "failed",
            analysis_claimed_at: null,
            analysis_error:
                "Conversation is not eligible for analysis: no client messages",
            started_at: "2026-08-30T08:00:00.000Z",
            ended_at: "2026-08-30T09:00:00.000Z",
        },
        {
            analysis_status: "failed",
            analysis_claimed_at: null,
            analysis_error:
                "Conversation is not eligible for analysis: no human attendant messages",
            started_at: "2026-08-30T08:00:00.000Z",
            ended_at: "2026-08-30T09:00:00.000Z",
        },
        {
            analysis_status: "completed",
            analysis_claimed_at: null,
            analysis_error: null,
            started_at: "2026-08-30T08:00:00.000Z",
            ended_at: "2026-08-30T09:00:00.000Z",
        },
    ],
    { now: new Date("2026-09-01T14:00:00.000Z") },
);
assert.deepEqual(pipelineSummary.statuses, {
    awaiting_conversation_end: 1,
    queued_for_analysis: 1,
    processing: 5,
    failed: 2,
    inconsistent_or_unknown: 1,
});
assert.deepEqual(pipelineSummary.processing_age, {
    up_to_1_hour: 1,
    one_to_6_hours: 1,
    six_to_24_hours: 1,
    over_24_hours: 1,
    without_claim_time: 1,
});
assert.equal(pipelineSummary.failure_reasons.no_client_messages, 1);
assert.equal(
    pipelineSummary.failure_reasons.no_human_attendant_messages,
    1,
);

for (const topic of [
    "Dashboard",
    "Jornada",
    "Agenda",
    "Clientes",
    "Funil",
    "Financeiro",
    "Mídia",
    "Eventos",
    "Mensagem Ativa",
    "Assistente",
    "Internos",
    "Usuários",
]) {
    assert.ok(
        ASSISTANT_HUB_KNOWLEDGE_BASE.includes(topic),
        `A base de conhecimento deveria cobrir ${topic}.`,
    );
}
const technicalExample =
    "O Supabase mantém analysis_status e a API consulta get_conversation_analysis_overview.";
assert.ok(findInternalTechnicalTerms(technicalExample).length >= 3);
assert.deepEqual(
    findInternalTechnicalTerms(replaceInternalTechnicalTerms(technicalExample)),
    [],
    "A proteção final deve remover nomes internos conhecidos.",
);

const responseOutput = [
    {
        id: "reasoning_1",
        type: "reasoning",
        encrypted_content: "encrypted",
        summary: [],
        status: "completed",
    },
    {
        id: "message_1",
        type: "message",
        role: "assistant",
        status: "completed",
        phase: "commentary",
        content: [{ type: "output_text", text: "Vou consultar." }],
    },
    {
        id: "call_1",
        type: "function_call",
        call_id: "call_1",
        name: "get_schedule_overview",
        arguments: "{}",
        status: "completed",
    },
] as Array<Record<string, unknown>>;
assert.deepEqual(
    toStatelessContinuationItems(responseOutput),
    responseOutput,
    "A continuação stateless deve preservar todos os itens e campos de saída.",
);

const lockedContext = {
    authUserId: "user",
    sessionId: "session",
    unitLock: { id: "unit", name: "Londrina", city: "Londrina" },
};
assert.deepEqual(
    applyAssistantUnitScope({ unit_name: "Outra" }, lockedContext),
    { unit_name: "Londrina" },
    "O bloqueio de unidade deve substituir argumentos enviados pelo modelo.",
);
assert.deepEqual(
    applyAssistantUnitScope(
        { unit_name: "Outra" },
        { ...lockedContext, unitLock: null },
    ),
    { unit_name: "Outra" },
    "Acesso sem bloqueio deve preservar o filtro solicitado.",
);

console.log(
    `Assistant eval passed: pipeline reasons, Hub knowledge, plain-language enforcement, metric normalization, complete continuation replay, and unit-scope enforcement.`,
);

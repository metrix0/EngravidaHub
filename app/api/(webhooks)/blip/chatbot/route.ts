// app/api/(webhooks)/blip/chatbot/route.ts
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabase } from "@/lib/supabase/client";

import {
    buildChatbotSessionKey,
    processChatbotMessage,
} from "@/lib/chatbot/processChatbotMessage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const requestSchema = z
    .object({
        message: z.string().trim().min(1).max(2_000),
        stage: z.string().trim().max(40).optional().nullable(),
        phone: z.string().trim().max(40).optional().nullable(),
    })
    .strict();

export async function POST(request: Request) {
    const expectedSecret = process.env.BLIP_CHATBOT_WEBHOOK_SECRET?.trim();
    const receivedSecret = request.headers.get("x-chatbot-secret")?.trim();

    if (!expectedSecret) {
        return NextResponse.json(
            { ok: false, error: "Chatbot webhook is not configured" },
            { status: 503 },
        );
    }

    if (!receivedSecret || !secretsMatch(receivedSecret, expectedSecret)) {
        return NextResponse.json(
            { ok: false, error: "Invalid chatbot secret" },
            { status: 401 },
        );
    }

    let payload: unknown;
    try {
        payload = await request.json();
    } catch {
        return NextResponse.json(
            { ok: false, error: "Invalid JSON payload" },
            { status: 400 },
        );
    }

    const parsed = requestSchema.safeParse(payload);
    if (!parsed.success) {
        return NextResponse.json(
            {
                ok: false,
                error: "Invalid chatbot payload",
                issues: parsed.error.issues,
            },
            { status: 400 },
        );
    }

    // Preserve Blip's original flow when the chatbot is disabled.
    if ((process.env.CHATBOT_ENABLED ?? "false").trim().toLowerCase() === "false") {
        return NextResponse.json(
            { ok: true, action: "continue_flow" },
            { headers: { "Cache-Control": "no-store" } },
        );
    }

    try {
        const sessionKey = buildChatbotSessionKey(parsed.data.phone);
        const response = await processChatbotMessage({
            message: parsed.data.message,
            stage: parsed.data.stage,
            phone: parsed.data.phone,
            sessionKey,
            signal: AbortSignal.any([
                request.signal,
                AbortSignal.timeout(25_000),
            ]),
        });

        // Keep tracking failures separate from the live bot response.
        try {
            const { error } = await supabase.rpc("record_chatbot_attendance", {
                p_session_key: sessionKey,
                p_message: parsed.data.message,
                p_reply: response.reply,
                p_action: response.action,
                p_stage: response.stage,
                p_options: response.options,
                p_subject: response.subject ?? (response.scheduling && response.stage === "menu" ? "Agendamento" : null),
            }).abortSignal(AbortSignal.timeout(1500));
            if (error) console.error("[blip-chatbot] attendance tracking failed", error.code);
        } catch {
            console.error("[blip-chatbot] attendance tracking failed");
        }

        return NextResponse.json(response, {
            headers: { "Cache-Control": "no-store" },
        });
    } catch (error) {
        console.error("[blip-chatbot] failed", error);
        return NextResponse.json(
            {
                ok: false,
                error:
                    error instanceof Error
                        ? error.message
                        : "Chatbot request failed",
            },
            { status: 500, headers: { "Cache-Control": "no-store" } },
        );
    }
}

function secretsMatch(received: string, expected: string) {
    const receivedBuffer = Buffer.from(received);
    const expectedBuffer = Buffer.from(expected);
    return (
        receivedBuffer.length === expectedBuffer.length &&
        timingSafeEqual(receivedBuffer, expectedBuffer)
    );
}

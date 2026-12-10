// lib/inbox/sendRequest.ts
import { createHash } from "node:crypto";
import { after, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase/client";

type Checkpoint = (threadId: string, reopened: boolean, expected: number, externalIds: string[]) => Promise<void>;

export function pendingInboxSendResponse() {
    return NextResponse.json({ ok: false, send_state: "pending" }, { status: 202 });
}

export async function runInboxSendRequest({
    submissionId, attendantId, itemId, itemType, fingerprintInput, execute,
}: {
    submissionId: string | null;
    attendantId: string;
    itemId: string;
    itemType: string;
    fingerprintInput: unknown;
    execute: (checkpoint: Checkpoint) => Promise<Response>;
}) {
    // Keep compatibility with clients that loaded before this deployment.
    if (!submissionId) return execute(async () => {});

    const fingerprint = createHash("sha256").update(JSON.stringify(fingerprintInput)).digest("hex");
    const row = { id: submissionId, attendant_id: attendantId, item_id: itemId, item_type: itemType, fingerprint };
    const scoped = () => supabase.from("inbox_send_requests").select("*")
        .eq("id", submissionId).eq("attendant_id", attendantId)
        .eq("item_id", itemId).eq("item_type", itemType).eq("fingerprint", fingerprint);
    const update = (values: Record<string, unknown>) => supabase.from("inbox_send_requests")
        .update(values).eq("id", submissionId).eq("attendant_id", attendantId);

    // The primary key claims the submission atomically, across instances.
    // A failed/ambiguous claim must never authorize a provider call.
    const { error: claimError } = await supabase.from("inbox_send_requests").insert(row);
    if (claimError) {
        if (claimError.code !== "23505") {
            console.error("[inbox-send] Unable to claim submission", submissionId, claimError);
            return pendingInboxSendResponse();
        }
        const { data: existing, error } = await scoped().maybeSingle();
        if (error) return pendingInboxSendResponse();
        if (!existing) {
            return NextResponse.json({ ok: false, send_state: "failed", error: "Identificador de envio incompatível." }, { status: 409 });
        }
        if (existing.response && existing.response_status) {
            return NextResponse.json(existing.response, { status: existing.response_status });
        }

        // Recover exact persisted provider IDs, never match by message text.
        const ids: string[] = existing.provider_external_ids ?? [];
        if (existing.thread_id && existing.expected_parts && ids.length === existing.expected_parts) {
            const { data: messages, error: historyError } = await supabase.from("messages")
                .select("*").eq("thread_id", existing.thread_id).in("external_id", ids);
            if (!historyError && messages?.length === ids.length) {
                const ordered = ids.map(id => messages.find(message => message.external_id === id)!);
                const result = {
                    ok: true, send_state: "sent", persisted: true,
                    message: ordered.length === 1 ? ordered[0] : null,
                    ...(ordered.length > 1 ? { messages: ordered } : {}),
                    thread_id: existing.thread_id, reopened: existing.reopened,
                };
                return NextResponse.json(result);
            }
        }
        return pendingInboxSendResponse();
    }

    let recoverableThreadId: string | null = null;
    const checkpoint: Checkpoint = async (threadId, reopened, expected, externalIds) => {
        try {
            const { error } = await update({
                thread_id: threadId, reopened, expected_parts: expected, provider_external_ids: externalIds,
            });
            if (error) console.error("[inbox-send] Could not checkpoint provider IDs", submissionId, error);
            else if (expected > 0 && externalIds.length === expected) recoverableThreadId = threadId;
        } catch (error) {
            console.error("[inbox-send] Could not checkpoint provider IDs", submissionId, error);
        }
    };

    try {
        const response = await execute(checkpoint);
        const payload = await response.json();
        if (payload.send_state === "pending") return pendingInboxSendResponse();
        const result = { ...payload, send_state: payload.ok ? "sent" : "failed" };
        // Debug traces contain request bodies; do not duplicate them in the ledger.
        const stored = { ...result };
        delete stored.debug;
        async function finalize() {
            for (let attempt = 0; attempt < 3; attempt += 1) {
                try {
                    const { error } = await update({ response: stored, response_status: response.status });
                    if (!error) return;
                    console.error("[inbox-send] Could not finalize submission", submissionId, error);
                } catch (error) {
                    console.error("[inbox-send] Could not finalize submission", submissionId, error);
                }
                if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
            }
        }
        if (result.ok && result.persisted === true && recoverableThreadId && result.thread_id === recoverableThreadId) {
            // A retry can recover the exact saved rows while the response is being recorded.
            after(finalize);
        } else {
            await finalize();
        }
        return NextResponse.json(result, { status: response.status });
    } catch (error) {
        console.error("[inbox-send] Submission outcome unknown", submissionId, error);
        return pendingInboxSendResponse();
    }
}

// app/api/inbox/threads/[threadId]/typing/route.ts
import { getCurrentAttendantFromRequest } from "@/lib/attendants/getCurrentAttendantFromRequest";
import { supabase } from "@/lib/supabase/client";
import { isZernioConfigured, sendZernioTypingIndicator } from "@/lib/zernio/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
    request: Request,
    { params }: { params: Promise<{ threadId: string }> },
) {
    if (request.headers.get("content-type") !== "application/json") {
        return new Response(null, { status: 415 });
    }
    const done = () => new Response(null, { status: 204 });
    if (!isZernioConfigured()) return done();

    // Best effort only: never reopen a thread, write to the database, or retry.
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(2_500)]);
    try {
        const { threadId } = await params;
        const { attendant } = await getCurrentAttendantFromRequest();
        if (!attendant?.active || !attendant.is_online) {
            return new Response(null, { status: 403 });
        }
        if (signal.aborted) return done();

        const { data: thread, error } = await supabase
            .from("thread")
            .select("external_thread_id, external_account_id, last_client_message_at")
            .eq("id", threadId)
            .in("channel", ["Instagram", "Facebook"])
            .abortSignal(signal)
            .maybeSingle();

        if (error || !thread?.external_thread_id || !thread.external_account_id) return done();
        const lastMessage = Date.parse(thread.last_client_message_at ?? "");
        if (!Number.isFinite(lastMessage) || Date.now() - lastMessage > 24 * 60 * 60 * 1000) return done();

        await sendZernioTypingIndicator(thread.external_thread_id, thread.external_account_id, signal);
    } catch {
        // A missed indicator must not interfere with the Inbox.
    }
    return done();
}

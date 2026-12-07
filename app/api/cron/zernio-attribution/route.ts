// app/api/cron/zernio-attribution/route.ts
import { NextResponse } from "next/server";
import { processQueuedConversationAdAttributions } from "@/lib/zernio/conversationAdAttribution";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 240;

export async function GET(request: Request) {
    const secret = process.env.CRON_SECRET;
    if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
        return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    try {
        const result = await processQueuedConversationAdAttributions();
        console.info("[cron/zernio-attribution]", result);
        return NextResponse.json({ ok: !result.reconcile_error, ...result },
            { status: result.reconcile_error ? 503 : 200 });
    } catch (error) {
        console.error("[cron/zernio-attribution] failed", error);
        return NextResponse.json({ ok: false, error: "Attribution processing failed" }, { status: 500 });
    }
}

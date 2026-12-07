// app/api/(cron)/(automations)/landing-page-resgate/route.ts
import { NextResponse } from "next/server";
import {
    getActiveMessageTemplateParameters,
    type ActiveMessageTemplate,
} from "@/lib/active-messages/templates";
import { assertBlipActiveTemplateReady, sendBlipActiveTemplateMessage } from "@/lib/blip/sendBlipActiveTemplateMessage";
import { supabase } from "@/lib/supabase/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Schedule (UTC): */30 11-20 * * 1-5 = Mon-Fri, 08:00-17:30 Sao Paulo.
const CONFIG = { enabled: true, startHour: 8, endHour: 18 };
const TEMPLATE: ActiveMessageTemplate = {
    id: "resgate_formulario_lp",
    name: "Resgate — Formulário LP",
    category: "marketing",
    // BLiP owns the message body; this automated sender does not render a preview.
    preview: "",
    blip_template_name: "resgate_formulario_lp",
    active_campaign: { flow_id: "", state_id: "", masterstate: "fluxocampanhaativa@msging.net" },
    parameters: [{ key: "1", source: { type: "database", field: "client_first_name" } }],
};
const MAX_CHECKS = 30;
const MAX_SENDS = 10;
const DELAY_MS = 5_000;
const WORK_BUDGET_MS = 210_000;

type Claim = {
    lead_id: string;
    first_name: string | null;
    phone: string | null;
    outcome: "processing" | "contacted" | "superseded";
};

function canStartSend(now = new Date()) {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Sao_Paulo", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(now);
    const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
    const minutes = Number(get("hour")) * 60 + Number(get("minute"));
    return ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(get("weekday")) &&
        minutes >= CONFIG.startHour * 60 && minutes < CONFIG.endHour * 60 - 1;
}

async function finishClaim(leadId: string, status: "sent" | "failed", messageId: string | null, errorMessage: string | null) {
    const { data, error } = await supabase.from("landing_page_lead_followups")
        .update({ status, finished_at: new Date().toISOString(), blip_message_id: messageId, error: errorMessage })
        .eq("lead_id", leadId).eq("status", "processing").select("lead_id").maybeSingle();
    if (error || !data) throw new Error("Could not record landing page follow-up result");
}

export async function GET(request: Request) {
    const secret = process.env.CRON_SECRET?.trim();
    if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
        return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    if (!CONFIG.enabled) return NextResponse.json({ ok: true, skipped: true, reason: "disabled", sent_count: 0 });
    if (!TEMPLATE.blip_template_name.trim()) {
        return NextResponse.json({ ok: true, skipped: true, reason: "template_not_configured", sent_count: 0 });
    }
    if (!canStartSend()) return NextResponse.json({ ok: true, skipped: true, reason: "outside_business_hours", sent_count: 0 });

    const started = Date.now();
    let checked = 0, attempted = 0, sent = 0, failed = 0, skipped = 0;
    try {
        const { data: pending, error: pendingError } = await supabase
            .from("landing_page_leads").select("id")
            .is("followup_processed_at", null)
            .lte("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString())
            .limit(1);
        if (pendingError) throw new Error("Could not check pending landing page leads");
        if (pending?.length) {
            // Validate approval and parameters before claiming any lead (claims are final).
            await assertBlipActiveTemplateReady({
                template: TEMPLATE,
                messageParams: getActiveMessageTemplateParameters({ template: TEMPLATE, clientName: "Teste" }),
            });
        } else {
            return NextResponse.json({ ok: true, checked_count: 0, sent_count: 0, failed_count: 0, skipped_count: 0 });
        }
        while (checked < MAX_CHECKS && attempted < MAX_SENDS && Date.now() - started < WORK_BUDGET_MS && canStartSend()) {
            const { data, error } = await supabase.rpc("claim_landing_page_lead_followup").maybeSingle();
            if (error) throw new Error("Could not claim landing page lead");
            if (!data) break;
            const lead = data as Claim;
            checked++;
            if (lead.outcome !== "processing") { skipped++; continue; }

            const { data: eligible, error: recheckError } = await supabase.rpc("recheck_landing_page_lead_followup", { p_lead_id: lead.lead_id });
            if (recheckError) throw new Error("Could not recheck landing page lead");
            if (!eligible) { skipped++; continue; }
            if (!canStartSend()) {
                // No automatic retry after a claim: avoid sending outside opening hours.
                await finishClaim(lead.lead_id, "failed", null, "outside_business_hours_before_send");
                failed++;
                break;
            }
            attempted++;
            let messageId: string | null = null;
            let sendError: string | null = null;
            try {
                if (!lead.phone || !lead.first_name) throw new Error("Invalid lead");
                const result = await sendBlipActiveTemplateMessage({
                    recipientNumber: lead.phone,
                    template: TEMPLATE,
                    messageParams: getActiveMessageTemplateParameters({ template: TEMPLATE, clientName: lead.first_name }),
                });
                messageId = result.id;
            } catch (err) {
                sendError = err instanceof Error ? err.message.slice(0, 1000) : "Unexpected Blip error";
            }
            await finishClaim(lead.lead_id, sendError === null ? "sent" : "failed", messageId, sendError);
            if (sendError === null) sent++; else failed++;
            // Leave ambiguous failures in history; never resend a claimed lead automatically.
            if (sendError !== null) break;
            if (attempted < MAX_SENDS && checked < MAX_CHECKS) await new Promise(resolve => setTimeout(resolve, DELAY_MS));
        }
        return NextResponse.json({ ok: failed === 0, checked_count: checked, sent_count: sent, failed_count: failed, skipped_count: skipped });
    } catch {
        console.error("[landing-page-resgate] failed; claimed leads are not automatically retried");
        return NextResponse.json({ ok: false, error: "Landing page follow-up failed", checked_count: checked, sent_count: sent, failed_count: failed, skipped_count: skipped }, { status: 500 });
    }
}

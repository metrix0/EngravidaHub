// app/api/whatsapp-transfer/[token]/route.ts
import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase/client";
import { buildWhatsAppTransferUrl, WHATSAPP_TRANSFER_MESSAGE_PARAM, WHATSAPP_TRANSFER_TOKEN, WHATSAPP_TRANSFER_SHORT_CODE } from "@/lib/inbox/whatsappTransfer";

export const dynamic = "force-dynamic";

function redirect(variant: string | null, channel?: string | null, token?: string) {
    // Existing national WhatsApp number documented in the chatbot knowledge base.
    const number = process.env.WHATSAPP_TRANSFER_NUMBER?.trim() || "5511949180394";
    return NextResponse.redirect(buildWhatsAppTransferUrl(number, channel, token, variant), {
        status: 302,
        headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" },
    });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const short = WHATSAPP_TRANSFER_SHORT_CODE.test(token);
    if (!short && !WHATSAPP_TRANSFER_TOKEN.test(token)) return new NextResponse("Link inválido.", { status: 404 });
    const variant = request.nextUrl.searchParams.get(WHATSAPP_TRANSFER_MESSAGE_PARAM);
    // Preview crawlers are not people opening WhatsApp.
    const crawler = /facebookexternalhit|facebot|twitterbot|whatsapp\/|linkedinbot|bot\b|crawler|spider/i.test(request.headers.get("user-agent") ?? "");
    const prefetch = /prefetch/i.test((request.headers.get("purpose") ?? "") + (request.headers.get("sec-purpose") ?? ""));
    if (crawler || prefetch) return redirect(variant);
    try {
        if (short) {
            const { data, error } = await supabase.rpc("whatsapp_transfer_click_short", { p_code: token });
            if (error) throw error;
            const link = Array.isArray(data) ? data[0] : null;
            return link ? redirect(variant, link.channel, link.token) : redirect(variant);
        }
        const { data, error } = await supabase.rpc("whatsapp_transfer_click", { p_token: token });
        if (error) throw error;
        return typeof data === "string" ? redirect(variant, data, token) : redirect(variant);
    } catch {
        // A tracking outage must not prevent the person contacting the clinic.
        console.error("[whatsapp-transfer] redirect tracking failed");
        return redirect(variant);
    }
}

export async function HEAD() {
    return redirect(null);
}

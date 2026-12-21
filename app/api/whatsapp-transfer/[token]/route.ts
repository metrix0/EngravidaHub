import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase/client";
import { buildWhatsAppTransferUrl, WHATSAPP_TRANSFER_TOKEN, WHATSAPP_TRANSFER_SHORT_CODE } from "@/lib/inbox/whatsappTransfer";

export const dynamic = "force-dynamic";

const headers = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
};

function redirect(channel?: string | null, token?: string) {
    const number = process.env.WHATSAPP_TRANSFER_NUMBER?.trim() || "5511949180394";
    return NextResponse.redirect(buildWhatsAppTransferUrl(number, channel, token, ""), {
        status: 303,
        headers,
    });
}

function isValidCode(code: string) {
    return WHATSAPP_TRANSFER_SHORT_CODE.test(code) || WHATSAPP_TRANSFER_TOKEN.test(code);
}

function isPreview(request: NextRequest) {
    return /facebookexternalhit|facebot|twitterbot|whatsapp\/|linkedinbot|bot\b|crawler|spider/i.test(request.headers.get("user-agent") ?? "")
        || /prefetch/i.test((request.headers.get("purpose") ?? "") + (request.headers.get("sec-purpose") ?? ""));
}

async function recordEvent(code: string, kind: "page_view" | "click") {
    try {
        const { data, error } = await supabase.rpc("whatsapp_transfer_event", { p_code: code, p_kind: kind });
        if (error) throw error;
        return Array.isArray(data) ? data[0] ?? null : null;
    } catch (error) {
        console.error("[whatsapp-transfer] event failed", error);
        return null;
    }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    if (!isValidCode(token)) return new NextResponse("Link inválido.", { status: 404, headers });
    // Link previews receive metadata without registering an interaction.
    if (!isPreview(request)) await recordEvent(token, "page_view");

    return new NextResponse(`<!doctype html>
<html lang="pt-BR">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex,nofollow">
    <meta property="og:title" content="Engravida | WhatsApp">
    <meta property="og:description" content="Agende sua consulta com a Engravida pelo WhatsApp.">
    <title>Engravida | WhatsApp</title>
    <style>
        *{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#f8fafc;color:#0f172a;font-family:Arial,sans-serif;padding:24px}
        main{width:100%;max-width:420px;background:white;border:1px solid #dadfe8;border-radius:16px;padding:36px 28px;text-align:center;box-shadow:0 8px 24px rgba(15,23,42,.04)}
        .brand{font-size:22px;font-weight:700;color:#a30f16;margin:0 0 24px}h1{font-size:24px;line-height:1.3;margin:0 0 12px}p{font-size:15px;line-height:1.6;color:#64748b;margin:0 0 28px}
        button{width:100%;min-height:52px;border:0;border-radius:12px;background:#0b8f55;color:white;font-size:16px;font-weight:700;cursor:pointer}button:hover{background:#087546}button:focus-visible{outline:3px solid #0f172a;outline-offset:4px}
    </style>
</head>
<body>
    <main>
        <div class="brand">Engravida</div>
        <h1>Agende sua consulta</h1>
        <p>Nossa equipe está à disposição para atender você pelo WhatsApp.</p>
        <form method="post"><button type="submit">Continuar no WhatsApp</button></form>
    </main>
</body>
</html>`, { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    if (!isValidCode(token)) return new NextResponse("Link inválido.", { status: 404, headers });
    const link = isPreview(request) ? null : await recordEvent(token, "click");
    return redirect(link?.channel, link?.token);
}

export async function HEAD() {
    return new NextResponse(null, { headers });
}

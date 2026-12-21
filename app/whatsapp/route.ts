// app/whatsapp/route.ts
import { NextResponse } from "next/server";
import { buildWhatsAppTransferUrl } from "@/lib/inbox/whatsappTransfer";

export function GET() {
    return NextResponse.redirect(buildWhatsAppTransferUrl(process.env.WHATSAPP_TRANSFER_NUMBER?.trim() || "5511949180394", null, undefined, ""), 302);
}

export const HEAD = GET;
export const dynamic = "force-dynamic";

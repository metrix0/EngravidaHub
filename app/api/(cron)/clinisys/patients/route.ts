import { NextResponse } from "next/server";
import { syncClinisysPatients } from "@/lib/clinisys/syncPatients";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
    const secret = process.env.CRON_SECRET;
    if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
        return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }
    try {
        return NextResponse.json(await syncClinisysPatients(), { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
        console.error("[sync-clinisys-patients] failed", error instanceof Error ? error.message : "Unknown error");
        return NextResponse.json({ ok: false, error: "Falha ao sincronizar pacientes." }, { status: 500 });
    }
}

import { NextRequest, NextResponse } from "next/server";
import { getServerTabAccess } from "@/lib/auth/getServerTabAccess";
import { readDashboardFilters, resolveDashboardDateRange } from "@/lib/dashboard/metrics";
import { supabase } from "@/lib/supabase/client";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
    const access = await getServerTabAccess("jornada");
    if (access.ok === false) return NextResponse.json({ error: access.error }, { status: access.status });

    const { startAt, endAt } = resolveDashboardDateRange(request.nextUrl.searchParams);
    const { tunnels } = readDashboardFilters(request.nextUrl.searchParams);
    const { data, error } = await supabase.rpc("whatsapp_transfer_stats", {
        p_start_at: startAt,
        p_end_at: endAt,
        p_tunnels: tunnels,
    });
    if (error) {
        console.error("[whatsapp-transfers] analytics failed", error.message);
        return NextResponse.json({ error: "Não foi possível carregar os links de WhatsApp." }, { status: 500 });
    }
    return NextResponse.json({ rows: data ?? [] }, { headers: { "Cache-Control": "private, no-store" } });
}

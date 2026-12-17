import { NextResponse } from "next/server";

import { getServerTabAccess } from "@/lib/auth/getServerTabAccess";
import { supabase } from "@/lib/supabase/client";
import { LEADS_PAGE_SIZE, LEAD_PERIODS, type LeadPeriod, type LeadsDashboard } from "@/lib/leads/types";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
    const access = await getServerTabAccess("leads");
    if (access.ok === false) {
        return NextResponse.json({ error: access.error }, { status: access.status, headers });
    }
    // Leads are global and cannot be safely partitioned by unit at submission.
    if (access.permission.unit_lock) {
        return NextResponse.json({ error: "Leads exige acesso global, sem restrição de unidade." }, { status: 403, headers });
    }

    const params = new URL(request.url).searchParams;
    const leadId = params.get("leadId");
    if (leadId !== null) {
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(leadId)) {
            return NextResponse.json({ error: "Lead inválido." }, { status: 400, headers });
        }

        const { data, error } = await supabase.from("landing_page_leads")
            .select("source_domain, utm")
            .eq("id", leadId)
            .maybeSingle();

        if (error) {
            console.error("[leads] failed to load details", error.code);
            return NextResponse.json({ error: "Não foi possível carregar os dados do lead." }, { status: 500, headers });
        }
        if (!data) {
            return NextResponse.json({ error: "Lead não encontrado." }, { status: 404, headers });
        }

        return NextResponse.json(data, { headers });
    }

    const period = params.get("period") ?? "30";
    const page = Number(params.get("page") ?? "1");
    if (!LEAD_PERIODS.includes(period as LeadPeriod) || !Number.isSafeInteger(page) || page < 1 || page > 100000) {
        return NextResponse.json({ error: "Filtro inválido." }, { status: 400, headers });
    }

    const endDate = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    const startDate = new Date(endDate + "T12:00:00Z");
    if (period !== "all") startDate.setUTCDate(startDate.getUTCDate() - Number(period) + 1);

    const { data, error } = await supabase.rpc("get_leads_dashboard", {
        p_start: period === "all" ? null : startDate.toISOString().slice(0, 10),
        p_end: endDate,
        p_source: params.get("source")?.slice(0, 100) || null,
        p_origin: params.get("origin")?.slice(0, 500) || null,
        p_search: params.get("search")?.trim().slice(0, 150) || null,
        p_offset: (page - 1) * LEADS_PAGE_SIZE,
        p_limit: LEADS_PAGE_SIZE,
    });

    if (error) {
        console.error("[leads] failed to load dashboard", error.code);
        return NextResponse.json({ error: "Não foi possível carregar os leads." }, { status: 500, headers });
    }

    return NextResponse.json(data as LeadsDashboard, { headers });
}

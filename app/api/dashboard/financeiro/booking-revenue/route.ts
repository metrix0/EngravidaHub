// app/api/dashboard/financeiro/booking-revenue/route.ts
import { NextResponse } from "next/server";
import { supabase } from "@/lib";
import { getServerTabAccess } from "@/lib/auth/getServerTabAccess";
import { parseTextArray, parseUuidArray, resolveDashboardDateRange } from "@/lib/dashboard/metrics";
import { FINANCIAL_CATEGORIES } from "@/lib/invoices/categories";

function localDate(instant: string, offset = 0) {
    return new Date(new Date(instant).getTime() - 3 * 3600000 + offset).toISOString().slice(0, 10);
}

export async function GET(request: Request) {
    const access = await getServerTabAccess("financeiro");
    if (access.ok === false) return NextResponse.json({ error: access.error }, { status: access.status });

    const { searchParams } = new URL(request.url);
    const range = resolveDashboardDateRange(searchParams);
    const categories = parseTextArray(searchParams.get("categories")).filter(
        (value) => FINANCIAL_CATEGORIES.some((category) => category.value === value),
    );
    const { data, error } = await supabase.rpc("dashboard_booking_revenue_v1", {
        p_start: localDate(range.startAt),
        p_end: localDate(range.endAt, -1),
        p_unit_ids: parseUuidArray(searchParams.get("unit_ids")),
        p_categories: categories,
    }).abortSignal(request.signal);

    if (error) {
        console.error("[financeiro/booking-revenue]", error.code);
        return NextResponse.json({ error: "Não foi possível carregar o retorno por agendamento." }, { status: 500 });
    }
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}

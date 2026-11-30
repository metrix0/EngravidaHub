import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getServerTabAccess } from "@/lib/auth/getServerTabAccess";
import { supabase } from "@/lib/supabase/client";
import { loadRaFilter, raRulesSchema } from "@/lib/scheduling/raAvailabilityServer";

export const dynamic = "force-dynamic";
const payload = z.object({ rules: raRulesSchema, revision: z.number().int().positive().max(2147483646) });
function failure(error: string, status: number) {
    return NextResponse.json({ error }, { status });
}

export async function GET() {
    const access = await getServerTabAccess("configuracoes_inbox");
    if (access.ok === false) return failure(access.error, access.status);
    try {
        return NextResponse.json(await loadRaFilter(), { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
        console.error("[ra-filter] load failed", error);
        return failure("Não foi possível carregar o filtro RA.", 500);
    }
}

export async function PATCH(request: NextRequest) {
    const access = await getServerTabAccess("configuracoes_inbox");
    if (access.ok === false) return failure(access.error, access.status);
    const parsed = payload.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return failure("Regras inválidas. Verifique os horários, duração e limites.", 400);
    const { rules, revision } = parsed.data;
    const { data, error } = await supabase.from("inbox_ra_filter")
        .update({ rules, revision: revision + 1 }).eq("id", 1).eq("revision", revision)
        .select("rules,revision").maybeSingle();
    if (error) {
        console.error("[ra-filter] save failed", error);
        return failure("Não foi possível salvar o filtro RA.", 500);
    }
    if (!data) return failure("O filtro foi alterado por outro usuário. Recarregue a página antes de salvar.", 409);
    return NextResponse.json(data);
}

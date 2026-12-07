// app/api/robo-atendimento/route.ts
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabase } from "@/lib/supabase/client";
import { getServerTabAccess } from "@/lib/auth/getServerTabAccess";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 25;
const APPOINTMENT_NOTE = "Agendamento criado pelo chatbot Engravida.";
const paramsSchema = z.object({
    days: z.enum(["7", "30"]).default("30"),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    appointmentPage: z.coerce.number().int().min(1).max(100000).default(1),
    conversation: z.string().uuid().optional(),
    turnPage: z.coerce.number().int().min(1).max(100000).default(1),
});

export async function GET(request: NextRequest) {
    const access = await getServerTabAccess("robo_atendimento");
    if (access.ok === false) {
        return NextResponse.json({ error: access.error }, { status: access.status });
    }
    // The robot is shared across units; its conversations may not have a unit.
    if (access.permission.unit_lock) {
        return NextResponse.json({ error: "Acesso restrito à visão global." }, { status: 403 });
    }
    const parsed = paramsSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
        return NextResponse.json({ error: "Parâmetros inválidos." }, { status: 400 });
    }
    const { days, page, appointmentPage, conversation, turnPage } = parsed.data;
    if (conversation) {
        const { data, count, error } = await supabase
            .from("chatbot_attendance_turns")
            .select("id,created_at,message,reply,action,options", { count: "exact" })
            .eq("conversation_id", conversation)
            .order("id")
            .range((turnPage - 1) * PAGE_SIZE, turnPage * PAGE_SIZE - 1);
        if (error) return NextResponse.json({ error: "Erro ao carregar histórico." }, { status: 500 });
        return NextResponse.json({ turns: data, total: count ?? 0 });
    }
    const since = new Date(Date.now() - Number(days) * 86400000).toISOString();
    const conversations = supabase.from("chatbot_attendance_conversations");
    const appointments = supabase.from("appointments");
    const [recent, handoffs, ended, bookings] = await Promise.all([
        conversations.select("id,session_key,started_at,updated_at,stage,status,turn_count", { count: "exact" })
            .gte("updated_at", since).order("updated_at", { ascending: false }).order("id")
            .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
        conversations.select("id", { count: "exact", head: true }).gte("updated_at", since).eq("status", "handoff"),
        conversations.select("id", { count: "exact", head: true }).gte("updated_at", since).eq("status", "ended"),
        appointments.select("id,patient_name,patient_phone,starts_at,status,created_at,units(name),doctors(name)", { count: "exact" })
            .eq("source", "hub").eq("notes", APPOINTMENT_NOTE).gte("created_at", since)
            .order("created_at", { ascending: false }).order("id")
            .range((appointmentPage - 1) * PAGE_SIZE, appointmentPage * PAGE_SIZE - 1),
    ]);
    if (recent.error || handoffs.error || ended.error || bookings.error) {
        console.error("[robo-atendimento] dashboard query failed", recent.error?.code, handoffs.error?.code, ended.error?.code, bookings.error?.code);
        return NextResponse.json({ error: "Erro ao carregar dados do robô." }, { status: 500 });
    }
    return NextResponse.json({
        conversations: recent.data,
        appointments: bookings.data,
        totals: { conversations: recent.count ?? 0, handoffs: handoffs.count ?? 0, ended: ended.count ?? 0, appointments: bookings.count ?? 0 },
    }, { headers: { "Cache-Control": "no-store" } });
}

// app/api/funnel/route.ts
import { NextResponse } from "next/server";

import { supabase } from "@/lib";
import {
    getFunnelAttentionLabel,
    isFunnelAttentionState,
    resolveFunnelMilestone,
    type ClinisysJourneyEvent,
} from "@/lib/funnel/clinisysJourney";
import {
    APPOINTMENT_SELECT,
    mapAppointment,
} from "@/lib/scheduling/appointmentServer";
import {
    normalizeScheduleStatus,
} from "@/lib/schedules/status";
import type { CalendarAppointment } from "@/types/scheduling";

type DateRange = {
    start: string;
    end: string;
};

type FunnelClient = {
    id: string;
    name: string | null;
    phone: string | null;
    email: string | null;
    funnel_stage_id: string | null;
    unit_id: string | null;
    last_interaction_at: string;
    last_called_at: string | null;
    last_call_closure_tag: string | null;
    utm_source: string | null;
    utm_medium: string | null;
    utm_campaign: string | null;
    updated_at: string;
};

type FunnelJourneyEvent = ClinisysJourneyEvent & {
    created_in_source_at: string | null;
};

type FunnelCardClient = FunnelClient & {
    schedule_summary: {
        created_at: string | null;
        scheduled_for: string;
        attention: boolean;
    } | null;
    appointment: CalendarAppointment | null;
};

const DEFAULT_DAYS = 30;
const FUNNEL_CLIENT_BATCH_SIZE = 40;

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const unitIds = parseIds(searchParams.get("unit_ids"));
    const origins = parseIds(searchParams.get("origins"));
    const search = searchParams.get("search")?.trim().toLowerCase() ?? "";
    const requestedStageId = searchParams.get("stage_id")?.trim() || null;
    const requestedOffset = Math.max(0, Number(searchParams.get("offset") ?? 0) || 0);
    const requestedLimit = Math.min(
        FUNNEL_CLIENT_BATCH_SIZE,
        Math.max(1, Number(searchParams.get("limit") ?? FUNNEL_CLIENT_BATCH_SIZE) || FUNNEL_CLIENT_BATCH_SIZE),
    );
    const currentRange = getDateRange({
        days: Number(searchParams.get("days") ?? DEFAULT_DAYS),
        startDate: searchParams.get("start_date"),
        endDate: searchParams.get("end_date"),
    });
    const previousRange = getPreviousDateRange(currentRange);

    try {
        const [
            { data: funnels, error: funnelsError },
            { data: stages, error: stagesError },
            { data: units, error: unitsError },
        ] = await Promise.all([
            supabase.from("funnels")
                .select("id, name, active, created_at, updated_at")
                .eq("active", true)
                .order("created_at", { ascending: true }),
            supabase.from("funnel_stages")
                .select("id, funnel_id, name, position, color, created_at, updated_at")
                .order("position", { ascending: true }),
            supabase.from("units").select("id, name, active")
                .eq("active", true).order("name"),
        ]);
        if (funnelsError || stagesError || unitsError) {
            throw funnelsError ?? stagesError ?? unitsError;
        }

        const now = new Date();
        const today = [
            now.getFullYear(),
            String(now.getMonth() + 1).padStart(2, "0"),
            String(now.getDate()).padStart(2, "0"),
        ].join("-");
        const { data, error } = await supabase.rpc("funnel_page_v1", {
            p_stage_ids: requestedStageId
                ? [requestedStageId] : (stages ?? []).map((stage) => stage.id),
            p_unit_ids: unitIds,
            p_origins: origins,
            p_search: search,
            p_start: toDateKey(currentRange.start),
            p_end: toDateKey(currentRange.end),
            p_previous_start: toDateKey(previousRange.start),
            p_previous_end: toDateKey(previousRange.end),
            p_today: today,
            p_now: now.toISOString(),
            p_offset: requestedStageId ? requestedOffset : 0,
            p_limit: requestedStageId ? requestedLimit : FUNNEL_CLIENT_BATCH_SIZE,
        });
        if (error || !data) throw error ?? new Error("Missing funnel page");

        const cards = data.cards as {
            id: string;
            appointment_id: string | null;
            event_id: string | null;
        }[];
        const clientIds = cards.map((card) => card.id);
        const appointmentIds = cards.flatMap((card) => card.appointment_id ? [card.appointment_id] : []);
        const eventIds = cards.flatMap((card) => card.event_id ? [card.event_id] : []);
        const [pageClientsResult, events, appointments] = await Promise.all([
            getFunnelClientsByIds(clientIds),
            loadSelectedJourneyEvents(eventIds),
            loadSelectedAppointments(appointmentIds),
        ]);
        if (pageClientsResult.error) throw pageClientsResult.error;

        const eventsByClient = groupEventsByClient(events);
        const appointmentsByClient = groupAppointmentsByClient(appointments);
        const pageClientsById = new Map(
            pageClientsResult.clients.map((client: FunnelClient): [string, FunnelClient] => [client.id, client]),
        );
        const enrichedClients: FunnelCardClient[] = clientIds.flatMap((clientId) => {
            const client = pageClientsById.get(clientId);
            if (!client) return [];
            return [{
                ...client,
                ...buildFunnelClientContext(
                    client.id, client.funnel_stage_id, eventsByClient, appointmentsByClient,
                ),
            }];
        });

        return NextResponse.json({
            funnels: funnels ?? [],
            stages: stages ?? [],
            units: units ?? [],
            clients: enrichedClients,
            stage_totals: data.stage_totals,
            total_clients: data.total_clients,
            kpis: data.kpis,
            previous_kpis: data.previous_kpis,
        }, {
            headers: {
                "Cache-Control": "private, no-store",
                "Server-Timing": `funnel-clients;desc="${enrichedClients.length}"`,
            },
        });
    } catch (error) {
        return NextResponse.json({
            error: "Failed to load CliniSys funnel milestones",
            details: error instanceof Error ? error.message : String(error),
        }, { status: 500 });
    }
}

async function getFunnelClientsByIds(clientIds: string[]) {
    if (clientIds.length === 0) {
        return { clients: [] as FunnelClient[], error: null };
    }

    const clients: FunnelClient[] = [];
    for (let offset = 0; offset < clientIds.length; offset += 100) {
        const { data, error } = await supabase
        .from("clients")
        .select(`
            id,
            name,
            phone,
            email,
            funnel_stage_id,
            unit_id,
            last_interaction_at,
            last_called_at,
            last_call_closure_tag,
            utm_source,
            utm_medium,
            utm_campaign,
            updated_at
        `)
        .in("id", clientIds.slice(offset, offset + 100));

        if (error) return { clients: [], error };
        clients.push(...((data ?? []) as FunnelClient[]));
    }
    return { clients, error: null };
}

async function loadSelectedJourneyEvents(ids: string[]) {
    const result: FunnelJourneyEvent[] = [];
    for (let offset = 0; offset < ids.length; offset += 100) {
        const { data, error } = await supabase.from("funnel_clinisys_events")
            .select("id, client_id, scheduled_for, created_in_source_at, procedure_name, status, event_kind")
            .in("id", ids.slice(offset, offset + 100));
        if (error) throw error;
        result.push(...((data ?? []) as FunnelJourneyEvent[]));
    }
    return result;
}

async function loadSelectedAppointments(ids: string[]) {
    const result: CalendarAppointment[] = [];
    for (let offset = 0; offset < ids.length; offset += 100) {
        const { data, error } = await supabase.from("appointments")
            .select(APPOINTMENT_SELECT).in("id", ids.slice(offset, offset + 100));
        if (error) throw error;
        result.push(...(data ?? []).map(mapAppointment));
    }
    return result;
}

function buildFunnelClientContext(
    clientId: string,
    stageId: string | null,
    eventsByClient: Map<string, FunnelJourneyEvent[]>,
    appointmentsByClient: Map<string, CalendarAppointment[]>,
) {
    const milestone = resolveFunnelMilestone(eventsByClient.get(clientId) ?? []);
    const appointment = chooseNearestAppointment(
        appointmentsByClient.get(clientId) ?? [],
    );

    return {
        schedule_summary: appointment
            ? appointmentToSummary(appointment, stageId)
            : milestone
              ? {
                    id: milestone.event.id,
                    created_at: (milestone.event as FunnelJourneyEvent)
                        .created_in_source_at,
                    scheduled_for: milestone.event.scheduled_for,
                    procedure_name: milestone.event.procedure_name,
                    status: milestone.event.status,
                    status_group: milestone.statusGroup,
                    event_kind: milestone.event.event_kind,
                    attention: isFunnelAttentionState(
                        stageId,
                        milestone.event.status,
                    ),
                    attention_label: getFunnelAttentionLabel(
                        stageId,
                        milestone.event.status,
                    ),
                }
              : null,
        appointment,
    };
}

function appointmentToSummary(
    appointment: CalendarAppointment,
    stageId: string | null,
) {
    const status =
        appointment.status === "cancelled"
            ? "Desmarcou"
            : appointment.status === "no_show"
              ? "Faltou"
              : appointment.status === "completed"
                ? "Atendido"
                : "Não";

    return {
        id: appointment.id,
        created_at: appointment.created_at,
        scheduled_for: appointment.starts_at.slice(0, 10),
        procedure_name: appointment.procedure_name,
        status,
        status_group: normalizeScheduleStatus(status),
        event_kind: null,
        attention: isFunnelAttentionState(stageId, status),
        attention_label: getFunnelAttentionLabel(stageId, status),
    };
}

function groupEventsByClient(events: FunnelJourneyEvent[]) {
    const grouped = new Map<string, FunnelJourneyEvent[]>();
    for (const event of events) {
        const current = grouped.get(event.client_id) ?? [];
        current.push(event);
        grouped.set(event.client_id, current);
    }
    return grouped;
}

function groupAppointmentsByClient(appointments: CalendarAppointment[]) {
    const grouped = new Map<string, CalendarAppointment[]>();
    for (const appointment of appointments) {
        if (!appointment.client_id) continue;
        const current = grouped.get(appointment.client_id) ?? [];
        current.push(appointment);
        grouped.set(appointment.client_id, current);
    }
    return grouped;
}

function chooseNearestAppointment(appointments: CalendarAppointment[]) {
    const now = Date.now();
    return [...appointments].sort((left, right) => {
        const leftDistance = Math.abs(new Date(left.starts_at).getTime() - now);
        const rightDistance = Math.abs(new Date(right.starts_at).getTime() - now);
        return leftDistance - rightDistance;
    })[0] ?? null;
}

function getDateRange({
    days,
    startDate,
    endDate,
}: {
    days: number;
    startDate: string | null;
    endDate: string | null;
}): DateRange {
    if (startDate) {
        return {
            start: new Date(`${startDate}T00:00:00-03:00`).toISOString(),
            end: new Date(
                `${endDate ?? startDate}T23:59:59.999-03:00`,
            ).toISOString(),
        };
    }

    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - Math.max(1, days) + 1);
    start.setHours(0, 0, 0, 0);

    return { start: start.toISOString(), end: end.toISOString() };
}

function getPreviousDateRange(currentRange: DateRange): DateRange {
    const currentStart = new Date(currentRange.start);
    const currentEnd = new Date(currentRange.end);
    const durationMs = currentEnd.getTime() - currentStart.getTime();
    const previousEnd = new Date(currentStart.getTime() - 1);
    const previousStart = new Date(previousEnd.getTime() - durationMs);

    return {
        start: previousStart.toISOString(),
        end: previousEnd.toISOString(),
    };
}

function toDateKey(value: string) {
    return value.slice(0, 10);
}

function parseIds(value: string | null) {
    return value
        ? value.split(",").map((item) => item.trim()).filter(Boolean)
        : [];
}

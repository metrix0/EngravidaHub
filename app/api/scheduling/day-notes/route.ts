// app/api/scheduling/day-notes/route.ts
import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentAttendantFromRequest } from "@/lib/attendants/getCurrentAttendantFromRequest";
import { checkDayNoteBlockAccess } from "@/lib/scheduling/dayNoteBlockAccess";
import { supabase } from "@/lib/supabase/client";

const createSchema = z.object({
    noteDate: z.string().date(),
    unitId: z.string().uuid().nullable().optional(),
    doctorId: z.string().uuid().nullable().optional(),
    doctorIds: z.array(z.string().uuid()).min(1).optional(),
    text: z.string().trim().min(1).max(500),
    color: z.string().regex(/^#[0-9a-f]{6}$/i).default("#f59e0b"),
    blocksFirstEvaluation: z.boolean().default(false),
    opensFirstEvaluation: z.boolean().default(false),
    blockStartTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
    blockEndTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
});

export async function GET(request: Request) {
    try {
        const { user } = await getCurrentAttendantFromRequest();

        if (!user) {
            return NextResponse.json(
                { ok: false, error: "Not authenticated" },
                { status: 401 },
            );
        }

        const { searchParams } = new URL(request.url);
        const start = searchParams.get("start");
        const end = searchParams.get("end");

        if (!start || !end) {
            return NextResponse.json(
                { ok: false, error: "start and end are required" },
                { status: 400 },
            );
        }

        const { data, error } = await supabase
            .from("appointment_day_notes")
            .select(
                "id, note_date, unit_id, doctor_id, text, color, blocks_first_evaluation, opens_first_evaluation, block_start_time, block_end_time, created_at, updated_at",
            )
            .gte("note_date", start)
            .lt("note_date", end)
            .order("created_at", { ascending: true });

        if (error) throw error;

        return NextResponse.json({ ok: true, notes: data ?? [] });
    } catch (error) {
        console.error("[day-notes:get] failed", error);
        return errorResponse(error);
    }
}

export async function POST(request: Request) {
    try {
        const { user } = await getCurrentAttendantFromRequest();

        if (!user) {
            return NextResponse.json(
                { ok: false, error: "Not authenticated" },
                { status: 401 },
            );
        }

        const parsed = createSchema.safeParse(await request.json());

        if (!parsed.success) {
            return NextResponse.json(
                {
                    ok: false,
                    error: "Invalid note",
                    issues: parsed.error.issues,
                },
                { status: 400 },
            );
        }

        if (parsed.data.blocksFirstEvaluation && parsed.data.opensFirstEvaluation) return NextResponse.json({ ok: false, error: "Selecione apenas uma ação para a 1ª avaliação." }, { status: 400 });
        const hasScope = parsed.data.blocksFirstEvaluation || parsed.data.opensFirstEvaluation;
        const doctorIds = hasScope
            ? [...new Set(parsed.data.doctorIds ?? (parsed.data.doctorId ? [parsed.data.doctorId] : []))]
            : [parsed.data.doctorId ?? null];
        if (hasScope) {
            const { blockStartTime, blockEndTime } = parsed.data;
            if ((blockStartTime == null) !== (blockEndTime == null) ||
                (blockStartTime != null && blockEndTime != null && blockStartTime >= blockEndTime)) {
                return NextResponse.json({ ok: false, error: "O horário final deve ser posterior ao inicial." }, { status: 400 });
            }
            for (const doctorId of doctorIds.length ? doctorIds : [null]) {
                const denied = await checkDayNoteBlockAccess(parsed.data.unitId ?? null, doctorId, true);
                if (denied) return denied;
            }
        }

        const { data, error } = await supabase
            .from("appointment_day_notes")
            .insert(doctorIds.map(doctorId => ({
                note_date: parsed.data.noteDate,
                unit_id: parsed.data.unitId ?? null,
                doctor_id: doctorId,
                text: parsed.data.text,
                color: parsed.data.color,
                blocks_first_evaluation: parsed.data.blocksFirstEvaluation,
                opens_first_evaluation: parsed.data.opensFirstEvaluation,
                block_start_time: hasScope ? parsed.data.blockStartTime ?? null : null,
                block_end_time: hasScope ? parsed.data.blockEndTime ?? null : null,
                created_by: user.id,
            })))
            .select(
                "id, note_date, unit_id, doctor_id, text, color, blocks_first_evaluation, opens_first_evaluation, block_start_time, block_end_time, created_at, updated_at",
            );

        if (error) throw error;

        return NextResponse.json({ ok: true, note: data?.[0], notes: data ?? [] }, { status: 201 });
    } catch (error) {
        console.error("[day-notes:post] failed", error);
        return errorResponse(error);
    }
}

function errorResponse(error: unknown) {
    return NextResponse.json(
        {
            ok: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Failed to process day note",
        },
        { status: 500 },
    );
}

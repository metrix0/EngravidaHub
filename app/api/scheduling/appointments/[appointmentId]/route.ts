// app/api/scheduling/appointments/[appointmentId]/route.ts
import { NextResponse } from "next/server";
import { z } from "zod";

import { getServerTabAccess } from "@/lib/auth/getServerTabAccess";
import { getCurrentAttendantFromRequest } from "@/lib/attendants/getCurrentAttendantFromRequest";
import { supabase } from "@/lib/supabase/client";
import { FIRST_EVALUATION_BLOCKED, isFirstEvaluationBlocked } from "@/lib/scheduling/firstEvaluationBlocks";
import {
    fetchAppointmentById,
    parseBrazilDate,
    validateDoctorForUnit,
} from "@/lib/scheduling/appointmentServer";
import {
    buildAppointmentIntegrationPayload,
    moveClientToFivFirstStage,
    sendAppointmentIntegration,
} from "@/lib/scheduling/appointmentAutomation";
import type { CalendarAppointment } from "@/types/scheduling";

const personSchema = z.object({
    fullName: z.string().max(180),
    cpf: z.string().max(32),
    birthDate: z.string().max(32),
    email: z.string().max(180),
    phone: z.string().max(40),
});

const addressSchema = z.object({
    street: z.string().trim().max(180),
    number: z.string().trim().max(40),
    complement: z.string().trim().max(120),
    neighborhood: z.string().trim().max(120),
    city: z.string().trim().max(120),
    state: z.string().trim().max(80),
    cep: z.string().trim().max(20),
    country: z.string().trim().max(80),
});

const updateSchema = z
    .object({
        startsAt: z.string().datetime({ offset: true }).optional(),
        endsAt: z.string().datetime({ offset: true }).optional(),
        unitId: z.string().uuid().optional(),
        doctorId: z.string().uuid().optional(),
        status: z
            .enum(["scheduled", "confirmed", "completed", "cancelled", "no_show"])
            .optional(),
        format: z.enum(["congelamento", "casal"]).optional(),
        procedureName: z.string().trim().min(1).max(180).optional(),
        primary: personSchema.optional(),
        spouse: personSchema.optional(),
        address: addressSchema.optional(),
        notes: z.string().max(2000).nullable().optional(),
        addToFivFunnel: z.boolean().optional().default(false),
    })
    .strict();

export async function GET(
    _request: Request,
    { params }: { params: Promise<{ appointmentId: string }> },
) {
    try {
        const access = await getServerTabAccess("agendamentos");
        if (access.ok === false) return NextResponse.json({ ok: false, error: access.error }, { status: access.status });
        const { appointmentId } = await params;
        if (!z.uuid().safeParse(appointmentId).success) return NextResponse.json({ ok: false, error: "Invalid appointment ID" }, { status: 400 });
        const appointment = await fetchAppointmentById(supabase, appointmentId);
        if (!appointment || (access.permission.unit_lock && access.permission.unit_lock.id !== appointment.unit_id)) {
            return NextResponse.json({ ok: false, error: "Appointment not found" }, { status: 404 });
        }
        return NextResponse.json({ ok: true, appointment });
    } catch (error) {
        console.error("[appointments:detail] failed", error);
        return NextResponse.json({ ok: false, error: "Não foi possível carregar o agendamento." }, { status: 500 });
    }
}

export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ appointmentId: string }> },
) {
    try {
        const { appointmentId } = await params;
        const { user, attendant } = await getCurrentAttendantFromRequest();

        if (!user) {
            return NextResponse.json(
                { ok: false, error: "Not authenticated" },
                { status: 401 },
            );
        }

        const parsed = updateSchema.safeParse(await request.json());
        if (!parsed.success) {
            return NextResponse.json(
                {
                    ok: false,
                    error: "Invalid appointment update",
                    issues: parsed.error.issues,
                },
                { status: 400 },
            );
        }

        const current = await fetchAppointmentById(supabase, appointmentId);
        if (!current) {
            return NextResponse.json(
                { ok: false, error: "Appointment not found" },
                { status: 404 },
            );
        }

        const body = parsed.data;
        const unitId = body.unitId ?? current.unit_id;
        const doctorId = body.doctorId ?? current.doctor_id;
        const status = body.status ?? current.status;
        const format = body.format ?? current.format;

        const doctorIsValid = await validateDoctorForUnit(
            supabase,
            doctorId,
            unitId,
        );

        if (!doctorIsValid) {
            return NextResponse.json(
                { ok: false, error: "O médico não pertence à unidade selecionada." },
                { status: 400 },
            );
        }

        const startsAt = body.startsAt
            ? new Date(body.startsAt)
            : new Date(current.starts_at);
        const endsAt = body.endsAt
            ? new Date(body.endsAt)
            : new Date(current.ends_at);

        if (startsAt.getUTCMinutes() % 15 !== 0) {
            return NextResponse.json(
                {
                    ok: false,
                    error: "Selecione um horário em intervalos de 15 minutos.",
                },
                { status: 400 },
            );
        }

        if (endsAt.getTime() <= startsAt.getTime()) {
            return NextResponse.json(
                { ok: false, error: "O término precisa ser posterior ao início." },
                { status: 400 },
            );
        }

        if (status === "scheduled" || status === "confirmed") {
            const procedureName = body.procedureName ?? current.procedure_name;
            const bookingChanged = unitId !== current.unit_id || doctorId !== current.doctor_id ||
                startsAt.getTime() !== Date.parse(current.starts_at) || endsAt.getTime() !== Date.parse(current.ends_at) ||
                procedureName !== current.procedure_name || !["scheduled", "confirmed"].includes(current.status);
            if (bookingChanged && await isFirstEvaluationBlocked(unitId, doctorId, procedureName, startsAt, endsAt)) {
                return NextResponse.json({ ok: false, error: FIRST_EVALUATION_BLOCKED }, { status: 409 });
            }
            const { data: conflicts, error: conflictError } = await supabase
                .from("appointments")
                .select("id")
                .eq("doctor_id", doctorId)
                .in("status", ["scheduled", "confirmed"])
                .neq("id", appointmentId)
                .lt("starts_at", endsAt.toISOString())
                .gt("ends_at", startsAt.toISOString())
                .limit(1);

            if (conflictError) throw conflictError;
            if (conflicts?.length) {
                return NextResponse.json(
                    {
                        ok: false,
                        error: "Este horário já está ocupado para o médico selecionado.",
                    },
                    { status: 409 },
                );
            }
        }

        const updates: Record<string, unknown> = {
            unit_id: unitId,
            doctor_id: doctorId,
            starts_at: startsAt.toISOString(),
            ends_at: endsAt.toISOString(),
            status,
            format,
        };

        if (body.procedureName !== undefined) updates.procedure_name = body.procedureName;
        if (body.notes !== undefined) updates.notes = body.notes || null;
        if (body.primary) {
            updates.patient_name = body.primary.fullName;
            updates.patient_phone = body.primary.phone || null;
            updates.patient_email = body.primary.email || null;
            updates.patient_cpf = body.primary.cpf || null;
            updates.patient_birth_date = parseBrazilDate(body.primary.birthDate);
        }
        if (body.spouse || body.format !== undefined) {
            const spouse = body.spouse;
            updates.spouse_name = format === "casal" ? spouse?.fullName || current.spouse_name || null : null;
            updates.spouse_phone = format === "casal" ? spouse?.phone || null : null;
            updates.spouse_email = format === "casal" ? spouse?.email || null : null;
            updates.spouse_cpf = format === "casal" ? spouse?.cpf || null : null;
            updates.spouse_birth_date = format === "casal" && spouse ? parseBrazilDate(spouse.birthDate) : null;
        }
        if (body.address) {
            updates.address_street = body.address.street || null;
            updates.address_number = body.address.number || null;
            updates.address_complement = body.address.complement || null;
            updates.address_neighborhood = body.address.neighborhood || null;
            updates.address_city = body.address.city || null;
            updates.address_state = body.address.state || null;
            updates.address_cep = onlyDigits(body.address.cep) || null;
            updates.address_country = body.address.country || null;
        }

        const { error } = await supabase
            .from("appointments")
            .update(updates)
            .eq("id", appointmentId);
        if (error) throw error;

        const appointment = await fetchAppointmentById(supabase, appointmentId);
        if (!appointment) throw new Error("Appointment was updated but could not be reloaded");

        const integration = await sendAppointmentIntegration(
            buildAppointmentIntegrationPayload("appointment.updated", appointment),
        );
        if (!integration.ok) {
            const { error: rollbackError } = await supabase
                .from("appointments")
                .update(appointmentRollbackValues(current))
                .eq("id", appointmentId);
            if (rollbackError) console.error("[appointments:patch] rollback failed", rollbackError);
            return NextResponse.json(
                { ok: false, error: integration.error ?? "Não foi possível atualizar o agendamento no CliniSYS." },
                { status: 502 },
            );
        }

        if (current.client_id) {
            const clientUpdates: Record<string, unknown> = { unit_id: unitId };
            if (body.primary) {
                clientUpdates.name = body.primary.fullName || null;
                clientUpdates.phone = body.primary.phone || null;
                clientUpdates.email = body.primary.email || null;
                clientUpdates.cpf = body.primary.cpf || null;
                clientUpdates.birth_date = parseBrazilDate(body.primary.birthDate);
            }
            if (body.address) {
                clientUpdates.street = body.address.street || null;
                clientUpdates.number = body.address.number || null;
                clientUpdates.complement = body.address.complement || null;
                clientUpdates.neighborhood = body.address.neighborhood || null;
                clientUpdates.city = body.address.city || null;
                clientUpdates.state = body.address.state || null;
                clientUpdates.cep = onlyDigits(body.address.cep) || null;
                clientUpdates.country = body.address.country || null;
            }
            const { error: clientUpdateError } = await supabase
                .from("clients")
                .update(clientUpdates)
                .eq("id", current.client_id);
            if (clientUpdateError) {
                console.warn("[appointments:patch] appointment updated but client data was not updated", {
                    client_id: current.client_id,
                    error: clientUpdateError.message,
                });
            }
        }

        let fivAutomation: Awaited<ReturnType<typeof moveClientToFivFirstStage>>;
        try {
            fivAutomation = await moveClientToFivFirstStage({
                clientId: appointment.client_id,
                enabled: body.addToFivFunnel,
                procedureName: appointment.procedure_name,
                movedByAttendantId: attendant?.id ?? null,
            });
        } catch (automationError) {
            console.warn("[appointments:patch] FIV automation failed", automationError);
            fivAutomation = {
                applied: false,
                reason: automationError instanceof Error ? automationError.message : "fiv_automation_failed",
            };
        }

        const reloaded = await fetchAppointmentById(supabase, appointmentId);
        return NextResponse.json({
            ok: true,
            appointment: reloaded ?? appointment,
            automation: { fiv: fivAutomation, integration },
        });
    } catch (error) {
        console.error("[appointments:patch] failed", error);
        return errorResponse(error);
    }
}

export async function DELETE(
    _request: Request,
    { params }: { params: Promise<{ appointmentId: string }> },
) {
    try {
        const { appointmentId } = await params;
        const { user } = await getCurrentAttendantFromRequest();
        if (!user) {
            return NextResponse.json({ ok: false, error: "Not authenticated" }, { status: 401 });
        }

        const appointment = await fetchAppointmentById(supabase, appointmentId);
        if (!appointment) {
            return NextResponse.json({ ok: false, error: "Appointment not found" }, { status: 404 });
        }

        const integration = await sendAppointmentIntegration(
            buildAppointmentIntegrationPayload("appointment.deleted", appointment),
        );
        if (!integration.ok) {
            return NextResponse.json(
                { ok: false, error: integration.error ?? "Não foi possível excluir o agendamento no CliniSYS." },
                { status: 502 },
            );
        }

        const { error } = await supabase.from("appointments").delete().eq("id", appointmentId);
        if (error) throw error;

        return NextResponse.json({ ok: true, integration });
    } catch (error) {
        console.error("[appointments:delete] failed", error);
        return errorResponse(error);
    }
}

function appointmentRollbackValues(appointment: CalendarAppointment) {
    return {
        source: appointment.source,
        source_external_id: appointment.source_external_id,
        unit_id: appointment.unit_id,
        doctor_id: appointment.doctor_id,
        starts_at: appointment.starts_at,
        ends_at: appointment.ends_at,
        status: appointment.status,
        format: appointment.format,
        procedure_name: appointment.procedure_name,
        patient_name: appointment.patient_name,
        patient_phone: appointment.patient_phone,
        patient_email: appointment.patient_email,
        patient_cpf: appointment.patient_cpf,
        patient_birth_date: appointment.patient_birth_date,
        spouse_name: appointment.spouse_name,
        spouse_phone: appointment.spouse_phone,
        spouse_email: appointment.spouse_email,
        spouse_cpf: appointment.spouse_cpf,
        spouse_birth_date: appointment.spouse_birth_date,
        address_street: appointment.address?.street || null,
        address_number: appointment.address?.number || null,
        address_complement: appointment.address?.complement || null,
        address_neighborhood: appointment.address?.neighborhood || null,
        address_city: appointment.address?.city || null,
        address_state: appointment.address?.state || null,
        address_cep: onlyDigits(appointment.address?.cep ?? "") || null,
        address_country: appointment.address?.country || null,
        notes: appointment.notes,
        updated_at: new Date().toISOString(),
    };
}

function onlyDigits(value: string) {
    return value.replace(/\D/g, "");
}

function errorResponse(error: unknown) {
    return NextResponse.json(
        {
            ok: false,
            error: error instanceof Error ? error.message : "Failed to update appointment",
        },
        { status: 500 },
    );
}

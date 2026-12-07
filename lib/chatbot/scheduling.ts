// lib/chatbot/scheduling.ts
import { randomUUID } from "node:crypto";

import OpenAI from "openai";
import { z } from "zod";

import { listClinisysAvailability } from "@/lib/clinisys/client";
import { listReplicatedClinisysAvailability } from "@/lib/clinisys/replicatedAvailability";
import { normalizePhoneIdentity } from "@/lib/clients/phoneIdentity";
import {
    buildAppointmentIntegrationPayload,
    sendAppointmentIntegration,
} from "@/lib/scheduling/appointmentAutomation";
import { fetchAppointmentById } from "@/lib/scheduling/appointmentServer";
import { supabase } from "@/lib/supabase/client";
import {
    buildChatbotReply,
    normalizeChatbotStage,
    routeOutOfHoursChatbot,
    type ChatbotStage,
    type OutOfHoursChatbotReply,
} from "@/lib/chatbot/outOfHoursChatbot";

export const CHATBOT_APPOINTMENT_CREATION_ENABLED = false;

const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const PROCEDURE_NAME = "1ª Avaliação de Reprodução Humana - presencial";
const APPOINTMENT_DURATION_MINUTES = 45;
const SCHEDULING_INTENT_MODEL = "gpt-5.6-luna";

const SCHEDULING_FALLBACK_INTENTS = [
    "select_unit",
    "accept_window",
    "next_window",
    "morning",
    "afternoon",
    "change_time",
    "change_unit",
    "cancel",
    "confirm",
    "question",
    "repeat",
    "unknown",
] as const;

type SchedulingFallbackIntent =
    (typeof SCHEDULING_FALLBACK_INTENTS)[number];

const schedulingFallbackSchema = z
    .object({
        intent: z.enum(SCHEDULING_FALLBACK_INTENTS),
        unit_id: z.string().nullable(),
    })
    .strict();

const schedulingSideQuestionSchema = z
    .object({
        answer: z.string().min(1).max(900),
    })
    .strict();

let schedulingOpenAIClient: OpenAI | null = null;

type SchedulingStep =
    | "unit"
    | "doctor"
    | "date"
    | "time"
    | "name"
    | "confirm"
    | "blocked"
    | "completed";

type SchedulingSessionRow = {
    session_key: string;
    phone: string | null;
    topic_stage: string;
    step: SchedulingStep;
    unit_id: string | null;
    doctor_id: string | null;
    scheduling_date: string | null;
    scheduling_time: string | null;
    patient_name: string | null;
    created_at: string;
    updated_at: string;
};

type UnitOption = {
    id: string;
    name: string;
    city: string | null;
    state: string | null;
};

type DoctorOption = {
    id: string;
    unit_id: string;
    name: string;
    specialty: string | null;
};

type UnitAvailabilitySlot = {
    date: string;
    time: string;
    doctorId: string;
};

type DayPeriod = "morning" | "afternoon";

export type ChatbotSchedulingMetadata = {
    active: boolean;
    step: SchedulingStep;
    creation_enabled: boolean;
    creation_blocked: boolean;
    unit_id: string | null;
    doctor_id: string | null;
    scheduling_date: string | null;
    scheduling_time: string | null;
    patient_name: string | null;
};

export type ChatbotSchedulingReply = OutOfHoursChatbotReply & {
    scheduling: ChatbotSchedulingMetadata;
};

export async function hasActiveChatbotSchedulingSession(sessionKey: string) {
    const session = await loadSession(sessionKey);
    return Boolean(session);
}

export async function resetChatbotSchedulingSession(sessionKey: string) {
    const { error } = await supabase
        .from("chatbot_scheduling_sessions")
        .delete()
        .eq("session_key", sessionKey);

    if (error) throw error;
}

export async function startChatbotScheduling({
    sessionKey,
    phone,
    topicStage,
}: {
    sessionKey: string;
    phone: string | null;
    topicStage: ChatbotStage;
}): Promise<ChatbotSchedulingReply> {
    const normalizedPhone = normalizePhoneIdentity(phone);
    const now = new Date().toISOString();
    const session: SchedulingSessionRow = {
        session_key: sessionKey,
        phone: normalizedPhone,
        topic_stage: topicStage,
        step: "unit",
        unit_id: null,
        doctor_id: null,
        scheduling_date: null,
        scheduling_time: null,
        patient_name: null,
        created_at: now,
        updated_at: now,
    };

    const { error } = await supabase
        .from("chatbot_scheduling_sessions")
        .upsert(session, { onConflict: "session_key" });

    if (error) throw error;

    const knownUnit = await loadKnownUnitForPhone(normalizedPhone);
    if (knownUnit) {
        return offerAvailabilityWindow(session, topicStage, knownUnit);
    }

    const units = await loadUnits();
    return schedulingReply(
        session,
        buildChatbotReply({
            action: "show_menu",
            route: "deterministic",
            stage: topicStage,
            reply:
                "Claro. Posso consultar os horários disponíveis e preparar seu agendamento por aqui. Em qual unidade você quer ser atendido?",
            options: units.slice(0, 10).map((unit) => ({
                id: `schedule:unit:${unit.id}`,
                label: unitLabel(unit),
            })),
        }),
    );
}

export async function handleChatbotScheduling({
    sessionKey,
    message,
}: {
    sessionKey: string;
    message: string;
}): Promise<ChatbotSchedulingReply | null> {
    const session = await loadSession(sessionKey);
    if (!session) return null;

    const stage = normalizeChatbotStage(session.topic_stage);
    const normalized = normalizeText(message);

    if (normalized === "schedule:change_unit") {
        return restartAtUnit(session, stage);
    }

    if (isCancelRequest(normalized)) {
        await resetChatbotSchedulingSession(sessionKey);
        return {
            ...buildChatbotReply({
                action: "show_menu",
                route: "deterministic",
                stage,
                reply: "Tudo bem. O agendamento foi cancelado. Como posso ajudar?",
                options: [{ id: "common:menu", label: "Voltar ao menu" }],
            }),
            scheduling: metadata(session, false),
        };
    }

    switch (session.step) {
        case "unit":
            return handleUnitStep(session, message, stage);
        case "doctor":
            return handleDoctorStep(session, message, stage);
        case "date":
            return handleDateStep(session, message, stage);
        case "time":
            return handleTimeStep(session, message, stage);
        case "name":
            return handleNameStep(session, message, stage);
        case "confirm":
            return handleConfirmStep(session, message, stage);
        case "blocked":
            return blockedCreationReply(session, stage);
        case "completed":
            return schedulingReply(
                session,
                buildChatbotReply({
                    action: "reply",
                    route: "deterministic",
                    stage,
                    reply: "Esse agendamento já foi concluído.",
                    options: [{ id: "common:menu", label: "Voltar ao menu" }],
                }),
            );
    }
}

async function handleUnitStep(
    session: SchedulingSessionRow,
    message: string,
    stage: ChatbotStage,
) {
    const units = await loadUnits();
    const selected = selectUnit(message, units);

    if (!selected) {
        const fallback = await handleSchedulingFallbackIntent({
            session,
            message,
            stage,
            units,
        });
        if (fallback) return fallback;

        return schedulingReply(
            session,
            buildChatbotReply({
                action: "show_menu",
                route: "deterministic",
                stage,
                reply: "Não identifiquei a unidade. Escolha uma das opções abaixo ou escreva o nome da unidade.",
                options: units.slice(0, 10).map((unit) => ({
                    id: `schedule:unit:${unit.id}`,
                    label: unitLabel(unit),
                })),
            }),
        );
    }

    return offerAvailabilityWindow(session, stage, selected);
}

async function handleDoctorStep(
    session: SchedulingSessionRow,
    message: string,
    stage: ChatbotStage,
) {
    if (!session.unit_id || !session.scheduling_date) {
        return restartAtUnit(session, stage);
    }

    const period = parseDayPeriod(message);
    const unit = await loadUnit(session.unit_id);
    if (!unit) return restartAtUnit(session, stage);

    if (!period) {
        const fallback = await handleSchedulingFallbackIntent({
            session,
            message,
            stage,
        });
        if (fallback) return fallback;
        return askDayPeriod(session, stage);
    }

    const windowEnd = endOfWeek(session.scheduling_date);
    const windowSlots = (await loadUnitAvailableSlots(session.unit_id)).filter(
        (slot) =>
            slot.date >= session.scheduling_date &&
            slot.date <= windowEnd,
    );
    const slots = windowSlots.filter((slot) =>
        isSlotInPeriod(slot.time, period),
    );

    if (slots.length === 0) {
        const alternative: DayPeriod =
            period === "morning" ? "afternoon" : "morning";
        const alternativeSlots = windowSlots.filter((slot) =>
            isSlotInPeriod(slot.time, alternative),
        );

        if (alternativeSlots.length === 0) {
            return offerAvailabilityWindow(
                session,
                stage,
                unit,
                addDays(windowEnd, 1),
            );
        }

        return schedulingReply(
            session,
            buildChatbotReply({
                action: "show_menu",
                route: "deterministic",
                stage,
                reply: `Não encontrei horários ${period === "morning" ? "pela manhã" : "à tarde"} nessa semana. Tenho ${alternative === "morning" ? "pela manhã" : "à tarde"}. Serve para você?`,
                options: [
                    {
                        id: `schedule:period:${alternative}`,
                        label:
                            alternative === "morning"
                                ? "Sim, pela manhã"
                                : "Sim, à tarde",
                    },
                    {
                        id: "schedule:availability:no",
                        label: "Outra semana",
                    },
                ],
            }),
        );
    }

    const updated = await updateSession(session.session_key, {
        step: "time",
    });

    return schedulingReply(
        updated,
        buildChatbotReply({
            action: "show_menu",
            route: "deterministic",
            stage,
            reply: `Perfeito. Estes são os horários disponíveis ${period === "morning" ? "pela manhã" : "à tarde"}:`,
            options: slots.slice(0, 10).map((slot) => ({
                id: slotOptionId(slot),
                label: slotLabel(slot),
            })),
        }),
    );
}

async function handleDateStep(
    session: SchedulingSessionRow,
    message: string,
    stage: ChatbotStage,
) {
    if (!session.unit_id || !session.scheduling_date) {
        return restartAtUnit(session, stage);
    }

    if (isPositiveAvailabilityResponse(message)) {
        const updated = await updateSession(session.session_key, {
            step: "doctor",
        });
        return askDayPeriod(updated, stage);
    }

    const fallback = await handleSchedulingFallbackIntent({
        session,
        message,
        stage,
    });
    if (fallback) return fallback;

    return schedulingReply(
        session,
        buildChatbotReply({
            action: "show_menu",
            route: "deterministic",
            stage,
            reply: availabilityQuestionForWindow(session.scheduling_date),
            options: availabilityQuestionOptions(),
        }),
    );
}

async function handleTimeStep(
    session: SchedulingSessionRow,
    message: string,
    stage: ChatbotStage,
) {
    if (!session.unit_id || !session.scheduling_date) {
        return restartAtUnit(session, stage);
    }

    const selected = parseSlotOption(message);
    if (!selected) {
        const fallback = await handleSchedulingFallbackIntent({
            session,
            message,
            stage,
        });
        if (fallback) return fallback;
        return schedulingReply(
            session,
            buildChatbotReply({
                action: "reply",
                route: "deterministic",
                stage,
                reply: "Escolha um dos horários disponíveis.",
                options: [],
            }),
        );
    }

    const doctor = await loadDoctor(session.unit_id, selected.doctorId);
    if (!doctor) {
        const unit = await loadUnit(session.unit_id);
        return unit
            ? offerAvailabilityWindow(session, stage, unit)
            : restartAtUnit(session, stage);
    }

    const currentSlots = await loadAvailableSlots(
        session.unit_id,
        selected.doctorId,
        selected.date,
    );
    if (!currentSlots.some((slot) => slot.time === selected.time)) {
        const unit = await loadUnit(session.unit_id);
        if (!unit) return restartAtUnit(session, stage);

        return offerAvailabilityWindow(session, stage, unit);
    }

    const unit = await loadUnit(session.unit_id);
    if (!unit) return restartAtUnit(session, stage);
    if (
        !(await liveClinisysSlotStillAvailable(
            unit,
            doctor,
            selected.date,
            selected.time,
        ))
    ) {
        return offerAvailabilityWindow(session, stage, unit);
    }

    const updated = await updateSession(session.session_key, {
        doctor_id: selected.doctorId,
        scheduling_date: selected.date,
        scheduling_time: selected.time,
        step: "name",
    });

    return schedulingReply(
        updated,
        buildChatbotReply({
            action: "reply",
            route: "deterministic",
            stage,
            reply: "Ótimo. Qual é o nome completo da pessoa que fará a consulta?",
            options: [{ id: "schedule:cancel", label: "Cancelar agendamento" }],
        }),
    );
}

async function handleNameStep(
    session: SchedulingSessionRow,
    message: string,
    stage: ChatbotStage,
) {
    const name = message.trim();
    if (name.length < 5 || name.split(/\s+/).length < 2) {
        const fallback = await handleSchedulingFallbackIntent({
            session,
            message,
            stage,
        });
        if (fallback) return fallback;

        return schedulingReply(
            session,
            buildChatbotReply({
                action: "reply",
                route: "deterministic",
                stage,
                reply: "Por favor, informe o nome completo.",
                options: [{ id: "schedule:cancel", label: "Cancelar agendamento" }],
            }),
        );
    }

    const updated = await updateSession(session.session_key, {
        patient_name: name,
        step: "confirm",
    });
    return confirmReply(updated, stage);
}

async function handleConfirmStep(
    session: SchedulingSessionRow,
    message: string,
    stage: ChatbotStage,
) {
    const normalized = normalizeText(message);
    if (!isConfirmRequest(normalized)) {
        const fallback = await handleSchedulingFallbackIntent({
            session,
            message,
            stage,
        });
        if (fallback) return fallback;
        return confirmReply(session, stage);
    }

    if (!CHATBOT_APPOINTMENT_CREATION_ENABLED) {
        const blocked = await updateSession(session.session_key, {
            step: "blocked",
        });
        return blockedCreationReply(blocked, stage);
    }

    const created = await createAppointment(session);
    const completed = await updateSession(session.session_key, {
        step: "completed",
    });

    return schedulingReply(
        completed,
        buildChatbotReply({
            action: "reply",
            route: "deterministic",
            stage,
            reply: `Agendamento confirmado para ${formatDate(session.scheduling_date!)} às ${session.scheduling_time}. Código do agendamento: ${created.externalId}.`,
            options: [{ id: "common:menu", label: "Voltar ao menu" }],
        }),
    );
}

async function createAppointment(session: SchedulingSessionRow) {
    if (
        !session.unit_id ||
        !session.doctor_id ||
        !session.scheduling_date ||
        !session.scheduling_time ||
        !session.patient_name
    ) {
        throw new Error("O agendamento ainda não possui todos os dados necessários.");
    }

    const [unit, doctor] = await Promise.all([
        loadUnit(session.unit_id),
        loadDoctor(session.unit_id, session.doctor_id),
    ]);
    if (!unit || !doctor) {
        throw new Error("Unidade ou médico não está mais disponível.");
    }

    const slots = await loadAvailableSlots(
        session.unit_id,
        session.doctor_id,
        session.scheduling_date,
    );
    if (!slots.some((slot) => slot.time === session.scheduling_time)) {
        throw new Error("O horário escolhido não está mais disponível.");
    }
    if (
        !(await liveClinisysSlotStillAvailable(
            unit,
            doctor,
            session.scheduling_date,
            session.scheduling_time,
        ))
    ) {
        throw new Error("O horário escolhido não está mais disponível no CliniSYS.");
    }

    const startsAt = new Date(
        `${session.scheduling_date}T${session.scheduling_time}:00-03:00`,
    );
    const endsAt = new Date(
        startsAt.getTime() + APPOINTMENT_DURATION_MINUTES * 60_000,
    );
    const clientId = await findClientIdByPhone(session.phone);
    const appointmentId = randomUUID();

    const { error: insertError } = await supabase.from("appointments").insert({
        id: appointmentId,
        source: "hub",
        source_external_id: null,
        client_id: clientId,
        thread_id: null,
        unit_id: session.unit_id,
        doctor_id: session.doctor_id,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        status: "scheduled",
        format:
            normalizeChatbotStage(session.topic_stage) === "congelamento"
                ? "congelamento"
                : "casal",
        procedure_name: PROCEDURE_NAME,
        patient_name: session.patient_name,
        patient_phone: session.phone,
        notes: "Agendamento criado pelo chatbot Engravida.",
        chatbot_created: true,
        created_by: null,
        created_by_attendant_id: null,
    });

    if (insertError) throw insertError;

    const appointment = await fetchAppointmentById(supabase, appointmentId);
    if (!appointment) {
        await supabase.from("appointments").delete().eq("id", appointmentId);
        throw new Error("O agendamento não pôde ser recarregado.");
    }

    const integration = await sendAppointmentIntegration(
        buildAppointmentIntegrationPayload("appointment.created", appointment),
    );

    if (!integration.ok || !integration.externalId) {
        await supabase.from("appointments").delete().eq("id", appointmentId);
        throw new Error(
            integration.error ?? "Não foi possível concluir o agendamento.",
        );
    }

    return { id: appointmentId, externalId: integration.externalId };
}

async function confirmReply(
    session: SchedulingSessionRow,
    stage: ChatbotStage,
): Promise<ChatbotSchedulingReply> {
    const [unit, doctor] = await Promise.all([
        session.unit_id ? loadUnit(session.unit_id) : null,
        session.unit_id && session.doctor_id
            ? loadDoctor(session.unit_id, session.doctor_id)
            : null,
    ]);

    return schedulingReply(
        session,
        buildChatbotReply({
            action: "show_menu",
            route: "deterministic",
            stage,
            reply: [
                "Confirme os dados do agendamento:",
                `Paciente: ${session.patient_name ?? "—"}`,
                `Unidade: ${unit?.name ?? "—"}`,
                `Médico: ${doctor?.name ?? "—"}`,
                `Data: ${session.scheduling_date ? formatDate(session.scheduling_date) : "—"}`,
                `Horário: ${session.scheduling_time ?? "—"}`,
            ].join("\n"),
            options: [
                { id: "schedule:confirm", label: "Confirmar agendamento" },
                { id: "schedule:cancel", label: "Cancelar" },
            ],
        }),
    );
}

async function blockedCreationReply(
    session: SchedulingSessionRow,
    stage: ChatbotStage,
): Promise<ChatbotSchedulingReply> {
    return schedulingReply(
        session,
        buildChatbotReply({
            action: "queue_human",
            route: "deterministic",
            stage,
            reply:
                "Ainda não consigo concluir o agendamento por aqui. Nenhum agendamento foi criado. Nosso time pode concluir para você.",
            options: [],
        }),
        true,
    );
}

async function offerAvailabilityWindow(
    session: SchedulingSessionRow,
    stage: ChatbotStage,
    unit: UnitOption,
    searchFrom?: string,
) {
    let slots: UnitAvailabilitySlot[];
    try {
        slots = await loadUnitAvailableSlots(unit.id);
    } catch (error) {
        if (error instanceof ReplicatedAgendaUnavailableError) {
            return schedulingReply(
                session,
                buildChatbotReply({
                    action: "queue_human",
                    route: "deterministic",
                    stage,
                    reply:
                        "Não consegui consultar a agenda dessa unidade agora. Vou encaminhar para nosso time continuar o atendimento.",
                    options: [],
                    handoffReason: "technical",
                }),
            );
        }
        throw error;
    }
    const today = todayInBrazil();
    const minimumDate =
        searchFrom && searchFrom > today ? searchFrom : today;
    const available = slots.filter((slot) => slot.date >= minimumDate);

    if (available.length === 0) {
        const updated = await updateSession(session.session_key, {
            unit_id: unit.id,
            doctor_id: null,
            scheduling_date: null,
            scheduling_time: null,
            step: "unit",
        });

        return schedulingReply(
            updated,
            buildChatbotReply({
                action: "show_menu",
                route: "deterministic",
                stage,
                reply:
                    "No momento não encontrei horários disponíveis nessa unidade. Você pode escolher outra unidade ou aguardar nosso time.",
                options: [
                    {
                        id: "schedule:cancel",
                        label: "Cancelar",
                    },
                ],
            }),
        );
    }

    const thisWeekEnd = endOfWeek(today);
    const nextWeekStart = addDays(thisWeekEnd, 1);
    const nextWeekEnd = endOfWeek(nextWeekStart);
    let windowStart: string;

    if (
        minimumDate <= thisWeekEnd &&
        available.some(
            (slot) => slot.date >= today && slot.date <= thisWeekEnd,
        )
    ) {
        windowStart = today;
    } else if (
        minimumDate <= nextWeekEnd &&
        available.some(
            (slot) =>
                slot.date >= nextWeekStart && slot.date <= nextWeekEnd,
        )
    ) {
        windowStart = nextWeekStart;
    } else {
        windowStart = startOfWeek(available[0].date);
    }

    const updated = await updateSession(session.session_key, {
        unit_id: unit.id,
        doctor_id: null,
        scheduling_date: windowStart,
        scheduling_time: null,
        step: "date",
    });

    return schedulingReply(
        updated,
        buildChatbotReply({
            action: "show_menu",
            route: "deterministic",
            stage,
            reply: availabilityQuestionForWindow(windowStart),
            options: availabilityQuestionOptions(),
        }),
    );
}

async function askDayPeriod(
    session: SchedulingSessionRow,
    stage: ChatbotStage,
) {
    return schedulingReply(
        session,
        buildChatbotReply({
            action: "show_menu",
            route: "deterministic",
            stage,
            reply: "Você prefere manhã ou tarde?",
            options: [
                { id: "schedule:period:morning", label: "Manhã" },
                { id: "schedule:period:afternoon", label: "Tarde" },
            ],
        }),
    );
}

async function restartAtUnit(
    session: SchedulingSessionRow,
    stage: ChatbotStage,
) {
    const units = await loadUnits();
    const updated = await updateSession(session.session_key, {
        step: "unit",
        unit_id: null,
        doctor_id: null,
        scheduling_date: null,
        scheduling_time: null,
    });
    return schedulingReply(
        updated,
        buildChatbotReply({
            action: "show_menu",
            route: "deterministic",
            stage,
            reply: "Vamos recomeçar a escolha do horário. Em qual unidade você quer ser atendido?",
            options: units.slice(0, 10).map((unit) => ({
                id: `schedule:unit:${unit.id}`,
                label: unitLabel(unit),
            })),
        }),
    );
}

async function loadSession(sessionKey: string) {
    const { data, error } = await supabase
        .from("chatbot_scheduling_sessions")
        .select(
            "session_key, phone, topic_stage, step, unit_id, doctor_id, scheduling_date, scheduling_time, patient_name, created_at, updated_at",
        )
        .eq("session_key", sessionKey)
        .maybeSingle();

    if (error) throw error;
    if (!data) return null;

    const session = data as SchedulingSessionRow;
    const updatedAt = new Date(session.updated_at).getTime();
    if (
        Number.isFinite(updatedAt) &&
        Date.now() - updatedAt > SESSION_MAX_AGE_MS
    ) {
        await resetChatbotSchedulingSession(sessionKey);
        return null;
    }

    return session;
}

async function updateSession(
    sessionKey: string,
    values: Partial<
        Pick<
            SchedulingSessionRow,
            | "phone"
            | "topic_stage"
            | "step"
            | "unit_id"
            | "doctor_id"
            | "scheduling_date"
            | "scheduling_time"
            | "patient_name"
        >
    >,
) {
    const { data, error } = await supabase
        .from("chatbot_scheduling_sessions")
        .update({ ...values, updated_at: new Date().toISOString() })
        .eq("session_key", sessionKey)
        .select(
            "session_key, phone, topic_stage, step, unit_id, doctor_id, scheduling_date, scheduling_time, patient_name, created_at, updated_at",
        )
        .single();

    if (error) throw error;
    return data as SchedulingSessionRow;
}

async function loadUnits(): Promise<UnitOption[]> {
    const { data, error } = await supabase
        .from("units")
        .select("id, name, city, state")
        .eq("active", true)
        .order("name", { ascending: true });

    if (error) throw error;
    return (data ?? []) as UnitOption[];
}

async function loadUnit(unitId: string): Promise<UnitOption | null> {
    const { data, error } = await supabase
        .from("units")
        .select("id, name, city, state")
        .eq("id", unitId)
        .eq("active", true)
        .maybeSingle();

    if (error) throw error;
    return (data as UnitOption | null) ?? null;
}

async function loadDoctors(unitId: string): Promise<DoctorOption[]> {
    const { data, error } = await supabase
        .from("doctor_units")
        .select(
            "unit_id, doctor:doctors!inner(id, name, specialty, active)",
        )
        .eq("unit_id", unitId)
        .eq("active", true)
        .eq("doctor.active", true);

    if (error) throw error;

    return (data ?? [])
        .flatMap((row) => {
            const doctor = Array.isArray(row.doctor)
                ? row.doctor[0]
                : row.doctor;
            if (!doctor) return [];
            return [
                {
                    id: doctor.id,
                    unit_id: row.unit_id,
                    name: doctor.name,
                    specialty: doctor.specialty ?? null,
                } satisfies DoctorOption,
            ];
        })
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

async function loadDoctor(unitId: string, doctorId: string) {
    return (
        (await loadDoctors(unitId)).find((doctor) => doctor.id === doctorId) ??
        null
    );
}

class ReplicatedAgendaUnavailableError extends Error {}

async function loadUnitAvailableSlots(
    unitId: string,
): Promise<UnitAvailabilitySlot[]> {
    const doctors = await loadDoctors(unitId);
    if (doctors.length === 0) return [];

    const result = await listReplicatedClinisysAvailability({
        unitId,
        doctorIds: doctors.map((doctor) => doctor.id),
        dateFrom: todayInBrazil(),
        dateTo: addDays(todayInBrazil(), 180),
        procedureName: PROCEDURE_NAME,
    });

    if (
        result.coveredDoctorIds.length === 0 &&
        result.missingDoctorIds.length > 0
    ) {
        throw new ReplicatedAgendaUnavailableError(
            "A agenda replicada ainda não está disponível para a unidade.",
        );
    }

    const unique = new Map<string, UnitAvailabilitySlot>();
    for (const slot of result.slots) {
        const date = toIsoDate(slot.data);
        const time = normalizeTime(slot.inicio);
        if (!validIsoDate(date) || !time) continue;

        const value = {
            date,
            time,
            doctorId: slot.doctorId,
        } satisfies UnitAvailabilitySlot;
        const key = `${date}|${time}`;
        if (!unique.has(key)) unique.set(key, value);
    }

    return [...unique.values()].sort(
        (left, right) =>
            left.date.localeCompare(right.date) ||
            left.time.localeCompare(right.time),
    );
}

async function loadAvailableSlots(
    unitId: string,
    doctorId: string,
    date: string,
) {
    const doctor = await loadDoctor(unitId, doctorId);
    if (!doctor) return [];

    const result = await listReplicatedClinisysAvailability({
        unitId,
        doctorIds: [doctorId],
        dateFrom: date,
        dateTo: date,
        procedureName: PROCEDURE_NAME,
    });

    if (result.missingDoctorIds.includes(doctorId)) {
        throw new ReplicatedAgendaUnavailableError(
            "A agenda replicada ainda não está disponível para o médico selecionado.",
        );
    }

    const unique = new Map<string, { time: string }>();
    for (const slot of result.slots) {
        if (toIsoDate(slot.data) !== date) continue;
        const time = normalizeTime(slot.inicio);
        if (!time || unique.has(time)) continue;
        unique.set(time, { time });
    }

    return [...unique.values()].sort((a, b) => a.time.localeCompare(b.time));
}

async function liveClinisysSlotStillAvailable(
    unit: UnitOption,
    doctor: DoctorOption,
    date: string,
    time: string,
) {
    try {
        const slots = await listClinisysAvailability({
            unitId: unit.id,
            doctorId: doctor.id,
            unitName: unit.name,
            doctorName: doctor.name,
            procedureName: PROCEDURE_NAME,
            dateFrom: date,
            dateTo: date,
        });
        return slots.some(
            (slot) =>
                toIsoDate(slot.data ?? "") === date &&
                normalizeTime(slot.inicio ?? "") === time,
        );
    } catch (error) {
        console.warn(
            "[chatbot-scheduling] live CliniSYS availability proof failed; using replicated database",
            error,
        );
        return true;
    }
}

async function loadKnownUnitForPhone(phone: string | null) {
    const identity = normalizePhoneIdentity(phone);
    if (!identity) return null;

    const { data, error } = await supabase
        .from("clients")
        .select("unit_id")
        .eq("phone_identity", identity)
        .limit(1)
        .maybeSingle();

    if (error) throw error;
    if (!data?.unit_id) return null;

    return loadUnit(data.unit_id);
}

async function findClientIdByPhone(phone: string | null) {
    const identity = normalizePhoneIdentity(phone);
    if (!identity) return null;

    const { data, error } = await supabase
        .from("clients")
        .select("id")
        .eq("phone_identity", identity)
        .limit(1)
        .maybeSingle();

    if (error) throw error;
    return data?.id ?? null;
}

function selectUnit(message: string, units: UnitOption[]) {
    const id = message.trim().match(/^schedule:unit:([0-9a-f-]{36})$/i)?.[1];
    if (id) return units.find((unit) => unit.id === id) ?? null;

    const wanted = normalizeText(message);
    const exactName = units.find((unit) => normalizeText(unit.name) === wanted);
    if (exactName) return exactName;

    const cityMatches = units.filter(
        (unit) => normalizeText(unit.city ?? "") === wanted,
    );
    return cityMatches.length === 1 ? cityMatches[0] : null;
}

function selectDoctor(message: string, doctors: DoctorOption[]) {
    const id = message.trim().match(/^schedule:doctor:([0-9a-f-]{36})$/i)?.[1];
    if (id) return doctors.find((doctor) => doctor.id === id) ?? null;

    const wanted = normalizeText(message).replace(
        /^(dr|dra|doutor|doutora)\s+/,
        "",
    );
    const matches = doctors.filter((doctor) =>
        normalizeText(doctor.name)
            .replace(/^(dr|dra|doutor|doutora)\s+/, "")
            .includes(wanted),
    );
    return matches.length === 1 ? matches[0] : null;
}

function parseDayPeriod(value: string): DayPeriod | null {
    const normalized = normalizeText(value);
    if (normalized === "schedule:period:morning") return "morning";
    if (normalized === "schedule:period:afternoon") return "afternoon";

    const morning = /\bmanha\b/.test(normalized);
    const afternoon = /\btarde\b/.test(normalized);
    if (morning === afternoon) return null;
    return morning ? "morning" : "afternoon";
}

function isPositiveAvailabilityResponse(value: string) {
    const normalized = normalizeText(value);
    return (
        normalized === "schedule:availability:yes" ||
        /^(sim|tenho|tenho sim|sim tenho|pode ser|consigo|sim consigo|claro|essa semana serve|semana que vem serve)$/.test(
            normalized,
        )
    );
}

async function handleSchedulingFallbackIntent({
    session,
    message,
    stage,
    units,
}: {
    session: SchedulingSessionRow;
    message: string;
    stage: ChatbotStage;
    units?: UnitOption[];
}): Promise<ChatbotSchedulingReply | null> {
    const classified = await classifySchedulingFallbackIntent({
        session,
        message,
        units,
    });

    switch (classified.intent) {
        case "select_unit": {
            const availableUnits = units ?? (await loadUnits());
            const unit = classified.unit_id
                ? availableUnits.find(
                      (candidate) => candidate.id === classified.unit_id,
                  )
                : null;
            return unit
                ? offerAvailabilityWindow(session, stage, unit)
                : null;
        }
        case "accept_window": {
            if (session.step !== "date") return null;
            const updated = await updateSession(session.session_key, {
                step: "doctor",
            });
            return askDayPeriod(updated, stage);
        }
        case "next_window": {
            if (!session.unit_id || !session.scheduling_date) return null;
            const unit = await loadUnit(session.unit_id);
            if (!unit) return restartAtUnit(session, stage);
            return offerAvailabilityWindow(
                session,
                stage,
                unit,
                addDays(endOfWeek(session.scheduling_date), 1),
            );
        }
        case "morning":
        case "afternoon": {
            if (!session.unit_id || !session.scheduling_date) return null;
            const updated =
                session.step === "doctor"
                    ? session
                    : await updateSession(session.session_key, {
                          step: "doctor",
                      });
            return handleDoctorStep(
                updated,
                classified.intent === "morning"
                    ? "schedule:period:morning"
                    : "schedule:period:afternoon",
                stage,
            );
        }
        case "change_time": {
            if (!session.unit_id || !session.scheduling_date) return null;
            const updated = await updateSession(session.session_key, {
                step: "doctor",
                doctor_id: null,
                scheduling_time: null,
            });
            return askDayPeriod(updated, stage);
        }
        case "change_unit":
            return restartAtUnit(session, stage);
        case "cancel":
            await resetChatbotSchedulingSession(session.session_key);
            return {
                ...buildChatbotReply({
                    action: "show_menu",
                    route: "ai",
                    stage,
                    reply:
                        "Tudo bem. O agendamento foi cancelado. Como posso ajudar?",
                    options: [{ id: "common:menu", label: "Voltar ao menu" }],
                    aiUsed: true,
                }),
                scheduling: metadata(session, false),
            };
        case "confirm":
            return session.step === "confirm"
                ? handleConfirmStep(session, "schedule:confirm", stage)
                : null;
        case "question":
            return answerSchedulingSideQuestion(
                session,
                message,
                stage,
            );
        case "repeat":
        case "unknown":
            return null;
    }
}

async function answerSchedulingSideQuestion(
    session: SchedulingSessionRow,
    message: string,
    stage: ChatbotStage,
) {
    const [unit, doctors, slots, approvedSupport] = await Promise.all([
        session.unit_id ? loadUnit(session.unit_id) : null,
        session.unit_id ? loadDoctors(session.unit_id) : [],
        session.unit_id
            ? loadUnitAvailableSlots(session.unit_id).catch((error) => {
                  if (error instanceof ReplicatedAgendaUnavailableError) {
                      return [];
                  }
                  throw error;
              })
            : [],
        routeOutOfHoursChatbot({
            message,
            stage,
        }),
    ]);

    let answer = approvedSupport.reply;

    if (process.env.OPENAI_API_KEY) {
        try {
            schedulingOpenAIClient ??= new OpenAI({
                apiKey: process.env.OPENAI_API_KEY,
            });

            const doctorNames = new Map<string, string>(
                doctors.map(
                    (doctor): [string, string] => [
                        doctor.id,
                        doctor.name,
                    ],
                ),
            );
            const response = await schedulingOpenAIClient.responses.create({
                model: SCHEDULING_INTENT_MODEL,
                store: false,
                reasoning: { effort: "low" },
                instructions: [
                    "Você responde dúvidas livres feitas durante um fluxo de agendamento da Engravida.",
                    "Sempre responda você mesmo; não classifique a pergunta e não altere o estado do agendamento.",
                    "Para perguntas sobre agenda, disponibilidade, dias, horários, médicos ou atendimento da unidade, use somente os dados reais de agenda fornecidos no contexto.",
                    "Nunca invente disponibilidade e nunca escolha um horário pelo cliente.",
                    "Para dúvidas fora da agenda, use a resposta aprovada do chatbot fornecida no contexto quando ela realmente responder à pergunta.",
                    "Se nem a agenda nem a resposta aprovada sustentarem a resposta, diga de forma curta que essa informação precisa ser confirmada com o time.",
                    "Responda em PT-BR, de forma natural, curta e direta.",
                    "Não repita as opções do agendamento; o sistema fará isso depois da sua resposta.",
                ].join("\n"),
                input: [
                    {
                        role: "user",
                        content: JSON.stringify({
                            customer_question: message,
                            scheduling_context: {
                                current_step: session.step,
                                unit: unit
                                    ? {
                                          id: unit.id,
                                          name: unit.name,
                                          city: unit.city,
                                          state: unit.state,
                                      }
                                    : null,
                                selected_week_start: session.scheduling_date,
                                selected_doctor_id: session.doctor_id,
                                selected_time: session.scheduling_time,
                                available_slots: slots.slice(0, 300).map((slot) => ({
                                    date: slot.date,
                                    time: slot.time,
                                    doctor_id: slot.doctorId,
                                    doctor_name:
                                        doctorNames.get(slot.doctorId) ?? null,
                                })),
                            },
                            approved_support_reply: approvedSupport.reply,
                        }),
                    },
                ],
                max_output_tokens: 220,
                text: {
                    format: {
                        type: "json_schema",
                        name: "engravida_scheduling_side_question",
                        strict: true,
                        schema: {
                            type: "object",
                            properties: {
                                answer: { type: "string" },
                            },
                            required: ["answer"],
                            additionalProperties: false,
                        },
                    },
                },
            });

            const parsed = schedulingSideQuestionSchema.safeParse(
                JSON.parse(response.output_text || "{}"),
            );
            if (parsed.success) {
                answer = parsed.data.answer;
            }
        } catch (error) {
            console.error(
                "[chatbot-scheduling] side question answer failed",
                error,
            );
        }
    }

    return resumeSchedulingAfterQuestion(session, stage, answer);
}

async function resumeSchedulingAfterQuestion(
    session: SchedulingSessionRow,
    stage: ChatbotStage,
    answer: string,
): Promise<ChatbotSchedulingReply> {
    if (session.step === "unit") {
        const units = await loadUnits();
        return schedulingReply(
            session,
            buildChatbotReply({
                action: "show_menu",
                route: "ai",
                stage,
                reply: `${answer}\n\nPara continuar, em qual unidade você quer ser atendido?`,
                options: units.slice(0, 10).map((unit) => ({
                    id: `schedule:unit:${unit.id}`,
                    label: unitLabel(unit),
                })),
                aiUsed: true,
            }),
        );
    }

    if (session.step === "date" && session.scheduling_date) {
        return schedulingReply(
            session,
            buildChatbotReply({
                action: "show_menu",
                route: "ai",
                stage,
                reply: `${answer}\n\n${availabilityQuestionForWindow(session.scheduling_date)}`,
                options: availabilityQuestionOptions(),
                aiUsed: true,
            }),
        );
    }

    if (session.step === "doctor") {
        return schedulingReply(
            session,
            buildChatbotReply({
                action: "show_menu",
                route: "ai",
                stage,
                reply: `${answer}\n\nPara continuar, você prefere manhã ou tarde?`,
                options: [
                    { id: "schedule:period:morning", label: "Manhã" },
                    { id: "schedule:period:afternoon", label: "Tarde" },
                ],
                aiUsed: true,
            }),
        );
    }

    if (
        session.step === "time" &&
        session.unit_id &&
        session.scheduling_date
    ) {
        const windowEnd = endOfWeek(session.scheduling_date);
        const slots = (await loadUnitAvailableSlots(session.unit_id)).filter(
            (slot) =>
                slot.date >= session.scheduling_date &&
                slot.date <= windowEnd,
        );

        return schedulingReply(
            session,
            buildChatbotReply({
                action: "show_menu",
                route: "ai",
                stage,
                reply: `${answer}\n\nPara continuar, escolha um dos horários disponíveis:`,
                options: slots.slice(0, 10).map((slot) => ({
                    id: slotOptionId(slot),
                    label: slotLabel(slot),
                })),
                aiUsed: true,
            }),
        );
    }

    if (session.step === "name") {
        return schedulingReply(
            session,
            buildChatbotReply({
                action: "reply",
                route: "ai",
                stage,
                reply: `${answer}\n\nPara continuar, qual é o nome completo da pessoa que fará a consulta?`,
                options: [
                    {
                        id: "schedule:cancel",
                        label: "Cancelar agendamento",
                    },
                ],
                aiUsed: true,
            }),
        );
    }

    if (session.step === "confirm") {
        const [unit, doctor] = await Promise.all([
            session.unit_id ? loadUnit(session.unit_id) : null,
            session.unit_id && session.doctor_id
                ? loadDoctor(session.unit_id, session.doctor_id)
                : null,
        ]);

        return schedulingReply(
            session,
            buildChatbotReply({
                action: "show_menu",
                route: "ai",
                stage,
                reply: [
                    answer,
                    "",
                    "Para continuar, confirme os dados do agendamento:",
                    `Paciente: ${session.patient_name ?? "—"}`,
                    `Unidade: ${unit?.name ?? "—"}`,
                    `Médico: ${doctor?.name ?? "—"}`,
                    `Data: ${session.scheduling_date ? formatDate(session.scheduling_date) : "—"}`,
                    `Horário: ${session.scheduling_time ?? "—"}`,
                ].join("\n"),
                options: [
                    {
                        id: "schedule:confirm",
                        label: "Confirmar agendamento",
                    },
                    { id: "schedule:cancel", label: "Cancelar" },
                ],
                aiUsed: true,
            }),
        );
    }

    return schedulingReply(
        session,
        buildChatbotReply({
            action: "reply",
            route: "ai",
            stage,
            reply: answer,
            options: [],
            aiUsed: true,
        }),
    );
}

async function classifySchedulingFallbackIntent({
    session,
    message,
    units,
}: {
    session: SchedulingSessionRow;
    message: string;
    units?: UnitOption[];
}): Promise<{
    intent: SchedulingFallbackIntent;
    unit_id: string | null;
}> {
    if (!process.env.OPENAI_API_KEY) {
        return { intent: "unknown", unit_id: null };
    }

    try {
        schedulingOpenAIClient ??= new OpenAI({
            apiKey: process.env.OPENAI_API_KEY,
        });

        const response = await schedulingOpenAIClient.responses.create({
            model: SCHEDULING_INTENT_MODEL,
            store: false,
            reasoning: { effort: "low" },
            instructions: [
                "Você é um classificador de intenção para o fluxo de agendamento da Engravida.",
                "Sua única função é entender o que o cliente quer fazer agora. Nunca escolha, recomende ou invente um horário.",
                "Entradas válidas que já correspondem diretamente ao passo atual são tratadas fora de você; você recebe somente mensagens que não foram entendidas deterministicamente.",
                "Use select_unit somente no passo unit e somente quando a mensagem identificar claramente uma unidade da lista fornecida; copie exatamente o unit_id correspondente.",
                "Use accept_window quando o cliente aceitar a semana/período de datas oferecido.",
                "Use next_window quando pedir outra semana, outra data, mais opções de dias ou horários mais adiante.",
                "Use morning ou afternoon quando quiser trocar/escolher o período do dia.",
                "Use change_time quando quiser voltar à escolha de horário/período sem necessariamente mudar de semana.",
                "Use change_unit quando quiser trocar de unidade.",
                "Use cancel quando quiser cancelar/desistir do agendamento.",
                "Use confirm somente no passo confirm quando estiver confirmando os dados.",
                "Use question quando estiver fazendo uma pergunta que não seja apenas uma instrução de navegação do agendamento.",
                "Use repeat quando quiser ver novamente as opções atuais ou quando mencionar um horário específico no passo time sem clicar/selecionar uma opção válida. Você nunca pode selecionar esse horário pelo cliente.",
                "Use unknown quando não houver intenção segura.",
                "unit_id deve ser null para qualquer intenção diferente de select_unit.",
            ].join("\n"),
            input: [
                {
                    role: "user",
                    content: JSON.stringify({
                        current_step: session.step,
                        customer_message: message,
                        current_context: {
                            unit_id: session.unit_id,
                            week_start: session.scheduling_date,
                            selected_time: session.scheduling_time,
                            patient_name: session.patient_name,
                        },
                        available_units:
                            session.step === "unit"
                                ? (units ?? []).map((unit) => ({
                                      id: unit.id,
                                      name: unit.name,
                                      city: unit.city,
                                      state: unit.state,
                                  }))
                                : [],
                    }),
                },
            ],
            max_output_tokens: 120,
            text: {
                format: {
                    type: "json_schema",
                    name: "engravida_scheduling_intent",
                    strict: true,
                    schema: {
                        type: "object",
                        properties: {
                            intent: {
                                type: "string",
                                enum: [...SCHEDULING_FALLBACK_INTENTS],
                            },
                            unit_id: {
                                type: ["string", "null"],
                            },
                        },
                        required: ["intent", "unit_id"],
                        additionalProperties: false,
                    },
                },
            },
        });

        const parsed = schedulingFallbackSchema.safeParse(
            JSON.parse(response.output_text || "{}"),
        );
        if (!parsed.success) {
            return { intent: "unknown", unit_id: null };
        }

        if (
            parsed.data.intent !== "select_unit" &&
            parsed.data.unit_id !== null
        ) {
            return { intent: "unknown", unit_id: null };
        }

        return {
            intent: parsed.data.intent,
            unit_id: parsed.data.unit_id ?? null,
        };
    } catch (error) {
        console.error(
            "[chatbot-scheduling] intent classification failed",
            error,
        );
        return { intent: "unknown", unit_id: null };
    }
}

function availabilityQuestionOptions() {
    return [
        { id: "schedule:availability:yes", label: "Sim" },
        { id: "schedule:availability:no", label: "Não" },
    ];
}

function availabilityQuestionForWindow(windowStart: string) {
    const today = todayInBrazil();
    const thisWeekEnd = endOfWeek(today);
    const nextWeekStart = addDays(thisWeekEnd, 1);

    if (windowStart >= today && windowStart <= thisWeekEnd) {
        return "Você tem disponibilidade para esta semana?";
    }
    if (windowStart === nextWeekStart) {
        return "Você tem disponibilidade para semana que vem?";
    }
    return `Encontrei horários na semana de ${formatDate(windowStart)}. Você tem disponibilidade nessa semana?`;
}

function slotOptionId(slot: UnitAvailabilitySlot) {
    return `schedule:slot:${slot.doctorId}:${slot.date}:${slot.time.replace(":", "")}`;
}

function parseSlotOption(value: string): UnitAvailabilitySlot | null {
    const match = /^schedule:slot:([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2}):(\d{2})(\d{2})$/i.exec(
        value.trim(),
    );
    if (!match) return null;

    const time = `${match[3]}:${match[4]}`;
    return validIsoDate(match[2]) && normalizeTime(time)
        ? {
              doctorId: match[1],
              date: match[2],
              time,
          }
        : null;
}

function slotLabel(slot: UnitAvailabilitySlot) {
    const date = new Date(`${slot.date}T12:00:00Z`);
    const weekday = new Intl.DateTimeFormat("pt-BR", {
        weekday: "short",
        timeZone: "UTC",
    })
        .format(date)
        .replace(".", "");
    return `${weekday.charAt(0).toUpperCase() + weekday.slice(1)} ${formatDate(slot.date)} às ${slot.time}`;
}

function isSlotInPeriod(time: string, period: DayPeriod) {
    const hour = Number(time.slice(0, 2));
    return period === "morning" ? hour < 12 : hour >= 12;
}

function startOfWeek(value: string) {
    const date = new Date(`${value}T12:00:00Z`);
    const day = date.getUTCDay();
    const daysSinceMonday = day === 0 ? 6 : day - 1;
    date.setUTCDate(date.getUTCDate() - daysSinceMonday);
    return date.toISOString().slice(0, 10);
}

function endOfWeek(value: string) {
    return addDays(startOfWeek(value), 6);
}

function parseRequestedDate(value: string) {
    const normalized = normalizeText(value);
    if (normalized === "hoje") return todayInBrazil();
    if (normalized === "amanha") return addDays(todayInBrazil(), 1);

    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (iso && validIsoDate(iso[0])) return withinSchedulingWindow(iso[0]);

    const brazil = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(
        value.trim(),
    );
    if (!brazil) return null;

    let year = brazil[3] ? Number(brazil[3]) : Number(todayInBrazil().slice(0, 4));
    const month = Number(brazil[2]);
    const day = Number(brazil[1]);
    let candidate = isoDate(year, month, day);
    if (!candidate) return null;

    if (!brazil[3] && candidate < todayInBrazil()) {
        year += 1;
        candidate = isoDate(year, month, day);
    }

    return candidate ? withinSchedulingWindow(candidate) : null;
}

function withinSchedulingWindow(value: string) {
    const today = todayInBrazil();
    const max = addDays(today, 180);
    return value >= today && value <= max ? value : null;
}

function parseRequestedTime(value: string) {
    const option = /^schedule:time:(\d{2}:\d{2})$/i.exec(value.trim());
    if (option) return option[1];
    return normalizeTime(value);
}

function normalizeTime(value: string) {
    const match = /(?:^|\s)(\d{1,2}):(\d{2})(?:\s|$)/.exec(value.trim());
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) return null;
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function unitLabel(unit: UnitOption) {
    if (unit.city && normalizeText(unit.city) !== normalizeText(unit.name)) {
        return `${unit.name} — ${unit.city}`;
    }
    return unit.name;
}

function schedulingReply(
    session: SchedulingSessionRow,
    response: OutOfHoursChatbotReply,
    blocked = false,
): ChatbotSchedulingReply {
    return {
        ...response,
        scheduling: metadata(session, true, blocked),
    };
}

function metadata(
    session: SchedulingSessionRow,
    active: boolean,
    blocked = session.step === "blocked",
): ChatbotSchedulingMetadata {
    return {
        active,
        step: session.step,
        creation_enabled: CHATBOT_APPOINTMENT_CREATION_ENABLED,
        creation_blocked: blocked,
        unit_id: session.unit_id,
        doctor_id: session.doctor_id,
        scheduling_date: session.scheduling_date,
        scheduling_time: session.scheduling_time,
        patient_name: session.patient_name,
    };
}

function isConfirmRequest(value: string) {
    return (
        value === "schedule:confirm" ||
        /^(sim|confirmar|confirmo|pode confirmar|confirmar agendamento)$/.test(
            value,
        )
    );
}

function isCancelRequest(value: string) {
    return (
        value === "schedule:cancel" ||
        value === "common:menu" ||
        value === "menu"
    );
}

function normalizeText(value: string) {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase("pt-BR")
        .replace(/[^a-z0-9:]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function todayInBrazil() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Sao_Paulo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date());
}

function addDays(value: string, days: number) {
    const date = new Date(`${value}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

function isoDate(year: number, month: number, day: number) {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        return null;
    }
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function validIsoDate(value: string) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return Boolean(
        match &&
            isoDate(Number(match[1]), Number(match[2]), Number(match[3])) ===
                value,
    );
}

function formatDate(value: string) {
    const [year, month, day] = value.split("-");
    return year && month && day ? `${day}/${month}/${year}` : value;
}

function toIsoDate(value: string) {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
    return match ? `${match[3]}-${match[2]}-${match[1]}` : value;
}

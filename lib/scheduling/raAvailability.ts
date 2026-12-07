import type { AgendaFreeSlot } from "@/lib/scheduling/operationalAgenda";
import type { SchedulingDoctorOption, SchedulingUnitOption } from "@/types/scheduling";

export type RaRule = {
    duration: number;
    days: Partial<Record<number, string[]>>;
    quotas?: Partial<Record<number, { morning?: number; afternoon?: number }>>;
};

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const times = (from: string, last: string, step: number) => {
    const values: string[] = [];
    for (let time = minutes(from); time <= minutes(last); time += step) {
        values.push(String(Math.floor(time / 60)).padStart(2, "0") + ":" + String(time % 60).padStart(2, "0"));
    }
    return values;
};
export type FirstEvaluationOpenings = Record<string, Array<{ startsAt: string; endsAt: string }>>;
export type RaRules = Record<string, Record<string, RaRule>>;
export const normalizeRaName = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ").replace(/^dr(?:a)?\.?\s+/, "");

// These are permitted consultation START times, not full CliniSYS opening hours.
// Quinzenal and "conforme escala" dates remain governed by actual CliniSYS availability.
export function raQuotaKey(doctorId: string, date: string, startMinutes: number) {
    return doctorId + "|" + date + "|" + (startMinutes < 720 ? "morning" : "afternoon");
}

const raClockFormatters = {
    "America/Manaus": new Intl.DateTimeFormat("en-GB", { timeZone: "America/Manaus", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    "America/Sao_Paulo": new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
};

export function filterRaFreeSlots(
    rules: RaRules,
    slots: AgendaFreeSlot[],
    units: Pick<SchedulingUnitOption, "id" | "name">[],
    doctors: Pick<SchedulingDoctorOption, "id" | "unit_id" | "name">[],
    firstEvaluations: Record<string, number> = {},
    limitQuotas = false,
    isAvailable?: (slot: AgendaFreeSlot, explicitOpening?: boolean) => boolean,
    datedPeriods: FirstEvaluationOpenings = {},
    explicitOpenings: FirstEvaluationOpenings = {},
    skipRegularSunday = false,
): AgendaFreeSlot[] {
    const unitsById = new Map(units.map(unit => [unit.id, unit]));
    const doctorsById = new Map(doctors.map(doctor => [doctor.unit_id + ":" + doctor.id, doctor]));
    const grouped = new Map<string, AgendaFreeSlot[]>();
    for (const slot of slots) {
        const key = slot.unitId + ":" + slot.doctorId + ":" + slot.date;
        grouped.set(key, [...(grouped.get(key) ?? []), slot]);
    }

    const eligible: AgendaFreeSlot[] = [];
    const selectedByQuota = new Map<string, number>();
    for (const group of grouped.values()) {
        const first = group[0];
        const unit = unitsById.get(first.unitId);
        const doctor = doctorsById.get(first.unitId + ":" + first.doctorId);
        if (!unit || !doctor) continue;
        const raRule = rules[normalizeRaName(unit.name)]?.[normalizeRaName(doctor.name)];
        const openings = explicitOpenings[first.unitId + ":" + first.doctorId + ":" + first.date] ?? [];
        if (!raRule && !openings.length) continue;
        const duration = raRule?.duration ?? 45;
        const day = new Date(first.date + "T12:00:00Z").getUTCDay();
        const special = datedPeriods[first.unitId + ":" + first.doctorId + ":" + first.date];
        const allowedStarts = raRule && !(skipRegularSunday && day === 0) ? (raRule.days[day] ?? (special ?? []).flatMap(period =>
            times(period.startsAt, period.endsAt, duration).filter(clock => minutes(clock) + duration <= minutes(period.endsAt)))) : [];
        if (!allowedStarts.length && !openings.length) continue;

        // CliniSYS may publish 15-minute capacity for a 45-minute evaluation.
        // Only expose starts backed by an uninterrupted interval of the full duration.
        const intervals = group.map(slot => ({ start: Date.parse(slot.startsAt), end: Date.parse(slot.endsAt) }))
            .filter(interval => Number.isFinite(interval.start) && Number.isFinite(interval.end))
            .sort((a, b) => a.start - b.start);
        const contiguous: Array<{ start: number; end: number }> = [];
        for (const interval of intervals) {
            const last = contiguous.at(-1);
            if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end);
            else contiguous.push({ ...interval });
        }
        if (!contiguous.length) continue;

        const zone = normalizeRaName(unit.name) === "manaus" ? "America/Manaus" : "America/Sao_Paulo";
        const anchor = new Date(first.startsAt);
        const anchorClock = raClockFormatters[zone].format(anchor);
        const anchorMinutes = minutes(anchorClock);
        const anchorEpoch = anchor.getTime();
        const dayCandidates: AgendaFreeSlot[] = [];
        for (const clock of allowedStarts) {
            const startMinutes = minutes(clock);
            const quota = raRule?.quotas?.[day]?.[startMinutes < 720 ? "morning" : "afternoon"];
            const quotaKey = raQuotaKey(first.doctorId, first.date, startMinutes);
            if (quota !== undefined && (firstEvaluations[quotaKey] ?? 0) + (limitQuotas ? selectedByQuota.get(quotaKey) ?? 0 : 0) >= quota) continue;
            const startsAt = anchorEpoch + (startMinutes - anchorMinutes) * 60_000;
            const endsAt = startsAt + duration * 60_000;
            if (!contiguous.some(interval => interval.start <= startsAt && interval.end >= endsAt)) continue;
            const candidate = { ...first, id: first.unitId + ":" + first.doctorId + ":" + startsAt, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), durationMinutes: duration };
            if (isAvailable && !isAvailable(candidate)) continue;
            if (limitQuotas && quota !== undefined) selectedByQuota.set(quotaKey, (selectedByQuota.get(quotaKey) ?? 0) + 1);
            dayCandidates.push(candidate);
        }
        // One-off openings add capacity beyond the recurring rule and its quotas,
        // but never manufacture physical availability or overlap another offered slot.
        const openingStarts = new Set<number>();
        if (openings.length) {
            for (const slot of group) openingStarts.add(Date.parse(slot.startsAt));
            // Use the opening's own 15-minute grid as well as source starts.
            // A start need not coincide with a packed physical slot boundary.
            for (const period of openings) {
                const from = minutes(period.startsAt), to = minutes(period.endsAt);
                for (const interval of contiguous) {
                    const freeFrom = anchorMinutes + (interval.start - anchorEpoch) / 60_000;
                    const freeTo = anchorMinutes + (interval.end - anchorEpoch) / 60_000;
                    const start = from + Math.max(0, Math.ceil((freeFrom - from) / 15)) * 15;
                    for (let clock = start; clock + duration <= Math.min(to, freeTo); clock += 15) {
                        openingStarts.add(anchorEpoch + (clock - anchorMinutes) * 60_000);
                    }
                }
            }
        }
        for (const startsAt of [...openingStarts].sort((a, b) => a - b)) {
            const startMinutes = anchorMinutes + (startsAt - anchorEpoch) / 60_000;
            const endsAt = startsAt + duration * 60_000;
            if (!openings.some(period => startMinutes >= minutes(period.startsAt) && startMinutes + duration <= minutes(period.endsAt))) continue;
            if (!contiguous.some(interval => interval.start <= startsAt && interval.end >= endsAt)) continue;
            if (dayCandidates.some(slot => Date.parse(slot.startsAt) < endsAt && Date.parse(slot.endsAt) > startsAt)) continue;
            const candidate = { ...first, id: first.unitId + ":" + first.doctorId + ":" + startsAt, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), durationMinutes: duration };
            if (isAvailable && !isAvailable(candidate, true)) continue;
            dayCandidates.push(candidate);
        }
        eligible.push(...dayCandidates);
    }
    return eligible.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.doctorName.localeCompare(b.doctorName));
}

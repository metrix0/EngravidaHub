// app/agendamentos/page.tsx
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    CalendarCheck,
    ChartNoAxesCombined,
    ChevronLeft,
    ChevronRight,
    Clock3,
    MapPin,
    Info,
    RefreshCw,
    Stethoscope,
} from "lucide-react";

import {
    AdvancedFilterButton,
    SidePanel,
    Skeleton,
} from "@/components";
import { useCurrentUser } from "@/components/auth/CurrentUserProvider";
import { useAssistantPageContext } from "@/lib/ai/assistantPageContext";
import FilterButton from "@/components/ui/FilterButton";
import SingleFilterButton from "@/components/ui/SingleFilterButton";
import { SearchFilter } from "@/components/ui/SearchFilter";
import InfoTooltip from "@/components/ui/InfoTooltip";
import { Modal } from "@/components/ui/Modal";
import { DropdownSelect } from "@/components/ui/DropdownSelect";
import SchedulingPanel from "@/components/inbox/SchedulingPanel";
import AppointmentDetailsPanel from "@/components/scheduling/AppointmentDetailsPanel";
import VacancyRecoveryPanel from "@/components/scheduling/VacancyRecoveryPanel";
import { matchesRecoveredSlot, type RecoveryVacancy } from "@/lib/scheduling/slotRecovery";
import type { RecoveryCandidate } from "@/lib/scheduling/slotRecoveryServer";
import AgendaIndicators, { AGENDA_NOTE_COLOR, AgendaLegend } from "@/components/scheduling/AgendaIndicators";
import { DetailsSidePanel } from "@/components/ui/DetailsSidePanel";
import type { AgendaFreeSlot, OperationalAgendaReport } from "@/lib/scheduling/operationalAgenda";
import { filterRaFreeSlots, type RaRules, type FirstEvaluationOpenings } from "@/lib/scheduling/raAvailability";
import WeekCalendar, {
    formatLocalDateKey,
} from "@/components/scheduling/WeekCalendar";
import type {
    AppointmentDayNote,
    AppointmentStatus,
    CalendarAppointment,
    CalendarAppointmentSummary,
    SchedulingDoctorOption,
    SchedulingUnitOption,
} from "@/types/scheduling";

const STATUS_OPTIONS = [
    { label: "Agendado", value: "scheduled" },
    { label: "Confirmado", value: "confirmed" },
    { label: "Concluído", value: "completed" },
    { label: "Cancelado", value: "cancelled" },
    { label: "Não compareceu", value: "no_show" },
];

const FORMAT_OPTIONS = [
    { label: "Individual", value: "congelamento" },
    { label: "Casal", value: "casal" },
];

type RecoveryDetail = { filled: boolean; candidates: RecoveryCandidate[] };
type DayNoteDraft = { text: string; blocksFirstEvaluation: boolean; opensFirstEvaluation: boolean; unitId: string; doctorIds: string[]; blockStartTime: string | null; blockEndTime: string | null };

export default function AppointmentsPage() {
    const { currentUser } = useCurrentUser();
    const lockedUnitId = currentUser?.permission?.unit_lock?.id ?? null;

    const [monthView, setMonthView] = useState(false);
    const [weekStart, setWeekStart] = useState(() => startOfWeekSunday(new Date()));
    const [units, setUnits] = useState<SchedulingUnitOption[]>([]);
    const [doctors, setDoctors] = useState<SchedulingDoctorOption[]>([]);
    const [appointments, setAppointments] = useState<CalendarAppointmentSummary[]>([]);
    const [notes, setNotes] = useState<AppointmentDayNote[]>([]);
    const [noteDialog, setNoteDialog] = useState<{ dateKey: string; note?: AppointmentDayNote } | null>(null);
    const [noteSaving, setNoteSaving] = useState(false);
    const [noteError, setNoteError] = useState<string | null>(null);
    const [selectedAppointmentId, setSelectedAppointmentId] =
        useState<string | null>(null);
    const [appointmentDetail, setAppointmentDetail] = useState<{ id: string; appointment: CalendarAppointment | null; error: string | null } | null>(null);
    const [schedulingPanelOpen, setSchedulingPanelOpen] = useState(false);
    const [freeOnly, setFreeOnly] = useState(false);
    const [recoveryVacancies, setRecoveryVacancies] = useState<RecoveryVacancy[]>([]);
    const [recoverySelection, setRecoverySelection] = useState<{ slot: AgendaFreeSlot; vacancyId: number } | null>(null);
    const [recoveryRefresh, setRecoveryRefresh] = useState(0);
    const [prefetchedRecovery, setPrefetchedRecovery] = useState<Record<number, RecoveryDetail>>({});
    const recoveryCache = useRef(new Map<number, RecoveryDetail>());
    const recoveryRequests = useRef(new Map<number, Promise<void>>());
    const recoveryFailures = useRef(new Map<number, number>());
    const [metricsOpen, setMetricsOpen] = useState(false);
    const [initialSlot, setInitialSlot] = useState<AgendaFreeSlot | null>(null);
    const [agendaReport, setAgendaReport] = useState<(OperationalAgendaReport & { missingDoctors?: Array<{ doctorName: string }>; raFirstEvaluationCounts?: Record<string, number>; raRules?: RaRules; firstEvaluationOpenings?: FirstEvaluationOpenings }) | null>(null);
    const [loadingReport, setLoadingReport] = useState(true);
    const [reportError, setReportError] = useState<string | null>(null);
    const [fullMetricsReport, setFullMetricsReport] = useState<OperationalAgendaReport | null>(null);
    const [loadingFullMetrics, setLoadingFullMetrics] = useState(false);
    const [fullMetricsError, setFullMetricsError] = useState<string | null>(null);

    const [unitValues, setUnitValues] = useState<string[]>(() =>
        lockedUnitId ? [lockedUnitId] : [],
    );
    const [doctorValues, setDoctorValues] = useState<string[]>([]);
    const [statusValues, setStatusValues] = useState<string[]>([]);
    const [formatValues, setFormatValues] = useState<string[]>([]);
    const [raFilterValues, setRaFilterValues] = useState<string[]>([]);
    const [search, setSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");

    const [loadingOptions, setLoadingOptions] = useState(true);
    const [loadingCalendar, setLoadingCalendar] = useState(true);
    const [refreshingCalendar, setRefreshingCalendar] = useState(false);
    const [loadedCalendarScope, setLoadedCalendarScope] = useState<{ query: string; revision: number } | null>(null);
    const [loadingNotes, setLoadingNotes] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);

    const weekDays = useMemo(
        () => {
            if (!monthView) return Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
            const first = new Date(weekStart.getFullYear(), weekStart.getMonth(), 1);
            const last = new Date(weekStart.getFullYear(), weekStart.getMonth() + 1, 0);
            const start = startOfWeekSunday(first);
            const count = Math.ceil((first.getDay() + last.getDate()) / 7) * 7;
            return Array.from({ length: count }, (_, index) => addDays(start, index));
        },
        [weekStart, monthView],
    );
    const rangeStart = formatLocalDateKey(weekDays[0]);
    const rangeEnd = formatLocalDateKey(addDays(weekDays[weekDays.length - 1], 1));
    const monthStart = formatLocalDateKey(new Date(weekStart.getFullYear(), weekStart.getMonth(), 1));
    const monthEnd = formatLocalDateKey(new Date(weekStart.getFullYear(), weekStart.getMonth() + 1, 1));
    const metricsStart = monthView ? monthStart : rangeStart;
    const metricsEnd = monthView ? monthEnd : rangeEnd;
    const metricsReport = fullMetricsReport?.start === metricsStart && fullMetricsReport.end === metricsEnd ? fullMetricsReport : null;
    const metricsError = fullMetricsError ?? (!metricsReport ? reportError : null);
    const metricsLoading = metricsOpen && (loadingFullMetrics || (!metricsReport && !metricsError));

    const visibleDoctors = useMemo(() => {
        const filtered = unitValues.length === 0
            ? doctors
            : doctors.filter((doctor) => unitValues.includes(doctor.unit_id));

        return Array.from(
            new Map(filtered.map((doctor) => [doctor.id, doctor])).values(),
        );
    }, [doctors, unitValues]);

    const calendarParams = new URLSearchParams({ start: rangeStart, end: rangeEnd, calendar: "1" });
    unitValues.forEach(value => calendarParams.append("unit_ids", value));
    doctorValues.forEach(value => calendarParams.append("doctor_ids", value));
    statusValues.forEach(value => calendarParams.append("statuses", value));
    formatValues.forEach(value => calendarParams.append("formats", value));
    if (debouncedSearch.trim()) calendarParams.set("search", debouncedSearch.trim());
    const calendarQuery = calendarParams.toString();
    const calendarScopeMatches = loadedCalendarScope?.query === calendarQuery;
    const calendarDataCurrent = calendarScopeMatches && loadedCalendarScope?.revision === reloadKey;


    const selectedSummary = useMemo(
        () =>
            (calendarScopeMatches ? appointments : []).find(
                (appointment) => appointment.id === selectedAppointmentId,
            ) ?? null,
        [appointments, selectedAppointmentId, calendarScopeMatches],
    );
    const selectedAppointment = selectedSummary && appointmentDetail?.id === selectedAppointmentId ? appointmentDetail.appointment : null;
    const detailLoading = Boolean(selectedSummary && appointmentDetail?.id !== selectedAppointmentId);
    const detailError = selectedSummary && appointmentDetail?.id === selectedAppointmentId ? appointmentDetail.error : null;

    function selectAppointment(id: string | null) {
        if (id === selectedAppointmentId) return;
        setAppointmentDetail(null);
        setSelectedAppointmentId(id);
    }

    const visibleNotes = useMemo(
        () =>
            notes.filter((note) => {
                const unitMatches =
                    !note.unit_id ||
                    unitValues.length === 0 ||
                    unitValues.includes(note.unit_id);
                const doctorMatches =
                    !note.doctor_id ||
                    doctorValues.length === 0 ||
                    doctorValues.includes(note.doctor_id);
                return unitMatches && doctorMatches;
            }),
        [notes, unitValues, doctorValues],
    );

    const raFreeSlots = useMemo(() =>
        raFilterValues.includes("enabled")
            ? filterRaFreeSlots(agendaReport?.raRules ?? {}, agendaReport?.slots ?? [], units, doctors, agendaReport?.raFirstEvaluationCounts, false, undefined, {}, agendaReport?.firstEvaluationOpenings)
            : agendaReport?.slots ?? [],
        [raFilterValues, agendaReport, units, doctors],
    );

    const advancedFilterSections = useMemo(
        () => [
            {
                id: "status",
                title: "Status",
                options: STATUS_OPTIONS,
                values: statusValues,
                onChange: setStatusValues,
            },
            {
                id: "format",
                title: "Formato",
                options: FORMAT_OPTIONS,
                values: formatValues,
                onChange: setFormatValues,
            },
            {
                id: "ra",
                title: "Atendimento RA",
                options: [{ label: "Horários permitidos RA", value: "enabled" }],
                values: raFilterValues,
                onChange: setRaFilterValues,
                multi: false,
            },
        ],
        [statusValues, formatValues, raFilterValues],
    );

    useEffect(() => {
        if (lockedUnitId) setUnitValues(current => current.length === 1 && current[0] === lockedUnitId ? current : [lockedUnitId]);
    }, [lockedUnitId]);

    useEffect(() => {
        const timer = window.setTimeout(() => setDebouncedSearch(search), 250);
        return () => window.clearTimeout(timer);
    }, [search]);

    useEffect(() => {
        if (!selectedAppointmentId) return;
        const controller = new AbortController();
        void (async () => {
            try {
                const response = await fetch(`/api/scheduling/appointments/${selectedAppointmentId}`, { cache: "no-store", signal: controller.signal });
                const json = await response.json();
                if (!response.ok) throw new Error(json.error ?? "Não foi possível carregar o agendamento.");
                if (!controller.signal.aborted) setAppointmentDetail({ id: selectedAppointmentId, appointment: json.appointment, error: null });
            } catch (error) {
                if (!controller.signal.aborted) setAppointmentDetail({ id: selectedAppointmentId, appointment: null, error: error instanceof Error ? error.message : "Não foi possível carregar o agendamento." });
            }
        })();
        return () => controller.abort();
    }, [selectedAppointmentId, reloadKey]);

    useEffect(() => {
        let active = true;

        async function loadOptions() {
            setLoadingOptions(true);
            try {
                const response = await fetch("/api/scheduling/options", {
                    cache: "no-store",
                });
                const json = await response.json();
                if (!response.ok) {
                    throw new Error(
                        json?.error ?? "Não foi possível carregar os filtros.",
                    );
                }
                if (!active) return;
                setUnits(json.units ?? []);
                setDoctors(json.doctors ?? []);
                setRaFilterValues(json.isRaQueue ? ["enabled"] : []);
            } catch (loadError) {
                if (!active) return;
                setError(
                    loadError instanceof Error
                        ? loadError.message
                        : "Não foi possível carregar os filtros.",
                );
            } finally {
                if (active) setLoadingOptions(false);
            }
        }

        const timer = window.setTimeout(() => void loadOptions(), 0);
        return () => {
            window.clearTimeout(timer);
            active = false;
        };
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            if (freeOnly || (loadedCalendarScope?.query === calendarQuery && loadedCalendarScope.revision === reloadKey)) {
                setLoadingCalendar(false);
                setRefreshingCalendar(false);
                return;
            }
            setLoadingCalendar(loadedCalendarScope?.query !== calendarQuery);
            setRefreshingCalendar(true);
            setError(null);
            void (async () => {
                try {
                    const response = await fetch(`/api/scheduling/appointments?${calendarQuery}`, { cache: "no-store", signal: controller.signal });
                    const json = await response.json();
                    if (!response.ok) throw new Error(json.error ?? "Não foi possível carregar os agendamentos.");
                    if (controller.signal.aborted) return;
                    setLoadedCalendarScope({ query: calendarQuery, revision: reloadKey });
                    setAppointments(json.appointments ?? []);
                } catch (loadError) {
                    if (!controller.signal.aborted) setError(loadError instanceof Error ? loadError.message : "Não foi possível carregar os agendamentos.");
                } finally {
                    if (!controller.signal.aborted) { setLoadingCalendar(false); setRefreshingCalendar(false); }
                }
            })();
        }, 0);
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [calendarQuery, freeOnly, reloadKey, loadedCalendarScope]);

    useEffect(() => {
        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            setLoadingNotes(true);
            setError(null);
            void (async () => {
                try {
                    const response = await fetch(`/api/scheduling/day-notes?start=${rangeStart}&end=${rangeEnd}`, { cache: "no-store", signal: controller.signal });
                    const json = await response.json();
                    if (!response.ok) throw new Error(json.error ?? "Não foi possível carregar as notas.");
                    if (!controller.signal.aborted) setNotes(json.notes ?? []);
                } catch (loadError) {
                    if (!controller.signal.aborted) setError(loadError instanceof Error ? loadError.message : "Não foi possível carregar as notas.");
                } finally {
                    if (!controller.signal.aborted) setLoadingNotes(false);
                }
            })();
        }, 0);
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [rangeStart, rangeEnd, reloadKey]);

    useEffect(() => {
        const controller = new AbortController();
        const params = new URLSearchParams({ start: rangeStart, end: rangeEnd, calendar_only: "1" });
        unitValues.forEach(id => params.append("unit_ids", id));
        doctorValues.forEach(id => params.append("doctor_ids", id));
        setLoadingReport(true); setReportError(null);
        const timer = window.setTimeout(() => { void (async () => {
            try {
                const response = await fetch(`/api/scheduling/reports?${params}`, { cache: "no-store", signal: controller.signal });
                const json = await response.json();
                if (!response.ok) throw new Error(json.error ?? "Não foi possível carregar os indicadores e horários livres.");
                if (!controller.signal.aborted) setAgendaReport(json.report);
            } catch (error) {
                if (!controller.signal.aborted) { setAgendaReport(null); setReportError(error instanceof Error ? error.message : "Não foi possível carregar os indicadores e horários livres."); }
            } finally { if (!controller.signal.aborted) setLoadingReport(false); }
        })(); }, 0);
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [rangeStart, rangeEnd, unitValues, doctorValues, reloadKey]);

    useEffect(() => {
        if (!metricsOpen) return;
        const controller = new AbortController();
        const params = new URLSearchParams({ start: metricsStart, end: metricsEnd });
        unitValues.forEach(id => params.append("unit_ids", id));
        doctorValues.forEach(id => params.append("doctor_ids", id));
        setLoadingFullMetrics(true);
        setFullMetricsError(null);
        void (async () => {
            try {
                const response = await fetch(`/api/scheduling/reports?${params}`, { cache: "no-store", signal: controller.signal });
                const json = await response.json();
                if (!response.ok) throw new Error(json.error ?? "Não foi possível carregar as métricas da agenda.");
                if (!controller.signal.aborted) setFullMetricsReport(json.report);
            } catch (error) {
                if (!controller.signal.aborted) {
                    setFullMetricsReport(null);
                    setFullMetricsError(error instanceof Error ? error.message : "Não foi possível carregar as métricas da agenda.");
                }
            } finally {
                if (!controller.signal.aborted) setLoadingFullMetrics(false);
            }
        })();
        return () => controller.abort();
    }, [metricsOpen, metricsStart, metricsEnd, unitValues, doctorValues, reloadKey]);

    useEffect(() => {
        if (!freeOnly) return;
        const controller = new AbortController();
        const refresh = async () => {
            const params = new URLSearchParams({ start: rangeStart, end: rangeEnd });
            unitValues.forEach(id => params.append("unit_ids", id));
            try {
                const response = await fetch("/api/scheduling/recovery?" + params.toString(), { cache: "no-store", signal: controller.signal });
                const body = await response.json();
                if (!response.ok) throw new Error(body.error ?? "Erro ao carregar vagas recuperáveis.");
                if (!controller.signal.aborted) setRecoveryVacancies(body.vacancies ?? []);
            } catch (error) {
                if (!controller.signal.aborted) console.error("[agenda-recovery] failed", error);
            }
        };
        void refresh();
        return () => controller.abort();
    }, [freeOnly, rangeStart, rangeEnd, unitValues, reloadKey, recoveryRefresh]);

    const prefetchRecovery = useCallback((vacancyId: number): Promise<void> => {
        if (recoveryCache.current.has(vacancyId)) return Promise.resolve();
        const pending = recoveryRequests.current.get(vacancyId);
        if (pending) return pending;
        if (Date.now() - (recoveryFailures.current.get(vacancyId) ?? 0) < 60_000) {
            return Promise.resolve();
        }

        const request = (async () => {
            try {
                const response = await fetch(`/api/scheduling/recovery?vacancy_id=${vacancyId}`, {
                    cache: "no-store",
                });
                if (!response.ok) throw new Error("Unable to prefetch recovery candidates");
                const detail = await response.json() as RecoveryDetail;
                recoveryCache.current.set(vacancyId, detail);
                recoveryFailures.current.delete(vacancyId);
                setPrefetchedRecovery(current => ({ ...current, [vacancyId]: detail }));
            } catch {
                // Keep normal on-open loading as the fallback if prefetch fails.
                recoveryFailures.current.set(vacancyId, Date.now());
            }
        })().finally(() => recoveryRequests.current.delete(vacancyId));
        recoveryRequests.current.set(vacancyId, request);
        return request;
    }, []);

    useEffect(() => {
        if (!freeOnly || loadingNotes || loadingReport || !raFreeSlots.length || recoverySelection) return;
        const upcoming = recoveryVacancies
            .filter(vacancy => !vacancy.filled &&
                (!doctorValues.length || doctorValues.includes(vacancy.doctorId)) &&
                raFreeSlots.some(slot => matchesRecoveredSlot(slot, vacancy)))
            .slice(0, 4);
        if (!upcoming.length) return;

        let cancelled = false;
        const start = () => {
            void (async () => {
                for (const vacancy of upcoming) {
                    if (cancelled) return;
                    await prefetchRecovery(vacancy.id);
                }
            })();
        };
        const idleId = typeof window.requestIdleCallback === "function"
            ? window.requestIdleCallback(start) : null;
        const timeoutId = idleId === null ? window.setTimeout(start, 0) : null;
        return () => {
            cancelled = true;
            if (idleId !== null) window.cancelIdleCallback(idleId);
            if (timeoutId !== null) window.clearTimeout(timeoutId);
        };
    }, [freeOnly, loadingNotes, loadingReport, agendaReport, recoveryVacancies,
        doctorValues, recoverySelection, prefetchRecovery, raFreeSlots]);

    useEffect(() => {
        function handleAppointmentChanged() {
            setReloadKey((current) => current + 1);
        }

        window.addEventListener("appointments:changed", handleAppointmentChanged);
        return () =>
            window.removeEventListener(
                "appointments:changed",
                handleAppointmentChanged,
            );
    }, []);

    function handleUnitFilterChange(values: string[]) {
        if (lockedUnitId) return;

        setUnitValues(values);
        if (values.length === 0) return;
        setDoctorValues((current) =>
            current.filter((doctorId) =>
                doctors.some(
                    (doctor) =>
                        doctor.id === doctorId &&
                        values.includes(doctor.unit_id),
                ),
            ),
        );
    }

    async function updateAppointment(
        appointment: CalendarAppointmentSummary,
        payload: Record<string, unknown>,
        optimisticPatch?: Partial<CalendarAppointmentSummary>,
    ) {
        const previous = appointment;

        if (optimisticPatch) {
            setAppointments((current) =>
                current.map((item) =>
                    item.id === appointment.id
                        ? { ...item, ...optimisticPatch }
                        : item,
                ),
            );
        }

        try {
            const response = await fetch(
                `/api/scheduling/appointments/${appointment.id}`,
                {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload),
                },
            );
            const json = await response.json();

            if (!response.ok) {
                throw new Error(
                    json?.error ?? "Não foi possível atualizar o agendamento.",
                );
            }

            const saved = json.appointment as CalendarAppointment;
            setAppointments((current) =>
                current.map((item) => (item.id === saved.id ? saved : item)),
            );
            setAppointmentDetail(current => current?.id === saved.id ? { id: saved.id, appointment: saved, error: null } : current);
            setReloadKey(current => current + 1);
            return saved;
        } catch (updateError) {
            if (optimisticPatch) {
                setAppointments((current) =>
                    current.map((item) =>
                        item.id === previous.id ? previous : item,
                    ),
                );
            }
            throw updateError;
        }
    }

    async function handleMoveAppointment(
        appointment: CalendarAppointmentSummary,
        startsAt: string,
        endsAt: string,
    ) {
        try {
            await updateAppointment(
                appointment,
                { startsAt, endsAt },
                { starts_at: startsAt, ends_at: endsAt },
            );
        } catch (moveError) {
            window.alert(
                moveError instanceof Error
                    ? moveError.message
                    : "Não foi possível mover o agendamento.",
            );
        }
    }

    async function handleResizeAppointment(
        appointment: CalendarAppointmentSummary,
        endsAt: string,
    ) {
        try {
            await updateAppointment(
                appointment,
                { endsAt },
                { ends_at: endsAt },
            );
        } catch (resizeError) {
            window.alert(
                resizeError instanceof Error
                    ? resizeError.message
                    : "Não foi possível alterar a duração.",
            );
        }
    }

    async function handleSaveAppointment(
        appointment: CalendarAppointment,
        input: {
            startsAt: string;
            endsAt: string;
            unitId: string;
            doctorId: string;
            status: AppointmentStatus;
            procedureName: string;
            notes: string;
        },
    ) {
        const saved = await updateAppointment(appointment, input);
        setSelectedAppointmentId(saved.id);
    }

    async function handleDeleteAppointment(appointment: CalendarAppointmentSummary) {
        const previous = appointments;
        setAppointments((current) =>
            current.filter((item) => item.id !== appointment.id),
        );

        try {
            const response = await fetch(
                `/api/scheduling/appointments/${appointment.id}`,
                { method: "DELETE" },
            );
            const json = await response.json();
            if (!response.ok) {
                throw new Error(
                    json?.error ?? "Não foi possível excluir o agendamento.",
                );
            }
            setSelectedAppointmentId((current) =>
                current === appointment.id ? null : current,
            );
            setReloadKey(current => current + 1);
        } catch (deleteError) {
            setAppointments(previous);
            throw deleteError;
        }
    }

    async function handleAddNote(dateKey: string) {
        setNoteDialog({ dateKey });
        setNoteError(null);
    }

    async function handleEditNote(note: AppointmentDayNote) {
        setNoteDialog({ dateKey: note.note_date, note });
        setNoteError(null);
    }

    async function handleSaveNote(draft: DayNoteDraft) {
        if (!noteDialog || noteSaving) return;
        const { blocksFirstEvaluation, opensFirstEvaluation, unitId, doctorIds, blockStartTime, blockEndTime } = draft;
        const hasScope = blocksFirstEvaluation || opensFirstEvaluation;
        const text = draft.text.trim();
        const validHours = (blockStartTime === null && blockEndTime === null) ||
            (blockStartTime !== null && blockEndTime !== null && blockStartTime < blockEndTime);
        if (!text || text.length > 500 || (hasScope && (!unitId || !doctorIds.length || !validHours))) return;
        const previous = noteDialog.note;
        const scopeChanged = hasScope && (
            unitId !== previous?.unit_id || doctorIds.length !== 1 || doctorIds[0] !== previous?.doctor_id ||
            blockStartTime !== (previous?.block_start_time?.slice(0, 5) ?? null) ||
            blockEndTime !== (previous?.block_end_time?.slice(0, 5) ?? null)
        );
        const blockChanged = blocksFirstEvaluation !== Boolean(previous?.blocks_first_evaluation) || opensFirstEvaluation !== Boolean(previous?.opens_first_evaluation) || scopeChanged;
        if (previous && text === previous.text && !blockChanged) return;
        const blockUpdate = blockChanged ? {
            blocksFirstEvaluation,
            opensFirstEvaluation,
            ...(hasScope ? { unitId, doctorIds, blockStartTime, blockEndTime } : {}),
        } : {};

        setNoteSaving(true);
        setNoteError(null);
        try {
            if (noteDialog.note) {
                const response = await fetch(
                    `/api/scheduling/day-notes/${noteDialog.note.id}`,
                    {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ text, ...blockUpdate }),
                    },
                );
                const json = await response.json();
                if (!response.ok) {
                    throw new Error(json?.error ?? "Não foi possível editar a nota.");
                }
                setNotes((current) =>
                    current.flatMap((item) =>
                        item.id === noteDialog.note?.id ? (json.notes ?? [json.note]) : [item],
                    ),
                );
            } else {
                const response = await fetch("/api/scheduling/day-notes", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        noteDate: noteDialog.dateKey,
                        unitId: unitValues.length === 1 ? unitValues[0] : null,
                        doctorId: doctorValues.length === 1 ? doctorValues[0] : null,
                        text,
                        color: AGENDA_NOTE_COLOR,
                        ...blockUpdate,
                    }),
                });
                const json = await response.json();
                if (!response.ok) {
                    throw new Error(json?.error ?? "Não foi possível criar a nota.");
                }
                setNotes((current) => [...current, ...(json.notes ?? [json.note])]);
            }
            setNoteDialog(null);
            if (blockChanged) setReloadKey(current => current + 1);
        } catch (error) {
            setNoteError(
                error instanceof Error
                    ? error.message
                    : "Não foi possível salvar a nota.",
            );
        } finally {
            setNoteSaving(false);
        }
    }

    async function handleDeleteNote(note: AppointmentDayNote) {
        if (!window.confirm("Excluir esta nota?")) return;

        const previous = notes;
        setNotes((current) => current.filter((item) => item.id !== note.id));

        try {
            const response = await fetch(
                `/api/scheduling/day-notes/${note.id}`,
                { method: "DELETE" },
            );
            const json = await response.json();
            if (!response.ok) {
                throw new Error(json?.error ?? "Não foi possível excluir a nota.");
            }
            if (note.blocks_first_evaluation || note.opens_first_evaluation) setReloadKey(current => current + 1);
        } catch (noteError) {
            setNotes(previous);
            window.alert(
                noteError instanceof Error
                    ? noteError.message
                    : "Não foi possível excluir a nota.",
            );
        }
    }

    const unitOptions = units.map((unit) => ({
        label: unit.name,
        value: unit.id,
    }));
    const doctorOptions = visibleDoctors.map((doctor) => ({
        label: doctor.name,
        value: doctor.id,
    }));

    useAssistantPageContext("agendamentos", () => ({
        title: "Agendamentos",
        filters: { visualizacao: monthView ? "mes" : "semana", semana_inicio: rangeStart, semana_fim: formatLocalDateKey(weekDays[weekDays.length - 1]), limite_exclusivo_da_consulta: rangeEnd, unidades: unitValues, medicos: doctorValues, status: statusValues, formatos: formatValues, busca: search, horarios_livres: freeOnly, atendimento_ra: raFilterValues.includes("enabled"), carregando: (!freeOnly && loadingCalendar) || loadingNotes || loadingReport || metricsLoading },
        sections: [
            { id: "agenda-semana", title: "Agenda semanal", data: { total: calendarDataCurrent ? appointments.length : null, agendamentos: calendarDataCurrent ? appointments : null, notas: visibleNotes, detalhe: calendarDataCurrent ? "Resumo de calendário; os dados pessoais completos são carregados ao selecionar um agendamento." : "A lista de agendamentos não foi carregada para este período." } },
            { id: "agenda-selecionado", title: "Agendamento selecionado", data: selectedAppointment },
            { id: "agenda-metricas-estado", title: "Estado dos indicadores da agenda", data: { carregando: metricsLoading, erro: metricsError } },
            { id: "agenda-metricas", title: "Indicadores de agenda", data: metricsReport && !metricsLoading && !metricsError && metricsReport.start === (monthView ? monthStart : rangeStart) && metricsReport.end === (monthView ? monthEnd : rangeEnd) ? {
                inicio: metricsReport.start, fim_inclusivo: formatLocalDateKey(addDays(new Date(`${metricsReport.end}T12:00:00`), -1)),
                counts: metricsReport.counts, byUnit: metricsReport.byUnit,
                projection: metricsReport.projection,
                metodologia: "Ocupação física = (RA + Unidade + sem origem) / total de vagas, incluindo bloqueadas. O intervalo é inclusivo na exibição e exclusivo no fim da consulta.",
            } : null },
        ],
    }));

    return (
        <main className="flex h-screen w-full overflow-hidden bg-white text-slate-900">
            <SidePanel />

            <section data-assistant-section="agenda-semana" className="flex min-w-0 flex-1 flex-col px-0 pb-0 pt-2 sm:pt-3 md:pt-4">
                <header className="mb-5 flex shrink-0 flex-col gap-4 px-2 sm:px-3 md:flex-row md:items-start md:justify-between md:gap-6">
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight text-slate-950 md:text-3xl">
                            Agendamentos
                        </h1>
                        <p className="mt-1 text-sm text-slate-500">
                            Agenda por unidade e médico
                        </p>
                    </div>

                    <div className="flex w-full flex-wrap items-center gap-2 md:w-auto md:flex-nowrap">
                        <button
                            type="button"
                            onClick={() => { setInitialSlot(null); setSchedulingPanelOpen(true); }}
                            className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white shadow-sm transition hover:bg-brand/90"
                        >
                            <CalendarCheck size={17} />
                            Agendar
                        </button>
                        <button type="button" onClick={() => setFreeOnly(value => !value)} aria-pressed={freeOnly} title={freeOnly ? "Mostrar agendamentos" : "Mostrar apenas horários livres"} className={`flex h-10 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-xl border px-4 text-sm font-semibold shadow-sm transition ${freeOnly ? "border-green bg-green-soft text-green" : "border-slate-200 bg-white text-slate-600 hover:bg-selection"}`}><Clock3 size={17} />Horários Livres</button>
                        <button type="button" onClick={() => setMetricsOpen(true)} aria-expanded={metricsOpen} className="flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 shadow-sm transition hover:bg-selection"><ChartNoAxesCombined size={17} />Métricas</button>
                        <button type="button" aria-pressed={monthView} onClick={() => { setMonthView(value => !value); setWeekStart(current => monthView ? startOfWeekSunday(current) : new Date(current.getFullYear(), current.getMonth(), 1)); }} className={`h-10 w-16 shrink-0 cursor-pointer rounded-xl border text-sm font-semibold shadow-sm transition ${monthView ? "border-brand bg-brand-soft text-brand" : "border-slate-200 bg-white text-slate-600 hover:bg-selection"}`}>Mês</button>
                        <button
                            type="button"
                            onClick={() => setWeekStart(monthView ? new Date(new Date().getFullYear(), new Date().getMonth(), 1) : startOfWeekSunday(new Date()))}
                            className="h-10 cursor-pointer rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 shadow-sm transition hover:bg-selection"
                        >
                            Hoje
                        </button>
                        <button
                            type="button"
                            onClick={() => setWeekStart((current) => monthView ? new Date(current.getFullYear(), current.getMonth() - 1, 1) : addDays(current, -7))}
                            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:bg-selection"
                            aria-label={monthView ? "Mês anterior" : "Semana anterior"}
                        >
                            <ChevronLeft size={18} />
                        </button>
                        <div className="min-w-0 flex-1 text-center text-sm font-bold text-slate-700 md:min-w-52 md:flex-none">
                            {monthView ? new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(weekStart) : formatWeekRange(weekDays)}
                        </div>
                        <button
                            type="button"
                            onClick={() => setWeekStart((current) => monthView ? new Date(current.getFullYear(), current.getMonth() + 1, 1) : addDays(current, 7))}
                            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:bg-selection"
                            aria-label={monthView ? "Próximo mês" : "Próxima semana"}
                        >
                            <ChevronRight size={18} />
                        </button>
                        <button
                            type="button"
                            onClick={() => setReloadKey((current) => current + 1)}
                            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 shadow-sm transition hover:bg-selection hover:text-slate-900"
                            title="Atualizar"
                        >
                            <RefreshCw
                                size={17}
                                className={refreshingCalendar || loadingNotes || (freeOnly && loadingReport) ? "animate-spin" : ""}
                            />
                        </button>
                    </div>
                </header>

                <div className="mb-4 flex shrink-0 flex-wrap items-center gap-3 px-2 sm:px-3">
                    <SearchFilter
                        value={search}
                        onChange={setSearch}
                        placeholder="Buscar paciente ou procedimento..."
                        widthClassName="min-w-[230px] flex-1"
                        iconPosition="left"
                    />

                    {loadingOptions ? (
                        <>
                            <Skeleton className="h-11 w-[220px] rounded-xl" />
                            <Skeleton className="h-11 w-[220px] rounded-xl" />
                        </>
                    ) : (
                        <>
                            <SingleFilterButton
                                icon={<MapPin size={16} />}
                                label="Todas as unidades"
                                options={unitOptions}
                                values={unitValues}
                                onChange={handleUnitFilterChange}
                                widthClassName="w-[220px]"
                                disabled={Boolean(lockedUnitId)}
                            />
                            <FilterButton
                                icon={<Stethoscope size={16} />}
                                label="Todos os médicos"
                                options={doctorOptions}
                                values={doctorValues}
                                onChange={setDoctorValues}
                                widthClassName="w-[220px]"
                                searchable
                                searchPlaceholder="Buscar médico..."
                            />
                        </>
                    )}

                    <AdvancedFilterButton
                        sections={advancedFilterSections}
                    />
                    <div className="flex shrink-0 items-center">
                        <InfoTooltip text={<AgendaLegend />} portal widthClassName="w-[300px]">
                            <span tabIndex={0} aria-label="Legendas da agenda" className="inline-flex h-11 w-6 items-center justify-center text-slate-500 transition hover:text-slate-700">
                                <Info size={17} className="!h-[17px] !w-[17px]" />
                            </span>
                        </InfoTooltip>
                    </div>
                </div>

                {error && (
                    <div className="mb-4 shrink-0 rounded-xl border border-red/20 bg-red-soft px-4 py-3 text-sm font-semibold text-red">
                        {error}
                    </div>
                )}

                <WeekCalendar
                    monthView={monthView}
                    month={weekStart.getMonth()}
                    weekDays={weekDays}
                    appointments={freeOnly || !calendarScopeMatches ? [] : appointments}
                    notes={freeOnly ? visibleNotes.filter(note => note.blocks_first_evaluation || note.opens_first_evaluation) : visibleNotes}
                    blocks={freeOnly ? [] : agendaReport?.blocks ?? []}
                    freeSlots={freeOnly ? raFreeSlots : undefined}
                    doctorLoads={agendaReport?.byDoctor}
                    noteDoctors={doctors}
                    noteUnits={units}
                    recoveryVacancies={freeOnly ? recoveryVacancies.filter(v => !doctorValues.length || doctorValues.includes(v.doctorId)) : undefined}
                    onRecoverSlot={(slot, vacancyId) => setRecoverySelection({ slot, vacancyId })}
                    onPrefetchRecovery={vacancyId => { void prefetchRecovery(vacancyId); }}
                    onSelectFreeSlot={slot => { setInitialSlot(slot); setSchedulingPanelOpen(true); }}
                    selectedAppointmentId={selectedAppointmentId}
                    loading={freeOnly ? loadingReport || loadingNotes : loadingCalendar || loadingNotes}
                    onSelectAppointment={(appointment) =>
                        selectAppointment(appointment.id)
                    }
                    onMoveAppointment={handleMoveAppointment}
                    onResizeAppointment={handleResizeAppointment}
                    onDeleteAppointment={handleDeleteAppointment}
                    onAddNote={handleAddNote}
                    onEditNote={handleEditNote}
                    onDeleteNote={handleDeleteNote}
                />
            </section>

            <Modal
                open={noteDialog !== null}
                onClose={() => { if (!noteSaving) setNoteDialog(null); }}
                width={460}
                height="auto"
                maxHeight="calc(100vh - 48px)"
                closeOnOverlayClick={!noteSaving}
                showCloseButton={!noteSaving}
                panelClassName="p-6 !overflow-visible"
                zIndexClassName="z-[120]"
            >
                {noteDialog ? (
                    <AgendaDayNoteForm
                        key={noteDialog.note?.id ?? noteDialog.dateKey}
                        note={noteDialog.note}
                        units={units}
                        doctors={doctors}
                        defaultUnitId={unitValues.length === 1 ? unitValues[0] : ""}
                        saving={noteSaving}
                        error={noteError}
                        onCancel={() => setNoteDialog(null)}
                        onSave={(value) => void handleSaveNote(value)}
                    />
                ) : null}
            </Modal>

            <DetailsSidePanel open={metricsOpen} title="Métricas" onClose={() => setMetricsOpen(false)} width={520} bodyClassName="min-h-0 flex-1 overflow-y-auto bg-slate-50/60 px-4 py-5 md:px-5 md:py-6">
                <AgendaIndicators report={metricsReport} loading={metricsLoading} periodLabel={monthView ? "Mês" : "Semana"} />
                {metricsError ? <p role="alert" className="text-sm text-red">{metricsError}</p> : null}
            </DetailsSidePanel>

            <DetailsSidePanel open={recoverySelection !== null} title="Recuperar horário" onClose={() => setRecoverySelection(null)} width={520}>
                {recoverySelection && <VacancyRecoveryPanel key={recoverySelection.vacancyId} slot={recoverySelection.slot} vacancyId={recoverySelection.vacancyId}
                    initialData={prefetchedRecovery[recoverySelection.vacancyId] ?? null}
                    onUpdate={() => {
                        recoveryCache.current.delete(recoverySelection.vacancyId);
                        setPrefetchedRecovery(current => {
                            const next = { ...current };
                            delete next[recoverySelection.vacancyId];
                            return next;
                        });
                        setRecoveryRefresh(value => value + 1);
                    }}
                    onBook={slot => { setRecoverySelection(null); setInitialSlot(slot); setSchedulingPanelOpen(true); }} />}
            </DetailsSidePanel>

            <SchedulingPanel
                open={schedulingPanelOpen}
                selectClient
                initialSlot={initialSlot}
                onClose={() => setSchedulingPanelOpen(false)}
                onCreated={() => setSchedulingPanelOpen(false)}
            />

            <AppointmentDetailsPanel
                appointment={selectedAppointment}
                loading={detailLoading}
                loadError={detailError}
                units={units}
                doctors={doctors}
                onClose={() => selectAppointment(null)}
                onSave={handleSaveAppointment}
                onDelete={handleDeleteAppointment}
            />
        </main>
    );
}

function AgendaDayNoteForm({
    note,
    units,
    doctors,
    defaultUnitId,
    saving,
    error,
    onCancel,
    onSave,
}: {
    note?: AppointmentDayNote;
    units: SchedulingUnitOption[];
    doctors: SchedulingDoctorOption[];
    defaultUnitId: string;
    saving: boolean;
    error: string | null;
    onCancel: () => void;
    onSave: (draft: DayNoteDraft) => void;
}) {
    const [text, setText] = useState(note?.text ?? "");
    const [evaluationAction, setEvaluationAction] = useState<"none" | "block" | "open">(note?.blocks_first_evaluation ? "block" : note?.opens_first_evaluation ? "open" : "none");
    const blocksFirstEvaluation = evaluationAction === "block";
    const opensFirstEvaluation = evaluationAction === "open";
    const hasScope = evaluationAction !== "none";
    const [unitId, setUnitId] = useState(note?.unit_id ?? defaultUnitId);
    const [doctorSelection, setDoctorSelection] = useState<string[] | null>((note?.blocks_first_evaluation || note?.opens_first_evaluation) && note?.doctor_id ? [note.doctor_id] : null);
    const [wholeDay, setWholeDay] = useState(Boolean((note?.blocks_first_evaluation || note?.opens_first_evaluation) && !note?.block_start_time));
    const [blockStartTime, setBlockStartTime] = useState(note?.block_start_time?.slice(0, 5) ?? "08:00");
    const [blockEndTime, setBlockEndTime] = useState(note?.block_end_time?.slice(0, 5) ?? "09:00");
    const selectedStart = wholeDay ? null : blockStartTime;
    const selectedEnd = wholeDay ? null : blockEndTime;
    const validHours = wholeDay || (Boolean(blockStartTime) && Boolean(blockEndTime) && blockStartTime < blockEndTime);
    const unitDoctors = doctors.filter(doctor => doctor.unit_id === unitId);
    const doctorIds = doctorSelection === null ? unitDoctors.map(doctor => doctor.id) : doctorSelection.filter(id => unitDoctors.some(doctor => doctor.id === id));
    const validScope = Boolean(unitId) && doctorIds.length > 0;
    const blockChanged = blocksFirstEvaluation !== Boolean(note?.blocks_first_evaluation) || opensFirstEvaluation !== Boolean(note?.opens_first_evaluation) ||
        (hasScope && (unitId !== note?.unit_id || doctorIds.length !== 1 || doctorIds[0] !== note?.doctor_id ||
            selectedStart !== (note?.block_start_time?.slice(0, 5) ?? null) ||
            selectedEnd !== (note?.block_end_time?.slice(0, 5) ?? null)));
    const canSave = !saving && Boolean(text.trim()) && (!hasScope || (validScope && validHours)) &&
        (text.trim() !== note?.text || blockChanged);

    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                if (canSave) onSave({ text, blocksFirstEvaluation, opensFirstEvaluation, unitId, doctorIds, blockStartTime: selectedStart, blockEndTime: selectedEnd });
            }}
        >
            <h2 className="pr-10 text-lg font-bold text-slate-950">
                {note ? "Editar nota" : "Nota para este dia"}
            </h2>
            <label htmlFor="agenda-day-note" className="mt-5 block text-sm font-semibold text-slate-700">
                Nota
            </label>
            <textarea
                id="agenda-day-note"
                autoFocus
                value={text}
                onChange={(event) => setText(event.target.value)}
                maxLength={500}
                rows={4}
                disabled={saving}
                placeholder="Escreva a nota..."
                className="mt-2 w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-brand disabled:opacity-60"
            />
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
                    <input
                        type="checkbox"
                        checked={blocksFirstEvaluation}
                        onChange={event => setEvaluationAction(event.target.checked ? "block" : "none")}
                        disabled={saving}
                        className="h-4 w-4 cursor-pointer accent-brand disabled:cursor-not-allowed"
                    />
                    Bloquear 1ª avaliação
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
                    <input type="checkbox" checked={opensFirstEvaluation} onChange={event => setEvaluationAction(event.target.checked ? "open" : "none")} disabled={saving} className="h-4 w-4 cursor-pointer accent-brand disabled:cursor-not-allowed" />
                    Abrir 1ª avaliação
                </label>
            </div>
            {hasScope ? (
                <div className="mt-2 grid grid-cols-1 gap-2 motion-safe:animate-[modal-pop_180ms_cubic-bezier(0.16,1,0.3,1)] sm:grid-cols-2">
                    <DropdownSelect
                        value={unitId}
                        onChange={value => { setUnitId(value); setDoctorSelection(null); }}
                        options={units.map(unit => ({ value: unit.id, label: unit.name }))}
                        placeholder="Selecione a unidade"
                        dynamic
                        widthClassName="w-full"
                        disabled={saving}
                    />
                    <FilterButton
                        values={doctorIds}
                        onChange={setDoctorSelection}
                        options={unitDoctors.map(doctor => ({ value: doctor.id, label: doctor.name }))}
                        label="Todos os médicos"
                        searchable
                        searchPlaceholder="Buscar médico..."
                        explicitSelection
                        dynamic
                        widthClassName="w-full"
                        disabled={saving || !unitId}
                    />
                    <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
                        {opensFirstEvaluation ? "Início da abertura" : "Início do bloqueio"}
                        <input type="time" step={900} value={blockStartTime} onChange={event => setBlockStartTime(event.target.value)} disabled={saving || wholeDay} className="h-11 w-full rounded-xl border border-border bg-white px-3 text-sm text-slate-700 outline-none transition focus:border-brand disabled:opacity-60" />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">
                        {opensFirstEvaluation ? "Fim da abertura" : "Fim do bloqueio"}
                        <input type="time" step={900} value={blockEndTime} onChange={event => setBlockEndTime(event.target.value)} disabled={saving || wholeDay} className="h-11 w-full rounded-xl border border-border bg-white px-3 text-sm text-slate-700 outline-none transition focus:border-brand disabled:opacity-60" />
                    </label>
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-600 sm:col-span-2">
                        <input type="checkbox" checked={wholeDay} onChange={event => setWholeDay(event.target.checked)} disabled={saving} className="h-4 w-4 accent-brand" />
                        Dia inteiro
                    </label>
                    {!validHours && <p className="text-xs text-red sm:col-span-2">O horário final deve ser posterior ao inicial.</p>}
                </div>
            ) : null}
            {error ? (
                <p role="alert" className="mt-2 text-sm text-red">{error}</p>
            ) : null}
            <div className="mt-5 flex justify-end gap-3">
                <button
                    type="button"
                    onClick={onCancel}
                    disabled={saving}
                    className="h-10 cursor-pointer rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                    Cancelar
                </button>
                <button
                    type="submit"
                    disabled={!canSave}
                    className="h-10 cursor-pointer rounded-xl bg-brand px-4 text-sm font-bold text-white transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                    {saving ? "Salvando..." : "Salvar"}
                </button>
            </div>
        </form>
    );
}

function startOfWeekSunday(value: Date) {
    const date = new Date(value);
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - date.getDay());
    return date;
}

function addDays(value: Date, amount: number) {
    const date = new Date(value);
    date.setDate(date.getDate() + amount);
    return date;
}

function formatWeekRange(days: Date[]) {
    const first = days[0];
    const last = days[days.length - 1];
    if (!first || !last) return "";

    const formatter = new Intl.DateTimeFormat("pt-BR", {
        day: "2-digit",
        month: "short",
    });

    return `${formatter.format(first)} – ${formatter.format(last)} ${last.getFullYear()}`;
}

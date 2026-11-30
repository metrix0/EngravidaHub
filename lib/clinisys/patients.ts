import { clinisysBudgetRequest } from "@/lib/clinisys/client";
import { supabase } from "@/lib/supabase/client";
import { budgetUnits, patientFilters, type BudgetPatient } from "@/lib/orcamentos/budget";

export type RegistryPatient = {
    record: number; name: string; unit_code: string; unit_name: string;
    cpf: string | null; rg: string | null; phone: string | null;
    email: string | null; registered_on: string | null;
};

type PatientResponse = { pacientes?: Record<string, unknown>[] };
const clean = (value: unknown) => String(value ?? "").trim();
const digits = (value: unknown) => clean(value).replace(/\D/g, "") || null;

export function registryPatient(input: {
    record: unknown; name: unknown; unit: unknown; unitName?: unknown;
    cpf?: unknown; rg?: unknown; phone?: unknown; email?: unknown; registeredOn?: unknown;
}): RegistryPatient | null {
    const record = Number(clean(input.record));
    const name = clean(input.name);
    if (!Number.isSafeInteger(record) || record <= 0 || !name) return null;
    const unit = String(Number(input.unit) || "");
    const rawDate = clean(input.registeredOn);
    const brDate = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(rawDate);
    const iso = brDate ? brDate[3] + "-" + brDate[2] + "-" + brDate[1] : rawDate;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + "T00:00:00Z") : null;
    const registeredOn = date && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
    return {
        record, name, unit_code: unit,
        unit_name: budgetUnits.find((option) => option.value === unit)?.label ?? (unit === "3" ? "Recife" : clean(input.unitName) || unit),
        cpf: digits(input.cpf), rg: digits(input.rg), phone: digits(input.phone),
        email: clean(input.email).toLowerCase() || null, registered_on: registeredOn,
    };
}

export async function ingestClinisysPatients(rows: RegistryPatient[]) {
    if (!rows.length) return { processed: 0, linked: 0, created_clients: 0 };
    const { data, error } = await supabase.rpc("ingest_clinisys_patients", { p_rows: rows });
    if (error) throw new Error("Falha ao salvar cadastros Clinisys (" + error.code + ").");
    return data as { processed: number; linked: number; created_clients: number };
}

export async function searchLocalPatients(filter: string, term: string, lockedUnit: string | null): Promise<BudgetPatient[]> {
    const { data, error } = await supabase.rpc("search_clinisys_patients", { p_filter: filter, p_term: term, p_unit: lockedUnit });
    if (error) throw new Error("Falha ao consultar cadastros locais (" + error.code + ").");
    return (data ?? []) as BudgetPatient[];
}

// One input searches the applicable identifiers independently (not an AND query).
export function patientSearchQueries(term: string) {
    const value = term.trim();
    const numeric = /^[\d\s().+\/-]+$/.test(value) ? value.replace(/\D/g, "") : "";
    return patientFilters.flatMap(({ value: filter }) => {
        const query = ["cpf", "rg", "celular", "prontuario"].includes(filter) ? numeric : value;
        return query.length >= 3 ? [{ filter, term: query }] : [];
    });
}

function uniquePatients(rows: BudgetPatient[]) {
    return [...new Map(rows.map(row => [Number(row.record), row])).values()];
}

export async function searchAllLocalPatients(term: string, lockedUnit: string | null): Promise<BudgetPatient[]> {
    const results = await Promise.all(patientSearchQueries(term).map(query => searchLocalPatients(query.filter, query.term, lockedUnit)));
    const matches = uniquePatients(results.flat());
    if (!matches.length) return matches;
    let detailsQuery = supabase.from("clinisys_patients")
        .select("record,unit_code,phone,email,registered_on")
        .in("record", matches.map(row => Number(row.record)));
    if (lockedUnit !== null) detailsQuery = detailsQuery.eq("unit_code", lockedUnit);
    const { data, error } = await detailsQuery;
    if (error) {
        console.warn("Falha ao consultar detalhes dos pacientes Clinisys (" + error.code + ").");
        return matches;
    }
    const details = new Map((data ?? []).map(row => [Number(row.record), row]));
    return matches.map(row => {
        const detail = details.get(Number(row.record));
        return detail?.unit_code === row.unit ? {
            ...row, phone: detail.phone, email: detail.email, registeredOn: detail.registered_on,
        } : row;
    });
}

export async function searchClinisysPatients(term: string, lockedUnit: string | null): Promise<BudgetPatient[]> {
    // Each field is searched separately so a match on any field is sufficient.
    // The shared API client still enforces the global Clinisys rate limit.
    const responses = await Promise.all(patientSearchQueries(term).map(async ({ filter, term }) => {
        const params = new URLSearchParams({ [filter === "prontuario" ? filter : "paciente_" + filter]: term });
        let response: PatientResponse;
        try {
            response = await clinisysBudgetRequest<PatientResponse>("GET", "/Pacientes/Cadastros?" + params);
        } catch (error) {
            if (error instanceof Error && /^CliniSYS: Nenhum paciente encontrado[.!]?$/i.test(error.message.trim())) return [];
            throw error;
        }
        return (response.pacientes ?? []).flatMap((row) => {
            const patient = registryPatient({
                record: row.prontuario, name: row.paciente_nome, unit: row.unidade_id, unitName: row.unidade_nome,
                cpf: row.paciente_cpf, rg: row.paciente_rg, phone: row.paciente_celular,
                email: row.paciente_email, registeredOn: row.data_cadastro,
            });
            return patient && (!lockedUnit || patient.unit_code === lockedUnit) ? [patient] : [];
        });
    }));
    const rows = [...new Map(responses.flat().map(row => [row.record, row])).values()];
    await ingestClinisysPatients(rows);
    return rows.map(row => ({
        record: String(row.record).padStart(5, "0"), name: row.name, unit: row.unit_code, unitName: row.unit_name,
        phone: row.phone, email: row.email, registeredOn: row.registered_on,
    }));
}

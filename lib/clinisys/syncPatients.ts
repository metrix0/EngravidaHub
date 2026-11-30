import { BigQuery } from "@google-cloud/bigquery";
import { supabase } from "@/lib/supabase/client";
import { ingestClinisysPatients, registryPatient } from "@/lib/clinisys/patients";

const PAGE_SIZE = 5000;
const BATCH_SIZE = 500;
const MAX_RUN_MS = 200_000;
const LEASE_MS = 360_000;
const STATE = "clinisys_patient_sync_state";

type SyncState = {
    started_at: string; cursor_record: number; high_watermark: number;
    backfill_complete: boolean; last_success_at: string | null;
};
type SourceRow = {
    record: number; name: string | null; unit: number | null;
    cpf: string | null; rg: string | null; phone: string | null;
    email: string | null; registered_on: string | null;
};

async function fetchPage(bigquery: BigQuery, projectId: string, state: SyncState, cursor: number): Promise<SourceRow[]> {
    const incremental = state.backfill_complete;
    const [rows] = await bigquery.query({
        location: "southamerica-east1",
        query: `
            WITH registry AS (
                SELECT codigo AS record, esposa_nome AS name, unidade_origem AS unit,
                       esposa_cpf AS cpf, esposa_rg AS rg, esposa_celular AS phone, esposa_email AS email,
                       SAFE.PARSE_DATE('%d/%m/%Y', TRIM(data_cadastro)) AS registered
                FROM \`${projectId}.datastudio.view_pacientes\`
                WHERE codigo > @cursor
            )
            SELECT * EXCEPT(registered), FORMAT_DATE('%F', registered) AS registered_on
            FROM registry
            ${incremental ? "WHERE record > @watermark OR registered IS NULL OR registered >= DATE_SUB(DATE(TIMESTAMP(@since), 'America/Sao_Paulo'), INTERVAL 2 DAY)" : ""}
            ORDER BY record
            LIMIT @limit
        `,
        params: {
            cursor, limit: PAGE_SIZE,
            ...(incremental ? { watermark: Number(state.high_watermark), since: state.last_success_at ?? state.started_at } : {}),
        },
    });
    return rows as SourceRow[];
}

export async function syncClinisysPatients() {
    const started = Date.now();
    const startedAt = new Date(started).toISOString();
    const token = crypto.randomUUID();
    const { data: acquired, error: leaseError } = await supabase.from(STATE)
        .update({ lease_token: token, lease_until: new Date(started + LEASE_MS).toISOString() })
        .eq("id", true).or("lease_until.is.null,lease_until.lt." + startedAt)
        .select("started_at,cursor_record,high_watermark,backfill_complete,last_success_at").maybeSingle();
    if (leaseError) throw new Error("Falha ao reservar sincronização (" + leaseError.code + ").");
    if (!acquired) return { ok: true, skipped: true, reason: "sync_in_progress" };
    const state = acquired as SyncState;
    const initial = !state.backfill_complete;
    let cursor = initial ? Number(state.cursor_record) : 0;
    let highWatermark = Number(state.high_watermark);
    let processed = 0, linked = 0, createdClients = 0, fetched = 0;
    let complete = false;

    async function checkpoint(values: Record<string, unknown>) {
        const { data, error } = await supabase.from(STATE).update(values)
            .eq("id", true).eq("lease_token", token).select("id").maybeSingle();
        if (error || !data) throw new Error("Não foi possível salvar o progresso da sincronização.");
    }

    try {
        const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
        if (!raw) throw new Error("Missing GOOGLE_SERVICE_ACCOUNT_JSON");
        const credentials = JSON.parse(raw);
        const projectId = String(credentials.project_id ?? "");
        if (!/^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(projectId)) throw new Error("Invalid Google Cloud project ID");
        const bigquery = new BigQuery({ projectId, credentials });
        while (Date.now() - started < MAX_RUN_MS) {
            const page = await fetchPage(bigquery, projectId, state, cursor);
            fetched += page.length;
            if (page.length) {
                const rows = page.flatMap((row) => {
                    const patient = registryPatient({
                        record: row.record, name: row.name, unit: row.unit, cpf: row.cpf,
                        rg: row.rg, phone: row.phone, email: row.email, registeredOn: row.registered_on,
                    });
                    return patient ? [patient] : [];
                });
                for (let index = 0; index < rows.length; index += BATCH_SIZE) {
                    const result = await ingestClinisysPatients(rows.slice(index, index + BATCH_SIZE));
                    processed += result.processed;
                    linked += result.linked;
                    createdClients += result.created_clients;
                }
                cursor = Number(page[page.length - 1].record);
                if (!Number.isSafeInteger(cursor) || cursor <= 0) throw new Error("Invalid patient registry cursor");
                highWatermark = Math.max(highWatermark, cursor);
                if (initial) await checkpoint({ cursor_record: cursor, high_watermark: highWatermark });
            }
            if (page.length < PAGE_SIZE) {
                await checkpoint({ backfill_complete: true, high_watermark: highWatermark, last_success_at: initial ? state.started_at : startedAt });
                complete = true;
                break;
            }
        }
        const result = { ok: true, initial, complete, fetched, processed, linked, created_clients: createdClients, duration_ms: Date.now() - started };
        console.log("[sync-clinisys-patients]", result);
        return result;
    } finally {
        const { error } = await supabase.from(STATE).update({ lease_token: null, lease_until: null }).eq("id", true).eq("lease_token", token);
        if (error) console.error("[sync-clinisys-patients] lease release failed", error.code);
    }
}

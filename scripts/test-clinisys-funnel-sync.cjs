const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const calls = [];
const persisted = new Map();
const client = { id: "client-a", phone: "5511999990000", phone_identity: "5511999990000" };
let rows = [];

function compile(file, mocks = {}) {
    const exports = {};
    const code = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(code, { exports, console, Date, Map, Set, require: name => mocks[name] ?? require(name) });
    return exports;
}

const journey = compile("lib/funnel/clinisysJourney.ts", { "@/lib/schedules/status": compile("lib/schedules/status.ts") });
const supabase = {
    from(table) {
        return {
            select: () => ({ in: (key, values) => {
                if (table === "clients") return Promise.resolve({ data: [client], error: null });
                assert.equal(table, "funnel_clinisys_events");
                if (key === "source_hash") return Promise.resolve({ data: values.map(value => persisted.get(value)).filter(Boolean), error: null });
                assert.equal(key, "client_id");
                return { order: name => {
                    assert.equal(name, "id");
                    return { range: async () => ({ data: [...persisted.values()].filter(row => values.includes(row.client_id)), error: null }) };
                } };
            } }),
            upsert: async (batch, options) => {
                assert.equal(table, "funnel_clinisys_events");
                assert.equal(options.onConflict, "source_hash");
                calls.push({ name: "upsert", batch });
                for (const event of batch) persisted.set(event.source_hash, { id: event.source_hash, ...event });
                return { data: null, error: null };
            },
        };
    },
    rpc: async (name, args) => {
        assert.equal(name, "apply_clinisys_funnel_moves");
        calls.push({ name, args });
        return { data: [{ updated_count: args.p_moves.length }], error: null };
    },
};

const { syncClinisysFunnelJourney } = compile("lib/funnel/syncClinisysJourney.ts", {
    "@/lib": { supabase },
    "@/lib/funnel/clinisysJourney": journey,
    "@/lib/schedules/getBigquerySchedules": { getBigquerySchedules: async options => {
        calls.push({ name: "source", options }); return rows;
    } },
    "@/lib/supabase/retry": { withSupabaseRetry: async fn => fn(), isTransientSupabaseError: () => false },
    "@/lib/units/findOrCreateUnitByName": { findOrCreateUnitByName: async () => { throw new Error("Unexpected client creation"); } },
    "@/lib/units/syncClientUnitsFromClinisys": { syncClientUnitsFromClinisys: async assignments => {
        calls.push({ name: "units", assignments }); return { considered: assignments.length, updated: 0 };
    } },
});

const row = (id, status, phone = client.phone) => ({
    source_schedule_id: id, data: "2026-12-20", agendamento_criado_em: "2026-12-18",
    agenda_paciente: "QA", agenda_celular: phone, unidade: "Campinas",
    procedimentos_procedimento: "1ª Avaliação de Reprodução Humana - online", agenda_chegou: status,
});

(async () => {
    rows = [row("1", "Não"), row("1", "Atendido"), row("2", "Não", null)];
    const dry = await syncClinisysFunnelJourney({ dryRun: true, limit: 10, daysBack: 14, untilDaysAgo: 7 });
    assert.equal(dry.eligible, 2);
    assert.equal(dry.limit_reached, false);
    assert.equal(calls[0].options.untilDaysAgo, 7);
    assert.equal(calls.length, 1);
    calls.length = 0;
    await assert.rejects(syncClinisysFunnelJourney({ limit: 3 }), /reached its limit/);
    assert.equal(calls.length, 1, "a truncated source window must not write partial data");
    calls.length = 0;
    const first = await syncClinisysFunnelJourney({ limit: 10 });
    assert.equal(first.upserted, 1);
    assert.equal(first.skipped_missing_phone, 1);
    assert.equal(persisted.size, 1);
    assert.equal(calls.find(call => call.name === "apply_clinisys_funnel_moves").args.p_moves[0].to_stage_id,
        journey.FIV_STAGE_IDS.evaluationCompleted);
    calls.length = 0;
    const repeated = await syncClinisysFunnelJourney({ limit: 10, untilDaysAgo: 7 });
    assert.equal(repeated.upserted, 0);
    assert.equal(repeated.unchanged, 1);
    assert.ok(!calls.some(call => call.name === "upsert" || call.name === "units"));
    console.log("PASS: existing CliniSys table, bounded dry-run, limit safety, duplicate IDs, missing phones, retry idempotency, historical unit protection and FIV progression.");
})().catch(error => { console.error(error); process.exitCode = 1; });

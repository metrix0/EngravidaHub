// Regression: collector leases must be atomic across separate serverless workers.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const src = fs.readFileSync(path.join(__dirname, "..", "lib/ai/googleBatchAnalysis.ts"), "utf8");
const code = ts.transpileModule(
    src + "\nexports.__leaseTest = { acquireBatchCollectionLease, releaseBatchCollectionLease, collectJob, runGoogleBatchAnalysis };",
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;
let now = Date.parse("2026-10-13T12:00:00Z");
let generation = 0;
const objects = new Map();
class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
}
async function fakeFetch(input, init = {}) {
    const url = new URL(String(input));
    const key = url.searchParams.get("name") || decodeURIComponent(url.pathname.split("/o/")[1] || "");
    const current = objects.get(key);
    const expected = url.searchParams.get("ifGenerationMatch");
    const reply = (status, obj = {}) =>
        new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (init.method === "POST") {
        if (expected !== null && (expected === "0" ? !!current : expected !== current?.generation)) return reply(412);
        const metadata = { generation: String(++generation), timeCreated: new Clock().toISOString() };
        objects.set(key, { ...metadata, body: init.body });
        return reply(200, metadata);
    }
    if (init.method === "DELETE") {
        if (!current) return reply(404);
        if (expected !== null && expected !== current.generation) return reply(412);
        objects.delete(key);
        return reply(200);
    }
    if (url.searchParams.has("prefix")) {
        const prefix = url.searchParams.get("prefix");
        return reply(200, { items: [...objects.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })) });
    }
    if (current && url.searchParams.get("alt") === "media") return new Response(current.body);
    return current ? reply(200, current) : reply(404);
}
function worker(supabase) {
    const exports = {};
    const modules = {
        "@/lib": { supabase },
        "zod": { z: { toJSONSchema: () => ({}) } },
        "google-auth-library": { GoogleAuth: class {
            async getClient() { return { getAccessToken: async () => ({ token: "fake" }) }; }
        } },
    };
    vm.runInNewContext(code, {
        exports, require: (name) => modules[name] || {},
        process: { env: {
            GOOGLE_AI_BATCH_BUCKET: "test-bucket",
            GOOGLE_AI_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "test@example.invalid", private_key: "fake" }),
        } },
        URL, Headers, Response, fetch: fakeFetch, Date: Clock, console,
    }, { filename: "lib/ai/googleBatchAnalysis.ts" });
    return exports.__leaseTest;
}
async function test() {
    const a = worker(), b = worker();
    const [aLease, bLease] = await Promise.all([
        a.acquireBatchCollectionLease("job-1"),
        b.acquireBatchCollectionLease("job-1"),
    ]);
    assert.equal(Number(!!aLease) + Number(!!bLease), 1, "only one collector owns the job");
    const owner = aLease ? a : b, contender = aLease ? b : a, first = aLease || bLease;
    assert.equal(await contender.acquireBatchCollectionLease("job-1"), null, "active lease blocks second collector");
    await owner.releaseBatchCollectionLease(first);
    const next = await contender.acquireBatchCollectionLease("job-1");
    assert.ok(next, "released lease is reusable");

    now += 10 * 60_000 + 1;
    const recovered = await owner.acquireBatchCollectionLease("job-1");
    assert.ok(recovered, "expired lock recovers after an invocation dies");
    assert.notEqual(recovered.generation, next.generation);
    await contender.releaseBatchCollectionLease(next);
    assert.equal(await contender.acquireBatchCollectionLease("job-1"), null,
        "stale owner must not delete replacement lock");
    await owner.releaseBatchCollectionLease(recovered);
    assert.ok(await contender.acquireBatchCollectionLease("job-1"), "current owner can release its lock");
    assert.ok(await a.acquireBatchCollectionLease("job-2"), "unrelated batch can run in parallel");
    console.log("Google batch collector lease regression tests passed");
}
function makeSupabase(rows) {
    return {
        from(table) {
            assert.equal(table, "conversations");
            let id;
            let patch;
            const filter = {};
            const chain = {
                select: () => chain,
                update: (values) => { patch = values; return chain; },
                eq(field, value) {
                    if (field === "id") id = value;
                    else filter[field] = value;
                    return chain;
                },
                is: () => chain,
                lt: () => chain,
                async maybeSingle() { return { data: rows.get(id) ?? null }; },
                async range() { return { data: [] }; },
                order: () => chain,
                not: () => chain,
                then(resolve) {
                    const row = rows.get(id);
                    if (row && Object.entries(filter).every(([field, value]) => row[field] === value)) {
                        Object.assign(row, patch);
                    }
                    return Promise.resolve({ error: null }).then(resolve);
                },
            };
            return chain;
        },
        async rpc(name, { p_conversation_id: id, p_error: error }) {
            assert.equal(name, "record_conversation_analysis_failure");
            const row = rows.get(id);
            assert.equal(row.analysis_status, "processing");
            row.analysis_failure_count += 1;
            row.analysis_status = "pending";
            row.analysis_error = error;
            row.analysis_claimed_at = null;
            row.analysis_failed_at = new Clock().toISOString();
            now += 15;
            return { data: [{ failure_count: row.analysis_failure_count, retry_scheduled: true }] };
        },
    };
}

async function testCollectionProgress() {
    const jobId = "batch-checked";
    const root = "engravida/analysis";
    const input = root + "/input/test/input.jsonl";
    const output = root + "/output/test/predictions.jsonl";
    const progressKey = root + "/processed/collector-progress/" + jobId + ".json";
    const marker = root + "/processed/" + jobId + ".json";
    const claimedAt = new Clock().toISOString();
    now += 1_000;
    const job = {
        name: "projects/test/locations/test/batchPredictionJobs/" + jobId,
        displayName: "engravida-analysis-whatsapp-test",
        state: "JOB_STATE_SUCCEEDED",
        createTime: new Clock().toISOString(),
        inputConfig: { gcsSource: { uris: ["gs://test-bucket/" + input] } },
        outputInfo: { gcsOutputDirectory: "gs://test-bucket/" + root + "/output/test" },
    };
    const ids = ["first", "second", "newer-claim", "missing", "stale-missing"];
    objects.set(input, { body: ids.map((id) => JSON.stringify({ custom_id: id })).join("\n") });
    objects.set(output, {
        body: ["first", "first", "second", "newer-claim", "unexpected"]
            .map((id) => JSON.stringify({ custom_id: id, status: "test model failure" }))
            .join("\n"),
    });

    now += 1_000;
    const rows = new Map([...ids, "unexpected"].map((id) => [id, {
        analysis_status: "processing",
        analysis_failure_count: 0,
        analysis_claimed_at: (id.startsWith("newer") || id.startsWith("stale")) ? new Clock().toISOString() : claimedAt,
        analysis_failed_at: null,
        analysis_error: null,
        conversation_analysis_id: null,
    }]));
    const supabase = makeSupabase(rows);
    const paused = await worker(supabase).collectJob(job, jobId, marker, now + 10);
    assert.equal(paused.checkpointed, true);
    assert.equal(JSON.parse(objects.get(progressKey).body).outputOffsets[output], 1);
    assert.equal(objects.has(marker), false);
    assert.equal(objects.has(output), true);
    assert.equal(rows.get("first").analysis_failure_count, 1);
    assert.equal(rows.get("second").analysis_failure_count, 0);

    // A separate invocation resumes the same job from the saved cursor.
    const resumed = await worker(supabase).collectJob(job, jobId, marker, now + 1_000);
    assert.equal(resumed.status, "JOB_STATE_SUCCEEDED");
    assert.equal(rows.get("first").analysis_failure_count, 1, "duplicate output must not count twice");
    assert.equal(rows.get("second").analysis_failure_count, 1);
    assert.equal(rows.get("missing").analysis_status, "pending");
    assert.equal(rows.get("newer-claim").analysis_failure_count, 0);
    assert.equal(rows.get("stale-missing").analysis_status, "processing");
    assert.equal(rows.get("unexpected").analysis_failure_count, 0);
    assert.equal(objects.has(marker), true);
    assert.equal(objects.has(progressKey), false);
    assert.equal(objects.has(output), false);

    // Simulate a crash after recording a failure but before saving the cursor.
    objects.set(input, { body: JSON.stringify({ custom_id: "first" }) });
    objects.set(output, { body: JSON.stringify({ custom_id: "first", status: "test model failure" }) });
    await worker(supabase).collectJob(job, jobId, marker, now + 1_000);
    assert.equal(rows.get("first").analysis_failure_count, 1, "replaying a job must not spend another retry");

    const submission = await worker(supabase).runGoogleBatchAnalysis({ platform: "instagram", limit: 100 });
    assert.equal(submission.submitted.reason, "no_pending_conversations");
    console.log("Google batch checkpoint, resume, replay and separate submission tests passed");
}

test().then(testCollectionProgress).catch((error) => { console.error(error); process.exitCode = 1; });

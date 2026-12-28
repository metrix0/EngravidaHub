// scripts/test-zernio-ad-sync.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync("lib/zernio/client.ts", "utf8");
const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;

function load(handler) {
    let now = 1_800_000_000_000;
    const calls = [];
    const exports = {};
    vm.runInNewContext(js, {
        exports, require, Headers, AbortSignal, URL,
        process: { env: { ZERNIO_API_KEY: "test" } },
        Date: { now: () => now },
        setTimeout: (resolve, delay) => { now += delay; resolve(); },
        console: { warn() {} },
        fetch: async (url, init) => {
            calls.push({ path: new URL(url).pathname + new URL(url).search, at: now, method: init.method });
            return handler(url, calls.length);
        },
    });
    return { api: exports, calls };
}
const reply = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

(async () => {
    const { api, calls } = load((url, n) => {
        if (n === 1) return reply({ ads: [{ id: "zernio-a", platformAdId: "a", name: "A" }], pagination: { pages: 2 } });
        if (n === 2) return reply({ error: "limit" }, 429, { "Retry-After": "12" });
        if (n === 3) return reply({ ads: [{ _id: "zernio-b", platformAdId: "b", name: "B" }], pagination: { pages: 2 } });
        return reply({ ad: { id: "zernio-c", platformAdId: "c", name: "C" }, media: [] });
    });
    const request = api.createZernioAdSyncRequest();
    const ads = await api.listZernioAdsForSync(["a", "b"], request);
    assert.equal(ads.get("a").name, "A");
    assert.equal(ads.get("b").name, "B");
    assert.equal(ads.get("a").id, "zernio-a");
    assert.equal(ads.get("b").id, "zernio-b");
    assert.match(calls[0].path, /source=all.*page=1/);
    assert.equal(calls[1].path, calls[2].path);
    assert.equal(calls[1].at - calls[0].at, 8000);
    assert.equal(calls[2].at - calls[1].at, 12000);
    const [ad] = await Promise.all([api.getZernioAd("c", request), api.getZernioAdMedia("c", request)]);
    assert.equal(ad.id, "zernio-c");
    assert.equal(calls[3].at - calls[2].at, 8000);
    assert.equal(calls[4].at - calls[3].at, 8000);

    const reserved = load((url, n) => reply({ ad: { name: "A" } }, 200, n === 1 ? {
        "X-RateLimit-Remaining": "10", "X-RateLimit-Reset": "1800000020",
    } : {}));
    const background = reserved.api.createZernioAdSyncRequest();
    await reserved.api.getZernioAd("a", background);
    await reserved.api.getZernioAd("b", background);
    assert.equal(reserved.calls[1].at - reserved.calls[0].at, 21000);

    const blocked = load(() => reply({ error: "limit" }, 429, { "Retry-After": "120" }));
    const limited = blocked.api.createZernioAdSyncRequest();
    await assert.rejects(blocked.api.getZernioAd("a", limited), /budget exhausted/);
    await assert.rejects(blocked.api.getZernioAdMedia("a", limited), /budget exhausted/);
    assert.equal(blocked.calls.length, 1);
    await assert.rejects(blocked.api.getZernioAd("a"), /limit/);
    assert.equal(blocked.calls.length, 2, "ordinary requests never inherit background retry or queue");
    console.log("PASS Zernio ad sync: pagination, pacing, Retry-After, quota reserve, bounded deferral, foreground isolation.");
})().catch(error => { console.error(error); process.exitCode = 1; });

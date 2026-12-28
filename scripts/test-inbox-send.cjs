const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, mocks = {}, globals = {}, suffix = '') {
    const exports = {};
    const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    vm.runInNewContext(source + suffix, {
        exports, require: name => name in mocks ? mocks[name] : require(name),
        AbortSignal, console, Date, Intl, URL, URLSearchParams, process, performance, setTimeout, crypto: require("node:crypto").webcrypto, ...globals,
    }, { filename: file });
    return exports;
}

const detail = messages => ({ item: {
    id: 'thread-1', thread_id: 'thread-1', item_type: 'thread',
    responsible: 'Atendente', messages, notes: [],
} });
const response = data => ({ ok: true, json: async () => data });
const saved = { id: 'saved-1', text: 'Olá', sender_type: 'attendant', sent_at: new Date().toISOString() };

async function cacheRace(confirmBeforeReload) {
    let resolveReload, resolveSend;
    const api = load('lib/inbox/inboxApi.ts', { '@/lib/inbox/tagAssignments': load('lib/inbox/tagAssignments.ts') }, {
        fetch: async (url, init) => {
            if (init.method === 'POST') return new Promise(resolve => { resolveSend = resolve; });
            if (!resolveReload) return new Promise(resolve => { resolveReload = resolve; });
            return response(detail([]));
        },
    });
    const seed = api.fetchInboxThread('thread-1');
    resolveReload(response(detail([])));
    await seed;
    resolveReload = null;
    const reload = api.fetchInboxThread('thread-1');
    const send = api.sendInboxMessage({ itemId: 'thread-1', itemType: 'thread', text: 'Olá' });
    if (confirmBeforeReload) {
        resolveSend(response({ ok: true, message: saved, thread_id: 'thread-1', reopened: false, persisted: true }));
        await send;
    }
    resolveReload(response(detail([])));
    const stale = await reload;
    assert.equal(stale.item.messages.length, 1, 'stale history must not erase an outgoing message');
    if (!confirmBeforeReload) {
        resolveSend(response({ ok: true, message: saved, thread_id: 'thread-1', reopened: false, persisted: true }));
        await send;
    }
    const current = await api.fetchInboxThread('thread-1');
    assert.equal(current.item.messages.length, 1);
    assert.equal(current.item.messages[0].id, saved.id);
}

async function persistenceRetry(failures, social = true) {
    let attempts = 0;
    const externalIds = [];
    const dbError = { code: '', message: 'TypeError: fetch failed' };
    const supabase = { async rpc(name, args) {
        assert.equal(name, 'persist_zernio_message');
        attempts += 1;
        externalIds.push(args.p_message.external_id);
        return attempts <= failures
            ? { data: null, error: dbError }
            : { data: { message: saved }, error: null };
    }, from() {
        let write = false;
        const query = new Proxy({}, { get(_, key) {
            if (key === 'then') return (resolve, reject) => Promise.resolve().then(() => {
                if (!write) return { data: { sequence_index: 2 }, error: null };
                attempts += 1;
                return attempts <= failures
                    ? { data: null, error: dbError }
                    : { data: saved, error: null };
            }).then(resolve, reject);
            return (...args) => {
                if (key === 'upsert') { write = true; externalIds.push(args[0].external_id); }
                return query;
            };
        } });
        return query;
    } };
    const route = load('app/api/inbox/threads/[threadId]/messages/route.ts', {
        'next/server': {},
        '@/lib/attendants/getCurrentAttendantFromRequest': {},
        '@/lib/blip/sendBlipTextMessage': {},
        '@/lib/supabase/client': { supabase },
        '@/lib/zernio/client': {},
        '@/lib/inbox/sendRequest': {},
        '@/lib/inbox/whatsappTransfer': { WHATSAPP_TRANSFER_TEMPLATE_URL: 'https://example.test/transfer' },
        '@/lib/inbox/replyWindow': load('lib/inbox/replyWindow.ts'),
        '@/lib/zernio/messageText': load('lib/zernio/messageText.ts', { '@/lib/zernio/client': {} }),
    }, { setTimeout: callback => { callback(); } }, '\nexports.persistSentMessage = persistSentMessage;');
    const result = await route.persistSentMessage({
        thread: { id: 'thread-1', client_id: social ? null : 'client-1', instagram_user_id: social ? 'social-1' : null },
        attendantName: 'Atendente', text: 'Olá', sentAt: saved.sent_at,
        externalId: 'zernio:already-sent', externalContactId: null, externalThreadId: 'remote-thread',
    });
    assert.equal(attempts, social ? Math.min(failures + 1, 3) : 1);
    assert.equal(result.ok, social ? failures < 3 : failures === 0);
    assert.ok(externalIds.every(id => id === 'zernio:already-sent'), 'retry only persists the same accepted message');
}

async function incomingDuringSend() {
    let resolveSend;
    let snapshot = detail([]);
    const api = load('lib/inbox/inboxApi.ts', { '@/lib/inbox/tagAssignments': load('lib/inbox/tagAssignments.ts') }, {
        fetch: async (url, init) => init?.method === 'POST'
            ? new Promise(resolve => { resolveSend = resolve; })
            : response(snapshot),
    });
    await api.fetchInboxThread('thread-1');
    const send = api.sendInboxMessage({ itemId: 'thread-1', itemType: 'thread', text: 'Olá' });
    const inbound = { id: 'inbound-1', text: 'Resposta', sender_type: 'client' };
    snapshot = detail([inbound, saved]);
    const refreshed = await api.fetchInboxThread('thread-1', 'thread', { force: true });
    assert.equal(refreshed.item.messages.length, 3, 'inbound update must retain the pending outgoing message');
    assert.equal(refreshed.item.messages[0].id, 'inbound-1');
    resolveSend(response({ ok: true, message: saved, thread_id: 'thread-1', reopened: false, persisted: true }));
    await send;
    const confirmed = await api.fetchInboxThread("thread-1");
    assert.equal(confirmed.item.messages.length, 2, "provider confirmation must deduplicate an echo seen during refresh");
    snapshot = detail([inbound, saved, { id: 'inbound-2', text: 'Outra resposta', sender_type: 'client' }]);
    const afterSend = await api.fetchInboxThread('thread-1', 'thread', { force: true });
    assert.equal(afterSend.item.messages.length, 3, 'post-send cache TTL must not hide incoming messages');
}

async function queuedSendAndStaleHistory() {
    let snapshot = detail([]);
    const posted = [];
    const api = load('lib/inbox/inboxApi.ts', { '@/lib/inbox/tagAssignments': load('lib/inbox/tagAssignments.ts') }, {
        fetch: async (_url, init) => {
            if (init?.method !== 'POST') return response(snapshot);
            posted.push(JSON.parse(init.body).text);
            return response({ ok: true, message: saved, thread_id: 'thread-1', reopened: false });
        },
    });
    await api.fetchInboxThread('thread-1');
    let release;
    const waitFor = new Promise(resolve => { release = resolve; });
    const send = api.sendInboxMessage({ itemId: 'thread-1', itemType: 'thread', text: 'Olá', waitFor });
    const cached = api.getCachedInboxThread('thread-1', 'thread').item.messages;
    assert.equal(cached[0].local_send_state, 'sending');
    assert.equal(posted.length, 0, 'a queued reply is visible before it reaches the provider');
    release();
    await send;
    const stale = await api.fetchInboxThread('thread-1', 'thread', { force: true });
    assert.equal(stale.item.messages[0].id, saved.id, 'a post-confirmation stale refresh keeps the sent bubble');
    assert.equal(stale.item.messages[0].local_send_state, undefined);
    snapshot = detail([saved]);
    const fresh = await api.fetchInboxThread('thread-1', 'thread', { force: true });
    assert.equal(fresh.item.messages.length, 1);
}

async function acceptedBeforeHistory() {
    let snapshot = detail([]);
    const api = load('lib/inbox/inboxApi.ts', { '@/lib/inbox/tagAssignments': load('lib/inbox/tagAssignments.ts') }, {
        fetch: async (_url, init) => init?.method === 'POST'
            ? response({ ok: true, message: null, thread_id: 'thread-1', reopened: false, persisted: false, provider_external_id: 'expected' })
            : response(structuredClone(snapshot)),
    });
    await api.fetchInboxThread('thread-1');
    await api.sendInboxMessage({ itemId: 'thread-1', itemType: 'thread', text: 'Olá' });
    snapshot = detail([{ ...saved, id: 'other-send', external_id: 'different' }]);
    const stale = await api.fetchInboxThread('thread-1', 'thread', { force: true });
    assert.equal(stale.item.messages.length, 2, 'an unrelated message with identical text does not replace the accepted bubble');
    assert.equal(stale.item.messages[1].local_send_state, 'accepted');
    snapshot = detail([...snapshot.item.messages, { ...saved, external_id: 'expected' }]);
    const fresh = await api.fetchInboxThread('thread-1', 'thread', { force: true });
    assert.equal(fresh.item.messages.length, 2);
    assert.equal(fresh.item.messages[1].id, saved.id);
}

async function rollbackKeepsIncoming() {
    let resolveSend;
    let snapshot = detail([]);
    const api = load('lib/inbox/inboxApi.ts', { '@/lib/inbox/tagAssignments': load('lib/inbox/tagAssignments.ts') }, {
        fetch: async (_url, init) => init?.method === 'POST'
            ? new Promise(resolve => { resolveSend = resolve; })
            : response(snapshot),
    });
    await api.fetchInboxThread('thread-1');
    const send = api.sendInboxMessage({ itemId: 'thread-1', itemType: 'thread', text: 'Olá' });
    snapshot = detail([{ id: 'incoming', text: 'Resposta', sender_type: 'client' }]);
    await api.fetchInboxThread('thread-1', 'thread', { force: true });
    resolveSend({ ok: false, status: 422, json: async () => ({ error: 'Rejected', send_state: 'failed' }) });
    await assert.rejects(send, /Rejected/);
    const messages = api.getCachedInboxThread('thread-1', 'thread').item.messages;
    assert.equal(messages.length, 1);
    assert.equal(messages[0].id, 'incoming');
}

async function lostResponse() {
    const requests = [];
    let attempts = 0;
    const api = load('lib/inbox/inboxApi.ts', { '@/lib/inbox/tagAssignments': load('lib/inbox/tagAssignments.ts') }, {
        setTimeout: callback => callback(),
        fetch: async (url, init) => {
            requests.push(JSON.parse(init.body));
            attempts++;
            if (attempts === 1) throw new TypeError('Failed to fetch');
            if (attempts === 2) return { ok: true, status: 202, headers: new Headers(), json: async () => ({ ok: false, send_state: 'pending' }) };
            return response({ ok: true, message: saved, thread_id: 'thread-1', reopened: false, persisted: true, send_state: 'sent' });
        },
    });
    const result = await api.postInboxSend('thread-1', { text: 'Olá', item_type: 'thread' });
    assert.equal(result.message.id, saved.id);
    assert.equal(new Set(requests.map(request => request.submission_id)).size, 1);
    assert.equal(requests.length, 3);
}

async function unresolvedSend() {
    const ids = [];
    let complete = false;
    const api = load('lib/inbox/inboxApi.ts', { '@/lib/inbox/tagAssignments': load('lib/inbox/tagAssignments.ts') }, {
        setTimeout: callback => callback(),
        fetch: async (url, init) => {
            ids.push(JSON.parse(init.body).submission_id);
            return complete ? response({ ok: true, message: saved, thread_id: 'thread-1', reopened: false })
                : { ok: true, status: 202, headers: new Headers(), json: async () => ({ ok: false, send_state: 'pending' }) };
        },
    });
    let failure;
    try { await api.postInboxSend('thread-1', { text: 'Olá' }); } catch (error) { failure = error; }
    assert.ok(failure instanceof api.InboxSendUncertainError);
    complete = true;
    assert.equal((await failure.verify()).message.id, saved.id);
    assert.equal(new Set(ids).size, 1);
    assert.equal(ids.length, 7);
}

async function slowInstagramConfirmation(completes) {
    const submissions = new Set();
    let elapsed = 0;
    let originalRequest = true;
    let verifyingCalls = 0;
    const api = load('lib/inbox/inboxApi.ts', { '@/lib/inbox/tagAssignments': load('lib/inbox/tagAssignments.ts') }, {
        performance: { now: () => elapsed },
        setTimeout: (callback, delay) => { elapsed += delay; callback(); },
        fetch: async (_url, init) => {
            submissions.add(JSON.parse(init.body).submission_id);
            if (originalRequest) {
                originalRequest = false;
                elapsed += 15_000;
                throw new DOMException('The original request timed out', 'TimeoutError');
            }
            if (completes && elapsed >= 82_909) {
                return response({ ok: true, message: saved, thread_id: 'thread-1', send_state: 'sent' });
            }
            return new Response(JSON.stringify({ ok: false, send_state: 'pending' }), {
                status: 202,
                headers: { 'X-Inbox-Send-Verification': 'extended' },
            });
        },
    });
    const send = api.postInboxSend('thread-1', { text: 'Olá' }, () => { verifyingCalls++; });
    if (completes) {
        assert.equal((await send).message.id, saved.id);
        assert.ok(elapsed >= 82_909 && elapsed < 91_000);
    } else {
        await assert.rejects(send, api.InboxSendUncertainError);
        assert.ok(elapsed >= 125_000 && elapsed <= 145_000);
    }
    assert.equal(verifyingCalls, 1);
    assert.equal(submissions.size, 1);
}

function mockLedger() {
    const records = new Map();
    const messages = [];
    const db = { from(table) {
        const filters = [];
        let operation = 'select', patch;
        const query = {
            insert(value) {
                if (records.has(value.id)) return Promise.resolve({ error: { code: '23505' } });
                records.set(value.id, { ...value });
                return Promise.resolve({ error: null });
            },
            select() { return query; },
            eq(key, value) { filters.push(row => row[key] === value); return query; },
            in(key, values) { filters.push(row => values.includes(row[key])); return query; },
            update(value) { operation = 'update'; patch = value; return query; },
            maybeSingle() { return Promise.resolve({ data: rows()[0] ?? null, error: null }); },
            then(resolve, reject) {
                const matched = rows();
                if (operation === 'update') matched.forEach(row => Object.assign(row, patch));
                return Promise.resolve({ data: matched, error: null }).then(resolve, reject);
            },
        };
        function rows() { return (table === 'messages' ? messages : [...records.values()]).filter(row => filters.every(f => f(row))); }
        return query;
    } };
    return { db, messages, records };
}
const nextResponse = { json: (payload, init = {}) => ({ status: init.status ?? 200, headers: new Headers(init.headers), json: async () => payload }) };

async function durableSubmission() {
    const { db, messages, records } = mockLedger();
    const background = [];
    const ledger = load('lib/inbox/sendRequest.ts', {
        'next/server': { NextResponse: nextResponse, after: task => background.push(task) },
        '@/lib/supabase/client': { supabase: db },
    });
    const submissionId = 'request-1';
    let providerCalls = 0, complete;
    const waiting = new Promise(resolve => { complete = resolve; });
    const params = { submissionId, attendantId: 'attendant-1', itemId: 'thread-1', itemType: 'thread', fingerprintInput: { text: 'Olá' },
        execute: async checkpoint => {
            providerCalls++;
            await waiting;
            await checkpoint('thread-1', false, 1, ['external-1']);
            messages.push({ ...saved, thread_id: 'thread-1', external_id: 'external-1' });
            return nextResponse.json({ ok: true, message: saved, thread_id: 'thread-1', reopened: false, persisted: true });
        } };
    const first = ledger.runInboxSendRequest(params);
    const concurrent = await ledger.runInboxSendRequest(params);
    assert.equal((await concurrent.json()).send_state, 'pending');
    assert.equal(providerCalls, 1);
    complete();
    assert.equal((await (await first).json()).message.id, saved.id);
    assert.equal(background.length, 1);
    assert.equal(records.get(submissionId).response, undefined, 'the send can return before the final ledger write');
    const replay = await ledger.runInboxSendRequest(params);
    assert.equal((await replay.json()).message.id, saved.id);
    await background[0]();
    assert.equal(records.get(submissionId).response.message.id, saved.id);
    assert.equal(providerCalls, 1);
    const mismatched = await ledger.runInboxSendRequest({ ...params, attendantId: 'another-attendant' });
    assert.equal(mismatched.status, 409);
    assert.equal(providerCalls, 1);
}

async function recoverExactProviderIds() {
    const { db, messages } = mockLedger();
    const ledger = load('lib/inbox/sendRequest.ts', { 'next/server': { NextResponse: nextResponse }, '@/lib/supabase/client': { supabase: db } });
    let providerCalls = 0;
    const params = { submissionId: 'request-2', attendantId: 'attendant-1', itemId: 'thread-1', itemType: 'thread', fingerprintInput: { text: 'Olá' },
        execute: async checkpoint => {
            providerCalls++;
            await checkpoint('thread-1', false, 2, ['external-1', 'external-2']);
            return ledger.pendingInboxSendResponse();
        } };
    await ledger.runInboxSendRequest(params);
    messages.push({ ...saved, thread_id: 'thread-1', external_id: 'wrong-id' });
    messages.push({ ...saved, thread_id: 'thread-1', external_id: 'external-1' });
    assert.equal((await (await ledger.runInboxSendRequest(params)).json()).send_state, 'pending');
    messages.push({ ...saved, id: 'saved-2', thread_id: 'thread-1', external_id: 'external-2' });
    const recovered = await (await ledger.runInboxSendRequest(params)).json();
    assert.equal(recovered.send_state, 'sent');
    assert.equal(recovered.messages.length, 2);
    assert.equal(recovered.messages[1].id, 'saved-2');
    assert.equal(providerCalls, 1);
}

async function confirmedRejection() {
    const { db } = mockLedger();
    const ledger = load('lib/inbox/sendRequest.ts', { 'next/server': { NextResponse: nextResponse }, '@/lib/supabase/client': { supabase: db } });
    let providerCalls = 0;
    const params = { submissionId: 'request-3', attendantId: 'attendant-1', itemId: 'thread-1', itemType: 'thread', fingerprintInput: { attachment: 'file' },
        execute: async () => { providerCalls++; return nextResponse.json({ ok: false, error: 'Rejected' }, { status: 422 }); } };
    const first = await ledger.runInboxSendRequest(params);
    assert.equal((await first.json()).send_state, 'failed');
    const replay = await ledger.runInboxSendRequest(params);
    assert.equal(replay.status, 422);
    assert.equal(providerCalls, 1);
}

async function humanAgentReplyWindow() {
    const { getInboxReplyState } = load("lib/inbox/replyWindow.ts");
    const now = Date.parse("2026-12-10T20:00:00Z");
    const hour = 3600000;
    for (const isSocial of [true, false]) {
        for (const [age, allowed, humanAgent] of [
            [0, true, false], [24 * hour - 1, true, false],
            [24 * hour, isSocial, isSocial], [24 * hour + 1, isSocial, isSocial],
            [7 * 24 * hour - 1, isSocial, isSocial], [7 * 24 * hour, false, false],
            [8 * 24 * hour, false, false],
        ]) {
            const result = getInboxReplyState(new Date(now - age).toISOString(), isSocial, now);
            assert.equal(result.canReply, allowed);
            assert.equal(result.humanAgent, humanAgent);
            assert.equal(result.windowEndsAt, new Date(now - age + (isSocial ? 168 : 24) * hour).toISOString());
        }
        for (const invalid of [null, "", "invalid"]) {
            const result = getInboxReplyState(invalid, isSocial, now);
            assert.equal(result.canReply, false);
            assert.equal(result.humanAgent, false);
        }
    }
    const calls = [];
    const client = load("lib/zernio/client.ts", {}, {
        Headers, AbortSignal, process: { env: { ZERNIO_API_KEY: "test-only" } },
        fetch: async (url, init) => {
            calls.push({ url, payload: JSON.parse(init.body) });
            return { ok: true, text: async () => JSON.stringify({ data: { messageId: "test-id", sentAt: new Date(now).toISOString() } }) };
        },
    });
    for (const humanAgent of [false, true]) {
        for (const message of [{ message: "Teste" }, { attachmentUrl: "https://example.com/test.png", attachmentType: "image" }, { message: "Part 1" }, { message: "Part 2" }]) {
            const result = await client.sendZernioInboxMessage({ conversationId: "test-thread", accountId: "test-account", ...message, humanAgent });
            assert.equal(result.id, "test-id");
            const { payload } = calls.at(-1);
            assert.equal(payload.accountId, "test-account");
            for (const [key, value] of Object.entries(message)) assert.equal(payload[key], value);
            assert.equal(payload.messagingType, humanAgent ? "MESSAGE_TAG" : undefined);
            assert.equal(payload.messageTag, humanAgent ? "HUMAN_AGENT" : undefined);
        }
    }
    console.log("PASS: reply window boundaries, invalid timestamps, normal and Human Agent Zernio text/media/parts");
}

async function humanAgentSendRoute() {
    const hour = 3600000;
    const now = Date.parse("2026-12-10T20:00:00Z");
    class FixedDate extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    }
    const scenarios = [
        { channel: "Instagram", age: 1, calls: 1 },
        { channel: "Instagram", age: 48, calls: 1, tagged: true },
        { channel: "Facebook", age: 1, calls: 1 },
        { channel: "Facebook", age: 48, calls: 1, tagged: true },
        { channel: "Instagram", age: 48, calls: 3, tagged: true, long: true },
        { channel: "Instagram", age: 1, calls: 3, long: true },
        { channel: "Instagram", age: 48, calls: 1, tagged: true, attachment: true },
        { channel: "Facebook", age: 48, calls: 1, tagged: true, attachment: true },
        { channel: "Instagram", age: 1, calls: 1, attachment: true },
        { channel: "Instagram", age: 48, calls: 1, tagged: true, closed: true },
        { channel: "Facebook", age: 48, calls: 1, tagged: true, closed: true },
        { channel: "Instagram", age: 48, calls: 1, tagged: true, closed: true, reject: true, status: 502 },
        { channel: "Instagram", age: 1, calls: 1, unavailable: true, status: 202 },
        { channel: "Facebook", age: 1, calls: 1, unavailable: true, status: 202 },
        { channel: "Instagram", age: 168, calls: 0, status: 409 },
        { channel: "Facebook", age: 169, calls: 0, closed: true, status: 409 },
        { channel: "Instagram", age: 169, calls: 0, attachment: true, status: 409 },
        { channel: "Instagram", age: 48, calls: 0, offline: true, status: 403 },
        { channel: "Instagram", age: null, calls: 0, status: 409 },
        { channel: "WhatsApp", age: 48, calls: 0, status: 409 },
        { channel: "WhatsApp", age: 1, calls: 0, blipCalls: 1 },
    ];
    for (const scenario of scenarios) {
        const social = scenario.channel !== "WhatsApp";
        const calls = [], persisted = [], updates = [], blipCalls = [];
        const providerSignals = [], instagramTimeouts = [];
        const thread = { id: "thread-test", client_id: social ? null : "client-test", instagram_user_id: social ? "social-test" : null, status: scenario.closed ? "closed" : "open", source: social ? "zernio" : "blip", channel: scenario.channel, assigned_attendant_id: "attendant-test", last_client_message_at: scenario.age === null ? null : new Date(now - scenario.age * hour).toISOString(), external_thread_id: "remote-test", external_account_id: "account-test" };
        const conversation = { id: "conversation-test", thread_id: thread.id, client_id: thread.client_id, instagram_user_id: thread.instagram_user_id };
        const client = load("lib/zernio/client.ts", {}, {
            Headers, AbortSignal, process: { env: { ZERNIO_API_KEY: "test-only" } },
            fetch: async (url, init) => {
                calls.push(JSON.parse(init.body));
                providerSignals.push(init.signal);
                if (scenario.unavailable) return { ok: false, status: 503, text: async () => JSON.stringify({ code: "temporarily_unavailable" }) };
                return scenario.reject ? { ok: false, status: 403, text: async () => JSON.stringify({ error: "Rejected by test provider" }) } : { ok: true, text: async () => JSON.stringify({ data: { messageId: "msg-" + calls.length, sentAt: new Date(now).toISOString() } }) };
            },
        });
        const supabase = {
            from(table) {
                let patch = null, message = null;
                const query = {
                    select() { return query; }, eq() { return query; }, or() { return query; }, limit() { return query; }, order() { return query; },
                    update(value) { patch = value; return query; }, upsert(value) { message = value; return query; },
                    async maybeSingle() {
                        if (patch) { updates.push(patch.status); Object.assign(thread, patch); return { data: { id: thread.id }, error: null }; }
                        return { data: table === "thread" ? { ...thread } : table === "conversations" ? conversation : table === "clients" ? { phone: "5511999999999" } : { sequence_index: 0 }, error: null };
                    },
                    async single() { persisted.push(message); return { data: { ...message, id: "saved" }, error: null }; },
                    then(resolve, reject) { return query.maybeSingle().then(resolve, reject); },
                }; return query;
            },
            async rpc(name, args) { assert.equal(name, "persist_zernio_message"); persisted.push(args.p_message); return { data: { message: { id: "saved-" + persisted.length, ...args.p_message } }, error: null }; },
            storage: { from() { return { createSignedUrl: async () => ({ data: { signedUrl: "https://example.test/image.png" }, error: null }), remove: async () => ({ error: null }) }; } },
        };
        class MockBlipError extends Error {}
        const api = load("app/api/inbox/threads/[threadId]/messages/route.ts", {
            "next/server": { NextResponse: nextResponse },
            "@/lib/attendants/getCurrentAttendantFromRequest": { getCurrentAttendantFromRequest: async () => ({ attendant: { id: "attendant-test", name: "QA", active: true, is_online: !scenario.offline } }) },
            "@/lib/blip/sendBlipTextMessage": { BlipApiError: MockBlipError, BlipConfigurationError: MockBlipError, sendBlipTextMessage: async input => { blipCalls.push(input); return { id: "blip-test", to: "test", debug: { response: { status: 200 } }, delivery: { state: "accepted" } }; } },
            "@/lib/supabase/client": { supabase }, "@/lib/zernio/client": client,
            "@/lib/inbox/sendRequest": { runInboxSendRequest: async ({ execute }) => execute(async () => {}), pendingInboxSendResponse: () => nextResponse.json({}, { status: 202 }) },
            "@/lib/inbox/whatsappTransfer": { WHATSAPP_TRANSFER_TEMPLATE_URL: "https://example.test/transfer" },
            "@/lib/inbox/replyWindow": load("lib/inbox/replyWindow.ts", {}, { Date: FixedDate }),
            "@/lib/zernio/messageText": load("lib/zernio/messageText.ts", { "@/lib/zernio/client": client }),
        }, {
            Date: FixedDate,
            AbortSignal: { timeout: ms => { instagramTimeouts.push(ms); return AbortSignal.timeout(ms); } },
            console: { info() {}, error() {} },
        });
        const body = { text: scenario.long ? "x".repeat(2100) : "QA test", item_type: scenario.closed ? "conversation" : "thread",
            ...(scenario.attachment ? { action: "send_attachment", attachment: { path: "thread-test/qa.png", name: "qa.png", mime_type: "image/png", size: 100 } } : {}),
            ...(scenario.offline ? {} : { submission_id: "12345678-1234-4123-8123-123456789012" }),
        };
        const result = await api.POST({ method: "POST", url: "http://localhost:3001/api/inbox/threads/test/messages", json: async () => body }, { params: Promise.resolve({ threadId: scenario.closed ? conversation.id : thread.id }) });
        assert.equal(result.status, scenario.status ?? 200, JSON.stringify(scenario));
        assert.equal(calls.length, scenario.calls, JSON.stringify(scenario));
        assert.deepEqual(instagramTimeouts, scenario.channel === "Instagram" && scenario.calls ? [125_000] : []);
        if (scenario.channel === "Instagram") assert.ok(providerSignals.every(signal => signal === providerSignals[0]));
        assert.equal(result.headers.get("X-Inbox-Send-Verification"), scenario.channel === "Instagram" && scenario.unavailable ? "extended" : null);
        assert.equal(blipCalls.length, scenario.blipCalls ?? 0);
        for (const payload of calls) {
            assert.equal(payload.messageTag, scenario.tagged ? "HUMAN_AGENT" : undefined);
            assert.equal(payload.messagingType, scenario.tagged ? "MESSAGE_TAG" : undefined);
            if (scenario.attachment) assert.equal(payload.attachmentType, "image");
        }
        assert.equal(persisted.length, scenario.reject || scenario.unavailable ? 0 : scenario.calls + (scenario.blipCalls ?? 0));
        assert.equal(updates.join(","), scenario.closed && scenario.calls ? (scenario.reject ? "open,closed" : "open") : "");
        if (scenario.long) assert.equal(calls.map(c => c.message).join(""), body.text);
    }
    console.log("PASS: " + scenarios.length + " actual POST-route scenarios (mocked DB/provider)");
}

async function humanAgentDetailRoute() {
    const hour = 3600000;
    const now = Date.parse("2026-12-10T20:00:00Z");
    class FixedDate extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    }
    let count = 0;
    for (const channel of ["Instagram", "Facebook", "WhatsApp"]) {
        const social = channel !== "WhatsApp";
        for (const closed of [false, true]) {
            for (const age of [1, 24, 48, 167, 168, null]) {
                const at = age === null ? null : new Date(now - age * hour).toISOString();
                const thread = {
                    id: "test-thread", channel, source: social ? "zernio" : "blip", status: closed ? "closed" : "open",
                    instagram_user_id: social ? "test-social" : null, client_id: social ? null : "test-client",
                    assigned_attendant_id: "test-attendant", last_client_message_at: at, unread_count: 0,
                    last_message_at: new Date(now).toISOString(), last_message_text: "QA",
                    latest_conversation_id: "test-conversation",
                    messages: [{ ...saved, sent_at: new Date(now).toISOString() }],
                };
                const conversation = { ...thread, id: "test-conversation", thread_id: thread.id, started_at: new Date(now - 200 * hour).toISOString(), ended_at: new Date(now - hour).toISOString() };
                const supabase = { from(table) {
                    let older = false;
                    const q = {
                        select(columns) {
                            if (table === "thread" && !closed) assert.match(columns, /messages!messages_thread_id_fkey/);
                            return q;
                        },
                        eq() { return q; }, or() { return q; }, limit() { return q; }, order() { return q; }, is() { return q; },
                        lt() { older = true; return q; },
                        async maybeSingle() { return { data: older ? null : table === "thread" ? thread : conversation, error: null }; },
                        then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); },
                    };
                    return q;
                } };
                const api = load("app/api/inbox/threads/[threadId]/route.ts", {
                    "next/server": { NextResponse: nextResponse },
                    "@/lib/attendants/getCurrentAttendantFromRequest": { getCurrentAttendantFromRequest: async () => ({ attendant: { id: "test-attendant", is_online: true } }) },
                    "@/lib/messages/preservedMessage": { isPreservedMessageText: () => false },
                    "@/lib/supabase/client": { supabase },
                    "@/lib/inbox/replyWindow": load("lib/inbox/replyWindow.ts", {}, { Date: FixedDate }),
                }, { Date: FixedDate });
                const result = await api.GET({ url: "http://localhost:3001/api/inbox/threads/test?item_type=" + (closed ? "conversation" : "thread") }, { params: Promise.resolve({ threadId: closed ? conversation.id : thread.id }) });
                assert.equal(result.status, 200);
                const item = (await result.json()).item;
                assert.equal(item.can_reply, age !== null && age < (social ? 168 : 24), [channel, closed, age].join(" "));
                assert.equal(item.reply_window_ends_at, at === null ? null : new Date(Date.parse(at) + (social ? 168 : 24) * hour).toISOString());
                assert.equal(item.status, closed ? "closed" : "open");
                if (!closed) assert.equal(item.messages[0].id, saved.id);
                count++;
            }
        }
    }
    console.log("PASS: " + count + " actual GET-detail route window scenarios (mocked DB)");
}

function optimisticContactTags() {
    const { applyInboxTagChanges } = load('lib/inbox/tagAssignments.ts');
    const a = { id: 'a', name: 'Alfa', color: 'blue' };
    const b = { id: 'b', name: 'Beta', color: 'green' };
    const c = { id: 'c', name: 'Gama', color: 'red' };
    const item = { id: 'thread', instagram_user_id: 'contact', tags: [a], messages: [{ id: 'new' }], unread: 2 };
    const add = { contactId: 'contact', tag: b, assigned: true };
    const remove = { contactId: 'contact', tag: a, assigned: false };
    const ids = value => JSON.stringify(value.tags.map(tag => tag.id));
    assert.equal(ids(applyInboxTagChanges(item, [add])), '["a","b"]');
    assert.equal(ids(applyInboxTagChanges(item, [add, remove])), '["b"]');
    assert.equal(ids(applyInboxTagChanges(item, [remove])), '[]');
    assert.equal(applyInboxTagChanges(item, []), item);
    assert.equal(ids(item), '["a"]');
    assert.equal(ids(applyInboxTagChanges({ ...item, tags: [a, c] }, [add, remove])), '["b","c"]');
    assert.equal(applyInboxTagChanges(item, [add]).messages, item.messages);
    assert.equal(applyInboxTagChanges(item, [add]).unread, 2);
    assert.equal(applyInboxTagChanges(item, [{ ...add, contactId: 'other' }]), item);
    assert.equal(ids(applyInboxTagChanges({ ...item, tags: [a, b] }, [add])), '["a","b"]');
    assert.equal(applyInboxTagChanges({ ...item, tags: [a, { ...b, color: 'pink' }] }, [add]).tags[1].color, 'pink');
    console.log('PASS: 11 optimistic contact-tag assertions');
}

(async () => {
    optimisticContactTags();
    await humanAgentReplyWindow();
    await humanAgentDetailRoute();
    await humanAgentSendRoute();
    await durableSubmission();
    await recoverExactProviderIds();
    await confirmedRejection();
    await lostResponse();
    await unresolvedSend();
    await slowInstagramConfirmation(true);
    await slowInstagramConfirmation(false);
    await cacheRace(true);
    await cacheRace(false);
    await incomingDuringSend();
    await queuedSendAndStaleHistory();
    await acceptedBeforeHistory();
    await rollbackKeepsIncoming();
    await persistenceRetry(0);
    await persistenceRetry(1);
    await persistenceRetry(2);
    await persistenceRetry(3);
    await persistenceRetry(1, false);
    console.log('Inbox send: 18 regression scenarios passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

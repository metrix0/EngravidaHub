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
        console, Date, Intl, URL, URLSearchParams, process, setTimeout, crypto: require("node:crypto").webcrypto, ...globals,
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
    const api = load('lib/inbox/inboxApi.ts', {}, {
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
    const api = load('lib/inbox/inboxApi.ts', {}, {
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

async function lostResponse() {
    const requests = [];
    let attempts = 0;
    const api = load('lib/inbox/inboxApi.ts', {}, {
        setTimeout: callback => callback(),
        fetch: async (url, init) => {
            requests.push(JSON.parse(init.body));
            attempts++;
            if (attempts === 1) throw new TypeError('Failed to fetch');
            if (attempts === 2) return { ok: true, status: 202, json: async () => ({ ok: false, send_state: 'pending' }) };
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
    const api = load('lib/inbox/inboxApi.ts', {}, {
        setTimeout: callback => callback(),
        fetch: async (url, init) => {
            ids.push(JSON.parse(init.body).submission_id);
            return complete ? response({ ok: true, message: saved, thread_id: 'thread-1', reopened: false })
                : { ok: true, status: 202, json: async () => ({ ok: false, send_state: 'pending' }) };
        },
    });
    let failure;
    try { await api.postInboxSend('thread-1', { text: 'Olá' }); } catch (error) { failure = error; }
    assert.ok(failure instanceof api.InboxSendUncertainError);
    complete = true;
    assert.equal((await failure.verify()).message.id, saved.id);
    assert.equal(new Set(ids).size, 1);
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
const nextResponse = { json: (payload, init = {}) => ({ status: init.status ?? 200, json: async () => payload }) };

async function durableSubmission() {
    const { db, messages } = mockLedger();
    const ledger = load('lib/inbox/sendRequest.ts', { 'next/server': { NextResponse: nextResponse }, '@/lib/supabase/client': { supabase: db } });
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
    await first;
    const replay = await ledger.runInboxSendRequest(params);
    assert.equal((await replay.json()).message.id, saved.id);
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

(async () => {
    await durableSubmission();
    await recoverExactProviderIds();
    await confirmedRejection();
    await lostResponse();
    await unresolvedSend();
    await cacheRace(true);
    await cacheRace(false);
    await incomingDuringSend();
    await persistenceRetry(0);
    await persistenceRetry(1);
    await persistenceRetry(2);
    await persistenceRetry(3);
    await persistenceRetry(1, false);
    console.log('Inbox send: 13 regression scenarios passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

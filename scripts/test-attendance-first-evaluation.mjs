import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const calls = [];
const claims = [];
const attendedAt = '2026-12-17T09:21:38-03:00';
const source = readFileSync(new URL('../lib/schedules/cliniSysSchedulesIntoSupabaseAndAds.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
vm.runInNewContext(compiled + '\nexports.sendAttendanceConversion = sendAttendanceConversion;', {
    exports, console, process, Date,
    require: name => {
        if (name === 'crypto') return require(name);
        if (name.endsWith('/sendScheduleConversionOnce')) return { sendScheduleConversionOnce: async input => {
            claims.push([input.platform, input.eventType, input.scheduleId]);
            return input.send();
        } };
        if (name.endsWith('/sendMetaEvents')) return { sendMetaEvents: async input => { calls.push(['meta', input]); return { ok: true }; } };
        if (name.endsWith('/sendGoogleEvents')) return { sendGoogleEvents: async input => { calls.push(['google', input]); return { ok: true }; } };
        if (name.startsWith('@/')) return {};
        throw new Error(`Unexpected dependency: ${name}`);
    },
});
for (const [procedure, expectedSource] of [
    ['1ª Avaliação de Reprodução Humana - presencial', 'physical_store'],
    ['1ª Avaliação de Reprodução Humana - online', 'other'],
    ['1° avaliação de reprodução humana - online', 'other'],
    ['1ª Avaliação de Reprodução Humana - ON-LINE', 'other'],
    ['1ª Avaliação de Reprodução Humana - presencial / online', 'other'],
    ['Primeira avaliação de reprodução humana', 'other'],
    ['1a Avaliacao de Reproducao Humana', 'other'],
]) {
    calls.length = 0; claims.length = 0;
    await exports.sendAttendanceConversion({ schedule: { procedure_name: procedure }, client: { id: 'qa' }, scheduleId: 'qa-schedule', attendedAt });
    assert.deepEqual(calls.map(([platform]) => platform), ['meta', 'google'], procedure);
    assert.equal(claims.length, 2);
    assert.ok(claims.every(([, type, id]) => type === 'attendance' && id === 'qa-schedule'));
    assert.equal(calls[0][1].events[0].meta_event_name, 'FindLocation');
    assert.equal(calls[0][1].events[0].occurred_at, attendedAt);
    assert.equal(calls[0][1].attendance_action_source, expectedSource);
    assert.equal(calls[1][1].attendance_action_source, undefined);
}
for (const procedure of [null, '', 'Reavaliação de Reprodução Humana - presencial',
    'Avaliação de Reprodução Humana - online', 'Avaliação de Ciclo - Online',
    '1º USG - Preparo de endométrio', 'Transferência de embriões descongelados (TED)',
    'Contato com Paciente', '2ª Avaliação de Reprodução Humana']) {
    calls.length = 0; claims.length = 0;
    const result = await exports.sendAttendanceConversion({ schedule: { procedure_name: procedure }, client: { id: 'qa' }, scheduleId: 'qa-schedule' });
    assert.equal(calls.length, 0, String(procedure));
    assert.equal(claims.length, 0, 'Skipped procedures must not consume delivery claims');
    assert.equal(result.meta.skipped, true);
    assert.equal(result.google.skipped, true);
}
console.log('PASS: first evaluations sent to Meta/Google; returns, procedures and unknown types skipped before delivery claims.');

const senderSource = readFileSync(new URL('../lib/ads/meta/sendMetaEvents.ts', import.meta.url), 'utf8');
const senderCompiled = ts.transpileModule(senderSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const senderExports = {};
const payloads = [];
let clientTracking = null;
const db = {
    from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: clientTracking }) }) }),
        insert: () => ({ select: async () => ({ data: [{ id: 'qa-event' }] }) }),
        update: () => ({ in: async () => ({ error: null }) }),
    }),
};
vm.runInNewContext(senderCompiled, {
    exports: senderExports, console: { log() {}, error() {} }, Date,
    process: { env: { META_PIXEL_ID: 'test-pixel', META_ACCESS_TOKEN: 'test-token' } },
    fetch: async (_url, options) => {
        payloads.push(JSON.parse(options.body));
        return { ok: true, json: async () => ({ events_received: 1 }) };
    },
    require: name => {
        if (name === 'crypto') return require(name);
        if (name === '@/lib') return { supabase: db };
        if (name.endsWith('/hasSentMonthlyScheduleConversion')) return { hasSentMonthlyScheduleConversion: async () => false };
        throw new Error(`Unexpected dependency: ${name}`);
    },
});
for (const [type, eventName, source, expectedSource] of [
    ['attendance', 'FindLocation', 'physical_store', 'physical_store'],
    ['attendance', 'FindLocation', 'other', 'other'],
    ['attendance', 'FindLocation', undefined, 'other'],
    ['lead', 'CompleteRegistration', 'physical_store', 'chat'],
    ['schedule', 'Schedule', undefined, 'chat'],
]) {
    const result = await senderExports.sendMetaEvents({
        events: [{ type, meta_event_name: eventName, occurred_at: '2026-12-17T12:00:00Z', confidence: 1 }],
        phone: '5511999990000', client_id: 'qa', schedule_id: 'qa-schedule',
        attendance_action_source: source,
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    const payload = payloads.at(-1).data[0];
    assert.equal(payload.action_source, expectedSource);
    assert.equal(payload.event_name, eventName);
    assert.equal(payload.event_id, `qa-schedule:${type}`);
    assert.equal(payload.event_time, Date.parse('2026-12-17T12:00:00Z') / 1000);
}
console.log('PASS: Meta attendance source mapping and unchanged lead/schedule payloads.');

const tintimSource = readFileSync(new URL('../lib/tintim/attribution.ts', import.meta.url), 'utf8');
const tintimCompiled = ts.transpileModule(tintimSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const tintimExports = {};
vm.runInNewContext(tintimCompiled, { exports: tintimExports, require, Date });

const visitedAt = '2026-12-17T08:05:04.321-03:00';
const visit = {
    created_isoformat: visitedAt,
    params: { fbclid: 'synthetic-click-id', _fbp: 'fb.1.1797505504321.12345' },
    meta: { remote_addr: '192.0.2.1', http_user_agent: { raw: 'SyntheticBrowser/1.0' } },
};
const fbc = `fb.1.${Date.parse(visitedAt)}.synthetic-click-id`;
const storedCookie = 'fb.1.1797505504321.original-click-id';
assert.equal(tintimExports.extractTintimClientTracking({ visit }).fbc, fbc);
assert.equal(tintimExports.extractTintimClientTracking({ visit, _fbc: storedCookie }).fbc, storedCookie);
assert.equal(tintimExports.extractTintimClientTracking({ visit: { ...visit, created_isoformat: null } }).fbc, null);
assert.equal(tintimExports.extractTintimClientTracking({ visit, fbclid: 'other-click-id' }).fbc, null);

const sendAttendance = () => senderExports.sendMetaEvents({
    events: [{ type: 'attendance', meta_event_name: 'FindLocation', occurred_at: attendedAt, confidence: 1 }],
    phone: '5511999990000', client_id: 'qa', schedule_id: 'qa-schedule',
});
clientTracking = tintimExports.extractTintimClientTracking({ visit });
assert.equal((await sendAttendance()).ok, true);
const sentUserData = payloads.at(-1).data[0].user_data;
assert.equal(sentUserData.fbc, fbc);
assert.equal(sentUserData.fbp, visit.params._fbp);
assert.equal(sentUserData.client_ip_address, visit.meta.remote_addr);
assert.equal(sentUserData.client_user_agent, visit.meta.http_user_agent.raw);

clientTracking = { fbclid: 'legacy-click-without-visit-timestamp' };
assert.equal((await sendAttendance()).ok, true);
assert.equal(payloads.at(-1).data[0].user_data.fbc, undefined);
console.log('PASS: TinTim visit time and existing cookies feed CAPI without fabricating timestamps for legacy click IDs.');

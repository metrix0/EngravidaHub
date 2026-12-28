// scripts/test-social-chatbot.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const crypto = require("node:crypto");

function load(file, mocks = {}, globals = {}) {
    const exports = {};
    const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInNewContext(source, {
        exports, require: name => name in mocks ? mocks[name] : require(name),
        AbortSignal, console, Date, Intl, URL, URLSearchParams, process, setTimeout, Buffer,
        ...globals,
    }, { filename: file });
    return exports;
}
const config = { env: { CHATBOT_ENABLED: "true", BLIP_CHATBOT_WEBHOOK_SECRET: "qa-secret", NODE_ENV: "test" } };
const now = Date.parse("2026-12-18T01:01:00Z");
class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
}
const fakeConsole = { error() {}, info() {}, warn() {} };
const globals = { process: config, Date: FixedDate, console: fakeConsole };
const response = (reply = "Resposta", action = "reply", options = []) => ({
    ok: true, reply, action, stage: "infertilidade", options,
});
const queryResponse = (data = null, error = null) => ({ data, error });
const transport = { zernioExternalMessageId: value => "zernio:" + value };
const splitter = load("lib/zernio/messageText.ts", { "@/lib/zernio/client": transport });
const windowModule = load("lib/inbox/replyWindow.ts", {}, globals);
const reelModule = load("lib/messages/instagramReel.ts", {}, globals);
const incoming = (platform = "instagram", extra = {}) => ({
    platform, channel: platform === "instagram" ? "Instagram" : "Facebook",
    sender_type: "client", text: "Olá", sent_at: new Date(now).toISOString(),
    external_thread_id: "remote-thread", external_account_id: "account",
    ...extra,
});

function harness(scenario = {}) {
    const calls = { process: [], sends: [], tracking: [], claims: [], releases: [], marked: [], persisted: [] };
    const message = incoming(scenario.platform);
    const queue = (scenario.claims ?? [{ status: "ready", messages: [{ text: message.text }], phone: null }, { status: "skip" }]).slice();
    let sendChecks = 0;
    const supabase = {
        rpc(name, args) {
            if (name === "claim_social_chatbot_turn") {
                calls.claims.push(args);
                return Promise.resolve(queryResponse(queue.shift() ?? { status: "skip" }, scenario.claimError ? { code: "test" } : null));
            }
            if (name === "can_send_social_chatbot_turn") {
                sendChecks++;
                return Promise.resolve(queryResponse(scenario.blockAt === sendChecks ? null : {
                    channel: message.channel, external_thread_id: message.external_thread_id,
                    external_account_id: message.external_account_id, last_client_message_at: scenario.expired
                        ? new Date(now - 25 * 3600000).toISOString() : message.sent_at,
                }));
            }
            if (name === "persist_zernio_message") {
                calls.persisted.push(args);
                return Promise.resolve(queryResponse({ message: { id: "saved-" + calls.persisted.length } },
                    scenario.persistFail ? { code: "test" } : null));
            }
            if (name === "record_chatbot_attendance") {
                calls.tracking.push(args);
                return { abortSignal: async () => queryResponse(null, scenario.trackFail ? { code: "test" } : null) };
            }
            throw new Error("Unexpected RPC: " + name);
        },
        from(table) {
            let patch;
            const q = {
                select() { return q; }, eq() { return q; }, gte() { return q; },
                order() { return q; }, limit() { return q; },
                update(value) { patch = value; return q; },
                async maybeSingle() {
                    return queryResponse(table === "chatbot_attendance_conversations"
                        ? (scenario.previous ? { id: "prior", stage: scenario.previous.stage, status: "active" } : null)
                        : { options: scenario.previous?.options ?? [] });
                },
                then(resolve, reject) {
                    if (table === "chatbot_social_state") calls.releases.push(patch);
                    else if (table === "messages") calls.marked.push(patch);
                    return Promise.resolve(queryResponse()).then(resolve, reject);
                },
            };
            return q;
        },
    };
    const runtime = load("lib/chatbot/runtime.ts", { "@/lib/supabase/client": { supabase } }, globals);
    const chatbot = load("lib/chatbot/socialChatbot.ts", {
        "@/lib/chatbot/processChatbotMessage": { processChatbotMessage: async input => {
            calls.process.push(input);
            if (scenario.processFail) throw new Error("model");
            return scenario.processor ? scenario.processor(input) : scenario.response ?? response();
        } },
        "@/lib/chatbot/runtime": runtime,
        "@/lib/inbox/replyWindow": windowModule,
        "@/lib/supabase/client": { supabase },
        "@/lib/zernio/client": { sendZernioInboxMessage: async input => {
            calls.sends.push(input);
            if (scenario.sendFail) throw new Error("provider");
            return { id: "out-" + calls.sends.length, sentAt: message.sent_at };
        } },
        "@/lib/zernio/messageText": splitter,
        "@/lib/messages/instagramReel": reelModule,
    }, globals);
    return { calls, chatbot, runtime, message, run: () => chatbot.handleSocialChatbotMessage("thread", "message", message) };
}

async function main() {
    const basic = harness();
    for (const value of [undefined, "", "false", " FALSE ", "typo", "0"]) {
        config.env.CHATBOT_ENABLED = value;
        assert.equal(basic.runtime.isChatbotEnabled(), false);
        assert.equal(basic.chatbot.shouldHandleSocialChatbotMessage(basic.message), false);
        await basic.run();
    }
    assert.equal(basic.calls.claims.length, 0, "disabled must not access the database");
    config.env.CHATBOT_ENABLED = " TRUE ";
    assert.equal(basic.runtime.isChatbotEnabled(), true);
    assert.equal(basic.chatbot.socialChatbotNightStart(new Date("2026-12-18T00:59:59Z")), null);
    assert.equal(basic.chatbot.socialChatbotNightStart(new Date("2026-12-18T01:00:00Z")), "2026-12-18T01:00:00.000Z");
    assert.equal(basic.chatbot.socialChatbotNightStart(new Date("2026-12-18T09:59:59Z")), "2026-12-18T01:00:00.000Z");
    assert.equal(basic.chatbot.socialChatbotNightStart(new Date("2026-12-18T10:00:00Z")), null);
    for (const extra of [
        { sender_type: "attendant" }, { edit: { count: 1 } }, { text: "[Áudio enviado]" },
        { text: "Reel do Instagram: https://www.instagram.com/reel/Example_123/" },
        { text: "[Mensagem do Instagram]" }, { text: " " }, { external_account_id: "" },
        { sent_at: "2026-12-18T00:59:59Z" }, { sent_at: "2026-12-18T01:05:00Z" },
        { sent_at: "invalid" },
    ]) assert.equal(basic.chatbot.shouldHandleSocialChatbotMessage(incoming("instagram", extra)), false);
    assert.equal(basic.chatbot.shouldHandleSocialChatbotMessage(incoming()), true);
    const captionedReel = "See this\nReel do Instagram: https://www.instagram.com/reel/Example_123/";
    assert.equal(basic.chatbot.shouldHandleSocialChatbotMessage(incoming("instagram", { text: captionedReel })), true);
    const reelHarness = harness({ claims: [{ status: "ready", messages: [{ text: captionedReel }], phone: null }, { status: "skip" }] });
    await reelHarness.run();
    assert.equal(reelHarness.calls.process[0].message, "See this");
    for (const platform of ["instagram", "facebook"]) {
        const h = harness({ platform });
        await h.run();
        assert.equal(h.calls.process.length, 1);
        assert.equal(h.calls.process[0].sessionKey, platform + ":thread");
        assert.equal(h.calls.sends.length, 1);
        assert.equal(h.calls.sends[0].humanAgent, false);
        assert.equal(h.calls.sends[0].conversationId, "remote-thread");
        assert.equal(h.calls.sends[0].accountId, "account");
        assert.equal(h.calls.persisted[0].p_message.external_id,
            platform === "facebook" ? "zernio:facebook:out-1" : "zernio:out-1");
        assert.equal(h.calls.marked[0].sender_type, "bot");
        assert.equal(h.calls.tracking.length, 1);
        assert.equal(h.calls.releases[0].handed_off, false);
    }
    const options = [{ id: "schedule:slot:valid", label: "Terça 14:00" }, { id: "schedule:cancel", label: "Cancelar" }];
    const schedule = harness({
        claims: [{ status: "ready", messages: [{ text: "1" }], phone: "5511999999999" }, { status: "skip" }],
        previous: { stage: "congelamento", options }, response: response("Selecione", "show_menu", options),
    });
    await schedule.run();
    assert.equal(schedule.calls.process[0].message, options[0].id);
    assert.equal(schedule.calls.process[0].stage, "congelamento");
    assert.equal(schedule.calls.process[0].phone, "5511999999999");
    assert.match(schedule.calls.sends[0].message, /1\. Terça 14:00/);
    assert.ok(!schedule.calls.sends[0].message.includes("schedule:slot"));
    assert.equal(schedule.chatbot.resolveSocialChatbotOption("2", options), options[1].id);
    assert.equal(schedule.chatbot.resolveSocialChatbotOption("Terça 14:00", options), options[0].id);
    assert.equal(schedule.chatbot.resolveSocialChatbotOption("30", options), "30");
    assert.equal(schedule.chatbot.resolveSocialChatbotOption("Quero outro horário", options), "Quero outro horário");

    const burst = harness({ claims: [
        { status: "ready", messages: [{ text: "Primeira" }, { text: "Segunda" }], phone: null },
        { status: "ready", messages: [{ text: "Terceira" }], phone: null },
        { status: "skip" },
    ] });
    await burst.run();
    assert.deepEqual(burst.calls.process.map(x => x.message), ["Primeira\nSegunda", "Terceira"]);
    assert.equal(burst.calls.sends.length, 2);

    const long = harness({ response: response("😀".repeat(1600)) });
    await long.run();
    assert.equal(long.calls.sends.length, 4);
    assert.ok(long.calls.sends.every(x => x.message.length <= 1000));
    assert.equal(long.calls.sends.map(x => x.message).join(""), "😀".repeat(1600));

    for (const scenario of [
        { claims: [{ status: "busy" }], calls: 0, processed: 0 },
        { claimError: true, calls: 0, processed: 0 },
        { blockAt: 1, calls: 0, processed: 0 },
        { blockAt: 2, calls: 0, processed: 1 },
        { expired: true, calls: 0, processed: 0 },
        { processFail: true, calls: 0, processed: 1 },
        { claims: [{ status: "ready", messages: [{ text: "x".repeat(2001) }], phone: null }], calls: 0, processed: 0 },
        { trackFail: true, calls: 1, processed: 1 },
        { sendFail: true, calls: 1, processed: 1 },
        { persistFail: true, calls: 1, processed: 1 },
        { response: response("Encaminhando", "queue_human"), calls: 1, processed: 1 },
    ]) {
        const h = harness(scenario);
        await h.run();
        assert.equal(h.calls.sends.length, scenario.calls, JSON.stringify(scenario));
        assert.equal(h.calls.process.length, scenario.processed, JSON.stringify(scenario));
        if (h.calls.releases.length) assert.equal(h.calls.releases[0].handed_off, true, JSON.stringify(scenario));
        if (scenario.persistFail) assert.equal(h.calls.persisted.length, 3, "retry database only");
    }
    console.log("PASS: social chatbot flags, 22:00–07:00 boundaries, both channels, session isolation, options, split messages, burst drain, handoff, human window, and fail-closed delivery");
    await sharedProcessor();
    await approvedPriceFormatting();
    await webhooks();
}

async function approvedPriceFormatting() {
    const message = "Estou com dificuldade para engravidar, vocês podem me ajudar?";
    const modelReply = [
        "Sim. A Engravida é uma clínica de reprodução humana assistida onde investigamos as causas da dificuldade para engravidar e indicamos a medicação ou o tratamento mais adequado para cada caso.",
        "O ideal é passar em uma consulta com um médico especialista em reprodução humana.",
        "A consulta para o casal custa R$ 300,00 no dia ou R$ 250,00 com pagamento antecipado, com direito a um retorno em até 90 dias; pode ser presencial ou online.",
        "Você gostaria de agendar uma consulta?",
    ].join(" ");
    const candidate = {
        intent: "answer",
        stage: "infertilidade",
        reply: modelReply,
        knowledge_ids: ["infertilidade:zxc", "infertilidade:sdf-invest", "infertilidade:ideal", "infertilidade:wer"],
        awaiting_schedule_interest: true,
        subject: "Dificuldade para engravidar",
    };
    class FakeOpenAI {
        responses = { create: async () => ({ output_text: JSON.stringify(candidate) }) };
    }
    const { routeOutOfHoursChatbot } = load("lib/chatbot/outOfHoursChatbot.ts", {
        openai: { default: FakeOpenAI },
        "@/lib/chatbot/knowledgeBase": load("lib/chatbot/knowledgeBase.ts"),
    }, { ...globals, process: { env: { OPENAI_API_KEY: "test" } } });

    const replay = () => routeOutOfHoursChatbot({ message, stage: "menu", allowScheduling: true });
    const accepted = await replay();
    assert.equal(accepted.route, "ai", "The captured fertility reply should pass currency validation");
    assert.equal(accepted.reply, modelReply);

    for (const reply of [
        modelReply.replace("R$ 250,00", "R$ 250,50"),
        modelReply.replace("R$ 300,00", "R$ 90,00"),
        modelReply.replace("90 dias", "91 dias"),
    ]) {
        candidate.reply = reply;
        assert.equal((await replay()).route, "fallback", reply);
    }

    candidate.knowledge_ids = ["infertilidade:asd"];
    candidate.reply = "O valor da FIV é de 12000 reais.";
    assert.equal((await replay()).route, "ai");
    for (const reply of ["O valor da FIV é de 12001 reais.", "A taxa é de 225%.", "A dose é de 226 UI."]) {
        candidate.reply = reply;
        assert.equal((await replay()).route, "fallback", reply);
    }
    console.log("PASS: captured fertility reply is accepted; altered prices, days, percentages and doses are rejected");
}

async function sharedProcessor() {
    const states = new Map();
    const empty = () => ({ clarification_pending: false, awaiting_schedule_interest: false, history: [] });
    const scheduling = new Map();
    const engine = load("lib/chatbot/outOfHoursChatbot.ts", {
        "@/lib/chatbot/knowledgeBase": { CHATBOT_KNOWLEDGE_SOURCE: "**teste**=Informação aprovada" },
    }, globals);
    const phone = load("lib/clients/phoneIdentity.ts");
    const { processChatbotMessage } = load("lib/chatbot/processChatbotMessage.ts", {
        "@/lib/clients/phoneIdentity": phone,
        "@/lib/chatbot/outOfHoursChatbot": engine,
        "@/lib/chatbot/conversationState": {
            loadChatbotConversationState: async key => states.get(key) ?? empty(),
            resetChatbotConversationState: async key => states.delete(key),
            saveChatbotConversationState: async (key, state) => states.set(key, state),
        },
        "@/lib/chatbot/scheduling": {
            hasActiveChatbotSchedulingSession: async key => scheduling.has(key),
            resetChatbotSchedulingSession: async key => scheduling.delete(key),
            startChatbotScheduling: async input => {
                scheduling.set(input.sessionKey, input);
                return { ...response("Escolha a unidade", "show_menu", [{ id: "schedule:unit:qa", label: "Unidade QA" }]), scheduling: { active: true } };
            },
            handleChatbotScheduling: async ({ sessionKey, message }) => {
                assert.ok(scheduling.has(sessionKey));
                return response("Escolhida: " + message);
            },
        },
    }, globals);
    const wa = await processChatbotMessage({ message: "__initial__", sessionKey: "whatsapp:qa" });
    assert.equal(wa.initial_prompt, true);
    assert.match(wa.reply, /Assistente Virtual/);
    const socialReplies = [];
    for (const platform of ["instagram", "facebook"]) {
        const h = harness({ platform, processor: processChatbotMessage,
            claims: [{ status: "ready", messages: [{ text: "atendente" }], phone: null }] });
        await h.run();
        assert.equal(h.calls.tracking[0].p_action, "queue_human");
        assert.equal(h.calls.releases[0].handed_off, true);
        socialReplies.push(h.calls.sends[0].message);
    }
    const waHandoff = await processChatbotMessage({ message: "atendente", sessionKey: "whatsapp:qa" });
    assert.equal(waHandoff.action, "queue_human");
    assert.equal(socialReplies[0], waHandoff.reply);
    assert.equal(socialReplies[1], waHandoff.reply);
    const clarify = await processChatbotMessage({ message: "incompreensível", sessionKey: "instagram:clarify" });
    assert.equal(clarify.action, "reply");
    const handoff = await processChatbotMessage({ message: "incompreensível", sessionKey: "instagram:clarify" });
    assert.equal(handoff.action, "queue_human");
    const start = await processChatbotMessage({ message: "common:schedule", sessionKey: "facebook:schedule" });
    assert.equal(start.action, "show_menu");
    const choose = await processChatbotMessage({ message: "schedule:unit:qa", sessionKey: "facebook:schedule" });
    assert.equal(choose.reply, "Escolhida: schedule:unit:qa");
    const ended = await processChatbotMessage({ message: "tchau", sessionKey: "facebook:schedule" });
    assert.equal(ended.action, "end_conversation");
    assert.equal(scheduling.has("facebook:schedule"), false);
    console.log("PASS: real shared processor and deterministic engine produce identical WhatsApp, Instagram and Messenger handoff; clarification, scheduling dispatch and session termination");
}

async function webhooks() {
    let callbacks, duplicates, processCalls, trackingCalls, savedCalls;
    const next = { json: (body, init = {}) => ({ body, status: init.status ?? 200 }) };
    const supabase = { rpc: async () => {
        savedCalls++;
        return queryResponse({ duplicate: duplicates, message: { id: "saved" }, thread_id: "thread", instagram_user_id: "user" });
    } };
    const route = load("app/api/(webhooks)/zernio/route.ts", {
        "next/server": { NextResponse: next, after: cb => callbacks.push(cb) },
        "@/lib/importers/zernio/parseZernioWebhook": load("lib/importers/zernio/parseZernioWebhook.ts", {
            "@/lib/zernio/client": transport,
            "@/lib/messages/instagramReel": reelModule,
        }, globals),
        "@/lib/importers/zernio/validateAttachment": load("lib/importers/zernio/validateAttachment.ts", {}, globals),
        "@/lib/supabase/client": { supabase },
        "@/lib/zernio/client": { isZernioConfigured: () => true, getZernioWebhookSigningKey: () => "key" },
        "@/lib/chatbot/socialChatbot": {
            shouldHandleSocialChatbotMessage: harness().chatbot.shouldHandleSocialChatbotMessage,
            handleSocialChatbotMessage: async () => processCalls++,
        },
    }, globals);
    for (const scenario of [
        { event: "message.received", enabled: true, expected: 1 },
        { event: "message.received", enabled: false, expected: 0 },
        { event: "message.received", enabled: true, duplicate: true, expected: 0 },
        { event: "message.received", enabled: true, test: true, expected: 0 },
        { event: "message.sent", enabled: true, expected: 0 },
        { event: "message.received", enabled: true, outgoing: true, expected: 0 },
        { event: "message.received", enabled: true, badSignature: true, expected: 0 },
    ]) {
        callbacks = []; processCalls = 0; savedCalls = 0; duplicates = !!scenario.duplicate;
        config.env.CHATBOT_ENABLED = String(scenario.enabled);
        const raw = JSON.stringify({
            event: scenario.event, test: scenario.test,
            account: { id: "account", platform: "instagram" },
            conversation: { platformConversationId: "remote-thread", participantId: "participant" },
            message: { id: "msg", text: "Olá", platform: "instagram",
                direction: scenario.outgoing ? "outgoing" : "incoming", sentAt: new Date(now).toISOString(),
                sender: { id: "participant" } },
        });
        const signature = crypto.createHmac("sha256", "key").update(raw).digest("hex");
        const result = await route.POST(new Request("https://example.test/api/zernio", {
            method: "POST", body: raw, headers: { "x-zernio-signature": scenario.badSignature ? "bad" : signature },
        }));
        assert.equal(result.status, scenario.badSignature ? 401 : 200);
        assert.equal(savedCalls, scenario.badSignature ? 0 : 1);
        for (const callback of callbacks) await callback();
        assert.equal(processCalls, scenario.expected, JSON.stringify(scenario));
    }

    const blip = load("app/api/(webhooks)/blip/chatbot/route.ts", {
        "next/server": { NextResponse: next },
        "@/lib/chatbot/runtime": {
            isChatbotEnabled: () => config.env.CHATBOT_ENABLED === "true",
            recordChatbotAttendance: async () => trackingCalls++,
        },
        "@/lib/chatbot/processChatbotMessage": {
            buildChatbotSessionKey: phone => "whatsapp:" + phone,
            processChatbotMessage: async () => { processCalls++; return response(); },
        },
    }, globals);
    for (const enabled of [false, true]) {
        config.env.CHATBOT_ENABLED = String(enabled);
        processCalls = 0; trackingCalls = 0;
        const result = await blip.POST(new Request("https://example.test/api/blip/chatbot", {
            method: "POST", body: JSON.stringify({ message: "Olá", phone: "5511999999999" }),
            headers: { "x-chatbot-secret": "qa-secret" },
        }));
        assert.equal(result.status, 200);
        assert.equal(result.body.action, enabled ? "reply" : "continue_flow");
        assert.equal(processCalls, Number(enabled));
        assert.equal(trackingCalls, Number(enabled));
    }
    console.log("PASS: signed Zernio webhook gating, duplicate/echo/test suppression, original Blip disabled and enabled behavior");
}
main().catch(error => { console.error(error); process.exitCode = 1; });

// scripts/test-whatsapp-transfer.ts
import assert from "node:assert/strict";
import { buildWhatsAppTransferUrl, encodeWhatsAppTransferToken, getWhatsAppTransferTemplateUrl } from "../lib/inbox/whatsappTransfer";

const token = "0123456789abcdef0123456789abcdef";
const encoded = encodeWhatsAppTransferToken(token);
const alphabet = "\u200b\u200c\u200d\u2060";
assert.equal(encoded.length, 66);
assert.match(encoded, /^\u2063[\u200b\u200c\u200d\u2060]{64}\u2063$/);
assert.equal(encoded.slice(1, -1).match(/.{2}/g)!.map(pair => (alphabet.indexOf(pair[0]) * 4 + alphabet.indexOf(pair[1])).toString(16)).join(""), token);
assert.doesNotMatch(encoded, /[\ufe00-\ufe0f]/);
const number = "5511949180394";
const instagram = buildWhatsAppTransferUrl(number, "Instagram", token);
assert.equal(instagram.origin, "https://wa.me");
assert.equal(instagram.searchParams.get("text"), "Olá!" + encoded + " Vim pelo Instagram, gostaria de continuar meu atendimento.");
assert.match(buildWhatsAppTransferUrl(number, "Facebook", token).searchParams.get("text")!, /Vim pelo Messenger/);
assert.equal(buildWhatsAppTransferUrl(number).searchParams.get("text"), "Olá! Gostaria de continuar meu atendimento.");
assert.throws(() => encodeWhatsAppTransferToken("bad"));
assert.throws(() => buildWhatsAppTransferUrl("bad"));
const code = "1234567890abcdef";
const text = "Gostaria de agendar uma consulta.";
for (const variant of ["fiv", "congelamento", "lgbt", "laqueadura", "ovodoacao"]) {
    const command = "/whatsapp_novo_" + variant;
    const direct = new URL(getWhatsAppTransferTemplateUrl(command)!);
    assert.equal(direct.origin, "https://wa.me");
    assert.equal(direct.pathname, "/" + number);
    assert.equal(direct.searchParams.get("text"), text);
    const short = new URL(getWhatsAppTransferTemplateUrl(command, code)!);
    assert.equal(short.pathname, "/whatsapp/" + code);
    assert.equal(short.search, "");
    const preview = new URL(getWhatsAppTransferTemplateUrl(command, code, true)!);
    assert.equal(preview.origin, "https://preview-engravida.vercel.app");
    assert.equal(preview.pathname, "/whatsapp/" + code);
    assert.equal(preview.search, "");
    assert.equal(buildWhatsAppTransferUrl(number, null, undefined, variant).searchParams.get("text"), text);
    for (const channel of ["Instagram", "Facebook"]) {
        assert.equal(buildWhatsAppTransferUrl(number, channel, token, variant).searchParams.get("text"), text + encoded);
    }
}
assert.equal(getWhatsAppTransferTemplateUrl("/whatsapp_novo", code), "https://hub.engravida.com.br/whatsapp/" + code);
assert.equal(getWhatsAppTransferTemplateUrl("/whatsapp_novo", code, true), "https://preview-engravida.vercel.app/whatsapp/" + code);
assert.equal(buildWhatsAppTransferUrl(number, "Instagram", token, "").searchParams.get("text"), text + encoded);
assert.equal(getWhatsAppTransferTemplateUrl("/whatsapp_outro", code), null);
assert.equal(buildWhatsAppTransferUrl(number, null, undefined, "unknown").href, buildWhatsAppTransferUrl(number).href);
console.log("PASS WhatsApp transfer: Unicode round-trip, variants, redirect, channel and fallback.");

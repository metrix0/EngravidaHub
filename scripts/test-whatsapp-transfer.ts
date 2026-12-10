// scripts/test-whatsapp-transfer.ts
import assert from "node:assert/strict";
import { buildWhatsAppTransferUrl, encodeWhatsAppTransferToken } from "../lib/inbox/whatsappTransfer";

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
console.log("PASS WhatsApp transfer: Unicode round-trip, redirect, channel and fallback.");

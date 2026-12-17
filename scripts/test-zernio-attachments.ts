// scripts/test-zernio-attachments.ts
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseZernioMessageWebhook } from "../lib/importers/zernio/parseZernioWebhook";
import { validateDownloadedAttachment } from "../lib/importers/zernio/validateAttachment";
import { parseInstagramReelMessage } from "../lib/messages/instagramReel";
import { ChatMessageContent } from "../components/conversations/ChatMessageBubble";

const reel = "https://www.instagram.com/reel/Example_123/";
function parse(attachment: Record<string, unknown>, text = "", platform = "instagram") {
    const parsed = parseZernioMessageWebhook({
        event: "message.received",
        account: { id: "qa-account", platform },
        conversation: { id: "qa-thread", participantId: "qa-client" },
        message: { id: "qa-message", direction: "incoming", text, attachments: [attachment] },
    });
    assert.ok(parsed);
    return parsed;
}

const shared = parse({ type: "video", originalType: "ig_reel", url: reel + "?igsh=tracking" });
assert.equal(shared.attachment, null);
assert.deepEqual(parseInstagramReelMessage(shared.text), { url: reel, caption: "" });
const captioned = parse({ type: "video", originalType: "ig_reel", url: "https://cdn.example.com/video.mp4", payload: { url: reel } }, "See this");
assert.equal(captioned.attachment, null);
assert.deepEqual(parseInstagramReelMessage(captioned.text), { url: reel, caption: "See this" });
assert.equal(parse({ type: "video", url: reel }).attachment, null);
assert.equal(parse({ type: "video", url: reel }, "", "facebook").attachment, null);
assert.equal(parse({ type: "video", url: reel }, reel).text, shared.text);
assert.equal(parse({ type: "video", url: "https://www.instagram.com.evil.example/reel/Example_123/" }).attachment?.type, "video");
assert.equal(parseInstagramReelMessage("Reel do Instagram: javascript:alert(1)"), null);
assert.equal(parseInstagramReelMessage("Reel do Instagram: https://www.instagram.com.evil.example/reel/Example_123/"), null);
for (const platform of ["instagram", "facebook"]) {
    for (const type of ["audio", "video", "image", "file"]) {
        assert.equal(parse({ type, url: "https://cdn.example.com/media" }, "", platform).attachment?.type, type);
    }
}
const bytes = (text: string) => new TextEncoder().encode(text).buffer;
assert.throws(() => validateDownloadedAttachment(bytes("<!DOCTYPE html><html>"), "text/html; charset=utf-8", "video/mp4"));
assert.throws(() => validateDownloadedAttachment(bytes("  <!-- hello --><HTML>"), "video/mp4", "video/mp4"));
assert.throws(() => validateDownloadedAttachment(bytes('{"error":"not found"}'), "application/json", "audio/mpeg"));
assert.doesNotThrow(() => validateDownloadedAttachment(bytes("....ftypisom"), "video/mp4", "video/mp4"));
assert.doesNotThrow(() => validateDownloadedAttachment(bytes("OggS"), "audio/ogg", "audio/ogg"));
assert.doesNotThrow(() => validateDownloadedAttachment(bytes("ID3"), "application/octet-stream", "audio/mpeg"));
assert.doesNotThrow(() => validateDownloadedAttachment(bytes("<html>example"), "text/plain", "text/plain"));
const render = (text: string) => renderToStaticMarkup(React.createElement(ChatMessageContent, { message: { id: "qa", text } }));
assert.match(render(captioned.text), /Abrir Reel no Instagram/);
assert.match(render(captioned.text), /href="https:\/\/www\.instagram\.com\/reel\/Example_123\/"/);
assert.match(render(captioned.text), /See this/);
assert.doesNotMatch(render(shared.text), /<(audio|video)\b/);
for (const [mime, element] of [["audio/ogg", "audio"], ["video/mp4", "video"]]) {
    const params = new URLSearchParams({ path: "qa/media", name: "media", mime_type: mime, size: "100" });
    assert.match(render("Media\n::engravida-attachment::" + params), new RegExp("<" + element + "\\b"));
}
console.log("Zernio attachment regression tests passed");

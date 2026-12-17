// lib/messages/instagramReel.ts
const REEL_LABEL = "Reel do Instagram: ";

export function getInstagramReelUrl(value: string | null | undefined) {
    if (!value) return null;
    try {
        const url = new URL(value);
        if (url.protocol !== "https:" || url.username || url.password || url.port ||
            !["instagram.com", "www.instagram.com", "m.instagram.com"].includes(url.hostname)) {
            return null;
        }
        const match = /^\/(?:reel|reels)\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
        return match ? "https://www.instagram.com/reel/" + match[1] + "/" : null;
    } catch {
        return null;
    }
}

export function instagramReelMessage(url: string, caption = "") {
    const text = caption.trim();
    return [text && getInstagramReelUrl(text) !== url ? text : "", REEL_LABEL + url]
        .filter(Boolean).join("\n");
}

export function parseInstagramReelMessage(text: string) {
    const lines = text.split("\n");
    const last = lines.at(-1) ?? "";
    if (!last.startsWith(REEL_LABEL)) return null;
    const url = getInstagramReelUrl(last.slice(REEL_LABEL.length));
    return url ? { url, caption: lines.slice(0, -1).join("\n") } : null;
}

// lib/inbox/replyWindow.ts
const STANDARD_WINDOW_MS = 24 * 60 * 60 * 1000;
const HUMAN_AGENT_WINDOW_MS = 7 * STANDARD_WINDOW_MS;

export function getInboxReplyState(lastClientMessageAt: string | null, isSocial: boolean, now = Date.now()) {
    const lastMessage = Date.parse(lastClientMessageAt ?? "");
    if (!Number.isFinite(lastMessage) || lastMessage <= 0) {
        return { canReply: false, windowEndsAt: null, humanAgent: false };
    }
    const standardEnd = lastMessage + STANDARD_WINDOW_MS;
    const windowEnd = isSocial ? lastMessage + HUMAN_AGENT_WINDOW_MS : standardEnd;
    const canReply = now < windowEnd;
    return {
        canReply,
        windowEndsAt: new Date(windowEnd).toISOString(),
        humanAgent: isSocial && canReply && now >= standardEnd,
    };
}

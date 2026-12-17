// lib/importers/zernio/parseZernioWebhook.ts
import type { SenderType } from "@/types/message";
import { getInstagramReelUrl, instagramReelMessage } from "@/lib/messages/instagramReel";

import {
    zernioExternalMessageId,
    type ZernioInboxPlatform,
} from "@/lib/zernio/client";

export type ParsedZernioAttachment = {
    type: "image" | "video" | "audio" | "file";
    url: string;
    name: string | null;
};

export type ParsedZernioReferral = {
    ad_id: string | null;
    ref: string | null;
    source: string | null;
    type: string | null;
    ad_title: string | null;
    photo_url: string | null;
    video_url: string | null;
    post_id: string | null;
    campaign_id: string | null;
    campaign_name: string | null;
    ad_set_id: string | null;
    ad_set_name: string | null;
    ad_name: string | null;
};

export type ParsedZernioMessage = {
    platform: ZernioInboxPlatform;
    channel: "Instagram" | "Facebook";
    event_id: string | null;
    sender_type: SenderType;
    sender_name: string | null;
    sender_id: string | null;
    text: string;
    attachment: ParsedZernioAttachment | null;
    referral: ParsedZernioReferral | null;
    social_metadata: Record<string, unknown> | null;
    edit?: { count: number; at: string };
    sent_at: string;
    external_id: string;
    external_thread_id: string;
    external_account_id: string;
    participant_id: string;
    participant_username: string | null;
    participant_name: string | null;
    participant_picture_url: string | null;
};

export function parseZernioMessageWebhook(
    payload: unknown,
): ParsedZernioMessage | null {
    const root = asRecord(payload);
    const event = stringValue(root?.event);
    const isEdit = event === "message.edited";

    if (event !== "message.received" && event !== "message.sent" && !isEdit) {
        return null;
    }

    const message = asRecord(root?.message);
    const conversation = asRecord(root?.conversation);
    const account = asRecord(root?.account);
    const sender = asRecord(message?.sender);
    const platform = normalizePlatform(
        stringValue(message?.platform) ??
            stringValue(conversation?.platform) ??
            stringValue(account?.platform),
    );

    if (!platform) return null;

    const channel = platform === "facebook" ? "Facebook" : "Instagram";
    const socialProfile =
        asRecord(conversation?.instagramProfile) ??
        asRecord(conversation?.facebookProfile) ??
        asRecord(conversation?.profile);

    const direction =
        stringValue(message?.direction)?.toLowerCase() ??
        (isEdit ? null : event === "message.received" ? "incoming" : "outgoing");
    const accountId =
        stringValue(account?.id) ??
        stringValue(account?._id) ??
        stringValue(account?.accountId) ??
        stringValue(message?.accountId);
    const conversationId =
        stringValue(conversation?.platformConversationId) ??
        stringValue(conversation?.id) ??
        stringValue(conversation?._id) ??
        stringValue(message?.conversationId);
    const participantId =
        stringValue(conversation?.participantId) ??
        (direction === "incoming" ? stringValue(sender?.id) : null) ??
        (isEdit ? conversationId : null);
    const platformMessageId = stringValue(message?.platformMessageId);
    const zernioMessageId = stringValue(message?.id) ?? stringValue(message?._id);
    const messageId =
        (direction === "outgoing"
            ? platformMessageId ?? zernioMessageId
            : zernioMessageId ?? platformMessageId) ??
        (isEdit ? null : stringValue(root?.id));

    if (!accountId || !conversationId || !participantId || !messageId) {
        return null;
    }

    const participantUsername =
        stringValue(conversation?.participantUsername) ??
        stringValue(socialProfile?.username) ??
        (direction === "incoming" ? stringValue(sender?.username) : null);
    const participantName =
        stringValue(conversation?.participantName) ??
        (direction === "incoming"
            ? stringValue(sender?.name) ??
              stringValue(sender?.displayName)
            : null) ??
        (participantUsername ? `@${stripAt(participantUsername)}` : null);
    const accountName =
        stringValue(account?.displayName) ??
        stringValue(account?.username) ??
        channel;
    const candidateAttachment = firstAttachment(message?.attachments);
    const reelUrl = candidateAttachment?.reelUrl;
    const attachment = reelUrl ? null : candidateAttachment;
    const rawText =
        stringValue(message?.text) ?? stringValue(message?.message) ?? "";
    let edit: ParsedZernioMessage["edit"];
    if (isEdit) {
        const count = root?.editCount;
        const editedAt = stringValue(root?.editedAt);
        const editedTime = editedAt ? Date.parse(editedAt) : NaN;
        if (
            root?.test === true ||
            (direction !== "incoming" && direction !== "outgoing") ||
            !rawText ||
            !Array.isArray(message?.attachments) ||
            message.attachments.length > 0 ||
            typeof count !== "number" ||
            !Number.isSafeInteger(count) ||
            count < 1 ||
            !Number.isFinite(editedTime)
        ) {
            return null;
        }
        edit = { count, at: new Date(editedTime).toISOString() };
    }
    const referral =
        event === "message.received" && direction === "incoming"
            ? parseReferral(message, root)
            : null;

    return {
        platform,
        channel,
        event_id: stringValue(root?.id),
        sender_type: direction === "incoming" ? "client" : "attendant",
        sender_name:
            direction === "incoming" ? participantName : stripAt(accountName),
        sender_id: stringValue(sender?.id),
        text: reelUrl ? instagramReelMessage(reelUrl, rawText) : rawText || attachmentLabel(attachment, channel),
        attachment,
        referral,
        social_metadata: event === "message.received" && direction === "incoming"
            ? parseSocialMetadata(message, root) : null,
        ...(edit ? { edit } : {}),
        sent_at: normalizeDate(message?.sentAt ?? root?.timestamp),
        external_id: zernioExternalMessageId(
            platform === "facebook" ? `facebook:${messageId}` : messageId,
        ),
        external_thread_id: conversationId,
        external_account_id: accountId,
        participant_id: participantId,
        participant_username: participantUsername
            ? stripAt(participantUsername)
            : null,
        participant_name: participantName,
        participant_picture_url:
            stringValue(conversation?.participantPicture) ??
            stringValue(conversation?.participantPictureUrl) ??
            stringValue(socialProfile?.profilePictureUrl) ??
            (direction === "incoming"
                ? stringValue(sender?.profilePictureUrl) ??
                  stringValue(sender?.picture)
                : null),
    };
}

function parseReferral(
    message: Record<string, unknown> | null,
    root: Record<string, unknown> | null,
): ParsedZernioReferral | null {
    const metadata = asRecord(message?.metadata) ?? asRecord(root?.metadata);
    const referral = asRecord(metadata?.referral) ??
        asRecord(message?.referral) ?? asRecord(root?.referral);
    if (!referral) return null;
    const adId = stringValue(referral.ad_id) ?? stringValue(referral.adId);
    const adsContext = asRecord(referral.adscontextdata) ?? asRecord(referral.ads_context_data) ??
        asRecord(metadata?.adscontextdata) ?? asRecord(metadata?.ads_context_data);
    return {
        ad_id: adId,
        ref: stringValue(referral?.ref),
        source: stringValue(referral?.source),
        type: stringValue(referral?.type),
        ad_title: stringValue(adsContext?.adtitle) ?? stringValue(adsContext?.ad_title) ?? stringValue(referral.ad_title),
        photo_url: stringValue(adsContext?.photo_url) ?? stringValue(referral.photo_url),
        video_url: stringValue(adsContext?.videourl) ?? stringValue(adsContext?.video_url) ?? stringValue(referral.video_url),
        post_id: stringValue(adsContext?.post_id) ?? stringValue(referral.post_id),
        campaign_id: stringValue(referral?.campaign_id) ?? stringValue(referral?.campaignId),
        campaign_name: stringValue(referral?.campaign_name) ?? stringValue(referral?.campaignName),
        ad_set_id: stringValue(referral?.adset_id) ?? stringValue(referral?.ad_set_id),
        ad_set_name: stringValue(referral?.adset_name) ?? stringValue(referral?.ad_set_name),
        ad_name: stringValue(referral?.ad_name) ?? stringValue(adsContext?.adtitle),
    };
}

// Retain advertising context without persisting unfiltered provider/patient metadata.
const SOCIAL_META_KEYS = new Set([
    "referral", "adscontextdata", "ads_context_data", "ad_id", "adId", "adtitle", "ad_title", "ad_name",
    "campaign_id", "campaignId", "campaign_name", "campaignName",
    "adset_id", "adset_name", "ad_set_id", "ad_set_name",
    "source", "ref", "type", "post_id", "photo_url", "videourl",
    "source_url", "referer_uri", "video_url", "fbclid", "fbc", "fbp", "ctwa_clid", "click_id",
    "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term",
]);

function parseSocialMetadata(
    message: Record<string, unknown> | null,
    root: Record<string, unknown> | null,
): Record<string, unknown> | null {
    const metadata = asRecord(message?.metadata) ?? asRecord(root?.metadata);
    const result = pickSocialMetadata(metadata, 0);
    const directReferral = asRecord(message?.referral) ?? asRecord(root?.referral);
    if (directReferral && !result.referral) {
        const referral = pickSocialMetadata(directReferral, 1);
        if (Object.keys(referral).length) result.referral = referral;
    }
    const normalized = parseReferral(message, root);
    if (normalized) {
        result.referral = {
            ...asRecord(result.referral),
            ...Object.fromEntries(Object.entries(normalized).filter(([, value]) => value !== null)),
        };
    }
    return Object.keys(result).length ? result : null;
}

function pickSocialMetadata(
    source: Record<string, unknown> | null,
    depth: number,
): Record<string, unknown> {
    const picked: Record<string, unknown> = {};
    if (!source || depth > 2) return picked;
    for (const [key, value] of Object.entries(source)) {
        if (!SOCIAL_META_KEYS.has(key)) continue;
        if (typeof value === "string" && value.trim()) {
            picked[key] = value.trim().slice(0, 2048);
        } else if (typeof value === "number" && Number.isFinite(value)) {
            picked[key] = value;
        } else if ((key === "referral" || key === "adscontextdata" || key === "ads_context_data") && depth < 2) {
            const nested = pickSocialMetadata(asRecord(value), depth + 1);
            if (Object.keys(nested).length) picked[key] = nested;
        }
    }
    return picked;
}

// A referral click may arrive without a message or a local thread.
export function parseZernioReferralWebhook(payload: unknown, headerEventId?: string | null) {
    const root = asRecord(payload);
    if (root?.event !== "referral.received" || root.test === true) return null;
    const account = asRecord(root.account);
    const conversation = asRecord(root.conversation);
    const sender = asRecord(root.sender);
    const platform = normalizePlatform(stringValue(conversation?.platform) ??
        stringValue(account?.platform) ?? stringValue(root.platform));
    const eventId = stringValue(root.id) ?? stringValue(headerEventId);
    const accountId = stringValue(account?.id) ?? stringValue(account?._id) ??
        stringValue(account?.accountId) ?? stringValue(conversation?.accountId);
    const participantId = stringValue(conversation?.participantId) ?? stringValue(sender?.id);
    const conversationId = stringValue(conversation?.platformConversationId) ??
        stringValue(conversation?.id) ?? stringValue(conversation?._id);
    const metadata = parseSocialMetadata(null, root);
    const referral = asRecord(metadata?.referral);
    if (!platform || !eventId || !accountId || !participantId || !referral || !Object.keys(referral).length) return null;
    return {
        event_id: eventId,
        channel: platform === "facebook" ? "Facebook" : "Instagram",
        zernio_account_id: accountId,
        zernio_conversation_id: conversationId,
        participant_id: participantId,
        occurred_at: normalizeDate(root.timestamp),
        referral: { ...metadata, ...referral },
    };
}

function firstAttachment(value: unknown): (ParsedZernioAttachment & { reelUrl?: string }) | null {
    if (!Array.isArray(value)) return null;

    for (const candidate of value) {
        const attachment = asRecord(candidate);
        const url =
            stringValue(attachment?.url) ??
            stringValue(attachment?.attachmentUrl) ??
            stringValue(attachment?.mediaUrl) ??
            stringValue(attachment?.previewUrl);

        const reelUrl = getInstagramReelUrl(url) ??
            (attachment?.originalType === "ig_reel" ? getInstagramReelUrl(stringValue(asRecord(attachment.payload)?.url)) : null);
        const attachmentUrl = url ?? reelUrl;
        if (!attachmentUrl) continue;

        return {
            ...(reelUrl ? { reelUrl } : {}),
            type: normalizeAttachmentType(
                attachment?.type ?? attachment?.mimeType,
            ),
            url: attachmentUrl,
            name:
                stringValue(attachment?.filename) ??
                stringValue(attachment?.name),
        };
    }

    return null;
}

function normalizeAttachmentType(
    value: unknown,
): ParsedZernioAttachment["type"] {
    const normalized = String(value ?? "")
        .trim()
        .toLowerCase();

    if (normalized === "image" || normalized.startsWith("image/")) {
        return "image";
    }
    if (normalized === "video" || normalized.startsWith("video/")) {
        return "video";
    }
    if (normalized === "audio" || normalized.startsWith("audio/")) {
        return "audio";
    }

    return "file";
}

function attachmentLabel(
    attachment: ParsedZernioAttachment | null,
    channel: "Instagram" | "Facebook",
) {
    if (!attachment) return `[Mensagem do ${channel}]`;

    if (attachment.type === "image") return "[Imagem enviada]";
    if (attachment.type === "video") return "[Vídeo enviado]";
    if (attachment.type === "audio") return "[Áudio enviado]";
    return "[Arquivo enviado]";
}

function normalizePlatform(value: string | null): ZernioInboxPlatform | null {
    const normalized = value?.trim().toLowerCase().replace(/[\s-]+/g, "_");

    if (normalized === "instagram") return "instagram";
    if (
        normalized === "facebook" ||
        normalized === "messenger" ||
        normalized === "facebook_messenger"
    ) {
        return "facebook";
    }

    return null;
}

function normalizeDate(value: unknown) {
    const parsed = new Date(typeof value === "string" ? value : Date.now());
    return Number.isNaN(parsed.getTime())
        ? new Date().toISOString()
        : parsed.toISOString();
}

function stripAt(value: string) {
    return value.replace(/^@+/, "").trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function stringValue(value: unknown) {
    return typeof value === "string" && value.trim() ? value.trim() : null;
}

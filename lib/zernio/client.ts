// lib/zernio/client.ts
import { createHmac } from "node:crypto";

const ZERNIO_API_BASE_URL = "https://zernio.com/api/v1";
const ZERNIO_REQUEST_TIMEOUT_MS = 20_000;
const ZERNIO_WEBHOOK_CHECK_RETRY_MS = 5 * 60_000;
const ZERNIO_INBOX_WEBHOOK_NAME = "Engravida Hub Instagram Inbox";
const ZERNIO_INBOX_WEBHOOK_NAMES = new Set([
    ZERNIO_INBOX_WEBHOOK_NAME,
    "Engravida Hub Social Inbox",
]);
let nextEditSubscriptionCheckAt = 0;

export type ZernioInboxPlatform = "instagram" | "facebook";

export const ZERNIO_INBOX_WEBHOOK_EVENTS = [
    "message.received",
    "message.sent",
    "message.edited",
    "referral.received",
] as const;

export type ZernioProfile = {
    _id: string;
    name: string;
    color?: string | null;
    isDefault?: boolean;
};

export type ZernioAccount = {
    _id: string;
    platform: string;
    profileId:
        | string
        | {
              _id?: string;
              name?: string;
              slug?: string;
          }
        | null;
    username: string | null;
    displayName: string | null;
    profileUrl?: string | null;
    isActive: boolean;
};

export type ZernioWebhook = {
    _id: string;
    name: string;
    url: string;
    events: string[];
    isActive: boolean;
    lastFiredAt?: string | null;
    failureCount?: number;
};

export type SentZernioMessage = {
    id: string;
    conversationId: string;
    sentAt: string;
    message: string | null;
};

export type ZernioAd = {
    id: string | null;
    name: string | null;
    platform: string | null;
    platform_ad_id: string | null;
    campaign_id: string | null;
    campaign_name: string | null;
    ad_set_id: string | null;
    ad_set_name: string | null;
    image_url: string | null;
    video_url: string | null;
};

export class ZernioConfigurationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ZernioConfigurationError";
    }
}

export class ZernioApiError extends Error {
    readonly status: number | null;
    readonly code: string | null;

    constructor(
        message: string,
        {
            status = null,
            code = null,
        }: {
            status?: number | null;
            code?: string | null;
        } = {},
    ) {
        super(message);
        this.name = "ZernioApiError";
        this.status = status;
        this.code = code;
    }
}

export async function listZernioProfiles() {
    const response = await zernioRequest<{ profiles?: ZernioProfile[] }>(
        "/profiles",
    );

    return Array.isArray(response.profiles)
        ? response.profiles.map(sanitizeProfile)
        : [];
}

export async function listZernioAccounts(platform: ZernioInboxPlatform) {
    const response = await zernioRequest<{ accounts?: ZernioAccount[] }>(
        `/accounts?platform=${platform}`,
    );

    return Array.isArray(response.accounts)
        ? response.accounts.map(sanitizeAccount)
        : [];
}

export async function listZernioWebhooks() {
    return (await listZernioWebhookSettings()).map(sanitizeWebhook);
}

async function listZernioWebhookSettings() {
    const response = await zernioRequest<{
        webhooks?: (ZernioWebhook & { secret?: string })[];
    }>("/webhooks/settings");
    return Array.isArray(response.webhooks) ? response.webhooks : [];
}

export async function syncZernioInboxEditSubscription(webhookUrl: string) {
    const now = Date.now();
    if (now < nextEditSubscriptionCheckAt) return;
    nextEditSubscriptionCheckAt = now + ZERNIO_WEBHOOK_CHECK_RETRY_MS;

    const url = normalizeUrl(webhookUrl);
    const webhooks = await listZernioWebhookSettings();
    const existing = webhooks.find(
        (webhook) => webhook.isActive && normalizeUrl(webhook.url) === url,
    );
    if (!existing) return;

    const events = existing.events ?? [];
    const secret = getZernioWebhookSigningKey();
    if (ZERNIO_INBOX_WEBHOOK_EVENTS.some(event => !events.includes(event)) || existing.secret !== secret) {
        await zernioRequest("/webhooks/settings", {
            method: "PUT",
            body: JSON.stringify({
                webhookId: existing._id,
                events: [...new Set([...events, ...ZERNIO_INBOX_WEBHOOK_EVENTS])],
                secret,
            }),
        });
    }
    nextEditSubscriptionCheckAt = Infinity;
}

export async function getZernioConnectUrl({
    platform,
    profileId,
    redirectUrl,
}: {
    platform: ZernioInboxPlatform;
    profileId: string;
    redirectUrl: string;
}) {
    const searchParams = new URLSearchParams({
        profileId,
        redirect_url: redirectUrl,
    });
    const response = await zernioRequest<{
        authUrl?: string;
        alreadyConnected?: boolean;
    }>(`/connect/${platform}?${searchParams.toString()}`);
    const authUrl =
        typeof response.authUrl === "string" ? response.authUrl.trim() : "";
    const label = platformLabel(platform);

    if (!authUrl) {
        throw new ZernioApiError(
            response.alreadyConnected
                ? `A conta do ${label} já está conectada no Zernio.`
                : `O Zernio não retornou a URL de conexão do ${label}.`,
        );
    }

    return authUrl;
}

export async function ensureZernioInboxWebhook({
    webhookUrl,
}: {
    webhookUrl: string;
}) {
    const webhooks = await listZernioWebhooks();
    const normalizedWebhookUrl = normalizeUrl(webhookUrl);
    const existing = webhooks.find(
        (webhook) => normalizeUrl(webhook.url) === normalizedWebhookUrl,
    ) ??
        webhooks.find((webhook) =>
            ZERNIO_INBOX_WEBHOOK_NAMES.has(webhook.name),
        );
    const body = {
        name: ZERNIO_INBOX_WEBHOOK_NAME,
        url: webhookUrl,
        events: [...new Set([...(existing?.events ?? []), ...ZERNIO_INBOX_WEBHOOK_EVENTS])],
        isActive: true,
        secret: getZernioWebhookSigningKey(),
    };

    if (existing) {
        await zernioRequest("/webhooks/settings", {
            method: "PUT",
            body: JSON.stringify({
                _id: existing._id,
                ...body,
            }),
        });

        return sanitizeWebhook({
            ...existing,
            ...body,
        });
    }

    const response = await zernioRequest<
        ZernioWebhook | { webhook?: ZernioWebhook }
    >("/webhooks/settings", {
        method: "POST",
        body: JSON.stringify(body),
    });

    if ("webhook" in response && response.webhook) {
        return sanitizeWebhook(response.webhook);
    }

    return sanitizeWebhook(response as ZernioWebhook);
}

// Typing is optional and has a much shorter deadline than message delivery.
export async function sendZernioTypingIndicator(
    conversationId: string,
    accountId: string,
    signal: AbortSignal,
) {
    return zernioRequest<{ success?: boolean }>(
        `/inbox/conversations/${encodeURIComponent(conversationId)}/typing`,
        { method: "POST", body: JSON.stringify({ accountId }), signal },
    );
}

export async function sendZernioInboxMessage({
    conversationId,
    accountId,
    message,
    attachmentUrl,
    attachmentType,
    humanAgent = false,
    signal,
}: {
    conversationId: string;
    accountId: string;
    message?: string;
    attachmentUrl?: string;
    attachmentType?: "image" | "video" | "audio" | "file";
    humanAgent?: boolean;
    signal?: AbortSignal;
}) {
    const normalizedConversationId = conversationId.trim();
    const normalizedAccountId = accountId.trim();
    const normalizedMessage = message?.trim() ?? "";
    const normalizedAttachmentUrl = attachmentUrl?.trim() ?? "";

    if (!normalizedConversationId || !normalizedAccountId) {
        throw new ZernioConfigurationError(
            "A conversa social não possui os identificadores do Zernio.",
        );
    }
    if (!normalizedMessage && !normalizedAttachmentUrl) {
        throw new Error("A mensagem está vazia.");
    }

    const response = await zernioRequest<{
        success?: boolean;
        data?: {
            messageId?: string;
            conversationId?: string;
            sentAt?: string;
            message?: string | null;
        };
    }>(
        `/inbox/conversations/${encodeURIComponent(
            normalizedConversationId,
        )}/messages`,
        {
            method: "POST",
            signal,
            body: JSON.stringify({
                accountId: normalizedAccountId,
                ...(humanAgent ? { messagingType: "MESSAGE_TAG", messageTag: "HUMAN_AGENT" } : {}),
                ...(normalizedMessage ? { message: normalizedMessage } : {}),
                ...(normalizedAttachmentUrl
                    ? {
                          attachmentUrl: normalizedAttachmentUrl,
                          attachmentType: attachmentType ?? "file",
                      }
                    : {}),
            }),
        },
    );
    const messageId = response.data?.messageId?.trim() ?? "";

    if (!messageId) {
        throw new ZernioApiError(
            "O Zernio aceitou a requisição sem retornar o ID da mensagem.",
        );
    }

    return {
        id: messageId,
        conversationId:
            response.data?.conversationId?.trim() || normalizedConversationId,
        sentAt: normalizeDate(response.data?.sentAt),
        message: response.data?.message ?? (normalizedMessage || null),
    } satisfies SentZernioMessage;
}

export type ZernioAdMediaItem = {
    type: "image" | "video";
    url: string | null;
    thumbnail_url: string | null;
    index: number | null;
};

type ZernioAdRead = <T>(path: string) => Promise<T>;

const AD_SYNC_INTERVAL_MS = 8_000;
const AD_SYNC_BUDGET_MS = 90_000;
const AD_SYNC_RESERVED_REQUESTS = 10;

// Only the background backfill uses this queue. Inbox sends never wait or retry here.
export function createZernioAdSyncRequest(): ZernioAdRead {
    const deadline = Date.now() + AD_SYNC_BUDGET_MS;
    let nextRequestAt = 0;
    let queue: Promise<unknown> = Promise.resolve();

    return <T>(path: string): Promise<T> => {
        const task = queue.then(async () => {
            for (let attempt = 0; ; attempt++) {
                const delay = Math.max(0, nextRequestAt - Date.now());
                if (Date.now() + delay + ZERNIO_REQUEST_TIMEOUT_MS > deadline) {
                    throw new Error("Zernio background ad request budget exhausted");
                }
                if (delay) await new Promise<void>(resolve => setTimeout(resolve, delay));
                nextRequestAt = Date.now() + AD_SYNC_INTERVAL_MS;
                try {
                    return await zernioRequest<T>(path, {}, response => {
                        const now = Date.now();
                        const remaining = response.headers.get("X-RateLimit-Remaining");
                        const reset = Number(response.headers.get("X-RateLimit-Reset")) * 1000;
                        if (remaining !== null && Number(remaining) <= AD_SYNC_RESERVED_REQUESTS && reset > now) {
                            nextRequestAt = Math.max(nextRequestAt, reset + 1000);
                        }
                        if (response.status === 429) {
                            const retryAfter = response.headers.get("Retry-After");
                            const seconds = retryAfter === null ? NaN : Number(retryAfter);
                            const wait = Number.isFinite(seconds) && seconds >= 0
                                ? seconds * 1000
                                : Math.max(60_000, reset - now);
                            nextRequestAt = Math.max(nextRequestAt, now + wait);
                        }
                    });
                } catch (error) {
                    if (!(error instanceof ZernioApiError) || error.status !== 429 || attempt >= 1) throw error;
                }
            }
        });
        queue = task.catch(() => undefined);
        return task;
    };
}

// The documented list endpoint returns full ad metadata, including external ads.
export async function listZernioAdsForSync(
    ids: readonly string[],
    request: ZernioAdRead,
): Promise<Map<string, ZernioAd>> {
    const wanted = new Set(ids);
    const ads = new Map<string, ZernioAd>();
    for (let page = 1; wanted.size > 0; page++) {
        try {
            const response = await request<{ ads?: unknown[]; pagination?: { pages?: number } }>(
                `/ads?source=all&view=full&limit=100&page=${page}`,
            );
            for (const value of response.ads ?? []) {
                const ad = sanitizeZernioAd(value);
                if (ad?.platform_ad_id && wanted.has(ad.platform_ad_id)) {
                    ads.set(ad.platform_ad_id, ad);
                    wanted.delete(ad.platform_ad_id);
                }
            }
            if (page >= (response.pagination?.pages ?? 1) || !response.ads?.length) break;
        } catch (error) {
            console.warn("[zernio-ad-sync] Bulk listing incomplete", error instanceof Error ? error.message : String(error));
            break;
        }
    }
    return ads;
}

export async function getZernioAd(adId: string, request: ZernioAdRead = zernioRequest): Promise<ZernioAd> {
    const normalizedAdId = adId.trim();
    if (!normalizedAdId) {
        throw new Error("Zernio ad ID is required.");
    }

    try {
        const response = await request<{ ad?: unknown }>(
            `/ads/${encodeURIComponent(normalizedAdId)}`,
        );
        const ad = sanitizeZernioAd(response.ad);
        if (ad) return ad;
    } catch (error) {
        if (!(error instanceof ZernioApiError) || error.status !== 404) {
            throw error;
        }
    }

    const response = await request<Record<string, unknown>>(
        `/ads?source=all&view=full&platformAdId=${encodeURIComponent(normalizedAdId)}&limit=1`,
    );
    const candidates = Array.isArray(response.ads)
        ? response.ads
        : Array.isArray(response.data)
          ? response.data
          : [];
    const ad = candidates.map(sanitizeZernioAd).find(candidate =>
        candidate?.platform_ad_id === normalizedAdId || candidate?.id === normalizedAdId);

    if (!ad) {
        throw new ZernioApiError("Ad not found", { status: 404 });
    }

    return ad;
}

export async function getZernioAdMedia(
    adId: string,
    request: ZernioAdRead = zernioRequest,
): Promise<ZernioAdMediaItem[]> {
    const normalizedAdId = adId.trim();
    if (!normalizedAdId) {
        throw new Error("Zernio ad ID is required.");
    }

    const response = await request<{ media?: unknown[] }>(
        `/ads/${encodeURIComponent(normalizedAdId)}/media`,
    );

    return (Array.isArray(response.media) ? response.media : [])
        .map((value) => {
            const item = asRecord(value);
            const type = stringValue(item?.type);
            if (type !== "image" && type !== "video") return null;

            return {
                type,
                url: stringValue(item?.url),
                thumbnail_url: stringValue(item?.thumbnailUrl),
                index:
                    typeof item?.index === "number" &&
                    Number.isFinite(item.index)
                        ? item.index
                        : null,
            } satisfies ZernioAdMediaItem;
        })
        .filter((item): item is ZernioAdMediaItem => item !== null);
}

function sanitizeZernioAd(value: unknown): ZernioAd | null {
    const ad = asRecord(value);
    if (!ad) return null;

    const creative = asRecord(ad.creative);

    return {
        id: stringValue(ad._id) ?? stringValue(ad.id),
        name: stringValue(ad.name),
        platform: stringValue(ad.platform),
        platform_ad_id: stringValue(ad.platformAdId),
        campaign_id: stringValue(ad.platformCampaignId),
        campaign_name: stringValue(ad.campaignName),
        ad_set_id: stringValue(ad.platformAdSetId),
        ad_set_name: stringValue(ad.adSetName),
        image_url:
            stringValue(creative?.imageUrl) ??
            stringValue(creative?.thumbnailUrl),
        video_url: stringValue(creative?.videoUrl),
    };
}

export function zernioExternalMessageId(messageId: string) {
    return `zernio:${messageId.trim()}`;
}

export function isZernioConfigured() {
    return Boolean(process.env.ZERNIO_API_KEY?.trim());
}

export function getZernioWebhookSigningKey() {
    // Use a purpose-specific key so the API credential stays out of webhook settings.
    return createHmac("sha256", getZernioApiKey())
        .update("engravida-hub:zernio-webhook:v1")
        .digest("hex");
}

function getZernioApiKey() {
    const apiKey = process.env.ZERNIO_API_KEY?.trim().replace(/^Bearer\s+/i, "");

    if (!apiKey) {
        throw new ZernioConfigurationError(
            "ZERNIO_API_KEY não está configurada.",
        );
    }

    return apiKey;
}

async function zernioRequest<T = Record<string, unknown>>(
    path: string,
    init: RequestInit = {},
    onResponse?: (response: Response) => void,
): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    headers.set("Content-Type", "application/json");
    headers.set("Authorization", `Bearer ${getZernioApiKey()}`);

    const response = await fetch(`${ZERNIO_API_BASE_URL}${path}`, {
        ...init,
        headers,
        cache: "no-store",
        signal: init.signal ?? AbortSignal.timeout(ZERNIO_REQUEST_TIMEOUT_MS),
    }).catch((error) => {
        throw new ZernioApiError(
            error instanceof Error
                ? `Não foi possível conectar ao Zernio: ${error.message}`
                : "Não foi possível conectar ao Zernio.",
        );
    });
    onResponse?.(response);
    const rawBody = await response.text();
    const body = parseJson(rawBody);

    if (!response.ok) {
        const record = asRecord(body);
        const message =
            stringValue(record?.error) ??
            stringValue(record?.message) ??
            `Zernio respondeu com HTTP ${response.status}.`;

        throw new ZernioApiError(message, {
            status: response.status,
            code: stringValue(record?.code),
        });
    }

    return (body ?? {}) as T;
}

function sanitizeWebhook(value: ZernioWebhook): ZernioWebhook {
    return {
        _id: value._id,
        name: value.name,
        url: value.url,
        events: Array.isArray(value.events) ? value.events : [],
        isActive: value.isActive,
        lastFiredAt: value.lastFiredAt ?? null,
        failureCount: value.failureCount ?? 0,
    };
}

function sanitizeProfile(value: ZernioProfile): ZernioProfile {
    return {
        _id: value._id,
        name: value.name,
        color: value.color ?? null,
        isDefault: Boolean(value.isDefault),
    };
}

function sanitizeAccount(value: ZernioAccount): ZernioAccount {
    const profileId =
        value.profileId && typeof value.profileId === "object"
            ? {
                  _id: value.profileId._id,
                  name: value.profileId.name,
                  slug: value.profileId.slug,
              }
            : value.profileId;

    return {
        _id: value._id,
        platform: value.platform,
        profileId,
        username: value.username ?? null,
        displayName: value.displayName ?? null,
        profileUrl: value.profileUrl ?? null,
        isActive: Boolean(value.isActive),
    };
}

function platformLabel(platform: ZernioInboxPlatform) {
    return platform === "facebook" ? "Facebook Messenger" : "Instagram";
}

function parseJson(value: string) {
    if (!value.trim()) return {};

    try {
        return JSON.parse(value) as unknown;
    } catch {
        return { message: value };
    }
}

function normalizeUrl(value: string) {
    return value.trim().replace(/\/+$/, "").toLowerCase();
}

function normalizeDate(value: unknown) {
    const parsed = new Date(typeof value === "string" ? value : Date.now());
    return Number.isNaN(parsed.getTime())
        ? new Date().toISOString()
        : parsed.toISOString();
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function stringValue(value: unknown) {
    return typeof value === "string" && value.trim() ? value.trim() : null;
}

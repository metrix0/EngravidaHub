// lib/zernio/conversationAdAttribution.ts
import { randomUUID } from "crypto";
import { reconcileConversationTunnel } from "@/lib/analysis/reconcileConversationTunnel";

import { matchMediaBudgetCity } from "@/lib/ads/mediaBudgetByCity";
import type { ParsedZernioMessage } from "@/lib/importers/zernio/parseZernioWebhook";
import { supabase } from "@/lib/supabase/client";
import {
    createZernioAdSyncRequest,
    listZernioAdsForSync,
    getZernioAd,
    getZernioAdMedia,
    type ZernioAd,
    ZernioApiError,
} from "@/lib/zernio/client";

const META_GRAPH_REQUEST_TIMEOUT_MS = 20_000;
const BACKFILL_PAGE_SIZE = 1_000;
const BACKFILL_UPDATE_BATCH_SIZE = 100;
const META_LOOKUP_CONCURRENCY = 8;
const AD_CREATIVE_BUCKET = "ad-creatives";
const MAX_AD_THUMBNAIL_BYTES = 8 * 1024 * 1024;
const AD_THUMBNAIL_DOWNLOAD_TIMEOUT_MS = 20_000;
const ALLOWED_AD_THUMBNAIL_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "image/avif",
]);

type PersistConversationAdAttributionInput = {
    message: ParsedZernioMessage;
    messageId: string;
    threadId: string;
    instagramUserId: string;
    requestId: string;
};

type ConversationAdDetails = {
    zernioAdId: string | null;
    platform: string | null;
    campaignId: string | null;
    campaignName: string | null;
    adSetId: string | null;
    adSetName: string | null;
    name: string | null;
    imageUrl: string | null;
    videoUrl: string | null;
};

type MetaGraphAdResponse = {
    id?: string;
    name?: string;
    creative?: {
        image_url?: string;
        thumbnail_url?: string;
        video_id?: string;
        object_story_spec?: {
            link_data?: { picture?: string };
            video_data?: { video_id?: string; image_url?: string };
        };
        asset_feed_spec?: {
            images?: Array<{ url?: string }>;
            videos?: Array<{ video_id?: string; thumbnail_url?: string }>;
        };
    };
    campaign?: {
        id?: string;
        name?: string;
    };
    adset?: {
        id?: string;
        name?: string;
    };
    error?: {
        message?: string;
        code?: number;
        error_subcode?: number;
    };
};

type UnresolvedAttributionRow = {
    instagram_user_id: string;
    meta_ad_id: string;
    referral_received_at: string;
    message_id: string | null;
};

export async function persistConversationAdAttribution({
    message,
    messageId,
    threadId,
    instagramUserId,
    requestId,
}: PersistConversationAdAttributionInput) {
    const referral = message.referral;
    if (!referral?.ad_id || message.sender_type !== "client") return;

    const attributionId = randomUUID();
    const now = new Date().toISOString();
    const baseRow = {
        id: attributionId,
        instagram_user_id: instagramUserId,
        thread_id: threadId,
        message_id: messageId,
        channel: message.channel,
        zernio_conversation_id: message.external_thread_id,
        zernio_account_id: message.external_account_id,
        meta_ad_id: referral.ad_id,
        referral_ref: referral.ref,
        referral_source: referral.source,
        referral_type: referral.type,
        referral_ad_title: referral.ad_title,
        referral_photo_url: referral.photo_url,
        referral_video_url: referral.video_url,
        referral_post_id: referral.post_id,
        campaign_id: referral.campaign_id,
        campaign_name: referral.campaign_name,
        ad_set_id: referral.ad_set_id,
        ad_set_name: referral.ad_set_name,
        ad_name: referral.ad_name ?? referral.ad_title,
        referral_received_at: message.sent_at,
        enrichment_status: referral.campaign_id && referral.campaign_name ? "resolved" : "pending",
        enriched_at: referral.campaign_id && referral.campaign_name ? now : null,
        created_at: now,
        updated_at: now,
    };

    const { data: attribution, error: insertError } = await supabase
        .from("conversation_ad_attributions")
        .upsert(baseRow, {
            onConflict: "message_id",
            ignoreDuplicates: true,
        })
        .select("id")
        .maybeSingle();

    if (insertError) {
        console.error(
            `[zernio-webhook:${requestId}] Ad attribution persistence failed`,
            insertError,
        );
        return;
    }

    const rowId = attribution?.id ?? (await findAttributionId(messageId));
    if (!rowId) return;

    await updateInstagramUserLatestAttribution({
        instagramUserId,
        receivedAt: message.sent_at,
        values: {
            last_meta_ad_id: referral.ad_id,
            last_ad_campaign_id: referral.campaign_id,
            last_ad_campaign_name: referral.campaign_name,
            last_ad_set_id: referral.ad_set_id,
            last_ad_set_name: referral.ad_set_name,
            last_ad_name: referral.ad_name ?? referral.ad_title,
        },
        requestId,
    });

    // Only skip enrichment when the webhook also supplies the ad and its media.
    if (referral.campaign_id && referral.campaign_name &&
        (referral.ad_name || referral.ad_title) && (referral.photo_url || referral.video_url)) {
        await reconcileReferralTunnels([messageId]);
        return;
    }

    let enrichedMessageIds: Array<string | null> = [];
    try {
        const ad = await resolveConversationAd(referral.ad_id);
        const enrichedAt = new Date().toISOString();
        const { data: enriched, error: updateError } = await supabase
            .from("conversation_ad_attributions")
            .update(attributionUpdateValues(ad, enrichedAt))
            .eq("meta_ad_id", referral.ad_id).select("message_id");

        if (updateError) throw updateError;
        enrichedMessageIds = (enriched ?? []).map(row => row.message_id);

        await updateInstagramUserLatestAttribution({
            instagramUserId,
            receivedAt: message.sent_at,
            values: {
                last_meta_ad_id: referral.ad_id,
                last_ad_campaign_id: ad.campaignId,
                last_ad_campaign_name: ad.campaignName,
                last_ad_set_id: ad.adSetId,
                last_ad_set_name: ad.adSetName,
                last_ad_name: ad.name ?? referral.ad_title,
            },
            unitName: resolveAdCity(ad),
            requestId,
        });
    } catch (error) {
        const zernioError =
            error instanceof ConversationAdResolutionError
                ? error.zernioError
                : error;
        const status =
            zernioError instanceof ZernioApiError && zernioError.status === 403
                ? "unavailable"
                : "failed";
        const errorMessage = toErrorMessage(error).slice(0, 1_000);

        const { error: updateError } = await supabase
            .from("conversation_ad_attributions")
            .update({
                enrichment_status: status,
                enrichment_error: errorMessage,
                updated_at: new Date().toISOString(),
            })
            .eq("id", rowId);

        if (updateError) {
            console.error(
                `[zernio-webhook:${requestId}] Ad attribution status update failed`,
                updateError,
            );
        }

        console.warn(
            `[zernio-webhook:${requestId}] Ad enrichment ${status}`,
            {
                meta_ad_id: referral.ad_id,
                error: errorMessage,
            },
        );
    }
    await reconcileReferralTunnels([messageId, ...enrichedMessageIds]);
}

// Explicit IDs also refresh already-resolved metadata, for controlled repairs.
export async function backfillConversationAdAttributions(metaAdIds?: string[]) {
    const rows = await loadUnresolvedAttributionRows(metaAdIds);
    const adIds = [...new Set(rows.map((row) => row.meta_ad_id))];

    if (adIds.length === 0) {
        return {
            attempted_ads: 0,
            resolved_ads: 0,
            failed_ads: 0,
            resolved_attributions: 0,
            locations_updated: 0,
            first_error: null,
        };
    }

    const rowsPerAd = new Map<string, number>();
    for (const row of rows) {
        rowsPerAd.set(row.meta_ad_id, (rowsPerAd.get(row.meta_ad_id) ?? 0) + 1);
    }

    const resolvedAds = new Map<string, ConversationAdDetails>();
    let resolvedAttributions = 0;
    let firstError: string | null = null;

    const request = createZernioAdSyncRequest();
    const bulkAds = await listZernioAdsForSync(adIds, request);
    const sync = { request, bulkAds };

    await runWithConcurrency(adIds, META_LOOKUP_CONCURRENCY, async (adId) => {
        try {
            const ad = await resolveConversationAd(adId, sync);
            const enrichedAt = new Date().toISOString();
            let update = supabase
                .from("conversation_ad_attributions")
                .update(attributionUpdateValues(ad, enrichedAt))
                .eq("meta_ad_id", adId);
            if (!metaAdIds) update = update.in("enrichment_status", ["pending", "failed", "unavailable"]);
            const { error } = await update;

            if (error) throw error;

            resolvedAds.set(adId, ad);
            resolvedAttributions += rowsPerAd.get(adId) ?? 0;
        } catch (error) {
            firstError ??= toErrorMessage(error).slice(0, 1_000);
        }
    });

    const locationsUpdated = await backfillInstagramLocations(rows, resolvedAds);
    await reconcileReferralTunnels(rows.filter(row => resolvedAds.has(row.meta_ad_id)).map(row => row.message_id));
    const result = {
        attempted_ads: adIds.length,
        resolved_ads: resolvedAds.size,
        failed_ads: adIds.length - resolvedAds.size,
        resolved_attributions: resolvedAttributions,
        locations_updated: locationsUpdated,
        first_error: firstError,
    };

    console.info("[conversation-ad-attribution] Backfill completed", result);
    return result;
}

type AdSyncContext = {
    request: ReturnType<typeof createZernioAdSyncRequest>;
    bulkAds: Map<string, ZernioAd>;
};

async function resolveConversationAd(metaAdId: string, sync?: AdSyncContext) {
    const cached = await loadCachedConversationAd(metaAdId);
    if (cached?.name && cached.campaignName && cached.adSetName && (cached.imageUrl || cached.videoUrl)) {
        return {
            ...cached,
            imageUrl: await persistPermanentAdThumbnail(
                metaAdId,
                cached.imageUrl,
                sync,
            ),
        } satisfies ConversationAdDetails;
    }

    let zernioError: unknown = null;
    let fallbackAd = cached;

    try {
        const ad = sync?.bulkAds.get(metaAdId) ?? await getZernioAd(metaAdId, sync?.request);
        if (
            ad.name ||
            ad.campaign_id ||
            ad.campaign_name ||
            ad.ad_set_id ||
            ad.ad_set_name
        ) {
            fallbackAd = mergeAdDetails({
                zernioAdId: ad.id,
                platform: ad.platform,
                campaignId: ad.campaign_id,
                campaignName: ad.campaign_name,
                adSetId: ad.ad_set_id,
                adSetName: ad.ad_set_name,
                name: ad.name,
                imageUrl: await persistPermanentAdThumbnail(
                    metaAdId,
                    ad.image_url,
                    sync,
                ),
                videoUrl: ad.video_url,
            }, fallbackAd);
            if (fallbackAd.name && fallbackAd.campaignName && fallbackAd.adSetName &&
                (fallbackAd.imageUrl || fallbackAd.videoUrl)) return fallbackAd;
        }

        if (!fallbackAd) {
            zernioError = new Error("Zernio ad response did not include ad metadata");
        }
    } catch (error) {
        zernioError = error;
    }

    try {
        const ad = await getMetaGraphAd(metaAdId);
        return mergeAdDetails({
            ...ad,
            imageUrl: await persistPermanentAdThumbnail(metaAdId, ad.imageUrl, sync),
        }, fallbackAd);
    } catch (metaError) {
        // A failed media refresh must not erase metadata already supplied.
        if (fallbackAd) return fallbackAd;
        throw new ConversationAdResolutionError(zernioError, metaError);
    }
}

function mergeAdDetails(ad: ConversationAdDetails, fallback: ConversationAdDetails | null): ConversationAdDetails {
    if (!fallback) return ad;
    return {
        zernioAdId: ad.zernioAdId ?? fallback.zernioAdId,
        platform: ad.platform ?? fallback.platform,
        campaignId: ad.campaignId ?? fallback.campaignId,
        campaignName: ad.campaignName ?? fallback.campaignName,
        adSetId: ad.adSetId ?? fallback.adSetId,
        adSetName: ad.adSetName ?? fallback.adSetName,
        name: ad.name ?? fallback.name,
        imageUrl: ad.imageUrl ?? fallback.imageUrl,
        videoUrl: ad.videoUrl ?? fallback.videoUrl,
    };
}

async function loadCachedConversationAd(
    metaAdId: string,
): Promise<ConversationAdDetails | null> {
    const { data, error } = await supabase
        .from("conversation_ad_attributions")
        .select(
            "zernio_ad_id, platform, campaign_id, campaign_name, ad_set_id, ad_set_name, ad_name, creative_image_url, creative_video_url",
        )
        .eq("meta_ad_id", metaAdId)
        .not("campaign_id", "is", null)
        .order("enriched_at", { ascending: false, nullsFirst: false })
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (error || !data) return null;

    return {
        zernioAdId: data.zernio_ad_id ?? null,
        platform: data.platform ?? null,
        campaignId: data.campaign_id ?? null,
        campaignName: data.campaign_name ?? null,
        adSetId: data.ad_set_id ?? null,
        adSetName: data.ad_set_name ?? null,
        name: data.ad_name ?? null,
        imageUrl: data.creative_image_url ?? null,
        videoUrl: data.creative_video_url ?? null,
    };
}

async function persistPermanentAdThumbnail(
    metaAdId: string,
    fallbackUrl: string | null,
    sync?: AdSyncContext,
) {
    if (isPermanentAdThumbnailUrl(fallbackUrl)) return fallbackUrl;

    // Bulk and Meta Graph responses can already provide a usable image.
    // In a backfill, only spend a Zernio request on media if that URL fails.
    if (sync && fallbackUrl) {
        try {
            return await downloadAndStoreAdThumbnail(metaAdId, fallbackUrl);
        } catch {
            // The cached provider URL may have expired; use the media endpoint.
        }
    }

    let sourceUrl = fallbackUrl;

    try {
        const media = await getZernioAdMedia(metaAdId, sync?.request);
        const image = media.find((item) => item.type === "image" && item.url);
        const video = media.find(
            (item) => item.type === "video" && item.thumbnail_url,
        );
        sourceUrl = image?.url ?? video?.thumbnail_url ?? sourceUrl;
    } catch (error) {
        if (!sourceUrl) {
            console.warn(
                "[conversation-ad-attribution] Ad media lookup failed",
                {
                    meta_ad_id: metaAdId,
                    error: toErrorMessage(error),
                },
            );
            return null;
        }
    }

    if (!sourceUrl) return null;

    try {
        return await downloadAndStoreAdThumbnail(metaAdId, sourceUrl);
    } catch (error) {
        console.warn(
            "[conversation-ad-attribution] Ad thumbnail cache failed",
            {
                meta_ad_id: metaAdId,
                error: toErrorMessage(error),
            },
        );
        return null;
    }
}

async function downloadAndStoreAdThumbnail(
    metaAdId: string,
    sourceUrl: string,
) {
    const url = new URL(sourceUrl);
    if (url.protocol !== "https:") {
        throw new Error("Ad thumbnail URL must use HTTPS");
    }

    const response = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(AD_THUMBNAIL_DOWNLOAD_TIMEOUT_MS),
    });

    if (!response.ok) {
        throw new Error(`Ad thumbnail download returned HTTP ${response.status}`);
    }

    const contentType = response.headers
        .get("content-type")
        ?.split(";", 1)[0]
        ?.trim()
        .toLowerCase();

    if (!contentType || !ALLOWED_AD_THUMBNAIL_TYPES.has(contentType)) {
        throw new Error("Ad thumbnail returned an unsupported content type");
    }

    const declaredSize = Number(response.headers.get("content-length"));
    if (
        Number.isFinite(declaredSize) &&
        declaredSize > MAX_AD_THUMBNAIL_BYTES
    ) {
        throw new Error("Ad thumbnail is too large");
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_AD_THUMBNAIL_BYTES) {
        throw new Error("Ad thumbnail is too large");
    }

    const path = `thumbnails/${metaAdId}`;
    const { error } = await supabase.storage
        .from(AD_CREATIVE_BUCKET)
        .upload(path, bytes, {
            contentType,
            cacheControl: "31536000",
            upsert: true,
        });

    if (error) throw error;

    const { data } = supabase.storage
        .from(AD_CREATIVE_BUCKET)
        .getPublicUrl(path);

    return data.publicUrl;
}

function isPermanentAdThumbnailUrl(value: string | null) {
    if (!value) return false;

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
    if (!supabaseUrl) return false;

    return value.startsWith(
        `${supabaseUrl}/storage/v1/object/public/${AD_CREATIVE_BUCKET}/`,
    );
}

async function getMetaGraphAd(metaAdId: string): Promise<ConversationAdDetails> {
    const accessTokens = [...new Set(
        [
            process.env.META_ADS_ACCESS_TOKEN?.trim(),
            process.env.META_ACCESS_TOKEN?.trim(),
        ].filter((value): value is string => Boolean(value)),
    )];
    if (accessTokens.length === 0) {
        throw new Error("Meta Ads access token is not configured");
    }

    let firstError: unknown = null;
    for (const accessToken of accessTokens) {
        try {
            return await requestMetaGraphAd(metaAdId, accessToken);
        } catch (error) {
            firstError ??= error;
        }
    }

    for (const accessToken of accessTokens) {
        try {
            return await requestMetaGraphAd(metaAdId, accessToken, false);
        } catch (error) {
            firstError ??= error;
        }
    }

    throw firstError ?? new Error("Meta ad lookup failed");
}

async function requestMetaGraphAd(
    metaAdId: string,
    accessToken: string,
    includeCreative = true,
): Promise<ConversationAdDetails> {
    const apiVersion = (
        process.env.META_GRAPH_API_VERSION?.trim() || "v25.0"
    ).replace(/^\/+|\/+$/g, "");
    const url = new URL(
        `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(metaAdId)}`,
    );
    url.searchParams.set(
        "fields",
        "id,name,campaign{id,name},adset{id,name}" +
            (includeCreative ? ",creative{image_url,thumbnail_url,video_id,object_story_spec,asset_feed_spec}" : ""),
    );

    const response = await fetch(url, {
        headers: {
            Accept: "application/json",
            Authorization: `Bearer ${accessToken}`,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(META_GRAPH_REQUEST_TIMEOUT_MS),
    });
    const payload = (await response.json().catch(() => ({}))) as MetaGraphAdResponse;

    if (!response.ok || payload.error) {
        throw new Error(
            (payload.error?.message ?? `Meta Graph API returned HTTP ${response.status}`) +
            (payload.error?.code ? ` (code ${payload.error.code}${payload.error.error_subcode ? `/${payload.error.error_subcode}` : ""})` : ""),
        );
    }

    if (!payload.id || !(payload.name || payload.campaign || payload.adset)) {
        throw new Error("Meta ad response did not include ad metadata");
    }

    const creative = payload.creative;
    const videoData = creative?.object_story_spec?.video_data;
    const assetVideo = creative?.asset_feed_spec?.videos?.find(item => item.video_id);
    const imageUrl = creative?.image_url ?? videoData?.image_url ??
        creative?.object_story_spec?.link_data?.picture ??
        creative?.asset_feed_spec?.images?.find(item => item.url)?.url ??
        assetVideo?.thumbnail_url ?? creative?.thumbnail_url ?? null;
    const videoId = creative?.video_id ?? videoData?.video_id ?? assetVideo?.video_id;
    let videoUrl: string | null = null;
    if (videoId) {
        // Video access can differ from ad access. Keep the ad metadata and
        // thumbnail when the video endpoint is unavailable to this token.
        try {
            const videoEndpoint = new URL(`https://graph.facebook.com/${apiVersion}/${encodeURIComponent(videoId)}`);
            videoEndpoint.searchParams.set("fields", "source");
            const videoResponse = await fetch(videoEndpoint, {
                headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}` },
                cache: "no-store",
                signal: AbortSignal.timeout(META_GRAPH_REQUEST_TIMEOUT_MS),
            });
            const video = await videoResponse.json().catch(() => ({}));
            if (videoResponse.ok && !video.error && typeof video.source === "string") videoUrl = video.source;
        } catch {
            // The permanent thumbnail still lets the customer identify the ad.
        }
    }

    return {
        zernioAdId: null,
        platform: "meta",
        campaignId: payload.campaign?.id ?? null,
        campaignName: payload.campaign?.name ?? null,
        adSetId: payload.adset?.id ?? null,
        adSetName: payload.adset?.name ?? null,
        name: payload.name ?? null,
        imageUrl,
        videoUrl,
    };
}

function attributionUpdateValues(ad: ConversationAdDetails, enrichedAt: string) {
    return {
        ...(ad.zernioAdId ? { zernio_ad_id: ad.zernioAdId } : {}),
        ...(ad.platform ? { platform: ad.platform } : {}),
        ...(ad.campaignId ? { campaign_id: ad.campaignId } : {}),
        ...(ad.campaignName ? { campaign_name: ad.campaignName } : {}),
        ...(ad.adSetId ? { ad_set_id: ad.adSetId } : {}),
        ...(ad.adSetName ? { ad_set_name: ad.adSetName } : {}),
        ...(ad.name ? { ad_name: ad.name } : {}),
        ...(ad.imageUrl ? { creative_image_url: ad.imageUrl } : {}),
        ...(ad.videoUrl ? { creative_video_url: ad.videoUrl } : {}),
        enrichment_status: "resolved",
        enrichment_error: null,
        enriched_at: enrichedAt,
        updated_at: enrichedAt,
    };
}

function resolveAdCity(ad: ConversationAdDetails) {
    return (
        matchMediaBudgetCity(ad.adSetName) ??
        matchMediaBudgetCity(ad.campaignName)
    )?.city ?? null;
}

async function loadUnresolvedAttributionRows(metaAdIds?: string[]) {
    const rows: UnresolvedAttributionRow[] = [];
    if (metaAdIds?.length === 0) return rows;

    for (let from = 0; ; from += BACKFILL_PAGE_SIZE) {
        let query = supabase
            .from("conversation_ad_attributions")
            .select("instagram_user_id, meta_ad_id, referral_received_at, message_id")
            .order("referral_received_at", { ascending: false })
            .range(from, from + BACKFILL_PAGE_SIZE - 1);
        query = metaAdIds ? query.in("meta_ad_id", metaAdIds)
            : query.in("enrichment_status", ["pending", "failed", "unavailable"]);
        const { data, error } = await query;

        if (error) throw error;

        const page = (data ?? []) as UnresolvedAttributionRow[];
        rows.push(...page);
        if (page.length < BACKFILL_PAGE_SIZE) break;
    }

    return rows;
}

async function backfillInstagramLocations(
    rows: UnresolvedAttributionRow[],
    resolvedAds: Map<string, ConversationAdDetails>,
) {
    const latestLocationByUser = new Map<string, string>();

    for (const row of rows) {
        if (latestLocationByUser.has(row.instagram_user_id)) continue;
        const ad = resolvedAds.get(row.meta_ad_id);
        if (!ad) continue;
        const city = resolveAdCity(ad);
        if (city) latestLocationByUser.set(row.instagram_user_id, city);
    }

    const userIdsByCity = new Map<string, string[]>();
    for (const [userId, city] of latestLocationByUser) {
        const userIds = userIdsByCity.get(city) ?? [];
        userIds.push(userId);
        userIdsByCity.set(city, userIds);
    }

    let locationsUpdated = 0;
    for (const [city, userIds] of userIdsByCity) {
        for (const ids of chunk(userIds, BACKFILL_UPDATE_BATCH_SIZE)) {
            const { data, error } = await supabase
                .from("instagram_users")
                .update({
                    location: city,
                    updated_at: new Date().toISOString(),
                })
                .in("id", ids)
                .is("location", null)
                .select("id");

            if (error) throw error;
            locationsUpdated += data?.length ?? 0;
        }
    }

    return locationsUpdated;
}

async function findAttributionId(messageId: string) {
    const { data, error } = await supabase
        .from("conversation_ad_attributions")
        .select("id")
        .eq("message_id", messageId)
        .maybeSingle();

    if (error) return null;
    return data?.id ?? null;
}

async function updateInstagramUserLatestAttribution({
    instagramUserId,
    receivedAt,
    values,
    unitName,
    requestId,
}: {
    instagramUserId: string;
    receivedAt: string;
    values: Record<string, string | null>;
    unitName?: string | null;
    requestId: string;
}) {
    const { data: current, error: readError } = await supabase
        .from("instagram_users")
        .select("last_paid_attribution_at, location")
        .eq("id", instagramUserId)
        .maybeSingle();

    if (readError) {
        console.error(
            `[zernio-webhook:${requestId}] Instagram attribution profile read failed`,
            readError,
        );
        return;
    }

    const currentAt = current?.last_paid_attribution_at
        ? new Date(current.last_paid_attribution_at).getTime()
        : Number.NEGATIVE_INFINITY;
    const nextAt = new Date(receivedAt).getTime();
    if (Number.isFinite(nextAt) && nextAt < currentAt) return;

    const updates: Record<string, string | null> = {
        ...values,
        last_paid_attribution_at: receivedAt,
        updated_at: new Date().toISOString(),
    };
    if (unitName && !current?.location?.trim()) {
        updates.location = unitName;
    }

    const { error } = await supabase
        .from("instagram_users")
        .update(updates)
        .eq("id", instagramUserId);

    if (error) {
        console.error(
            `[zernio-webhook:${requestId}] Instagram attribution profile update failed`,
            error,
        );
    }
}

async function reconcileReferralTunnels(messageIds: Array<string | null>) {
    const conversationIds = new Set<string>();
    for (const ids of chunk([...new Set(messageIds.filter((id): id is string => !!id))], BACKFILL_UPDATE_BATCH_SIZE)) {
        const { data, error } = await supabase.from("messages").select("conversation_id")
            .in("id", ids).not("conversation_id", "is", null);
        if (error) throw error;
        for (const row of data ?? []) conversationIds.add(row.conversation_id);
    }
    await runWithConcurrency([...conversationIds], META_LOOKUP_CONCURRENCY, id => reconcileConversationTunnel(id));
}

async function runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    worker: (item: T) => Promise<void>,
) {
    let nextIndex = 0;
    const workerCount = Math.min(concurrency, items.length);

    await Promise.all(
        Array.from({ length: workerCount }, async () => {
            while (nextIndex < items.length) {
                const item = items[nextIndex];
                nextIndex += 1;
                await worker(item);
            }
        }),
    );
}

function chunk<T>(items: T[], size: number) {
    const result: T[][] = [];
    for (let index = 0; index < items.length; index += size) {
        result.push(items.slice(index, index + size));
    }
    return result;
}

function toErrorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}

class ConversationAdResolutionError extends Error {
    readonly zernioError: unknown;

    constructor(zernioError: unknown, metaError: unknown) {
        super(
            `Zernio: ${toErrorMessage(zernioError)}; Meta: ${toErrorMessage(metaError)}`,
        );
        this.name = "ConversationAdResolutionError";
        this.zernioError = zernioError;
    }
}

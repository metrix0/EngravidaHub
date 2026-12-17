// lib/zernio/messageText.ts
import { zernioExternalMessageId } from "@/lib/zernio/client";

const INSTAGRAM_MESSAGE_MAX_LENGTH = 1000;

export function splitInstagramMessage(value: string) {
    const chunks: string[] = [];
    let remaining = value.trim();

    while (remaining.length > INSTAGRAM_MESSAGE_MAX_LENGTH) {
        const window = remaining.slice(0, INSTAGRAM_MESSAGE_MAX_LENGTH);
        const minimumPreferredSplit = Math.floor(
            INSTAGRAM_MESSAGE_MAX_LENGTH * 0.5,
        );
        let splitAt = findLastSentenceBoundary(window);

        if (splitAt < minimumPreferredSplit) {
            const newlineIndex = window.lastIndexOf("\n");
            if (newlineIndex >= minimumPreferredSplit) {
                splitAt = newlineIndex;
            }
        }

        if (splitAt < minimumPreferredSplit) {
            const whitespaceIndex = Math.max(
                window.lastIndexOf(" "),
                window.lastIndexOf("\t"),
            );
            if (whitespaceIndex > 0) {
                splitAt = whitespaceIndex;
            }
        }

        if (splitAt <= 0) {
            splitAt = safeTextSplitIndex(
                remaining,
                INSTAGRAM_MESSAGE_MAX_LENGTH,
            );
        }

        const chunk = remaining.slice(0, splitAt).trim();
        if (!chunk) {
            splitAt = safeTextSplitIndex(
                remaining,
                INSTAGRAM_MESSAGE_MAX_LENGTH,
            );
        } else {
            chunks.push(chunk);
            remaining = remaining.slice(splitAt).trimStart();
            continue;
        }

        chunks.push(remaining.slice(0, splitAt).trim());
        remaining = remaining.slice(splitAt).trimStart();
    }

    if (remaining) chunks.push(remaining);
    return chunks;
}

function findLastSentenceBoundary(value: string) {
    let boundary = -1;

    for (let index = 0; index < value.length - 1; index += 1) {
        if (
            (value[index] === "." ||
                value[index] === "!" ||
                value[index] === "?") &&
            /\s/.test(value[index + 1] ?? "")
        ) {
            boundary = index + 1;
        }
    }

    return boundary;
}

function safeTextSplitIndex(value: string, maxLength: number) {
    let splitAt = Math.min(maxLength, value.length);

    const previousCode = value.charCodeAt(splitAt - 1);
    const nextCode = value.charCodeAt(splitAt);

    if (
        previousCode >= 0xd800 &&
        previousCode <= 0xdbff &&
        nextCode >= 0xdc00 &&
        nextCode <= 0xdfff
    ) {
        splitAt -= 1;
    }

    return Math.max(splitAt, 1);
}

export function socialZernioExternalMessageId(
    messageId: string,
    channel: string | null,
) {
    return zernioExternalMessageId(
        channel === "Facebook" ? `facebook:${messageId}` : messageId,
    );
}

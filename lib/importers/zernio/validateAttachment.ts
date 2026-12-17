// lib/importers/zernio/validateAttachment.ts
export function validateDownloadedAttachment(
    file: ArrayBuffer,
    responseMime: string | null,
    mimeType: string,
) {
    const declared = (responseMime ?? "").split(";", 1)[0].trim().toLowerCase();
    const prefix = new TextDecoder().decode(file.slice(0, 4096)).trimStart();
    const looksLikeHtml = /^(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html\b|html\b|head\b|body\b)/i.test(prefix);
    const isTextFile = mimeType === "text/plain" || mimeType === "text/csv";
    const isMedia = /^(?:image|audio|video)\//.test(mimeType);

    if (declared === "text/html" || declared === "application/xhtml+xml" ||
        (!isTextFile && looksLikeHtml) ||
        (isMedia && (declared === "application/json" || declared.endsWith("+json")))) {
        throw new Error("Zernio returned a webpage or JSON instead of the attachment.");
    }
}

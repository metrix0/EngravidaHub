// lib/inbox/whatsappTransfer.ts
export const WHATSAPP_TRANSFER_TEMPLATE_URL = "https://hub.engravida.com.br/whatsapp";
export const WHATSAPP_TRANSFER_SHORT_CODE = /^[A-Za-z0-9_-]{16}$/;
export const WHATSAPP_TRANSFER_PREVIEW_ORIGIN = "https://preview-engravida.vercel.app";
export const WHATSAPP_TRANSFER_MESSAGE_PARAM = "mensagem";
const DEFAULT_WHATSAPP_NUMBER = "5511949180394";
const WHATSAPP_TRANSFER_MESSAGES = new Map([
    ["fiv", "(4) Gostaria de agendar uma consulta."],
    ["congelamento", "(3) Gostaria de agendar uma consulta."],
    ["lgbt", "(1) Gostaria de agendar uma consulta."],
    ["laqueadura", "(2) Gostaria de agendar uma consulta."],
]);
const WHATSAPP_TRANSFER_VARIANTS = new Map([
    ["/whatsapp_novo", ""],
    ["/whatsapp_novo_fiv", "fiv"],
    ["/whatsapp_novo_congelamento", "congelamento"],
    ["/whatsapp_novo_lgbt", "lgbt"],
    ["/whatsapp_novo_laqueadura", "laqueadura"],
]);
export const WHATSAPP_TRANSFER_COMMANDS = [...WHATSAPP_TRANSFER_VARIANTS.keys()];

export function getWhatsAppTransferTemplateUrl(command: string, code?: string, previewToken?: string) {
    const variant = WHATSAPP_TRANSFER_VARIANTS.get(command);
    if (variant === undefined) return null;
    // Keep the saved variants usable as direct WhatsApp links before the short-link handler is deployed.
    if (!code) {
        return variant
            ? buildWhatsAppTransferUrl(DEFAULT_WHATSAPP_NUMBER, null, undefined, variant).href
            : WHATSAPP_TRANSFER_TEMPLATE_URL;
    }

    const url = variant && previewToken
        // This existing route shape records the send independently of the host.
        ? new URL("/api/whatsapp-transfer/" + previewToken, WHATSAPP_TRANSFER_PREVIEW_ORIGIN)
        : new URL(WHATSAPP_TRANSFER_TEMPLATE_URL + "/" + code);
    if (variant) url.searchParams.set(WHATSAPP_TRANSFER_MESSAGE_PARAM, variant);
    return url.href;
}

const ZERO_WIDTH_ALPHABET = "\u200b\u200c\u200d\u2060";
export const WHATSAPP_TRANSFER_TOKEN = /^[a-f0-9]{32}$/;

// Two zero-width format characters encode each hexadecimal digit; no variation selectors.
export function encodeWhatsAppTransferToken(token: string) {
    if (!WHATSAPP_TRANSFER_TOKEN.test(token)) throw new Error("Invalid transfer token");
    return "\u2063" + [...token].map(digit => {
        const value = parseInt(digit, 16);
        return ZERO_WIDTH_ALPHABET[value >> 2] + ZERO_WIDTH_ALPHABET[value & 3];
    }).join("") + "\u2063";
}

export function buildWhatsAppTransferUrl(
    number: string,
    channel?: string | null,
    token?: string,
    variant?: string | null,
) {
    if (!/^[1-9]\d{9,14}$/.test(number)) throw new Error("Invalid WhatsApp destination");
    const source = channel === "Facebook" ? "Messenger" : channel === "Instagram" ? "Instagram" : null;
    const marker = source && token ? encodeWhatsAppTransferToken(token) : "";
    const message = variant ? WHATSAPP_TRANSFER_MESSAGES.get(variant) : undefined;
    const text = message
        ? message + marker
        : "Olá!" + marker + (source
            ? " Vim pelo " + source + ", gostaria de continuar meu atendimento."
            : " Gostaria de continuar meu atendimento.");
    const url = new URL("https://wa.me/" + number);
    url.searchParams.set("text", text);
    return url;
}

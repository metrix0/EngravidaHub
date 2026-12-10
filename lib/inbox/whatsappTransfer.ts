// lib/inbox/whatsappTransfer.ts
export const WHATSAPP_TRANSFER_TEMPLATE_URL = "https://hub.engravida.com.br/whatsapp";
export const WHATSAPP_TRANSFER_SHORT_CODE = /^[A-Za-z0-9_-]{16}$/;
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

export function buildWhatsAppTransferUrl(number: string, channel?: string | null, token?: string) {
    if (!/^[1-9]\d{9,14}$/.test(number)) throw new Error("Invalid WhatsApp destination");
    const source = channel === "Facebook" ? "Messenger" : channel === "Instagram" ? "Instagram" : null;
    const greeting = "Olá!" + (source && token ? encodeWhatsAppTransferToken(token) : "");
    const text = source
        ? greeting + " Vim pelo " + source + ", gostaria de continuar meu atendimento."
        : greeting + " Gostaria de continuar meu atendimento.";
    const url = new URL("https://wa.me/" + number);
    url.searchParams.set("text", text);
    return url;
}

// lib/inbox/whatsappTransfer.ts
export const WHATSAPP_TRANSFER_TEMPLATE_URL = "https://wa.me/5511949180394?text=Ol%C3%A1%21+Gostaria+de+continuar+meu+atendimento.";
export const WHATSAPP_TRANSFER_TOKEN = /^[a-f0-9]{32}$/;

// Each hexadecimal digit becomes an invisible Unicode variation selector.
export function encodeWhatsAppTransferToken(token: string) {
    if (!WHATSAPP_TRANSFER_TOKEN.test(token)) throw new Error("Invalid transfer token");
    return "\u2063" + [...token].map(digit => String.fromCharCode(0xfe00 + parseInt(digit, 16))).join("") + "\u2063";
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

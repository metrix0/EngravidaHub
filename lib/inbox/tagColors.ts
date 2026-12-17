export const INBOX_TAG_COLORS = [
    { value: "gray", label: "Cinza", style: { backgroundColor: "var(--color-slate-100)", color: "var(--color-slate-500)" } },
    { value: "red", label: "Vermelho", style: { backgroundColor: "var(--color-red-soft)", color: "var(--color-red)" } },
    { value: "orange", label: "Laranja", style: { backgroundColor: "var(--color-orange-soft)", color: "var(--color-orange)" } },
    { value: "green", label: "Verde", style: { backgroundColor: "var(--color-green-soft)", color: "var(--color-green)" } },
    { value: "blue", label: "Azul", style: { backgroundColor: "var(--color-blue-soft)", color: "var(--color-blue)" } },
    { value: "pink", label: "Rosa", style: { backgroundColor: "var(--color-pink-soft)", color: "var(--color-pink)" } },
    { value: "purple", label: "Roxo", style: { backgroundColor: "var(--color-purple-soft)", color: "var(--color-purple)" } },
] as const;

export type InboxTagColor = typeof INBOX_TAG_COLORS[number]["value"];

export function isInboxTagColor(value: unknown): value is InboxTagColor {
    return INBOX_TAG_COLORS.some((option) => option.value === value);
}

export function getInboxTagColor(value: unknown) {
    return INBOX_TAG_COLORS.find((option) => option.value === value) ?? INBOX_TAG_COLORS[0];
}

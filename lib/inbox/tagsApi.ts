import type { InboxTag } from "@/types/inbox";
import type { InboxTagColor } from "@/lib/inbox/tagColors";

async function request<T>(query = "", init?: RequestInit): Promise<T> {
    const response = await fetch("/api/inbox/tags" + query, { cache: "no-store", ...init });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? "Não foi possível atualizar as tags.");
    return body as T;
}

function json(method: string, body: object): RequestInit {
    return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function fetchInboxTags(contactId?: string) {
    return request<{ tags: InboxTag[]; assignedIds: string[] }>(contactId ? "?contact_id=" + encodeURIComponent(contactId) : "");
}
export function saveInboxTag(name: string, id?: string, color?: InboxTagColor) {
    return request<{ tag: InboxTag }>("", json(id ? "PATCH" : "POST", { id, name, color }));
}
export function deleteInboxTag(id: string) {
    return request<{ ok: true }>("?id=" + encodeURIComponent(id), { method: "DELETE" });
}
export function setInboxContactTag(contactId: string, tagId: string, assigned: boolean) {
    return request<{ ok: true }>("", json("PUT", { contactId, tagId, assigned }));
}

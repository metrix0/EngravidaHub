import type { InboxTag, InboxThreadListItem } from "@/types/inbox";

export type InboxTagChange = {
    contactId: string;
    tag: InboxTag;
    assigned: boolean;
};

/** Overlay only the changed contact/tag pairs, preserving incoming messages and other attendants' tags. */
export function applyInboxTagChanges<T extends InboxThreadListItem>(item: T, changes: readonly InboxTagChange[]): T {
    const relevant = changes.filter((change) => change.contactId === item.instagram_user_id);
    if (!relevant.length) return item;
    const tags = new Map((item.tags ?? []).map((tag) => [tag.id, tag]));
    for (const { tag, assigned } of relevant) {
        if (assigned) {
            if (!tags.has(tag.id)) tags.set(tag.id, tag);
        } else tags.delete(tag.id);
    }
    return { ...item, tags: [...tags.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")) };
}

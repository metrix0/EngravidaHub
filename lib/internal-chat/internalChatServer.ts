// lib/internal-chat/internalChatServer.ts
import type { User } from "@supabase/supabase-js";

import { supabase } from "@/lib";
import { listAuthUsers } from "@/lib/supabase/authAdmin";
import type {
  InternalChatUser,
  InternalConversationSummary,
  InternalGroupSummary,
} from "@/types/internalChat";

const ONLINE_WINDOW_MS = 90_000;

type PermissionRow = {
  auth_user_id: string;
  preset: string;
  queue_id: string | null;
  active: boolean;
};

type AttendantRow = {
  auth_user_id: string | null;
  name: string;
  queue_id: string | null;
  is_online: boolean;
};

type QueueRow = {
  id: string;
  name: string;
};

type PresenceRow = {
  auth_user_id: string;
  last_seen_at: string;
};

type InternalGroupRow = {
  id: string;
  queue_id: string | null;
  name: string;
  last_message_text: string | null;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
};

type InternalGroupMemberRow = {
  group_id: string;
  auth_user_id: string;
  automatic: boolean;
  manual: boolean;
  unread_count: number;
  last_read_at: string | null;
};

export async function getInternalChatUsers({
  excludeUserId,
}: {
  excludeUserId?: string | null;
} = {}): Promise<InternalChatUser[]> {
  const [
    authUsersResult,
    permissionsResult,
    attendantsResult,
    queuesResult,
    presenceResult,
  ] = await Promise.all([
    listAuthUsers().catch((error) => {
      console.error(
        "[internal-chat] auth user list unavailable; using database fallback",
        error,
      );
      return [] as User[];
    }),
    supabase.from("user_permissions").select("auth_user_id, preset, active, queue_id"),
    supabase
      .from("attendants")
      .select("auth_user_id, name, queue_id, is_online"),
    supabase.from("queues").select("id, name"),
    supabase.from("user_presence").select("auth_user_id, last_seen_at"),
  ]);

  if (permissionsResult.error) throw permissionsResult.error;
  if (attendantsResult.error) throw attendantsResult.error;
  if (queuesResult.error) throw queuesResult.error;
  if (presenceResult.error) throw presenceResult.error;

  const permissions = new Map(
    ((permissionsResult.data ?? []) as PermissionRow[]).map((row) => [
      row.auth_user_id,
      row,
    ]),
  );
  const attendants = new Map(
    ((attendantsResult.data ?? []) as AttendantRow[])
      .filter((row) => row.auth_user_id)
      .map((row) => [row.auth_user_id!, row]),
  );
  const queues = new Map(
    ((queuesResult.data ?? []) as QueueRow[]).map((row) => [row.id, row]),
  );
  const presences = new Map(
    ((presenceResult.data ?? []) as PresenceRow[]).map((row) => [
      row.auth_user_id,
      row,
    ]),
  );
  const authUsers = new Map(
    authUsersResult.map((user) => [user.id, user] as const),
  );
  const userIds = new Set([
    ...authUsers.keys(),
    ...permissions.keys(),
    ...attendants.keys(),
  ]);

  const now = Date.now();

  return [...userIds]
    .filter((userId) => userId !== excludeUserId)
    .map((userId) => {
      const authUser = authUsers.get(userId) ?? null;
      const permission = permissions.get(userId) ?? null;
      const attendant = attendants.get(userId) ?? null;
      const presence = presences.get(userId) ?? null;
      const lastSeenAt = presence?.last_seen_at ?? null;
      const heartbeatOnline = Boolean(
        lastSeenAt && now - new Date(lastSeenAt).getTime() <= ONLINE_WINDOW_MS,
      );
      // Linked attendants already have an explicit CRM online/offline state.
      // Presence is only the fallback for users without an attendant record.
      const online = attendant ? Boolean(attendant.is_online) : heartbeatOnline;
      const queueId = attendant ? attendant.queue_id : permission?.queue_id ?? null;

      return {
        id: userId,
        email: authUser?.email ?? null,
        name:
          attendant?.name ??
          (authUser ? getAuthUserName(authUser) : "Usuário"),
        preset: permission?.preset ?? null,
        attendant_name: attendant?.name ?? null,
        queue_name: queueId
          ? (queues.get(queueId)?.name ?? null)
          : null,
        active: permission?.active ?? true,
        online,
        last_seen_at: lastSeenAt,
      } satisfies InternalChatUser;
    })
    .sort((first, second) => {
      if (first.online !== second.online) return first.online ? -1 : 1;
      return first.name.localeCompare(second.name, "pt-BR");
    });
}

export async function getInternalChatUserById(
  userId: string,
): Promise<InternalChatUser | null> {
  const users = await getInternalChatUsers();
  return users.find((user) => user.id === userId) ?? null;
}

export async function getInternalConversationSummaries(
  authUserId: string,
  allUsers?: InternalChatUser[],
): Promise<InternalConversationSummary[]> {
  const { data: conversations, error: conversationsError } = await supabase
    .from("internal_conversations")
    .select("*")
    .or(`user_a_id.eq.${authUserId},user_b_id.eq.${authUserId}`)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });

  if (conversationsError) throw conversationsError;

  const rows = conversations ?? [];
  const conversationIds = rows.map((row) => row.id);
  const users = allUsers ?? (await getInternalChatUsers());
  const usersById = new Map(users.map((item) => [item.id, item]));
  const unreadCounts = new Map<string, number>();

  if (conversationIds.length > 0) {
    const { data: unreadMessages, error: unreadError } = await supabase
      .from("internal_messages")
      .select("conversation_id")
      .in("conversation_id", conversationIds)
      .neq("sender_auth_user_id", authUserId)
      .is("read_at", null);

    if (unreadError) throw unreadError;

    for (const message of unreadMessages ?? []) {
      unreadCounts.set(
        message.conversation_id,
        (unreadCounts.get(message.conversation_id) ?? 0) + 1,
      );
    }
  }

  return rows
    .map((conversation) => {
      const peerId = getPeerUserId(conversation, authUserId);
      const peer = usersById.get(peerId);
      if (!peer) return null;

      return {
        id: conversation.id,
        peer,
        last_message_text: conversation.last_message_text,
        last_message_at: conversation.last_message_at,
        unread_count: unreadCounts.get(conversation.id) ?? 0,
        created_at: conversation.created_at,
        updated_at: conversation.updated_at,
      } satisfies InternalConversationSummary;
    })
    .filter((item): item is InternalConversationSummary => Boolean(item));
}

export async function getInternalUserNamesByIds(userIds: string[]) {
  if (userIds.length === 0) return new Map<string, string>();

  const users = await getInternalChatUsers();
  const requested = new Set(userIds);

  return new Map(
    users
      .filter((user) => requested.has(user.id))
      .map((user) => [user.id, user.name]),
  );
}

export async function requireInternalConversationParticipant({
  conversationId,
  authUserId,
}: {
  conversationId: string;
  authUserId: string;
}) {
  const { data, error } = await supabase
    .from("internal_conversations")
    .select("*")
    .eq("id", conversationId)
    .or(`user_a_id.eq.${authUserId},user_b_id.eq.${authUserId}`)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function requireInternalGroupMember({
  groupId,
  authUserId,
}: {
  groupId: string;
  authUserId: string;
}) {
  const { data: member, error: memberError } = await supabase
    .from("internal_group_members")
    .select(
      "group_id, auth_user_id, automatic, manual, unread_count, last_read_at",
    )
    .eq("group_id", groupId)
    .eq("auth_user_id", authUserId)
    .or("automatic.eq.true,manual.eq.true")
    .maybeSingle();

  if (memberError) throw memberError;
  if (!member) return null;

  const { data: group, error: groupError } = await supabase
    .from("internal_groups")
    .select("*")
    .eq("id", groupId)
    .eq("active", true)
    .maybeSingle();

  if (groupError) throw groupError;
  if (!group) return null;

  return {
    group: group as InternalGroupRow,
    member: member as InternalGroupMemberRow,
  };
}

export async function getInternalGroupSummaries(
  authUserId: string,
  allUsers?: InternalChatUser[],
): Promise<InternalGroupSummary[]> {
  const { data: memberships, error: membershipsError } = await supabase
    .from("internal_group_members")
    .select(
      "group_id, auth_user_id, automatic, manual, unread_count, last_read_at",
    )
    .eq("auth_user_id", authUserId)
    .or("automatic.eq.true,manual.eq.true");

  if (membershipsError) throw membershipsError;

  const memberRows = (memberships ?? []) as InternalGroupMemberRow[];
  const groupIds = memberRows.map((membership) => membership.group_id);
  if (groupIds.length === 0) return [];

  const [groupsResult, allMembersResult] = await Promise.all([
    supabase
      .from("internal_groups")
      .select(
        "id, queue_id, name, last_message_text, last_message_at, created_at, updated_at",
      )
      .in("id", groupIds)
      .eq("active", true),
    supabase
      .from("internal_group_members")
      .select("group_id, auth_user_id, automatic, manual")
      .in("group_id", groupIds)
      .or("automatic.eq.true,manual.eq.true"),
  ]);

  if (groupsResult.error) throw groupsResult.error;
  if (allMembersResult.error) throw allMembersResult.error;

  const allMemberRows = (allMembersResult.data ?? []) as Array<
    Pick<
      InternalGroupMemberRow,
      "group_id" | "auth_user_id" | "automatic" | "manual"
    >
  >;
  const requestedMemberIds = new Set(
    allMemberRows.map((row) => row.auth_user_id),
  );
  const memberNamesById = allUsers
    ? new Map(
        allUsers
          .filter((user) => requestedMemberIds.has(user.id))
          .map((user) => [user.id, user.name]),
      )
    : await getInternalUserNamesByIds([...requestedMemberIds]);
  const membersByGroup = new Map<string, Array<{ id: string; name: string }>>();

  for (const row of allMemberRows) {
    const current = membersByGroup.get(row.group_id) ?? [];
    current.push({
      id: row.auth_user_id,
      name: memberNamesById.get(row.auth_user_id) ?? "Usuário",
    });
    membersByGroup.set(row.group_id, current);
  }

  for (const members of membersByGroup.values()) {
    members.sort((first, second) =>
      first.name.localeCompare(second.name, "pt-BR"),
    );
  }

  const membershipByGroup = new Map(
    memberRows.map((membership) => [membership.group_id, membership]),
  );

  return ((groupsResult.data ?? []) as InternalGroupRow[])
    .map((group) => {
      const members = membersByGroup.get(group.id) ?? [];

      return {
        id: group.id,
        queue_id: group.queue_id,
        name: group.name,
        member_count: members.length,
        members,
        last_message_text: group.last_message_text,
        last_message_at: group.last_message_at,
        unread_count: membershipByGroup.get(group.id)?.unread_count ?? 0,
        created_at: group.created_at,
        updated_at: group.updated_at,
      };
    })
    .sort((first, second) => {
      const firstTime = first.last_message_at
        ? new Date(first.last_message_at).getTime()
        : 0;
      const secondTime = second.last_message_at
        ? new Date(second.last_message_at).getTime()
        : 0;
      if (firstTime !== secondTime) return secondTime - firstTime;
      return first.name.localeCompare(second.name, "pt-BR");
    });
}

export async function getInternalGroupSummaryById({
  groupId,
  authUserId,
}: {
  groupId: string;
  authUserId: string;
}) {
  const groups = await getInternalGroupSummaries(authUserId);
  return groups.find((group) => group.id === groupId) ?? null;
}

export function getPeerUserId(
  conversation: { user_a_id: string; user_b_id: string },
  currentUserId: string,
) {
  return conversation.user_a_id === currentUserId
    ? conversation.user_b_id
    : conversation.user_a_id;
}

export function makeParticipantKey(firstUserId: string, secondUserId: string) {
  return [firstUserId, secondUserId].sort().join(":");
}

export function getCurrentAuthUserName(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown>;
}) {
  const metadata = user.user_metadata ?? {};

  return (
    getMetadataString(metadata, "name") ??
    getMetadataString(metadata, "full_name") ??
    getMetadataString(metadata, "display_name") ??
    getMetadataString(metadata, "user_name") ??
    user.email?.split("@")[0] ??
    "Usuário"
  );
}

function getAuthUserName(user: User) {
  return getCurrentAuthUserName(user);
}

function getMetadataString(metadata: Record<string, unknown>, key: string) {
  const value = metadata[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

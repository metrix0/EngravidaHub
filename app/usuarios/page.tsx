// app/usuarios/page.tsx
"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
    Briefcase,
    Check,
    ChevronDown,
    ChevronRight,
    Crown,
    Headphones,
    LockKeyhole,
    LoaderCircle,
    Mail,
    Megaphone,
    Search,
    ShieldCheck,
    UsersRound,
    UserPlus,
} from "lucide-react";

import {
    SidePanel,
    Skeleton,
    AdvancedFilterButton,
    DataTable,
    Pagination,
    TableHeaderPreset,
    HoverBadgeList,
    DetailsSidePanel,
    DropdownSelect,
    type HoverBadgeListItem,
    type DataTableColumn,
    type DropdownSelectOption,
} from "@/components";
import { useCurrentUser } from "@/components/auth/CurrentUserProvider";
import { InitialsAvatar } from "@/components/conversations/InitialsAvatar";

type TabId =
    | "dashboard"
    | "gerencial"
    | "financeiro"
    | "conversas"
    | "jornada"
    | "eventos"
    | "assistente"
    | "usuarios"
    | "saude"
    | "inbox"
    | "configuracoes_inbox"
    | "performance"
    | "agendamentos"
    | "orcamentos"
    | "inteligencia_agenda"
    | "mensagem_ativa"
    | "robo_atendimento"
    | "leads"
    | "internos"
    | "clientes"
    | "funil";

type PresetId = "admin" | "gestor" | "atendente" | "marketing";

const NO_PRESET_ID = "__none__" as const;
const NO_VALUE_ID = "__none__" as const;
type AccessPresetId = PresetId | typeof NO_PRESET_ID;

type ColorName = "blue" | "green" | "orange" | "red";

type PermissionTab = {
    id: TabId;
    label: string;
    href: string;
    color: ColorName;
    position: number;
};

type PermissionPreset = {
    id: PresetId;
    name: string;
    color: ColorName;
    icon: "crown" | "briefcase" | "headphones" | "megaphone";
    default_tabs: TabId[];
};

type ApiUser = {
    id: string;
    email: string | null;
    name: string;
    created_at: string;
    last_sign_in_at: string | null;
    invited_at: string | null;
    email_confirmed_at: string | null;
};

type UserPermission = {
    auth_user_id: string;
    preset: AccessPresetId;
    allowed_tabs: TabId[];
    attendant_id: string | null;
    unit_id: string | null;
    queue_id: string | null;
    active: boolean;
};

type Unit = {
    id: string;
    name: string;
    city: string;
};

type Queue = {
    id: string;
    name: string;
    sector: string;
    unit_id: string | null;
    unit_name: string | null;
    active: boolean;
};

type InternalGroup = {
    id: string;
    queue_id: string | null;
    name: string;
    active: boolean;
};

type GroupMembership = {
    group_id: string;
    auth_user_id: string;
    automatic: boolean;
    manual: boolean;
};

type Attendant = {
    id: string;
    name: string;
    email: string | null;
    active: boolean;
    is_online: boolean;
    auth_user_id: string | null;
    unit_id: string | null;
    unit_name: string;
    queue_id: string | null;
    queue_name: string | null;
};

type ApiResponse = {
    users: ApiUser[];
    permissions: UserPermission[];
    attendants: Attendant[];
    queues: Queue[];
    groups: InternalGroup[];
    group_memberships: GroupMembership[];
};

type UserView = {
    id: string;
    email: string | null;
    name: string;
    can_invite: boolean;
    invited_at: string | null;
    preset: PermissionPreset | null;
    permission: UserPermission | null;
    allowed_tabs: TabId[];
    tabs: PermissionTab[];
    attendant: Attendant | null;
    attendant_id: string | null;
    unit_id: string | null;
    unit_name: string;
    queue_id: string | null;
    queue_name: string;
    group_ids: string[];
    manual_group_ids: string[];
    automatic_group_ids: string[];
    group_names: string[];
    active: boolean;
};

const TABS: PermissionTab[] = [
    { id: "dashboard", label: "Dashboard", href: "/", color: "blue", position: 10 },
    { id: "gerencial", label: "Gerencial", href: "/gerencial", color: "blue", position: 12 },
    { id: "financeiro", label: "Financeiro", href: "/financeiro", color: "blue", position: 15 },
    { id: "conversas", label: "Conversas", href: "/conversas", color: "green", position: 20 },
    { id: "jornada", label: "Jornada", href: "/jornada", color: "orange", position: 30 },
    { id: "eventos", label: "Eventos", href: "/eventos", color: "orange", position: 40 },
    { id: "assistente", label: "Assistente IA", href: "/assistente", color: "blue", position: 45 },
    { id: "usuarios", label: "Usuários", href: "/usuarios", color: "red", position: 50 },
    { id: "saude", label: "Saúde", href: "/saude", color: "red", position: 55 },
    { id: "inbox", label: "Inbox", href: "/inbox", color: "green", position: 60 },
    { id: "configuracoes_inbox", label: "Configurações Inbox", href: "/configuracoes-inbox", color: "red", position: 61 },
    { id: "performance", label: "Performance", href: "/performance", color: "red", position: 62 },
    { id: "agendamentos", label: "Agendamentos", href: "/agendamentos", color: "green", position: 65 },
    { id: "orcamentos", label: "Orçamentos", href: "/orcamentos", color: "green", position: 65.25 },
    { id: "inteligencia_agenda", label: "Inteligência Agenda", href: "/inteligencia-agenda", color: "green", position: 65.5 },
    { id: "mensagem_ativa", label: "Mensagem Ativa", href: "/mensagem-ativa", color: "green", position: 66 },
    { id: "leads", label: "Leads", href: "/leads", color: "orange", position: 66.5 },
    { id: "robo_atendimento", label: "Robô Atendimento", href: "/robo-atendimento", color: "green", position: 67 },
    { id: "internos", label: "Internos", href: "/internos", color: "red", position: 70 },
    { id: "clientes", label: "Clientes", href: "/clientes", color: "green", position: 80 },
    { id: "funil", label: "Funil", href: "/funil", color: "green", position: 90 },
];

const PRESETS: PermissionPreset[] = [
    {
        id: "admin",
        name: "Admin",
        color: "red",
        icon: "crown",
        default_tabs: [
            "dashboard",
            "gerencial",
            "financeiro",
            "conversas",
            "jornada",
            "eventos",
            "assistente",
            "usuarios",
            "saude",
            "inbox",
            "configuracoes_inbox",
            "performance",
            "agendamentos",
            "orcamentos",
            "inteligencia_agenda",
            "mensagem_ativa",
            "robo_atendimento",
            "leads",
            "internos",
            "clientes",
            "funil",
        ],
    },
    {
        id: "gestor",
        name: "Gestor",
        color: "blue",
        icon: "briefcase",
        default_tabs: [
            "dashboard",
            "financeiro",
            "conversas",
            "jornada",
            "eventos",
            "assistente",
            "performance",
            "inteligencia_agenda",
            "internos",
            "clientes",
            "funil",
        ],
    },
    {
        id: "atendente",
        name: "Atendente",
        color: "green",
        icon: "headphones",
        default_tabs: [
            "inbox",
            "agendamentos",
            "inteligencia_agenda",
            "mensagem_ativa",
            "internos",
            "clientes",
            "funil",
        ],
    },
    {
        id: "marketing",
        name: "Marketing",
        color: "orange",
        icon: "megaphone",
        default_tabs: [
            "dashboard",
            "conversas",
            "jornada",
            "eventos",
            "assistente",
            "mensagem_ativa",
            "internos",
        ],
    },
];

const colorClasses: Record<
    ColorName,
    { iconBg: string; iconText: string; softBg: string; text: string }
> = {
    blue: { iconBg: "bg-blue-soft", iconText: "text-blue", softBg: "bg-blue-soft", text: "text-blue" },
    green: { iconBg: "bg-green-soft", iconText: "text-green", softBg: "bg-green-soft", text: "text-green" },
    orange: { iconBg: "bg-orange-soft", iconText: "text-orange", softBg: "bg-orange-soft", text: "text-orange" },
    red: { iconBg: "bg-red-soft", iconText: "text-red", softBg: "bg-red-soft", text: "text-red" },
};

const presetIcons = {
    crown: Crown,
    briefcase: Briefcase,
    headphones: Headphones,
    megaphone: Megaphone,
};

const EMPTY_VALUE = "—";
const USERS_PER_PAGE = 25;
const INVITATION_DRAFT_ID = "__invitation_draft__";

const TAB_COLOR_ORDER: Record<ColorName, number> = {
    blue: 10,
    green: 20,
    orange: 30,
    red: 40,
};

export default function UsuariosPage() {
    const { currentUser } = useCurrentUser();
    const [data, setData] = useState<ApiResponse | null>(null);
    const [units, setUnits] = useState<Unit[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [savingUserId, setSavingUserId] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const [presetValues, setPresetValues] = useState<string[]>([]);
    const [statusValues, setStatusValues] = useState<string[]>([]);
    const [currentPage, setCurrentPage] = useState(1);
    const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
    const [invitationDraft, setInvitationDraft] = useState<ApiResponse | null>(null);
    const [invitationAuthUserId, setInvitationAuthUserId] = useState<string | null>(null);
    const [sendingInvitation, setSendingInvitation] = useState(false);
    const [invitationError, setInvitationError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    async function loadUsers() {
        setLoading(true);

        try {
            setError(null);

            const [response, unitsResponse] = await Promise.all([
                fetch("/api/usuarios", { cache: "no-store" }),
                fetch("/api/usuarios/units", { cache: "no-store" }),
            ]);
            const json: ApiResponse | { error?: string } = await response.json();
            const unitsJson: { units?: Unit[]; error?: string } =
                await unitsResponse.json();

            if (!response.ok) {
                throw new Error(
                    "error" in json && json.error
                        ? json.error
                        : "Erro ao carregar usuários",
                );
            }

            if (!unitsResponse.ok) {
                throw new Error(unitsJson.error ?? "Erro ao carregar unidades");
            }

            setData(json as ApiResponse);
            setUnits(unitsJson.units ?? []);
        } catch (loadError) {
            console.error("[usuarios] failed to load", loadError);
            setError(
                loadError instanceof Error
                    ? loadError.message
                    : "Erro ao carregar usuários",
            );
            setData(null);
            setUnits([]);
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        void loadUsers();
    }, []);

    const users = useMemo<UserView[]>(
        () => data ? buildUserViews(data, units) : [],
        [data, units],
    );

    const filteredUsers = useMemo(() => {
        const term = search.trim().toLowerCase();

        return users.filter((user) => {
            if (presetValues.length > 0) {
                const userPresetValue = user.preset?.id ?? NO_PRESET_ID;
                if (!presetValues.includes(userPresetValue)) return false;
            }

            if (statusValues.length > 0) {
                const statusValue = user.active ? "active" : "inactive";
                if (!statusValues.includes(statusValue)) return false;
            }

            if (!term) return true;

            const tabsLabel = user.tabs.map((tab) => tab.label).join(" ");

            return [
                user.name,
                user.email,
                user.unit_name,
                user.attendant?.name,
                user.preset?.name,
                user.queue_name,
                user.group_names.join(" "),
                tabsLabel,
                user.active ? "ativo" : "inativo",
            ]
                .filter(Boolean)
                .some((value) => String(value).toLowerCase().includes(term));
        });
    }, [users, search, presetValues, statusValues]);

    const totalPages = Math.max(1, Math.ceil(filteredUsers.length / USERS_PER_PAGE));
    const visiblePage = Math.min(currentPage, totalPages);
    const paginatedUsers = useMemo(() => {
        const start = (visiblePage - 1) * USERS_PER_PAGE;
        return filteredUsers.slice(start, start + USERS_PER_PAGE);
    }, [filteredUsers, visiblePage]);
    const pageStart = filteredUsers.length === 0 ? 0 : (visiblePage - 1) * USERS_PER_PAGE + 1;
    const pageEnd = Math.min(visiblePage * USERS_PER_PAGE, filteredUsers.length);

    function resetPageAndSet<T>(setter: (value: T) => void) {
        return (value: T) => {
            setCurrentPage(1);
            setter(value);
        };
    }

    const selectedUser = useMemo(() => {
        if (invitationDraft) return buildUserViews(invitationDraft, units)[0] ?? null;
        if (!selectedUserId) return null;
        return users.find((user) => user.id === selectedUserId) ?? null;
    }, [users, selectedUserId, invitationDraft, units]);

    function startInvitation() {
        if (!data) return;
        if (invitationAuthUserId) void loadUsers();
        setSelectedUserId(null);
        setInvitationAuthUserId(null);
        setInvitationError(null);
        setNotice(null);
        setInvitationDraft({
            ...data,
            users: [{
                id: INVITATION_DRAFT_ID, name: "", email: "",
                created_at: new Date().toISOString(), last_sign_in_at: null,
                invited_at: null, email_confirmed_at: null,
            }],
            permissions: [{
                auth_user_id: INVITATION_DRAFT_ID, preset: NO_PRESET_ID,
                allowed_tabs: [], attendant_id: null, unit_id: null, queue_id: null, active: true,
            }],
            group_memberships: [],
        });
    }

    function closeUserPanel() {
        if (sendingInvitation) return;
        if (invitationAuthUserId) void loadUsers();
        setSelectedUserId(null);
        setInvitationDraft(null);
        setInvitationAuthUserId(null);
        setInvitationError(null);
    }

    async function sendInvitation(user: UserView) {
        if (sendingInvitation || savingUserId) return;
        setSendingInvitation(true);
        setInvitationError(null);
        setNotice(null);
        try {
            const identity = invitationDraft?.users[0];
            const response = await fetch("/api/usuarios", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: identity?.name ?? user.name,
                    email: identity?.email ?? user.email,
                    auth_user_id: identity ? invitationAuthUserId : user.id,
                    preset: user.permission?.preset ?? NO_PRESET_ID,
                    allowed_tabs: user.allowed_tabs,
                    unit_id: user.unit_id,
                    attendant_id: user.attendant_id,
                    queue_id: user.queue_id,
                    manual_group_ids: user.manual_group_ids,
                    active: user.active,
                }),
            });
            const json = await response.json();
            if (identity && typeof json.auth_user_id === "string") {
                setInvitationAuthUserId(json.auth_user_id);
            }
            if (!response.ok) throw new Error(json.error ?? "Não foi possível enviar o convite");
            setInvitationDraft(null);
            setInvitationAuthUserId(null);
            setSelectedUserId(json.auth_user_id);
            setNotice("Convite enviado. O usuário já está com o acesso configurado.");
            await loadUsers();
        } catch (inviteError) {
            setInvitationError(inviteError instanceof Error ? inviteError.message : "Não foi possível enviar o convite");
        } finally {
            setSendingInvitation(false);
        }
    }

    async function saveUserUnit(user: UserView, unitId: string | null) {
        if (user.id === INVITATION_DRAFT_ID) {
            setInvitationDraft((current) => current ? {
                ...current,
                permissions: current.permissions.map((permission) => ({ ...permission, unit_id: unitId })),
            } : current);
            return;
        }
        if (!data || !user.permission) return;

        const previousData = data;
        setData((current) => {
            if (!current) return current;

            return {
                ...current,
                permissions: current.permissions.map((permission) =>
                    permission.auth_user_id === user.id
                        ? { ...permission, unit_id: unitId }
                        : permission,
                ),
            };
        });
        setSavingUserId(user.id);
        setError(null);

        try {
            const response = await fetch("/api/usuarios/units", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    auth_user_id: user.id,
                    unit_id: unitId ?? NO_VALUE_ID,
                }),
            });
            const json = await response.json();

            if (!response.ok) {
                throw new Error(json.error ?? "Erro ao salvar unidade");
            }
        } catch (saveError) {
            console.error("[usuarios] failed to save unit", saveError);
            setData(previousData);
            setError(
                saveError instanceof Error
                    ? saveError.message
                    : "Erro ao salvar unidade",
            );
        } finally {
            setSavingUserId(null);
        }
    }

    async function saveUserPermission(
        user: UserView,
        patch: Partial<{
            preset: AccessPresetId;
            allowed_tabs: TabId[];
            attendant_id: string | null;
            queue_id: string | null;
            manual_group_ids: string[];
            active: boolean;
        }>,
    ) {
        const currentData = user.id === INVITATION_DRAFT_ID ? invitationDraft : data;
        if (!currentData) return;

        const patchHasPreset = patch.preset !== undefined;
        const nextPresetId = patchHasPreset
            ? patch.preset!
            : user.preset?.id ?? user.permission?.preset ?? NO_PRESET_ID;
        const noPresetSelected = nextPresetId === NO_PRESET_ID;
        const nextPreset = noPresetSelected
            ? null
            : PRESETS.find((preset) => preset.id === nextPresetId) ?? null;
        const nextAllowedTabs =
            patch.allowed_tabs ??
            (patchHasPreset
                ? nextPreset?.default_tabs ?? []
                : user.allowed_tabs);
        const nextAttendantId =
            patch.attendant_id !== undefined
                ? patch.attendant_id
                : user.attendant_id;
        const selectedAttendant = nextAttendantId
            ? currentData.attendants.find((attendant) => attendant.id === nextAttendantId) ?? null
            : null;
        const nextQueueId = patch.queue_id !== undefined
            ? patch.queue_id
            : user.queue_id ?? (patch.attendant_id !== undefined ? selectedAttendant?.queue_id ?? null : null);
        const nextManualGroupIds =
            patch.manual_group_ids ?? user.manual_group_ids;
        const nextActive =
            patch.active !== undefined ? patch.active : user.active;
        const nextPermission: UserPermission = {
            auth_user_id: user.id,
            preset: nextPreset?.id ?? NO_PRESET_ID,
            allowed_tabs: nextAllowedTabs,
            attendant_id: nextAttendantId,
            unit_id: user.unit_id,
            queue_id: nextAttendantId ? null : nextQueueId,
            active: nextActive,
        };

        if (user.id === INVITATION_DRAFT_ID) {
            setInvitationDraft((current) => current ? applyPermissionUpdate({
                current, userId: user.id, nextPermission, nextQueueId, nextManualGroupIds,
            }) : current);
            return;
        }

        const previousData = data;

        setData((current) => {
            if (!current) return current;

            return applyPermissionUpdate({
                current,
                userId: user.id,
                nextPermission,
                nextQueueId,
                nextManualGroupIds,
            });
        });
        setSavingUserId(user.id);
        setError(null);

        try {
            const response = await fetch("/api/usuarios", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    auth_user_id: user.id,
                    preset: nextPermission.preset,
                    allowed_tabs: nextPermission.allowed_tabs,
                    attendant_id: nextAttendantId ?? NO_VALUE_ID,
                    queue_id: nextQueueId ?? NO_VALUE_ID,
                    manual_group_ids: nextManualGroupIds,
                    active: nextPermission.active,
                }),
            });
            const json = await response.json();

            if (!response.ok) {
                throw new Error(json.error ?? "Erro ao salvar permissões");
            }

            if (patchHasPreset || patch.allowed_tabs !== undefined) {
                const tabsResponse = await fetch("/api/usuarios/allowed-tabs", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        auth_user_id: user.id,
                        preset: nextPermission.preset,
                        allowed_tabs: nextPermission.allowed_tabs,
                    }),
                });
                const tabsJson = await tabsResponse.json();

                if (!tabsResponse.ok) {
                    throw new Error(
                        tabsJson.error ?? "Erro ao salvar abas permitidas",
                    );
                }
            }

            if (currentUser?.user?.id === user.id) {
                window.dispatchEvent(
                    new Event("current-user-permissions-changed"),
                );
            }
        } catch (saveError) {
            console.error("[usuarios] failed to save", saveError);
            setData(previousData);
            setError(
                saveError instanceof Error
                    ? saveError.message
                    : "Erro ao salvar permissões",
            );
        } finally {
            setSavingUserId(null);
        }
    }

    function toggleUserTab(user: UserView, tabId: TabId) {
        const nextTabs = user.allowed_tabs.includes(tabId)
            ? user.allowed_tabs.filter((item) => item !== tabId)
            : [...user.allowed_tabs, tabId];

        void saveUserPermission(user, { allowed_tabs: nextTabs });
    }

    const userColumns: DataTableColumn<UserView>[] = [
        {
            id: "user",
            label: "Usuário",
            width: "21%",
            render: (user) => (
                <div className="flex min-w-0 items-center gap-3">
                    <InitialsAvatar name={user.name}/>
                    <div className="min-w-0">
                        <div className="truncate font-medium text-slate-700">{user.name}</div>
                        <div className="mt-1 truncate text-xs text-muted">{user.email ?? "Sem e-mail"}</div>
                    </div>
                </div>
            ),
        },
        {
            id: "unit",
            label: "Unidade",
            width: "11%",
            render: (user) => (
                <div title={user.unit_name} className="ml-1 truncate text-slate-700">
                    {user.unit_name}
                </div>
            ),
        },
        {
            id: "attendant",
            label: "Atendente",
            width: "15%",
            render: (user) => (
                <div title={user.attendant?.name ?? EMPTY_VALUE} className="truncate text-slate-700">
                    {user.attendant?.name ?? EMPTY_VALUE}
                </div>
            ),
        },
        {
            id: "queue",
            label: "Fila",
            width: "17%",
            render: (user) => (
                <div
                    title={user.attendant ? user.queue_name : "Nenhum"}
                    className={`truncate ${user.attendant ? "text-slate-700" : "text-slate-400"}`}
                >
                    {user.attendant ? user.queue_name : "Nenhum"}
                </div>
            ),
        },
        {
            id: "preset",
            label: "Preset",
            width: "11%",
            render: (user) =>
                user.preset ? (
                    <PermissionBadge label={user.preset.name} color={user.preset.color}/>
                ) : (
                    <span className="text-slate-400">{EMPTY_VALUE}</span>
                ),
        },
        {
            id: "tabs",
            label: "Abas permitidas",
            width: "16%",
            render: (user) => {
                const items: HoverBadgeListItem[] = user.tabs.map((tab) => {
                    const colors = getColorClasses(tab.color);
                    return {
                        key: tab.id,
                        label: tab.label,
                        className: `${colors.softBg} ${colors.text}`,
                    };
                });

                return (
                    <HoverBadgeList
                        items={items}
                        emptyLabel={EMPTY_VALUE}
                        badgeClassName="rounded-md px-2.5 py-1 text-xs font-bold"
                        maxBadgeWidthClassName="max-w-[120px]"
                    />
                );
            },
        },
        {
            id: "status",
            label: "Status",
            width: "7%",
            render: (user) => (
                <span
                    className={`inline-flex rounded-xl px-3 py-1.5 text-xs font-bold ${
                        user.active
                            ? "bg-green-soft text-green"
                            : "bg-red-soft text-red"
                    }`}
                >
                    {user.active ? "Ativo" : "Inativo"}
                </span>
            ),
        },
        {
            id: "action",
            label: "",
            width: "2%",
            align: "right",
            render: () => (
                <ChevronRight
                    size={16}
                    className="text-slate-400 transition-colors group-hover:text-slate-700"
                />
            ),
        },
    ];

    if (loading) {
        return (
            <main className="flex h-full w-full md:h-screen md:w-screen overflow-y-scroll bg-white text-slate-900">
                <SidePanel />
                <section className="min-w-0 flex-1 px-4 py-5 md:px-8 md:py-8">
                    <UsuariosSkeleton />
                </section>
            </main>
        );
    }

    return (
        <main className="flex h-full w-full md:h-screen md:w-screen overflow-y-scroll bg-white text-slate-900">
            <SidePanel />

            <section className="min-w-0 flex-1 px-4 py-5 pb-16 md:px-8 md:py-8">
                <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <h1 className="text-2xl font-bold tracking-tight text-slate-950 md:text-3xl">
                            Usuários
                        </h1>
                        <p className="mt-2 text-sm text-slate-500">
                            Gerencie presets de acesso, abas, atendentes e filas
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={startInvitation}
                        disabled={!data || sendingInvitation}
                        className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        <UserPlus size={16} />
                        Adicionar usuário
                    </button>
                </header>

                {notice && (
                    <div role="status" className="mb-6 rounded-2xl border border-green/20 bg-green-soft px-5 py-4 text-sm font-bold text-green">
                        {notice}
                    </div>
                )}
                {error && (
                    <div className="mb-6 rounded-2xl border border-red/20 bg-red-soft px-5 py-4 text-sm font-bold text-red">
                        {error}
                    </div>
                )}

                <section className="mb-6">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-4">
                        {PRESETS.map((preset) => (
                            <PresetCard
                                key={preset.id}
                                preset={preset}
                                userCount={
                                    data?.permissions.filter(
                                        (permission) => permission.preset === preset.id,
                                    ).length ?? 0
                                }
                            />
                        ))}
                    </div>
                </section>

                <section>
                    <TableHeaderPreset
                        title="Usuários atribuídos"
                        count={filteredUsers.length}
                        searchValue={search}
                        onSearchChange={resetPageAndSet(setSearch)}
                        searchPlaceholder="Buscar usuário, atendente ou fila..."
                    >
                        <AdvancedFilterButton
                            sections={[
                                {
                                    id: "preset",
                                    title: "Preset",
                                    values: presetValues,
                                    onChange: resetPageAndSet(setPresetValues),
                                    options: [
                                        { label: "Nenhum", value: NO_PRESET_ID },
                                        ...PRESETS.map((preset) => ({
                                            label: preset.name,
                                            value: preset.id,
                                        })),
                                    ],
                                },
                                {
                                    id: "status",
                                    title: "Status",
                                    values: statusValues,
                                    onChange: resetPageAndSet(setStatusValues),
                                    options: [
                                        { label: "Ativo", value: "active" },
                                        { label: "Inativo", value: "inactive" },
                                    ],
                                },
                            ]}
                        />
                    </TableHeaderPreset>

                    <DataTable
                        columns={userColumns}
                        rows={paginatedUsers}
                        getRowKey={(user) => user.id}
                        onRowClick={(user) => {
                            if (sendingInvitation) return;
                            closeUserPanel();
                            setSelectedUserId(user.id);
                        }}
                    />
                    {filteredUsers.length > USERS_PER_PAGE && (
                        <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                            <p className="text-sm font-medium text-muted">
                                Mostrando {pageStart}–{pageEnd} de {filteredUsers.length} usuários
                            </p>
                            <Pagination
                                totalPages={totalPages}
                                currentPage={visiblePage}
                                onPageChange={setCurrentPage}
                            />
                        </div>
                    )}
                </section>
                <div className={"pt-16"}></div>
            </section>

            <UserDetailsPanel
                open={Boolean(selectedUser)}
                user={selectedUser}
                units={units}
                attendants={data?.attendants ?? []}
                queues={data?.queues ?? []}
                groups={data?.groups ?? []}
                saving={sendingInvitation || (selectedUser ? savingUserId === selectedUser.id : false)}
                inviting={sendingInvitation}
                onClose={closeUserPanel}
                onSave={saveUserPermission}
                onSaveUnit={saveUserUnit}
                onToggleTab={toggleUserTab}
                invitation={invitationDraft ? {
                    name: invitationDraft.users[0].name,
                    email: invitationDraft.users[0].email ?? "",
                    identityLocked: Boolean(invitationAuthUserId),
                    onChange: (key, value) => setInvitationDraft((current) => current ? {
                        ...current, users: current.users.map((user) => ({ ...user, [key]: value })),
                    } : current),
                } : undefined}
                invitationError={invitationError}
                onInvite={selectedUser ? () => void sendInvitation(selectedUser) : undefined}
            />
        </main>
    );
}

function buildUserViews(data: ApiResponse, units: Unit[]): UserView[] {
    const permissionsByUserId = new Map(
        data.permissions.map((permission) => [
            permission.auth_user_id,
            permission,
        ]),
    );
    const unitsById = new Map(units.map((unit) => [unit.id, unit]));
    const attendantsById = new Map(
        data.attendants.map((attendant) => [attendant.id, attendant]),
    );
    const attendantsByAuthUserId = new Map<string, Attendant>();
    const groupsById = new Map(
        data.groups.map((group) => [group.id, group]),
    );
    const membershipsByUserId = new Map<string, GroupMembership[]>();

    for (const membership of data.group_memberships) {
        const current = membershipsByUserId.get(membership.auth_user_id) ?? [];
        current.push(membership);
        membershipsByUserId.set(membership.auth_user_id, current);
    }

    for (const attendant of data.attendants) {
        if (attendant.auth_user_id) {
            attendantsByAuthUserId.set(attendant.auth_user_id, attendant);
        }
    }

    return data.users.map((user) => {
        const permission = permissionsByUserId.get(user.id) ?? null;
        const preset =
            permission?.preset === NO_PRESET_ID
                ? null
                : PRESETS.find((item) => item.id === permission?.preset) ?? null;
        const allowedTabs = normalizeAllowedTabs(
            permission?.allowed_tabs,
            permission ? [] : preset?.default_tabs ?? [],
        );
        const attendant = permission
            ? permission.attendant_id
                ? attendantsById.get(permission.attendant_id) ?? null
                : null
            : attendantsByAuthUserId.get(user.id) ?? null;
        const queueId = attendant ? attendant.queue_id : permission?.queue_id ?? null;
        const queueName = data.queues.find((queue) => queue.id === queueId)?.name ?? attendant?.queue_name ?? "Nenhum";
        const unitId = permission?.unit_id ?? null;
        const unit = unitId ? unitsById.get(unitId) ?? null : null;
        const memberships = membershipsByUserId.get(user.id) ?? [];
        const groupIds = memberships.map((membership) => membership.group_id);
        const manualGroupIds = memberships
            .filter((membership) => membership.manual)
            .map((membership) => membership.group_id);
        const automaticGroupIds = memberships
            .filter((membership) => membership.automatic)
            .map((membership) => membership.group_id);
        const groupNames = groupIds
            .map((groupId) => groupsById.get(groupId)?.name)
            .filter((name): name is string => Boolean(name));

        return {
            id: user.id,
            email: user.email,
            name: attendant?.name ?? user.name,
            can_invite: !user.email_confirmed_at && !user.last_sign_in_at,
            invited_at: user.invited_at ?? null,
            preset,
            permission,
            allowed_tabs: allowedTabs,
            tabs: tabsFromIds(allowedTabs),
            attendant,
            attendant_id: permission
                ? permission.attendant_id
                : attendant?.id ?? null,
            unit_id: unitId,
            unit_name: unit?.name ?? "Todas",
            queue_id: queueId,
            queue_name: queueName,
            group_ids: groupIds,
            manual_group_ids: manualGroupIds,
            automatic_group_ids: automaticGroupIds,
            group_names: groupNames,
            active: permission?.active ?? true,
        };
    });
}

function applyPermissionUpdate({
    current,
    userId,
    nextPermission,
    nextQueueId,
    nextManualGroupIds,
}: {
    current: ApiResponse;
    userId: string;
    nextPermission: UserPermission;
    nextQueueId: string | null;
    nextManualGroupIds: string[];
}): ApiResponse {
    const existingPermission = current.permissions.some(
        (permission) => permission.auth_user_id === userId,
    );

    const permissions = existingPermission
        ? current.permissions.map((permission) => {
            if (permission.auth_user_id === userId) return nextPermission;

            if (
                nextPermission.attendant_id &&
                permission.attendant_id === nextPermission.attendant_id
            ) {
                return { ...permission, attendant_id: null };
            }

            return permission;
        })
        : [
            ...current.permissions.map((permission) =>
                nextPermission.attendant_id &&
                permission.attendant_id === nextPermission.attendant_id
                    ? { ...permission, attendant_id: null }
                    : permission,
            ),
            nextPermission,
        ];

    const selectedQueue = nextQueueId
        ? current.queues.find((queue) => queue.id === nextQueueId) ?? null
        : null;

    const attendants = current.attendants.map((attendant) => {
        if (attendant.id === nextPermission.attendant_id) {
            return {
                ...attendant,
                auth_user_id: userId,
                queue_id: nextQueueId,
                queue_name: selectedQueue?.name ?? null,
            };
        }

        if (
            !nextPermission.attendant_id &&
            attendant.auth_user_id === userId
        ) {
            return {
                ...attendant,
                auth_user_id: null,
                queue_id: null,
                queue_name: null,
            };
        }

        if (attendant.auth_user_id === userId) {
            return { ...attendant, auth_user_id: null };
        }

        return attendant;
    });

    const automaticGroupId = nextQueueId
        ? current.groups.find((group) => group.queue_id === nextQueueId)?.id ?? null
        : null;
    const selectedManual = new Set(nextManualGroupIds);
    const groupMemberships = current.group_memberships
        .filter((membership) => membership.auth_user_id !== userId)
        .concat(
            current.groups
                .filter(
                    (group) =>
                        selectedManual.has(group.id) || group.id === automaticGroupId,
                )
                .map((group) => ({
                    group_id: group.id,
                    auth_user_id: userId,
                    automatic: group.id === automaticGroupId,
                    manual: selectedManual.has(group.id),
                })),
        );

    return {
        ...current,
        permissions,
        attendants,
        group_memberships: groupMemberships,
    };
}

function UserDetailsPanel({
    open,
    user,
    units,
    attendants,
    queues,
    groups,
    saving,
    inviting,
    onClose,
    onSave,
    onSaveUnit,
    onToggleTab,
    invitation,
    invitationError,
    onInvite,
}: {
    open: boolean;
    user: UserView | null;
    units: Unit[];
    attendants: Attendant[];
    queues: Queue[];
    groups: InternalGroup[];
    saving: boolean;
    inviting: boolean;
    onClose: () => void;
    onSave: (
        user: UserView,
        patch: Partial<{
            preset: AccessPresetId;
            allowed_tabs: TabId[];
            attendant_id: string | null;
            queue_id: string | null;
            manual_group_ids: string[];
            active: boolean;
        }>,
    ) => Promise<void>;
    onSaveUnit: (user: UserView, unitId: string | null) => Promise<void>;
    onToggleTab: (user: UserView, tabId: TabId) => void;
    invitation?: {
        name: string;
        email: string;
        identityLocked: boolean;
        onChange: (key: "name" | "email", value: string) => void;
    };
    invitationError?: string | null;
    onInvite?: () => void;
}) {
    if (!user) return null;

    const allTabs = tabsFromIds(TABS.map((tab) => tab.id));
    const accessInfo = getAccessInfo(user);
    const accessColors = accessInfo.preset
        ? getColorClasses(accessInfo.preset.color)
        : null;

    const presetOptions: DropdownSelectOption[] = [
        { label: "Nenhum", value: NO_PRESET_ID },
        ...PRESETS.map((preset) => ({ label: preset.name, value: preset.id })),
    ];
    const statusOptions: DropdownSelectOption[] = [
        { label: "Ativo", value: "active" },
        { label: "Inativo", value: "inactive" },
    ];
    const unitOptions: DropdownSelectOption[] = [
        { label: "Todas", value: NO_VALUE_ID },
        ...units.map((unit) => ({ label: unit.name, value: unit.id })),
    ];
    const attendantOptions: DropdownSelectOption[] = [
        { label: "(Não é atendente)", value: NO_VALUE_ID },
        ...attendants.map((attendant) => ({
            label: attendant.name,
            value: attendant.id,
        })),
    ];
    const queueOptions: DropdownSelectOption[] = [
        { label: "Nenhum", value: NO_VALUE_ID },
        ...queues.map((queue) => ({ label: queue.name, value: queue.id })),
    ];
    return (
        <DetailsSidePanel
            open={open}
            title={invitation ? "Adicionar usuário" : "Detalhes do usuário"}
            onClose={onClose}
            closeDisabled={inviting}
            headerContent={(
                <div className="flex min-w-0 items-center gap-4">
                    <InitialsAvatar name={user.name} />
                    <div className="min-w-0">
                        <div title={user.name} className="truncate text-base font-bold text-slate-950">
                            {user.name}
                        </div>
                        <div title={user.email ?? EMPTY_VALUE} className="mt-1 truncate text-sm text-slate-500">
                            {user.email ?? EMPTY_VALUE}
                        </div>
                    </div>
                </div>
            )}
        >
            <div className="space-y-5">
                {invitation && (
                    <PanelSection>
                        <form id="user-invitation-form" className="space-y-4" onSubmit={(event) => {
                            event.preventDefault();
                            onInvite?.();
                        }}>
                            <label className="block text-sm font-semibold text-slate-700">
                                Nome
                                <input
                                    value={invitation.name}
                                    onChange={(event) => invitation.onChange("name", event.target.value)}
                                    disabled={saving || invitation.identityLocked}
                                    autoComplete="name"
                                    autoFocus
                                    required
                                    maxLength={180}
                                    className="mt-2 h-11 w-full rounded-xl border border-slate-200 px-4 text-sm outline-none transition focus:border-brand disabled:opacity-60"
                                />
                            </label>
                            <label className="block text-sm font-semibold text-slate-700">
                                Email
                                <input
                                    type="email"
                                    value={invitation.email}
                                    onChange={(event) => invitation.onChange("email", event.target.value)}
                                    disabled={saving || invitation.identityLocked}
                                    autoComplete="email"
                                    required
                                    maxLength={254}
                                    className="mt-2 h-11 w-full rounded-xl border border-slate-200 px-4 text-sm outline-none transition focus:border-brand disabled:opacity-60"
                                />
                            </label>
                        </form>
                    </PanelSection>
                )}
                <PanelSection>
                    <div className="space-y-4">
                        <PanelControlRow label="Acesso">
                            <DropdownSelect
                                value={user.preset?.id ?? NO_PRESET_ID}
                                disabled={saving}
                                onChange={(value) =>
                                    void onSave(user, {
                                        preset: value as AccessPresetId,
                                    })
                                }
                                options={presetOptions}
                                widthClassName="w-[230px]"
                            />
                        </PanelControlRow>

                        <PanelControlRow label="Status">
                            <DropdownSelect
                                value={user.active ? "active" : "inactive"}
                                disabled={saving}
                                onChange={(value) =>
                                    void onSave(user, { active: value === "active" })
                                }
                                options={statusOptions}
                                widthClassName="w-[230px]"
                            />
                        </PanelControlRow>

                        <PanelControlRow label="Unidade">
                            <DropdownSelect
                                value={user.unit_id ?? NO_VALUE_ID}
                                disabled={saving || !user.permission}
                                onChange={(value) =>
                                    void onSaveUnit(
                                        user,
                                        value === NO_VALUE_ID ? null : value,
                                    )
                                }
                                options={unitOptions}
                                widthClassName="w-[230px]"
                            />
                        </PanelControlRow>

                        <PanelControlRow label="Atendente">
                            <DropdownSelect
                                value={user.attendant_id ?? NO_VALUE_ID}
                                disabled={saving}
                                onChange={(value) => {
                                    const attendantId = value === NO_VALUE_ID ? null : value;
                                    void onSave(user, {
                                        attendant_id: attendantId,
                                    });
                                }}
                                options={attendantOptions}
                                widthClassName="w-[230px]"
                            />
                        </PanelControlRow>

                        <PanelControlRow label="Fila">
                            <DropdownSelect
                                value={user.queue_id ?? NO_VALUE_ID}
                                disabled={saving}
                                onChange={(value) =>
                                    void onSave(user, {
                                        queue_id: value === NO_VALUE_ID ? null : value,
                                    })
                                }
                                options={queueOptions}
                                widthClassName="w-[230px]"
                            />
                        </PanelControlRow>
                    </div>
                </PanelSection>

                <PanelSection
                    title="Grupos internos"
                    action={(
                        <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">
                            <UsersRound size={13} />
                            {user.group_ids.length}
                        </span>
                    )}
                >
                    <GroupMembershipSelector
                        groups={groups}
                        manualGroupIds={user.manual_group_ids}
                        automaticGroupIds={user.automatic_group_ids}
                        disabled={saving}
                        onChange={(manualGroupIds) =>
                            void onSave(user, { manual_group_ids: manualGroupIds })
                        }
                    />
                </PanelSection>

                <PanelSection
                    title="Abas permitidas"
                    action={(
                        <span
                            className={`inline-flex max-w-[190px] truncate rounded-md px-2.5 py-1 text-xs font-bold ${
                                accessColors
                                    ? `${accessColors.softBg} ${accessColors.text}`
                                    : "bg-slate-100 text-slate-500"
                            }`}
                            title={accessInfo.label}
                        >
                            {accessInfo.label}
                        </span>
                    )}
                >
                    <div className="grid grid-cols-2 gap-2">
                        {allTabs.map((tab) => {
                            const selected = user.allowed_tabs.includes(tab.id);

                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    disabled={saving}
                                    onClick={() => onToggleTab(user, tab.id)}
                                    className={`flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 text-left text-sm font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-60 ${
                                        selected
                                            ? "bg-soft-brand text-slate-700 hover:bg-selection"
                                            : "bg-white text-slate-600 hover:bg-selection"
                                    }`}
                                >
                                    <span
                                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                                            selected
                                                ? "border-brand bg-brand"
                                                : "border-slate-300 bg-white"
                                        }`}
                                    >
                                        {selected && <Check size={12} className="text-white" />}
                                    </span>
                                    <span className="truncate">{tab.label}</span>
                                </button>
                            );
                        })}
                    </div>
                </PanelSection>
                {invitationError && (
                    <div role="alert" className="rounded-xl border border-red/20 bg-red-soft px-4 py-3 text-sm font-medium text-red">
                        {invitationError}
                    </div>
                )}
                {user.can_invite && onInvite && (
                    <button
                        type={invitation ? "submit" : "button"}
                        form={invitation ? "user-invitation-form" : undefined}
                        onClick={invitation ? undefined : onInvite}
                        disabled={saving}
                        className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-bold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        {saving ? <LoaderCircle size={16} className="animate-spin" /> : <Mail size={16} />}
                        {saving ? "Enviando..." : user.invited_at ? "Reenviar convite" : "Enviar convite"}
                    </button>
                )}
            </div>
        </DetailsSidePanel>
    );
}


function GroupMembershipSelector({
    groups,
    manualGroupIds,
    automaticGroupIds,
    disabled,
    onChange,
}: {
    groups: InternalGroup[];
    manualGroupIds: string[];
    automaticGroupIds: string[];
    disabled: boolean;
    onChange: (manualGroupIds: string[]) => void | Promise<void>;
}) {
    const rootRef = useRef<HTMLDivElement>(null);
    const draftRef = useRef<string[]>(manualGroupIds);
    const persistedRef = useRef<string[]>(manualGroupIds);
    const onChangeRef = useRef(onChange);
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState("");
    const [draftManualGroupIds, setDraftManualGroupIds] =
        useState<string[]>(manualGroupIds);

    const manualGroupKey = normalizeIdSet(manualGroupIds).join("|");

    useEffect(() => {
        onChangeRef.current = onChange;
    }, [onChange]);

    useEffect(() => {
        const next = [...manualGroupIds];
        persistedRef.current = next;
        draftRef.current = next;
        setDraftManualGroupIds(next);
    }, [manualGroupKey]);

    function setDraft(next: string[]) {
        draftRef.current = next;
        setDraftManualGroupIds(next);
    }

    function commitAndClose() {
        if (!open) return;

        const next = draftRef.current;
        const persisted = persistedRef.current;

        setOpen(false);
        setSearch("");

        if (!sameIdSet(next, persisted)) {
            void onChangeRef.current(next);
        }
    }

    useEffect(() => {
        if (!open) return;

        function handlePointerDown(event: PointerEvent) {
            if (!rootRef.current?.contains(event.target as Node)) {
                commitAndClose();
            }
        }

        function handleKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") {
                commitAndClose();
            }
        }

        document.addEventListener("pointerdown", handlePointerDown);
        document.addEventListener("keydown", handleKeyDown);

        return () => {
            document.removeEventListener("pointerdown", handlePointerDown);
            document.removeEventListener("keydown", handleKeyDown);
        };
    }, [open]);

    const manual = new Set(draftManualGroupIds);
    const automatic = new Set(automaticGroupIds);
    const selectedCount = new Set([
        ...draftManualGroupIds,
        ...automaticGroupIds,
    ]).size;

    const visibleGroups = groups.filter((group) =>
        group.name.toLowerCase().includes(search.trim().toLowerCase()),
    );

    function toggleGroup(groupId: string) {
        if (automatic.has(groupId) || disabled) return;

        const next = manual.has(groupId)
            ? draftManualGroupIds.filter((id) => id !== groupId)
            : [...draftManualGroupIds, groupId];

        setDraft(next);
    }

    function handleToggleOpen() {
        if (open) {
            commitAndClose();
            return;
        }

        const current = [...persistedRef.current];
        setDraft(current);
        setOpen(true);
    }

    return (
        <div ref={rootRef} className="relative">
            <button
                type="button"
                disabled={disabled}
                onClick={handleToggleOpen}
                className="flex h-11 w-full cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-white px-4 text-left text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
                <span className="truncate">
                    {selectedCount === 0
                        ? "Nenhum grupo selecionado"
                        : `${selectedCount} grupo${selectedCount === 1 ? "" : "s"}`}
                </span>
                <ChevronDown
                    size={16}
                    className={`shrink-0 text-slate-400 transition-transform ${
                        open ? "rotate-180" : "rotate-0"
                    }`}
                />
            </button>

            {open ? (
                <div className="absolute right-0 top-12 z-[90] w-full min-w-[330px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
                    <div className="border-b border-slate-100 p-3">
                        <div className="flex items-center gap-2 rounded-xl border border-slate-200 px-3">
                            <Search size={15} className="shrink-0 text-slate-400" />
                            <input
                                value={search}
                                onChange={(event) => setSearch(event.target.value)}
                                placeholder="Buscar grupo..."
                                className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400"
                            />
                        </div>
                    </div>

                    <div className="max-h-[300px] overflow-y-auto p-2 [scrollbar-width:thin] [scrollbar-color:#cbd5e1_transparent]">
                        {visibleGroups.map((group) => {
                            const isAutomatic = automatic.has(group.id);
                            const checked = isAutomatic || manual.has(group.id);

                            return (
                                <button
                                    key={group.id}
                                    type="button"
                                    disabled={isAutomatic || disabled}
                                    onClick={() => toggleGroup(group.id)}
                                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                                        isAutomatic
                                            ? "cursor-default bg-slate-100/60"
                                            : "cursor-pointer hover:bg-slate-50"
                                    }`}
                                >
                                    <span
                                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                            checked
                                                ? "border-brand bg-brand"
                                                : "border-slate-300 bg-white"
                                        }`}
                                    >
                                        {checked ? <Check size={12} className="text-white" /> : null}
                                    </span>

                                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-700">
                                        {group.name}
                                    </span>

                                    {isAutomatic ? (
                                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-600">
                                            <LockKeyhole size={11} />
                                            Automático
                                        </span>
                                    ) : null}
                                </button>
                            );
                        })}

                        {visibleGroups.length === 0 ? (
                            <div className="px-4 py-8 text-center text-sm text-slate-400">
                                Nenhum grupo encontrado.
                            </div>
                        ) : null}
                    </div>

                    <div className="border-t border-slate-100 px-4 py-2.5 text-center text-[11px] font-medium text-slate-400">
                        As alterações são salvas ao fechar.
                    </div>
                </div>
            ) : null}
        </div>
    );
}

function normalizeIdSet(ids: string[]) {
    return [...new Set(ids)].sort();
}

function sameIdSet(first: string[], second: string[]) {
    const normalizedFirst = normalizeIdSet(first);
    const normalizedSecond = normalizeIdSet(second);

    return (
        normalizedFirst.length === normalizedSecond.length &&
        normalizedFirst.every((id, index) => id === normalizedSecond[index])
    );
}

function PanelSection({
    title,
    action,
    children,
}: {
    title?: string;
    action?: ReactNode;
    children: ReactNode;
}) {
    return (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
            {(title || action) && (
                <div className="mb-4 flex items-center justify-between gap-4">
                    {title ? (
                        <h3 className="text-sm font-bold text-slate-950">{title}</h3>
                    ) : (
                        <span />
                    )}
                    {action}
                </div>
            )}
            {children}
        </section>
    );
}

function PanelControlRow({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex items-center justify-between gap-4">
            <span className="text-sm font-bold text-slate-700">{label}</span>
            {children}
        </div>
    );
}

function PresetCard({ preset, userCount }: { preset: PermissionPreset; userCount: number }) {
    const colors = getColorClasses(preset.color);
    const Icon = presetIcons[preset.icon] ?? ShieldCheck;
    const tabs = tabsFromIds(preset.default_tabs);

    return (
        <div className="rounded-2xl border border-border bg-white p-5 shadow-sm">
            <div className="mb-5 flex items-start gap-4">
                <div
                    className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full ${colors.iconBg} ${colors.iconText}`}
                >
                    <Icon size={26} />
                </div>
                <div className="min-w-0">
                    <h3 className={`truncate text-base font-bold ${colors.text}`}>{preset.name}</h3>
                    <p className="mt-1 text-sm text-muted">{formatUserCount(userCount)}</p>
                </div>
            </div>
            <div className="flex flex-wrap gap-2">
                {tabs.map((tab) => (
                    <PermissionBadge key={tab.id} label={tab.label} color={tab.color} />
                ))}
            </div>
        </div>
    );
}

function PermissionBadge({ label, color }: { label: string; color: ColorName }) {
    const colors = getColorClasses(color);

    return (
        <span
            className={`inline-flex max-w-full truncate rounded-md px-2.5 py-1 text-xs font-bold ${colors.softBg} ${colors.text}`}
        >
            {label}
        </span>
    );
}

function getAccessInfo(user: UserView) {
    if (!user.preset) return { label: "Nenhum", preset: null };

    const customized = !sameTabSet(user.allowed_tabs, user.preset.default_tabs);
    return {
        label: `${user.preset.name}${customized ? " (Customizado)" : ""}`,
        preset: user.preset,
    };
}

function sameTabSet(first: TabId[], second: TabId[]) {
    if (first.length !== second.length) return false;
    const firstSet = new Set(first);
    return second.every((tab) => firstSet.has(tab));
}

function tabsFromIds(ids: TabId[]) {
    return ids
        .map((id) => TABS.find((tab) => tab.id === id))
        .filter((tab): tab is PermissionTab => Boolean(tab))
        .sort((a, b) => {
            const colorDiff = TAB_COLOR_ORDER[a.color] - TAB_COLOR_ORDER[b.color];
            return colorDiff !== 0 ? colorDiff : a.position - b.position;
        });
}

function normalizeAllowedTabs(
    value: TabId[] | null | undefined,
    fallback: TabId[],
) {
    const validTabIds = new Set(TABS.map((tab) => tab.id));
    if (!Array.isArray(value)) return fallback;
    return value.filter((tab): tab is TabId => validTabIds.has(tab));
}

function getColorClasses(color: ColorName) {
    return colorClasses[color] ?? colorClasses.blue;
}

function formatUserCount(count: number) {
    return `${count} usuário${count === 1 ? "" : "s"}`;
}

function UsuariosSkeleton() {
    return (
        <>
            <div className="mb-8">
                <Skeleton className="h-9 w-[220px]" />
                <Skeleton className="mt-3 h-4 w-[430px]" />
            </div>
            <section className="mb-6">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-4">
                    {Array.from({ length: 4 }).map((_, index) => (
                        <Skeleton key={index} className="h-[190px] rounded-2xl" />
                    ))}
                </div>
            </section>
            <section>
                <div className="space-y-2">
                    {Array.from({ length: 8 }).map((_, index) => (
                        <Skeleton key={index} className="h-[76px] rounded-xl" />
                    ))}
                </div>
            </section>
        </>
    );
}

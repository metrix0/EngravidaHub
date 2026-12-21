export type LeadRow = {
    id: string;
    name: string | null;
    phone: string | null;
    source: string;
    origin: string;
    created_at: string;
    whatsapp_at: string | null;
    appointment_date?: string | null;
    consultation_date: string | null;
    procedure_date: string | null;
};

export type LeadTotals = {
    leads: number;
    whatsapp: number;
    appointment?: number;
    consultation: number;
    procedure: number;
};

export type LeadBreakdown = LeadTotals & { source: string; origin: string };

export type LeadsDashboard = {
    totals: LeadTotals;
    total_rows: number;
    rows: LeadRow[];
    sources: string[];
    origins: string[];
    breakdown: LeadBreakdown[];
};

export const LEADS_PAGE_SIZE = 25;
export const LEAD_PERIODS = ["7", "30", "90", "all"] as const;
export type LeadPeriod = (typeof LEAD_PERIODS)[number];

export function leadSourceLabel(source: string) {
    return source === "landing_page_form" ? "Formulários LP" : source;
}

export function leadConversion(count: number, total: number) {
    return total > 0 ? count / total * 100 : 0;
}

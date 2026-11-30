import { z } from "zod";
import { supabase } from "@/lib/supabase/client";
import { normalizeRaName, type RaRules } from "./raAvailability";

const name = z.string().min(1).max(150).refine(value => value === normalizeRaName(value) && !["__proto__", "constructor", "prototype"].includes(value));
const day = z.string().regex(/^[0-6]$/);
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const quota = z.number().int().min(0).max(96);
const rule = z.object({
    duration: z.number().int().min(1).max(1440),
    days: z.record(day, z.array(clock).max(96).refine(values => new Set(values).size === values.length)),
    quotas: z.record(day, z.object({ morning: quota.optional(), afternoon: quota.optional() }).strict()).optional(),
}).strict();
export const raRulesSchema = z.record(name, z.record(name, rule));

export async function loadRaFilter(): Promise<{ rules: RaRules; revision: number }> {
    const { data, error } = await supabase.from("inbox_ra_filter").select("rules,revision").eq("id", 1).single();
    if (error) throw error;
    return { rules: raRulesSchema.parse(data.rules), revision: data.revision };
}

import { z } from "zod";

export const budgetUnits = [
    { value: "1", label: "Brasília", uf: "DF" },
    { value: "2", label: "Rio de Janeiro", uf: "RJ" },
    { value: "4", label: "São Paulo", uf: "SP" },
    { value: "5", label: "Salvador", uf: "BA" },
    { value: "6", label: "Campinas", uf: "SP" },
    { value: "7", label: "Manaus", uf: "AM" },
    { value: "8", label: "SA", uf: "" },
    { value: "9", label: "Juiz de Fora", uf: "MG" },
    { value: "10", label: "Bauru", uf: "SP" },
    { value: "11", label: "Vitória", uf: "ES" },
    { value: "12", label: "Belo Horizonte", uf: "MG" },
];

// Commercial data is defined by the corresponding official PDF, not by the issuer.
export const budgetModels = [{
    value: "fiv",
    label: "Fertilização In Vitro (FIV)",
    title: "Orçamento de Fertilização In Vitro",
    validityDays: 30,
    basePrice: 12000,
    baseDescription: "O Tratamento de Fertilização",
    conditions: "Em até 12x com juros de 2% a.m. Medicações cobradas conforme o uso; TED (R$ 3.000) cobrada separadamente. Demais condições e estimativas no PDF oficial.",
}] as const;
export const patientFilters = [
    { value: "nome", label: "Nome" },
    { value: "cpf", label: "CPF" },
    { value: "celular", label: "Celular" },
    { value: "email", label: "E-mail" },
    { value: "rg", label: "RG" },
    { value: "prontuario", label: "Prontuário" },
];

export type BudgetPatient = { record: string; name: string; unit: string; unitName: string };

export const budgetSchema = z.strictObject({
    code: z.string().regex(/^HUB-[0-9a-f-]{36}$/i),
    record: z.string().regex(/^\d{1,20}$/).refine((value) => Number.isSafeInteger(Number(value)) && Number(value) > 0),
    model: z.enum(budgetModels.map((model) => model.value)),
    unit: z.string().refine((value) => budgetUnits.some((u) => u.value === value)),
    issueDate: z.iso.date(),
    responsible: z.string().trim().max(150),
});

export type Budget = z.infer<typeof budgetSchema>;
export const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function getBudgetModel(model: Budget["model"]) {
    const result = budgetModels.find((entry) => entry.value === model);
    if (!result) throw new Error("Modelo de orçamento não cadastrado.");
    return result;
}

export function brazilianDate(date: string) {
    return date.split("-").reverse().join("/");
}

export function budgetExpiration(issueDate: string, days: number) {
    const date = new Date(issueDate + "T00:00:00Z");
    if (!Number.isFinite(date.getTime())) return "";
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

export function budgetUnitForLock(lock?: { name: string; city: string } | null) {
    if (!lock) return null;
    const normalize = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    return budgetUnits.find((unit) => [lock.name, lock.city].some((name) => normalize(name) === normalize(unit.label)))?.value ?? "";
}

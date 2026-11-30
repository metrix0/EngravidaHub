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

// The official PDF defines the defaults; payment terms may be negotiated per budget.
export const budgetModels = [{
    value: "fiv",
    label: "Fertilização In Vitro (FIV)",
    title: "Orçamento de Fertilização In Vitro",
    validityDays: 30,
    basePrice: 12000,
    baseDescription: "O Tratamento de Fertilização",
    defaultPaymentMethod: "",
    defaultInstallments: "Em até 12x com juros de 2% a.m.",
    defaultNotes: "",
    conditions: "Medicações cobradas conforme o uso; TED (R$ 3.000) cobrada separadamente. Demais condições e estimativas no PDF oficial.",
}] as const;
export const patientFilters = [
    { value: "nome", label: "Nome" },
    { value: "cpf", label: "CPF" },
    { value: "celular", label: "Celular" },
    { value: "email", label: "E-mail" },
    { value: "rg", label: "RG" },
    { value: "prontuario", label: "Prontuário" },
];

export type BudgetPatient = {
    record: string; name: string; unit: string; unitName: string;
    phone?: string | null; email?: string | null; registeredOn?: string | null;
};

export const budgetSchema = z.strictObject({
    code: z.string().regex(/^HUB-[0-9a-f-]{36}$/i),
    record: z.string().regex(/^\d{1,20}$/).refine((value) => Number.isSafeInteger(Number(value)) && Number(value) > 0),
    model: z.enum(budgetModels.map((model) => model.value)),
    unit: z.string().refine((value) => budgetUnits.some((u) => u.value === value)),
    issueDate: z.iso.date(),
    responsible: z.string().trim().max(150),
    paymentMethod: z.string().trim().max(200).optional(),
    installments: z.string().trim().max(200).optional(),
    notes: z.string().trim().max(4000).optional(),
});

export type Budget = z.infer<typeof budgetSchema>;
export const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function getBudgetModel(model: Budget["model"]) {
    const result = budgetModels.find((entry) => entry.value === model);
    if (!result) throw new Error("Modelo de orçamento não cadastrado.");
    return result;
}

export function getBudgetCommercialTerms(budget: Budget) {
    const model = getBudgetModel(budget.model);
    const paymentMethod = budget.paymentMethod ?? model.defaultPaymentMethod;
    const installments = budget.installments ?? model.defaultInstallments;
    const notes = budget.notes ?? model.defaultNotes;
    const customizedPayment = paymentMethod !== model.defaultPaymentMethod || installments !== model.defaultInstallments;
    return { paymentMethod, installments, notes, customizedPayment, customized: customizedPayment || notes !== model.defaultNotes };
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

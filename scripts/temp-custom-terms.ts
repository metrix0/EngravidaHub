import { writeFileSync } from "node:fs";
import { generateBudgetPdf } from "../lib/orcamentos/pdf";
async function main() {
    const pdf = await generateBudgetPdf({
        code: "HUB-00000000-0000-4000-8000-000000000001", record: "1", model: "fiv", unit: "4",
        issueDate: "2026-11-30", responsible: "QA", paymentMethod: "Pix", installments: "À vista", notes: "Condição negociada para este orçamento.",
    }, { record: "1", name: "Paciente QA", unit: "4", unitName: "São Paulo" });
    writeFileSync("/tmp/custom-budget.pdf", pdf);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

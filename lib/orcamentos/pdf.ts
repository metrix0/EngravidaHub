import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { budgetUnits, brazilianDate, getBudgetModel, getBudgetCommercialTerms, type Budget, type BudgetPatient } from "./budget";

// Original Replit field mapping. The exact original PDF is stored in binary parts
// solely to stay within the repository connector upload size limit.
const templates = {
    fiv: {
        parts: 8,
        font: "Verdana.ttf",
        size: 9,
        minSize: 7,
        patient: { x: 89, y: 697, maxWidth: 340 },
        unit: { x: 89, y: 681, maxWidth: 340 },
        issue: { x: 497, y: 697 },
    },
} as const;

export async function loadBudgetTemplate(model: Budget["model"]) {
    const template = templates[model];
    const directory = path.join(process.cwd(), "lib", "orcamentos", "assets", model);
    const parts = await Promise.all(Array.from({ length: template.parts }, (_, index) =>
        readFile(path.join(directory, "modelo-orcamento.pdf.part" + String(index + 1).padStart(2, "0"))),
    ));
    return { pdf: Buffer.concat(parts), font: await readFile(path.join(directory, template.font)), template };
}

function drawFitted(page: PDFPage, font: PDFFont, value: string, field: { x: number; y: number; maxWidth: number }, size: number, minSize: number) {
    const text = value.replace(/[\r\n\t]/g, " ");
    while (size > minSize && font.widthOfTextAtSize(text, size) > field.maxWidth) {
        size = Math.max(minSize, size - 0.5);
    }
    let display = text;
    if (font.widthOfTextAtSize(display, size) > field.maxWidth) {
        while (display.length && font.widthOfTextAtSize(display + "…", size) > field.maxWidth) {
            display = display.slice(0, -1);
        }
        display += "…";
    }
    page.drawText(display, { x: field.x, y: field.y, size, font, color: rgb(1, 1, 1) });
}

// Keep the official six pages intact; negotiated terms are explicitly identified
// on the cover and on a supplementary page, rather than silently contradicting
// the standard payment text printed in the artwork.
function appendCommercialTerms(doc: PDFDocument, font: PDFFont, budget: Budget, patient: BudgetPatient) {
    const terms = getBudgetCommercialTerms(budget);
    if (!terms.customized) return;
    const brand = rgb(0.50, 0.04, 0.04);
    const ink = rgb(0.22, 0.22, 0.22);
    const notice = terms.customizedPayment
        ? "Condições de pagamento personalizadas: consulte o anexo ao final."
        : "Observações complementares: consulte o anexo ao final.";
    doc.getPage(0).drawText(notice, { x: 24, y: 638, size: 9, font, color: brand });
    const size = 10;
    const margin = 32;
    const width = 595 - margin * 2;
    let page: PDFPage;
    let y = 0;
    let index = 0;
    function startPage() {
        page = doc.addPage([595, 842]);
        index++;
        page.drawText("ENGRAVIDA", { x: margin, y: 795, size: 14, font, color: brand });
        page.drawText("Condições comerciais — Anexo" + (index > 1 ? " (continuação)" : ""), { x: margin, y: 765, size: 16, font, color: brand });
        page.drawLine({ start: { x: margin, y: 750 }, end: { x: 595 - margin, y: 750 }, color: brand, thickness: 0.7 });
        y = 728;
    }
    function line(value: string, color = ink) {
        function draw(text: string) {
            if (y < 48) startPage();
            page.drawText(text, { x: margin, y, size, font, color });
            y -= 16;
        }
        for (const paragraph of value.replace(/[\r\t]/g, " ").split("\n")) {
            let current = "";
            for (const word of paragraph.split(/ +/)) {
                const candidate = current ? current + " " + word : word;
                if (font.widthOfTextAtSize(candidate, size) <= width) {
                    current = candidate;
                    continue;
                }
                if (current) draw(current);
                current = "";
                // A single unbroken word may be longer than the page.
                for (const character of word) {
                    if (current && font.widthOfTextAtSize(current + character, size) > width) {
                        draw(current);
                        current = "";
                    }
                    current += character;
                }
            }
            draw(current);
        }
    }
    startPage();
    line("Paciente: " + patient.name);
    line("Emissão: " + brazilianDate(budget.issueDate));
    y -= 12;
    if (terms.customizedPayment) {
        line("As condições de pagamento abaixo prevalecem sobre as condições de pagamento do tratamento de fertilização impressas no modelo. Os valores, as cobranças separadas e as demais regras do modelo permanecem inalterados.");
        y -= 12;
        if (terms.paymentMethod) line("Forma de pagamento: " + terms.paymentMethod);
        line("Parcelamento: " + (terms.installments || "Não definido"));
    }
    if (terms.notes) {
        y -= 12;
        line("Observações:", brand);
        line(terms.notes);
    }
}

export async function generateBudgetPdf(budget: Budget, patient: BudgetPatient) {
    const model = getBudgetModel(budget.model);
    const { pdf, font: fontBytes, template } = await loadBudgetTemplate(budget.model);
    const doc = await PDFDocument.load(pdf);
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(fontBytes, { subset: true });
    const page = doc.getPage(0);
    const unit = budgetUnits.find((entry) => entry.value === budget.unit);
    if (!unit) throw new Error("Unidade não cadastrada.");
    const unitLabel = unit.uf ? unit.label + " - " + unit.uf : unit.label;
    drawFitted(page, font, patient.name, template.patient, template.size, template.minSize);
    drawFitted(page, font, unitLabel, template.unit, template.size, template.minSize);
    page.drawText(brazilianDate(budget.issueDate), { ...template.issue, size: template.size, font, color: rgb(1, 1, 1) });
    appendCommercialTerms(doc, font, budget, patient);
    doc.setTitle(model.title + " – " + patient.name);
    doc.setAuthor("Engravida");
    return doc.save();
}

export function buildClinisysBudgetPayload(budget: Budget, patient: BudgetPatient, pdf: Uint8Array) {
    const model = getBudgetModel(budget.model);
    const terms = getBudgetCommercialTerms(budget);
    const conditions = [
        terms.paymentMethod && "Pagamento: " + terms.paymentMethod,
        terms.installments ? "Parcelamento: " + terms.installments : "Parcelamento: Não definido",
        model.conditions,
        budget.responsible && "Responsável: " + budget.responsible,
        terms.notes,
    ].filter(Boolean).join("\n");
    return {
        codigo: budget.code,
        prontuario: Number(patient.record),
        unidade: Number(budget.unit),
        data_emissao: brazilianDate(budget.issueDate),
        titulo: model.label,
        validade_dias: model.validityDays,
        // Only the fixed treatment price is unconditional. Medication and TED
        // are billed separately, not part of a confirmed patient-specific total.
        valor_total: model.basePrice,
        itens: [{ descricao: model.baseDescription, quantidade: 1, valor: model.basePrice }],
        condicoes: conditions,
        pdf: { nome: budget.code + ".pdf", conteudo: Buffer.from(pdf).toString("base64") },
    };
}

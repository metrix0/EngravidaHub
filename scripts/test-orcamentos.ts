import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PDFDocument, PDFArray, PDFRawStream } from "pdf-lib";
import { budgetSchema, budgetUnitForLock, budgetExpiration, getBudgetCommercialTerms } from "../lib/orcamentos/budget";
import { buildClinisysBudgetPayload, generateBudgetPdf, loadBudgetTemplate } from "../lib/orcamentos/pdf";

const budget = budgetSchema.parse({
    code: "HUB-00000000-0000-4000-8000-000000000001",
    record: "00001", model: "fiv", unit: "6",
    issueDate: "2026-11-26", responsible: "Colaborador QA",
});
const patient = { record: "00001", name: "Paciente fictício QA", unit: "6", unitName: "Campinas" };
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

function pageContents(pdf: PDFDocument, index: number) {
    const contents = pdf.getPage(index).node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents];
    return streams.map((stream) => {
        assert.ok(stream instanceof PDFRawStream);
        return sha256(stream.getContents());
    });
}

test("modelo, datas, bloqueio de unidade e rejeição de valores não oficiais", () => {
    assert.equal(budgetExpiration(budget.issueDate, 30), "2026-12-26");
    assert.equal(budgetExpiration("2026-12-20", 30), "2027-01-19");
    assert.equal(budgetUnitForLock({ name: "São Paulo", city: "São Paulo" }), "4");
    assert.equal(budgetUnitForLock({ name: "Desconhecida", city: "Desconhecida" }), "");
    assert.equal(budgetSchema.safeParse({ ...budget, model: "outro" }).success, false);
    assert.equal(budgetSchema.safeParse({ ...budget, issueDate: "2026-11-31" }).success, false);
    assert.equal(budgetSchema.safeParse({ ...budget, procedures: [{ price: 1 }] }).success, false);
});

test("PDF oficial intacto, seis páginas, personalização e payload Clinisys", async () => {
    const source = await loadBudgetTemplate(budget.model);
    assert.equal(sha256(source.pdf), "a7b8e21839c6af237430f51583a007e72e72869e4466f88b1ac372c372fe8cc5");
    assert.equal(sha256(source.font), "886eedb1df75504d383d10cc40404e56f6361be50e50986d7568ba94ea43cac3");
    const template = await PDFDocument.load(source.pdf);
    const bytes = await generateBudgetPdf(budget, patient);
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPageCount(), 6);
    assert.equal(pdf.getTitle(), "Orçamento de Fertilização In Vitro – " + patient.name);
    assert.equal(pdf.getAuthor(), "Engravida");
    assert.notDeepEqual(pageContents(pdf, 0), pageContents(template, 0));
    for (let i = 1; i < 6; i++) {
        assert.deepEqual(pdf.getPage(i).getSize(), template.getPage(i).getSize());
        assert.deepEqual(pageContents(pdf, i), pageContents(template, i));
    }
    const long = await generateBudgetPdf(budget, { ...patient, name: "Maria da Conceição ".repeat(12) });
    assert.equal((await PDFDocument.load(long)).getPageCount(), 6);
    const payload = buildClinisysBudgetPayload(budget, patient, bytes);
    assert.equal(payload.codigo, budget.code);
    assert.equal(payload.prontuario, 1);
    assert.equal(payload.unidade, 6);
    assert.equal(payload.data_emissao, "26/11/2026");
    assert.equal(payload.validade_dias, 30);
    assert.equal(payload.valor_total, 12000);
    assert.deepEqual(payload.itens, [{ descricao: "O Tratamento de Fertilização", quantidade: 1, valor: 12000 }]);
    assert.match(payload.condicoes, /TED \(R\$ 3\.000\) cobrada separadamente/);
    assert.equal(payload.pdf.nome, budget.code + ".pdf");
    assert.deepEqual(Buffer.from(payload.pdf.conteudo, "base64"), Buffer.from(bytes));
});

test("condições comerciais padrão e personalizadas, com anexo somente quando necessário", async () => {
    const defaults = getBudgetCommercialTerms(budget);
    assert.equal(defaults.installments, "Em até 12x com juros de 2% a.m.");
    assert.equal(defaults.paymentMethod, "");
    assert.equal(defaults.customized, false);
    const original = await PDFDocument.load(await generateBudgetPdf(budget, patient));
    const explicitDefaults = budgetSchema.parse({ ...budget, paymentMethod: "", installments: defaults.installments, notes: "" });
    assert.equal((await PDFDocument.load(await generateBudgetPdf(explicitDefaults, patient))).getPageCount(), 6);
    const custom = budgetSchema.parse({ ...budget, paymentMethod: "Pix", installments: "À vista", notes: "Condição negociada." });
    const bytes = await generateBudgetPdf(custom, patient);
    const generated = await PDFDocument.load(bytes);
    assert.equal(generated.getPageCount(), 7);
    assert.notDeepEqual(pageContents(generated, 0), pageContents(original, 0));
    for (let i = 1; i < 6; i++) assert.deepEqual(pageContents(generated, i), pageContents(original, i));
    const payload = buildClinisysBudgetPayload(custom, patient, bytes);
    assert.match(payload.condicoes, /Pagamento: Pix/);
    assert.match(payload.condicoes, /Parcelamento: À vista/);
    assert.match(payload.condicoes, /Condição negociada/);
    assert.doesNotMatch(payload.condicoes, /Em até 12x/);
    assert.equal(payload.valor_total, 12000);
    const cleared = budgetSchema.parse({ ...budget, installments: "" });
    assert.equal(getBudgetCommercialTerms(cleared).customizedPayment, true);
    assert.match(buildClinisysBudgetPayload(cleared, patient, bytes).condicoes, /Parcelamento: Não definido/);
    const notesOnly = budgetSchema.parse({ ...budget, notes: "Observação adicional" });
    assert.equal(getBudgetCommercialTerms(notesOnly).customizedPayment, false);
    assert.equal((await PDFDocument.load(await generateBudgetPdf(notesOnly, patient))).getPageCount(), 7);
    const manyNotes = budgetSchema.parse({ ...custom, notes: "Observações da negociação. ".repeat(145) });
    assert.ok((await PDFDocument.load(await generateBudgetPdf(manyNotes, patient))).getPageCount() > 7);
    assert.equal(budgetSchema.safeParse({ ...budget, notes: "a".repeat(4001) }).success, false);
});

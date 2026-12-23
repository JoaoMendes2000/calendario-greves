import test from "node:test";
import assert from "node:assert/strict";
import { lerDatas, lerDgaep, lerFeed, lerDgert, lerFontes, construir, diasEntre } from "../scripts/atualizar.mjs";

const VAZIO = { fontes: {}, src: {}, events: [], patch: {}, feed: {} };
const linha = (u, p, a, area = "Saúde", ano = 2027) => `<tr><td>${u}</td><td>${ano}</td><td><p>${p}</p></td><td><p>Setorial - (${a})</p></td><td>${area}</td></tr>`;
const item = (t, d, guid, cat = "Outros", desc = "") => `<item><title>Greve: ${t} — ${d}</title><guid>${guid}</guid><category>${cat}</category><description>${d}\n${desc}\nSector: x · Região: y</description></item>`;
const base = { asOf: "2026-12-23", dgaepConhecidas: {}, events: [
  { id: "easy", sector: "transportes", mode: "aviao", op: "easyJet", title: "Greve dos tripulantes da easyJet", start: "2026-12-30", end: "2027-01-03", union: "SNPVAC", src: [] },
  { id: "prof", sector: "educacao", title: "Greve ao sobretrabalho dos professores", start: "2027-01-04", end: "2027-01-23", who: "Professores", union: "FENPROF", src: [] }] };
const corre = (f, prev = VAZIO, hoje = "2026-12-24", b = base) => construir({ base: b, prev, hoje, agora: hoje + "T08:00:00Z",
  fontes: { dgaep: f.dgaep === null ? null : lerDgaep(f.dgaep || ""), hagreve: f.feed === null ? null : lerFeed(f.feed || ""), dgert: f.dgert === null ? null : lerDgert(JSON.stringify(f.dgert || [])) } });
const EASY = item("easyJet (Tripulantes de cabine)", "30 de dezembro de 2026 a 3 de janeiro de 2027", "e1");

test("datas", () => {
  const p = (t, y = 2026) => lerDatas(t, y);
  assert.deepEqual(p("30 e 31 de dezembro de 2026 e 1, 2 e 3 de janeiro de 2027"), diasEntre("2026-12-30", "2027-01-03"));
  assert.deepEqual(p("22 de dezembro de 2026 a 1 de janeiro de 2027"), diasEntre("2026-12-22", "2027-01-01"));
  assert.deepEqual(p("30 de dezembro a 2 de janeiro de 2027"), diasEntre("2026-12-30", "2027-01-02"));
  assert.deepEqual(p("24 e 31 de dezembro de 2026"), ["2026-12-24", "2026-12-31"]);
  assert.deepEqual(p("19 e 20-11-2026"), ["2026-11-19", "2026-11-20"]);
  assert.deepEqual(p("16 a 23 de novembro"), diasEntre("2026-11-16", "2026-11-23"));
  assert.deepEqual(p("19 a 21 de out de 2026"), diasEntre("2026-10-19", "2026-10-21"));
  assert.deepEqual(p("12 a 13-09-2026; 30-09-2026 a 01-10-2026"), ["2026-09-12", "2026-09-13", "2026-09-30", "2026-10-01"]);
  assert.deepEqual(p("31-02-2026"), []); assert.deepEqual(p("sem data"), []);
});
test("greve já conhecida não é duplicada; nova é acrescentada", () => {
  const r = corre({ feed: EASY + item("Fertagus (Maquinistas)", "8 de janeiro de 2027", "f1", "Transportes") });
  assert.equal(r.events.length, 1); assert.equal(r.events[0].op, "Fertagus"); assert.equal(r.events[0].mode, "comboio");
});
test("greve de outro sindicato na mesma profissão não fica escondida", () => {
  const r = corre({ feed: item("Professores (FNE)", "8 de janeiro de 2027", "p1", "Educação", "Convocada pela FNE.") });
  assert.equal(r.events.length, 1); assert.equal(r.events[0].sector, "educacao");
});
test("DGAEP: dias soltos juntam-se, nova desconvocada não entra", () => {
  const r = corre({ dgaep: linha("SEP", "10-02-2027", "Enfermeiros da ULS X") + linha("SEP", "11-02-2027", "Enfermeiros da ULS X") + linha("STAL", "12-02-2027 - (Desconvocada)", "Câmara Y", "Administração Local") });
  assert.equal(r.events.length, 1); assert.deepEqual([r.events[0].start, r.events[0].end, r.events[0].sector], ["2027-02-10", "2027-02-11", "saude"]);
});
test("DGAEP: greve automática desconvocada depois fica marcada", () => {
  const a = corre({ dgaep: linha("SEP", "10-02-2027", "Enfermeiros da ULS X") });
  const b = corre({ dgaep: linha("SEP", "10-02-2027 - (Desconvocada)", "Enfermeiros da ULS X") }, a, "2026-12-25");
  assert.equal(b.events.length, 1); assert.ok(b.events[0].cancelled);
});
test("DGAEP: greve verificada é desconvocada, no todo ou em parte", () => {
  const b = { ...base }, l = linha("FENPROF", "04-01-2027 a 23-01-2027", "Professores", "Educação");
  b.dgaepConhecidas = { [lerDgaep(l)[0].key]: "prof" };
  assert.deepEqual(corre({ dgaep: l }, VAZIO, "2026-12-24", b).patch, {});
  assert.ok(corre({ dgaep: l.replace("23-01-2027", "23-01-2027 - (Desconvocada)") }, VAZIO, "2026-12-24", b).patch.prof.cancelled);
  assert.deepEqual(corre({ dgaep: l.replace("23-01-2027", "23-01-2027 - (Desconvocada em 20-01-2027)") }, VAZIO, "2026-12-24", b).patch.prof.semDias, diasEntre("2027-01-20", "2027-01-23"));
});
test("tempo indeterminado mantém-se aberto", () => {
  const r = corre({ dgaep: linha("ASFIC/PJ", "04-01-2027 e por tempo indeterminado", "Investigação criminal", "Justiça") }, VAZIO, "2027-06-01");
  assert.equal(r.events[0].open, true); assert.equal(r.events[0].end, "2027-07-01"); assert.equal(r.events[0].start, "2027-01-04");
});
test("desaparecer do Há Greve só avisa à segunda leitura", () => {
  const a = corre({ feed: EASY }), b = corre({ feed: "" }, a), c = corre({ feed: "" }, b);
  assert.equal(b.patch.easy, undefined); assert.ok(c.patch.easy.gone);
  assert.equal(corre({ feed: EASY }, c).patch.easy, undefined);
});
test("fonte em baixo não apaga nem marca nada", () => {
  const a = corre({ feed: EASY + item("Fertagus", "8 de janeiro de 2027", "f1", "Transportes"), dgaep: linha("SEP", "10-02-2027", "Enfermeiros da ULS X") });
  let r = a; for (let i = 0; i < 4; i++) r = corre({ feed: null, dgaep: null, dgert: null }, r);
  assert.equal(r.events.length, 2); assert.ok(r.events.every(e => !e.gone && !e.cancelled)); assert.deepEqual(r.patch, {});
  assert.equal(r.fontes.hagreve.ok, false); assert.equal(r.fontes.hagreve.ultima, a.atualizado);
});
test("página com formato novo conta como falha", async () => {
  const { fontes, erros } = await lerFontes(async () => "<html>manutenção</html>");
  assert.deepEqual(fontes, { dgaep: null, hagreve: null, dgert: null }); assert.match(erros.dgaep, /formato/);
});
test("DGERT: junta serviços mínimos, cria a que falta e recusa ligações estranhas", () => {
  const d = (n, t, link = "https://www.dgert.gov.pt/x") => ({ date: "2026-12-21T10:00:00", link, title: { rendered: `Despacho SM n.º ${n}, 21-12, ${t}` } });
  const r = corre({ dgert: [d(81, "SNPVAC_EASYJET (greve 30 e 31 de dezembro de 2026)"), d(84, "STTEPS_AESIRF(greve de 26 de dezembro de 2026 a 2 de janeiro de 2027)"), d(85, "SEP_Hospital Z (greve dia 09-01-2027)", "javascript:alert(1)")] });
  assert.deepEqual(r.patch.easy.src, ["sm81_2026"]); assert.equal(r.events.length, 1); assert.equal(r.events[0].union, "STTEPS"); assert.equal(r.events[0].title, "Greve: AESIRF");
});
test("segunda leitura igual dá o mesmo resultado", () => {
  const f = { feed: EASY + item("Fertagus", "8 de janeiro de 2027", "f1", "Transportes"), dgaep: linha("SEP", "10-02-2027", "Enfermeiros da ULS X") };
  const a = corre(f), b = corre(f, a); assert.deepEqual(a.events, b.events);
});
test("greve nova de vários dias não se repete nem muda com o passar dos dias", () => {
  const f = { feed: EASY + item("Fertagus (Maquinistas)", "8 a 10 de janeiro de 2027", "f1", "Transportes") };
  let r = corre(f); const id = r.events[0].id;
  for (const d of ["2027-01-08", "2027-01-09", "2027-01-10"]) { r = corre(f, r, d); assert.equal(r.events.length, 1, d); assert.deepEqual([r.events[0].id, r.events[0].start, r.events[0].end], [id, "2027-01-08", "2027-01-10"]); }
  r = corre({ feed: EASY }, r, "2027-01-11"); assert.equal(r.events.length, 1); assert.equal(r.events[0].gone, undefined);
});
test("greve com datas alteradas substitui a anterior", () => {
  const a = corre({ feed: item("Fertagus", "8 de janeiro de 2027", "f1", "Transportes") });
  const b = corre({ feed: item("Fertagus", "15 de janeiro de 2027", "f1", "Transportes") }, a);
  assert.deepEqual(b.events.map(e => e.days), [["2027-01-15"]]);
});

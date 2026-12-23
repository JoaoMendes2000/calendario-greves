// Atualiza data/auto.json a partir de três fontes públicas, sem inteligência artificial:
//   DGAEP    – lista oficial de avisos prévios na Administração Pública
//   Há Greve – feed RSS de greves confirmadas (transportes, privado, saúde…)
//   DGERT    – despachos de serviços mínimos
// data/base.json tem as greves verificadas à mão e nunca é alterado por este programa.
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const URLS = {
  dgaep: "https://www.dgaep.gov.pt/index.cfm?OBJID=32B5C008-D957-4C3E-B00A-2ECE2208212A&ComDest=0&Tab=4",
  hagreve: "https://hagreve.pt/feed.xml",
  dgert: "https://www.dgert.gov.pt/wp-json/wp/v2/posts?search=despacho%20SM&per_page=30&_fields=date,link,title"
};
const NOMES = { dgaep: "DGAEP", hagreve: "Há Greve", dgert: "DGERT" };

/* ---------- texto ---------- */
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ccedil: "ç", Ccedil: "Ç", ordm: "º", ordf: "ª", ndash: "–", mdash: "—", laquo: "«", raquo: "»", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", sect: "§", hellip: "…" };
const DIAC = { acute: "\u0301", grave: "\u0300", circ: "\u0302", tilde: "\u0303", uml: "\u0308" };
export function decode(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&([A-Za-z])(acute|grave|circ|tilde|uml);/g, (_, c, d) => (c + DIAC[d]).normalize("NFC"))
    .replace(/&(\w+);/g, (m, n) => ENT[n] ?? m);
}
const limpa = s => decode(String(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
export const norm = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const palavras = s => norm(s).split(/[^a-z0-9]+/).filter(Boolean);
const hash = s => createHash("sha1").update(s).digest("hex").slice(0, 10);
const corta = (s, n) => s.length <= n ? s : s.slice(0, s.lastIndexOf(" ", n)) + "…";

/* ---------- datas ---------- */
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const pad = n => String(n).padStart(2, "0");
const utc = s => Date.parse(s + "T00:00:00Z");
export const soma = (s, n) => new Date(utc(s) + n * 864e5).toISOString().slice(0, 10);
export const diasEntre = (a, b) => { const r = []; for (let d = a; d <= b && r.length < 1000; d = soma(d, 1)) r.push(d); return r; };

/** Lê datas em português ("30 e 31 de dezembro de 2026 e 1 de janeiro de 2027", "12 a 16-09-2026; 19 a 23-09-2026"). */
export function lerDatas(texto, anoRef) {
  let t = norm(texto)
    .replace(/(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4}|\d{2})(?!\d)/g, (_, d, m, y) => `${d} de ${MES[m - 1] ?? "?"} de ${y.length === 2 ? "20" + y : y}`);
  const re = /(\d{1,2})(?!\d)(?:\s*(?:de\s+)?(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?(?:\s+(?:de\s+)?(\d{4}))?)?|\ba\b/g;
  const itens = []; let m, ate = false;
  while ((m = re.exec(t))) {
    if (m[0] === "a") { ate = itens.length > 0; continue; }
    itens.push({ d: +m[1], m: m[2] ? MES.indexOf(m[2]) + 1 : null, y: m[3] ? +m[3] : null, ate }); ate = false;
  }
  if (!itens.length) return [];
  let mm = null, yy = null;
  for (let i = itens.length - 1; i >= 0; i--) {
    const x = itens[i];
    if (x.m) { if (!x.y) x.y = yy === null ? anoRef : (mm !== null && x.m > mm ? yy - 1 : yy); }
    else { if (mm === null) return []; x.m = mm; x.y = yy; }
    mm = x.m; yy = x.y;
  }
  const iso = itens.map(x => `${x.y}-${pad(x.m)}-${pad(x.d)}`);
  if (iso.some(s => !s.match(/^\d{4}-\d\d-\d\d$/) || Number.isNaN(utc(s)) || new Date(utc(s)).toISOString().slice(0, 10) !== s)) return [];
  const out = new Set();
  itens.forEach((x, i) => { if (x.ate) { if (iso[i] < iso[i - 1]) return; diasEntre(iso[i - 1], iso[i]).forEach(d => out.add(d)); } else out.add(iso[i]); });
  return [...out].sort();
}
const dias = e => e.days ? e.days : diasEntre(e.start, e.end || e.start);
const comDias = (e, ds) => {
  delete e.days; delete e.start; delete e.end;
  const seguidos = ds.length > 1 && utc(ds.at(-1)) - utc(ds[0]) === (ds.length - 1) * 864e5;
  return Object.assign(e, seguidos ? { start: ds[0], end: ds.at(-1) } : { days: ds });
};

/* ---------- quem é quem ---------- */
const OPS = [
  ["Metro Sul do Tejo", "metro", /\bmts\b|metro (transportes do sul|sul do tejo)/], ["Metro do Porto", "metro", /metro do porto|viaporto/],
  ["Metro de Lisboa", "metro", /metro(politano)? de lisboa/], ["Metro Mondego", "autocarro", /metro ?mondego/],
  ["Fertagus", "comboio", /fertagus/], ["CP", "comboio", /\bcp\b|comboios de portugal/], ["Infraestruturas de Portugal", "comboio", /infraestruturas de portugal/],
  ["Carris Metropolitana", "autocarro", /carris metropolitana/], ["Carris", "autocarro", /\bcarris\b/], ["STCP", "autocarro", /\bstcp\b/],
  ["UNIR (Área Metropolitana do Porto)", "autocarro", /\bunir\b.*(porto|gaia|autocarro)|rede unir/], ["Rede Expressos", "autocarro", /rede expressos/], ["FlixBus", "autocarro", /flixbus/],
  ["Horários do Funchal", "autocarro", /horarios do funchal/], ["Busway Coimbra", "autocarro", /busway/], ["TCB (Barreiro)", "autocarro", /\btcb\b|coleti?vos do barreiro|colectivos do barreiro/],
  ["SMTUC (Coimbra)", "autocarro", /smtuc/], ["Transtejo e Soflusa", "barco", /transtejo|soflusa|\bttsl\b/], ["Atlantic Ferries (Setúbal–Troia)", "barco", /atlantic ferries/],
  ["Ryanair", "aviao", /ryanair/], ["easyJet", "aviao", /easyjet/], ["SATA", "aviao", /\bsata\b|azores airlines/], ["TAP", "aviao", /\btap\b/], ["SPdH/Menzies", "aviao", /menzies|spdh/], ["ANA Aeroportos", "aviao", /ana aeroportos/], ["NAV", "aviao", /\bnav\b/]
];
export function operador(texto) { const t = norm(texto); const o = OPS.find(([, , re]) => re.test(t)); return o ? { op: o[0], mode: o[1] } : null; }

// palavras que não identificam uma greve (genéricas) e palavras fracas (profissões, só valem com o mesmo sindicato)
const VAZIAS = new Set("greve greves de da do das dos e a o as os em na no nas nos ao aos com para por pelo pela sindicato sindicatos trabalhadores nacional portugal portuguesa empresa empresas grupo lisboa porto coimbra norte sul centro iii sa epe unidade local saude hospital camara municipal cgtp ugt fectrans setorial todos exercer funcoes exercam cdp".split(" "));
const FRACAS = new Set("professores educadores docentes medicos enfermeiros maquinistas tripulantes cabine motoristas guardas prisionais justica oficiais funcionarios pessoal docente administracao publica escolas comercio limpeza handling tecnicos auxiliares".split(" "));
const siglas = s => new Set((String(s ?? "").match(/\b[A-ZÇÃÕÉ][A-ZÇÃÕÉ-]{2,}(?:\/[A-Z]+)*\b/g) || []).map(norm).filter(x => !["cgtp", "ugt", "cgtp-in", "fectrans", "cdp", "epe"].includes(x)));
const partilha = (a, b) => [...a].some(x => b.has(x));

/** O item da fonte descreve a mesma greve que o evento? (as datas são vistas à parte) */
export function mesma(item, ev) {
  if (item.op || ev.op) return !!item.op && item.op === ev.op;
  const evTxt = new Set(palavras([ev.title, ev.who, ev.affects, ev.union].join(" ")));
  const sind = siglas(ev.union), itSind = item.sind;
  const toks = [...new Set(palavras(item.nome))].filter(w => w.length > 2 && !VAZIAS.has(w) && !itSind.has(w));
  const fortes = toks.filter(w => !FRACAS.has(w));
  if (fortes.length) return fortes.filter(w => evTxt.has(w)).length >= fortes.length / 2;
  return partilha(itSind, sind);
}

/* ---------- leitura das fontes ---------- */
export function lerDgaep(html) {
  const linhas = [];
  for (const [tr] of html.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
    const c = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(x => limpa(x[1]));
    if (c.length !== 5) continue;
    const [union, ano, periodo, ambito, area] = c;
    if (+ano < 2026) continue;
    const corte = periodo.search(/[-–\s]*\(\s*desconvocad/i);
    const base = (corte < 0 ? periodo : periodo.slice(0, corte)).trim(), nota = corte < 0 ? "" : periodo.slice(corte);
    const aberta = /indeterminado|sem termo/i.test(base);
    let ds = lerDatas(base.replace(/,?\s*(e\s+)?(por tempo|sem termo)[\s\S]*/i, "").replace(/^\s*(a partir de|com in[ií]cio a)\s*/i, ""), +ano);
    if (!ds.length) { linhas.push({ erro: `${union}: ${periodo}` }); continue; }
    let cancel = [];
    if (nota && !/desconvocada a greve para/i.test(nota)) {
      const [quando] = lerDatas((nota.match(/\d{1,2}-\d{1,2}-\d{4}/) || [""])[0], +ano);
      cancel = quando ? ds.filter(d => d >= quando) : ds;
      if (aberta) cancel = ds;
    }
    linhas.push({ key: hash([union, ambito, base].map(norm).join("|")), union, ambito: ambito.replace(/^setorial\s*[-–]?\s*\(?\s*/i, "").replace(/\)\s*$/, "").trim() || "Todos os trabalhadores abrangidos", area, dias: ds, aberta, cancel });
  }
  return linhas;
}
export function lerFeed(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
    const g = n => decode((it.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`)) || [, ""])[1].replace(/^<!\[CDATA\[|\]\]>$/g, "")).trim();
    const m = g("title").match(/^Greve:\s*([\s\S]+)\s+—\s+([^—]+)$/); if (!m) return { erro: g("title") };
    const ds = lerDatas(m[2], new Date().getUTCFullYear()); if (!ds.length) return { erro: g("title") };
    const linhas = g("description").split("\n").map(s => s.trim()).filter(Boolean).slice(1);
    const tira = re => { const i = linhas.findIndex(l => re.test(l)); return i < 0 ? "" : linhas.splice(i, 1)[0].replace(re, "").trim(); };
    const afeta = tira(/^O que afeta:/i), min = tira(/^Serviços mínimos:/i); tira(/^Sector:/i);
    const texto = linhas.join(" ");
    return { guid: g("guid"), nome: m[1].trim(), cat: norm(g("category")), dias: ds, texto, afeta, min, ...(operador(m[1]) || {}), sind: siglas(m[1] + " " + texto) };
  });
}
const SIND = /^(s[a-z]{2,8}|f[a-z]{3,8}|asp.*|asfic.*|fnam|stal|cesp|sep|aspl|sindel)$/;
export function lerDgert(json) {
  return JSON.parse(json).map(p => {
    const t = decode(p.title?.rendered ?? "");
    const m = t.match(/Despacho\s+SM\s+n\.?\s*º\s*(\d+)[^A-Za-z]*([\s\S]*?)\s*\((greves?[\s\S]*)\)\s*$/i); if (!m) return null;
    const pub = String(p.date).slice(0, 10), ds = lerDatas(m[3].replace(/^greves?\s*(dos?|das?|de|em)?\s*(dias?)?/i, ""), +pub.slice(0, 4));
    if (!ds.length) return { erro: t };
    const partes = m[2].split("_").map(s => s.trim()).filter(Boolean);
    const sinds = partes.filter(s => SIND.test(norm(s)) && s === s.toUpperCase() && !operador(s));
    const nome = partes.filter(s => !sinds.includes(s)).join(", ");
    return { num: m[1], ano: pub.slice(0, 4), link: p.link, dias: ds, nome: nome || partes.join(", "), sind: new Set(sinds.map(norm)), union: sinds.join(" e "), ...(operador(nome) || {}) };
  }).filter(Boolean);
}

/* ---------- construção ---------- */
const setorArea = a => { const n = norm(a); return n.includes("educacao") ? "educacao" : n.includes("saude") ? "saude" : n.includes("justica") ? "justica" : "ap"; };
function setorTexto(it) {
  const n = norm([it.nome, it.texto].join(" "));
  if (/duty free/.test(n)) return "outro";
  if (it.op) return "transportes";
  if (/\bbanco\b|caixa geral|\bcgd\b|millennium|novobanco|montepio|santander/.test(n)) return "banca";
  if (/saude|hospital|\buls|\bipo\b|enfermeir|medicos/.test(it.cat || "") || /hospital|\buls|\bipo\b|enfermeir|unidade local de saude/.test(norm(it.nome))) return "saude";
  if (/educacao/.test(it.cat || "")) return "educacao";
  if (/justica/.test(it.cat || "")) return "justica";
  if (/transportes/.test(it.cat || "")) return "transportes";
  return "outro";
}
const httpsDe = (u, host) => { try { const x = new URL(u); return x.protocol === "https:" && (x.hostname === host || x.hostname.endsWith("." + host)) ? x.href : null; } catch { return null; } };

/**
 * base: greves verificadas; prev: auto.json anterior; fontes: {dgaep, hagreve, dgert} já lidas (null = falhou);
 * hoje: AAAA-MM-DD; agora: ISO.
 */
export function construir({ base, prev, fontes, erros = {}, hoje, agora }) {
  const patch = {}, src = {}, novos = [], avisos = [];
  const P = id => (patch[id] ??= {});
  const todos = () => base.events.concat(novos);
  const futuros = ds => ds.filter(d => d >= hoje);
  const cobertos = (item, evs, extra = () => false) => { const s = new Set(); evs.filter(e => mesma(item, e) || extra(e)).forEach(e => dias(e).forEach(d => s.add(d))); return s; };
  const dataPt = s => `${+s.slice(8)} ${MES[+s.slice(5, 7) - 1]}`;
  const conhecidas = base.dgaepConhecidas || {};

  /* 1. DGAEP */
  if (fontes.dgaep) {
    const ok = fontes.dgaep.filter(l => !l.erro);
    src.dgaepAuto = { name: `DGAEP — Greves comunicadas, lista oficial (lida a ${dataPt(hoje)})`, url: URLS.dgaep };
    // avisos já verificados à mão: só interessa se foram desconvocados ou retirados
    const porEvento = {};
    for (const [k, id] of Object.entries(conhecidas)) if (id) (porEvento[id] ??= []).push(k);
    const porChave = new Map(ok.map(l => [l.key, l]));
    for (const [id, chaves] of Object.entries(porEvento)) {
      const e = base.events.find(x => x.id === id); if (!e) continue;
      const linhas = chaves.map(k => porChave.get(k));
      const aberta = linhas.find(l => l?.aberta);
      if (aberta) { // por tempo indeterminado: mantém-se enquanto constar da lista
        if (aberta.cancel.length) P(id).cancelled = "Desconvocada, segundo a lista da DGAEP";
        else { P(id).open = true; const fim = soma(hoje, 30); P(id).end = fim > e.end ? fim : e.end; }
        continue;
      }
      if (!futuros(dias(e)).length) continue;
      const vivos = new Set(), mortos = new Set();
      linhas.forEach(l => l && l.dias.forEach(d => (l.cancel.includes(d) ? mortos : vivos).add(d)));
      const caem = futuros(dias(e)).filter(d => mortos.has(d) && !vivos.has(d));
      if (caem.length && caem.length === futuros(dias(e)).length) P(id).cancelled = "Desconvocada, segundo a lista da DGAEP";
      else if (caem.length) P(id).semDias = caem;
      if (linhas.every(l => !l)) P(id).gone = "Este aviso deixou de constar da lista da DGAEP; confirme se se mantém";
    }
    // avisos novos, juntando dias seguidos do mesmo sindicato e âmbito
    const grupos = {};
    ok.filter(l => !(l.key in conhecidas) && (l.aberta || l.dias.at(-1) >= base.asOf)).forEach(l => (grupos[norm(l.union + "|" + l.ambito)] ??= []).push(l));
    for (const [grp, ls] of Object.entries(grupos)) {
      ls.sort((a, b) => a.dias[0].localeCompare(b.dias[0]));
      const blocos = [];
      for (const l of ls) { const u = blocos.at(-1); if (u && !l.aberta && !u[0].aberta && utc(l.dias[0]) - utc(u.at(-1).dias.at(-1)) <= 4 * 864e5) u.push(l); else blocos.push([l]); }
      for (const b of blocos) {
        const l = b[0], vivos = [...new Set(b.flatMap(x => x.dias.filter(d => !x.cancel.includes(d))))].sort();
        const cancelada = !vivos.length, ds = cancelada ? [...new Set(b.flatMap(x => x.dias))].sort() : vivos;
        const id = "dgaep-" + hash(grp + ds[0]);
        const antes = prev.events.some(e => e.id === id || e.grp === grp);
        if (cancelada && !antes) continue;
        const item = { nome: l.ambito, sind: siglas(l.union), ...(operador(l.ambito) || {}) };
        // já descrita na lista verificada, com o mesmo sindicato e os mesmos dias?
        const mesmos = base.events.filter(e => partilha(item.sind, siglas(e.union)) && mesma(item, e));
        const cob = new Set(mesmos.flatMap(dias));
        if (!l.aberta && ds.every(d => cob.has(d) || d < base.asOf)) continue;
        const setor = item.op ? "transportes" : setorArea(l.area);
        const e = { id, grp, auto: true, sector: setor, title: `Greve ${l.union}: ${corta(l.ambito.replace(/\s*\(.*$/, ""), 90)}`, who: l.ambito, union: l.union, hours: "Não indicado", min: "Não indicado", notes: "Aviso recolhido automaticamente da lista oficial da DGAEP. Um aviso na lista não garante que a greve se realize", src: ["dgaepAuto"] };
        if (item.op) Object.assign(e, { op: item.op, mode: item.mode });
        if (l.aberta) { e.start = l.dias[0]; e.end = soma(hoje > l.dias[0] ? hoje : l.dias[0], 30); e.open = true; e.long = true; }
        else { comDias(e, ds); if (e.start && ds.length > 14) e.long = true; }
        if (cancelada) e.cancelled = "Desconvocada, segundo a lista da DGAEP";
        novos.push(e);
      }
    }
    fontes.dgaep.filter(l => l.erro).forEach(l => avisos.push("DGAEP, datas por ler: " + l.erro));
  }

  /* 2. Há Greve */
  const noFeed = {};
  if (fontes.hagreve) {
    const itens = fontes.hagreve.filter(i => !i.erro);
    src.hagreveAuto = { name: `Há Greve — Greves confirmadas (lido a ${dataPt(hoje)})`, url: "https://hagreve.pt/" };
    for (const it of itens) {
      const fut = futuros(it.dias); if (!fut.length) continue;
      const cob = cobertos(it, todos().filter(e => !e.cancelled && (!e.long || e.op)));
      // conta a greve inteira, e não só os dias que faltam, para ficar igual de um dia para o outro
      const faltam = it.dias.filter(d => d >= base.asOf && !cob.has(d));
      if (futuros(faltam).length) {
        const setor = setorTexto(it), nome = it.nome.replace(/^(CGTP|UGT)\s*\((.*)\)$/, "$2");
        const e = { id: "hg-" + hash(it.guid + faltam[0]), grp: "hg|" + hash(it.guid), auto: true, sector: setor, title: `Greve: ${nome}`, who: it.texto || "Não indicado", union: [...it.sind].map(s => s.toUpperCase()).filter(s => SIND.test(norm(s))).slice(0, 3).join(" e "), hours: "Não indicado", min: it.min || "Não indicado", notes: "Recolhida automaticamente do Há Greve; confirme junto do sindicato ou da empresa", src: ["hagreveAuto"] };
        if (it.op && setor === "transportes") Object.assign(e, { op: it.op, mode: it.mode });
        if (it.afeta) e.affects = it.afeta;
        comDias(e, faltam); novos.push(e);
      }
    }
    // que dias futuros de cada greve estão confirmados no feed (serve para notar quando desaparecem)
    for (const e of todos()) {
      if (e.long) continue;
      const s = new Set(); itens.filter(i => mesma(i, e)).forEach(i => i.dias.forEach(d => s.add(d)));
      const ds = dias(e).filter(d => d > hoje && s.has(d));
      const antes = prev.feed?.[e.id];
      const sumiram = (antes?.dias || []).filter(d => d > hoje && !ds.includes(d));
      if (ds.length || sumiram.length) {
        const faltas = sumiram.length ? (antes.faltas || 0) + 1 : 0;
        noFeed[e.id] = { dias: faltas ? antes.dias : ds, faltas };
        // só avisa à segunda leitura seguida, para não reagir a uma falha passageira
        if (faltas >= 2) { const msg = "Deixou de aparecer no Há Greve; pode ter sido desconvocada. Confirme antes de contar com ela"; if (e.auto) e.gone = msg; else P(e.id).gone = msg; }
      }
    }
    fontes.hagreve.filter(l => l.erro).forEach(l => avisos.push("Há Greve, por ler: " + l.erro));
  }

  /* 3. DGERT: serviços mínimos (e greves que mais ninguém listou) */
  if (fontes.dgert) for (const d of fontes.dgert) {
    if (d.erro) { avisos.push("DGERT, datas por ler: " + d.erro); continue; }
    if (d.dias.at(-1) < hoje) continue;
    const link = httpsDe(d.link, "dgert.gov.pt"); if (!link) continue;
    const k = `sm${d.num}_${d.ano}`;
    src[k] = { name: `DGERT — Despacho de serviços mínimos n.º ${d.num}/${d.ano}`, url: link };
    const alvo = todos().filter(e => !e.cancelled && dias(e).some(x => d.dias.includes(x)) && mesma(d, e) && (!e.long || e.op || partilha(d.sind, siglas(e.union))) && (!d.sind.size || partilha(d.sind, siglas(e.union))));
    if (alvo.length) {
      for (const e of alvo) { if (e.auto) { e.src.push(k); if (e.min === "Não indicado") e.min = `Fixados pelo despacho da DGERT n.º ${d.num}/${d.ano}`; } else (P(e.id).src ??= []).push(k); }
    } else {
      const setor = setorTexto(d);
      novos.push(comDias({ id: "sm-" + d.num + "-" + d.ano, auto: true, sector: setor, title: `Greve: ${d.nome}`, who: `Trabalhadores abrangidos: ${d.nome}`, union: d.union, ...(d.op && setor === "transportes" ? { op: d.op, mode: d.mode } : {}), hours: "Não indicado", min: `Fixados pelo despacho da DGERT n.º ${d.num}/${d.ano}`, notes: "Recolhida automaticamente a partir do despacho de serviços mínimos", src: [k] }, d.dias));
    }
  }

  /* 4. greves automáticas de leituras anteriores */
  const ids = new Set(novos.map(e => e.id)), limite = soma(hoje, -120);
  const fonteDe = e => e.id.startsWith("dgaep-") ? "dgaep" : e.id.startsWith("hg-") ? "hagreve" : "dgert";
  for (const e of prev.events) {
    if (ids.has(e.id)) continue;
    if (e.id.startsWith("hg-") && novos.some(x => x.grp === e.grp)) continue; // a mesma greve, com datas novas
    const ds = dias(e); if (ds.at(-1) < limite) continue;
    const f = fonteDe(e), item = { nome: e.title.replace(/^Greve[^:]*:/, "") + " ", sind: siglas(e.union), op: e.op };
    const agoraCob = new Set(novos.concat(base.events).filter(x => e.grp ? x.grp === e.grp : mesma(item, x)).flatMap(dias));
    if (ds.every(d => agoraCob.has(d))) continue;
    const c = { ...e };
    if (fontes[f] && ds.at(-1) >= hoje && !c.cancelled) {
      if (f === "dgert") { /* o despacho sai da pesquisa com o tempo; a greve mantém-se */ }
      else {
        c.faltas = (c.faltas || 0) + 1;
        if (c.faltas >= 2) c.gone = f === "dgaep" ? "Este aviso deixou de constar da lista da DGAEP; confirme se se mantém" : "Deixou de aparecer no Há Greve; pode ter sido desconvocada. Confirme antes de contar com ela";
      }
    }
    for (const k of c.src) if (!src[k] && prev.src?.[k]) src[k] = prev.src[k];
    novos.push(c);
  }

  /* 5. estado das fontes; se uma falhar, mantém o que se sabia dela */
  const estado = {};
  for (const f of Object.keys(URLS)) {
    const antes = prev.fontes?.[f] || {};
    estado[f] = fontes[f] ? { nome: NOMES[f], ok: true, ultima: agora } : { nome: NOMES[f], ok: false, ultima: antes.ultima || null, erro: erros[f] || "sem resposta" };
  }
  for (const [id, p] of Object.entries(prev.patch || {})) {
    if (!fontes.dgaep) for (const k of ["cancelled", "semDias", "open", "end"]) if (p[k] && !patch[id]?.[k]) P(id)[k] = p[k];
    if ((!fontes.dgaep || !fontes.hagreve) && p.gone && !patch[id]?.gone) P(id).gone = p.gone;
    if (!fontes.dgert && p.src) { P(id).src = p.src; p.src.forEach(k => { if (prev.src?.[k]) src[k] = prev.src[k]; }); }
  }
  return { atualizado: agora, fontes: estado, src, events: novos, patch, feed: fontes.hagreve ? noFeed : (prev.feed || {}), avisos };
}

/* ---------- execução ---------- */
async function descarrega(url) {
  let erro;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise(r => setTimeout(r, 4000 * i));
    try {
      const r = await fetch(url, { headers: { "User-Agent": "rss-reader/1.0" }, signal: AbortSignal.timeout(40000) });
      if (r.status === 403) throw Object.assign(new Error("acesso recusado (HTTP 403)"), { definitivo: true });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.text();
    } catch (e) { erro = e.cause?.code ? new Error(`${e.message}: ${e.cause.code}`) : e; if (e.definitivo) break; }
  }
  throw erro;
}
export async function lerFontes(obter = descarrega) {
  const LER = { dgaep: [lerDgaep, 100], hagreve: [lerFeed, 1], dgert: [lerDgert, 1] }, fontes = {}, erros = {};
  await Promise.all(Object.entries(LER).map(async ([f, [ler, min]]) => {
    try {
      const l = ler(await obter(URLS[f])), bons = l.filter(x => !x.erro).length;
      // poucas linhas legíveis quer dizer que a página mudou de formato: conta como falha, para não apagar nada
      if (bons < min || bons < l.length / 2) throw new Error(`formato inesperado (${bons} de ${l.length} linhas legíveis)`);
      fontes[f] = l;
    } catch (e) { fontes[f] = null; erros[f] = String(e.message || e).slice(0, 120); }
  }));
  return { fontes, erros };
}
const VAZIO = { fontes: {}, src: {}, events: [], patch: {}, feed: {} };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");
  const base = JSON.parse(await readFile(path.join(dir, "base.json"), "utf8"));
  let prev = VAZIO;
  try { prev = { ...VAZIO, ...JSON.parse(await readFile(path.join(dir, "auto.json"), "utf8")) }; } catch (e) { if (e.code !== "ENOENT") throw e; }
  const { fontes, erros } = await lerFontes();
  const agora = new Date(), hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon" }).format(agora);
  const r = construir({ base, prev, fontes, erros, hoje, agora: agora.toISOString() });
  await writeFile(path.join(dir, "auto.json"), JSON.stringify(r, null, 1) + "\n");
  for (const s of Object.values(r.fontes)) console.log(`${s.nome}: ${s.ok ? "lida" : "FALHOU – " + s.erro}`);
  console.log(`${r.events.length} greves automáticas, ${Object.keys(r.patch).length} greves verificadas com novidades, ${r.avisos.length} linhas por ler`);
  r.avisos.slice(0, 10).forEach(a => console.log("  " + a));
  // o Há Greve recusa muitas vezes os servidores do GitHub; isso aparece na página, mas não conta como avaria
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `falhas=${Object.entries(r.fontes).filter(([f, s]) => !s.ok && f !== "hagreve").map(([, s]) => s.nome).join(", ")}\n`);
}

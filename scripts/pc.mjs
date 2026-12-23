// Corre no computador, pelo Agendador de Tarefas do Windows: lê as fontes (incluindo o Há Greve, que recusa
// os servidores do GitHub) e envia data/auto.json. Usa uma cópia do repositório só para isto, porque
// descarta quaisquer alterações locais antes de começar.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const registo = path.join(raiz, "registo.txt");
if (!existsSync(path.join(raiz, "registo.txt")) && !process.argv.includes("--iniciar")) {
  console.error("Esta não é a pasta da tarefa agendada (falta registo.txt). Nada foi alterado."); process.exit(2);
}
const anota = t => {
  const antes = existsSync(registo) ? readFileSync(registo, "utf8").split("\n").filter(Boolean).slice(-199) : [];
  writeFileSync(registo, [...antes, `${new Date().toLocaleString("pt-PT")}  ${t}`].join("\n") + "\n");
};
const corre = (cmd, ...args) => execFileSync(cmd, args, { cwd: raiz, encoding: "utf8", timeout: 180000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", NODE_EXTRA_CA_CERTS: path.join(raiz, "certs", "sectigo-ov-r36.pem") } }).trim();

let erro;
for (let i = 1; i <= 3; i++) {
  try {
    corre("git", "fetch", "-q", "origin", "main");
    corre("git", "reset", "-q", "--hard", "origin/main");
    corre(process.execPath, "scripts/atualizar.mjs");
    const auto = JSON.parse(readFileSync(path.join(raiz, "data", "auto.json"), "utf8"));
    if (!auto.fontes.hagreve.ok) throw new Error("Há Greve: " + auto.fontes.hagreve.erro);
    corre("git", "add", "data/auto.json");
    corre("git", "commit", "-q", "-m", "Atualizar dados (computador)");
    corre("git", "push", "-q", "origin", "HEAD:main"); // se o GitHub gravou entretanto, falha e repete-se
    anota(`Enviado. ${auto.events.length} greves automáticas; ${Object.values(auto.fontes).map(f => `${f.nome} ${f.ok ? "lida" : "falhou"}`).join(", ")}.`);
    process.exit(0);
  } catch (e) { erro = String(e.stderr || e.message || e).trim().split("\n")[0]; if (i < 3) await new Promise(r => setTimeout(r, 15000)); }
}
anota("Falhou: " + erro);
process.exit(1);

# Calendário de Greves

Página com as greves anunciadas em Portugal. Atualiza-se sozinha três vezes por dia, no GitHub Actions.

- `index.html`: a página.
- `data/base.json`: greves verificadas à mão até 23 de dezembro de 2026. O programa nunca altera este ficheiro.
- `data/auto.json`: o que o programa recolhe. É reescrito a cada atualização.
- `scripts/atualizar.mjs`: o programa que lê as fontes.
- `.github/workflows/atualizar.yml`: o horário e a publicação.

## Fontes

- [DGAEP](https://www.dgaep.gov.pt): lista oficial de avisos prévios na Administração Pública.
- [Há Greve](https://hagreve.pt): greves confirmadas, incluindo transportes e setor privado.
- [DGERT](https://www.dgert.gov.pt): despachos de serviços mínimos.

## Acrescentar ou corrigir uma greve

Edite a lista `events` em `data/base.json` no próprio GitHub. Ao guardar, o site é publicado de novo.

## Ver no computador

```
node scripts/atualizar.mjs
npx serve .
```

## Leitura do Há Greve no computador

O Há Greve recusa os servidores do GitHub. Por isso, uma tarefa do Agendador de Tarefas do Windows corre `scripts/pc.mjs` uma vez por dia, numa cópia própria do repositório, e envia os dados. O resultado de cada execução fica em `registo.txt` nessa cópia.

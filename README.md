# DraftClubs

MVP do PRD: estatísticas reais e histórico persistido de clubes do modo Clubs, comparador 1v1 com cards
compartilháveis (9:16) e Mercado da Bola (busca de jogadores, mural de vagas, candidaturas e convites).
Projeto independente da comunidade, sem afiliação com a Electronic Arts.

## Stack
Node 24 + Express + `node:sqlite` (um processo, ~60 MB de RAM) · PWA em JS puro, sem etapa de build.

| PRD | Aqui |
| --- | --- |
| PostgreSQL | SQLite em volume (`/data/hub.db`). Schema já tem as tabelas de Ligas (Fase 2) |
| Redis (TTL 5–15 min) | cache em memória com TTL dentro do processo |
| Worker coletor | `src/sync.js`: rodada a cada 20 min para clubes favoritados/vinculados/vistos em 3 dias |
| Login Google/Apple/Discord | e-mail + senha (OAuth exige credenciais dos provedores; fica para depois) |

## Coletor da EA (`src/ea.js`)
- Headers completos de Chrome (sem `Accept-Language`/`Sec-Fetch-*`/`sec-ch-ua` o Akamai devolve *Access Denied*).
- Uma chamada por vez, intervalo mínimo `EA_GAP_MS` (1,5 s).
- Circuit breaker: 403 ou 3 falhas seguidas → pausa 1, 2, 4… até 30 min. Nesse tempo o app serve só o banco
  e mostra "EA fora do ar · mostrando dados salvos".
- Atualização manual: 1 a cada 3 min por clube. Ao abrir um clube com dados de mais de 15 min, sincroniza em 2º plano.
- Amistosos: vencedor calculado por gols; DNF via `winnerByDnf`/códigos 16385 e 10.
- `clubs.id` é um UUID interno; `ea_club_id` + `edition` (fc27) muda a cada ano; `lineage_id` liga edições.

## Regras do app
- Primeiro usuário que vincula uma gamertag de um clube sem capitão vira **capitão** (verificado); os demais
  ficam pendentes até o capitão aprovar. Capitão pode passar a faixa (`POST /api/clubs/:id/captain`).
- Só capitães publicam vagas (até 5 abertas) e enviam convites. Convite para gamertag sem conta fica guardado
  e é entregue quando ela for vinculada.
- Contatos (Discord/WhatsApp) só aparecem entre as duas pontas de uma candidatura/convite.
- `ADMIN_EMAILS` (separados por vírgula): contas criadas com esses e-mails veem as métricas (KPIs do PRD) no Perfil.

## Rodar
```bash
npm install && npm run dev          # http://localhost:3000
docker compose up -d --build        # porta 3040 (volume de dados: proclubs-hub_dados)
```

## Deploy (VM prodater 10.10.150.78)
`git push` na `main` → GitHub Actions publica `ghcr.io/guilherme-devv/draftclubs:latest` → cron `*/2` na VM roda
`deploy/auto-deploy.sh` (log em `/var/tmp/draftclubs-deploy.log`). `docker-compose.override.yml` só existe na VM.

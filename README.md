# ERP GIA

Controle de frota: fichas de viagem, despesas, manutenção, veículos, motoristas e relatórios.

## Como funciona

- **App:** React + Vite, publicado na Vercel (`giafrotas.vercel.app`).
- **Servidor:** função `gia-api` no Supabase (`supabase/functions/gia-api`). O app só fala com ela; o banco não aceita acesso direto do navegador.
- **Banco:** uma linha por registro em `gia_records`, com histórico em `gia_record_history` e auditoria em `gia_audit`. Excluir só marca `deleted_at`.

## Rodar localmente

```bash
npm install
npm run dev
```

Com `VITE_DATA_MODE=demo` o app roda sem banco, com dados de exemplo salvos no navegador.

## Testes

```bash
npm test
npm run lint
```

## Publicar a função

```bash
npx supabase functions deploy gia-api --project-ref ghnhunsbdgbcchycxjsn
```

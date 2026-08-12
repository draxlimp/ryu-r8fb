# Deploy 100% Vercel

Não é necessário VPS, domínio de API separado ou `RYU_BACKEND_URL`.

## Passos

1. Faça push desta versão para o GitHub.
2. Na Vercel, importe/atualize o projeto.
3. Em **Settings > Environment Variables**, remova `RYU_BACKEND_URL` se ela existir.
4. Em **Deployments**, faça um novo **Redeploy** sem usar o cache antigo se a interface continuar servindo arquivos anteriores.
5. Abra o site e conecte pelo botão normal.

A API está em `api/[...path].ts` e usa Vercel Functions. O frontend envia o token somente durante a sessão atual do navegador; ele não é gravado em `localStorage`.

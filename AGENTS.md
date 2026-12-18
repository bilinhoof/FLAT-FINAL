# AGENTS.md — FLAT3D (regras para agentes de código, ex.: Codex)

Este repositório é a loja FLAT3D (impressão 3D, Estância/SE). A raiz do
repositório É a raiz do site: Cloudflare Pages publica automaticamente a
partir do GitHub. Branch `main` = produção (flat3d.com.br, www.flat3d.com.br
e flat3d.pages.dev). Branch `teste` = prévia (teste.flat3d.pages.dev).

## Fluxo obrigatório de publicação
1. NUNCA faça commit direto na `main`.
2. Faça toda alteração na branch `teste` (ou numa branch própria a partir dela
   e abra PR para `teste`).
3. Depois do push na `teste`, informe o link da prévia
   https://teste.flat3d.pages.dev e AGUARDE a aprovação explícita do dono
   (Bilinho) antes de qualquer merge para a `main`.
4. Só após a aprovação: merge `teste` → `main`. Isso publica em produção.

## Cache (obrigatório)
Ao alterar qualquer CSS/JS da loja, incremente a versão `?v=` nas URLs dos
arquivos alterados em `index.html` (styles.css, app.js, personalizados.js)
e nos imports de módulos alterados (shop-welcome.js, bag-store.js,
welcome-view.js), no MESMO commit. Sem isso o navegador dos clientes serve
arquivo velho e a mudança "não aparece".

## Segredos — nunca
- Nunca peça, receba, escreva ou commite: chave service_role do Supabase,
  token da Cloudflare, senhas ou qualquer credencial.
- `config.js` contém apenas a URL do Supabase e a chave pública
  (publishable/anon), que é pública por design. Não adicione nenhuma outra
  chave ao código.
- Variáveis e segredos de produção vivem só no painel da Cloudflare Pages.
  Se uma tarefa parecer exigir um segredo novo, pare e peça ao dono.

## Supabase
- Banco de dados: projeto `flat3d` (ref gpffybfvkhsyesjbgbug, sa-east-1).
- Acesso de agente deve ser somente leitura por padrão.
- Alteração de schema/dados: proponha a migração SQL em texto, aguarde a
  aprovação do dono e só então aplique. Nunca apague tabelas, colunas ou
  dados sem aprovação explícita nomeando o que será apagado.
- A prévia `teste` compartilha o banco de PRODUÇÃO. Nunca crie pedidos,
  cupons ou cadastros de teste a partir da prévia.
- Não crie pedido de teste válido em nenhum ambiente.

## Identidade e conteúdo
- A marca é exatamente **FLAT3D** (nunca "Qflat.3D"). Códigos de produto:
  **F3D-01 a F3D-14**.
- Cores: roxo principal `#4D19AE`, laranja `#F05226`, tinta `#1A0B3D`,
  texto secundário `#6B6585`. Fonte: Space Grotesk.
- Cabeçalho sempre no roxo original da marca. Área principal clara,
  Personalizados e rodapé escuros.
- Não adicione link para `/admin` na loja (o dono pediu para esconder).
- Pedidos são confirmados pelo WhatsApp (5579999990966); não mude esse fluxo
  sem aprovação.
- Textos voltados ao cliente em português (pt-BR).

## Arquitetura (resumo)
- Site estático + `_worker.js` (Cloudflare Pages Advanced Mode): rotas
  `/api/*`, admin, pedidos (`POST /api/orders`), conteúdo gerenciado.
- Catálogo vem do Supabase; `catalog.json` é a cópia de renderização rápida
  e `images/*.card.webp` são o fallback das fotos — mantenha os dois.
- Sacola persiste em localStorage (`flat3d:sacola:v1`, só código + qtd;
  nunca nome/telefone).
- Não há build: sem npm, sem framework. JS puro com fetch.

## Antes de entregar qualquer mudança
- Confira a prévia em desktop e mobile (largura ~390px).
- Confirme que o catálogo mostra os 14 produtos com foto e preço.
- Descreva o que mudou, o que foi verificado e o que não pôde ser verificado.

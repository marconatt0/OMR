# OMR

## mapa/ — mapa do RS com as regionais (clusters)

Clonado do repositório Religa (`inferiun/Chamados_CEEE_RGE`, pasta `projeto/`).

| Arquivo | Origem no Religa | O que faz |
|---|---|---|
| `mapa/regionais.py` | `projeto/regionais.py` (igual) | 8 regionais, cores, divisas, siglas, filtro, botões, CSS/JS |
| `mapa/relatorios.py` | trecho de `projeto/relatorios.py` | só o mapa: IBGE, coordenadas, `_mapa_svg`, busca, zoom, legenda, CSS e JS |
| `mapa/relatorios_ibge/` | igual | geometria e municípios do RS (IBGE) |
| `mapa/teste_mapa_regionais_religa.py` | `testes/teste_mapa_regionais.py` | teste original (depende do portal Religa; só referência) |
| `mapa/gerar_demo.py` | novo | gera `mapa_demo.html` para ver o mapa |

Os dados da empresa (`regionais_cidades.json`, `sites_coordenadas.json`) não estão no Religa; sem eles o mapa sai só com as cidades.
Para gerá-los a partir do KML do Google My Maps: `python3 -c "import regionais, relatorios; relatorios.importar_kml('KML'); regionais.importar_kml('KML')"` (dentro de `mapa/`).

## Site (Netlify)

- `site-src/`: cabeçalho igual ao do Religa e as abas **Home / Chamados** e **OMR** (mapa).
- `build_site.py`: monta `dist/` (site-src + mapa com os dados). Roda na máquina que tem os dados.
- Publicar: `python3 build_site.py` e depois `netlify deploy --prod --dir=dist` (ou arrastar a pasta `dist/` em app.netlify.com/drop).
- O `dist/` contém os dados dos sites: não vai para o GitHub (está no `.gitignore`). Proteja o endereço com senha no Netlify.

## Login (Microsoft Authenticator)

O site só abre com e-mail autorizado + senha + código de 6 dígitos (TOTP) do Microsoft Authenticator (serve também Google/Oracle).
Cada pessoa tem um papel: `admin`, `infra` ou `tecnico` (escolhido pelo administrador ao aprovar o pedido ou ao gerar o link em `/admin`; `/admin` também troca o papel depois). O papel vai no cookie (`r`) e aparece em `window.omrPapel`; o que cada papel libera ainda será definido.
Quem já tinha cadastro sem senha cria a senha no próximo login (`/senha`); o papel dele é `admin` se o e-mail estiver em `OMR_EMAILS`.
`netlify/edge-functions/proteger.mjs` barra tudo sem sessão; `netlify/functions/auth.mjs` cuida do cadastro e do login.

Variáveis no Netlify (Site configuration → Environment variables):

| Variável | Valor |
|---|---|
| `OMR_EMAILS` | e-mails separados por vírgula; `@empresa.com.br` libera o domínio inteiro |
| `OMR_SESSAO_SEGREDO` | texto aleatório com 24+ caracteres (assina o cookie e criptografa os segredos) |
| `OMR_ADMIN_TOKEN` | senha do administrador, para `/admin` |
| `OMR_SESSAO_HORAS` | opcional, duração do login (padrão 8) |

Pedido de acesso: a pessoa abre `/solicitar` (nome + e-mail @claro.com.br). O administrador recebe um e-mail com o link
`/aprovar`; ao aprovar (com o token), a pessoa recebe por e-mail o link de cadastro do celular. Variáveis extras:

| Variável | Valor |
|---|---|
| `OMR_ADMIN_EMAIL` | e-mail que recebe os pedidos |
| `OMR_DOMINIOS` | opcional, quem pode pedir (padrão `@claro.com.br`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | conta que envia os e-mails (Gmail: `smtp.gmail.com`, 465, senha de app) |

Cadastro direto (sem pedido): o administrador abre `/admin`, informa o e-mail e envia o link gerado; a pessoa escaneia o QR no
Authenticator (+ → Outra conta) e digita o primeiro código. Trocou de celular: `/admin` → Redefinir e novo link.
Publicar (precisa do `npm install` antes): `python3 build_site.py && netlify deploy --prod --dir=dist`.

## Aba MOS

A aba MOS (menu hambúrguer) usa a planilha `mapa/dados/Atualizacao_MOS.xlsx` (não vai para o GitHub). Para pegar a base atual do repositório MOS:
`curl -L https://raw.githubusercontent.com/marconatt0/MOS/main/data/Atualizacao_MOS.xlsx -o mapa/dados/Atualizacao_MOS.xlsx`.
As edições ficam salvas no navegador de cada pessoa; "Atualizar planilha" mescla um .xlsx novo por site.

## Papéis

| Papel | Vê | Edita |
|---|---|---|
| `tecnico` | Home / Chamados, OMR (mapa e relatórios) e cálculo de autonomia | não |
| `infra` | tudo, incluindo MOS | sim (MOS) |
| `admin` | tudo, mais Administração | sim, e tem o **modo ensaio** |

A planilha do MOS fica em `/privado/` e o servidor só entrega para `infra` e `admin`. O modo ensaio (menu hambúrguer, só admin) usa uma cópia
separada dos dados da aba MOS e mostra os chamados de teste na Home; o que se edita nele não chega aos dados normais.
Esconder abas na tela é só organização: o que é privado precisa ser barrado no servidor (`netlify/edge-functions/proteger.mjs`).

## Tema e zoom do mapa

- Botão sol/lua no cabeçalho alterna claro/escuro (guardado no navegador; por padrão segue o sistema). Vale também para as telas de login.
- Acessibilidade: link "Pular para o conteúdo", foco visível, `prefers-reduced-motion`, `theme-color` por tema e botões de 44 px em telas de toque.
- O mapa abre com o **zoom travado** (cadeado ao lado de +/−): a roda do mouse rola a página. Clique no cadeado para liberar zoom e arrastar; o botão RS e a pesquisa de site funcionam mesmo travado. O cursor é sempre uma seta sobre o mapa.

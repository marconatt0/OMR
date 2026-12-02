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

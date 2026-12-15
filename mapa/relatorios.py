"""
Mapa do RS com as regionais (clusters), clonado do Religa (Chamados_CEEE_RGE/projeto/relatorios.py).
Só as partes do mapa: ligação com o IBGE, coordenadas dos sites, _mapa_svg, busca, zoom, legenda, CSS e JS.
Sem os dados da empresa (regionais_cidades.json e sites_coordenadas.json) o mapa sai só com as cidades.
"""

import html
import json
import math
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

import regionais
import sites_dados

PASTA = Path(__file__).resolve().parent
IBGE = PASTA / "relatorios_ibge"
COORDENADAS = PASTA / "sites_coordenadas.json"

def _chave(texto):
    """Nome sem acento, maiúsculo e sem pontuação: 'Três Passos' e 'TRES PASSOS' ficam iguais."""
    texto = unicodedata.normalize("NFKD", str(texto or "")).encode("ascii", "ignore").decode()
    return " ".join("".join(c if c.isalnum() else " " for c in texto.upper()).split())


def regioes_ibge():
    """{cidade sem acento: {"cidade", "codigo", "micro", "meso"}}"""
    dados = json.loads((IBGE / "municipios_rs.json").read_text())
    return {_chave(m["nome"]): {"cidade": m["nome"], "codigo": str(m["id"]),
                                "micro": m["microrregiao"]["nome"],
                                "meso": m["microrregiao"]["mesorregiao"]["nome"]} for m in dados}


def _dentro(lon, lat, anel):
    dentro, j = False, len(anel) - 1
    for i in range(len(anel)):
        xi, yi = anel[i][:2]
        xj, yj = anel[j][:2]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            dentro = not dentro
        j = i
    return dentro


def cidade_do_ponto(lat, lon):
    """A cidade do IBGE onde cai o ponto, ou None se cair fora do RS."""
    geo = json.loads((IBGE / "mapa_rs.json").read_text())
    por_codigo = {v["codigo"]: v["cidade"] for v in regioes_ibge().values()}
    for f in geo["features"]:
        if any(_dentro(lon, lat, anel) for anel in _aneis(f["geometry"])):
            return por_codigo.get(f["properties"]["codarea"])
    return None


def importar_kml(caminho):
    """Lê o KML do Google My Maps e grava sites_coordenadas.json: {site: {lat, lon, cidade_ibge}}.
    Vale o código do site no nome do ponto (pasta MÓVEL) ou na coluna NOME CLARO (pasta EBT);
    os pontos sem código de site (setores, oficinas) ficam de fora. Devolve quantos sites gravou."""
    import xml.etree.ElementTree as ET
    k = "{http://www.opengis.net/kml/2.2}"
    # código do site: RS... e, na pasta EBT, também ERS0156/NRS0003 (estações da fixa: BGV VG, CAN DM...; 08/12/2026)
    codigo = re.compile(r"^(?:RS[A-Z0-9]{4,6}|[EN]RS\d{4})$")
    sites, nomes_ebt = {}, {}
    for pasta in ET.parse(caminho).getroot().iter(k + "Folder"):
        movel = "MÓVEL" in (pasta.findtext(k + "name") or "").upper()
        for ponto in pasta.findall(k + "Placemark"):
            coord = ponto.findtext(f".//{k}Point/{k}coordinates")
            if not coord:
                continue
            lon, lat = (float(v) for v in coord.strip().split(",")[:2])
            dados = {d.get("name"): (d.findtext(k + "value") or "") for d in ponto.iter(k + "Data")}
            pino = (ponto.findtext(k + "name") or "").strip().upper()
            if "EBT" in (pasta.findtext(k + "name") or "").upper() and not dados.get("NOME CLARO") and re.fullmatch(r"[A-Z]{3,4} [A-Z0-9]{1,5}", pino):
                # pino EBT sem NOME CLARO (CSL VS): o nome do pino, sem espaço, é a chave
                sites[pino.replace(" ", "")] = {"lat": lat, "lon": lon}
                nomes_ebt[pino.replace(" ", "")] = pino
                continue
            for nome in ((ponto.findtext(k + "name") or ""), dados.get("NOME CLARO", "")):
                nome = nome.strip().upper()
                if re.match(r"^RSRS[A-Z0-9]{4,6}$", nome):      # erro de digitação visto no mapa: RSRSSLL02
                    nome = nome[2:]
                if codigo.match(nome) and (movel or nome not in sites):
                    sites[nome] = {"lat": lat, "lon": lon}
                pino = (ponto.findtext(k + "name") or "").strip().upper()
                if codigo.match(nome) and pino != nome and not movel:     # pasta EBT: o nome do pino (ALG GM) é o nome do site
                    nomes_ebt[nome] = pino
    for nome, dados in sites.items():
        dados["cidade_ibge"] = cidade_do_ponto(dados["lat"], dados["lon"])
        if nome in nomes_ebt:
            dados["nome_ebt"] = nomes_ebt[nome]
    COORDENADAS.write_text(json.dumps(sites, ensure_ascii=False, indent=1))
    COORDENADAS.chmod(0o600)
    return len(sites)


def coordenadas():
    try:
        return json.loads(COORDENADAS.read_text())
    except Exception:
        return {}


def movel(site):
    """Site móvel (COW no nome, pedido de 24/11/2026): o endereço do mapa do Google não vale, vale a cidade da planilha."""
    return "COW" in str(site or "").upper()


def nome_ebt(nome):
    """Nome do site EBT no padrão XXX-XX: 'ALG GM' -> 'ALG-GM', 'CZA JV1' -> 'CZA-JV1'; sem espaço, 'BGVDTC' -> 'BGV-DTC'.
    Código RS... (RSCOW07) e nomes de outro formato ficam como são."""
    n = str(nome or "").strip().upper()
    if re.fullmatch(r"[A-Z0-9]{2,4}[ -][A-Z0-9]{1,5}", n):
        return n.replace(" ", "-")
    if re.fullmatch(r"[A-Z]{3}[A-Z0-9]{2,5}", n) and not n.startswith("RS"):
        return n[:3] + "-" + n[3:]
    return n


_centros = {}


def centro_cidade(codigo):
    """(lat, lon) do meio da cidade do IBGE (o mesmo ponto do nome da cidade no mapa), ou None."""
    if not _centros:
        for f in json.loads((IBGE / "mapa_rs.json").read_text())["features"]:
            maior = max(_aneis(f["geometry"]), key=len)
            _centros[f["properties"]["codarea"]] = (sum(p[1] for p in maior) / len(maior), sum(p[0] for p in maior) / len(maior))
    return _centros.get(codigo)


def ponto_do_site(site, codigo=None):
    """{lat, lon} do pino do site: o do mapa do Google; para o site móvel, o meio da cidade (codigo IBGE) ou None."""
    if movel(site):
        centro = centro_cidade(codigo) if codigo else None
        return {"lat": centro[0], "lon": centro[1]} if centro else None
    return coordenadas().get(str(site or "").upper())



GRANDE_POA = (-51.40, -30.22, -50.92, -29.62)


def _mapa_svg(contagem_cidade, ibge_por_codigo, largura=640, chamados=(), com_queda=None, recorte=None, amarelos=None,
              especiais=None, cidade_movel=None):
    """Mapa do RS por cidade, em SVG. contagem_cidade: {codigo IBGE: quantidade}.
    Cada site dos chamados que tem coordenada ganha um pin vermelho (maior quando caiu em mais de um dia).
    Com com_queda (os sites com registro no período), os demais sites de sites_coordenadas.json saem verdes.
    O tamanho dos pins e dos nomes das cidades fica em data-px (pixels na tela): o script da página mantém
    esse tamanho no zoom. recorte: (lon_min, lat_min, lon_max, lat_max) mostra só aquela região.
    amarelos: {site: dica} dos sites em manutenção (pin amarelo, menos os que já estão vermelhos).
    especiais: {site: (classe da cor, dica)} - pins com a cor de cada etapa (usado pelo Monitoramento).
    cidade_movel: {site: codigo IBGE} - onde fica o pino do site móvel (COW), que não usa o endereço do Google,
    e do site sem pino no mapa (Monitoramento, 25/11/2026): os dois vão para o meio da cidade.
    Todo pin leva data-site, para a página saber em qual site clicaram, e data-reg (a regional), para o filtro."""
    geo = json.loads((IBGE / "mapa_rs.json").read_text())
    pontos = [p for f in geo["features"] for anel in _aneis(f["geometry"]) for p in anel]
    lon0, lon1 = min(p[0] for p in pontos), max(p[0] for p in pontos)
    lat0, lat1 = min(p[1] for p in pontos), max(p[1] for p in pontos)
    fx = math.cos(math.radians((lat0 + lat1) / 2))
    escala = largura / ((lon1 - lon0) * fx)
    altura = (lat1 - lat0) * escala

    def xy(lon, lat):
        return (lon - lon0) * fx * escala, (lat1 - lat) * escala

    maximo = max(contagem_cidade.values(), default=1)
    faixas = ["--seq-1", "--seq-2", "--seq-3", "--seq-4"]
    reg = regionais.dados()
    sd = sites_dados.dados()
    cidades, nomes, verdes, vermelhos, manut = [], [], [], [], []
    for f in geo["features"]:
        cod = f["properties"]["codarea"]
        aneis = _aneis(f["geometry"])
        d = " ".join("M" + " L".join("%.1f,%.1f" % xy(x, y) for x, y in anel) + "Z" for anel in aneis)
        n = contagem_cidade.get(cod, 0)
        cor = f"var({faixas[min(3, int(3 * (n - 1) / max(1, maximo - 1) + 0.5))]})" if n else "var(--vazio)"
        info = ibge_por_codigo.get(cod, {})
        sigla = reg["cidades"].get(cod) if reg else None
        dica = (f"{info.get('cidade', '')} · {info.get('micro', '')}"
                + (f" · Regional {regionais.nome(sigla)} ({sigla})" if sigla else "")
                + f" · {n} {'chamado' if n == 1 else 'chamados'}")
        classe = f' class="reg-{sigla}"' if sigla else ""
        cidades.append(f'<path d="{d}" fill="{cor}"{classe} data-dica="{html.escape(dica)}"/>')
        maior = max(aneis, key=len)
        cx, cy = xy(sum(p[0] for p in maior) / len(maior), sum(p[1] for p in maior) / len(maior))
        nomes.append(f'<text x="{cx:.1f}" y="{cy:.1f}" data-px="10">{html.escape(info.get("cidade", ""))}</text>')

    por_site = defaultdict(list)
    for r in chamados:
        if r.get("lat") is not None:
            por_site[r["site"]].append(r)
    if com_queda is not None:
        for site, ponto in sorted(coordenadas().items()):
            if site in com_queda:
                continue
            nome = nome_ebt(ponto.get("nome_ebt"))
            quem = f"{nome} ({site})" if nome else site
            extra = (" · " + sites_dados.resumo(sd[site])) if site in sd else ""
            if movel(site):         # site móvel (COW, carrinho): fora do mapa, fica na lista do canto (lista_moveis)
                continue
            x, y = xy(ponto["lon"], ponto["lat"])
            dica = f'{quem} · {ponto.get("cidade_ibge") or "fora do RS"} · sem registro de queda no período{extra}'
            verdes.append(f'<circle class="pin verde" cx="{x:.1f}" cy="{y:.1f}" r="2.3" data-px="4" data-site="{html.escape(site)}" '
                          f'data-nome="{html.escape(nome)}" data-reg="{regionais.do_site(site)}" '
                          f'data-dica="{html.escape(dica)}"/>')
    for chave, d in sorted(sd.items()):        # site sem pino no Google (central, hub, móvel): meio da cidade, em azul
        if chave.startswith("~") and d.get("lat") is not None and com_queda is not None and not d.get("cow"):
            x, y = xy(d["lon"], d["lat"])
            sigla = reg["cidades"].get(d.get("ibge")) if reg else ""
            nome = d.get("nome_aprox", chave[1:])
            dica = f'{nome} · sem pino no Google (posição no centro da cidade) · {sites_dados.resumo(d)}'
            verdes.append(f'<circle class="pin aprox" cx="{x:.1f}" cy="{y:.1f}" r="3.4" data-px="7" data-site="{html.escape(chave)}" '
                          f'data-nome="{html.escape(nome)}" data-reg="{sigla or ""}" data-dica="{html.escape(dica)}"/>')
    pontos = coordenadas()
    for site, dica in sorted((amarelos or {}).items()):
        if site in {s.upper() for s in por_site} or site not in pontos:
            continue
        x, y = xy(pontos[site]["lon"], pontos[site]["lat"])
        manut.append(f'<circle class="pin amarelo" cx="{x:.1f}" cy="{y:.1f}" r="5.3" data-px="9" data-site="{html.escape(site)}" data-reg="{regionais.do_site(site)}" '
                     f'data-dica="{html.escape(dica)}"/>')
    for site, (classe, dica) in sorted((especiais or {}).items()):
        codigo = (cidade_movel or {}).get(site)
        ponto = ponto_do_site(site, codigo)
        if not ponto and codigo:            # site sem pino no mapa: o meio da cidade
            centro = centro_cidade(codigo)
            ponto = {"lat": centro[0], "lon": centro[1]} if centro else None
        if not ponto:
            continue
        x, y = xy(ponto["lon"], ponto["lat"])
        manut.append(f'<circle class="pin {classe}" cx="{x:.1f}" cy="{y:.1f}" r="6.5" data-px="11" data-site="{html.escape(site)}" '
                     f'data-reg="{(regionais.do_chamado({"site": site, "codigo": codigo}) or "") if codigo else regionais.do_site(site)}" '
                     f'data-dica="{html.escape(dica)}"/>')
    for site, lista in sorted(por_site.items(), key=lambda s: len(s[1])):
        r = lista[-1]
        x, y = xy(r["lon"], r["lat"])
        datas = ", ".join(f'{c["data"]:%d/%m/%Y}' for c in lista[:6]) + (" …" if len(lista) > 6 else "")
        dica = f'{site} · {r["cidade"]} · {len(lista)} {"chamado" if len(lista) == 1 else "chamados"} ({datas}) · {r["resultado"]}'
        px = min(16, 8 + 1.6 * (len(lista) - 1))
        vermelhos.append(f'<circle class="pin" cx="{x:.1f}" cy="{y:.1f}" r="{px / 1.7:.1f}" data-px="{px:.1f}" data-site="{html.escape(site)}" '
                         f'data-reg="{regionais.do_chamado(r) or ""}" '
                         f'data-dica="{html.escape(dica)}"/>')

    caixa = f"0 0 {largura} {altura:.0f}"
    if recorte:
        (xa, ya), (xb, yb) = xy(recorte[0], recorte[3]), xy(recorte[2], recorte[1])
        caixa = f"{xa:.1f} {ya:.1f} {xb - xa:.1f} {yb - ya:.1f}"
    return (f'<svg class="mapa" viewBox="{caixa}" data-inteiro="0 0 {largura} {altura:.0f}" role="img" '
            f'aria-label="Mapa do RS com a quantidade de chamados por cidade">'
            f'<g class="cidades">{"".join(cidades)}</g>{regionais.divisas(xy)}<g class="verdes">{"".join(verdes)}</g>'
            f'<g class="amarelos">{"".join(manut)}</g><g class="vermelhos">{"".join(vermelhos)}</g><g class="nomes">{"".join(nomes)}</g>{regionais.siglas(xy)}</svg>')


def lista_moveis():
    """Sites móveis (COW, carrinho) das planilhas: não viram pino (o lugar muda), ficam numa lista recolhida no canto
    do mapa (pedido de 08/12/2026). Clicar abre a mesma ficha dos pinos; os filtros de equipamento/autonomia também valem aqui."""
    sd = sites_dados.dados()
    cows = sorted(k for k, d in sd.items() if d.get("cow"))
    if not cows:
        return ""
    itens = "".join(
        f'<li><button type="button" data-site="{html.escape(k)}" data-dica="{html.escape(" · ".join(filter(None, (k, sd[k].get("cidade"), sites_dados.resumo(sd[k])))))}">'
        f'{html.escape(k)}<span>{html.escape(sd[k].get("cidade") or "")}</span></button></li>' for k in cows)
    return (f'<details class="moveis"><summary>Sites móveis (COW) <b>{len(cows)}</b></summary>'
            f'<p>Carrinhos: ficam fora do mapa. Clique para ver a ficha.</p><ul>{itens}</ul></details>')


def busca_site(id_):
    """Campo "Pesquisar site" acima do mapa (pedido de 24/11/2026): leva o mapa até o pino e o destaca.
    A lista de sugestões é montada pelo script com os pinos que o mapa tem."""
    return (f'<form class="busca-site" role="search"><label for="{id_}">Pesquisar site</label>'
            f'<span class="busca-linha"><input type="search" id="{id_}" list="{id_}-lista" placeholder="Ex.: RSPNO13 ou PNO13" '
            f'autocomplete="off" spellcheck="false"><button type="submit" class="botao">Pesquisar</button></span>'
            f'<datalist id="{id_}-lista"></datalist><span class="busca-aviso" aria-live="polite"></span></form>')


ICONE_TRAVADO = ('<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" fill="currentColor"/>'
                 '<path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg>')
ZOOM_BOTOES = ('<div class="zoom"><button type="button" data-zoom="trava" aria-pressed="true" title="Zoom travado: clique para liberar"></button>'
               '<button type="button" data-zoom="mais" title="Aproximar">+</button>'
               '<button type="button" data-zoom="menos" title="Afastar">−</button>'
               '<button type="button" data-zoom="inteiro" title="Ver o RS inteiro">RS</button>'
               '<button type="button" class="info grande" aria-label="Como usar o mapa" data-dica="Rodinha do mouse (ou dois dedos '
               'no celular) aproxima e afasta, mas só com o zoom liberado: o cadeado começa travado e deixa a página rolar sem mexer no mapa. '
               'Liberado, arraste para andar e dê clique duplo para ampliar um ponto. De perto, aparecem os nomes das cidades. '
               'O botão RS volta para o estado inteiro.">?</button></div>')


def _mil(n):
    return f"{n:,}".replace(",", ".")


def legenda_mapa(pins, verdes, escala):
    """Legenda curta do mapa: pins [(classe, rótulo, quantidade, dica)], verdes (rótulo, quantidade, dica) com a
    caixinha que esconde os verdes, e a escala de cor das cidades. As explicações ficam no botão "i"."""
    def info(dica):
        return f'<button type="button" class="info" aria-label="Mais informações" data-dica="{html.escape(dica)}">i</button>' if dica else ""
    chips = "".join(f'<span class="chip"><i class="pin-leg {c}"></i>{rotulo} <b>{_mil(n)}</b>{info(dica)}</span>'
                    for c, rotulo, n, dica in pins)
    rotulo, n, dica = verdes
    chips += (f'<span class="chip"><label class="ver-verdes"><input type="checkbox" checked aria-label="Mostrar {rotulo.lower()}">'
              f'<i class="pin-leg verde"></i>{rotulo} <b>{_mil(n)}</b></label>{info(dica)}</span>')
    faixa = "".join(f'<i style="background:var({v})"></i>' for v in ("--vazio", "--seq-1", "--seq-2", "--seq-3", "--seq-4"))
    return (f'<div class="legenda-mapa">{chips}{regionais.legenda()}<span class="escala" data-dica="Quanto mais escuro, mais registros na cidade.">'
            f'{escala}<span class="faixa">{faixa}</span></span></div>')


def _com_local(chamados):
    sites = {r["site"]: r for r in chamados}
    com = sum(1 for r in sites.values() if r.get("lat") is not None)
    return f"{com} de {len(sites)} com localização"


def _aneis(geom):
    if geom["type"] == "Polygon":
        return geom["coordinates"]
    return [anel for poligono in geom["coordinates"] for anel in poligono]



FICHA_HTML = '<aside id="ficha" hidden aria-live="polite"></aside><script type="application/json" id="fichas-sites">%s</script>'

FICHA_JS = """
(() => {
  const dados = document.getElementById("fichas-sites"), painel = document.getElementById("ficha");
  if (!dados || !painel) return;
  const D = JSON.parse(dados.textContent);
  const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const linhas = (o, campos) => campos.filter(([k]) => o[k]).map(([k, r]) => `<dt>${r}</dt><dd>${esc(o[k])}</dd>`).join("");
  const bloco = (titulo, itens) => itens.length ? `<h4>${titulo}</h4>${itens.join("")}` : "";
  function ficha(site, d) {
    const nome = d.nome_aprox || d.nome || site;
    return `<button type="button" class="fechar" aria-label="Fechar">×</button><h3>${esc(nome)}</h3>`
      + (d.nome && d.nome.replace(/-/g, "") !== site ? `<p class="aviso">Código: ${esc(site)}</p>` : "")
      + (d.nome_aprox ? '<p class="aviso">Sem pino no Google: posição no centro da cidade.</p>' : "")
      + (d.cow ? `<p class="aviso">Site móvel (COW)${d.cidade ? " · " + esc(d.cidade) : ""}: fora do mapa.</p>` : "")
      + bloco("Site", d.info ? [`<dl>${linhas(d.info, [["tecnologia","Tecnologia"],["estrutura","Estrutura"],["gpon","GPON"],["monosite","Monosite"],["tipo","Tipo"]])}</dl>`] : [])
      + bloco("Baterias", d.baterias.map(b => `<dl>${linhas(b, [["unidade","Unidade"],["autonomia","Autonomia"],["fabricante","Fabricante"],["modelo","Modelo"],["ah","Capacidade (Ah)"],["tensao","Tensão"],["bancos","Bancos"],["fabricacao","Fabricação"],["idade","Idade (anos)"],["consumo","Consumo (A)"],["autonomia_real","Autonomia real"],["gmg","Possui GMG"]])}</dl>`))
      + bloco("FCC (retificador)", (d.fccs || []).map(f => `<dl>${linhas(f, [["unidade","Unidade"],["marca","Marca/modelo"],["capacidade","Capacidade (A)"],["tensao_cc","Tensão CC (V)"],["status","Status"],["auto_teste","Auto teste"]])}</dl>`))
      + bloco("Gerador", d.geradores.map(g => `<dl>${linhas(g, [["unidade","Unidade"],["kva","Potência (kVA)"],["marca","Marca"],["motor","Motor"],["tanque","Tanque (L)"],["consumo","Consumo (L/h)"],["autonomia","Autonomia"],["fabricacao","Fabricação"],["idade","Idade (anos)"],["prev_semestral","Prev. semestral"],["prev_anual","Prev. anual"],["proxima","Próxima prev."]])}</dl>`))
      + bloco("UPS", d.ups.map(u => `<dl>${linhas(u, [["unidade","Unidade"],["fabricante","Fabricante"],["modelo","Modelo"],["kva","Capacidade (kVA)"],["redundancia","Redundância"],["instalacao","Instalação"],["status","Status"],["obs","Observação"]])}</dl>`))
      + bloco(`Ar-condicionado (${d.ar.length})`, d.ar.map(a => `<dl>${linhas(a, [["tipo","Tipo"],["fabricante","Fabricante"],["potencia","Potência"],["status","Status"],["local","Local"],["controlador","Controlador"],["controlador_modelo","Modelo controlador"],["operacional","Operacional"]])}</dl>`));
  }
  // o mapa captura o mouse (arrastar/zoom), então o clique chega no svg e não no pino: acha o pino pelo ponto do clique
  let inicio = null;
  document.addEventListener("pointerdown", e => { inicio = [e.clientX, e.clientY]; }, true);
  document.addEventListener("click", e => {
    if (e.target.closest(".fechar")) { painel.hidden = true; return; }
    if (e.target.closest("#ficha")) return;
    const movel = e.target.closest(".moveis [data-site]");      // lista dos sites móveis (COW) no canto do mapa
    if (movel) { painel.innerHTML = ficha(movel.dataset.site, D[movel.dataset.site]); painel.hidden = false; return; }
    if (inicio && Math.hypot(e.clientX - inicio[0], e.clientY - inicio[1]) > 5) return;   // foi arrastar o mapa
    const pino = document.elementsFromPoint(e.clientX, e.clientY).find(el => el.matches && el.matches("svg.mapa .pin"))
      || e.target.closest("svg.mapa .pin");
    if (!pino) return;
    const d = D[pino.dataset.site];
    if (!d) { painel.hidden = true; return; }
    painel.innerHTML = ficha(pino.dataset.site, d); painel.hidden = false;
  });
})();
"""

def filtro_equip():
    """Filtros ao lado do mapa: equipamentos (marcados = o site tem todos) e, fechado, a autonomia do site."""
    caixa = lambda atr, v, r: f'<label><input type="checkbox" data-{atr}="{v}"><span>{r}</span></label>'
    equip = "".join(caixa("eq", v, r) for v, r in (("gmg", "GMG"), ("bat", "Bateria"), ("arcon", "Arcon (ar-condicionado)"), ("ups", "UPS"), ("gpon", "GPON"), ("mono", "Monosite")))
    aut = "".join(caixa("aut", v, r) for v, r in (("sem", "Sem autonomia"), ("lt1", "&lt; 1h"), ("1-2", "Entre 1 e 2h"), ("2-3", "Entre 2 e 3h"),
                                                  ("3-4", "Entre 3 e 4h"), ("4-5", "Entre 4 e 5h"), ("5-6", "Entre 5 e 6h"), ("6-7", "Entre 6 e 7h"), ("7-8", "Entre 7 e 8h"), ("gt8", "&gt; 8h")))
    return ('<fieldset class="filtro-eq"><legend>Sites que têm</legend>' + equip +
            '<p class="filtro-nota" id="filtro-cont"></p></fieldset>'
            '<details class="filtro-eq filtro-aut"><summary>Autonomia do site</summary>' + aut + "</details>")


def relatorio_html():
    """Container de relatórios sob o mapa (autonomia dos sites por regional e por cidade). Lê o mesmo JSON das fichas."""
    nomes = json.dumps({s: n for s, (n, _) in regionais.REGIONAIS.items()}, ensure_ascii=False)
    return ('<section class="cartao relatorio" id="relatorio"><h2>Relatórios · Autonomia dos sites</h2>'
            '<p class="nota">Valem para todos os sites com bateria informada (os móveis/COW ficam de fora) e não mudam com os filtros do mapa. '
            'A faixa de cada site é a pior entre as baterias dele.</p>'
            '<div id="rel-corpo"></div>'
            f'<script type="application/json" id="regionais-nomes">{nomes}</script></section>')


RELATORIO_JS = """
(() => {
  const corpo = document.getElementById("rel-corpo"), fonte = document.getElementById("fichas-sites");
  if (!corpo || !fonte) return;
  const D = JSON.parse(fonte.textContent), REG = JSON.parse(document.getElementById("regionais-nomes").textContent);
  const F = [["sem", "Sem autonomia", "#7A1510"], ["lt1", "< 1h", "#B51F14"], ["1-2", "1 a 2h", "#E0541B"], ["2-3", "2 a 3h", "#E0A100"],
             ["3-4", "3 a 4h", "#A8B93A"], ["4-5", "4 a 5h", "#7DB544"], ["5-6", "5 a 6h", "#52A64B"], ["6-7", "6 a 7h", "#34964F"],
             ["7-8", "7 a 8h", "#1F8050"], ["gt8", "> 8h", "#14603A"]];
  const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
  const todos = Object.entries(D).filter(([, d]) => !d.cow);
  const sites = todos.filter(([, d]) => d.aut).map(([k, d]) => ({
    nome: d.nome_aprox || d.nome || k, cid: d.cidade || "(sem cidade)", reg: d.reg || "", aut: d.aut,
    gmg: d.geradores.length > 0 || d.baterias.some(b => b.gmg === "SIM"),
    idade: Math.max(-1, ...d.baterias.map(b => (b.idade === null || b.idade === undefined || isNaN(+b.idade)) ? -1 : +b.idade))}));
  const contar = lista => { const c = Object.fromEntries(F.map(([k]) => [k, 0])); lista.forEach(s => c[s.aut]++); return c; };
  const abaixo = (c, n) => F.slice(0, n).reduce((a, [k]) => a + c[k], 0);          // n faixas piores: 2 = <1h, 3 = <2h, 5 = <4h
  const barra = (c, total) => `<span class="rel-barra" role="img" aria-label="${F.map(([k, r]) => r + ": " + c[k]).join(", ")}">`
    + F.filter(([k]) => c[k]).map(([k, r, cor]) => `<i style="flex:${c[k]};background:${cor}" title="${r}: ${c[k]} (${pct(c[k], total)}%)"></i>`).join("") + "</span>";
  const legenda = `<div class="rel-leg">${F.map(([, r, cor]) => `<span><i style="background:${cor}"></i>${r}</span>`).join("")}</div>`;
  const bloco = (n, titulo, dica, html) => `<div class="rel-bloco"><h3>${titulo}</h3><p class="nota">${dica}</p>${html}</div>`;
  const tile = (v, r, s) => `<div class="rel-tile"><b>${v}</b><span>${r}</span><small>${s}</small></div>`;

  // resumo
  const tot = contar(sites), n = sites.length, sem = todos.length - n;
  let html = `<div class="rel-tiles">${tile(n.toLocaleString("pt-BR"), "sites com bateria informada", sem + " sem informação de bateria")}`
    + tile(tot.sem, "sem autonomia", pct(tot.sem, n) + "% dos sites") + tile(abaixo(tot, 3), "com menos de 2h", pct(abaixo(tot, 3), n) + "% dos sites")
    + tile(abaixo(tot, 5), "com menos de 4h", pct(abaixo(tot, 5), n) + "% dos sites") + tile(tot.gt8, "com mais de 8h", pct(tot.gt8, n) + "% dos sites") + "</div>" + legenda;

  // 1: por regional
  const porReg = Object.keys(REG).map(s => { const l = sites.filter(x => x.reg === s); return [s, l.length, contar(l)]; })
    .filter(r => r[1]).sort((a, b) => pct(abaixo(b[2], 5), b[1]) - pct(abaixo(a[2], 5), a[1]));
  const barras = porReg.map(([s, q, c]) => `<div class="rel-linha"><span class="rel-rot" title="${esc(REG[s])}"><b>${s}</b> ${esc(REG[s])} <small>(${q})</small></span>${barra(c, q)}<span class="rel-num">${pct(abaixo(c, 5), q)}% &lt; 4h</span></div>`).join("");
  const colA = bloco(1, "Por regional", "Cada barra é 100% dos sites da regional, da pior faixa (vermelho) para a melhor (verde). Ordenado pela parte abaixo de 4h.", barras);

  // 2: cidades mais críticas (menos de 2h)
  const cidades = {};
  sites.forEach(s => (cidades[s.cid] ||= []).push(s));
  const crit = Object.entries(cidades).map(([c, l]) => [c, l, contar(l)]).filter(r => abaixo(r[2], 3))
    .sort((a, b) => abaixo(b[2], 3) - abaixo(a[2], 3) || pct(abaixo(b[2], 3), b[1].length) - pct(abaixo(a[2], 3), a[1].length)).slice(0, 15);
  const colB = bloco(2, "Cidades mais críticas", "As 15 cidades com mais sites abaixo de 2h (inclui sem autonomia). Mostra quantos sites são e a parte da cidade que isso representa.",
    crit.map(([c, l, k]) => `<div class="rel-linha"><span class="rel-rot"><b>${esc(c)}</b> <small>${l[0].reg} · ${l.length} sites</small></span>${barra(k, l.length)}<span class="rel-num">${abaixo(k, 3)} (${pct(abaixo(k, 3), l.length)}%)</span></div>`).join(""));

  // 3: tabela por cidade (ordenável e com busca)
  const linhas = Object.entries(cidades).map(([c, l]) => { const k = contar(l); return {c, reg: l[0].reg, q: l.length, ...k, p4: pct(abaixo(k, 5), l.length)}; });
  const colunas = [["c", "Cidade"], ["reg", "Reg."], ["q", "Sites"], ...F.map(([k, r]) => [k, r]), ["p4", "% < 4h"]];
  let ordem = ["p4", -1], busca = "", regSel = "";
  const tabela = `<div class="rel-filtros"><input type="search" id="rel-busca" placeholder="Filtrar cidade" aria-label="Filtrar cidade"><select id="rel-reg" aria-label="Regional"><option value="">Todas as regionais</option>${Object.keys(REG).map(s => `<option>${s}</option>`).join("")}</select><span class="nota" id="rel-cont"></span></div>`
    + `<div class="rel-rolar"><table class="rel-tab"><thead><tr>${colunas.map(([k, r]) => `<th><button type="button" data-ord="${k}">${r}</button></th>`).join("")}</tr></thead><tbody id="rel-tbody"></tbody></table></div>`;
  const colC = bloco(3, "Tabela por cidade", "Todas as cidades, com busca e filtro de regional. Clique no título de uma coluna para ordenar.", tabela);

  // 4: críticos sem gerador
  const semGmg = sites.filter(s => ["sem", "lt1", "1-2"].includes(s.aut) && !s.gmg)
    .sort((a, b) => F.findIndex(f => f[0] === a.aut) - F.findIndex(f => f[0] === b.aut) || b.idade - a.idade);
  const rot = k => F.find(f => f[0] === k);
  const colD = bloco(4, "Prioridade: menos de 2h e sem gerador", `${semGmg.length} sites com menos de 2h de autonomia e sem GMG, do pior para o melhor (e da bateria mais velha). Clique no nome para ir ao pino no mapa.`,
    `<div class="rel-rolar rel-alto"><table class="rel-tab"><thead><tr><th>Site</th><th>Cidade</th><th>Reg.</th><th>Autonomia</th><th>Bateria</th></tr></thead><tbody>`
    + semGmg.slice(0, 60).map(s => `<tr><td><a href="#" data-ir-mapa="${esc(s.nome)}">${esc(s.nome)}</a></td><td>${esc(s.cid)}</td><td>${s.reg}</td><td><i class="rel-pt" style="background:${rot(s.aut)[2]}"></i>${rot(s.aut)[1]}</td><td>${s.idade < 0 ? "?" : s.idade + " anos"}</td></tr>`).join("")
    + `</tbody></table></div>` + (semGmg.length > 60 ? `<p class="nota">Mostrando 60 de ${semGmg.length}.</p>` : ""));

  const calor = porReg.map(([s, q, c]) => ({s, q, c, p4: pct(abaixo(c, 5), q)}));
  // 5: mapa de calor no próprio mapa: botão "Calor de autonomia" pinta cada cidade pela parte dos sites abaixo de 4h
  const PARADAS = [[0, [251, 243, 213]], [.25, [240, 178, 80]], [.5, [224, 84, 27]], [.75, [181, 31, 20]], [1, [122, 21, 16]]];
  const corCalor = v => {                                      // 0% = claro ... 60% ou mais = vinho
    const t = Math.min(1, v / 0.6); let i = 1; while (i < PARADAS.length - 1 && t > PARADAS[i][0]) i++;
    const [t0, c0] = PARADAS[i - 1], [t1, c1] = PARADAS[i], u = (t - t0) / (t1 - t0);
    return "rgb(" + c0.map((x, j) => Math.round(x + (c1[j] - x) * u)).join(",") + ")";
  };
  const calorCidade = Object.fromEntries(Object.entries(cidades).map(([c, l]) => { const q = abaixo(contar(l), 5); return [c, {q: l.length, n: q, v: q / l.length}]; }));
  const grupoChao = document.querySelector(".chao-botoes");
  if (grupoChao) {
    const cartao = grupoChao.closest(".cartao"), chave = "religa_chao_" + location.pathname;
    const botao = document.createElement("button");
    botao.type = "button"; botao.dataset.chao = "calor"; botao.setAttribute("aria-pressed", "false"); botao.textContent = "Calor de autonomia";
    grupoChao.appendChild(botao);
    const leg = document.createElement("div");
    leg.className = "calor-leg";
    leg.innerHTML = `<span>0%</span><i style="background:linear-gradient(90deg,${[0, .15, .3, .45, .6].map(v => corCalor(v)).join(",")})"></i><span>60% ou mais dos sites da cidade com menos de 4h · cinza = sem site com bateria</span>`;
    grupoChao.after(leg);
    const caminhos = [...cartao.querySelectorAll(".cidades path")];
    const calorLigado = on => {
      cartao.classList.toggle("chao-calor", on);
      caminhos.forEach(p => {
        if (p.dataset.dica0 === undefined) p.dataset.dica0 = p.dataset.dica;
        const c = calorCidade[p.dataset.dica0.split(" · ")[0]];
        p.style.fill = on ? (c ? corCalor(c.v) : "#E4E3DD") : "";
        p.dataset.dica = on && c ? p.dataset.dica0.replace(/ · \\d+ chamados?/, "") + ` · ${c.n} de ${c.q} sites com menos de 4h (${pct(c.n, c.q)}%)` : p.dataset.dica0;
      });
    };
    grupoChao.addEventListener("click", e => { const b = e.target.closest("[data-chao]"); if (b) calorLigado(b.dataset.chao === "calor"); });
    let salvo = null; try { salvo = localStorage.getItem(chave); } catch (e) {}
    if (salvo === "calor") { grupoChao.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b === botao))); calorLigado(true); }
  }

  corpo.innerHTML = `<div class="rel-acoes"><button type="button" id="rel-baixar">Baixar gráficos (PNG)</button></div>` + html + `<div class="rel-grade">${colA}${colB}</div>${colC}${colD}`;

  // baixar: monta um SVG com os 3 gráficos (regional, mapa de calor, cidades críticas) e converte em PNG
  document.getElementById("rel-baixar").addEventListener("click", () => {
    const W = 1100, L = 250, BW = 600, fonte = 'font-family="Arial,Helvetica,sans-serif"';
    let y = 20, o = "";
    const txt = (x, yy, t, tam = 13, extra = "") => `<text x="${x}" y="${yy}" font-size="${tam}" ${fonte} ${extra.includes("fill=") ? "" : 'fill="#222"'} ${extra}>${esc(t)}</text>`;
    const barraSvg = (c, tot, yy) => { let x = L, r = ""; F.forEach(([k, , cor]) => { const w = tot ? BW * c[k] / tot : 0; if (w) { r += `<rect x="${x.toFixed(1)}" y="${yy}" width="${w.toFixed(1)}" height="18" fill="${cor}"/>`; x += w; } }); return r; };
    o += txt(20, y += 8, "OMR · Autonomia dos sites", 20, 'font-weight="bold"');
    o += txt(20, y += 20, `${n} sites com bateria informada · ${new Date().toLocaleDateString("pt-BR")}`, 12, 'fill="#666"');
    // legenda
    y += 22; F.forEach(([, r, cor], i) => { o += `<rect x="${20 + i * 105}" y="${y - 10}" width="12" height="12" fill="${cor}"/>` + txt(36 + i * 105, y, r, 11); });
    // 1 por regional
    y += 34; o += txt(20, y, "Por regional (% dos sites em cada faixa)", 15, 'font-weight="bold"');
    porReg.forEach(([s, q, c]) => { y += 28; o += txt(20, y - 4, `${s} ${REG[s]} (${q})`, 12) + barraSvg(c, q, y - 16) + txt(L + BW + 10, y - 3, pct(abaixo(c, 5), q) + "% < 4h", 12); });
    // 2 mapa de calor: o mesmo mapa da página, pintado por cidade, com o ranking das regionais ao lado
    y += 38; o += txt(20, y, "Mapa de calor da autonomia (% dos sites da cidade com menos de 4h)", 15, 'font-weight="bold"');
    const svgMapa = document.querySelector("svg.mapa");
    if (svgMapa) {
      const [, , vw, vh] = (svgMapa.dataset.inteiro || "0 0 900 881").split(" ").map(Number), mw = 520, mh = Math.round(mw * vh / vw);
      let m = "";
      svgMapa.querySelectorAll(".cidades path").forEach(p => {
        const c = calorCidade[(p.dataset.dica0 ?? p.dataset.dica).split(" · ")[0]];
        m += `<path d="${p.getAttribute("d")}" fill="${c ? corCalor(c.v) : "#E4E3DD"}" stroke="#fff" stroke-width=".4"/>`;
      });
      const div = svgMapa.querySelector(".divisas");
      if (div) m += `<path d="${div.getAttribute("d")}" fill="none" stroke="#444" stroke-width="1.4" stroke-linecap="round"/>`;
      svgMapa.querySelectorAll(".siglas text").forEach(t => { m += `<text x="${t.getAttribute("x")}" y="${t.getAttribute("y")}" font-size="22" font-weight="bold" ${fonte} text-anchor="middle" fill="#222" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(t.textContent)}</text>`; });
      o += `<svg x="20" y="${y + 10}" width="${mw}" height="${mh}" viewBox="0 0 ${vw} ${vh}">${m}</svg>`;
      let yr = y + 40;
      o += txt(580, yr, "Regionais com menor autonomia (% dos sites com menos de 4h)", 13, 'font-weight="bold"');
      calor.forEach(x => { yr += 32; o += `<rect x="580" y="${yr - 18}" width="26" height="22" fill="${corCalor(x.p4 / 100)}"/>` + txt(616, yr - 2, `${x.s} ${REG[x.s]}`, 13) + txt(900, yr - 2, x.p4 + "%", 13, 'font-weight="bold" text-anchor="end"'); });
      for (let i = 0; i <= 20; i++) o += `<rect x="${580 + i * 15}" y="${yr + 30}" width="15" height="12" fill="${corCalor(i / 20 * 0.6)}"/>`;
      o += txt(580, yr + 58, "0%", 11) + txt(895, yr + 58, "60%+", 11, 'text-anchor="end"');
      y += mh + 30;
    }
    // 3 cidades críticas
    y += 22; o += txt(20, y, "Cidades mais críticas (sites com menos de 2h)", 15, 'font-weight="bold"');
    crit.forEach(([c, l, k]) => { y += 28; o += txt(20, y - 4, `${c} · ${l[0].reg} · ${l.length} sites`, 12) + barraSvg(k, l.length, y - 16) + txt(L + BW + 10, y - 3, `${abaixo(k, 3)} (${pct(abaixo(k, 3), l.length)}%)`, 12); });
    const H = y + 20;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#fff"/>${o}</svg>`;
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement("canvas"); cv.width = W * 2; cv.height = H * 2;
      const cx = cv.getContext("2d"); cx.scale(2, 2); cx.drawImage(img, 0, 0);
      cv.toBlob(b => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "omr-graficos-autonomia.png"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); });
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  });

  function tabelar() {
    const l = linhas.filter(x => (!regSel || x.reg === regSel) && x.c.toLowerCase().includes(busca))
      .sort((a, b) => (typeof a[ordem[0]] === "string" ? a[ordem[0]].localeCompare(b[ordem[0]], "pt-BR") : a[ordem[0]] - b[ordem[0]]) * ordem[1]);
    document.getElementById("rel-tbody").innerHTML = l.map(x => `<tr><td>${esc(x.c)}</td><td>${x.reg}</td><td>${x.q}</td>${F.map(([k]) => `<td>${x[k] || ""}</td>`).join("")}<td><b>${x.p4}%</b></td></tr>`).join("");
    document.getElementById("rel-cont").textContent = l.length + " cidades";
  }
  document.getElementById("rel-busca").addEventListener("input", e => { busca = e.target.value.trim().toLowerCase(); tabelar(); });
  document.getElementById("rel-reg").addEventListener("change", e => { regSel = e.target.value; tabelar(); });
  document.querySelectorAll("[data-ord]").forEach(b => b.addEventListener("click", () => {
    ordem = [b.dataset.ord, ordem[0] === b.dataset.ord ? -ordem[1] : (b.dataset.ord === "c" || b.dataset.ord === "reg" ? 1 : -1)]; tabelar();
  }));
  tabelar();
})();
"""

FILTRO_JS = """
(() => {
  const dados = document.getElementById("fichas-sites");
  if (!dados || !document.querySelector(".filtro-eq")) return;
  const D = JSON.parse(dados.textContent);
  // os pinos e a lista dos sites móveis (COW): o filtro vale para os dois, a contagem é só dos pinos
  const pinos = [...document.querySelectorAll("svg.mapa .pin[data-site], .moveis [data-site]")].map(p => {
    const d = D[p.dataset.site];
    return [p, d && {gmg: d.geradores.length > 0 || d.baterias.some(b => b.gmg === "SIM"), bat: d.baterias.length > 0,
                     arcon: d.ar.length > 0, ups: d.ups.length > 0, aut: d.aut,
                     gpon: (d.info || {}).gpon === "SIM", mono: (d.info || {}).monosite === "SIM"}];
  });
  const marcados = atr => [...document.querySelectorAll(`.filtro-eq [data-${atr}]:checked`)].map(c => c.dataset[atr]);
  function aplicar() {
    const eq = marcados("eq"), aut = marcados("aut"), filtrando = eq.length || aut.length;
    let n = 0;
    pinos.forEach(([p, t]) => {
      const ok = !filtrando || (t && eq.every(k => t[k]) && (!aut.length || aut.includes(t.aut)));
      p.classList.toggle("fora", !ok);
      if (ok && p.matches(".pin")) n++;
    });
    const total = pinos.filter(([p]) => p.matches(".pin")).length;
    document.getElementById("filtro-cont").textContent = filtrando ? `${n} de ${total} sites no mapa` : "Marcados: só sites que têm todos.";
  }
  document.querySelectorAll(".filtro-eq input").forEach(c => c.addEventListener("change", aplicar));
  aplicar();
})();
"""

DICA_JS = """
(() => {
  const dica = document.getElementById("dica");
  document.addEventListener("mousemove", e => {
    const alvo = e.target.closest("[data-dica]");
    if (!dica || !alvo || alvo.closest(".info") || document.body.classList.contains("arrastando")) { if (dica && !dica.dataset.fixa) dica.hidden = true; return; }
    if (dica.dataset.fixa) return;
    dica.textContent = alvo.dataset.dica; dica.hidden = false;
    dica.style.left = Math.min(e.clientX + 14, innerWidth - dica.offsetWidth - 8) + "px"; dica.style.top = (e.clientY + 14) + "px";
  });
})();
"""

ICONE_LIVRE = ('<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" fill="currentColor"/>'
               '<path d="M8 11V8a4 4 0 0 1 7.5-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>')

ZOOM_JS = "const ICONE_TRAVADO_JS = " + json.dumps(ICONE_TRAVADO) + ", ICONE_LIVRE_JS = " + json.dumps(ICONE_LIVRE) + ";" + """
document.addEventListener("click", e => {
  const caixa = document.getElementById("dica"), botao = e.target.closest(".info");
  if (!caixa) return;
  if (!botao) { if (caixa.dataset.fixa) { caixa.hidden = true; delete caixa.dataset.fixa; } return; }
  e.preventDefault();
  const r = botao.getBoundingClientRect();
  caixa.textContent = botao.dataset.dica; caixa.hidden = false; caixa.dataset.fixa = "1";
  caixa.style.left = Math.max(8, Math.min(r.left, innerWidth - caixa.offsetWidth - 8)) + "px";
  caixa.style.top = (r.bottom + 8) + "px";
});
document.querySelectorAll("svg.mapa").forEach(svg => {
  const inteiro = svg.dataset.inteiro.split(" ").map(Number);
  let vb = svg.getAttribute("viewBox").split(" ").map(Number);
  const caixa = svg.closest(".cartao");
  const marcados = svg.querySelectorAll("[data-px]");
  function tamanhos() {
    const px = svg.getScreenCTM() ? svg.getScreenCTM().a : 1;
    marcados.forEach(el => {
      const v = el.dataset.px / px;
      if (el.tagName === "text") { el.setAttribute("font-size", v.toFixed(2)); el.setAttribute("stroke-width", (3 / px).toFixed(2)); }
      else el.setAttribute("r", v.toFixed(2));
    });
    svg.classList.toggle("perto", inteiro[2] / vb[2] >= 3.5);
  }
  function aplicar(novo) {
    const k = inteiro[2] / novo[2];
    if (k < 1) novo = inteiro.slice();
    if (k > 60) return;
    vb = novo; svg.setAttribute("viewBox", vb.map(n => n.toFixed(2)).join(" "));
    requestAnimationFrame(tamanhos);
  }
  function ponto(cx, cy) {
    const p = svg.createSVGPoint(); p.x = cx; p.y = cy;
    return p.matrixTransform(svg.getScreenCTM().inverse());
  }
  function zoom(f, cx, cy) {
    const p = cx === undefined ? {x: vb[0] + vb[2] / 2, y: vb[1] + vb[3] / 2} : ponto(cx, cy);
    aplicar([p.x - (p.x - vb[0]) * f, p.y - (p.y - vb[1]) * f, vb[2] * f, vb[3] * f]);
  }
  // trava de zoom: travado (padrão), a rodinha rola a página, o toque não mexe no mapa e + / − / arrastar ficam desligados
  // (o botão RS e a pesquisa de site continuam funcionando). A escolha fica salva neste navegador.
  const ICONES = {travado: ICONE_TRAVADO_JS, livre: ICONE_LIVRE_JS};
  const botaoTrava = caixa.querySelector('[data-zoom="trava"]');
  let travado = true;
  try { travado = localStorage.getItem("omr_zoom_travado") !== "0"; } catch (e) {}
  function mostrarTrava() {
    svg.classList.toggle("zoom-travado", travado);
    caixa.querySelectorAll('[data-zoom="mais"],[data-zoom="menos"]').forEach(b => { b.disabled = travado; });
    if (!botaoTrava) return;
    botaoTrava.setAttribute("aria-pressed", String(travado));
    botaoTrava.setAttribute("aria-label", travado ? "Zoom travado. Clique para liberar" : "Zoom liberado. Clique para travar");
    botaoTrava.title = travado ? "Zoom travado: clique para liberar" : "Zoom liberado: clique para travar";
    botaoTrava.innerHTML = travado ? ICONES.travado : ICONES.livre;
  }
  if (botaoTrava) botaoTrava.addEventListener("click", () => {
    travado = !travado; mostrarTrava();
    try { localStorage.setItem("omr_zoom_travado", travado ? "1" : "0"); } catch (e) {}
  });
  mostrarTrava();
  svg.addEventListener("wheel", e => { if (travado) return; e.preventDefault(); zoom(e.deltaY > 0 ? 1.25 : 0.8, e.clientX, e.clientY); }, {passive: false});
  svg.addEventListener("dblclick", e => { if (travado) return; e.preventDefault(); zoom(0.5, e.clientX, e.clientY); });
  const dedos = new Map(); let antes = null;
  svg.addEventListener("pointerdown", e => { if (travado) return; svg.setPointerCapture(e.pointerId); dedos.set(e.pointerId, [e.clientX, e.clientY]); antes = null; });
  svg.addEventListener("pointermove", e => {
    if (!dedos.has(e.pointerId)) return;
    const velho = dedos.get(e.pointerId); dedos.set(e.pointerId, [e.clientX, e.clientY]);
    if (dedos.size === 1) {
      const px = svg.getScreenCTM().a, dx = (e.clientX - velho[0]) / px, dy = (e.clientY - velho[1]) / px;
      if (dx || dy) { document.body.classList.add("arrastando"); aplicar([vb[0] - dx, vb[1] - dy, vb[2], vb[3]]); }
    } else if (dedos.size === 2) {
      const [a, b] = [...dedos.values()], dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (antes) zoom(antes / dist, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      antes = dist;
    }
  });
  const soltar = e => { dedos.delete(e.pointerId); antes = null; if (!dedos.size) document.body.classList.remove("arrastando"); };
  svg.addEventListener("pointerup", soltar); svg.addEventListener("pointercancel", soltar);
  caixa.querySelectorAll("[data-zoom]").forEach(b => b.addEventListener("click", () => {
    if (b.dataset.zoom === "inteiro") aplicar(inteiro.slice());
    else if (b.dataset.zoom !== "trava" && !travado) zoom(b.dataset.zoom === "mais" ? 0.6 : 1.6);
  }));
  const verdes = caixa.querySelector(".ver-verdes input");
  if (verdes) verdes.addEventListener("change", () => svg.classList.toggle("sem-verdes", !verdes.checked));
  addEventListener("resize", () => requestAnimationFrame(tamanhos));
  tamanhos();
  // Pesquisar site: leva o mapa até o pino, mostra o pino mesmo que um filtro o esconda e destaca por alguns segundos
  const busca = caixa.querySelector(".busca-site");
  if (busca) {
    const campo = busca.querySelector("input"), aviso = busca.querySelector(".busca-aviso");
    const pinos = () => [...svg.querySelectorAll("[data-site]"), ...caixa.querySelectorAll(".moveis [data-site]")];
    // cada pino tem o código (RSALG1E; sem pino no Google leva ~ na frente) e, nos EBT, o nome (ALG-GM): acha por qualquer um, com ou sem hífen/espaço
    const nomesDe = p => [p.dataset.site.toUpperCase().replace(/^~/, ""), (p.dataset.nome || "").toUpperCase()].filter(Boolean);
    const limpa = s => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const nomes = [...new Set(pinos().flatMap(nomesDe))].sort();
    busca.querySelector("datalist").innerHTML = nomes.map(n => `<option value="${n}">`).join("");
    let apagar = null;
    // nada parecido: sugere os 5 nomes mais próximos (menos letras trocadas)
    const distancia = (a, b) => {
      let linha = [...Array(b.length + 1).keys()];
      for (let i = 1; i <= a.length; i++) {
        const nova = [i];
        for (let j = 1; j <= b.length; j++) nova[j] = Math.min(linha[j] + 1, nova[j - 1] + 1, linha[j - 1] + (a[i - 1] !== b[j - 1]));
        linha = nova;
      }
      return linha[b.length];
    };
    const sugestoes = termo => {
      const alvo = termo.startsWith("RS") ? termo : "RS" + termo;
      const perto = nomes.map(n => [Math.min(distancia(alvo, limpa(n)), distancia(termo, limpa(n))), n]).filter(([d]) => d <= 3).sort((a, b) => a[0] - b[0]).slice(0, 5);
      return perto.length ? " Parecidos: " + perto.map(([, n]) => n).join(", ") + "." : "";
    };
    // escolher um site na lista de sugestões já leva até ele, sem precisar clicar em Pesquisar
    campo.addEventListener("input", e => {
      if (e.inputType !== "insertText" && e.inputType !== "deleteContentBackward" && nomes.includes(campo.value.trim().toUpperCase())) busca.requestSubmit();
    });
    busca.addEventListener("submit", e => {
      e.preventDefault();
      let termo = limpa(campo.value);   // "rs pno13" vira RSPNO13; "alg-gm" vira ALGGM
      aviso.textContent = "";
      if (!termo) { campo.focus(); return; }
      const exato = nomes.find(n => limpa(n) === termo);
      if (exato) campo.value = exato;
      else {
        const parecidos = nomes.filter(n => limpa(n).includes(termo));
        if (parecidos.length !== 1) {
          aviso.textContent = parecidos.length ? `${parecidos.length} sites têm "${termo}" no nome. Escolha um na lista.`
                                               : `O site ${termo} não está no mapa.` + sugestoes(termo);
          busca.scrollIntoView({behavior: "smooth", block: "center"});
          return;
        }
        campo.value = parecidos[0];
      }
      termo = limpa(campo.value);
      const pino = pinos().filter(p => nomesDe(p).some(n => limpa(n) === termo)).pop();
      if (pino.closest(".moveis")) {       // site móvel (COW): sem pino, abre a lista do canto e a ficha
        pino.closest("details").open = true; pino.classList.remove("fora"); pino.click();
        aviso.textContent = pino.dataset.dica + " · site móvel, fora do mapa (lista no canto).";
        return;
      }
      const reg = pino.dataset.reg && caixa.querySelector(`.filtro-reg input[value="${pino.dataset.reg}"]`);
      if (reg && !reg.checked) { reg.checked = true; reg.dispatchEvent(new Event("change")); }
      const verdes = caixa.querySelector(".ver-verdes input");
      if (pino.classList.contains("verde") && verdes && !verdes.checked) { verdes.checked = true; verdes.dispatchEvent(new Event("change")); }
      const x = +pino.getAttribute("cx"), y = +pino.getAttribute("cy"), w = inteiro[2] / 10, h = w * inteiro[3] / inteiro[2];
      aplicar([x - w / 2, y - h / 2, w, h]);
      svg.querySelectorAll(".achado").forEach(p => p.classList.remove("achado"));
      pino.parentNode.appendChild(pino);
      pino.classList.remove("fora");
      pino.classList.add("achado");
      aviso.textContent = (pino.dataset.dica || termo).split("\\n")[0];
      busca.scrollIntoView({behavior: "smooth", block: "start"});
      clearTimeout(apagar); apagar = setTimeout(() => pino.classList.remove("achado"), 8000);
    });
  }
});
// o nome do site nas listas (data-ir-mapa) leva até o pino, pela pesquisa do primeiro mapa da página
document.addEventListener("click", e => {
  const link = e.target.closest("[data-ir-mapa]"), busca = document.querySelector(".busca-site");
  if (!link || !busca) return;
  e.preventDefault();
  busca.querySelector("input").value = link.dataset.irMapa;
  busca.requestSubmit();
});
""" + regionais.JS



CSS = """
:root{--fundo:#f3f3f1;--surface-1:#fcfcfb;--text-primary:#0b0b0b;--text-secondary:#52514e;--linha:#e4e3df;
--ceee:#2a78d6;--rge:#eb6834;--seq-1:#b7d3f6;--seq-2:#6da7ec;--seq-3:#2a78d6;--seq-4:#184f95;--vazio:#ebeae6;--trilho:#efeeea;--contorno:#fcfcfb;--pin:#d6312b;--verde:#3f9a4d;--amarelo:#e0a100}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--fundo:#111110;--surface-1:#1a1a19;--text-primary:#f0efec;--text-secondary:#c3c2b7;--linha:#33322f;
--ceee:#3987e5;--rge:#d95926;--seq-1:#1c5cab;--seq-2:#2a78d6;--seq-3:#5598e7;--seq-4:#9ec5f4;--vazio:#2a2a28;--trilho:#262624;--contorno:#1a1a19;--pin:#f05a50;--verde:#5cb36a;--amarelo:#f2bd2c}}
:root[data-theme="dark"]{--fundo:#111110;--surface-1:#1a1a19;--text-primary:#f0efec;--text-secondary:#c3c2b7;--linha:#33322f;
--ceee:#3987e5;--rge:#d95926;--seq-1:#1c5cab;--seq-2:#2a78d6;--seq-3:#5598e7;--seq-4:#9ec5f4;--vazio:#2a2a28;--trilho:#262624;--contorno:#1a1a19;--pin:#f05a50;--verde:#5cb36a;--amarelo:#f2bd2c}
:root[data-theme=dark]{color-scheme:dark}:root[data-theme=light]{color-scheme:light}
*{box-sizing:border-box}body{margin:0;background:var(--fundo);color:var(--text-primary);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.viz-root{max-width:1180px;margin:0 auto;padding:24px 16px 48px}
h1{margin:0;font-size:26px}.voltar{display:inline-block;margin-bottom:10px;color:var(--text-secondary);font-size:14px;text-decoration:none}.voltar:hover{color:var(--text-primary)}.sub{margin:4px 0 20px;color:var(--text-secondary)}
h2{margin:0 0 12px;font-size:15px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:12px}
.tile,.cartao{background:var(--surface-1);border:1px solid var(--linha);border-radius:12px;padding:16px}
.tile{display:flex;flex-direction:column}.t-rot{color:var(--text-secondary);font-size:13px}
.t-val{font-size:32px;font-weight:650;font-variant-numeric:tabular-nums}.t-sub{color:var(--text-secondary);font-size:12px}
.grade{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px}
.largo,.mapa-cartao{grid-column:1/-1}.largo{margin-top:12px}.grade .largo{margin-top:0}
.mapa{width:100%;max-height:560px;display:block}.mapa path{stroke:var(--contorno);stroke-width:.6}
.mapa path:hover{stroke:var(--text-primary);stroke-width:1.5}
.mapa path,.mapa circle{vector-effect:non-scaling-stroke}
.mapa-caixa{position:relative}.mapa-caixa .mapa{touch-action:none;user-select:none}.mapa-caixa .mapa.zoom-travado{touch-action:auto}
.mapa-caixa .mapa,.mapa-caixa .mapa *,.arrastando .mapa{cursor:default}
.zoom button:disabled{opacity:.4;cursor:not-allowed}.zoom [data-zoom=trava]{display:flex;align-items:center;justify-content:center;padding:0}.zoom [data-zoom=trava][aria-pressed=true]{background:var(--text-primary);color:var(--surface-1)}
.busca-site{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:0 0 10px}
.busca-site label{font-size:14px;color:var(--text-secondary)}.busca-linha{display:flex;gap:6px;flex:1 1 260px;max-width:420px}
.busca-site input{flex:1;min-width:0;font:inherit;font-size:14px;padding:6px 10px;border:1px solid var(--linha);border-radius:8px;background:var(--fundo);color:var(--text-primary);text-transform:uppercase}
.busca-site input::placeholder{text-transform:none}
.busca-site .botao{font:inherit;font-size:14px;padding:6px 14px;border-radius:8px;border:1px solid var(--seq-3);background:var(--seq-3);color:#fff;font-weight:600;cursor:pointer}
.busca-aviso{flex-basis:100%;font-size:13px;color:var(--text-secondary);min-height:1em}.busca-aviso:empty{display:none}
.mapa .pin.achado{stroke:var(--text-primary);stroke-width:3;animation:achado .8s ease-in-out 6}
@keyframes achado{50%{stroke-width:7;stroke-opacity:.35}}
@media (prefers-reduced-motion:reduce){.mapa .pin.achado{animation:none}}
.mapa .pin.aprox{fill:#2a78d6}.chip .pin-leg.aprox{background:#2a78d6}
#ficha{position:fixed;top:84px;right:12px;bottom:12px;width:min(360px,calc(100vw - 24px));overflow:auto;z-index:30;background:var(--surface-1);border:1px solid var(--linha);border-radius:12px;padding:14px 16px;box-shadow:0 8px 28px rgba(0,0,0,.18);font-size:13px}
#ficha h3{margin:0 24px 8px 0;font-size:17px}#ficha h4{margin:14px 0 4px;font-size:13px;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.04em}
#ficha dl{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:0 0 8px;padding:8px;border:1px solid var(--linha);border-radius:8px;background:var(--fundo)}
#ficha dt{color:var(--text-secondary)}#ficha dd{margin:0;font-variant-numeric:tabular-nums}
#ficha .aviso{margin:0;color:var(--text-secondary)}#ficha .fechar{position:absolute;top:8px;right:10px;border:0;background:none;font-size:22px;line-height:1;cursor:pointer;color:var(--text-secondary)}
.relatorio{margin-top:16px}.relatorio h2{font-size:18px}
.rel-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:12px 0 8px}
.rel-tile{border:1px solid var(--linha);border-radius:10px;padding:10px 12px;background:var(--fundo);display:flex;flex-direction:column}
.rel-tile b{font-size:26px;font-weight:650;font-variant-numeric:tabular-nums}.rel-tile span{font-size:13px}.rel-tile small{font-size:12px;color:var(--text-secondary)}
.rel-leg{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:var(--text-secondary);margin:6px 0 4px}.rel-leg i,.rel-pt{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.rel-acoes{display:flex;justify-content:flex-end}.rel-acoes button{font:inherit;font-weight:600;padding:7px 14px;border-radius:8px;border:1px solid var(--border,#ccc);background:var(--surface-1,#fff);cursor:pointer}.rel-acoes button:hover{border-color:#DA291C;color:#DA291C}
.calor-leg{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-secondary);margin:0 0 8px}.calor-leg i{width:140px;height:10px;border-radius:5px;flex:none}.chao-calor .legenda-mapa .escala{display:none}.chao-calor .mapa .cidades path{stroke-opacity:.5}.calor-leg{display:none}.chao-calor .calor-leg{display:flex}
.rel-grade{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr));gap:16px;margin-top:16px}.rel-bloco{margin-top:16px;min-width:0}.rel-grade .rel-bloco{margin-top:0}
.rel-bloco h3{margin:0 0 2px;font-size:15px}.ideia{display:inline-block;margin-right:8px;padding:1px 8px;border-radius:999px;background:var(--text-primary);color:var(--surface-1);font-size:11px;font-weight:600;vertical-align:1px}
.rel-linha{display:grid;grid-template-columns:minmax(120px,36%) 1fr 78px;align-items:center;gap:8px;padding:3px 0;font-size:13px}
.rel-rot{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rel-rot small{color:var(--text-secondary)}.rel-num{text-align:right;font-variant-numeric:tabular-nums;color:var(--text-secondary);font-size:12px;white-space:nowrap}
.rel-barra{display:flex;height:14px;border-radius:4px;overflow:hidden;background:var(--trilho)}.rel-barra i{display:block;min-width:2px}
.rel-filtros{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0}
.rel-filtros input,.rel-filtros select{font:inherit;font-size:14px;padding:5px 9px;border:1px solid var(--linha);border-radius:8px;background:var(--fundo);color:var(--text-primary)}
.rel-rolar{overflow:auto;max-height:420px;border:1px solid var(--linha);border-radius:8px}.rel-alto{max-height:360px}
.rel-tab{border-collapse:collapse;width:100%;font-size:13px;font-variant-numeric:tabular-nums}
.rel-tab th,.rel-tab td{padding:5px 8px;text-align:right;border-bottom:1px solid var(--linha);white-space:nowrap}.rel-tab th:first-child,.rel-tab td:first-child{text-align:left}
.rel-tab thead th{position:sticky;top:0;background:var(--surface-1);font-weight:600;z-index:1}
.rel-tab th button{font:inherit;font-weight:600;border:0;background:none;color:inherit;cursor:pointer;padding:0}.rel-tab th button:hover{text-decoration:underline}
.rel-tab a{color:var(--text-primary)}.rel-tab th:nth-child(2),.rel-tab td:nth-child(2),.rel-tab th:nth-child(3),.rel-tab td:nth-child(3){text-align:left}
.mapa .pin.fora{display:none}
.moveis{position:absolute;left:8px;bottom:8px;max-width:210px;font-size:12px;background:var(--surface-1);border:1px solid var(--linha);border-radius:8px;padding:5px 8px;opacity:.95}
.moveis summary{font-weight:600;color:var(--text-secondary)}.moveis summary b{color:var(--text-primary);font-variant-numeric:tabular-nums}
.moveis p{margin:4px 0;color:var(--text-secondary)}.moveis ul{list-style:none;margin:0;padding:0;max-height:150px;overflow:auto}
.moveis button{display:flex;justify-content:space-between;gap:8px;width:100%;font:inherit;padding:3px 4px;border:0;border-radius:4px;background:none;color:var(--text-primary);cursor:pointer;text-align:left}
.moveis button:hover{background:var(--fundo)}.moveis button span{color:var(--text-secondary)}.moveis .fora{display:none}
.pptx .moveis{display:none}
.lado-filtros{display:flex;flex-direction:column;gap:10px;min-width:0}
.filtro-eq{border:1px solid var(--linha);border-radius:10px;padding:8px 10px;margin:0;font-size:13px;min-width:0}
.filtro-eq legend,.filtro-eq summary{font-size:13px;font-weight:600;padding:0 4px}.filtro-eq summary{cursor:pointer;padding:0}
.filtro-eq label{display:flex;align-items:center;gap:6px;padding:3px 2px;cursor:pointer;color:var(--text-primary)}.filtro-eq input{margin:0;flex:none}
.filtro-aut[open] summary{margin-bottom:4px}
.zoom{position:absolute;top:8px;right:8px;display:flex;flex-direction:column;gap:6px}
.zoom button{font:inherit;font-size:15px;min-width:36px;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--linha);background:var(--surface-1);color:var(--text-primary);cursor:pointer}
.zoom button:hover{border-color:var(--text-secondary)}
.mapa .nomes text{display:none;fill:var(--text-primary);paint-order:stroke;stroke:var(--surface-1);stroke-linejoin:round;text-anchor:middle;dominant-baseline:middle;pointer-events:none;font-weight:600}
.mapa.perto .nomes text{display:inline}
.mapa .pin.verde{fill:var(--verde);opacity:.85}.sem-verdes .verdes{display:none}
.legenda .pin-leg.verde{background:var(--verde)}.ver-verdes{cursor:pointer;display:flex;align-items:center;gap:0}
.so-pptx{display:none}.pptx .so-pptx{display:block}.pptx .busca-site,.pptx .zoom,.pptx .info,.pptx .ver-verdes input{display:none}
.legenda-mapa{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:10px;font-size:13px;color:var(--text-secondary)}
.chip{display:inline-flex;align-items:center;gap:6px;padding:4px 6px 4px 10px;border:1px solid var(--linha);border-radius:999px;background:var(--fundo)}
.chip b{color:var(--text-primary);font-variant-numeric:tabular-nums}.chip .pin-leg{display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--pin)}
.chip .pin-leg.verde{background:var(--verde)}.chip .pin-leg.amarelo{background:var(--amarelo)}
.chip label{display:inline-flex;align-items:center;gap:6px;cursor:pointer}.chip input{margin:0;accent-color:var(--verde)}
.info{width:20px;height:20px;border-radius:50%;border:1px solid var(--linha);background:var(--surface-1);color:var(--text-secondary);font:600 12px/1 system-ui,sans-serif;cursor:help;padding:0;display:inline-grid;place-items:center}
.info:hover,.info:focus-visible{color:var(--text-primary);border-color:var(--text-secondary)}
.zoom .info.grande{width:36px;height:36px;border-radius:8px;font-size:15px}
.escala{display:inline-flex;align-items:center;gap:8px;margin-left:auto}.faixa{display:inline-flex;gap:2px}
.faixa i{width:18px;height:10px;border-radius:2px;display:block}
.pptx .legenda-mapa{font-size:17px}.pptx .chip{border:0;background:none}
.mapa .pin{fill:var(--pin);stroke:var(--contorno);stroke-width:1}.mapa .pin:hover{stroke:var(--text-primary);stroke-width:1.6}
.legenda .pin-leg{background:var(--pin);border-radius:50%}
.barra{display:grid;grid-template-columns:minmax(90px,38%) 1fr 52px;align-items:center;gap:8px;padding:3px 0}
.rotulo{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}
.trilho{height:14px;background:var(--trilho);border-radius:4px;overflow:hidden}
.cheio{display:block;height:100%;background:var(--seq-3);border-radius:0 4px 4px 0}
.num{text-align:right;font-variant-numeric:tabular-nums;font-size:13px;color:var(--text-secondary)}
.barra:hover .cheio{background:var(--seq-4)}
.nota{color:var(--text-secondary);font-size:13px;margin:4px 0}
.legenda{display:flex;gap:16px;font-size:12px;color:var(--text-secondary);margin:8px 0}
.legenda i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-2px}
.legenda .ceee,.seg.ceee{background:var(--ceee)}.legenda .rge,.seg.rge{background:var(--rge)}
.colunas{display:flex;gap:10px;align-items:flex-end;height:200px;overflow-x:auto;padding-top:8px}
.col{display:flex;flex-direction:column;align-items:center;height:100%;min-width:44px}
.pilha{flex:1;width:28px;display:flex;flex-direction:column;justify-content:flex-end;gap:2px}
.seg{display:block;width:100%;border-radius:4px 4px 0 0}.seg+.seg{border-radius:0}
.dia{font-size:12px;color:var(--text-secondary);margin-top:4px}
details summary{cursor:pointer;font-weight:600}
.ranking td.pos{color:var(--text-secondary);width:3em}.ranking .n{text-align:right;white-space:nowrap}
.pptx .ranking table{font-size:17px}
.rolar{overflow-x:auto;margin-top:12px}table{border-collapse:collapse;width:100%;font-size:13px}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--linha);white-space:nowrap}th{color:var(--text-secondary);font-weight:600}
.filtros{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center;background:var(--surface-1);border:1px solid var(--linha);border-radius:12px;padding:12px 16px;margin-bottom:12px;font-size:14px}
.filtros input[type=date]{font:inherit;padding:5px 8px;border:1px solid var(--linha);border-radius:8px;background:var(--fundo);color:var(--text-primary);margin-left:4px}
.filtros button{font:inherit;padding:7px 14px;border-radius:8px;border:1px solid var(--linha);background:var(--fundo);color:var(--text-primary);cursor:pointer}
.filtros .principal{margin-left:auto;background:var(--seq-3);border-color:var(--seq-3);color:#fff;font-weight:600}
.filtros select{font:inherit;padding:5px 8px;border:1px solid var(--linha);border-radius:8px;background:var(--fundo);color:var(--text-primary);margin-left:4px}
.aviso-erros{background:var(--surface-1);border:1px solid var(--linha);border-radius:12px;padding:14px 16px;margin-bottom:12px;font-size:14px}
.ae-topo{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px}
.ae-icone{width:24px;height:24px;border-radius:50%;display:inline-grid;place-items:center;background:var(--rge);color:#fff;font-weight:700;font-size:14px;flex:none}
.aviso-erros.ok .ae-icone{background:var(--verde)}
.ae-topo strong{font-size:15px}.ae-sub{color:var(--text-secondary);font-size:13px}
.ae-botao{margin-left:auto;padding:6px 12px;border:1px solid var(--linha);border-radius:8px;color:var(--text-primary);text-decoration:none;font-weight:600;font-size:13px;white-space:nowrap}
.ae-botao:hover{border-color:var(--text-secondary)}
.ae-motivos{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;padding-left:34px}
.ae-chip{display:inline-flex;align-items:center;gap:8px;padding:4px 12px 4px 4px;border-radius:999px;background:var(--fundo);border:1px solid var(--linha);color:var(--text-secondary);font-size:13px}
.ae-chip b{min-width:26px;height:22px;padding:0 6px;border-radius:999px;display:inline-grid;place-items:center;background:var(--trilho);color:var(--text-primary);font-variant-numeric:tabular-nums}
@media (max-width:600px){.ae-motivos{padding-left:0}.ae-botao{margin-left:0}}
.pptx .aviso-erros{display:none}
.filtros .limpar{color:var(--text-secondary);font-size:13px}
.pptx .filtros,.pptx .voltar,.pptx details,.pptx #dica,.pptx header,.pptx .tiles,.pptx .cartao h2{display:none}
.pptx .grade{display:block}.pptx .cartao{margin-bottom:12px;border:0;width:760px;font-size:17px}.pptx .viz-root{padding:0}
.pptx .mapa-cartao{width:1000px}.pptx .rotulo,.pptx .num,.pptx .nota,.pptx .legenda,.pptx .dia{font-size:17px}
.pptx .barra{padding:6px 0;grid-template-columns:minmax(120px,40%) 1fr 72px}.pptx .trilho{height:20px}
.pptx .colunas{height:300px}.pptx .pilha{width:40px}.pptx .col{min-width:60px}
#dica{position:fixed;z-index:9;pointer-events:none;background:var(--text-primary);color:var(--surface-1);padding:6px 9px;border-radius:6px;font-size:12px;max-width:320px}
""" + regionais.CSS

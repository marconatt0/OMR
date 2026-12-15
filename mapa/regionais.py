"""
Regionais de atuação no mapa (pedido de 23/11/2026).

As 8 regionais vêm do KML do Google My Maps "SITES CLARO RS" (campo REGIONAL dos pinos da pasta MÓVEL).
Cada cidade do IBGE fica com a regional da maioria dos seus sites; as cidades sem site ficam com a regional
da maioria das vizinhas (marcadas como estimadas). Empate fica com a primeira que aparece no KML; o Isaque pode
pedir para mudar (em 23/11: Capivari do Sul e Itati ficaram LNO).

O chão do mapa ganha a cor da regional (a mesma do Google, bem clarinha), com divisas e siglas. Nos Relatórios e
no Acompanhamento há um botão para pintar por "Chamados por cidade" ou por "Regionais".

Ao lado dos mapas há o filtro das regionais (pedido do Isaque, 23/11/2026): uma caixinha por regional, todas
marcadas; desmarcando, os pinos daquela regional somem (o chão continua pintado). Cada pino leva data-reg.

O resultado fica em regionais_cidades.json (dado da empresa: não vai para o GitHub). Sem o arquivo, o mapa fica
como era. Para atualizar junto com as coordenadas:  python3 relatorios.py --kml CAMINHO_DO_KML
"""

import collections
import html
import json
import re
from pathlib import Path

PASTA = Path(__file__).resolve().parent
IBGE = PASTA / "relatorios_ibge"

ARQ = PASTA / "regionais_cidades.json"
# sigla: (nome, cor do pino no Google My Maps)
REGIONAIS = {
    "POA": ("Porto Alegre", "#0F9D58"),
    "CAX": ("Caxias do Sul", "#C2185B"),
    "PFU": ("Passo Fundo", "#FFD600"),
    "SAN": ("Santo Ângelo", "#673AB7"),
    "SAM": ("Santa Maria", "#1A237E"),
    "SCZ": ("Santa Cruz do Sul", "#795548"),
    "PEL": ("Pelotas", "#817717"),
    "LNO": ("Litoral Norte", "#9C27B0"),
}
CLARO_NO_CLARO = 0.72       # quanto de branco entra na cor do Google (tema claro)
CLARO_NO_ESCURO = 0.70      # quanto do fundo escuro entra (tema escuro)


def _misturar(hexa, outro, quanto):
    a = [int(hexa[i:i + 2], 16) for i in (1, 3, 5)]
    b = [int(outro[i:i + 2], 16) for i in (1, 3, 5)]
    return "#%02X%02X%02X" % tuple(round(x + (y - x) * quanto) for x, y in zip(a, b))


def _aneis(geom):
    return geom["coordinates"] if geom["type"] == "Polygon" else [a for p in geom["coordinates"] for a in p]


def _chave_ponto(x, y):
    return round(x, 3), round(y, 3)


# ------------------ gerar a partir do KML ------------------

def importar_kml(caminho):
    """Lê a regional de cada site do KML e grava a regional de cada cidade. Devolve o resumo."""
    import xml.etree.ElementTree as ET
    import relatorios
    k = "{http://www.opengis.net/kml/2.2}"
    nomes = {m["nome"]: str(m["id"]) for m in json.loads((IBGE / "municipios_rs.json").read_text())}
    por_cidade = collections.defaultdict(collections.Counter)
    sites = {}
    codigo = re.compile(r"^RS[A-Z0-9]{4,6}$")
    for pasta in ET.parse(caminho).getroot().iter(k + "Folder"):
        if "MÓVEL" not in (pasta.findtext(k + "name") or "").upper():
            continue
        for ponto in pasta.findall(k + "Placemark"):
            dados = {d.get("name"): (d.findtext(k + "value") or "").strip().upper() for d in ponto.iter(k + "Data")}
            coord = ponto.findtext(f".//{k}Point/{k}coordinates")
            if dados.get("REGIONAL") not in REGIONAIS or not coord:
                continue
            lon, lat = (float(v) for v in coord.strip().split(",")[:2])
            nome_site = (ponto.findtext(k + "name") or "").strip().upper()
            if nome_site.startswith("RSRS"):          # erro de digitação visto no mapa: RSRSSLL02
                nome_site = nome_site[2:]
            if codigo.match(nome_site):
                sites[nome_site] = dados["REGIONAL"]
            cidade = relatorios.cidade_do_ponto(lat, lon)
            if cidade in nomes:
                por_cidade[nomes[cidade]][dados["REGIONAL"]] += 1
    cidades = {c: v.most_common(1)[0][0] for c, v in por_cidade.items()}
    empates = {c: dict(v) for c, v in por_cidade.items() if len(v) > 1 and v.most_common(2)[0][1] == v.most_common(2)[1][1]}

    # cidades sem site: a regional da maioria das vizinhas (que dividem pontos da divisa)
    geo = json.loads((IBGE / "mapa_rs.json").read_text())
    donos = collections.defaultdict(set)
    for f in geo["features"]:
        for anel in _aneis(f["geometry"]):
            for x, y in anel:
                donos[_chave_ponto(x, y)].add(f["properties"]["codarea"])
    vizinhas = collections.defaultdict(set)
    for cods in donos.values():
        for c in cods:
            vizinhas[c] |= cods - {c}
    estimadas = []
    while True:
        novas = {}
        for f in geo["features"]:
            c = f["properties"]["codarea"]
            if c not in cidades:
                votos = collections.Counter(cidades[v] for v in vizinhas[c] if v in cidades)
                if votos:
                    novas[c] = votos.most_common(1)[0][0]
        if not novas:
            break
        cidades.update(novas)
        estimadas += sorted(novas)
    ARQ.write_text(json.dumps({"cidades": cidades, "sites": sites, "estimadas": estimadas, "empates": empates},
                              ensure_ascii=False, indent=1))
    ARQ.chmod(0o600)
    _cache.clear()
    return {"sites": len(sites), "cidades": len(cidades), "com_site": len(por_cidade), "estimadas": len(estimadas), "empates": empates}


# ------------------ usar no mapa ------------------

_cache = {}


def dados():
    """{"cidades": {codigo IBGE: sigla}, "estimadas": [...], "divisas": [((lon, lat), (lon, lat))],
    "centros": {sigla: (lon, lat)}} ou None, sem o arquivo."""
    try:
        marca = ARQ.stat().st_mtime
    except OSError:
        return None
    if _cache.get("marca") != marca:
        base = json.loads(ARQ.read_text())
        cidades = base["cidades"]
        geo = json.loads((IBGE / "mapa_rs.json").read_text())
        lados = collections.defaultdict(set)
        somas = collections.defaultdict(lambda: [0.0, 0.0, 0])
        for f in geo["features"]:
            c = f["properties"]["codarea"]
            sigla = cidades.get(c)
            aneis = _aneis(f["geometry"])
            for anel in aneis:
                for a, b in zip(anel, anel[1:]):
                    lados[tuple(sorted((_chave_ponto(*a), _chave_ponto(*b))))].add(sigla)
            if sigla:
                maior = max(aneis, key=len)
                s = somas[sigla]
                s[0] += sum(p[0] for p in maior) / len(maior)
                s[1] += sum(p[1] for p in maior) / len(maior)
                s[2] += 1
        _cache.update(marca=marca, valor={
            "cidades": cidades, "sites": base.get("sites", {}), "estimadas": set(base.get("estimadas", [])),
            "divisas": [lado for lado, siglas in lados.items() if len(siglas) > 1],
            "centros": {s: (v[0] / v[2], v[1] / v[2]) for s, v in somas.items()}})
    return _cache["valor"]


def nome(sigla):
    return REGIONAIS.get(sigla, ("", ""))[0]


def do_chamado(r):
    """A regional do chamado pelo mapa do Google (pedido de 23/11/2026): a do site; sem o site no mapa, a da cidade.
    A coluna REGIONAL da planilha não entra, porque vem escrita de vários jeitos. Devolve a sigla ou None."""
    d = dados()
    if not d:
        return None
    site = str(r.get("site", "")).upper()
    if "COW" in site:           # site móvel: vale a cidade onde está, não a regional do endereço no Google
        return d["cidades"].get(r.get("codigo"))
    return d["sites"].get(site) or d["cidades"].get(r.get("codigo"))


_por_site = {}


def do_site(site):
    """A regional de um site do mapa: a do pino no Google; sem ela, a da cidade do site. "" quando não tem."""
    d = dados()
    if not d:
        return ""
    site = str(site or "").upper()
    if site in d["sites"]:
        return d["sites"][site]
    if _por_site.get("marca") != _cache.get("marca"):
        import relatorios
        ibge = relatorios.regioes_ibge()
        _por_site.clear()
        _por_site.update(marca=_cache.get("marca"), valor={
            s: d["cidades"].get((ibge.get(relatorios._chave(p.get("cidade_ibge"))) or {}).get("codigo")) or ""
            for s, p in relatorios.coordenadas().items()})
    return _por_site["valor"].get(site, "")


def filtro():
    """As caixinhas das regionais, ao lado do mapa: desmarcando, os pinos da regional somem."""
    if not dados():
        return ""
    caixas = "".join(f'<label title="{html.escape(n)}"><input type="checkbox" value="{s}" checked>'
                     f'<i class="cor-reg" style="background:{c}"></i><span><b>{s}</b> {html.escape(n)}</span></label>'
                     for s, (n, c) in REGIONAIS.items())
    return ('<fieldset class="filtro-reg"><legend>Regionais</legend>' + caixas +
            '<div class="filtro-atalhos"><button type="button" data-todas>Todas</button>'
            '<button type="button" data-nenhuma>Nenhuma</button></div>'
            '<p class="filtro-nota">Desmarque para esconder os pinos da regional.</p></fieldset>')


def rotulo(sigla):
    return f"{sigla} · {nome(sigla)}" if sigla else "Sem regional"


def divisas(xy):
    """As divisas entre regionais, em SVG, para o _mapa_svg (xy: lon, lat -> x, y). Vão logo acima das cidades."""
    d = dados()
    if not d:
        return ""
    return '<path class="divisas" d="' + "".join("M%.1f,%.1fL%.1f,%.1f" % (*xy(*a), *xy(*b)) for a, b in d["divisas"]) + '"/>'


def siglas(xy):
    """As siglas no meio de cada regional. Vão por cima de tudo, para os pinos não esconderem."""
    d = dados()
    if not d:
        return ""
    return '<g class="siglas">' + "".join(f'<text x="{x:.1f}" y="{y:.1f}" data-px="13">{s}</text>'
                                         for s, (x, y) in ((s, xy(*c)) for s, c in d["centros"].items())) + "</g>"


def legenda():
    """As 8 regionais com a cor do chão (aparece só quando o mapa está pintado por regional)."""
    if not dados():
        return ""
    return ('<span class="leg-regionais">' + "".join(
        f'<span class="chip" title="{html.escape(n)}"><i class="quad reg-{s}"></i>{s} · {html.escape(n)}</span>'
        for s, (n, _) in REGIONAIS.items()) + "</span>")


def botoes(padrao):
    """Botão para pintar o chão por chamados ou por regional. padrao: "chamados" ou "regionais"."""
    if not dados():
        return ""
    return ('<div class="chao-botoes" role="group" aria-label="Pintar o mapa por" data-padrao="' + padrao + '">'
            + "".join(f'<button type="button" data-chao="{v}" aria-pressed="{"true" if v == padrao else "false"}">{r}</button>'
                      for v, r in (("chamados", "Chamados por cidade"), ("regionais", "Regionais"))) + "</div>")


def _css():
    claro = "".join(f".chao-regionais .mapa .cidades path.reg-{s}{{fill:{_misturar(c, '#FFFFFF', CLARO_NO_CLARO)}}}"
                    f".quad.reg-{s}{{background:{_misturar(c, '#FFFFFF', CLARO_NO_CLARO)};border-color:{c}}}"
                    for s, (_, c) in REGIONAIS.items())
    def escuro(pre):          # o mesmo conjunto de regras do tema escuro, com um prefixo (tema escolhido na página ou preferência do sistema)
        return "".join(f"{pre}.chao-regionais .mapa .cidades path.reg-{s}{{fill:{_misturar(c, '#1F1F1E', CLARO_NO_ESCURO)}}}"
                       f"{pre}.quad.reg-{s}{{background:{_misturar(c, '#1F1F1E', CLARO_NO_ESCURO)}}}"
                       for s, (_, c) in REGIONAIS.items())
    DK = ':root[data-theme="dark"] '
    return f"""
{claro}
@media (prefers-color-scheme:dark){{{escuro(':root:not([data-theme="light"]) ')}}}
{escuro(DK)}
.chao-regionais .mapa .cidades path{{stroke-opacity:.45}}
.mapa .divisas{{fill:none;stroke:#5F5E5A;stroke-width:1.4;stroke-linecap:round;vector-effect:non-scaling-stroke;pointer-events:none}}
.mapa .siglas text{{fill:#2C2C2A;font-weight:700;text-anchor:middle;dominant-baseline:middle;paint-order:stroke;stroke:#fff;stroke-linejoin:round;pointer-events:none;letter-spacing:.04em}}
@media (prefers-color-scheme:dark){{:root:not([data-theme="light"]) .mapa .divisas{{stroke:#B4B2A9}}:root:not([data-theme="light"]) .mapa .siglas text{{fill:#F1EFE8;stroke:#1F1F1E}}}}
{DK}.mapa .divisas{{stroke:#B4B2A9}}{DK}.mapa .siglas text{{fill:#F1EFE8;stroke:#1F1F1E}}
.mapa.perto .siglas{{display:none}}
.chao-botoes{{display:inline-flex;border:1px solid var(--linha);border-radius:999px;padding:2px;gap:2px;margin:0 0 8px;font-size:13px}}
.chao-botoes button{{font:inherit;border:0;background:none;color:var(--text-secondary);padding:4px 12px;border-radius:999px;cursor:pointer}}
.chao-botoes button[aria-pressed=true]{{background:var(--text-primary);color:var(--surface-1);font-weight:600}}
.leg-regionais{{display:none;flex-wrap:wrap;gap:4px 12px}}
.chao-regionais .leg-regionais{{display:inline-flex}}.chao-regionais .legenda-mapa .escala{{display:none}}
.quad{{display:inline-block;width:12px;height:12px;border-radius:3px;border:1px solid;margin-right:6px;vertical-align:-1px}}
.pptx .chao-botoes{{display:none}}
.mapa-lado{{display:grid;grid-template-columns:200px minmax(0,1fr);gap:12px;align-items:start}}
@media (max-width:760px){{.mapa-lado{{grid-template-columns:minmax(0,1fr)}}.filtro-reg{{display:grid;grid-template-columns:1fr 1fr}}}}
.filtro-reg{{border:1px solid var(--linha);border-radius:10px;padding:8px 10px;margin:0;font-size:13px;display:flex;flex-direction:column;gap:2px;min-width:0}}
.filtro-reg legend{{font-size:13px;font-weight:600;padding:0 4px}}
.filtro-reg label{{display:flex;align-items:center;gap:6px;padding:3px 2px;cursor:pointer;color:var(--text-primary);flex-direction:row}}
.filtro-reg label span{{line-height:1.25}}
.filtro-reg input{{margin:0;flex:none}}.cor-reg{{display:inline-block;width:12px;height:12px;border-radius:3px;flex:none}}
.filtro-reg label:has(input:not(:checked)){{color:var(--text-secondary)}}.filtro-reg label:has(input:not(:checked)) .cor-reg{{opacity:.35}}
.filtro-atalhos{{display:flex;gap:6px;margin-top:4px;grid-column:1/-1}}
.filtro-atalhos button{{font:inherit;font-size:12px;border:1px solid var(--linha);background:var(--fundo);color:var(--text-primary);border-radius:999px;padding:2px 10px;cursor:pointer}}
.filtro-nota{{margin:4px 0 0;font-size:12px;color:var(--text-secondary);grid-column:1/-1}}
{"".join(f".sem-{s} .mapa .pin[data-reg={s}]{{display:none}}" for s in REGIONAIS)}
.mapa-cartao:has(.filtro-reg) .leg-regionais{{display:none!important}}.pptx .filtro-reg{{display:none}}.pptx .mapa-lado{{display:block}}
"""


CSS = _css()

JS = """
document.querySelectorAll(".chao-botoes").forEach(grupo => {
  const cartao = grupo.closest(".cartao"), chave = "religa_chao_" + location.pathname;
  function pintar(v) {
    cartao.classList.toggle("chao-regionais", v === "regionais");
    grupo.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.chao === v)));
  }
  let salvo = null;
  try { salvo = localStorage.getItem(chave); } catch (e) {}
  pintar(salvo || grupo.dataset.padrao);
  grupo.addEventListener("click", e => {
    const b = e.target.closest("[data-chao]");
    if (!b) return;
    pintar(b.dataset.chao);
    try { localStorage.setItem(chave, b.dataset.chao); } catch (e) {}
  });
});
document.querySelectorAll(".filtro-reg").forEach(caixa => {
  const cartao = caixa.closest(".cartao"), chave = "religa_filtro_reg_" + location.pathname;
  const caixas = [...caixa.querySelectorAll("input[type=checkbox]")];
  function aplicar(salvar) {
    caixas.forEach(c => cartao.classList.toggle("sem-" + c.value, !c.checked));
    if (salvar) try { localStorage.setItem(chave, JSON.stringify(caixas.filter(c => !c.checked).map(c => c.value))); } catch (e) {}
  }
  try { const fora = JSON.parse(localStorage.getItem(chave) || "[]"); caixas.forEach(c => c.checked = !fora.includes(c.value)); } catch (e) {}
  aplicar(false);
  caixas.forEach(c => c.addEventListener("change", () => aplicar(true)));
  caixa.querySelector("[data-todas]").addEventListener("click", () => { caixas.forEach(c => c.checked = true); aplicar(true); });
  caixa.querySelector("[data-nenhuma]").addEventListener("click", () => { caixas.forEach(c => c.checked = false); aplicar(true); });
});
"""

"""
Cruza as planilhas (baterias, geradores, UPS, ar-condicionado) com os sites do mapa.

Entra: dados/autonomias.xlsx, geradores.xlsx, ups.xlsx, ar_controladores.xlsx (dado da empresa, fora do GitHub).
Sai: sites_dados.json  {chave do site: {"baterias": [...], "geradores": [...], "ups": [...], "ar": [...], "aprox": bool}}

Como o nome da planilha vira site do mapa (primeira regra que acertar):
 1. é o código do site (RSADR01)                           -> pino do Google
 2. é o nome do pino da pasta EBT (ALG GM, AOD VD)         -> pino do Google (código NOME CLARO)
 3. sem sufixo (" GMG-1", "_1")                             -> idem
 4. está em APELIDOS (nome antigo que não está no KML: AOD VD = RSAOD01) -> idem
 5. é a sigla da Base de Sites (BGVDTC, POADTC), que traz o IBGE -> pino no meio da cidade (aprox=True)
Site móvel (COW, carrinho): não vira pino; fica com a chave do código (RSCOW07), "cow": True e a cidade da planilha,
e a página mostra a lista no canto do mapa (pedido de 08/12/2026).
Quem não acerta nenhuma fica em "sem_local" do relatório (rodar: python3 sites_dados.py).
Uso:  python3 sites_dados.py
"""

import json
import math
import re
import unicodedata
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from pathlib import Path

from openpyxl import load_workbook

import relatorios

PASTA = Path(__file__).resolve().parent
DADOS = PASTA / "dados"
SAIDA = PASTA / "sites_dados.json"
KML = DADOS / "SITES_CLARO_RS.kml"          # opcional: para ligar o nome EBT (ALG GM) ao código do site
K = "{http://www.opengis.net/kml/2.2}"
# nome da planilha que não está no KML nem é código de site -> código do site (conferido com o usuário)
APELIDOS = {"AODVD": "RSAOD01"}      # gerador "AOD VD" (Geradores_2026) = site de Antônio Prado (08/12/2026)


def norm(s):
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().upper()
    return re.sub(r"[^A-Z0-9]", "", s)


# sufixos que não fazem parte do nome do site: " GMG-2", "_2", "_UPS1", "_FCC1A", "FCC2B"
SUFIXO = re.compile(r"(?:[\s_-]*GMG[\s-]*\d+|_(?:UPS|FCC)\d*[A-Z]?|_\d+[A-Z]?|FCC\d+[A-Z]?)$", re.I)


def sem_sufixo(nome):
    """(nome sem o sufixo, sufixo): 'POAHZS_2' -> ('POAHZS', '2'); 'PAE MF GMG-2' -> ('PAE MF', 'GMG-2')."""
    nome = str(nome or "").strip()
    m = SUFIXO.search(nome)
    if not m or m.start() == 0:
        return nome, ""
    return nome[:m.start()].strip(), re.sub(r"^[\s_-]+", "", m.group(0)).upper()


def _txt(v):
    if v is None or v == "" or str(v).startswith("#"):       # vazio e #N/A
        return None
    if isinstance(v, (datetime, date)):
        return v.strftime("%m/%Y") if v.day == 1 else v.strftime("%d/%m/%Y")
    if isinstance(v, time):
        return v.strftime("%H:%M")
    if isinstance(v, timedelta):
        return f"{v.total_seconds() / 3600:g} h"
    if isinstance(v, float):
        return f"{v:g}"
    return str(v).strip()


def _linhas(arq, aba, inicio):
    ws = load_workbook(DADOS / arq, read_only=True, data_only=True)[aba]
    return [r for i, r in enumerate(ws.iter_rows(values_only=True)) if i >= inicio]


def _nomes_ebt():
    """{nome do pino EBT normalizado: código do site}, do KML (se estiver na pasta dados/)."""
    if not KML.exists():
        return {}
    out = {}
    for pasta in ET.parse(KML).getroot().iter(K + "Folder"):
        for p in pasta.findall(K + "Placemark"):
            d = {x.get("name"): (x.findtext(K + "value") or "") for x in p.iter(K + "Data")}
            if d.get("NOME CLARO"):
                out[norm(p.findtext(K + "name"))] = norm(d["NOME CLARO"])
    return out


def carregar():
    coord = relatorios.coordenadas()
    codigos = {norm(c): c for c in coord}
    ebt = _nomes_ebt()

    # Autonomias RS: uma linha por equipamento (FCC, FCC-1, UPS...), com site, bateria e FCC na mesma linha
    # (as centrais vêm como BGVDTC_UPS, BGVDTC_FCC2...: tudo vira o site BGVDTC; sem IBGE na planilha -> acha pelo nome da cidade)
    por_nome = {norm(v["cidade"]): v["codigo"] for v in relatorios.regioes_ibge().values()}
    linhas = _linhas("autonomias.xlsx", "Lista_de_Sites", 2)
    H = {h: i for i, h in enumerate(linhas[0]) if h}
    base, cidade_de = [], {}
    for r in linhas[1:]:
        if r[H["STATION"]]:
            nome, suf = sem_sufixo(r[H["STATION"]])
            equip = str(r[H["EQUIPAMENTO"]] or "").strip()
            base.append((nome, equip if equip not in ("", "FCC") else suf, r))
            ibge = por_nome.get(norm(r[H["UF-Município"]]))
            if ibge:
                cidade_de[norm(nome)] = ibge

    por_ibge = {v["cidade"]: v["codigo"] for v in relatorios.regioes_ibge().values()}

    def resolver(nome):
        """(chave do site, como ligou, IBGE) ou (None, None, None).
        Como: codigo, ebt (nome do pino EBT), apelido, cidade (pino azul no meio da cidade) ou cow (lista do canto)."""
        n0 = norm(sem_sufixo(nome)[0])
        for n in (norm(nome), n0):
            if relatorios.movel(n):          # site móvel (COW): fora do mapa, vai para a lista do canto
                return n, "cow", cidade_de.get(n) or por_ibge.get(coord.get(n, {}).get("cidade_ibge"))
            if n in codigos:
                return codigos[n], "codigo", None
            if ebt.get(n) in codigos:
                return codigos[ebt[n]], "ebt", None
            if APELIDOS.get(n) in codigos:
                return codigos[APELIDOS[n]], "apelido", None
        for n in (norm(nome), n0):
            if n in cidade_de:
                return "~" + n, "cidade", cidade_de[n]
        return None, None, None

    sites = defaultdict(lambda: {"baterias": [], "fccs": [], "geradores": [], "ups": [], "ar": []})
    sem_local = defaultdict(list)
    aprox_ibge = {}
    ligacoes = []       # uma por linha das planilhas: para conferir (relatório de pendências)

    def pôr(fonte, nome, campo, valor, unidade=None, linha=None):
        original = nome
        if unidade is None:
            nome, unidade = sem_sufixo(nome)
        valor["unidade"] = unidade or None
        chave, como, ibge = resolver(nome)
        if campo != "info":
            ligacoes.append({"fonte": fonte, "linha": linha, "nome": str(original), "chave": chave, "como": como, "ibge": ibge})
        if not chave:
            sem_local[fonte].append(str(nome))
            return
        if como == "apelido" and not valor["unidade"]:
            valor["unidade"] = str(nome).strip()      # mostra na ficha de onde veio (AOD VD)
        s = sites[chave]
        if como == "cow":
            s["cow"] = True
            cidade = next((v["cidade"] for v in relatorios.regioes_ibge().values() if v["codigo"] == ibge), None) if ibge else None
            if cidade:
                s.setdefault("cidade", cidade)
        elif como == "cidade":
            aprox_ibge[chave] = ibge
            s.setdefault("nome_aprox", relatorios.nome_ebt(nome))
            s["ibge"] = ibge
        if campo == "info":
            s.setdefault("info", valor)
        elif valor not in s[campo]:          # linha repetida na planilha
            s[campo].append(valor)

    def g(r, *campos):
        return {k: _txt(r[H[h]]) for k, h in campos}

    for i, (nome, unidade, r) in enumerate(base):
        pôr("bateria", nome, "info", g(r, ("tecnologia", "TECNOLOGIA / SERVIÇOS"), ("estrutura", "ESTRUTURA"), ("gpon", "GPON"),
                                    ("monosite", "MONOSITE"), ("tipo", "SITE / CENTRAL"), ("cidade", "UF-Município")), unidade)
        bat = g(r, ("autonomia", "AUTONOMIA ESTIMADA"), ("fabricante", "FABRICANTE"), ("modelo", "MODELO"), ("fabricacao", "DATA DE FABRICAÇÃO"),
                ("ah", "CAPACIDADE DAS BATERIAS (Ah)"), ("tensao", "TENSÃO DAS BATERIAS\n (Chumbo 2v/12v) / (Litio 48v)"),
                ("bancos", "QTD DE BANCOS DE BATERIAS"), ("consumo", "CONSUMO SITE ATUAL"), ("idade", "IDADE DA BATERIA (ANOS)"),
                ("autonomia_real", "AUTONOMIA REAL (verificado na falha de AC)"), ("gmg", "POSSUI GMG? (SIM/NÃO)"))
        if bat["autonomia"] or bat["fabricante"] or bat["modelo"]:
            pôr("bateria", nome, "baterias", bat, unidade, i + 4)
        fcc = g(r, ("marca", "MARCA/MODELO DA FCC"), ("capacidade", "CAPACIDADE DA FCC (A)"), ("tensao_cc", "TENSÃO CC DA FONTE (V)"),
                ("status", "STATUS (OK/NOK)"), ("auto_teste", "AUTO TESTE"))
        if fcc["marca"] or fcc["capacidade"]:
            pôr("fcc", nome, "fccs", fcc, unidade, i + 4)

    # as linhas do fim da aba só com o código (GMG novo, ainda sem os dados) também entram: o site tem gerador
    for i, r in enumerate(_linhas("geradores.xlsx", "Geradores_2026", 2)):
        if r[0] and str(r[0]).strip().upper() != "SITE":
            pôr("gerador", r[0], "geradores", {k: _txt(v) for k, v in zip(
                ("nome", "regional", "kva", "tanque", "consumo", "autonomia", "usca", "marca", "motor", "fabricacao", "idade",
                 "prev_semestral", "prev_anual", "proxima", "escopo"),
                (r[0], r[1], r[2], r[3], r[5], r[6], r[7], r[8], r[9], r[10],
                 round(r[11], 1) if isinstance(r[11], (int, float)) else r[11], r[12], r[13], r[19], r[20]))}, linha=i + 3)

    for i, r in enumerate(_linhas("ups.xlsx", "Ativo", 2)):
        if r[1]:
            pôr("ups", r[1], "ups", {k: _txt(v) for k, v in zip(
                ("sigla", "estacao", "fabricante", "modelo", "kva", "redundancia", "instalacao", "troca_capacitores",
                 "troca_ventiladores", "status", "obs", "retrofit"),
                (r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[9], r[11], r[14], r[15], r[16] if len(r) > 16 else None))}, linha=i + 3)

    for i, r in enumerate(_linhas("ar_controladores.xlsx", "Inventário controlador AC", 1)):
        if r[2]:
            pôr("ar", r[2], "ar", {k: _txt(v) for k, v in zip(
                ("id", "estrutura", "planta", "local", "tipo", "fabricante", "instalacao", "status", "potencia", "controlador", "controlador_modelo", "operacional"),
                (r[1], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[11], r[12], r[13]))}, linha=i + 2)

    # sites sem pino no Google: meio da cidade do IBGE
    # (vários na mesma cidade, ex.: POADTC e POAHZS, abrem em roda para um não cobrir o outro)
    por_cidade = defaultdict(list)
    for chave, ibge in aprox_ibge.items():
        por_cidade[ibge].append(chave)
    for ibge, chaves in por_cidade.items():
        c = relatorios.centro_cidade(ibge)
        for i, chave in enumerate(sorted(chaves)):
            if c:
                ang, raio = i * 2.4, 0.0 if len(chaves) == 1 else 0.02 + 0.01 * (i // 6)
                sites[chave]["lat"], sites[chave]["lon"] = c[0] + raio * math.sin(ang), c[1] + raio * math.cos(ang)
    return {"sites": dict(sites), "sem_local": dict(sem_local), "ligacoes": ligacoes}


# faixa de autonomia do site (a pior entre as baterias), na ordem do pior para o melhor
FAIXAS = [("sem", ("SEM AUTONOMIA", "SEM BATERIAS")), ("lt1", ("<1H",)), ("1-2", ("1 E 2H",)), ("2-3", ("2 E 3H",)),
          ("3-4", ("3 E 4H",)), ("4-5", ("4 E 5H",)), ("5-6", ("5 E 6H",)), ("6-7", ("6 E 7H",)), ("7-8", ("7 E 8H",)), ("gt8", ("≥ 8H",))]


def faixa(texto):
    t = str(texto or "").upper()
    return next((i for i, (_, nomes) in enumerate(FAIXAS) if any(n in t for n in nomes)), None)


def gravar():
    r = carregar()
    coord = relatorios.coordenadas()
    nomes_ibge = {v["codigo"]: v["cidade"] for v in relatorios.regioes_ibge().values()}
    por_chave = {norm(v["cidade"]): v["cidade"] for v in relatorios.regioes_ibge().values()}
    for chave, d in r["sites"].items():
        if coord.get(chave, {}).get("nome_ebt"):
            d["nome"] = relatorios.nome_ebt(coord[chave]["nome_ebt"])
        # cidade e regional de cada site, para os relatórios (pino do Google: a cidade do pino; sem pino: a da planilha)
        if not d.get("cow"):
            if chave.startswith("~"):
                d["cidade"] = nomes_ibge.get(d.get("ibge"))
                d["reg"] = (relatorios.regionais.dados() or {"cidades": {}})["cidades"].get(d.get("ibge")) or ""
            else:
                # pino fora do polígono do RS (beira de lagoa/mar) fica sem cidade: vale a da planilha, com o nome do IBGE
                d["cidade"] = coord.get(chave, {}).get("cidade_ibge") or por_chave.get(norm((d.get("info") or {}).get("cidade")))
                d["reg"] = relatorios.regionais.do_site(chave)
        f = [x for x in map(faixa, (b["autonomia"] for b in d["baterias"])) if x is not None]
        d["aut"] = FAIXAS[min(f)][0] if f else None
    SAIDA.write_text(json.dumps(r["sites"], ensure_ascii=False, indent=1))
    SAIDA.chmod(0o600)
    return r


_cache = {}


def dados():
    """{chave do site: dados} ou {}, sem o arquivo."""
    try:
        marca = SAIDA.stat().st_mtime
    except OSError:
        return {}
    if _cache.get("marca") != marca:
        _cache.update(marca=marca, valor=json.loads(SAIDA.read_text()))
    return _cache["valor"]


def resumo(d):
    """Uma linha para a dica do pino."""
    p = []
    if d.get("baterias"):
        aut = (d["baterias"][0].get("autonomia") or "").replace("AUTONOMIA", "").strip().lower()
        p.append("Baterias" + (" " + aut if aut else ""))
    if d.get("geradores"):
        p.append("GMG " + " + ".join((g.get("kva") or "?") + " kVA" for g in d["geradores"]))
    if d.get("ups"):
        p.append("UPS " + " + ".join((u.get("kva") or "?") + " kVA" for u in d["ups"]))
    if d.get("ar"):
        p.append(f'{len(d["ar"])} ar-cond.')
    return " · ".join(p)


if __name__ == "__main__":
    r = gravar()
    s = r["sites"]
    print(f"{len(s)} sites com dados · {sum(1 for v in s.values() if v.get('lat'))} no meio da cidade (sem pino no Google)"
          f" · {sum(1 for v in s.values() if v.get('cow'))} móveis (COW, lista no canto do mapa)")
    for fonte in ("bateria", "gerador", "ups", "ar"):
        com = sum(1 for v in s.values() if (v["baterias"] if fonte == "bateria" else v[{"gerador": "geradores", "ups": "ups", "ar": "ar"}[fonte]]))
        print(f"  {fonte}: {com} sites ligados · {len(r['sem_local'].get(fonte, []))} linhas sem localização", r["sem_local"].get(fonte, [])[:6])


def fichas_json():
    """Os dados de todos os sites, para a página abrir a ficha ao clicar no pino (um JSON só, não um por pino)."""
    return json.dumps(dados(), ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

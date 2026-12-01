"""Gera mapa_demo.html com o mapa do RS (e as regionais, se regionais_cidades.json existir). Uso: python3 gerar_demo.py"""
import json
import relatorios as r

ibge = {v["codigo"]: v for v in r.regioes_ibge().values()}
corpo = (r.busca_site("busca") + '<div class="mapa-caixa">' + r._mapa_svg({}, ibge, 900, com_queda=set()) + r.ZOOM_BOTOES + "</div>"
         + r.legenda_mapa([], ("Sites", len(r.coordenadas()), ""), ""))
Path = __import__("pathlib").Path
Path(__file__).with_name("mapa_demo.html").write_text(
    f'<!doctype html><meta charset="utf-8"><title>Mapa RS</title><style>{r.CSS}</style>'
    f'<body><div class="viz-root"><section class="cartao mapa-cartao">{r.regionais.botoes("regionais")}{r.regionais.filtro()}{corpo}</section></div>'
    f'<div id="dica" hidden></div><script>{r.ZOOM_JS}</script></body>')

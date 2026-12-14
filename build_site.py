"""
Monta a pasta dist/ (o site para o Netlify): site-src/ + o mapa com os dados.
Os dados da empresa (mapa/*.json, mapa/dados/) não vão para o GitHub, então este script roda na SUA máquina
e o dist/ sai daqui direto para o Netlify (netlify deploy). Sem os dados, o mapa sai só com as cidades.
Uso:  python3 build_site.py
"""
import base64
import shutil
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI / "mapa"))
import regionais            # noqa: E402
import relatorios as r      # noqa: E402
import sites_dados          # noqa: E402

SRC, DIST = AQUI / "site-src", AQUI / "dist"


def mapa_html():
    ibge = {v["codigo"]: v for v in r.regioes_ibge().values()}
    dados = sites_dados.dados()
    aprox = sum(1 for k, d in dados.items() if k.startswith("~") and d.get("lat") is not None)
    legenda = r.legenda_mapa(
        [("aprox", "Sem pino no Google (centro da cidade)", aprox, "Sites das planilhas que não têm pino no mapa do Google. O ponto fica no meio da cidade.")] if aprox else [],
        ("Sites", sum(1 for s in r.coordenadas() if not r.movel(s)), ""), "")
    svg = r._mapa_svg({}, ibge, 900, com_queda=set())
    return ('<section class="cartao mapa-cartao">' + regionais.botoes("regionais")
            + '<div class="mapa-lado"><div class="lado-filtros">' + regionais.filtro() + r.filtro_equip() + '</div>'
            + '<div>' + r.busca_site("busca") + '<div class="mapa-caixa">' + svg + r.ZOOM_BOTOES + r.lista_moveis() + "</div></div></div>"
            + legenda + "</section>")


def main():
    if DIST.exists():
        shutil.rmtree(DIST)
    shutil.copytree(SRC, DIST)
    pagina = (SRC / "index.html").read_text()
    fichas = r.FICHA_HTML.replace("%s", sites_dados.fichas_json())
    pagina = (pagina.replace("/*MAPA_CSS*/", r.CSS).replace("<!--MAPA-->", mapa_html()).replace("<!--RELATORIO-->", r.relatorio_html())
              .replace("<!--FICHAS-->", fichas).replace("/*MAPA_JS*/", r.ZOOM_JS + r.FICHA_JS + r.FILTRO_JS + r.RELATORIO_JS + r.DICA_JS))
    # aba MOS: a planilha base vai embutida (fica só no dist/, que não vai para o GitHub). Sem ela, a aba abre vazia.
    mos = AQUI / "mapa" / "dados" / "Atualizacao_MOS.xlsx"
    pagina = pagina.replace("<!--MOS_XLSX-->", base64.b64encode(mos.read_bytes()).decode() if mos.exists() else "")
    if not mos.exists():
        print("aviso: mapa/dados/Atualizacao_MOS.xlsx não encontrada; a aba MOS abre sem dados (use 'Atualizar planilha').")
    (DIST / "index.html").write_text(pagina)
    (DIST / "_headers").write_text("/*\n  X-Robots-Tag: noindex, nofollow\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n")
    print(f"dist/ pronto: {sum(1 for p in DIST.rglob('*') if p.is_file())} arquivos, index.html com {len(pagina) // 1024} KB")


if __name__ == "__main__":
    main()

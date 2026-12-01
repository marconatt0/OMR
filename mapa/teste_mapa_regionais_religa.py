"""
Teste do filtro de regionais no mapa do Monitoramento (26/11/2026): desmarcar a regional esconde só os sites sem queda;
os em queda, com técnico ou críticos ficam no mapa até a queda ser encerrada.
Cópia de ensaio, porta 8092. Uso: python3 teste_mapa_regionais.py
"""
from datetime import datetime, timedelta
from pathlib import Path

from playwright.sync_api import sync_playwright

AQUI = Path(__file__).resolve().parent
ENSAIO = AQUI.parent
RELIGA = "http://127.0.0.1:8092"
cred = dict(l.split(": ", 1) for l in (ENSAIO / "CREDENCIAL-TESTE.txt").read_text().splitlines() if ": " in l)
SITES = ["RSADR01", "RSAMB01"]
resultados = []


def ok(nome, condicao, detalhe=""):
    resultados.append((nome, bool(condicao)))
    print(("OK      " if condicao else "FALHOU  ") + nome + (f" · {detalhe}" if detalhe else ""), flush=True)


def pino(pg, site):
    return pg.locator(f'svg.mapa .pin[data-site="{site}"]').first


def aparece(pg, site):
    return pino(pg, site).evaluate("p => getComputedStyle(p).display !== 'none'")


with sync_playwright() as p:
    nav = p.chromium.launch()
    pg = nav.new_page(viewport={"width": 1500, "height": 950})
    erros = []
    pg.on("pageerror", lambda e: erros.append(str(e)))
    pg.goto(RELIGA + "/entrar"); pg.fill("input[name=usuario]", cred["usuario"]); pg.fill("input[name=senha]", cred["senha"])
    pg.press("input[name=senha]", "Enter"); pg.wait_for_url(RELIGA + "/")
    for i, site in enumerate(SITES):
        pg.request.post(RELIGA + "/monitoramento/incluir", form={
            "site": site, "cidade": "", "cluster": "",
            "alarme": (datetime.now() - timedelta(minutes=30 + 10 * i)).strftime("%Y-%m-%dT%H:%M")})
    pg.goto(RELIGA + "/monitoramento"); pg.wait_for_timeout(800)
    reg = pino(pg, "RSADR01").get_attribute("data-reg")
    verde = pg.locator(f'svg.mapa .pin.verde[data-reg="{reg}"]').first
    ok("os dois sites em queda estão no mapa", aparece(pg, "RSADR01") and aparece(pg, "RSAMB01"), reg)

    # um com técnico em deslocamento
    linha = pg.locator('#tabela-abertos tbody tr:has(.link-site:text-is("RSAMB01"))')
    if not pg.locator("#ver-lista").is_checked():
        pg.locator("#ver-lista").check()
    linha.locator(".status-linha select").select_option("deslocada"); pg.wait_for_load_state(); pg.wait_for_timeout(600)
    pg.goto(RELIGA + "/monitoramento"); pg.wait_for_timeout(800)
    reg2 = pino(pg, "RSAMB01").get_attribute("data-reg")

    pg.locator("button[data-nenhuma]").click(); pg.wait_for_timeout(200)
    ok("Nenhuma: os verdes da regional somem", not verde.evaluate("p => getComputedStyle(p).display !== 'none'"))
    ok("Nenhuma: o site em queda continua no mapa", aparece(pg, "RSADR01"))
    ok("Nenhuma: o site com técnico em deslocamento continua no mapa", aparece(pg, "RSAMB01"), reg2)
    ok("sem a nota do filtro (tirada em 27/11/2026)", pg.locator(".filtro-reg .filtro-nota").count() == 0)
    pg.locator("#abertos").evaluate("e => e.hidden = true")
    pg.locator(".mapa-cartao").screenshot(path=str(AQUI / "mapa-regionais-desmarcadas.png"))

    pg.reload(); pg.wait_for_timeout(800)
    ok("ao recarregar, o filtro fica e o site em queda continua", aparece(pg, "RSADR01")
       and not pg.locator(f'.filtro-reg input[value="{reg}"]').is_checked())

    # encerrada a queda, o site vira verde e some junto com a regional
    if not pg.locator("#ver-lista").is_checked():
        pg.locator("#ver-lista").check()
    for site in SITES:
        l = pg.locator(f'#tabela-abertos tbody tr:has(.link-site:text-is("{site}"))')
        l.locator("[data-encerrar]").click(); l.locator(".encerrar input[type=checkbox]").check()
        l.locator(".encerrar button.principal").click(); pg.wait_for_load_state(); pg.wait_for_timeout(600)
        pg.goto(RELIGA + "/monitoramento"); pg.wait_for_timeout(800)
        if not pg.locator("#ver-lista").is_checked():
            pg.locator("#ver-lista").check()
    ok("encerrada a queda: o site some com a regional desmarcada", not aparece(pg, "RSADR01") and not aparece(pg, "RSAMB01"))
    pg.locator("button[data-todas]").click(); pg.wait_for_timeout(200)
    ok("Todas: volta a mostrar (verde)", aparece(pg, "RSADR01") and "verde" in pino(pg, "RSADR01").get_attribute("class"))
    ok("sem erro de JavaScript", not erros, str(erros))
    nav.close()

falhou = [n for n, c in resultados if not c]
print(f"\n{len(resultados) - len(falhou)} de {len(resultados)} conferências OK" + (f"; falharam: {falhou}" if falhou else ""))

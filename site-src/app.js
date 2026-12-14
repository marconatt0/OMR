// Abas: #/home e #/omr (sem recarregar a página)
(() => {
  // menu hambúrguer: abre/fecha no botão, fecha com Esc, clique fora ou ao escolher uma opção
  const botaoMenu = document.getElementById("hamb"), painel = document.getElementById("menu-hamb");
  function fecharMenu() { painel.hidden = true; botaoMenu.setAttribute("aria-expanded", "false"); botaoMenu.setAttribute("aria-label", "Abrir menu"); }
  botaoMenu.addEventListener("click", () => {
    const abrir = painel.hidden;
    painel.hidden = !abrir; botaoMenu.setAttribute("aria-expanded", String(abrir)); botaoMenu.setAttribute("aria-label", abrir ? "Fechar menu" : "Abrir menu");
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !painel.hidden) { fecharMenu(); botaoMenu.focus(); } });
  document.addEventListener("click", e => { if (!painel.hidden && !e.target.closest(".topo-dir")) fecharMenu(); });
  painel.addEventListener("click", e => { if (e.target.closest("a")) fecharMenu(); });

  const abas = [...document.querySelectorAll("main > section[data-aba]")];
  const links = [...document.querySelectorAll(".topo a[data-aba]")];
  function abrir() {
    const nome = (location.hash.match(/^#\/(\w+)/) || [])[1];
    const atual = abas.some(a => a.dataset.aba === nome) ? nome : "home";
    abas.forEach(a => { a.hidden = a.dataset.aba !== atual; });
    links.forEach(l => l.toggleAttribute("aria-current", l.dataset.aba === atual) || l.removeAttribute("aria-current"));
    links.forEach(l => { if (l.dataset.aba === atual) l.setAttribute("aria-current", "page"); });
    document.title = {omr: "OMR · Mapa", autonomia: "OMR · Autonomia de bateria", mos: "OMR · MOS"}[atual] || "OMR · Home / Chamados";
    fecharMenu();
    if (atual === "mos" && window.omrMosAbrir) window.omrMosAbrir();
    window.scrollTo(0, 0);
    // o mapa mede o tamanho dos pinos pela tela: refaz a conta quando a aba aparece
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  }
  addEventListener("hashchange", abrir);
  abrir();
})();

// Sair: apaga o cookie de sessão e volta para a tela de login
document.getElementById("sair")?.addEventListener("click", async e => {
  e.preventDefault();
  try { await fetch("/api/auth/sair", {method: "POST", headers: {"content-type": "application/json"}, body: "{}"}); } catch (x) {}
  location.href = "/login";
});

// Cálculo de autonomia de bateria (porte do app Streamlit "Autonomias-Baterias")
(() => {
  const f = document.getElementById("calc"), erro = document.getElementById("calc-erro"), res = document.getElementById("calc-res");
  if (!f) return;
  const num = t => { t = t.trim().replace(",", "."); return t !== "" && /^\d*\.?\d+$|^\d+\.$/.test(t) ? parseFloat(t) : null; };
  function horas(total) {                                   // horas decimais -> HH:MM
    let h = Math.floor(total), m = Math.round((total - h) * 60);
    if (m === 60) { h += 1; m = 0; }
    return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
  }
  async function copiar(texto, botao) {
    try { await navigator.clipboard.writeText(texto); } catch (e) {
      const t = document.createElement("textarea"); t.value = texto; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove();
    }
    botao.textContent = "Copiado!"; setTimeout(() => { botao.textContent = "Copiar"; }, 1500);
  }
  // os 4 quadrados ficam sempre na tela; antes de calcular mostram --:--
  function desenhar(tempos) {
    res.innerHTML = "";
    [50, 70, 90, 100].forEach(p => {
      const tempo = tempos ? tempos[p] : null, card = document.createElement("div");
      card.className = "calc-card" + (tempo ? "" : " vazio");
      card.innerHTML = `<span>Autonomia ${p}%:</span><strong>${tempo || "--:--"}</strong><button type="button"${tempo ? "" : " disabled"}>Copiar</button>`;
      if (tempo) card.querySelector("button").addEventListener("click", ev => copiar(`Autonomia ${p}%: ${tempo}`, ev.currentTarget));
      res.appendChild(card);
    });
  }
  desenhar(null);
  f.addEventListener("submit", e => {
    e.preventDefault(); erro.textContent = "";
    const qtd = num(f["calc-qtd"].value), ah = num(f["calc-ah"].value), consumo = num(f["calc-consumo"].value);
    if (qtd === null || ah === null || consumo === null) { erro.textContent = "Preencha todos os campos com números (zero ou maior)."; desenhar(null); return; }
    if (consumo === 0) { erro.textContent = "O consumo deve ser maior que zero."; desenhar(null); return; }
    desenhar(Object.fromEntries([50, 70, 90, 100].map(p => [p, horas(qtd * ah * (p / 100) / consumo)])));
  });
})();

// Quem está logado e com qual papel (aparece no topo do menu hambúrguer; window.omrPapel fica disponível para a tela)
fetch("/api/auth/eu", {cache: "no-store"}).then(r => r.ok ? r.json() : null).then(j => {
  if (!j) return;
  window.omrPapel = j.papel;
  const eu = document.getElementById("hamb-eu");
  if (eu) { eu.textContent = `${j.email} · ${j.papelRotulo}`; eu.hidden = false; }
}).catch(() => {});

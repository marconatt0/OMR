// Abas: #/home e #/infra (sem recarregar a página)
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

  // papéis: técnico vê home, Infra e autonomia (sem editar); infra e admin veem tudo e editam. Enquanto o papel não chega, vale o de técnico.
  const ABAS = {tecnico: ["home", "infra", "sopro", "autonomia"], infra: ["home", "infra", "sopro", "autonomia", "mos"], admin: ["home", "infra", "sopro", "autonomia", "mos"]};
  const podeVer = aba => (ABAS[window.omrPapel] || ABAS.tecnico).includes(aba);
  const abas = [...document.querySelectorAll("main > section[data-aba]")];
  const links = [...document.querySelectorAll(".topo a[data-aba]")];
  function abrir() {
    let nome = (location.hash.match(/^#\/(\w+)/) || [])[1];
    if (nome === "omr") nome = "infra";                       // endereço antigo
    const atual = abas.some(a => a.dataset.aba === nome) && podeVer(nome) ? nome : "home";
    abas.forEach(a => { a.hidden = a.dataset.aba !== atual; });
    links.forEach(l => l.toggleAttribute("aria-current", l.dataset.aba === atual) || l.removeAttribute("aria-current"));
    links.forEach(l => { if (l.dataset.aba === atual) l.setAttribute("aria-current", "page"); });
    document.title = {infra: "IM · Infra", sopro: "IM · Sopro", autonomia: "IM · Autonomia de bateria", mos: "IM · MOS"}[atual] || "IM · Home / Chamados";
    fecharMenu();
    if (atual === "mos" && window.omrMosAbrir) window.omrMosAbrir();
    if (atual === "sopro" && window.omrSoproAbrir) window.omrSoproAbrir();
    window.scrollTo(0, 0);
    // o mapa mede o tamanho dos pinos pela tela: refaz a conta quando a aba aparece
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  }
  addEventListener("hashchange", abrir);
  abrir();
  window.omrRotear = abrir;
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

// Quem está logado e com qual papel: aparece no topo do menu, libera/esconde itens (data-papeis) e as abas.
// Atenção: isto só organiza a tela. O que é privado (planilha do MOS) é barrado no servidor, em netlify/edge-functions/proteger.mjs.
(() => {
  const ensaioLigado = () => window.omrPapel === "admin" && (() => { try { return localStorage.getItem("omr_ensaio") === "1"; } catch (e) { return false; } })();
  window.omrEnsaio = ensaioLigado;
  function atualizarEnsaio() {
    const on = ensaioLigado();
    document.getElementById("faixa-ensaio").hidden = !on;
    document.getElementById("ensaio-chamados").hidden = !on;
    const b = document.getElementById("ensaio-alt");
    b.textContent = "Modo ensaio: " + (on ? "ligado" : "desligado"); b.setAttribute("aria-pressed", String(on));
    document.body.classList.toggle("ensaio", on);
  }
  function mudarEnsaio(on) {
    try { localStorage.setItem("omr_ensaio", on ? "1" : "0"); } catch (e) {}
    atualizarEnsaio();
    window.dispatchEvent(new Event("omr-ensaio"));
  }
  document.getElementById("ensaio-alt").addEventListener("click", () => mudarEnsaio(!ensaioLigado()));
  document.getElementById("ensaio-sair").addEventListener("click", () => mudarEnsaio(false));

  fetch("/api/auth/eu", {cache: "no-store"}).then(r => r.ok ? r.json() : null).then(j => {
    if (!j) return;
    window.omrPapel = j.papel;
    document.body.dataset.papel = j.papel;
    const eu = document.getElementById("hamb-eu");
    if (eu) { eu.textContent = `${j.email} · ${j.papelRotulo}`; eu.hidden = false; }
    document.querySelectorAll("[data-papeis]").forEach(el => { el.hidden = !el.dataset.papeis.split(" ").includes(j.papel); });
    atualizarEnsaio();
    window.omrRotear && window.omrRotear();            // se a pessoa abriu direto uma aba que o papel não vê, volta para a home
  }).catch(() => {});
})();

// Tema claro/escuro: o botão do cabeçalho troca e guarda a escolha (o script no <head> aplica antes de a página aparecer)
document.getElementById("tema")?.addEventListener("click", () => {
  const novo = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = novo;
  try { localStorage.setItem("omr_tema", novo); } catch (e) {}
  window.dispatchEvent(new Event("omr-tema"));
  marcarTema();
});
function marcarTema() {
  const escuro = document.documentElement.dataset.theme === "dark", b = document.getElementById("tema");
  if (b) { b.setAttribute("aria-pressed", String(escuro)); b.setAttribute("aria-label", escuro ? "Tema escuro ligado. Mudar para claro" : "Tema claro ligado. Mudar para escuro"); }
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = escuro ? "#181817" : "#f3f3f1";
}
marcarTema();

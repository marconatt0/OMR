// Abas: #/home e #/omr (sem recarregar a página)
(() => {
  const abas = [...document.querySelectorAll("main > section[data-aba]")];
  const links = [...document.querySelectorAll(".menu-topo a[data-aba]")];
  function abrir() {
    const nome = (location.hash.match(/^#\/(\w+)/) || [])[1];
    const atual = abas.some(a => a.dataset.aba === nome) ? nome : "home";
    abas.forEach(a => { a.hidden = a.dataset.aba !== atual; });
    links.forEach(l => l.toggleAttribute("aria-current", l.dataset.aba === atual) || l.removeAttribute("aria-current"));
    links.forEach(l => { if (l.dataset.aba === atual) l.setAttribute("aria-current", "page"); });
    document.title = atual === "omr" ? "OMR · Mapa" : "OMR · Home / Chamados";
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

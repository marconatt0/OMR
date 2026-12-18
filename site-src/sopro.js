// Aba SoproTest: gestão dos chamados do Portal (porte do app Streamlit "SoproTest" para o OMR). Tudo roda no navegador:
// a planilha vem do Gmail (função /api/sopro/planilha) ou do envio manual, e as bibliotecas pesadas só carregam quando a aba abre.
(() => {
  const raiz = document.getElementById("sopro-app");
  if (!raiz) return;
  const C = window.SoproCalc, L = window.SoproLeitor;
  const CAT = {Resolvido: "#1F9D6B", Aberto: "#E8890C", Cancelado: "#8A94A0"}, SLA = {"NO PRAZO": "#1F9D6B", "FORA DO PRAZO": "#D64545", "SEM SLA": "#B4BBC4"};
  const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  const DATAS = new Set(["Data", "Data Acionamento", "Data Fechamento", "Mês Abertura", "Mês Fechamento"]);
  const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const md = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
  const num = v => v === null || v === undefined || Number.isNaN(v) ? "" : v;
  const barras = n => Math.max(300, 26 * n + 90);

  // ---------- bibliotecas sob demanda
  const carregados = {};
  const lib = src => carregados[src] ||= new Promise((ok, falha) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => falha(new Error("Não consegui carregar " + src)); document.head.appendChild(s); });
  const libsPlanilha = () => Promise.all([lib("vendor/xlsx.full.min.js"), lib("vendor/fflate.js")]);

  // ---------- estado
  let D = null;            // {rows, nome, dataRef, extracao, duplicadas, colunas, desconhecidos}
  let F = null;            // filtros
  let aba = "geral", chat = [], arquivoId = 0;
  const comp = {};         // listas calculadas a cada mudança de filtro
  let pronto = false;

  raiz.innerHTML = `
    <div class="sp-topo">
      <label class="sp-botao">Escolher arquivo<input type="file" id="sp-arq" accept=".xls,.xlsx" hidden></label>
      <span id="sp-origem" class="sp-nota">Carregando a planilha mais recente do portal…</span>
    </div>
    <div id="sp-avisos"></div>
    <div id="sp-corpo" hidden>
      <div class="sp-layout">
        <aside class="sp-filtros"><details id="sp-det" open><summary>Funil de filtros</summary><div id="sp-funil"></div></details></aside>
        <div class="sp-main">
          <p class="sp-nota" id="sp-ref"></p>
          <div class="sp-acoes"><button type="button" class="sp-botao" id="sp-pdf">Baixar resumo deste filtro (PDF)</button></div>
          <div class="sp-abas" role="tablist"></div>
          <div id="sp-conteudo"></div>
        </div>
      </div>
      <button type="button" class="sp-flutuante" id="sp-consultar" title="Ver se uma estação já tem chamado aberto"><span>Consultar estação</span></button>
    </div>
    <div class="sp-chat" id="sp-chat" hidden>
      <div class="sp-chat-topo"><button type="button" id="sp-voltar" aria-label="Voltar ao painel">←</button><h2>Consultar Estação</h2></div>
      <div class="sp-chat-msgs" id="sp-msgs"></div>
      <form class="sp-chat-form" id="sp-form"><input id="sp-pergunta" placeholder="Estação ou ID do chamado…" autocomplete="off" enterkeyhint="send"><button class="sp-botao">Enviar</button></form>
    </div>`;
  const $ = id => document.getElementById(id);
  $("sp-det").open = innerWidth > 900;                       // no celular o funil de filtros começa fechado
  const ABAS = [["geral", "Visão Geral"], ["hist", "Histórico de Resolução"], ["emp", "Eficiência por Empresa"], ["exec", "Resumo Executivo"], ["ninhos", "Ninhos na EV"], ["zel", "Zeladorias"]];
  raiz.querySelector(".sp-abas").innerHTML = ABAS.map(([k, t]) => `<button type="button" role="tab" data-k="${k}">${t}</button>`).join("");

  // ---------- carregar planilha (Gmail ou envio manual)
  async function carregar(u8, nome, origem) {
    try {
      await libsPlanilha();
      const t = await L.lerPlanilha(u8), r = C.carregarDados(t);
      const extracao = C.dataDaExtracao(nome), hoje = new Date();
      D = {...r, nome, extracao, desconhecidos: C.statusDesconhecidos(r.rows), dataRef: extracao != null ? Math.floor(extracao / 864e5) * 864e5 : Date.UTC(hoje.getFullYear(), hoje.getMonth(), hoje.getDate())};
      arquivoId++; chat = [];
      $("sp-origem").innerHTML = origem === "gmail" ? `Planilha mais recente do portal: <b>${esc(nome)}</b>. Para usar outra, escolha o arquivo.` : `Arquivo: <b>${esc(nome)}</b>`;
      $("sp-avisos").innerHTML = (D.duplicadas ? `<p class="sp-aviso">${D.duplicadas} linha(s) repetida(s) na planilha foram descartadas (mesmo ID Sopro e mesma empresa de outra linha).</p>` : "")
        + (D.desconhecidos.length ? `<p class="sp-aviso">Status não reconhecido(s): ${esc(D.desconhecidos.join(", "))}. Foram contados como <b>em aberto</b>; avise para incluí-los na lista de status.</p>` : "");
      iniciarFiltros(); $("sp-corpo").hidden = false; pronto = true; await mostrar();
    } catch (e) { $("sp-avisos").innerHTML = `<p class="sp-erro">Não consegui ler o arquivo <b>${esc(nome)}</b>: ${esc(e.message)}</p>`; }
  }
  $("sp-arq").addEventListener("change", async e => { const f = e.target.files[0]; if (f) await carregar(new Uint8Array(await f.arrayBuffer()), f.name, "manual"); e.target.value = ""; });
  async function doGmail() {
    try {
      const r = await fetch("/api/sopro/planilha"), j = await r.json();
      if (!r.ok) { $("sp-origem").textContent = r.status === 503 ? "Escolha o arquivo extraído do portal (.xls ou .xlsx)." : "Nenhuma planilha do portal no Gmail ainda. Escolha o arquivo. " + (j.erro || ""); return; }
      await libsPlanilha();
      let u8 = Uint8Array.from(atob(j.base64), c => c.charCodeAt(0)), nome = j.nome;
      if (/\.zip$/i.test(nome)) {
        const z = window.fflate.unzipSync(u8), n = Object.keys(z).find(k => /\.xlsx?$/i.test(k));
        if (!n) throw new Error("o .zip do e-mail não tem planilha");
        u8 = z[n]; nome = n.split("/").pop();
      }
      if (!D) await carregar(u8, nome, "gmail");
    } catch (e) { $("sp-origem").textContent = "Não consegui ler o Gmail: " + e.message + ". Escolha o arquivo."; }
  }

  // ---------- filtros (funil: período > regional > empresa > status > SLA > tipo > estações)
  const mesAno = ms => new Date(ms);
  function iniciarFiltros() {
    const datas = D.rows.map(o => o.Data).filter(v => v != null);
    D.mesMin = datas.length ? C.mesIni(Math.min(...datas)) : null; D.mesMax = datas.length ? C.mesIni(Math.max(...datas)) : null;
    D.colReg = ["UF", "Regional"].find(c => D.colunas.includes(c));
    D.temTipo = D.colunas.includes("Tipo");
    D.tipos = D.temTipo ? [...new Set(D.rows.map(o => o.Tipo))].sort() : [];
    F = {ini: D.mesMin, fim: D.mesMax, regional: "TODAS", empresa: "TODAS", status: "TODOS", sla: "TODOS", tipos: new Set(D.tipos), estacoes: []};
    const anos = D.mesMin == null ? [] : Array.from({length: mesAno(D.mesMax).getUTCFullYear() - mesAno(D.mesMin).getUTCFullYear() + 1}, (_, i) => mesAno(D.mesMin).getUTCFullYear() + i);
    const par = (id, rot) => `<div class="sp-par"><select id="${id}m" aria-label="Mês (${rot})">${MESES.map((m, i) => `<option value="${i}">${m}</option>`).join("")}</select><select id="${id}a" aria-label="Ano (${rot})">${anos.map(a => `<option>${a}</option>`).join("")}</select></div>`;
    $("sp-funil").innerHTML = `
      ${D.mesMin != null ? `<label>0. Período de abertura</label><small>De</small>${par("sp-ini", "De")}<small>Até</small>${par("sp-fim", "Até")}<button type="button" class="sp-link" id="sp-todo">↺ Todo o período</button><p class="sp-nota" id="sp-per"></p>` : ""}
      ${D.colReg ? `<label for="sp-reg">1. Regional (Estado)</label><select id="sp-reg"></select>` : ""}
      <label for="sp-emp">2. Empresa prestadora</label><select id="sp-emp"></select>
      <label for="sp-sta">3. Status do chamado</label><select id="sp-sta"></select>
      <label for="sp-sla">4. SLA</label><select id="sp-sla"></select>
      ${D.temTipo ? `<label>5. Tipo de chamado</label><div id="sp-tipos" class="sp-checks"></div>` : ""}
      <label for="sp-est">6. Estações (sites)</label><input id="sp-est" list="sp-lista" placeholder="Todas (digite para escolher)…" autocomplete="off"><datalist id="sp-lista"></datalist><div id="sp-chips" class="sp-chips"></div><small>Deixe vazio para considerar todas.</small>`;
    if (D.mesMin != null) { $("sp-inim").value = mesAno(F.ini).getUTCMonth(); $("sp-inia").value = mesAno(F.ini).getUTCFullYear(); $("sp-fimm").value = mesAno(F.fim).getUTCMonth(); $("sp-fima").value = mesAno(F.fim).getUTCFullYear(); }
    const ao = f => e => { f(e); recalcular(); mostrar(); };
    const periodo = () => {
      let a = Date.UTC(+$("sp-inia").value, +$("sp-inim").value, 1), b = Date.UTC(+$("sp-fima").value, +$("sp-fimm").value, 1);
      if (a > b) [a, b] = [b, a];
      F.ini = Math.max(a, D.mesMin); F.fim = Math.min(b, D.mesMax);
    };
    ["sp-inim", "sp-inia", "sp-fimm", "sp-fima"].forEach(id => $(id)?.addEventListener("change", ao(periodo)));
    $("sp-todo")?.addEventListener("click", ao(() => { F.ini = D.mesMin; F.fim = D.mesMax; $("sp-inim").value = mesAno(F.ini).getUTCMonth(); $("sp-inia").value = mesAno(F.ini).getUTCFullYear(); $("sp-fimm").value = mesAno(F.fim).getUTCMonth(); $("sp-fima").value = mesAno(F.fim).getUTCFullYear(); }));
    $("sp-reg")?.addEventListener("change", ao(e => { F.regional = e.target.value; }));
    $("sp-emp").addEventListener("change", ao(e => { F.empresa = e.target.value; }));
    $("sp-sta").addEventListener("change", ao(e => { F.status = e.target.value; }));
    $("sp-sla").addEventListener("change", ao(e => { F.sla = e.target.value; }));
    $("sp-tipos")?.addEventListener("change", ao(() => { F.tipos = new Set([...$("sp-tipos").querySelectorAll("input:checked")].map(i => i.value)); }));
    $("sp-est").addEventListener("change", ao(e => { const v = e.target.value.trim().toUpperCase(), ok = comp.estacoes.find(x => String(x).toUpperCase() === v); if (ok && !F.estacoes.includes(ok)) F.estacoes.push(ok); e.target.value = ""; }));
    $("sp-chips").addEventListener("click", ao(e => { const b = e.target.closest("button"); if (b) F.estacoes = F.estacoes.filter(x => x !== b.dataset.e); }));
    recalcular();
  }
  const opcoes = (el, lista, atual, todos) => { el.innerHTML = [todos, ...lista].map(v => `<option${v === atual ? " selected" : ""}>${esc(v)}</option>`).join(""); };
  function recalcular() {
    let f0 = D.rows;
    if (D.mesMin != null) { const fimEx = C.somaMeses(F.fim, 1); f0 = f0.filter(o => o.Data != null && o.Data >= F.ini && o.Data < fimEx); $("sp-per").textContent = `Considerando de ${C.fmtMes(F.ini)} a ${C.fmtMes(F.fim)}.`; }
    if (D.colReg) {
      const regs = [...new Set(D.rows.map(o => o[D.colReg]))].sort();
      if (F.regional !== "TODAS" && !regs.includes(F.regional)) F.regional = "TODAS";
      opcoes($("sp-reg"), regs, F.regional, "TODAS");
      if (F.regional !== "TODAS") f0 = f0.filter(o => o[D.colReg] === F.regional);
    }
    const uniq = (rs, c) => [...new Set(rs.map(o => o[c]).filter(v => v != null).map(String))].sort();
    const emps = uniq(f0, "Empresa"); if (F.empresa !== "TODAS" && !emps.includes(F.empresa)) F.empresa = "TODAS"; opcoes($("sp-emp"), emps, F.empresa, "TODAS");
    const f1 = F.empresa === "TODAS" ? f0 : f0.filter(o => o.Empresa === F.empresa);
    const sts = uniq(f1, "Status"); if (F.status !== "TODOS" && !sts.includes(F.status)) F.status = "TODOS"; opcoes($("sp-sta"), sts, F.status, "TODOS");
    const f2 = F.status === "TODOS" ? f1 : f1.filter(o => o.Status === F.status);
    const slas = uniq(f2, "SLA"); if (F.sla !== "TODOS" && !slas.includes(F.sla)) F.sla = "TODOS"; opcoes($("sp-sla"), slas, F.sla, "TODOS");
    const f3 = F.sla === "TODOS" ? f2 : f2.filter(o => o.SLA === F.sla);
    const f4 = D.temTipo ? f3.filter(o => F.tipos.has(o.Tipo)) : f3;
    if ($("sp-tipos")) $("sp-tipos").innerHTML = D.tipos.map(t => `<label><input type="checkbox" value="${esc(t)}"${F.tipos.has(t) ? " checked" : ""}> ${esc(t)}</label>`).join("");
    comp.estacoes = uniq(f4, "Estação"); F.estacoes = F.estacoes.filter(e => comp.estacoes.includes(e));
    $("sp-lista").innerHTML = comp.estacoes.map(e => `<option value="${esc(e)}">`).join("");
    $("sp-chips").innerHTML = F.estacoes.map(e => `<button type="button" data-e="${esc(e)}" title="Remover">${esc(e)} ✕</button>`).join("");
    Object.assign(comp, {f0, f1, f2, f3, f4, final: F.estacoes.length ? f4.filter(o => F.estacoes.includes(o["Estação"])) : f4});
  }

  // ---------- tabelas (clique no título ordena) e downloads
  const TAB = {}; let tabN = 0;
  function tabela(cols, linhas, {limite = 100, fmt = {}} = {}) {
    const id = "t" + (++tabN); TAB[id] = {cols, linhas, limite, fmt, ord: null, asc: true};
    return `<div class="sp-tab" data-id="${id}">${pintar(id)}</div>`;
  }
  function celula(t, c, v) { if (t.fmt[c]) return t.fmt[c](v); return DATAS.has(c) ? (v == null ? "" : (c.startsWith("Mês") ? C.fmtMes(v) : C.fmtData(v, ""))) : num(v); }
  function pintar(id) {
    const t = TAB[id]; let ls = t.linhas;
    if (t.ord) ls = [...ls].sort((a, b) => { const x = a[t.ord], y = b[t.ord]; return (x == null) - (y == null) || (x < y ? -1 : x > y ? 1 : 0) * (t.asc ? 1 : -1); });
    const vis = ls.slice(0, t.limite);
    return `<div class="sp-rolagem"><table><thead><tr>${t.cols.map(c => `<th data-c="${esc(c)}">${esc(c)}${t.ord === c ? (t.asc ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>${vis.map(r => `<tr>${t.cols.map(c => `<td>${esc(celula(t, c, r[c]))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
      + (ls.length > t.limite ? `<button type="button" class="sp-link" data-mais="${id}">Mostrar mais (${t.limite} de ${ls.length})</button>` : "");
  }
  raiz.addEventListener("click", e => {
    const th = e.target.closest("th[data-c]"), mais = e.target.closest("[data-mais]");
    const caixa = e.target.closest(".sp-tab"); if (!caixa) return;
    const t = TAB[caixa.dataset.id];
    if (th) { t.asc = t.ord === th.dataset.c ? !t.asc : true; t.ord = th.dataset.c; }
    else if (mais) t.limite += 200; else return;
    caixa.innerHTML = pintar(caixa.dataset.id);
  });
  const iso = ms => { const d = new Date(ms), s = d.toISOString(); return d.getUTCHours() + d.getUTCMinutes() + d.getUTCSeconds() ? s.slice(0, 10) + " " + s.slice(11, 19) : s.slice(0, 10); };
  function baixar(nome, blob) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
  function csv(nome, cols, linhas) {
    const cel = (c, v) => { v = v == null ? "" : DATAS.has(c) ? iso(v) : v; v = String(v); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    baixar(nome, new Blob(["\uFEFF" + [cols.join(";"), ...linhas.map(r => cols.map(c => cel(c, r[c])).join(";"))].join("\r\n")], {type: "text/csv"}));
  }
  const botaoCsv = (rot, nome, cols, linhas) => { const id = "c" + (++tabN); TAB[id] = {nome, cols, linhas}; return `<button type="button" class="sp-botao" data-csv="${id}">${rot}</button>`; };
  raiz.addEventListener("click", e => { const b = e.target.closest("[data-csv]"); if (b) { const t = TAB[b.dataset.csv]; csv(t.nome, t.cols, t.linhas); } });

  // ---------- gráficos (Plotly)
  const tema = () => { const s = getComputedStyle(document.documentElement), esc_ = document.documentElement.dataset.theme === "dark"; return {texto: s.getPropertyValue("--text-primary").trim() || s.getPropertyValue("--tinta").trim() || "#1a1a1a", suave: esc_ ? "#a9a7a1" : "#5f6368", grade: esc_ ? "#34332f" : "#e8e9ec", papel: esc_ ? "#242423" : "#ffffff"}; };
  const PALETA = ["#2F6FDE", "#E8890C", "#17A398", "#D64545", "#7A869A", "#B58A00"];
  const layout = (extra = {}) => { const t = tema(), eixo = {automargin: true, gridcolor: t.grade, zeroline: false, showline: false, ticks: "", tickfont: {size: 12, color: t.suave}, title: {font: {size: 12, color: t.suave}, standoff: 8}};
    const {xaxis, yaxis, ...resto} = extra, mescla = (o, e) => ({...o, ...e, title: typeof e?.title === "string" ? {text: e.title, font: o.title.font, standoff: 8} : (e?.title ?? o.title)});
    return {colorway: PALETA, paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: {family: getComputedStyle(document.body).fontFamily, color: t.texto, size: 13}, dragmode: false, bargap: 0.28, hoverlabel: {bgcolor: t.papel, bordercolor: t.grade, font: {size: 13, color: t.texto}},
    legend: {orientation: "h", yref: "paper", yanchor: "bottom", y: 1.02, xanchor: "left", x: 0, font: {size: 12}, tracegroupgap: 4}, margin: {l: 4, r: 12, t: 34, b: 4},
    xaxis: mescla(eixo, xaxis), yaxis: mescla(eixo, yaxis), ...resto}; };
  const graficos = [];
  // título e subtítulo viram HTML (cartão), o Plotly só desenha o gráfico
  const graf = (data, lay) => { const id = "g" + graficos.length, tt = String(lay.title?.text || ""), [tit, sub] = tt.split(/<br>\s*<sup>/), subt = sub ? sub.replace("</sup>", "") : "";
    if (lay.title) delete lay.title; graficos.push([id, data, lay]);
    return `<figure class="sp-card">${tit ? `<figcaption><h4>${tit}</h4>${subt ? `<span>${subt}</span>` : ""}</figcaption>` : ""}<div class="sp-graf" id="${id}" role="img" aria-label="${esc(tit || "Gráfico")}"></div></figure>`; };
  const BOTOES = ["lasso2d", "select2d", "autoScale2d", "zoom2d", "pan2d", "zoomIn2d", "zoomOut2d", "resetScale2d", "hoverClosestCartesian", "hoverCompareCartesian"];
  async function desenhar() { await lib("vendor/plotly.min.js"); for (const [id, d, l] of graficos.splice(0)) { const el = $(id); if (!el) continue;
      d.forEach(t => { if (t.type === "bar") { t.marker = {line: {width: 0}, ...t.marker}; if (t.text && !t.textposition) { t.textposition = "outside"; t.cliponaxis = false; t.textfont = {size: 12}; } } else if (t.type === "scatter" && t.mode?.includes("lines")) { t.line = {width: 3, ...t.line}; if (t.mode.includes("markers")) t.marker = {size: 7, ...t.marker}; } else if (t.type === "sunburst" || t.type === "treemap") t.marker = {...t.marker, line: {width: 2, color: tema().papel}}; });
      Plotly.newPlot(el, d, l, {responsive: true, displaylogo: false, modeBarButtonsToRemove: BOTOES, toImageButtonOptions: {filename: "im-sopro", scale: 2}}); } }
  const grupo = (rows, f) => { const m = new Map(); rows.forEach(o => { const k = f(o); (m.get(k) || m.set(k, []).get(k)).push(o); }); return m; };
  const curto = n => String(n).length <= 20 ? n : String(n).slice(0, 19) + "…";
  const cartoes = itens => `<div class="sp-metricas">${itens.map(([t, v, s, aj]) => `<div class="sp-metrica" ${aj ? `title="${esc(aj)}"` : ""}><small>${esc(t)}</small><b>${esc(v)}</b>${s ? `<span>${esc(s)}</span>` : ""}</div>`).join("")}</div>`;
  const RdYlGn = [[0, "#D64545"], [0.5, "#F2C14E"], [1, "#1F9D6B"]], ESCALAS = {Reds: [[0, "#F6C9C2"], [1, "#B3261E"]], Greens: [[0, "#BFE5D2"], [1, "#16694A"]]};
  const fmt1 = v => v == null ? "—" : v.toFixed(1);

  // ---------- as seis abas
  const SECOES = {geral, hist: histAba, emp: empAba, exec: execAba, ninhos: () => ranking("Ninhos", "Reds", o => /Insetos Ou Ninhos/i.test(String(o["Descrição"])), "Sites com Maior Incidência de Ninhos", "Sites que mais geram chamado de ninhos", "pn"),
    zel: () => ranking("Zeladoria", "Greens", o => /Zeladoria/i.test(String(o.Tipo)), "Sites com Maior Incidência de Problemas de Zeladoria", "Monitore as estações que mais demandaram serviços de zeladoria no histórico recente.", "pz")};
  const PER = {pn: 3, pz: 3};
  async function mostrar() {
    if (!pronto) return;
    raiz.querySelectorAll(".sp-abas button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.k === aba)));
    const ref = D.extracao != null ? `Dados extraídos em <b>${C.fmtData(D.extracao)} ${new Date(D.extracao).toISOString().slice(11, 16)}</b>` : `Dias em aberto contados até hoje, <b>${C.fmtData(D.dataRef)}</b> (o nome do arquivo não traz a data da extração)`;
    $("sp-ref").innerHTML = `${ref} · ${comp.final.length} chamados no filtro atual`;
    const alvo = $("sp-conteudo");
    if (!comp.final.length) { alvo.innerHTML = `<p class="sp-aviso">Nenhum chamado encontrado com os filtros selecionados.</p>`; return; }
    graficos.length = 0;
    alvo.innerHTML = SECOES[aba]();
    await desenhar();
  }
  raiz.querySelector(".sp-abas").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { aba = b.dataset.k; mostrar(); } });
  raiz.addEventListener("input", e => { if (e.target.id === "sp-vol") { $("sp-vol-v").textContent = e.target.value; clearTimeout(mostrar.t); mostrar.t = setTimeout(mostrar, 200); } });
  addEventListener("omr-tema", () => { if (pronto) mostrar(); });

  function geral() {
    const d = comp.final, n = d.length, cat = c => d.filter(o => o.Categoria === c).length, no = d.filter(o => o.SLA === "NO PRAZO").length, med = d.filter(o => o.SLA !== "SEM SLA").length;
    const md_ = C.mediana(d.map(o => o["Dias p/ Resolver"]));
    let h = "<h3>Resumo do filtro atual</h3>" + cartoes([["Total de chamados", n], ["% Em aberto", C.pct(cat("Aberto"), n).toFixed(1) + "%", cat("Aberto") + " chamados"], ["% Resolvidos", C.pct(cat("Resolvido"), n).toFixed(1) + "%", cat("Resolvido") + " chamados"],
      ["% Cancelados", C.pct(cat("Cancelado"), n).toFixed(1) + "%", cat("Cancelado") + " chamados"], ["% SLA (no prazo)", C.pct(no, med).toFixed(1) + "%", "", "Chamados com bolinha verde ÷ chamados com bolinha verde ou vermelha."],
      ["Mediana p/ resolver", md_ != null ? Math.round(md_) + " dias" : "—", "", "Dias entre a abertura e a data de fechamento dos chamados concluídos/fechados."]]);
    // status: categoria > status
    const porCat = grupo(d, o => o.Categoria), ids = [], labels = [], pais = [], vals = [], cores = [];
    [...porCat].forEach(([c, l]) => { ids.push(c); labels.push(c); pais.push(""); vals.push(l.length); cores.push(CAT[c]); [...grupo(l, o => o.Status)].forEach(([s, x]) => { ids.push(c + "/" + s); labels.push(s); pais.push(c); vals.push(x.length); cores.push(CAT[c]); }); });
    h += `<div class="sp-duas"><div><h4>Status dos chamados</h4>${graf([{type: "sunburst", ids, labels, parents: pais, values: vals, branchvalues: "total", marker: {colors: cores}, textinfo: "label+percent root"}], layout({margin: {l: 8, r: 8, t: 20, b: 8}}))}</div>`;
    if (D.temTipo) {
      const tipos = [...new Set(d.map(o => o.Tipo))].sort();
      h += `<div><h4>SLA por tipo de chamado</h4>${graf(["NO PRAZO", "FORA DO PRAZO", "SEM SLA"].filter(s => d.some(o => o.SLA === s)).map(s => ({type: "bar", name: s, x: tipos, y: tipos.map(t => d.filter(o => o.Tipo === t && o.SLA === s).length), marker: {color: SLA[s]}})), layout({barmode: "stack", margin: {l: 8, r: 8, t: 20, b: 40}}))}</div>`;
    }
    h += "</div>";
    const top = [...grupo(d, o => o["Estação"])].sort((a, b) => b[1].length - a[1].length).slice(0, 30).map(x => x[0]), ordem = top.slice().reverse();
    h += `<h3>Distribuição de status por estação (top 30 em volume)</h3>` + graf(["Resolvido", "Aberto", "Cancelado"].map(c => {
      const y = ordem, x = y.map(e => d.filter(o => o["Estação"] === e && o.Categoria === c).length), tot = y.map(e => d.filter(o => o["Estação"] === e).length);
      return {type: "bar", orientation: "h", name: c, x, y, marker: {color: CAT[c]}, text: x.map((v, i) => v ? (v / tot[i] * 100).toFixed(1) + "%" : ""), textposition: "inside"};
    }), layout({barmode: "stack", height: barras(top.length), yaxis: {automargin: true, type: "category"}}));
    const rel = C.resumoPorGrupo(d, "Estação", D.dataRef).sort((a, b) => b.Total - a.Total), cols = Object.keys(rel[0] || {});
    h += `<h3>Relatório por estação</h3>${tabela(cols, rel)}${botaoCsv("Baixar relatório (CSV)", "relatorio.csv", cols, rel)}`;
    const colsD = D.colunas.filter(c => c !== "__i");
    h += `<details><summary>Ver dados detalhados deste filtro</summary>${tabela(colsD, d)}${botaoCsv("Baixar dados detalhados - " + F.empresa + " (CSV)", "dados_detalhados_" + F.empresa.replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") + ".csv", colsD, d)}</details>`;
    return h;
  }

  const linhaMes = (hist, ys, titulo, extra = {}) => graf(ys, layout({title: {text: titulo}, hovermode: "x unified", ...extra}));
  function histAba() {
    const d = comp.final, hist = C.historicoMensal(d, D.mesMin != null ? F.ini : null, D.mesMin != null ? F.fim : null);
    let h = `<h3>Histórico de resolução</h3><p>Chamados abertos por mês (data de abertura) comparados com os resolvidos e cancelados (data de fechamento). O backlog acumulado mostra se a fila está crescendo ou diminuindo.</p>`;
    if (!hist.length) return h + `<p class="sp-aviso">Sem dados suficientes para montar o histórico.</p>`;
    const x = hist.map(r => new Date(r["Mês"]).toISOString().slice(0, 10)), y = c => hist.map(r => r[c]);
    h += graf([{type: "bar", name: "Abertos", x, y: y("Abertos"), marker: {color: CAT.Aberto}}, {type: "bar", name: "Resolvidos", x, y: y("Resolvidos"), marker: {color: CAT.Resolvido}}, {type: "bar", name: "Cancelados", x, y: y("Cancelados"), marker: {color: CAT.Cancelado}},
      {type: "scatter", mode: "lines+markers", name: "Backlog acumulado", x, y: y("Backlog Acumulado"), yaxis: "y2", line: {color: "#E74C3C", width: 3}}],
      layout({title: {text: "Abertos x Resolvidos x Cancelados por mês"}, barmode: "group", hovermode: "x unified", xaxis: {tickformat: "%m/%Y", automargin: true}, yaxis: {title: "Chamados no mês", automargin: true}, yaxis2: {title: "Backlog acumulado", overlaying: "y", side: "right"}}));
    h += `<div class="sp-duas"><div>${graf([{type: "scatter", mode: "lines+markers", name: "Mediana", x, y: y("Mediana Dias Resolução"), line: {color: "#2F6FDE", width: 3}}, {type: "scatter", mode: "lines", name: "Média", x, y: y("Média Dias Resolução"), line: {color: "#2F6FDE", dash: "dot"}}], layout({title: {text: "Dias para resolver, por mês"}, hovermode: "x unified", xaxis: {tickformat: "%m/%Y", automargin: true}}))}</div>
      <div>${graf([{type: "scatter", mode: "lines+markers", name: "% resolvidos", x, y: y("% Resolvidos s/ Abertos")}], layout({title: {text: "Resolvidos ÷ abertos no mês (%)"}, xaxis: {tickformat: "%m/%Y", automargin: true}, shapes: [{type: "line", xref: "paper", x0: 0, x1: 1, y0: 100, y1: 100, line: {dash: "dash", color: "#8A94A0"}}], annotations: [{xref: "paper", x: 1, y: 100, text: "100% = fila estável", showarrow: false, yanchor: "bottom", xanchor: "right"}]}))}</div></div>`;
    const res = d.filter(o => o.Categoria === "Resolvido" && o["Dias p/ Resolver"] != null);
    if (res.length && D.temTipo) {
      const dias = res.map(o => o["Dias p/ Resolver"]).sort((a, b) => a - b), n = dias.length;
      const marcos = [30, 60, 90].map(k => `${k}d: ${(dias.filter(v => v <= k).length / n * 100).toFixed(0)}%`).join(" · ");
      h += `<div class="sp-duas"><div>${graf([...grupo(res, o => o.Tipo)].sort().map(([t, l]) => ({type: "box", name: t, y: l.map(o => o["Dias p/ Resolver"]), boxpoints: false})), layout({title: {text: "Dias para resolver, por tipo"}, showlegend: false}))}</div>
        <div>${graf([{type: "scatter", mode: "lines", x: dias, y: dias.map((_, i) => (i + 1) / n * 100)}], layout({title: {text: "% resolvidos até X dias<br><sup>" + marcos + "</sup>"}, xaxis: {title: "Dias", automargin: true}, yaxis: {title: "% Resolvidos", automargin: true}, shapes: [30, 60, 90].map(k => ({type: "line", yref: "paper", x0: k, x1: k, y0: 0, y1: 1, line: {dash: "dot", color: "#8A94A0"}}))}))}</div></div>`;
    }
    const ab = d.filter(o => o.Categoria === "Aberto");
    if (ab.length) {
      const col = D.temTipo ? "Tipo" : "Status", faixa = o => C.faixaAging(o.Data == null ? null : C.dias(D.dataRef, o.Data));
      h += `<h3>Idade do backlog em aberto</h3>` + graf([...grupo(ab, o => o[col])].sort().map(([t, l]) => ({type: "bar", name: t, x: C.FAIXAS_AGING, y: C.FAIXAS_AGING.map(f => l.filter(o => faixa(o) === f).length)})), layout({barmode: "stack", title: {text: `${ab.length} em aberto, por idade`}}));
    }
    const colsH = Object.keys(hist[0]);
    h += `<details><summary>Tabela do histórico mensal</summary>${tabela(colsH, hist)}</details>`;
    const inc = C.fechamentoAntesDaAbertura(d);
    if (inc.length) h += `<details><summary>Inconsistências da planilha: ${inc.length} chamado(s) fechado(s) antes da abertura</summary><p class="sp-nota">Ficam fora do tempo de resolução, mas contam como fechados no mês da data de fechamento.</p>${tabela(["ID Sopro", "Estação", "Status", "Empresa", "Data", "Data Fechamento"].filter(c => D.colunas.includes(c)), inc)}</details>`;
    return h;
  }

  function empAba() {
    let base = comp.f0;
    if (D.temTipo) base = base.filter(o => F.tipos.has(o.Tipo));
    if (F.estacoes.length) base = base.filter(o => F.estacoes.includes(o["Estação"]));
    const vol = +($("sp-vol")?.value || 20);
    let h = `<h3>Eficiência das empresas prestadoras</h3><p>O <b>índice de eficiência</b> (0-100) combina: 40% taxa de resolução (resolvidos ÷ chamados não cancelados), 30% SLA no prazo e 30% rapidez (mediana de dias para resolver, comparada entre as empresas exibidas).</p>`;
    if (F.empresa !== "TODAS" || F.status !== "TODOS" || F.sla !== "TODOS") h += `<p class="sp-aviso">Os filtros de empresa, status e SLA não se aplicam a esta aba, para que todas as empresas sejam comparadas sobre a mesma base de chamados.</p>`;
    h += `<label class="sp-slider">Volume mínimo de chamados para entrar no ranking: <b id="sp-vol-v">${vol}</b><input type="range" id="sp-vol" min="1" max="200" value="${vol}"></label>`;
    let emp = C.resumoPorGrupo(base, "Empresa", D.dataRef).filter(r => r.Total >= vol);
    if (!emp.length) return h + `<p class="sp-aviso">Nenhuma empresa atinge o volume mínimo selecionado.</p>`;
    const sc = C.calcularScore(emp); emp.forEach((r, i) => { r["Índice de Eficiência"] = sc[i]; });
    emp.sort((a, b) => b["Índice de Eficiência"] - a["Índice de Eficiência"]);
    const ordem = emp.map(r => r.Empresa), rev = ordem.slice().reverse(), ms = emp[0], pior = emp[emp.length - 1];
    h += cartoes([["Empresas no ranking", emp.length], ["Mais eficiente", ms.Empresa, "índice " + fmt1(ms["Índice de Eficiência"])], ["Menos eficiente", pior.Empresa, "índice " + fmt1(pior["Índice de Eficiência"])]]);
    const eixo = (n, ex = {}) => ({automargin: true, type: "category", tickvals: rev, ticktext: rev.map(curto), ...ex});
    h += graf([{type: "bar", orientation: "h", x: emp.map(r => r["Índice de Eficiência"]), y: ordem, text: emp.map(r => r["Índice de Eficiência"]), marker: {color: emp.map(r => r["Índice de Eficiência"]), colorscale: RdYlGn, cmin: 0, cmax: 100}}], layout({title: {text: "Índice de eficiência por empresa"}, height: barras(emp.length), yaxis: {automargin: true, categoryorder: "total ascending", tickvals: ordem, ticktext: ordem.map(curto)}}));
    h += `<div class="sp-duas"><div>${graf([["% Resolução", "#1F9D6B"], ["% SLA No Prazo", "#2F6FDE"]].map(([c, cor]) => ({type: "bar", orientation: "h", name: c, x: rev.map(e => emp.find(r => r.Empresa === e)[c]), y: rev, marker: {color: cor}})), layout({title: {text: "Taxa de resolução x SLA no prazo"}, barmode: "group", height: barras(2 * ordem.length), yaxis: eixo()}))}</div>
      <div>${graf([{type: "scatter", mode: "markers", x: emp.map(r => r["Mediana Dias Resolução"]), y: emp.map(r => r["% Resolução"]), text: ordem, hovertemplate: "%{text}<br>mediana %{x} dias<br>resolução %{y}%<extra></extra>", marker: {size: emp.map(r => r.Total), sizemode: "area", sizeref: 2 * Math.max(...emp.map(r => r.Total)) / 60 ** 2, color: emp.map(r => r["% SLA No Prazo"]), colorscale: RdYlGn, showscale: true, colorbar: {title: "% SLA"}}}], layout({title: {text: "Rapidez × resolução (bolha = volume)"}, xaxis: {title: "Mediana Dias Resolução", automargin: true}, yaxis: {title: "% Resolução", automargin: true}}))}</div></div>`;
    const bEmp = base.filter(o => ordem.includes(o.Empresa));
    h += `<div class="sp-duas"><div>${graf(["Resolvido", "Aberto", "Cancelado"].map(c => ({type: "bar", orientation: "h", name: c, x: rev.map(e => bEmp.filter(o => o.Empresa === e && o.Categoria === c).length), y: rev, marker: {color: CAT[c]}})), layout({title: {text: "Situação dos chamados por empresa"}, barmode: "stack", height: barras(ordem.length), yaxis: eixo()}))}</div>
      <div>${graf(rev.map(e => ({type: "box", orientation: "h", name: curto(e), x: bEmp.filter(o => o.Empresa === e && o["Dias p/ Resolver"] != null).map(o => o["Dias p/ Resolver"]), boxpoints: false})), layout({title: {text: "Dias para resolver, por empresa"}, showlegend: false, height: barras(ordem.length)}))}</div></div>`;
    const escolhidas = comp.empEscolhidas ? comp.empEscolhidas.filter(e => ordem.includes(e)) : ordem.slice(0, 5);
    h += `<h3>Evolução mensal por empresa</h3><div class="sp-checks" id="sp-empchk">${ordem.map(e => `<label><input type="checkbox" value="${esc(e)}"${escolhidas.includes(e) ? " checked" : ""}> ${esc(e)}</label>`).join("")}</div>`;
    if (escolhidas.length) {
      const bh = base.filter(o => escolhidas.includes(o.Empresa));
      let rh = bh.filter(o => o.Categoria === "Resolvido" && o["Mês Fechamento"] != null);
      if (D.mesMin != null) rh = rh.filter(o => o["Mês Fechamento"] >= F.ini && o["Mês Fechamento"] <= F.fim);
      const serie = f => escolhidas.map(e => { const por = [...grupo(rh.filter(o => o.Empresa === e), o => o["Mês Fechamento"])].sort((a, b) => a[0] - b[0]); return {type: "scatter", mode: "lines+markers", name: e, x: por.map(p => new Date(p[0]).toISOString().slice(0, 10)), y: por.map(p => f(p[1]))}; });
      h += `<div class="sp-duas"><div>${graf(serie(l => l.length), layout({title: {text: "Chamados resolvidos por mês"}, xaxis: {tickformat: "%m/%Y", automargin: true}}))}</div><div>${graf(serie(l => C.mediana(l.map(o => o["Dias p/ Resolver"]))), layout({title: {text: "Mediana de dias para resolver"}, xaxis: {tickformat: "%m/%Y", automargin: true}}))}</div></div>`;
      if (D.temTipo) {
        const tipos = [...new Set(bh.map(o => o.Tipo))].sort(), g = C.resumoPorGrupo(bh, ["Empresa", "Tipo"], D.dataRef);
        const z = escolhidas.slice().sort().map(e => tipos.map(t => g.find(r => r.Empresa === e && r.Tipo === t)?.["% Resolução"] ?? null));
        h += graf([{type: "heatmap", x: tipos, y: escolhidas.slice().sort(), z, text: z.map(l => l.map(v => v == null ? "" : v.toFixed(0))), texttemplate: "%{text}", colorscale: RdYlGn, zmin: 0, zmax: 100}], layout({title: {text: "% de resolução: empresa × tipo"}, yaxis: {automargin: true, tickvals: escolhidas.slice().sort(), ticktext: escolhidas.slice().sort().map(curto)}}));
      }
    }
    const colsE = Object.keys(emp[0]);
    return h + `<h3>Tabela de indicadores por empresa</h3>${tabela(colsE, emp)}${botaoCsv("Baixar indicadores por empresa (CSV)", "eficiencia_empresas.csv", colsE, emp)}`;
  }
  raiz.addEventListener("change", e => { if (e.target.closest("#sp-empchk")) { comp.empEscolhidas = [...$("sp-empchk").querySelectorAll("input:checked")].map(i => i.value); mostrar(); } });

  function execAba() {
    const d = comp.final, hist = C.historicoMensal(d, D.mesMin != null ? F.ini : null, D.mesMin != null ? F.fim : null);
    let emp = C.resumoPorGrupo(d, "Empresa", D.dataRef).filter(r => r.Total >= 20);
    const sc = C.calcularScore(emp); emp.forEach((r, i) => { r["Índice de Eficiência"] = sc[i]; });
    const tipoRes = D.temTipo ? C.resumoPorGrupo(d, "Tipo", D.dataRef) : [], estRes = C.resumoPorGrupo(d, "Estação", D.dataRef);
    const abertos = d.filter(o => o.Categoria === "Aberto").map(o => ({...o, "Idade (dias)": C.dias(D.dataRef, o.Data)}));
    const dest = C.compararTrimestres(hist, D.dataRef);
    if (abertos.length) { const m90 = abertos.filter(o => o["Idade (dias)"] > 90).length; dest.push(`Existem **${abertos.length}** chamados em aberto; **${m90}** (${C.pct(m90, abertos.length).toFixed(0)}%) têm mais de 90 dias.`); }
    if (emp.length > 1) {
      const e = emp.slice().sort((a, b) => b["Índice de Eficiência"] - a["Índice de Eficiência"]), mb = emp.slice().sort((a, b) => b.Abertos - a.Abertos)[0];
      dest.push(`Empresa mais eficiente (≥20 chamados): **${e[0].Empresa}** (índice ${fmt1(e[0]["Índice de Eficiência"])}); menos eficiente: **${e[e.length - 1].Empresa}** (índice ${fmt1(e[e.length - 1]["Índice de Eficiência"])}).`);
      dest.push(`Maior backlog: **${mb.Empresa}** com ${mb.Abertos} chamados em aberto (${mb["Backlog +90 dias"]} com +90 dias).`);
    }
    if (tipoRes.some(r => r["Mediana Dias Resolução"] != null)) { const l = tipoRes.filter(r => r["Mediana Dias Resolução"] != null).sort((a, b) => b["Mediana Dias Resolução"] - a["Mediana Dias Resolução"])[0]; dest.push(`Tipo mais lento para resolver: **${l.Tipo}** (mediana ${Math.round(l["Mediana Dias Resolução"])} dias).`); }
    dest.push(`**${estRes.filter(r => r.Total >= 5).length}** estações tiveram 5 ou mais chamados no período (reincidência).`);
    const mac = C.mediana(d.map(o => o["Dias p/ Acionar"])); if (mac != null) dest.push(`Tempo mediano entre abertura e acionamento da empresa: **${Math.round(mac)} dia(s)**.`);
    let h = `<h3>Resumo executivo</h3><ul>${dest.map(x => `<li>${md(x)}</li>`).join("")}</ul><div class="sp-duas"><div><b>Resumo por tipo de chamado</b>${tipoRes.length ? tabela(["Tipo", "Total", "Resolvidos", "Abertos", "Cancelados", "% Resolução", "% SLA No Prazo", "Mediana Dias Resolução"], tipoRes) : ""}</div>`;
    if (D.colunas.includes("Descrição")) { const ds = C.resumoPorGrupo(d, "Descrição", D.dataRef).sort((a, b) => b.Total - a.Total).slice(0, 15); h += `<div><b>Top 15 problemas mais recorrentes</b>${tabela(["Descrição", "Total", "Abertos", "% Resolução", "Mediana Dias Resolução"], ds)}</div>`; }
    h += "</div>";
    if (D.colunas.includes("Descrição") && D.temTipo) {
      const ids = ["Todos"], lab = ["Todos"], pai = [""], val = [d.length];
      [...grupo(d, o => o.Tipo)].sort().forEach(([t, l]) => { ids.push(t); lab.push(t); pai.push("Todos"); val.push(l.length); [...grupo(l, o => o["Descrição"])].sort().forEach(([x, y]) => { ids.push(t + "/" + x); lab.push(x); pai.push(t); val.push(y.length); }); });
      h += graf([{type: "treemap", ids, labels: lab, parents: pai, values: val, branchvalues: "total", textinfo: "label+value"}], layout({title: {text: "Mapa de problemas: tipo → descrição"}, height: 500}));
    }
    const crit = abertos.sort((a, b) => b["Idade (dias)"] - a["Idade (dias)"]);
    h += `<div class="sp-duas"><div><b>Estações mais reincidentes</b>${tabela(["Estação", "Total", "Abertos", "Resolvidos", "% Resolução", "Idade Média Backlog (dias)"], estRes.slice().sort((a, b) => b.Total - a.Total).slice(0, 20))}</div>
      <div><b>Chamados abertos há mais tempo</b>${tabela(["ID Sopro", "Data", "Estação", "Tipo", "Descrição", "Empresa", "Status", "Idade (dias)"].filter(c => c in (crit[0] || {})), crit.slice(0, 20))}</div></div>`;
    const dts = d.map(o => o.Data).filter(v => v != null);
    TAB.excel = {dest, hist, emp, tipoRes, estRes, abertos: crit, d, kpis: [["Período inicial", C.fmtData(Math.min(...dts))], ["Período final", C.fmtData(Math.max(...dts))], ["Total de chamados", d.length], ["Em aberto", abertos.length], ["Resolvidos", d.filter(o => o.Categoria === "Resolvido").length], ["Cancelados", d.filter(o => o.Categoria === "Cancelado").length], ["% SLA no prazo", C.pct(d.filter(o => o.SLA === "NO PRAZO").length, d.filter(o => o.SLA !== "SEM SLA").length).toFixed(1) + "%"], ["Mediana dias p/ resolver", C.mediana(d.map(o => o["Dias p/ Resolver"])) ?? ""], ["Backlog com +90 dias", abertos.filter(o => o["Idade (dias)"] > 90).length]]};
    return h + `<button type="button" class="sp-botao" id="sp-excel">Baixar relatório completo (Excel)</button>`;
  }
  raiz.addEventListener("click", async e => {
    if (!e.target.closest("#sp-excel")) return;
    const t = TAB.excel, X = window.XLSX, wb = X.utils.book_new();
    const tabelaXls = (nome, rows, cols) => { cols = cols || (rows[0] ? Object.keys(rows[0]).filter(c => c !== "__i") : []); const ws = X.utils.aoa_to_sheet([cols, ...rows.map(r => cols.map(c => { const v = r[c]; return v == null ? "" : DATAS.has(c) ? (c.startsWith("Mês") ? C.fmtMes(v) : C.fmtData(v, "")) : v; }))]); ws["!cols"] = cols.map(c => ({wch: Math.min(Math.max(String(c).length + 2, 12), 50)})); X.utils.book_append_sheet(wb, ws, nome.slice(0, 31)); };
    tabelaXls("Resumo", t.kpis.map(([a, b]) => ({Indicador: a, Valor: b}))); tabelaXls("Destaques", t.dest.map(x => ({Destaques: x.replace(/\*\*/g, "")}))); tabelaXls("Histórico Mensal", t.hist);
    tabelaXls("Por Empresa", t.emp.slice().sort((a, b) => b["Índice de Eficiência"] - a["Índice de Eficiência"])); tabelaXls("Por Tipo", t.tipoRes); tabelaXls("Por Estação", t.estRes.slice().sort((a, b) => b.Total - a.Total));
    tabelaXls("Backlog em Aberto", t.abertos); tabelaXls("Dados Filtrados", t.d);
    X.writeFile(wb, `relatorio_sopro_${new Date(D.dataRef).toISOString().slice(0, 10).replace(/-/g, "")}.xlsx`);
  });

  // ninhos e zeladoria: ranking de estações num período
  function ranking(titulo, escala, filtro, tit, sub, chave) {
    const meses = {"Últimos 3 meses": 3, "Últimos 6 meses": 6, "Últimos 12 meses": 12};
    const ign = [["status", F.status !== "TODOS"], ["SLA", F.sla !== "TODOS"], ["tipo", D.temTipo && F.tipos.size !== D.tipos.length], ["estações", F.estacoes.length > 0]].filter(x => x[1]).map(x => x[0]);
    let h = `<h3>${tit}</h3><p>${sub}</p>` + (ign.length ? `<p class="sp-aviso">Os filtros de ${ign.length > 1 ? ign.slice(0, -1).join(", ") + " e " + ign[ign.length - 1] : ign[0]} da barra lateral não se aplicam a esta aba: ela mostra todos os casos do período, da regional e da empresa escolhidos.</p>` : "");
    const base = comp.f1, datas = base.map(o => o.Data).filter(v => v != null);
    if (!datas.length) return h + `<p class="sp-erro">Não foi possível ler as datas da planilha para gerar este relatório.</p>`;
    const per = Object.keys(meses).find(k => meses[k] === PER[chave]) || "Últimos 3 meses";
    h += `<div class="sp-radio" data-per="${chave}"><span>Selecione o período de análise:</span>${Object.keys(meses).map(k => `<label><input type="radio" name="${chave}" value="${meses[k]}"${k === per ? " checked" : ""}> ${k}</label>`).join("")}</div>`;
    const base_ = Math.max(...datas), dt = new Date(base_), corte = (() => { const t = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() - PER[chave], 1)); const ult = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(dt.getUTCDate(), ult), dt.getUTCHours(), dt.getUTCMinutes(), dt.getUTCSeconds()); })();
    const sel = base.filter(o => o.Data != null && o.Data >= corte && filtro(o));
    if (!sel.length) return h + `<p class="sp-ok">Nenhum chamado de ${titulo} encontrado no período selecionado.</p>`;
    const rk = [...grupo(sel, o => o["Estação"])].map(([e, l]) => ({"Estação": e, "Casos Registrados": l.length, "Em Aberto": l.filter(o => o.Categoria === "Aberto").length, "Resolvidos": l.filter(o => o.Categoria === "Resolvido").length, "Último Registro": C.fmtData(Math.max(...l.map(o => o.Data)))})).sort((a, b) => b["Casos Registrados"] - a["Casos Registrados"]);
    h += cartoes([["Chamados no período", sel.length], ["Estações afetadas", rk.length], ["Reincidentes (2+ chamados)", rk.filter(r => r["Casos Registrados"] >= 2).length], ["Em aberto", sel.filter(o => o.Categoria === "Aberto").length]]);
    const top = rk.slice(0, 30).reverse();
    h += `<div class="sp-duas sp-1-2"><div><b>Ranking (desde ${C.fmtData(corte)} até ${C.fmtData(base_)})</b>${tabela(Object.keys(rk[0]), rk)}</div><div>${graf([{type: "bar", orientation: "h", x: top.map(r => r["Casos Registrados"]), y: top.map(r => r["Estação"]), text: top.map(r => r["Casos Registrados"]), marker: {color: top.map(r => r["Casos Registrados"]), colorscale: ESCALAS[escala] || escala}}], layout({title: {text: `Top 30 estações (${per})`}, height: barras(top.length), yaxis: {automargin: true, type: "category"}}))}</div></div>`;
    const tend = [...grupo(sel.filter(o => o.Categoria === "Aberto" && o["Mês Abertura"] != null), o => o["Mês Abertura"])].sort((a, b) => a[0] - b[0]);
    h += graf([{type: "bar", x: tend.map(t => new Date(t[0]).toISOString().slice(0, 10)), y: tend.map(t => t[1].length), text: tend.map(t => t[1].length), marker: {color: CAT.Aberto}}], layout({title: {text: "Chamados abertos por mês"}, xaxis: {tickformat: "%m/%Y", dtick: "M1", automargin: true}}));
    const cols = ["ID Sopro", "Data", "Estação", "Tipo", "Descrição", "Empresa", "Status", "Data Fechamento"].filter(c => D.colunas.includes(c));
    return h + `<details><summary>Ver lista completa de chamados neste período</summary>${tabela(cols, sel)}</details>`;
  }
  raiz.addEventListener("change", e => { const r = e.target.closest(".sp-radio"); if (r && e.target.type === "radio") { PER[r.dataset.per] = +e.target.value; mostrar(); } });

  // ---------- PDF do filtro: a impressão do navegador ("Salvar como PDF") com a aba aberta
  $("sp-pdf").addEventListener("click", () => window.print());

  // ---------- assistente de consulta por estação
  const corCat = {Aberto: "aberto", Resolvido: "resolvido", Cancelado: "cancelado"};
  function cartaoChamado(c) {
    const det = [`Aberto em ${C.fmtData(c.Data)}`]; if (c["Dias em aberto"] != null) det.push(`<b>${c["Dias em aberto"]} dias em aberto</b>`);
    if (c["Data Fechamento"] != null) det.push("fechado em " + C.fmtData(c["Data Fechamento"])); det.push(esc(c.Empresa ?? ""));
    const obs = c["Observações"] != null && String(c["Observações"]).replace(/^[ -]+|[ -]+$/g, "") ? `<details><summary>Ver observações</summary>${esc(c["Observações"])}</details>` : "";
    return `<div class="sp-cartao"><b>${esc(c["ID Sopro"])}</b> · ${esc(c.Tipo ?? "")} ${D.colunas.includes("Estação") ? "· " + esc(c["Estação"]) : ""}<br><span class="sp-badge ${corCat[c.Categoria]}">${esc(c.Status)}</span><p>${esc(c["Descrição"] ?? "")}</p><small>${det.join(" · ")}</small>${obs}</div>`;
  }
  function desenharChat() {
    $("sp-msgs").innerHTML = (chat.length ? chat : [{papel: "assistant", blocos: [{texto: "Olá! " + C.AJUDA}]}]).map(m => `<div class="sp-msg ${m.papel}">${m.blocos.map(b => (b.texto ? `<p>${md(b.texto)}</p>` : "")
      + (b.chamados || []).map(cartaoChamado).join("")
      + (b.grupo || []).map(g => `<div class="sp-cartao"><button type="button" class="sp-link" data-q="${esc(g["Estação"])}">${esc(g["Estação"])}</button><br><small>${g.abertos ? `<b>${g.abertos} em aberto</b> · mais antigo: ${esc(g.antigo)} · ${esc(g.tipos)}` : "sem chamado em aberto"}</small></div>`).join("")
      + (b.estacoes || []).map(e => `<button type="button" class="sp-link" data-q="${esc(e)}">${esc(e)}</button>`).join(" ")).join("")}</div>`).join("")
      + (chat.length ? `<button type="button" class="sp-link" id="sp-limpar">Limpar conversa</button>` : "");
    $("sp-msgs").lastElementChild?.scrollIntoView({block: "start"});
  }
  function perguntar(q) { q = q.trim(); if (!q) return; chat.push({papel: "user", blocos: [{texto: q}]}, {papel: "assistant", blocos: C.responderConsulta(q, D.rows, D.dataRef)}); desenharChat(); $("sp-msgs").scrollTop = $("sp-msgs").scrollHeight; $("sp-msgs").children[Math.max(0, $("sp-msgs").children.length - (chat.length ? 3 : 1))]?.scrollIntoView({block: "start"}); }
  $("sp-consultar").addEventListener("click", () => { $("sp-chat").hidden = false; document.body.classList.add("sp-sem-rolar"); desenharChat(); $("sp-pergunta").focus(); });
  $("sp-voltar").addEventListener("click", () => { $("sp-chat").hidden = true; document.body.classList.remove("sp-sem-rolar"); });
  $("sp-form").addEventListener("submit", e => { e.preventDefault(); perguntar($("sp-pergunta").value); $("sp-pergunta").value = ""; });
  $("sp-msgs").addEventListener("click", e => { const b = e.target.closest("[data-q]"); if (b) perguntar(b.dataset.q); if (e.target.id === "sp-limpar") { chat = []; desenharChat(); } });
  addEventListener("keydown", e => { if (e.key === "Escape" && !$("sp-chat").hidden) $("sp-voltar").click(); });

  window.omrSoproAbrir = () => { if (!window.omrSoproIniciou) { window.omrSoproIniciou = true; doGmail(); } };
  window.SoproDebug = {carregar, get D() { return D; }, get comp() { return comp; }, F: () => F, perguntar, setAba: k => { aba = k; return mostrar(); }, recalcular, mostrar};
})();

// Aba MOS: pendências de zeladoria/sharing por site (porte do app Streamlit "MOS" para o OMR).
// Tudo roda no navegador. A planilha base vem embutida no build (mapa/dados/Atualizacao_MOS.xlsx);
// as edições ficam salvas neste navegador (localStorage). "Atualizar planilha" lê um .xlsx novo e mescla por site.
(() => {
  const raiz = document.getElementById("mos-app");
  if (!raiz) return;
  const COLS = ["Site", "ID Sharing", "Categoria", "Detentora", "Status", "MOS Plan", "Data Previsão", "Data Conclusão", "Ofensor", "Ação", "Obs. data (original)", "Aba"];
  const DATAS = ["MOS Plan", "Data Previsão", "Data Conclusão"], STATUS_PADRAO = ["Em andamento", "Cobrado", "Ninho habitado", "Concluído"];
  const ABA_2026 = "Base 2026";
  // modo ensaio (só admin): usa uma cópia separada dos dados; nada do que for editado lá chega aos dados normais
  const ensaio = () => !!(window.omrEnsaio && window.omrEnsaio());
  const chaveNormal = () => "omr_mos_dados_v1", CHAVE_ENSAIO = "omr_mos_ensaio_v1";
  const chaveSalva = () => ensaio() ? CHAVE_ENSAIO : chaveNormal();
  const podeEditar = () => window.omrPapel === "infra" || window.omrPapel === "admin";
  const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const limpa = v => (v === null || v === undefined) ? "" : String(v).replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").trim();
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const br = s => s ? s.split("-").reverse().join("/") : "";

  // ---------- leitura da planilha (mesma lógica do app original)
  function normStatus(v) {
    const s = limpa(v), low = s.toLowerCase();
    if (!s) return "";
    if (low.includes("ninho habitado")) return "Ninho habitado";
    if (/^(concluído|concluido|resolvido|zeladoria feita)/.test(low)) return "Concluído";
    if (low.startsWith("cobrado")) return "Cobrado";
    if (/^(chamado aberto|em andamento|andamento|pendente)/.test(low)) return "Em andamento";
    return s;
  }
  function paraData(v) {                       // Date, serial ou "dd/mm/aaaa" -> "aaaa-mm-dd" (vazio se não der)
    if (v instanceof Date) return isNaN(v) ? "" : iso(v);
    const s = limpa(v);
    if (!s) return "";
    const m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
    if (!m) return "";
    const a = +m[3] < 100 ? 2000 + +m[3] : +m[3], d = new Date(a, +m[2] - 1, +m[1]);
    return d.getMonth() === +m[2] - 1 ? iso(d) : "";
  }
  function lerXlsx(dados, id0 = 0) {
    const wb = XLSX.read(dados, {type: "array", cellDates: true}), saida = [];
    wb.SheetNames.forEach(aba => {
      const linhas = XLSX.utils.sheet_to_json(wb.Sheets[aba], {header: 1, raw: true, defval: null});
      if (!linhas.length) return;
      const cab = linhas[0].map(limpa);
      linhas.slice(1).forEach(l => {
        const r = {}; cab.forEach((c, i) => { if (c) r[c] = l[i]; });
        if (!COLS.some(c => c !== "Aba" && limpa(r[c]))) return;       // linha vazia
        const obs = [];
        ["Data Previsão", "Data Conclusão"].forEach(c => { if (limpa(r[c]) && !paraData(r[c])) obs.push(`${c}: ${limpa(r[c])}`); });
        const o = {Aba: aba, "Obs. data (original)": obs.join(" | ")};
        COLS.forEach(c => { if (c !== "Aba" && c !== "Obs. data (original)") o[c] = DATAS.includes(c) ? paraData(r[c]) : limpa(r[c]); });
        o.Status = normStatus(o.Status);
        saida.push(o);
      });
    });
    return saida.map((o, i) => ({_id: id0 + i, ...o}));
  }

  // ---------- mesclar planilha nova (sites da nova substituem todos os itens do site)
  const semAcento = x => String(x).normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const chave = r => [r.Site, r.Categoria, r.Ofensor].map(semAcento).join("|");
  function mesclar(atual, novo) {
    const sites = new Set(novo.map(r => r.Site.toLowerCase()));
    const dentro = atual.filter(r => sites.has(r.Site.toLowerCase())), resto = atual.filter(r => !sites.has(r.Site.toLowerCase()));
    const usados = new Set(), campos = COLS.filter(c => c !== "Aba");
    let prox = Math.max(-1, ...atual.map(r => r._id)) + 1;
    const nv = novo.map(r => {
      const x = {...r, _id: prox++}, cand = dentro.find(a => !usados.has(a._id) && chave(a) === chave(r));
      if (cand) { usados.add(cand._id); campos.forEach(c => { if (!limpa(x[c])) x[c] = cand[c]; }); }
      return x;
    });
    const rel = [...sites].sort().map(s => {
      const o = dentro.filter(r => r.Site.toLowerCase() === s), n = nv.filter(r => r.Site.toLowerCase() === s);
      const f = l => [...new Set(l.map(r => br(r["MOS Plan"])).filter(Boolean))].join(", ");
      return {Site: n[0].Site, Situação: o.length ? "substituído" : "novo", antes: o.length, depois: n.length, planAntes: f(o), planDepois: f(n)};
    });
    return {res: [...resto, ...nv], rel, mantidos: resto.length};
  }

  // ---------- estado e armazenamento (neste navegador)
  let dados = [], pend = {}, aviso = "";
  // a planilha base é um arquivo privado (/privado/...), que o servidor só entrega para infra e admin
  async function base() {
    const r = await fetch("/privado/Atualizacao_MOS.xlsx", {cache: "no-store"});
    return r.ok ? lerXlsx(new Uint8Array(await r.arrayBuffer())) : [];
  }
  const ler = k => { try { const t = localStorage.getItem(k); return t ? JSON.parse(t) : null; } catch (e) { return null; } };
  async function carregar() {
    const proprio = ler(chaveSalva());
    if (proprio) return proprio;
    return ensaio() ? (ler(chaveNormal()) || await base()) : await base();        // o ensaio começa como cópia dos dados normais
  }
  function salvar() {
    try { localStorage.setItem(chaveSalva(), JSON.stringify(dados)); aviso = ""; } catch (e) { aviso = "Não foi possível salvar neste navegador (armazenamento cheio ou bloqueado). Baixe o CSV para não perder as edições."; }
  }

  // ---------- filtros
  const F = {Site: new Set(), Categoria: new Set(), Detentora: new Set(), Status: new Set(), de: "", ate: ""};
  const statusOps = () => [...new Set([...STATUS_PADRAO, ...dados.map(r => r.Status).filter(Boolean)])].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const opcoes = c => [...new Set(dados.map(r => r[c]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  function filtrar() {
    return dados.filter(r => ["Site", "Categoria", "Detentora"].every(c => !F[c].size || F[c].has(r[c]))
      && (!F.Status.size || F.Status.has(r.Status || "(sem status)"))
      && (!r["MOS Plan"] || ((!F.de || r["MOS Plan"] >= F.de) && (!F.ate || r["MOS Plan"] <= F.ate))));
  }

  // ---------- download
  const csvCel = v => /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  const csvDe = linhas => "﻿" + [COLS, ...linhas.map(r => COLS.map(c => DATAS.includes(c) ? br(r[c]) : (c === "Detentora" ? (r[c] || "SEM_DETENTORA") : r[c])))]
    .map(l => l.map(v => csvCel(String(v ?? ""))).join(";")).join("\r\n");
  const crcT = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = b => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  function zip(arqs) {                              // .zip simples (sem compressão), nomes em UTF-8
    const te = new TextEncoder(), partes = [], central = []; let pos = 0;
    arqs.forEach(({nome, conteudo}) => {
      const n = te.encode(nome), d = te.encode(conteudo), c = crc(d);
      const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
      h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
      const e = new DataView(new ArrayBuffer(46)); e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true);
      e.setUint32(16, c, true); e.setUint32(20, d.length, true); e.setUint32(24, d.length, true); e.setUint16(28, n.length, true); e.setUint32(42, pos, true);
      partes.push(new Uint8Array(h.buffer), n, d); central.push(new Uint8Array(e.buffer), n);
      pos += 30 + n.length + d.length;
    });
    const tam = central.reduce((a, b) => a + b.length, 0), f = new DataView(new ArrayBuffer(22));
    f.setUint32(0, 0x06054b50, true); f.setUint16(8, arqs.length, true); f.setUint16(10, arqs.length, true); f.setUint32(12, tam, true); f.setUint32(16, pos, true);
    return new Blob([...partes, ...central, new Uint8Array(f.buffer)], {type: "application/zip"});
  }
  function baixar(blob, nome) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nome; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const nomeArq = t => t.replace(/[\\/:*?"<>|]+/g, "_");
  const baixarCsv = (linhas, nome) => baixar(new Blob([csvDe(linhas)], {type: "text/csv;charset=utf-8"}), nome);
  const baixarZip = (linhas, nome) => {
    const por = {}; linhas.forEach(r => (por[r.Detentora || "SEM_DETENTORA"] ||= []).push(r));
    baixar(zip(Object.entries(por).map(([d, l]) => ({nome: nomeArq(d) + ".csv", conteudo: csvDe(l)}))), nome);
  };

  // ---------- tela
  let aba = "pend", relMesc = null;
  const EMAIL = "Prezados,\nSolicitamos, por gentileza, atualização sobre as pendências anexadas.\n\nPedimos que nos informem a data prevista de conclusão de cada item e, para os que já foram executados, que enviem a evidência (fotos) para o fechamento.\nFicamos à disposição e aguardamos retorno.\nAtenciosamente,";
  const multi = (c, ops) => `<details class="mos-multi"><summary>${c}${F[c].size ? ` <b>(${F[c].size})</b>` : ""}</summary><div class="mos-ops">`
    + ops.map(o => `<label><input type="checkbox" data-f="${c}" value="${esc(o)}"${F[c].has(o) ? " checked" : ""}> ${esc(o)}</label>`).join("") + `</div></details>`;
  const metricas = l => `<div class="mos-metricas"><div><b>${l.length}</b><span>Itens filtrados</span></div><div><b>${new Set(l.map(r => r.Site)).size}</b><span>Sites</span></div>`
    + `<div><b>${l.filter(r => r.Status === "Concluído").length}</b><span>Concluídos</span></div><div><b>${l.filter(r => r.Status !== "Concluído").length}</b><span>Em aberto</span></div></div>`;
  function baixarBloco(k, l) {
    const ds = [...new Set(l.map(r => r.Detentora || "SEM_DETENTORA"))].sort();
    return `<h3>Baixar CSV</h3><div class="mos-baixar"><button type="button" data-bx="csv" data-k="${k}">Tudo que está filtrado (1 CSV)</button>`
      + `<button type="button" data-bx="zip" data-k="${k}">Um CSV por sharing (detentora, .zip, ${ds.length} arquivos)</button>`
      + `<span><select data-sel="${k}" aria-label="Sharing">${ds.map(d => `<option>${esc(d)}</option>`).join("")}</select><button type="button" data-bx="um" data-k="${k}">CSV do sharing</button></span></div>`;
  }
  function render() {
    const fil = filtrar(), p26 = fil.filter(r => r.Aba === ABA_2026), fed = fil.filter(r => r.Aba !== ABA_2026);
    const planos = dados.map(r => r["MOS Plan"]).filter(Boolean).sort();
    let h = ensaio() ? `<p class="mos-ensaio"><b>Modo ensaio.</b> Estes dados são uma cópia de teste: o que você editar aqui não altera os dados normais. <button type="button" id="mos-zerar-ensaio">Zerar o ensaio</button></p>` : "";
    if (aviso) h += `<p class="mos-aviso">${esc(aviso)}</p>`;
    h += `<div class="mos-filtros">${multi("Site", opcoes("Site"))}${multi("Categoria", opcoes("Categoria"))}${multi("Detentora", opcoes("Detentora"))}${multi("Status", [...statusOps(), "(sem status)"])}`
      + `<label class="mos-data">MOS Plan de <input type="date" id="mos-de" value="${F.de}" min="${planos[0] || ""}" max="${planos.at(-1) || ""}"></label>`
      + `<label class="mos-data">até <input type="date" id="mos-ate" value="${F.ate}" min="${planos[0] || ""}" max="${planos.at(-1) || ""}"></label>`
      + `<button type="button" id="mos-limpar" class="mos-sec">Limpar filtros</button></div>`;
    h += `<div class="mos-abas" role="tablist">${[["pend", "Pendências (editável)"], ["2026", "Base 2026"], ["upd", "Atualizar planilha"]].map(([k, r]) => `<button type="button" role="tab" data-aba="${k}" aria-selected="${aba === k}">${r}</button>`).join("")}</div>`;
    if (aba === "pend") {
      const mover = fed.filter(r => pend[r._id]?.Mover).length;
      h += metricas(fed) + `<p class="nota">Edite <b>Status</b>, <b>Data Previsão</b> e <b>Data Conclusão</b> direto na tabela e clique em <i>Salvar alterações</i>.</p>`
        + `<div class="mos-rolar"><table class="rel-tab mos-tab"><thead><tr><th>→ 2026</th><th>Site</th><th>ID Sharing</th><th>Categoria</th><th>Detentora</th><th>Status</th><th>MOS Plan</th><th>Data Previsão</th><th>Data Conclusão</th><th>Ofensor</th><th>Ação</th><th>Obs. data</th></tr></thead><tbody>`
        + fed.map(r => { const e = pend[r._id] || {}, v = c => e[c] ?? r[c];
          return `<tr data-id="${r._id}"><td><input type="checkbox" data-e="Mover"${e.Mover ? " checked" : ""} aria-label="Mover para 2026"></td><td>${esc(r.Site)}</td><td>${esc(r["ID Sharing"])}</td><td>${esc(r.Categoria)}</td><td>${esc(r.Detentora)}</td>`
            + `<td><select data-e="Status"><option value="">(sem status)</option>${statusOps().map(s => `<option${s === v("Status") ? " selected" : ""}>${esc(s)}</option>`).join("")}</select></td>`
            + `<td>${br(r["MOS Plan"])}</td><td><input type="date" data-e="Data Previsão" value="${v("Data Previsão")}"></td><td><input type="date" data-e="Data Conclusão" value="${v("Data Conclusão")}"></td>`
            + `<td>${esc(r.Ofensor)}</td><td class="mos-acao">${esc(r.Ação)}</td><td>${esc(r["Obs. data (original)"])}</td></tr>`; }).join("")
        + `</tbody></table></div><div class="mos-botoes"><button type="button" id="mos-salvar" class="mos-prim"${Object.keys(pend).length ? "" : " disabled"}>Salvar alterações</button>`
        + `<button type="button" id="mos-mover"${mover ? "" : " disabled"}>Mover ${mover} para Base 2026</button><button type="button" id="mos-restaurar" class="mos-sec">Restaurar planilha original</button></div>` + baixarBloco("pend", fed);
    } else if (aba === "2026") {
      h += metricas(p26) + `<p class="nota">Somente consulta.</p><div class="mos-rolar"><table class="rel-tab mos-tab"><thead><tr><th>Site</th><th>ID Sharing</th><th>Categoria</th><th>Detentora</th><th>Status</th><th>MOS Plan</th><th>Data Previsão</th><th>Data Conclusão</th><th>Ofensor</th><th>Ação</th><th>Obs. data</th></tr></thead><tbody>`
        + p26.map(r => `<tr><td>${esc(r.Site)}</td><td>${esc(r["ID Sharing"])}</td><td>${esc(r.Categoria)}</td><td>${esc(r.Detentora)}</td><td>${esc(r.Status)}</td><td>${br(r["MOS Plan"])}</td><td>${br(r["Data Previsão"])}</td><td>${br(r["Data Conclusão"])}</td><td>${esc(r.Ofensor)}</td><td class="mos-acao">${esc(r.Ação)}</td><td>${esc(r["Obs. data (original)"])}</td></tr>`).join("")
        + `</tbody></table></div>` + baixarBloco("2026", p26);
    } else {
      h += `<p class="nota">Envie uma planilha nova (.xlsx, mesmas colunas). Cada <b>site</b> que aparecer nela tem <b>todos os itens substituídos</b> pelos da nova planilha, inclusive a nova data de <b>MOS Plan</b>. Sites que não estão na nova planilha são <b>mantidos</b> e sites novos são <b>adicionados</b>. Se um item continua igual (mesmo Site + Categoria + Ofensor) e a nova planilha deixou Status/datas em branco, o valor que você já tinha é preservado.</p>`
        + `<input type="file" id="mos-arq" accept=".xlsx" aria-label="Nova planilha">`;
      if (relMesc) {
        const r = relMesc;
        h += `<div class="mos-metricas"><div><b>${r.rel.filter(x => x.Situação === "substituído").length}</b><span>Sites substituídos</span></div><div><b>${r.rel.filter(x => x.Situação === "novo").length}</b><span>Sites novos</span></div><div><b>${r.mantidos}</b><span>Itens mantidos (outros sites)</span></div><div><b>${r.res.length}</b><span>Total depois</span></div></div>`
          + `<div class="mos-rolar"><table class="rel-tab"><thead><tr><th>Site</th><th>Situação</th><th>Itens antes</th><th>Itens depois</th><th>MOS Plan antes</th><th>MOS Plan depois</th></tr></thead><tbody>`
          + r.rel.map(x => `<tr><td>${esc(x.Site)}</td><td>${x.Situação}</td><td>${x.antes}</td><td>${x.depois}</td><td>${esc(x.planAntes)}</td><td>${esc(x.planDepois)}</td></tr>`).join("") + `</tbody></table></div>`
          + `<div class="mos-botoes"><button type="button" id="mos-aplicar" class="mos-prim">Aplicar na base</button></div>`;
      }
    }
    h += `<h3>E-mail de cobrança</h3><p class="nota">Os itens seguem anexos no CSV.</p><pre class="mos-email" id="mos-email">${esc(EMAIL)}</pre><button type="button" id="mos-copiar" class="mos-sec">Copiar e-mail</button>`;
    raiz.innerHTML = h;
  }

  // ---------- eventos
  const lista = k => k === "2026" ? filtrar().filter(r => r.Aba === ABA_2026) : filtrar().filter(r => r.Aba !== ABA_2026);
  raiz.addEventListener("change", async e => {
    const t = e.target;
    if (t.dataset.f) { t.checked ? F[t.dataset.f].add(t.value) : F[t.dataset.f].delete(t.value); const ab = [...raiz.querySelectorAll("details[open]")].map(d => d.querySelector("summary").textContent.split(" (")[0]); render(); raiz.querySelectorAll("details").forEach(d => { if (ab.includes(d.querySelector("summary").textContent.split(" (")[0])) d.open = true; }); return; }
    if (t.id === "mos-de" || t.id === "mos-ate") { F[t.id === "mos-de" ? "de" : "ate"] = t.value; render(); return; }
    if (t.dataset.e) {
      const id = +t.closest("tr").dataset.id; (pend[id] ||= {});
      pend[id][t.dataset.e] = t.dataset.e === "Mover" ? t.checked : t.value;
      document.getElementById("mos-salvar").disabled = false;
      const m = Object.values(pend).filter(x => x.Mover).length, b = document.getElementById("mos-mover"); b.disabled = !m; b.textContent = `Mover ${m} para Base 2026`;
      return;
    }
    if (t.id === "mos-arq" && t.files[0]) {
      try { const novo = lerXlsx(new Uint8Array(await t.files[0].arrayBuffer())); relMesc = novo.length ? mesclar(dados, novo) : null; aviso = novo.length ? "" : "A planilha não tem linhas com as colunas esperadas."; }
      catch (x) { relMesc = null; aviso = "Não foi possível ler essa planilha: " + x.message; }
      render();
    }
  });
  raiz.addEventListener("click", async e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.aba) { aba = b.dataset.aba; render(); return; }
    if (b.id === "mos-zerar-ensaio") { if (!confirm("Apagar as edições do ensaio e recomeçar da cópia dos dados normais?")) return; try { localStorage.removeItem(CHAVE_ENSAIO); } catch (x) {} await iniciar(); return; }
    if (b.id === "mos-limpar") { Object.keys(F).forEach(k => F[k] instanceof Set ? F[k].clear() : (F[k] = "")); render(); return; }
    if (b.id === "mos-salvar" || b.id === "mos-mover") {
      const mover = b.id === "mos-mover";
      dados.forEach(r => { const e2 = pend[r._id]; if (!e2) return; ["Status", ...DATAS.slice(1)].forEach(c => { if (e2[c] !== undefined) r[c] = e2[c]; }); if (mover && e2.Mover) r.Aba = ABA_2026; });
      pend = {}; salvar(); render(); return;
    }
    if (b.id === "mos-restaurar") { if (!confirm(ensaio() ? "Voltar o ensaio para a planilha original?" : "Voltar para a planilha original? As edições salvas neste navegador serão apagadas.")) return; try { localStorage.removeItem(chaveSalva()); } catch (x) {} dados = await base(); pend = {}; relMesc = null; aviso = ""; render(); return; }
    if (b.id === "mos-aplicar" && relMesc) {
      try { localStorage.setItem(chaveSalva() + "_backup", JSON.stringify(dados)); } catch (x) {}
      dados = relMesc.res; relMesc = null; pend = {}; salvar(); aba = "pend"; render(); return;
    }
    if (b.id === "mos-copiar") { try { await navigator.clipboard.writeText(EMAIL); } catch (x) { const r = document.createRange(); r.selectNode(document.getElementById("mos-email")); getSelection().removeAllRanges(); getSelection().addRange(r); document.execCommand("copy"); } b.textContent = "Copiado!"; setTimeout(() => { b.textContent = "Copiar e-mail"; }, 1500); return; }
    if (b.dataset.bx) {
      const l = lista(b.dataset.k), k = b.dataset.k;
      if (b.dataset.bx === "csv") baixarCsv(l, `mos_filtrado_${k}.csv`);
      else if (b.dataset.bx === "zip") baixarZip(l, `mos_por_detentora_${k}.zip`);
      else { const d = raiz.querySelector(`select[data-sel="${k}"]`).value; baixarCsv(l.filter(r => (r.Detentora || "SEM_DETENTORA") === d), nomeArq(d) + ".csv"); }
    }
  });

  // a planilha só é lida quando a aba MOS abre: carrega a biblioteca de .xlsx e os dados sob demanda
  let pronto = false;
  async function iniciar() {
    if (!podeEditar()) { raiz.textContent = "Seu papel não tem acesso a esta área."; return; }
    raiz.textContent = "Carregando…";
    try { dados = await carregar(); pend = {}; relMesc = null; aviso = ""; render(); } catch (e) { raiz.textContent = "Erro ao ler a planilha: " + e.message; }
  }
  window.omrMosAbrir = function () {
    if (pronto) return; pronto = true;
    const s = document.createElement("script");
    s.src = "/vendor/xlsx.mini.min.js";
    s.onload = iniciar;
    s.onerror = () => { raiz.textContent = "Não foi possível carregar a biblioteca de planilhas."; pronto = false; };
    document.head.appendChild(s);
  };
  window.addEventListener("omr-ensaio", () => { if (pronto) iniciar(); });      // ligou/desligou o ensaio: troca o conjunto de dados
})();

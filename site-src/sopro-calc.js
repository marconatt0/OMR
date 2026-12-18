// Aba SoproTest: limpeza dos dados e indicadores (porte de app.py do SoproTest). Sem DOM, para poder testar sozinho.
(() => {
  const {norm} = window.SoproLeitor;
  const DIA = 864e5;
  const STATUS_CATEGORIA = {"em andamento": "Aberto", "concluido": "Resolvido", "cancelado pela sharing": "Cancelado"};
  const STATUS_EXCLUIDOS = ["aguardando número do chamado", "cancelado pela claro", "fechado pelo mso", "pendente claro"].map(norm);
  const categoriaDe = s => STATUS_CATEGORIA[norm(s)] || "Aberto";               // status desconhecido conta como aberto (e a tela avisa)
  const excluido = s => STATUS_EXCLUIDOS.some(k => norm(s).includes(k));

  // ---------- estatística (igual ao pandas)
  const ok = a => a.filter(v => v !== null && v !== undefined && !Number.isNaN(v));
  const soma = a => a.reduce((x, y) => x + y, 0);
  const media = a => { a = ok(a); return a.length ? soma(a) / a.length : null; };
  const quantil = (a, q) => { a = ok(a).sort((x, y) => x - y); if (!a.length) return null; const p = (a.length - 1) * q, i = Math.floor(p); return a[i] + (a[Math.min(i + 1, a.length - 1)] - a[i]) * (p - i); };
  const mediana = a => quantil(a, 0.5);
  const r1 = x => { if (x === null || x === undefined || Number.isNaN(x)) return null; const f = x * 10, r = Math.round(f); return (Math.abs(f % 1) === 0.5 && r % 2 ? r - 1 : r) / 10; };   // arredonda 0,5 para o par, como o numpy
  const pct = (p, t) => t ? p / t * 100 : 0;
  const mesIni = ms => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
  const somaMeses = (ms, n) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1); };
  const dias = (a, b) => a == null || b == null ? null : Math.floor((a - b) / DIA);
  const data = v => v instanceof Date ? v.getTime() : (typeof v === "number" ? v : null);
  const fmtData = (ms, vazio = "sem data") => { if (ms == null) return vazio; const d = new Date(ms); return String(d.getUTCDate()).padStart(2, "0") + "/" + String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + d.getUTCFullYear(); };
  const fmtMes = ms => { const d = new Date(ms); return String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + d.getUTCFullYear(); };

  // ---------- carregar_dados: colunas, status ignorados, repetidos, datas e tempos
  function carregarDados({colunas, linhas, sla}) {
    const falta = ["Estação", "Status", "Empresa", "Data"].filter(c => !colunas.includes(c));
    if (falta.length) throw new Error(`a planilha não tem a(s) coluna(s) ${falta.join(", ")}. Confira se é a exportação do Portal de Chamados.`);
    let rows = linhas.map((o, i) => { o = {...o}; if ("Data.1" in o) { o["Data Acionamento"] = o["Data.1"]; delete o["Data.1"]; } o.SLA = sla[i]; o.__i = i; return o; });
    rows = rows.filter(o => o["Estação"] !== null);
    rows.forEach(o => { o.Status = String(o.Status ?? "null").trim(); });
    rows = rows.filter(o => !excluido(o.Status));
    const antes = rows.length, tem = colunas.includes("ID Sopro");
    const chave = o => JSON.stringify(colunas.concat("SLA").map(c => o[c === "Data.1" ? "Data Acionamento" : c] instanceof Date ? +o[c === "Data.1" ? "Data Acionamento" : c] : o[c === "Data.1" ? "Data Acionamento" : c] ?? null));
    if (tem) {
      const semId = o => o["ID Sopro"] === null || String(o["ID Sopro"]).trim() === "";
      const prioridade = {"FORA DO PRAZO": 0, "NO PRAZO": 1};
      const vistos = new Set(), mantidos = [];
      [...rows.filter(o => !semId(o))].sort((a, b) => (prioridade[a.SLA] ?? 2) - (prioridade[b.SLA] ?? 2) || a.__i - b.__i).forEach(o => {
        const k = JSON.stringify([o["ID Sopro"], o.Empresa ?? null]);
        if (!vistos.has(k)) { vistos.add(k); mantidos.push(o); }
      });
      const vs = new Set();
      rows.filter(semId).forEach(o => { const k = chave(o); if (!vs.has(k)) { vs.add(k); mantidos.push(o); } });
      rows = mantidos.sort((a, b) => a.__i - b.__i);
    } else { const vs = new Set(); rows = rows.filter(o => { const k = chave(o); if (vs.has(k)) return false; vs.add(k); return true; }); }
    const duplicadas = antes - rows.length;
    const inteiroTexto = v => v === null ? "" : typeof v === "number" && Number.isInteger(v) ? String(v) : String(v instanceof Date ? v.toISOString() : v);
    rows.forEach(o => {
      ["ID Atividade", "ID Fornecedor", "Chamado"].forEach(c => { if (c in o) o[c] = inteiroTexto(o[c]); });
      o.Empresa = o.Empresa === null ? "NÃO INFORMADA" : String(o.Empresa).trim();
      ["UF", "Regional"].forEach(c => { if (c in o) o[c] = o[c] === null ? "NÃO INFORMADA" : String(o[c]).trim().toUpperCase(); });
      if ("Tipo" in o) o.Tipo = o.Tipo === null ? "NÃO INFORMADO" : String(o.Tipo).trim();
      ["Data", "Data Acionamento", "Data Fechamento"].forEach(c => { if (c in o) o[c] = data(o[c]); });
      o.Categoria = categoriaDe(o.Status);
      o["Mês Abertura"] = o.Data == null ? null : mesIni(o.Data);
      if ("Data Fechamento" in o) {
        const d = dias(o["Data Fechamento"], o.Data);
        o["Dias p/ Resolver"] = d !== null && d >= 0 && o.Categoria === "Resolvido" ? d : null;
        o["Mês Fechamento"] = o["Data Fechamento"] == null ? null : mesIni(o["Data Fechamento"]);
      }
      if ("Data Acionamento" in o) { const d = dias(o["Data Acionamento"], o.Data); o["Dias p/ Acionar"] = d !== null && d >= 0 ? d : null; }
    });
    return {rows, duplicadas, colunas: Object.keys(rows[0] || {}).filter(c => c !== "__i")};
  }

  const statusDesconhecidos = rows => [...new Set(rows.map(o => o.Status))].filter(s => !(norm(s) in STATUS_CATEGORIA)).sort();
  const dataDaExtracao = nome => { const m = /Chamados_(\d{14})/.exec(nome || ""); if (!m) return null; const s = m[1]; return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14)); };

  // ---------- indicadores por grupo (Empresa, Estação, Tipo...)
  function resumoPorGrupo(rows, chaves, dataRef) {
    chaves = [].concat(chaves);
    const grupos = new Map();
    rows.forEach(o => { const k = JSON.stringify(chaves.map(c => o[c] ?? null)); (grupos.get(k) || grupos.set(k, []).get(k)).push(o); });
    const temRes = rows.length && "Dias p/ Resolver" in rows[0], temAc = rows.length && "Dias p/ Acionar" in rows[0];
    return [...grupos.entries()].map(([k, g]) => {
      const r = {}; JSON.parse(k).forEach((v, i) => { r[chaves[i]] = v; });
      const n = f => g.filter(f).length, cat = c => n(o => o.Categoria === c);
      r.Total = g.length; r.Resolvidos = cat("Resolvido"); r.Abertos = cat("Aberto"); r.Cancelados = cat("Cancelado");
      r["SLA No Prazo"] = n(o => o.SLA === "NO PRAZO"); r["SLA Fora do Prazo"] = n(o => o.SLA === "FORA DO PRAZO");
      const validos = r.Total - r.Cancelados, medido = r["SLA No Prazo"] + r["SLA Fora do Prazo"];
      r["% Resolução"] = validos > 0 ? r1(r.Resolvidos / validos * 100) : null;
      r["% SLA No Prazo"] = medido > 0 ? r1(r["SLA No Prazo"] / medido * 100) : null;
      r["% Cancelados"] = r1(r.Cancelados / r.Total * 100);
      if (temRes) { const d = g.map(o => o["Dias p/ Resolver"]); r["Média Dias Resolução"] = r1(media(d)); r["Mediana Dias Resolução"] = r1(mediana(d)); r["P90 Dias Resolução"] = r1(quantil(d, 0.9)); }
      if (temAc) r["Mediana Dias Acionamento"] = r1(mediana(g.map(o => o["Dias p/ Acionar"])));
      const idades = g.filter(o => o.Categoria === "Aberto" && o.Data != null).map(o => dias(dataRef, o.Data));
      r["Idade Média Backlog (dias)"] = idades.length ? r1(media(idades)) : null;
      r["Backlog +90 dias"] = idades.filter(d => d > 90).length;
      return r;
    }).sort((a, b) => { for (const c of chaves) { if (a[c] < b[c]) return -1; if (a[c] > b[c]) return 1; } return 0; });
  }

  // índice de eficiência 0-100: 40% resolução, 30% SLA, 30% rapidez (mediana de dias, relativa entre as empresas exibidas)
  function calcularScore(emp) {
    const med = emp.map(r => r["Mediana Dias Resolução"]), v = ok(med);
    const mn = Math.min(...v), mx = Math.max(...v);
    return emp.map((r, i) => {
      let rap = 0;
      if (v.length) rap = mx > mn ? (med[i] === null ? 0 : 1 - (med[i] - mn) / (mx - mn)) : 1;
      return r1((0.4 * (r["% Resolução"] ?? 0) / 100 + 0.3 * (r["% SLA No Prazo"] ?? 0) / 100 + 0.3 * rap) * 100);
    });
  }

  // abertos x resolvidos x cancelados por mês + backlog acumulado e tempo de resolução
  function historicoMensal(rows, ini = null, fim = null) {
    const cont = (m, k) => { if (k != null) m.set(k, (m.get(k) || 0) + 1); };
    const abertos = new Map(), resolv = new Map(), cancel = new Map(), fora = new Map(), porMesRes = new Map();
    rows.forEach(o => cont(abertos, o["Mês Abertura"]));
    rows.filter(o => o.Categoria === "Resolvido" && o["Mês Fechamento"] != null).forEach(o => { (porMesRes.get(o["Mês Fechamento"]) || porMesRes.set(o["Mês Fechamento"], []).get(o["Mês Fechamento"])).push(o["Dias p/ Resolver"]); });
    rows.filter(o => o.Categoria !== "Aberto").forEach(o => {
      const saida = o["Mês Fechamento"] ?? (o["Data Acionamento"] != null ? mesIni(o["Data Acionamento"]) : null) ?? o["Mês Abertura"];
      cont(o.Categoria === "Resolvido" ? resolv : cancel, saida);
      if (o["Data Fechamento"] != null && o.Data != null && o["Data Fechamento"] < o.Data) {       // fechado antes de abrir: anterior ao SOPRO, não entra no backlog
        if (saida != null) fora.set(saida, (fora.get(saida) || 0) + 1);
        if (o["Mês Abertura"] != null) fora.set(o["Mês Abertura"], (fora.get(o["Mês Abertura"]) || 0) - 1);
      }
    });
    const meses = [...new Set([...abertos.keys(), ...resolv.keys(), ...cancel.keys(), ...porMesRes.keys()])].sort((a, b) => a - b);
    if (!meses.length) return [];
    ini = ini ?? meses[0]; fim = fim ?? meses[meses.length - 1];
    const h = []; let acum = 0;
    for (let m = ini; m <= fim; m = somaMeses(m, 1)) {
      const ab = abertos.get(m) || 0, rs = resolv.get(m) || 0, ca = cancel.get(m) || 0, saldo = ab - rs - ca + (fora.get(m) || 0), d = porMesRes.get(m);
      acum += saldo;
      h.push({"Mês": m, Abertos: ab, Resolvidos: rs, Cancelados: ca, "Saldo do Mês": saldo, "Backlog Acumulado": acum,
        "% Resolvidos s/ Abertos": ab > 0 ? r1(rs / ab * 100) : null, "Mediana Dias Resolução": d ? r1(mediana(d)) : null, "Média Dias Resolução": d ? r1(media(d)) : null});
    }
    return h;
  }

  const sinal = x => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(1);
  function compararTrimestres(hist, dataRef) {
    if (!hist.length) return [];
    if (new Date(dataRef + DIA).getUTCMonth() === new Date(dataRef).getUTCMonth()) hist = hist.filter(h => h["Mês"] < mesIni(dataRef));   // o mês de referência só entra se já terminou
    if (hist.length < 6) return [];
    const ult = hist.slice(-3), ant = hist.slice(-6, -3), s = (a, c) => soma(a.map(h => h[c]));
    const variacao = (novo, base) => base ? `${sinal(pct(novo - base, base))}%`.replace("−", "-") : "—";
    const meses = `${fmtMes(ult[0]["Mês"])} a ${fmtMes(ult[2]["Mês"])}`;
    const abU = s(ult, "Abertos"), abA = s(ant, "Abertos"), rsU = s(ult, "Resolvidos"), rsA = s(ant, "Resolvidos");
    const d = [`Nos últimos 3 meses completos (${meses}) foram abertos **${abU}** chamados (${variacao(abU, abA)} vs. trimestre anterior) e resolvidos **${rsU}** (${variacao(rsU, rsA)}).`];
    const mU = media(ult.map(h => h["Mediana Dias Resolução"])), mA = media(ant.map(h => h["Mediana Dias Resolução"]));
    if (mU !== null && mA !== null) d.push(`O tempo mediano de resolução **${mU < mA ? "melhorou" : "piorou"}**: ${mA.toFixed(0)} → ${mU.toFixed(0)} dias.`);
    const saldo = s(ult, "Saldo do Mês");
    d.push(saldo === 0 ? "O backlog **ficou estável** no último trimestre." : `O backlog ${saldo > 0 ? "cresceu" : "diminuiu"} **${Math.abs(saldo)}** chamados no último trimestre.`);
    return d;
  }

  const fechamentoAntesDaAbertura = rows => rows.filter(o => o["Data Fechamento"] != null && o.Data != null && o["Data Fechamento"] < o.Data).sort((a, b) => a["Data Fechamento"] - b["Data Fechamento"]);

  const faixaAging = d => d == null ? "Sem data" : d <= 30 ? "0-30 dias" : d <= 60 ? "31-60 dias" : d <= 90 ? "61-90 dias" : d <= 180 ? "91-180 dias" : "+180 dias";
  const FAIXAS_AGING = ["0-30 dias", "31-60 dias", "61-90 dias", "91-180 dias", "+180 dias", "Sem data"];

  // ---------- assistente de consulta por estação
  const MAX_ESTACOES = 10, COLUNAS_CONSULTA = ["ID Sopro", "Data", "Tipo", "Descrição", "Empresa", "Status", "Dias em aberto", "Data Fechamento", "Observações"];
  const AJUDA = "Digite o código de uma ou mais estações (ex.: **RSBGE02**) ou o ID de um chamado (ex.: **SPR00072339**). Também dá para digitar o início do código (ex.: **RSBGE**) para ver todas as estações daquele grupo.";
  const pareceCodigo = t => /[A-Z]{2}/.test(t) && /\d/.test(t) && !/^SPR\d/.test(t);

  // difflib.get_close_matches: razão = 2 * letras em comum (blocos mais longos, recursivo) / total
  function razao(a, b) {
    const casar = (a0, a1, b0, b1) => {
      let best = [a0, b0, 0];
      for (let i = a0; i < a1; i++) for (let j = b0; j < b1; j++) { let k = 0; while (i + k < a1 && j + k < b1 && a[i + k] === b[j + k]) k++; if (k > best[2]) best = [i, j, k]; }
      const [i, j, k] = best;
      return k ? k + (i > a0 && j > b0 ? casar(a0, i, b0, j) : 0) + (i + k < a1 && j + k < b1 ? casar(i + k, a1, j + k, b1) : 0) : 0;
    };
    return a.length + b.length ? 2 * casar(0, a.length, 0, b.length) / (a.length + b.length) : 1;
  }
  const parecidas = (tokens, mapa) => {
    const out = [];
    tokens.forEach(t => Object.keys(mapa).map(k => [razao(t, k), k]).filter(([r]) => r >= 0.75).sort((x, y) => y[0] - x[0]).slice(0, 5).forEach(([, k]) => out.push(k)));
    return [...new Set(out)].map(k => mapa[k]);
  };
  function identificarEstacoes(pergunta, estacoes) {
    const mapa = {}; estacoes.forEach(e => { mapa[String(e).toUpperCase()] = e; });
    const tokens = (pergunta.match(/[A-Za-z0-9]+/g) || []).filter(t => t.length >= 4).map(t => t.toUpperCase());
    const achadas = tokens.filter(t => t in mapa).map(t => mapa[t]);
    if (achadas.length) return [[...new Set(achadas)], [], [...new Set(tokens)].filter(t => !(t in mapa) && pareceCodigo(t))];
    const prefixo = []; Object.keys(mapa).sort().forEach(k => tokens.forEach(t => { if (k.startsWith(t)) prefixo.push(mapa[k]); }));
    if (prefixo.length) return [[...new Set(prefixo)], [], []];
    return [[], parecidas(tokens, mapa), []];
  }
  const tabelaChamados = (chamados, dataRef) => [...chamados].sort((a, b) => (b.Data ?? -Infinity) - (a.Data ?? -Infinity)).map(o => ({...o, "Dias em aberto": o.Categoria === "Aberto" ? dias(dataRef, o.Data) : null}));

  // resposta = lista de blocos {texto, chamados?, grupo?, estacoes?}; a tela desenha os cartões
  function responderConsulta(pergunta, rows, dataRef) {
    const blocos = [];
    const numeros = [...pergunta.matchAll(/\bSPR0*(\d+)\b/gi)].map(m => +m[1]).concat([...pergunta.matchAll(/\b\d{5,}\b/g)].map(m => +m[0]));
    if (numeros.length && rows.length && "ID Sopro" in rows[0]) {
      const num = o => { const m = /(\d+)/.exec(String(o["ID Sopro"])); return m ? +m[1] : null; };
      const achados = rows.filter(o => numeros.includes(num(o))), existentes = new Set(achados.map(num));
      const faltando = [...new Set(numeros)].filter(n => !existentes.has(n)).map(n => "SPR" + String(n).padStart(8, "0"));
      if (faltando.length) blocos.push({texto: `Não encontrei o chamado **${faltando.join(", ")}** nesta planilha.`});
      achados.forEach(c => blocos.push({texto: "", chamados: [c], solto: true}));
      if (!pergunta.replace(/\bSPR\d+\b|\b\d{5,}\b/gi, "").replace(/^[ ,;e]+|[ ,;e]+$/g, "")) return blocos;
    }
    const todas = [...new Set(rows.map(o => o["Estação"]))];
    const [estacoes, sugestoes, naoEncontrados] = identificarEstacoes(pergunta, todas);
    const mapa = {}; todas.forEach(e => { mapa[String(e).toUpperCase()] = e; });
    const avisos = naoEncontrados.map(cod => { const p = parecidas([cod], mapa); return {texto: `⚠️ Não encontrei a estação **${cod}** nesta planilha.` + (p.length ? " Você quis dizer:" : ""), estacoes: p}; });
    if (!estacoes.length) {
      if (blocos.length) return blocos;
      return sugestoes.length ? [{texto: "Não reconheci nenhuma estação na sua mensagem. Você quis dizer:", estacoes: sugestoes}] : [{texto: "Não reconheci nenhuma estação na sua mensagem.\n\n" + AJUDA}];
    }
    if (estacoes.length > MAX_ESTACOES) {
      const ab = rows.filter(o => estacoes.includes(o["Estação"]) && o.Categoria === "Aberto"), g = new Map();
      ab.forEach(o => (g.get(o["Estação"]) || g.set(o["Estação"], []).get(o["Estação"])).push(o));
      let resumo = [...g.entries()].map(([e, l]) => ({"Estação": e, abertos: l.length, antigo: fmtData(Math.min(...l.map(o => o.Data ?? Infinity))), tipos: [...new Set(l.map(o => o.Tipo))].sort().join(", ")})).sort((a, b) => b.abertos - a.abertos);
      const comAberto = resumo.length, digitadas = estacoes.every(e => new RegExp("\\b" + String(e).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(pergunta));
      if (digitadas) estacoes.filter(e => !g.has(e)).forEach(e => resumo.push({"Estação": e, abertos: 0, antigo: "", tipos: ""}));
      blocos.push({texto: `${digitadas ? "Você pesquisou" : "Encontrei"} **${estacoes.length}** estações${digitadas ? "" : " com esse início de código"}; **${comAberto}** delas têm chamado em aberto. Toque numa estação para ver os detalhes.`, grupo: resumo});
      return blocos.concat(avisos);
    }
    estacoes.forEach(est => {
      const ch = rows.filter(o => o["Estação"] === est), ab = ch.filter(o => o.Categoria === "Aberto");
      if (ab.length) blocos.push({texto: `🔴 A estação **${est}** tem **${ab.length}** chamado(s) em aberto (${[...new Set(ab.map(o => o.Tipo))].sort().join(", ")}):`, chamados: tabelaChamados(ab, dataRef)});
      else if (!ch.length) blocos.push({texto: `🟢 A estação **${est}** não tem chamado em aberto.`});
      else blocos.push({texto: `🟢 A estação **${est}** não tem chamado em aberto. Chamados registrados (${ch.length}):`, chamados: tabelaChamados(ch, dataRef)});
    });
    return blocos.concat(avisos);
  }

  window.SoproCalc = {carregarDados, statusDesconhecidos, dataDaExtracao, resumoPorGrupo, calcularScore, historicoMensal, compararTrimestres,
    fechamentoAntesDaAbertura, faixaAging, FAIXAS_AGING, responderConsulta, fmtData, fmtMes, mesIni, somaMeses, dias, pct, media, mediana, quantil, r1, ok, categoriaDe, AJUDA, norm};
})();

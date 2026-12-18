// Aba SoproTest: leitura da planilha do Portal de Chamados (porte de app.py do SoproTest).
// Aceita .xlsx e os três formatos que podem vir com extensão .xls: binário do Excel 97-2003, planilha XML 2003 e página HTML.
// O SLA de cada chamado vem da COR da bolinha na coluna "SLA" (verde = no prazo, vermelho = fora do prazo).
// Datas ficam como milissegundos "de relógio" (a hora que aparece na planilha, sem fuso), por isso só se usa getUTC* nelas.
(() => {
  const norm = t => String(t ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const MESES = {jan: "01", fev: "02", mar: "03", abr: "04", mai: "05", jun: "06", jul: "07", ago: "08", set: "09", out: "10", nov: "11", dez: "12"};
  const NOMEADAS = {red: "FF0000", green: "008000", lime: "00FF00", darkgreen: "006400", darkred: "8B0000", crimson: "DC143C", forestgreen: "228B22"};

  function classificarCor(cor) {
    if (!cor) return "SEM SLA";
    let c = (NOMEADAS[String(cor).trim().toLowerCase()] || String(cor)).toUpperCase().replace(/^#+/, "");
    if (/^[0-9A-F]{8}$/.test(c)) c = c.slice(2);                      // ARGB: o canal alfa não conta (senão o preto FF000000 parecia vermelho)
    if (["00B050", "00FF00", "2ECC71", "008000"].some(k => c.includes(k))) return "NO PRAZO";
    if (["FF0000", "C00000", "FF4500", "E74C3C"].some(k => c.includes(k))) return "FORA DO PRAZO";
    if (/^([0-9A-F]{6}|[0-9A-F]{8})$/.test(c)) {
      const r = parseInt(c.slice(-6, -4), 16), g = parseInt(c.slice(-4, -2), 16), b = parseInt(c.slice(-2), 16);
      if (g >= 100 && g > r * 1.3 && g > b * 1.3) return "NO PRAZO";
      if (r >= 150 && r > g * 1.8 && r > b * 1.8) return "FORA DO PRAZO";
    }
    return "SEM SLA";
  }

  // "29/set/26", "13/10/2026 08:30", "2026-10-13 08:30:00" -> ms de relógio (ou null)
  function paraDataTexto(s) {
    s = String(s).trim().replace(new RegExp("/(" + Object.keys(MESES).join("|") + ")[a-zç]*\\.?/", "i"), (m, a) => "/" + MESES[a.toLowerCase()] + "/");
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?/);
    let a, mes, d, h = 0, mi = 0, se = 0;
    if (m) { a = +m[1]; mes = +m[2]; d = +m[3]; h = +(m[4] || 0); mi = +(m[5] || 0); se = +(m[6] || 0); }
    else {
      m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
      if (!m) return null;
      d = +m[1]; mes = +m[2]; a = +m[3]; if (a < 100) a += 2000;
      h = +(m[4] || 0); mi = +(m[5] || 0); se = +(m[6] || 0);
    }
    const t = Date.UTC(a, mes - 1, d, h, mi, se);
    const x = new Date(t);
    return x.getUTCMonth() === mes - 1 && x.getUTCDate() === d ? t : null;
  }

  // grade (linhas x colunas de valores) + cores -> {colunas, linhas (objetos), sla}
  function gradeParaTabela(valores, cores) {
    const lc = valores.slice(0, 20).findIndex(l => l.some(v => v !== null && v !== undefined && norm(v) === "estacao"));
    if (lc < 0) throw new Error("Não encontrei a linha de cabeçalho (coluna 'Estação') na planilha.");
    const nomes = [], vistos = {};
    valores[lc].forEach((v, i) => {
      let nome = v !== null && v !== undefined && v !== "" ? String(v).trim() : "Coluna " + (i + 1);
      if (nome in vistos) { vistos[nome]++; nome = nome + "." + vistos[nome]; } else vistos[nome] = 0;
      nomes.push(nome);
    });
    const colSla = nomes.findIndex(n => norm(n) === "sla");
    const larg = nomes.length, linhas = [], sla = [];
    for (let i = lc + 1; i < valores.length; i++) {
      const o = {};
      nomes.forEach((n, j) => { let v = valores[i][j]; o[n] = v === "" || v === undefined ? null : v; });
      linhas.push(o);
      const c = cores[i];
      sla.push(classificarCor(colSla >= 0 && c ? c[colSla] : null));
    }
    // datas que chegam como texto (HTML/XML) viram data; o resto do texto fica como veio
    nomes.forEach(n => {
      if (!norm(n).startsWith("data")) return;
      linhas.forEach(o => { if (typeof o[n] === "string") o[n] = paraDataTexto(o[n]) ?? null; });
    });
    return {colunas: nomes, linhas, sla};
  }

  // ---------- .xlsx
  async function lerXlsx(u8) {
    const X = window.XLSX, wb = X.read(u8, {type: "array", cellNF: true});
    let ativa = 0;
    try { ativa = +wb.Workbook.WBView[0].activeTab || 0; } catch (e) {}
    if (ativa >= wb.SheetNames.length) ativa = 0;
    const ws = wb.Sheets[wb.SheetNames[ativa]];
    const ref = X.utils.decode_range(ws["!ref"] || "A1:A1");
    const valores = [], cores = [];
    const cor = await coresXlsx(u8, wb, ativa);
    for (let r = ref.s.r; r <= ref.e.r; r++) {
      const lv = [], lcor = [];
      for (let c = ref.s.c; c <= ref.e.c; c++) {
        const cel = ws[X.utils.encode_cell({r, c})];
        lv.push(valorCelula(cel, X));
        lcor.push(cel && valorCelula(cel, X) !== null ? (cor(r + 1, c) ?? null) : null);
      }
      valores.push(lv); cores.push(lcor);
    }
    return gradeParaTabela(valores, cores);
  }
  function valorCelula(cel, X) {
    if (!cel || cel.v === undefined || cel.t === "z" || cel.t === "e") return null;
    if (cel.t === "n" && cel.z && X.SSF.is_date(cel.z)) return serialParaData(cel.v);
    if (cel.t === "d") return cel.v instanceof Date ? new Date(Date.UTC(cel.v.getFullYear(), cel.v.getMonth(), cel.v.getDate())) : null;
    return cel.v;
  }
  const serialParaData = n => new Date(Math.round((n - 25569) * 86400000 / 1000) * 1000);   // serial do Excel -> Date (lida com getUTC*)

  // cor do texto (ou do fundo) de cada célula, direto do XML do .xlsx: o SheetJS gratuito não entrega isso
  async function coresXlsx(u8, wb, ativa) {
    const zip = window.fflate.unzipSync(u8, {filter: f => /^xl\/(styles\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(f.name)});
    const txt = nome => zip[nome] ? new TextDecoder().decode(zip[nome]) : "";
    const xml = s => new DOMParser().parseFromString(s, "application/xml");
    const rels = {};
    xml(txt("xl/_rels/workbook.xml.rels")).querySelectorAll("Relationship").forEach(r => { rels[r.getAttribute("Id")] = r.getAttribute("Target"); });
    const folhas = [...xml(txt("xl/workbook.xml")).getElementsByTagName("sheet")];
    let alvo = folhas[ativa] && rels[folhas[ativa].getAttribute("r:id")];
    alvo = alvo ? "xl/" + alvo.replace(/^\/?(xl\/)?/, "") : Object.keys(zip).filter(k => k.startsWith("xl/worksheets/")).sort()[0];
    const sty = xml(txt("xl/styles.xml"));
    const filho = (el, tag) => [...el.children].find(c => c.localName === tag);
    const fontes = [...(filho(sty.documentElement, "fonts")?.children || [])].map(f => filho(f, "color")?.getAttribute("rgb") || null);
    const fundos = [...(filho(sty.documentElement, "fills")?.children || [])].map(f => filho(filho(f, "patternFill") || f, "fgColor")?.getAttribute("rgb") || null);
    const xfs = [...(filho(sty.documentElement, "cellXfs")?.children || [])].map(x => ({f: +x.getAttribute("fontId") || 0, p: +x.getAttribute("fillId") || 0}));
    const estiloDe = {};                                                   // "L12" -> índice do estilo
    for (const m of txt(alvo).matchAll(/<c\b([^>]*?)\/?>/g)) {
      const r = m[1].match(/\br="([A-Z]+\d+)"/), s = m[1].match(/\bs="(\d+)"/);
      if (r && s) estiloDe[r[1]] = +s[1];
    }
    return (linha, col) => {
      const s = estiloDe[window.XLSX.utils.encode_col(col) + linha];
      if (s === undefined || !xfs[s]) return null;
      return fontes[xfs[s].f] || fundos[xfs[s].p] || null;
    };
  }

  // ---------- .xls binário (BIFF8): fonte e preenchimento de cada célula, como o xlrd
  const PALETA = ["000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF", "800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0", "808080", "9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF", "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF", "00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC", "CC99FF", "FFCC99", "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696", "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333"];
  function lerXlsBinario(u8) {
    const X = window.XLSX, wb = X.read(u8, {type: "array", cellNF: true});
    const ws = wb.Sheets[wb.SheetNames[0]];
    const cfb = X.CFB.read(u8, {type: "array"});
    const arq = X.CFB.find(cfb, "/Workbook") || X.CFB.find(cfb, "/Book");
    const dados = Uint8Array.from(arq.content), dv = new DataView(dados.buffer);
    const palCustom = {}, fontes = [], xfs = [], estiloDe = {};
    let pos = 0, folha = -1;
    while (pos + 4 <= dados.length) {
      const tipo = dv.getUint16(pos, true), len = dv.getUint16(pos + 2, true), p = pos + 4;
      if (tipo === 0x0809) { if (dv.getUint16(p + 2, true) === 0x0010) folha++; }
      else if (tipo === 0x0031 && folha < 0) { fontes.push(dv.getUint16(p + 4, true)); if (fontes.length === 4) fontes.push(0x7FFF); }   // índice 4 não existe no Excel
      else if (tipo === 0x00E0 && folha < 0) xfs.push({fonte: dv.getUint16(p, true), fundo: dv.getUint16(p + 18, true) & 0x7F});
      else if (tipo === 0x0092 && folha < 0) { const n = dv.getUint16(p, true); for (let i = 0; i < n; i++) palCustom[8 + i] = [0, 1, 2].map(k => dados[p + 2 + i * 4 + k].toString(16).padStart(2, "0")).join("").toUpperCase(); }
      else if (folha === 0) {
        if ([0x0201, 0x027E, 0x0203, 0x00FD, 0x0204, 0x0006, 0x0205].includes(tipo)) estiloDe[dv.getUint16(p, true) + "," + dv.getUint16(p + 2, true)] = dv.getUint16(p + 4, true);
        else if (tipo === 0x00BD) { const r = dv.getUint16(p, true), c0 = dv.getUint16(p + 2, true), n = (len - 6) / 6; for (let i = 0; i < n; i++) estiloDe[r + "," + (c0 + i)] = dv.getUint16(p + 4 + i * 6, true); }
        else if (tipo === 0x00BE) { const r = dv.getUint16(p, true), c0 = dv.getUint16(p + 2, true), n = (len - 6) / 2; for (let i = 0; i < n; i++) estiloDe[r + "," + (c0 + i)] = dv.getUint16(p + 4 + i * 2, true); }
      }
      pos = p + len;
    }
    const rgb = i => i === undefined ? null : (palCustom[i] || (i < 8 ? PALETA[i] : (i >= 8 && i < 64 ? PALETA[i - 8] : null))) || null;
    const corDe = (r, c) => {
      const xf = xfs[estiloDe[r + "," + c]];
      if (!xf) return null;
      let cor = rgb(fontes[xf.fonte]);
      if (classificarCor(cor) === "SEM SLA") cor = rgb(xf.fundo) || cor;
      return cor;
    };
    const ref = X.utils.decode_range(ws["!ref"]);
    const valores = [], cores = [];
    for (let r = ref.s.r; r <= ref.e.r; r++) {
      const lv = [], lc = [];
      for (let c = ref.s.c; c <= ref.e.c; c++) {
        const cel = ws[X.utils.encode_cell({r, c})], v = valorCelula(cel, X);
        lv.push(v); lc.push(v === null ? null : corDe(r, c));
      }
      valores.push(lv); cores.push(lc);
    }
    return gradeParaTabela(valores, cores);
  }

  // ---------- .xls que é uma página HTML
  function lerXlsHtml(texto) {
    const doc = new DOMParser().parseFromString(texto, "text/html");
    const css = {};
    doc.querySelectorAll("style").forEach(s => { for (const m of s.textContent.matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) { const c = corDoEstilo(m[2]); if (c) css[m[1]] = c; } });
    const tabela = doc.querySelector("table");
    const valores = [], cores = [];
    if (tabela) tabela.querySelectorAll("tr").forEach(tr => {
      if (tr.closest("table") !== tabela) return;
      const lv = [], lc = [];
      [...tr.children].filter(td => /^t[dh]$/i.test(td.tagName)).forEach(td => {
        let cor = corDoEstilo(td.getAttribute("style"));
        (td.getAttribute("class") || "").split(/\s+/).forEach(k => { cor = cor || css[k]; });
        td.querySelectorAll("*").forEach(el => {
          const t = el.tagName.toLowerCase();
          if (t === "font") cor = el.getAttribute("color") || corDoEstilo(el.getAttribute("style")) || cor;
          else if (t === "span" || t === "b" || t === "div") cor = corDoEstilo(el.getAttribute("style")) || cor;
        });
        const cp = td.cloneNode(true);
        cp.querySelectorAll("br").forEach(b => b.replaceWith(" "));
        const t = cp.textContent.replace(/\s+/g, " ").trim(), span = +td.getAttribute("colspan") || 1;
        for (let k = 0; k < span; k++) { lv.push(k === 0 && t !== "" ? t : null); lc.push(cor || null); }
      });
      valores.push(lv); cores.push(lc);
    });
    return gradeParaTabela(valores, cores);
  }
  const corDoEstilo = e => { const m = (e || "").match(/(?<![-\w])color\s*:\s*([#\w]+)/i); return m ? m[1] : null; };

  // ---------- .xls no formato "Planilha XML 2003"
  function lerXlsXml(texto) {
    const doc = new DOMParser().parseFromString(texto, "application/xml");
    const SS = "urn:schemas-microsoft-com:office:spreadsheet";
    const at = (el, n) => el.getAttributeNS(SS, n) ?? el.getAttribute("ss:" + n);
    const corEstilo = {};
    for (const est of doc.getElementsByTagNameNS(SS, "Style")) {
      const fonte = est.getElementsByTagNameNS(SS, "Font")[0], interior = est.getElementsByTagNameNS(SS, "Interior")[0];
      let cor = fonte ? at(fonte, "Color") : null;
      if (classificarCor(cor) === "SEM SLA" && interior) cor = at(interior, "Color") || cor;
      corEstilo[at(est, "ID")] = cor;
    }
    const tabela = doc.getElementsByTagNameNS(SS, "Table")[0];
    const valores = [], cores = [];
    for (const linha of tabela.getElementsByTagNameNS(SS, "Row")) {
      const il = at(linha, "Index");
      while (il && valores.length < +il - 1) { valores.push([]); cores.push([]); }
      const lv = [], lc = [];
      for (const cel of linha.getElementsByTagNameNS(SS, "Cell")) {
        const ic = at(cel, "Index");
        while (ic && lv.length < +ic - 1) { lv.push(null); lc.push(null); }
        const dado = cel.getElementsByTagNameNS(SS, "Data")[0], tipo = dado && at(dado, "Type");
        let v = dado ? dado.textContent.trim() : null;
        if (dado && tipo === "Number") v = parseFloat(v);
        else if (dado && tipo === "DateTime") v = paraDataTexto(v) !== null ? new Date(paraDataTexto(v)) : null;
        const extra = +(at(cel, "MergeAcross") || 0);
        lv.push(v || null); for (let k = 0; k < extra; k++) lv.push(null);
        for (let k = 0; k <= extra; k++) lc.push(corEstilo[at(cel, "StyleID")] ?? null);
      }
      valores.push(lv); cores.push(lc);
    }
    return gradeParaTabela(valores, cores);
  }

  function decodificar(u8) {
    const bom = u8[0] === 0xFF && u8[1] === 0xFE ? "utf-16le" : u8[0] === 0xFE && u8[1] === 0xFF ? "utf-16be" : null;
    const tentativas = bom ? [bom] : ["utf-8", "windows-1252"];
    for (const cod of tentativas) { try { return new TextDecoder(cod, {fatal: true}).decode(u8).replace(/^\uFEFF/, ""); } catch (e) {} }
    return new TextDecoder("windows-1252").decode(u8);
  }

  // identifica o formato pelo conteúdo (não pela extensão)
  async function lerPlanilha(u8) {
    if (u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 3 && u8[3] === 4) return lerXlsx(u8);
    if (u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0) return lerXlsBinario(u8);
    const texto = decodificar(u8), inicio = texto.slice(0, 5000).toLowerCase();
    if (inicio.includes("urn:schemas-microsoft-com:office:spreadsheet") && inicio.includes("<workbook")) return lerXlsXml(texto);
    if (texto.toLowerCase().includes("<table")) return lerXlsHtml(texto);
    throw new Error("Formato de arquivo não reconhecido. Envie a planilha em .xls ou .xlsx.");
  }

  window.SoproLeitor = {lerPlanilha, classificarCor, norm, paraDataTexto, MESES};
})();

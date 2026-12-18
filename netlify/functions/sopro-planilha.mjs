// SoproTest: devolve a planilha mais recente que o script do PC mandou para o Gmail (assunto "SoproRead"), como no app original.
// Só vale o e-mail enviado pela própria conta. Variáveis no Netlify: SOPRO_GMAIL_USUARIO e SOPRO_GMAIL_SENHA_APP (senha de app do Google).
// Limite: a resposta do Netlify vai até ~6 MB (a planilha compactada em .zip cabe com folga). O zip é aberto no navegador.
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

export const config = { path: "/api/sopro/planilha" };

const env = n => (globalThis.Netlify?.env?.get(n)) ?? process.env[n] ?? "";
const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", ...extra } });
// o Gmail ignora pontos e maiúsculas antes do @
const conta = e => { const [u, d] = String(e).toLowerCase().split("@"); return u.replace(/\./g, "") + "@" + d; };

export default async function () {
  const usuario = env("SOPRO_GMAIL_USUARIO"), senha = env("SOPRO_GMAIL_SENHA_APP");
  if (!usuario || !senha) return json({ erro: "O Gmail do SoproTest ainda não foi configurado no Netlify." }, 503);
  const imap = globalThis.__soproImap ?? new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user: usuario, pass: senha }, logger: false });
  try {
    await imap.connect();
    const pasta = (await imap.list()).find(p => p.specialUse === "\\All")?.path || "INBOX";   // "Todos os e-mails": o e-mail para si mesmo pode ficar só em Enviados
    const trava = await imap.getMailboxLock(pasta, { readOnly: true });
    const remetentes = new Set();
    let achou = null, total = 0;
    try {
      const ids = (await imap.search({ subject: "SoproRead" })).sort((a, b) => b - a);
      total = ids.length;
      for (const id of ids) {
        const m = await simpleParser((await imap.fetchOne(id, { source: true }, { uid: false })).source);
        const de = m.from?.value?.[0]?.address || "";
        remetentes.add(de);
        if (conta(de) !== conta(usuario)) continue;
        const anexo = m.attachments.find(a => /\.(zip|xls|xlsx)$/i.test(a.filename || ""));
        if (anexo) { achou = { nome: anexo.filename, base64: anexo.content.toString("base64") }; break; }
      }
    } finally { trava.release(); }
    if (achou) return json(achou, 200, { "cache-control": "private, max-age=600" });
    return json({ erro: `Procurei e-mails com "SoproRead" no assunto: ${total} encontrado(s), nenhum de ${usuario} com planilha anexada. Remetentes: ${[...remetentes].join(", ") || "nenhum"}.` }, 404);
  } catch (e) {
    console.error("sopro-planilha:", e.message);
    return json({ erro: "Não consegui ler o Gmail agora." }, 502);
  } finally { try { await imap.logout?.(); } catch (e) {} }
}

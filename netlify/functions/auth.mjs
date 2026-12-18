// Login do OMR: e-mail autorizado + senha + código de 6 dígitos do app autenticador (Microsoft Authenticator), com papel (admin, infra, técnico).
// Rotas (todas em /api/auth/): convite, redefinir, papel (só o administrador), solicitar, aprovar, ativar (1º acesso), entrar, esqueci, senha, eu, sair.
// Variáveis no Netlify: OMR_EMAILS, OMR_SESSAO_SEGREDO, OMR_ADMIN_TOKEN, OMR_SESSAO_HORAS (opcional, padrão 8),
// OMR_ADMIN_EMAIL (recebe os pedidos de acesso), OMR_DOMINIOS (quem pode pedir; padrão @claro.com.br) e SMTP_* (ver shared/email.mjs).
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { assinar, cookieDe, ler, normalizar, permitido } from "../shared/sessao.mjs";
import { conferir, novoSegredo, uri } from "../shared/totp.mjs";
import { enviar } from "../shared/email.mjs";
import { PAPEIS, papelValido } from "../shared/papeis.mjs";
import { conferirSenha, fazerHash, validarSenha } from "../shared/senha.mjs";

export const config = { path: "/api/auth/*" };

const env = n => (globalThis.Netlify?.env?.get(n)) ?? process.env[n] ?? "";
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...extra } });
const erro = (msg, status = 400) => json({ erro: msg }, status);
const sha = t => createHash("sha256").update(t).digest("hex");

// armazenamento: Netlify Blobs (em teste local, memória: OMR_ARMAZEM_MEMORIA=1)
const memoria = globalThis.__omrMemoria ??= new Map();     // só usado em teste local (OMR_ARMAZEM_MEMORIA)
async function armazem(nome) {
  if (process.env.OMR_ARMAZEM_MEMORIA) {
    return { get: async k => memoria.get(nome + k) ?? null, setJSON: async (k, v) => void memoria.set(nome + k, structuredClone(v)), delete: async k => void memoria.delete(nome + k) };
  }
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name: nome, consistency: "strong" });
}

// o segredo de cada pessoa fica criptografado (AES-256-GCM) com uma chave derivada da OMR_SESSAO_SEGREDO
const chaveCripto = () => createHash("sha256").update("totp:" + env("OMR_SESSAO_SEGREDO")).digest();
function cifrar(txt) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", chaveCripto(), iv);
  const dado = Buffer.concat([c.update(txt, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), dado].map(b => b.toString("base64")).join(".");
}
function decifrar(t) {
  const [iv, tag, dado] = t.split(".").map(p => Buffer.from(p, "base64"));
  const d = createDecipheriv("aes-256-gcm", chaveCripto(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(dado), d.final()]).toString("utf8");
}

function ehAdmin(token) {
  const esperado = env("OMR_ADMIN_TOKEN");
  if (!esperado || !token) return false;
  const a = Buffer.from(sha(String(token))), b = Buffer.from(sha(esperado));
  return timingSafeEqual(a, b);
}

// liberado = está na OMR_EMAILS ou teve o pedido aprovado pelo administrador
const aprovado = async email => !!(await (await armazem("aprovados")).get(sha(email), { type: "json" }));
const liberado = async email => permitido(email, env("OMR_EMAILS")) || (permitido(email, "@" + String(email).split("@")[1]) && await aprovado(email));

// papel da pessoa: o gravado no cadastro; quem entrou antes dos papéis existirem (sem papel) é admin se estiver na OMR_EMAILS
const papelDe = (email, u) => papelValido(u?.role) ? u.role : (permitido(email, env("OMR_EMAILS")) ? "admin" : "tecnico");

// r = papel, s = 1 (senha definida) ou 0 (precisa definir a senha antes de usar o site)
async function cookieSessao(email, papel, comSenha = true) {
  const horas = Number(env("OMR_SESSAO_HORAS")) || 8;
  const a = permitido(email, env("OMR_EMAILS")) ? 0 : 1;      // a=1: entrou por aprovação (o edge não lê o armazenamento)
  const t = await assinar({ t: "sessao", e: email, a, r: papel, s: comSenha ? 1 : 0, x: Math.floor(Date.now() / 1000) + horas * 3600 }, env("OMR_SESSAO_SEGREDO"));
  return `omr_sessao=${t}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${horas * 3600}`;
}
const sessaoDe = async req => { const s = await ler(cookieDe(req, "omr_sessao"), env("OMR_SESSAO_SEGREDO")); return s?.t === "sessao" ? s : null; };

// 5 erros seguidos bloqueiam o e-mail por 15 minutos
async function bloqueado(email) {
  const r = await (await armazem("tentativas")).get(sha(email), { type: "json" });
  return !!r && r.n >= 5 && r.ate > Date.now();
}
async function errou(email) {
  const loja = await armazem("tentativas"), r = (await loja.get(sha(email), { type: "json" })) || { n: 0 };
  const n = (r.ate && r.ate < Date.now() ? 0 : r.n) + 1;
  await loja.setJSON(sha(email), { n, ate: Date.now() + 15 * 60 * 1000 });
}
const acertou = async email => (await armazem("tentativas")).delete(sha(email));

async function usuario(email) {
  const r = await (await armazem("usuarios")).get(sha(email), { type: "json" });
  return r && { ...r, segredo: decifrar(r.segredo) };
}
const gravar = async (email, u) => (await armazem("usuarios")).setJSON(sha(email), { ...u, segredo: cifrar(u.segredo) });

async function convite(corpo, req) {
  if (!ehAdmin(corpo.admin)) return erro("Token de administrador inválido.", 403);
  const email = normalizar(corpo.email);
  if (!papelValido(corpo.papel)) return erro("Escolha o papel (admin, infra ou técnico).", 400);
  if (!(await liberado(email))) return erro("Esse e-mail não está em OMR_EMAILS nem teve pedido aprovado.", 400);
  const u = await usuario(email);
  if (u?.ativo) return erro("Essa pessoa já cadastrou o celular. Para trocar de celular, use Redefinir.", 409);
  return json({ link: await linkConvite(email, req, corpo.papel), expira: "48 horas" });
}

const linkConvite = async (email, req, papel) => new URL("/ativar?t=" + await assinar({ t: "convite", e: email, r: papel, x: Math.floor(Date.now() / 1000) + 48 * 3600 }, env("OMR_SESSAO_SEGREDO")), req.url).href;

// a pessoa pede acesso: o administrador recebe um e-mail com o link de aprovação
async function solicitar(corpo, req) {
  const email = normalizar(corpo.email), nome = String(corpo.nome || "").replace(/[\r\n]+/g, " ").trim().slice(0, 80);
  const dominios = env("OMR_DOMINIOS") || "@claro.com.br";
  const resposta = json({ ok: true });                       // sempre a mesma resposta: não revela quem já tem acesso
  if (!nome || !permitido(email, dominios)) return erro("Use o seu e-mail corporativo (" + dominios.replace(/[,;\s]+/g, ", ") + ") e informe o nome.", 400);
  if (!env("OMR_ADMIN_EMAIL")) return erro("O administrador ainda não configurou o recebimento de pedidos.", 500);
  const loja = await armazem("tentativas"), chave = "sol:" + sha(email), dia = "sol:dia:" + new Date().toISOString().slice(0, 10);
  const recente = await loja.get(chave, { type: "json" }), hoje = (await loja.get(dia, { type: "json" })) || { n: 0 };
  if ((recente && recente.ate > Date.now()) || hoje.n >= 30) return resposta;       // 1 pedido por hora por e-mail, 30 por dia no total
  if ((await usuario(email))?.ativo) return resposta;
  await loja.setJSON(chave, { ate: Date.now() + 3600 * 1000 });
  await loja.setJSON(dia, { n: hoje.n + 1 });
  const t = await assinar({ t: "aprovar", e: email, n: nome, x: Math.floor(Date.now() / 1000) + 7 * 86400 }, env("OMR_SESSAO_SEGREDO"));
  try {
    await enviar({ para: env("OMR_ADMIN_EMAIL"), assunto: "OMR: pedido de acesso de " + nome,
      texto: `${nome} (${email}) pediu acesso ao OMR.\n\nPara aprovar, abra o link e informe o token de administrador (vale 7 dias):\n${new URL("/aprovar?t=" + t, req.url).href}\n\nSe você não reconhece a pessoa, ignore este e-mail.` });
  } catch (e) { console.error("e-mail do pedido falhou:", e.message); return erro("Não foi possível enviar o pedido agora. Avise o administrador.", 502); }
  return resposta;
}

// o administrador aprova: a pessoa recebe o link de cadastro do celular (o e-mail dela prova que ela é ela)
async function aprovar(req, corpo) {
  const c = await ler(req.method === "GET" ? new URL(req.url).searchParams.get("t") : corpo.t, env("OMR_SESSAO_SEGREDO"));
  if (!c || c.t !== "aprovar") return erro("Link inválido ou vencido.", 403);
  if (req.method === "GET") return json({ nome: c.n, email: c.e });
  if (!ehAdmin(corpo.admin)) return erro("Token de administrador inválido.", 403);
  if (!papelValido(corpo.papel)) return erro("Escolha o papel da pessoa antes de aprovar.", 400);
  if ((await usuario(c.e))?.ativo) return erro("Essa pessoa já tem o celular cadastrado.", 409);
  await (await armazem("aprovados")).setJSON(sha(c.e), { em: Date.now(), papel: corpo.papel });
  try {
    await enviar({ para: c.e, assunto: "OMR: acesso aprovado",
      texto: `Olá, ${c.n}.\n\nSeu acesso ao OMR foi aprovado. Para cadastrar o celular, abra o link abaixo (vale 48 horas e só funciona uma vez) e escaneie o QR code com o Microsoft Authenticator (+ > Outra conta) e crie a sua senha:\n\n${await linkConvite(c.e, req, corpo.papel)}\n` });
  } catch (e) { console.error("e-mail de aprovação falhou:", e.message); return erro("Aprovado, mas não consegui enviar o e-mail para a pessoa. Use /admin para gerar o link.", 502); }
  return json({ ok: true, email: c.e, papel: corpo.papel });
}

async function redefinir(corpo) {
  if (!ehAdmin(corpo.admin)) return erro("Token de administrador inválido.", 403);
  const email = normalizar(corpo.email);
  await (await armazem("usuarios")).delete(sha(email));
  if (corpo.remover) await (await armazem("aprovados")).delete(sha(email));   // tira de vez quem entrou por aprovação
  return json({ ok: true });
}

async function ativar(req, corpo) {
  const url = new URL(req.url);
  const c = await ler(req.method === "GET" ? url.searchParams.get("t") : corpo.t, env("OMR_SESSAO_SEGREDO"));
  if (!c || c.t !== "convite" || !(await liberado(c.e))) return erro("Convite inválido ou vencido. Peça um novo ao administrador.", 403);
  let u = await usuario(c.e);
  if (u?.ativo) return erro("Este convite já foi usado. Entre com o código do app.", 409);
  if (req.method === "GET") {
    if (!u) { u = { segredo: novoSegredo(), ativo: false, ultimo: 0 }; await gravar(c.e, u); }
    return json({ email: c.e, segredo: u.segredo, uri: uri(c.e, u.segredo) });
  }
  if (!u || await bloqueado(c.e)) return erro("Abra o convite de novo.", 400);
  const ruim = validarSenha(corpo.senha);
  if (ruim) return erro(ruim, 400);
  const usado = conferir(u.segredo, corpo.codigo);
  if (usado === null) { await errou(c.e); return erro("Código errado. Confira o horário do celular e tente de novo.", 401); }
  const papel = papelValido(c.r) ? c.r : "tecnico";
  await gravar(c.e, { ...u, ativo: true, ultimo: usado, hash: await fazerHash(corpo.senha), role: papel });
  await acertou(c.e);
  return json({ ok: true }, 200, { "set-cookie": await cookieSessao(c.e, papel) });
}

async function entrar(corpo) {
  const email = normalizar(corpo.email), padrao = () => erro("E-mail, senha ou código inválido.", 401);
  if (!(await liberado(email))) return padrao();
  if (await bloqueado(email)) return erro("Muitas tentativas. Aguarde 15 minutos.", 429);
  const u = await usuario(email);
  let usado = null, senhaOk = false;
  if (u?.ativo) {
    usado = conferir(u.segredo, corpo.codigo, u.ultimo);
    senhaOk = u.hash ? await conferirSenha(corpo.senha, u.hash) : true;        // quem entrou antes das senhas existirem define a sua no 1º acesso
  }
  if (usado === null || !senhaOk) { await errou(email); return padrao(); }
  await gravar(email, { ...u, ultimo: usado });
  await acertou(email);
  return json({ ok: true, definirSenha: !u.hash }, 200, { "set-cookie": await cookieSessao(email, papelDe(email, u), !!u.hash) });
}

// esqueci a senha: o código do autenticador prova que a pessoa tem o celular cadastrado; sem o celular, só o administrador (Redefinir)
async function esqueci(corpo) {
  const email = normalizar(corpo.email), padrao = () => erro("E-mail ou código inválido.", 401);
  if (!(await liberado(email))) return padrao();
  if (await bloqueado(email)) return erro("Muitas tentativas. Aguarde 15 minutos.", 429);
  const u = await usuario(email);
  const usado = u?.ativo ? conferir(u.segredo, corpo.codigo, u.ultimo) : null;
  if (usado === null) { await errou(email); return padrao(); }
  const ruim = validarSenha(corpo.nova);
  if (ruim) return erro(ruim, 400);
  await gravar(email, { ...u, hash: await fazerHash(corpo.nova), ultimo: usado });
  await acertou(email);
  return json({ ok: true });
}

// trocar a senha (ou definir a primeira, para quem não tinha): precisa estar com a sessão aberta
async function senha(req, corpo) {
  const sessao = await sessaoDe(req);
  if (!sessao) return erro("Entre primeiro.", 401);
  const u = await usuario(sessao.e);
  if (!u?.ativo) return erro("Entre primeiro.", 401);
  if (u.hash) {
    if (await bloqueado(sessao.e)) return erro("Muitas tentativas. Aguarde 15 minutos.", 429);
    if (!(await conferirSenha(corpo.atual, u.hash))) { await errou(sessao.e); return erro("A senha atual está incorreta.", 401); }
  }
  const ruim = validarSenha(corpo.nova);
  if (ruim) return erro(ruim, 400);
  await gravar(sessao.e, { ...u, hash: await fazerHash(corpo.nova) });
  await acertou(sessao.e);
  return json({ ok: true }, 200, { "set-cookie": await cookieSessao(sessao.e, papelDe(sessao.e, u), true) });
}

// o administrador troca o papel de alguém que já tem cadastro
async function papel(corpo) {
  if (!ehAdmin(corpo.admin)) return erro("Token de administrador inválido.", 403);
  if (!papelValido(corpo.papel)) return erro("Escolha o papel (admin, infra ou técnico).", 400);
  const email = normalizar(corpo.email), u = await usuario(email), ap = await (await armazem("aprovados")).get(sha(email), { type: "json" });
  if (!u && !ap) return erro("Essa pessoa ainda não tem cadastro. Gere um link de cadastro com o papel desejado.", 404);
  if (u) await gravar(email, { ...u, role: corpo.papel });
  if (ap) await (await armazem("aprovados")).setJSON(sha(email), { ...ap, papel: corpo.papel });
  return json({ ok: true, aviso: "Quem já está com o site aberto passa a ter o novo papel no próximo login (até 8 horas)." });
}

async function eu(req) {
  const sessao = await sessaoDe(req);
  if (!sessao) return erro("Entre primeiro.", 401);
  const u = await usuario(sessao.e);
  const p = papelDe(sessao.e, u);
  return json({ email: sessao.e, papel: p, papelRotulo: PAPEIS[p], temSenha: !!u?.hash });
}

export default async function (req) {
  if (!env("OMR_SESSAO_SEGREDO") || env("OMR_SESSAO_SEGREDO").length < 24) return erro("Servidor sem OMR_SESSAO_SEGREDO (mín. 24 caracteres).", 500);
  const rota = new URL(req.url).pathname.replace(/\/+$/, "").split("/").pop();
  if (rota === "ativar" && req.method === "GET") return ativar(req, {});
  if (rota === "aprovar" && req.method === "GET") return aprovar(req, {});
  if (rota === "eu" && req.method === "GET") return eu(req);
  if (req.method !== "POST") return erro("Método não permitido.", 405);
  let corpo = {};
  try { corpo = await req.json(); } catch { return erro("Pedido inválido."); }
  switch (rota) {
    case "convite": return convite(corpo, req);
    case "redefinir": return redefinir(corpo);
    case "solicitar": return solicitar(corpo, req);
    case "aprovar": return aprovar(req, corpo);
    case "ativar": return ativar(req, corpo);
    case "entrar": return entrar(corpo);
    case "esqueci": return esqueci(corpo);
    case "senha": return senha(req, corpo);
    case "papel": return papel(corpo);
    case "sair": return json({ ok: true }, 200, { "set-cookie": "omr_sessao=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
    default: return erro("Rota inexistente.", 404);
  }
}

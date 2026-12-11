// Login do OMR: e-mail autorizado + código de 6 dígitos do app autenticador (Microsoft Authenticator).
// Rotas (todas em /api/auth/): convite, redefinir (só o administrador), ativar (1º acesso), entrar, sair.
// Variáveis no Netlify: OMR_EMAILS, OMR_SESSAO_SEGREDO, OMR_ADMIN_TOKEN, OMR_SESSAO_HORAS (opcional, padrão 8).
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { assinar, ler, normalizar, permitido } from "../shared/sessao.mjs";
import { conferir, novoSegredo, uri } from "../shared/totp.mjs";

export const config = { path: "/api/auth/*" };

const env = n => (globalThis.Netlify?.env?.get(n)) ?? process.env[n] ?? "";
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...extra } });
const erro = (msg, status = 400) => json({ erro: msg }, status);
const sha = t => createHash("sha256").update(t).digest("hex");

// armazenamento: Netlify Blobs (em teste local, memória: OMR_ARMAZEM_MEMORIA=1)
const memoria = new Map();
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

async function cookieSessao(email) {
  const horas = Number(env("OMR_SESSAO_HORAS")) || 8;
  const t = await assinar({ t: "sessao", e: email, x: Math.floor(Date.now() / 1000) + horas * 3600 }, env("OMR_SESSAO_SEGREDO"));
  return `omr_sessao=${t}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${horas * 3600}`;
}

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
  if (!permitido(email, env("OMR_EMAILS"))) return erro("Esse e-mail não está na lista OMR_EMAILS.", 400);
  const u = await usuario(email);
  if (u?.ativo) return erro("Essa pessoa já cadastrou o celular. Para trocar de celular, use Redefinir.", 409);
  const t = await assinar({ t: "convite", e: email, x: Math.floor(Date.now() / 1000) + 48 * 3600 }, env("OMR_SESSAO_SEGREDO"));
  return json({ link: new URL("/ativar?t=" + t, req.url).href, expira: "48 horas" });
}

async function redefinir(corpo) {
  if (!ehAdmin(corpo.admin)) return erro("Token de administrador inválido.", 403);
  await (await armazem("usuarios")).delete(sha(normalizar(corpo.email)));
  return json({ ok: true });
}

async function ativar(req, corpo) {
  const url = new URL(req.url);
  const c = await ler(req.method === "GET" ? url.searchParams.get("t") : corpo.t, env("OMR_SESSAO_SEGREDO"));
  if (!c || c.t !== "convite" || !permitido(c.e, env("OMR_EMAILS"))) return erro("Convite inválido ou vencido. Peça um novo ao administrador.", 403);
  let u = await usuario(c.e);
  if (u?.ativo) return erro("Este convite já foi usado. Entre com o código do app.", 409);
  if (req.method === "GET") {
    if (!u) { u = { segredo: novoSegredo(), ativo: false, ultimo: 0 }; await gravar(c.e, u); }
    return json({ email: c.e, segredo: u.segredo, uri: uri(c.e, u.segredo) });
  }
  if (!u || await bloqueado(c.e)) return erro("Abra o convite de novo.", 400);
  const usado = conferir(u.segredo, corpo.codigo);
  if (usado === null) { await errou(c.e); return erro("Código errado. Confira o horário do celular e tente de novo.", 401); }
  await gravar(c.e, { segredo: u.segredo, ativo: true, ultimo: usado });
  await acertou(c.e);
  return json({ ok: true }, 200, { "set-cookie": await cookieSessao(c.e) });
}

async function entrar(corpo) {
  const email = normalizar(corpo.email), padrao = () => erro("E-mail ou código inválido.", 401);
  if (!permitido(email, env("OMR_EMAILS"))) return padrao();
  if (await bloqueado(email)) return erro("Muitas tentativas. Aguarde 15 minutos.", 429);
  const u = await usuario(email), usado = u?.ativo ? conferir(u.segredo, corpo.codigo, u.ultimo) : null;
  if (usado === null) { await errou(email); return padrao(); }
  await gravar(email, { segredo: u.segredo, ativo: true, ultimo: usado });
  await acertou(email);
  return json({ ok: true }, 200, { "set-cookie": await cookieSessao(email) });
}

export default async function (req) {
  if (!env("OMR_SESSAO_SEGREDO") || env("OMR_SESSAO_SEGREDO").length < 24) return erro("Servidor sem OMR_SESSAO_SEGREDO (mín. 24 caracteres).", 500);
  const rota = new URL(req.url).pathname.replace(/\/+$/, "").split("/").pop();
  if (rota === "ativar" && req.method === "GET") return ativar(req, {});
  if (req.method !== "POST") return erro("Método não permitido.", 405);
  let corpo = {};
  try { corpo = await req.json(); } catch { return erro("Pedido inválido."); }
  switch (rota) {
    case "convite": return convite(corpo, req);
    case "redefinir": return redefinir(corpo);
    case "ativar": return ativar(req, corpo);
    case "entrar": return entrar(corpo);
    case "sair": return json({ ok: true }, 200, { "set-cookie": "omr_sessao=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
    default: return erro("Rota inexistente.", 404);
  }
}

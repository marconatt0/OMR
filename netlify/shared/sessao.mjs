// Cookie de sessão assinado (HMAC-SHA256). Usa só Web Crypto: roda na função (Node) e no edge (Deno).
const enc = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deb64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

async function chave(segredo) {
  return crypto.subtle.importKey("raw", enc.encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** Gera "carga.assinatura". obj precisa de x (expira, em segundos desde 1970). */
export async function assinar(obj, segredo) {
  const carga = b64(enc.encode(JSON.stringify(obj)));
  return carga + "." + b64(await crypto.subtle.sign("HMAC", await chave(segredo), enc.encode(carga)));
}

/** Devolve o objeto se a assinatura vale e não expirou; senão null. */
export async function ler(token, segredo) {
  try {
    if (!token || !segredo) return null;
    const [carga, ass] = token.split(".");
    if (!carga || !ass || !(await crypto.subtle.verify("HMAC", await chave(segredo), deb64(ass), enc.encode(carga)))) return null;
    const obj = JSON.parse(new TextDecoder().decode(deb64(carga)));
    return obj.x > Date.now() / 1000 ? obj : null;
  } catch { return null; }
}

export const normalizar = email => String(email || "").trim().toLowerCase();

/** lista: "a@x.com, @empresa.com.br" - e-mail inteiro ou domínio (começa com @). */
export function permitido(email, lista) {
  email = normalizar(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return false;
  return String(lista || "").split(/[,;\s]+/).map(normalizar).filter(Boolean)
    .some(i => i.startsWith("@") ? email.endsWith(i) : email === i);
}

export function cookieDe(req, nome) {
  return (req.headers.get("cookie") || "").split(/;\s*/).map(p => p.split("=")).find(p => p[0] === nome)?.slice(1).join("=") || "";
}

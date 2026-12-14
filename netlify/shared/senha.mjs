// Senha de cada pessoa: guardada só como hash scrypt (com sal próprio), nunca em texto.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const gerar = (senha, sal) => new Promise((ok, falha) => scrypt(senha, sal, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? falha(e) : ok(k)));

export async function fazerHash(senha) {
  const sal = randomBytes(16);
  return "s1$" + sal.toString("base64") + "$" + (await gerar(senha, sal)).toString("base64");
}

export async function conferirSenha(senha, guardado) {
  try {
    const [v, sal, h] = String(guardado).split("$");
    if (v !== "s1" || typeof senha !== "string" || !senha) return false;
    const esperado = Buffer.from(h, "base64"), obtido = await gerar(senha, Buffer.from(sal, "base64"));
    return esperado.length === obtido.length && timingSafeEqual(esperado, obtido);
  } catch { return false; }
}

/** Devolve a mensagem de erro, ou "" se a senha serve. */
export function validarSenha(s) {
  if (typeof s !== "string" || s.length < 10) return "A senha precisa ter pelo menos 10 caracteres.";
  if (s.length > 128) return "A senha pode ter no máximo 128 caracteres.";
  if (!/[A-Za-z]/.test(s) || !/\d/.test(s)) return "A senha precisa ter letras e números.";
  return "";
}

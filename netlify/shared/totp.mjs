// TOTP (RFC 6238): o mesmo código de 6 dígitos do Microsoft Authenticator, Google Authenticator, etc.
import { createHmac, randomBytes } from "node:crypto";

const ALFA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const novoSegredo = () => base32(randomBytes(20));

export function base32(buf) {
  let bits = "", out = "";
  for (const b of buf) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i < bits.length; i += 5) out += ALFA[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return out;
}

function debase32(s) {
  let bits = "";
  for (const c of s.replace(/=+$/, "")) bits += ALFA.indexOf(c).toString(2).padStart(5, "0");
  return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
}

export function codigo(segredo, contador) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(contador));
  const h = createHmac("sha1", debase32(segredo)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, "0");
}

/** Confere o código (janela de ±1 período de 30 s). Devolve o contador usado, ou null.
 *  `ultimo` é o último contador já aceito: o mesmo código não vale duas vezes. */
export function conferir(segredo, texto, ultimo = 0, agora = Date.now()) {
  texto = String(texto || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(texto)) return null;
  const atual = Math.floor(agora / 30000);
  for (const c of [atual, atual - 1, atual + 1]) if (c > ultimo && codigo(segredo, c) === texto) return c;
  return null;
}

export const uri = (email, segredo) =>
  `otpauth://totp/OMR:${encodeURIComponent(email)}?secret=${segredo}&issuer=OMR&algorithm=SHA1&digits=6&period=30`;

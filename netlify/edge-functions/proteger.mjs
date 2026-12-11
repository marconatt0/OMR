// Barreira na frente de TODO o site: sem cookie de sessão válido, ninguém recebe o index.html (que leva os dados).
import { cookieDe, ler, permitido } from "../shared/sessao.mjs";

export default async (req, context) => {
  const s = await ler(cookieDe(req, "omr_sessao"), Netlify.env.get("OMR_SESSAO_SEGREDO"));
  // vale só enquanto o e-mail continua na lista: tirar da OMR_EMAILS derruba a sessão
  if (s && s.t === "sessao" && permitido(s.e, Netlify.env.get("OMR_EMAILS"))) {
    const r = await context.next();
    r.headers.set("cache-control", "private, no-store");
    return r;
  }
  if (req.method === "GET" && (req.headers.get("accept") || "").includes("text/html")) return Response.redirect(new URL("/login", req.url), 302);
  return new Response("Não autorizado", { status: 401 });
};

// páginas de login/ativação/administração e o QR não levam dados
export const config = {
  path: "/*",
  excludedPath: ["/login", "/login/*", "/ativar", "/ativar/*", "/admin", "/admin/*", "/qr.js", "/logo_claro.png", "/favicon.ico", "/api/auth/*"],
};

// Barreira na frente de TODO o site: sem cookie de sessão válido, ninguém recebe o index.html (que leva os dados).
import { cookieDe, ler, permitido } from "../shared/sessao.mjs";

export default async (req, context) => {
  const s = await ler(cookieDe(req, "omr_sessao"), Netlify.env.get("OMR_SESSAO_SEGREDO"));
  // e-mail da lista: tirar da OMR_EMAILS derruba a sessão. Quem entrou por aprovação (a=1) vale até o cookie vencer
  if (s && s.t === "sessao" && (s.a === 1 || permitido(s.e, Netlify.env.get("OMR_EMAILS")))) {
    // sem senha definida (cadastro antigo): só a página /senha abre, até a pessoa criar a senha
    if (s.s === 0 && !/^\/senha\/?$/.test(new URL(req.url).pathname)) {
      return (req.headers.get("accept") || "").includes("text/html") ? Response.redirect(new URL("/senha", req.url), 302) : new Response("Defina sua senha", { status: 403 });
    }
    // dados privados (planilha do MOS): só infra e admin; técnico (ou cookie antigo, sem papel) recebe 403
    if (new URL(req.url).pathname.startsWith("/privado/") && s.r !== "infra" && s.r !== "admin") return new Response("Sem permissão", { status: 403 });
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
  excludedPath: ["/login", "/login/*", "/ativar", "/ativar/*", "/admin", "/admin/*", "/solicitar", "/solicitar/*", "/esqueci", "/esqueci/*", "/aprovar", "/aprovar/*", "/qr.js", "/logo_claro.png", "/favicon.ico", "/api/auth/*"],
};

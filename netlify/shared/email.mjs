// Envio de e-mail por SMTP (Gmail com senha de app, Office 365, Brevo, Resend...). Variáveis: SMTP_HOST, SMTP_PORT (465),
// SMTP_USER, SMTP_PASS, SMTP_FROM (padrão = SMTP_USER). Em teste local, OMR_EMAIL_TESTE=1 guarda os e-mails em globalThis.__emails.
const env = n => (globalThis.Netlify?.env?.get(n)) ?? process.env[n] ?? "";

export async function enviar({ para, assunto, texto }) {
  if (process.env.OMR_EMAIL_TESTE) { (globalThis.__emails ||= []).push({ para, assunto, texto }); return; }
  if (!env("SMTP_HOST") || !env("SMTP_USER") || !env("SMTP_PASS")) throw new Error("SMTP não configurado");
  const { default: nodemailer } = await import("nodemailer");
  const porta = Number(env("SMTP_PORT")) || 465;
  await nodemailer.createTransport({ host: env("SMTP_HOST"), port: porta, secure: porta === 465, auth: { user: env("SMTP_USER"), pass: env("SMTP_PASS") } })
    .sendMail({ from: env("SMTP_FROM") || env("SMTP_USER"), to: para, subject: assunto, text: texto });
}

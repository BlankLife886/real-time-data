import type { NotifyConfig } from "./notify";

/** SMTP 邮件推送：支持 QQ/163/Gmail 等任意 SMTP，465 用 SSL、587 用 STARTTLS */
export async function sendMail(
  cfg: Pick<NotifyConfig, "smtpHost" | "smtpPort" | "smtpUser" | "smtpPass" | "mailTo">,
  subject: string,
  text: string,
  html?: string,
): Promise<void> {
  const nodemailer = (await import("nodemailer")).default;
  const port = Number(cfg.smtpPort) || 465;
  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost.trim(),
    port,
    secure: port === 465,
    auth: { user: cfg.smtpUser.trim(), pass: cfg.smtpPass.trim() },
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  });
  await transporter.sendMail({
    from: `"时事数据站" <${cfg.smtpUser.trim()}>`,
    to: cfg.mailTo.trim() || cfg.smtpUser.trim(),
    subject,
    text,
    html: html ?? `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre>`,
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

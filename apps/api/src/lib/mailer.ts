import type { Env } from "../env.js";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** Sends through Resend's HTTPS API (port 443), so no SMTP port needs to be open on the server. */
export function resendMailer(apiKey: string, from: string): Mailer {
  return {
    async send(m) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Resend refused the email: ${res.status} ${await res.text()}`);
    },
  };
}

/** Null when no email service is configured: "Forgot password?" then tells people to ask the admin. */
export function createMailer(env: Env): Mailer | null {
  if (env.RESEND_API_KEY && env.MAIL_FROM) return resendMailer(env.RESEND_API_KEY, env.MAIL_FROM);
  if (env.MAIL_LOG && env.NODE_ENV !== "production") return logMailer();
  return null;
}

/** Local development: the email, reset link included, goes to the API's console. */
function logMailer(): Mailer {
  return {
    async send(m) {
      console.info(`\n--- email to ${m.to}: ${m.subject}\n${m.text}\n---\n`);
    },
  };
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function resetEmail(opts: { name: string; link: string; company: string }): Omit<MailMessage, "to"> {
  const { name, link, company } = opts;
  return {
    subject: `Reset your ${company} password`,
    text: [
      `Hi ${name},`,
      "",
      `Someone asked to reset the password for your ${company} account. To choose a new password, open this link:`,
      link,
      "",
      "The link works once and expires in 30 minutes. If you didn't ask for this, ignore this email; your password stays the same.",
    ].join("\n"),
    html: `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#18181b;max-width:480px">
<p>Hi ${escape(name)},</p>
<p>Someone asked to reset the password for your ${escape(company)} account.</p>
<p><a href="${escape(link)}" style="display:inline-block;background:#18181b;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">Choose a new password</a></p>
<p style="color:#52525b;font-size:13px">The link works once and expires in 30 minutes. If you didn't ask for this, ignore this email; your password stays the same.</p>
</div>`,
  };
}

/** Sends the emails of the live version, through Resend. There is only one kind: a code to sign up or sign in. */

export interface Mail {
  to: string
  subject: string
  text: string
  html: string
}
export type SendMail = (mail: Mail) => Promise<void>

/** Nothing when the server has no email set up. RESEND_URL is for tests. */
export function mailer(env: { RESEND_API_KEY?: string; MAIL_FROM?: string; RESEND_URL?: string }): SendMail | undefined {
  const { RESEND_API_KEY: key, MAIL_FROM: from, RESEND_URL: url = 'https://api.resend.com' } = env
  if (!key || !from) return undefined
  return async ({ to, subject, text, html }) => {
    const res = await fetch(`${url}/emails`, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      // Resend refuses requests without a User-Agent, and Cloudflare does not add one.
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'vibehangar' },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
    })
    if (!res.ok) throw new Error(`Resend answered with ${res.status}: ${(await res.text()).slice(0, 300)}`)
  }
}

/** No links in it, so people do not get used to clicking on one and typing their password. */
export function codeMail(to: string, code: string, minutes: number): Mail {
  const how = `Type it on the page where you asked for it. It works for ${minutes} minutes.`
  const safe = 'Nobody from Vibehangar will ever ask you for this code or for your master password. If you did not ask for it, you can ignore this email.'
  return {
    to, subject: `${code} is your Vibehangar code`, text: `Your Vibehangar code is ${code}\n\n${how}\n\n${safe}\n`,
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:440px;margin:0 auto;padding:32px 20px;color:#16181d"><p style="font-size:16px;margin:0 0 12px">Your Vibehangar code is</p><p style="font-size:36px;font-weight:700;letter-spacing:6px;margin:0 0 20px;font-family:ui-monospace,Menlo,Consolas,monospace">${code}</p><p style="font-size:16px;line-height:1.5;margin:0 0 20px">${how}</p><p style="font-size:14px;line-height:1.5;color:#5c6270;margin:0">${safe}</p></div>`,
  }
}

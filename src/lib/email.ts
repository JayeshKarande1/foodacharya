import type { Env } from '../types';

export interface SendOtpResult {
  delivered: boolean;
  provider: 'resend' | 'console';
}

export async function sendOtpEmail(env: Env, email: string, otp: string): Promise<SendOtpResult> {
  const from = env.EMAIL_FROM || 'FOODAACHARYA <noreply@foodaacharya.in>';

  if (!env.RESEND_API_KEY) {
    if (env.DEV_MODE !== 'true') throw new Error('Email delivery is not configured');
    console.log(
      JSON.stringify({
        event: 'otp_dev_log',
        email,
        otp,
        note: 'RESEND_API_KEY not configured; OTP logged for development',
      })
    );
    return { delivered: false, provider: 'console' };
  }

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #faf8fc; border: 1px solid #e5dcf0; border-radius: 12px;">
      <h2 style="color: #2e104d; margin: 0 0 12px;">FOODAACHARYA Paid Resources</h2>
      <p style="color: #362d42; font-size: 15px; line-height: 1.5; margin: 0 0 16px;">
        Use this one-time verification code to sign in to your FOODAACHARYA Resources account:
      </p>
      <div style="background: #2e104d; color: #f2c652; font-size: 28px; font-weight: 700; letter-spacing: 6px; text-align: center; padding: 14px 20px; border-radius: 10px; margin: 0 0 16px;">
        ${otp}
      </div>
      <p style="color: #6b5e7a; font-size: 13px; margin: 0;">
        This code expires in 10 minutes. If you did not request it, you can ignore this email.
      </p>
    </div>
  `;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: `Your FOODAACHARYA verification code: ${otp}`,
      html,
      text: `Your FOODAACHARYA verification code is ${otp}. It expires in 10 minutes.`,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    console.error(
      JSON.stringify({
        event: 'resend_error',
        status: response.status,
        body,
      })
    );
    throw new Error('Failed to send OTP email');
  }

  return { delivered: true, provider: 'resend' };
}

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  ADMIN_EMAILS: string;
  EMAIL_FROM: string;
  DEV_MODE?: string;
  RESEND_API_KEY?: string;
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
}

export interface AppUser {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  role: 'user' | 'admin';
  created_at: number;
}

export interface AppVariables {
  user: AppUser | null;
}

export type AppContextEnv = {
  Bindings: Env;
  Variables: AppVariables;
};

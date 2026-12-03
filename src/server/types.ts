
export type Env = Omit<Cloudflare.Env, 'API_RATE_LIMITER'> & {
  API_RATE_LIMITER?: RateLimit;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_HOSTNAME?: string;
  BOLD_IDENTITY_KEY?: string;
  BOLD_SECRET_KEY?: string;
  BOLD_SANDBOX_WEBHOOK?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  BREVO_API_KEY?: string;
  DIAN_CONFIG?: string;
  DIAN_SOFTWARE_PIN?: string;
  DIAN_CERTIFICATE?: string;
};

export interface AppBindings {
  Bindings: Env;
  Variables: {
    requestMeta: RequestMeta;
  };
}

export interface RequestMeta {
  sourcePage: string | null;
  ipCountry: string | null;
  userAgent: string | null;
  ip: string | null;
}

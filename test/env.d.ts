/// <reference types="@cloudflare/vitest-plugin/types" />

declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import('@cloudflare/vitest-plugin').D1Migration[];
    MIGRATIONS_DB: D1Database;
    TURNSTILE_SECRET_KEY?: string;
    BOLD_IDENTITY_KEY?: string;
    BOLD_SECRET_KEY?: string;
    BOLD_SANDBOX_WEBHOOK?: string;
    BREVO_API_KEY?: string;
    DIAN_CONFIG?: string;
    DIAN_SOFTWARE_PIN?: string;
    DIAN_CERTIFICATE?: string;
  }
}

declare module '*?raw' {
  const content: string;
  export default content;
}

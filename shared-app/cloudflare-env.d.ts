declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    ARZU_BOOTSTRAP_ACCOUNTS?: string;
    ARZU_AUTH_PEPPER?: string;
  }
}

// The client's library reads `import.meta.env` and imports a markdown resource with `?raw`;
// both are Vite features, and this bundle is built by Vite, so the same ambient types apply.
/// <reference types="vite/client" />

// The Client's build setting for a Native App (apps/client/src/app.d.ts), which its library reads.
// The Headless Client is not one, so vite.config.ts defines it as null.
declare const __INSTALLED_BUILD__: { accountIssuer: string | null; webClientUrl: string | null } | null

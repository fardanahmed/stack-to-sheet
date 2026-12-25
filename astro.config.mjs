import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://fardanahmed.github.io',
  base: '/stack-to-sheet/',
  output: 'static',
  trailingSlash: 'always',
  integrations: [react(), sitemap()],
  devToolbar: { enabled: false },
  security: {
    // "The files stay on your computer" is a rule here and not only a sentence: the browser refuses every other address.
    csp: {
      directives: [
        "default-src 'none'",
        "connect-src 'self'",
        "img-src 'self' blob:",
        "font-src 'self' blob: data:",
        "worker-src 'self' blob:",
        "form-action 'none'",
        "base-uri 'none'",
      ],
      styleDirective: { resources: ["'self'", "'unsafe-inline'"] },
    },
  },
});

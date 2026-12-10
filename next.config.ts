import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

function buildCsp(isDev: boolean): string {
  if (isDev) {
    return [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data:",
      "media-src 'self' blob:",
      "connect-src 'self' https://generativelanguage.googleapis.com https://storage.googleapis.com https://cdn.jsdelivr.net",
      "worker-src 'self' blob:",
      "font-src 'self' data:",
    ].join("; ");
  }

  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "connect-src 'self' https://generativelanguage.googleapis.com https://storage.googleapis.com https://cdn.jsdelivr.net",
    "worker-src 'self' blob:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com https://ai.studio https://*.ai.studio https://*.googleusercontent.com https://*.usercontent.goog",
    "form-action 'self'",
  ].join("; ");
}

export default function nextConfig(phase: string): NextConfig {
  const isDev = phase === PHASE_DEVELOPMENT_SERVER;
  const csp = buildCsp(isDev);

  return {
    output: "standalone",
    distDir: isDev ? ".next-dev" : ".next",
    devIndicators: false,
    reactStrictMode: true,
    poweredByHeader: false,
    images: { unoptimized: true },
    eslint: { ignoreDuringBuilds: false },
    typescript: { ignoreBuildErrors: false },
    outputFileTracingExcludes: {
      "*": [
        "./.data/**/*",
        "./.aistudio/**/*",
        "./.next-dev/**/*",
        "./docs/**/*",
        "./scripts/**/*",
        "./public/assets/**/*",
        "./public/mediapipe/**/*",
        "./tests/**/*",
        "./e2e/**/*",
        "./test-results/**/*",
        "./playwright-report/**/*",
        "./.playwright-cli/**/*",
        "./node_modules/typescript/**/*",
        "./node_modules/@swc/core*/**/*",
        "./node_modules/@img/**/*",
        "./node_modules/sharp/**/*",
        "./node_modules/caniuse-lite/**/*",
        "./node_modules/@playwright/**/*",
        "./node_modules/playwright/**/*",
        "./node_modules/playwright-core/**/*",
        "./node_modules/@axe-core/**/*",
        "./node_modules/vitest/**/*",
        "./node_modules/eslint/**/*",
        "./node_modules/@types/**/*",
        "./node_modules/three/**/*",
        "./node_modules/@react-three/**/*",
        "./node_modules/postprocessing/**/*",
        "./node_modules/@mediapipe/**/*",
        "**/node_modules/react{,-dom,-dom-server-turbopack}/**/*.development.js",
        "**/node_modules/react-dom/cjs/react-dom-server-legacy.*.js",
        "**/node_modules/react-dom/cjs/react-dom-server.edge.production.js",
        "**/node_modules/react-dom/cjs/react-dom-server.browser.production.js",
        "**/node_modules/next/dist/compiled/amphtml-validator/**/*",
        "**/node_modules/next/dist/compiled/babel/**/*",
        "**/node_modules/next/dist/compiled/babel-packages/**/*",
        "**/node_modules/next/dist/compiled/@babel/**/*",
        "**/node_modules/next/dist/compiled/webpack/**/*",
        "**/node_modules/next/dist/compiled/webpack-sources/**/*",
        "**/node_modules/next/dist/compiled/terser/**/*",
        "**/node_modules/next/dist/compiled/@vercel/nft/**/*",
        "**/node_modules/next/dist/compiled/edge-runtime/**/*",
        "**/node_modules/next/dist/compiled/@edge-runtime/**/*",
        "**/node_modules/next/dist/compiled/next-server/*turbo*.js",
        "**/node_modules/next/dist/compiled/next-server/*experimental*.js",
        "**/node_modules/next/dist/compiled/next-server/pages*.js",
        "**/node_modules/next/dist/compiled/@next/font/**/*",
        "**/node_modules/next/dist/compiled/next-devtools/**/*",
        "**/node_modules/next/dist/compiled/source-map08/**/*",
        "**/node_modules/next/dist/compiled/comment-json/**/*",
        "**/node_modules/next/dist/compiled/conf/**/*",
        "**/node_modules/next/dist/build/webpack/**/*",
        "**/node_modules/next/dist/build/swc/**/*",
        "**/node_modules/next/dist/build/analysis/**/*",
        "**/node_modules/next/dist/build/babel/**/*",
        "**/node_modules/next/dist/build/turbopack*/**/*",
        "**/node_modules/next/dist/build/entries*",
        "**/node_modules/next/dist/build/webpack-config*",
        "**/node_modules/next/dist/server/lib/router-utils/setup-dev-bundler*",
        "**/node_modules/next/dist/server/dev/hot-reloader-webpack*",
        "**/node_modules/next/dist/server/dev/hot-reloader-turbopack*",
        "**/node_modules/next/dist/server/dev/next-dev-server*",
        "**/node_modules/next/dist/server/dev/middleware-*",
        "**/node_modules/next/dist/server/dev/browser-logs/**/*",
        "**/node_modules/next/dist/server/dev/hot-middleware*",
        "**/node_modules/next/dist/server/typescript/**/*",
        "**/node_modules/next/dist/experimental/testmode/**/*",
        "**/node_modules/next/dist/client/dev/**/*",
        "**/node_modules/next/dist/next-devtools/userspace/**/*",
        "**/node_modules/next/dist/pages/**/*",
        "**/node_modules/next/dist/compiled/postcss*/**/*",
        "**/node_modules/next/dist/compiled/cssnano*/**/*",
        "**/node_modules/postcss/**/*",
      ],
    },
    experimental: {
      optimizePackageImports: ["lucide-react", "@react-three/drei", "@react-three/fiber"],
    },
    async headers() {
      return [
        {
          source: "/(.*)",
          headers: [
            { key: "Content-Security-Policy", value: csp },
            {
              key: "Permissions-Policy",
              value:
                "camera=(self), microphone=(self), publickey-credentials-get=(self), publickey-credentials-create=(self), geolocation=(self), clipboard-write=(self), usb=()",
            },
            {
              key: "Strict-Transport-Security",
              value: "max-age=63072000; includeSubDomains",
            },
            { key: "X-Content-Type-Options", value: "nosniff" },
            { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
            { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
            // Required together with COOP for crossOriginIsolated=true —
            // MediaPipe's threaded WASM (hand tracking) needs SAB and fails
            // with "init did not return a callable function" without this.
            { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
            { key: "Cross-Origin-Resource-Policy", value: "cross-origin" },
          ],
        },
        {
          source: "/sw.js",
          headers: [
            { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
            { key: "Service-Worker-Allowed", value: "/" },
          ],
        },
      ];
    },
  };
}

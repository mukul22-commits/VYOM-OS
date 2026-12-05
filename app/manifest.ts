import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/os",
    name: "VYOM — Spatial Operating System",
    short_name: "VYOM OS",
    description: "Spatial operating system for personal work, AI assistance, calls, and secure workflows across desktop and phone.",
    start_url: "/os",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#04081a",
    theme_color: "#04081a",
    categories: ["productivity", "utilities"],
    icons: [
      {
        src: "/pwa-192x192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa-maskable-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}

import pkg from "../package.json";

function llmsSection(title: string, dir: string, description: string) {
  return {
    title,
    description,
    contentCollection: "docs",
    contentFilters: [{ field: "path", operator: "LIKE" as const, value: `/docs/${dir}%` }],
  };
}

export default defineNuxtConfig({
  devtools: { enabled: false },
  extends: ["docus"],
  modules: ["@nuxt/scripts", "nuxt-llms", "@nuxt/fonts"],
  routeRules: {
    // default
    "/": { prerender: true },
    "/docs": { redirect: "/docs/getting-started" },
  },

  // SEO
  site: { name: 'Nuxt I18n', url: "https://i18n.nuxtjs.org" },

  image: {
    domains: ["raw.githubusercontent.com"],
  },

  nitro: {
    prerender: {
      crawlLinks: true,
    },
  },

  runtimeConfig: {
    public: {
      version: pkg.version,
      scripts: {
        cloudflareWebAnalytics: {
          // NUXT_PUBLIC_SCRIPTS_CLOUDFLARE_WEB_ANALYTICS_TOKEN
          token: "",
        },
      },
    },
  },

  llms: {
    domain: "https://i18n.nuxtjs.org",
    title: "Nuxt i18n Docs",
    description:
      "Nuxt i18n is a powerful internationalization (i18n) module for Nuxt powered by Vue i18n.",
    full: {
      title: "Nuxt i18n Docs",
      description:
        "The complete Nuxt i18n documentation written in Markdown (MDC syntax).",
    },
    // defining sections replaces the single flat list generated per content collection
    sections: [
      llmsSection("Getting Started", "getting-started", "Installation, basic usage and Vue I18n configuration."),
      llmsSection("Guide", "guide", "Task-oriented guides for routing, locale detection, SEO, message loading, domains, layers and migration."),
      llmsSection("API", "api", "Reference of the module options, runtime config and the APIs added to Vue I18n, Vue and Nuxt."),
      llmsSection("Components", "components", "Reference of the components provided by the module."),
      llmsSection("Composables", "composables", "Reference of the auto-imported composables and config helpers."),
      llmsSection("Compiler Macros", "compiler-macros", "Reference of the deprecated compiler macros."),
    ],
    notes: [
      `This documentation covers @nuxtjs/i18n v${pkg.version.split(".")[0]} (latest: v${pkg.version}), the documentation of older versions is hosted on https://v9.i18n.nuxtjs.org.`,
      "Every documentation page is available as Markdown by prefixing its path with /raw and appending .md, e.g. https://i18n.nuxtjs.org/raw/docs/api/options.md.",
    ],
  },

  css: ["~/assets/css/main.css"],

  typescript: { strict: false },

  $development: {
    scripts: {
      enabled: false,
    },
  },

  scripts: {
    registry: {
      cloudflareWebAnalytics: { trigger: "onNuxtReady" },
    },
  },

  compatibilityDate: "2024-09-26",
});
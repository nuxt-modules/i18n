export default defineAppConfig({
  // Docus locale
  docus: {
    locale: "en",
  },

  // Theme
  ui: {
    colors: {
      primary: "green",
      neutral: "zinc",
    },
    prose: {
      // the default `file-type-env` icon derived from the extension does not exist
      codeIcon: {
        env: "i-vscode-icons-file-type-dotenv",
      },
    },
  },
  theme: {
    radius: 0.25,
  },

  // SEO
  seo: {
    title: "Nuxt I18n",
  },

  // Header
  header: {
    logo: {
      light: "/logo-light.svg",
      dark: "/logo-dark.svg",
      alt: "Nuxt i18n",
    },
  },

  // Social links
  socials: {
    nuxt: "https://nuxt.com",
  },

  // GitHub integration (edit this page, report issue)
  github: {
    url: "https://github.com/nuxt-modules/i18n",
    branch: "main",
    rootDir: "docs",
  },

  // Table of Contents
  toc: {
    title: "On this page",
    bottom: {
      edit: 'https://github.com/nuxt-modules/i18n/edit/main/docs/content',
      title: "Community",
      links: [
        {
          icon: "i-lucide-star",
          label: "Star on GitHub",
          to: "https://github.com/nuxt-modules/i18n",
          target: "_blank",
        },
      ],
    },
  },
});

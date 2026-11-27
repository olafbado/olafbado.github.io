import { defineAstroPaperConfig } from "./src/types/config";

export default defineAstroPaperConfig({
  site: {
  url: "https://olafbado.github.io/",
  title: "Olaf Bado",
  description: "Engineering blog covering cloud infrastructure, backend engineering, distributed systems and hands-on projects.",
  author: "Olaf Bado",
  profile: "https://olafbado.github.io/",
  ogImage: "default-og.jpg",
  lang: "en",
  timezone: "Europe/Warsaw",
  dir: "ltr",
},
  posts: {
    perPage: 4,
    perIndex: 4,
  },
  features: {
    lightAndDarkMode: true,
    dynamicOgImage: true,
    showArchives: true,
    showBackButton: true,
    editPost: {
      enabled: true,
      url: "https://github.com/satnaing/astro-paper/edit/main/",
    },
    search: "pagefind",
    toc: true,
  },
  socials: [
    { name: "github",   url: "https://github.com/OlafBado" },
    { name: "linkedin", url: "https://www.linkedin.com/in/olaf-bado/" },
  ],
  shareLinks: [
    { name: "linkedin", url: "https://www.linkedin.com/sharing/share-offsite/?url=" },
  ],
});
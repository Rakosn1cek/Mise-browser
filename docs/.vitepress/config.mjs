import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Mise Browser',
  description: 'Keyboard-first, container-isolated web browser for fanless Linux systems',
  base: '/Mise-browser/',
  head: [
    ['link', { rel: 'icon', href: '/Mise-browser/logo.png?v=1.10.1' }],
    ['link', { rel: 'me', href: 'https://mastodon.social/@misebrowser' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'Mise Browser' }],
    ['meta', { property: 'og:title', content: 'Mise Browser' }],
    ['meta', { property: 'og:description', content: 'An efficient, keyboard-first, and container-isolated web browser engineered specifically for low-resource and fanless Linux hardware.' }],
    ['meta', { property: 'og:image', content: 'https://rakosn1cek.github.io/Mise-browser/og-image.png?v=1.0.2' }],
    ['meta', { property: 'og:image:width', content: '1280' }],
    ['meta', { property: 'og:image:height', content: '640' }],
    ['meta', { property: 'og:url', content: 'https://rakosn1cek.github.io/Mise-browser/' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:title', content: 'Mise Browser' }],
    ['meta', { name: 'twitter:description', content: 'An efficient, keyboard-first, and container-isolated web browser engineered specifically for low-resource and fanless Linux hardware.' }],
    ['meta', { name: 'twitter:image', content: 'https://rakosn1cek.github.io/Mise-browser/og-image.png?v=1.0.2' }]
  ],
  themeConfig: {
    logo: '/logo.png?v=1.10.1',
    siteTitle: 'Mise Browser',
    nav: [
      { text: 'Guide', link: '/guide/getting-started' },
      { text: 'Features', link: '/guide/navigation' },
      { text: 'Sentinel', link: '/guide/mise-sentinel' },
      { text: 'Scripts', link: '/guide/community-scripts' },
      { text: 'Blog', link: '/blog/' },
      { text: 'Policies', link: '/guide/privacy-policy' },
      { text: 'Reference', link: '/reference/keybinds' },
      { text: 'GitHub', link: 'https://github.com/Rakosn1cek/Mise-browser' }
    ],
    sidebar: [
      {
        text: 'Perspectives & Essays',
        items: [
          { text: 'Blog Overview', link: '/blog/' },
          { text: 'The Illusion of Corporate Safety', link: '/blog/the-illusion-of-corporate-safety' },
          { text: 'The False Panacea of Encrypted DNS', link: '/blog/the-false-panacea-of-encrypted-dns' }
        ]
      },
      {
        text: 'Engineering Chronicles',
        items: [
          { text: 'Webview Focus Limbo', link: '/blog/the-webview-focus-limbo' },
          { text: 'Find-in-Page Focus Trap', link: '/blog/the-find-in-page-focus-trap' },
          { text: 'The Ghostery IPC Civil War', link: '/blog/the-ghostery-ipc-civil-war' },
          { text: 'The Modularisation Minefield', link: '/blog/the-modularisation-minefield' },
          { text: 'The Silent Truncation Trap', link: '/blog/the-silent-truncation-trap' },
          { text: 'Leak-Proof Private Workspace', link: '/blog/the-anatomy-of-a-leak-proof-private-workspace' },
          { text: 'Taming the Main Process', link: '/blog/taming-the-electron-main-process' },
          { text: 'The Awakening Cascade', link: '/blog/tab-traversal-awakening-cascade' },
          { text: 'Dark Reader Dilemma', link: '/blog/dark-reader-navigation-persistence' },
          { text: 'Link Hints & Shadow DOM', link: '/blog/shadow-dom-link-hints' },
          { text: 'Accidental Tab Resurrection', link: '/blog/accidental-tab-resurrection' },
          { text: 'Google Auth & Botguard', link: '/blog/google-auth-rrk46-botguard' },
          { text: 'Shadow DOM Keyboard Trap', link: '/blog/shadow-dom-keyboard-trap' },
          { text: 'The "Zero-RAM" Tab Myth', link: '/blog/tab-hibernation-zero-ram-myth' }
        ]
      },
      {
        text: 'Getting Started',
        items: [
          { text: 'Overview & Philosophy', link: '/guide/getting-started' },
          { text: 'Installation & Setup', link: '/guide/installation' }
        ]
      },
      {
        text: 'Core Features',
        items: [
          { text: 'Mouse-Free Navigation', link: '/guide/navigation' },
          { text: 'Workspaces & Containers', link: '/guide/workspaces-and-containers' },
          { text: 'True Tab Hibernation', link: '/guide/tab-hibernation' },
          { text: 'Privacy & Trusted Sites', link: '/guide/privacy-and-shields' },
          { text: 'External Password Managers', link: '/guide/password-managers' },
          { text: 'Notes, Bookmarks & Quickmarks', link: '/guide/notes-and-bookmarks' },
          { text: 'Terminal Security & Mise Sentinel', link: '/guide/terminal-oversight' },
          { text: 'Mise Sentinel Security Suite', link: '/guide/mise-sentinel' },
          { text: 'User Scripts & Styles', link: '/guide/user-scripts-and-styles' },
          { text: 'Community Scripts', link: '/guide/community-scripts' },
          { text: 'Benchmarking & Resources', link: '/guide/benchmarks' }
        ]
      },
      {
        text: 'Policies & Security',
        items: [
          { text: 'Privacy Policy', link: '/guide/privacy-policy' },
          { text: 'Security Policy', link: '/guide/security-policy' },
          { text: 'AI Policy', link: '/guide/ai-policy' }
        ]
      },
      {
        text: 'Reference',
        items: [
          { text: 'Keyboard Shortcuts', link: '/reference/keybinds' },
          { text: 'Command Palette', link: '/reference/command-palette' },
          { text: 'Configuration Files', link: '/reference/configuration' }
        ]
      }
    ],
    search: {
      provider: 'local'
    },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/Rakosn1cek/Mise-browser' },
      { icon: 'mastodon', link: 'https://mastodon.social/@misebrowser' },
      { icon: 'reddit', link: 'https://www.reddit.com/r/mise_browser/' }
    ],
    footer: {
      message: 'Released under the GNU General Public Licence v3.0. • Follow on <a rel="me" href="https://mastodon.social/@misebrowser" target="_blank">Mastodon</a> • Discuss on <a href="https://www.reddit.com/r/mise_browser/" target="_blank">Reddit</a>',
      copyright: 'Copyright © 2026 Mise Browser Project'
    }
  }
});

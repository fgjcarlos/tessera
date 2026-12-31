import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import svelte from '@astrojs/svelte';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://fgjcarlos.github.io',
  base: '/tessera',
  // Allow previewing through `tailscale serve` (*.ts.net)
  server: { allowedHosts: ['.ts.net'] },
  integrations: [
    starlight({
      title: 'Tessera',
      description:
        'Visual dashboard builder and HMI for Node-RED: drag-and-drop pages, gauges, charts, tables and forms, dark and light themes, phone layouts, tiny bundle.',
      head: [
        { tag: 'meta', attrs: { property: 'og:image', content: 'https://fgjcarlos.github.io/tessera/og.png' } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1280' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '640' } },
        {
          tag: 'meta',
          attrs: {
            property: 'og:image:alt',
            content: 'Node-RED dashboards that look like a real HMI: a water treatment plant drawn live in Tessera.',
          },
        },
        { tag: 'meta', attrs: { name: 'twitter:image', content: 'https://fgjcarlos.github.io/tessera/og.png' } },
      ],
      logo: { src: './src/assets/logo.svg' },
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/fgjcarlos/tessera' }],
      components: {
        Hero: './src/components/Hero.astro',
        SocialIcons: './src/components/SocialIcons.astro', // the site links, in the top bar and the phone menu
      },
      customCss: ['./src/styles/docs.css'],
      editLink: { baseUrl: 'https://github.com/fgjcarlos/tessera/edit/main/docs/' },
      sidebar: [
        {
          label: 'Start here',
          items: [
            { label: 'Getting started', slug: 'getting-started' },
            { label: 'Template gallery', slug: 'templates' },
            { label: 'Visual builder', slug: 'builder' },
            { label: 'Messages', slug: 'concepts/messages' },
            { label: 'Layout', slug: 'concepts/layout' },
            { label: 'Theming', slug: 'concepts/theming' },
            { label: 'Accessibility', slug: 'concepts/accessibility' },
            { label: 'Language', slug: 'concepts/language' },
            { label: 'What Tessera is not', slug: 'what-tessera-is-not' },
          ],
        },
        { label: 'Components', items: [{ autogenerate: { directory: 'components' } }] },
        {
          label: 'Guides',
          items: [
            { label: 'Examples', slug: 'guides/examples' },
            { label: 'Migrate from Dashboard 1', slug: 'guides/migrate-from-dashboard-1' },
            { label: 'Migrate from Dashboard 2', slug: 'guides/migrate-from-dashboard-2' },
            { label: 'Convert a Dashboard flow', slug: 'guides/convert-dashboard-flow' },
            { label: 'Tags', slug: 'guides/tags' },
            { label: 'Identical machines', slug: 'guides/identical-machines' },
            { label: 'Alarm rules', slug: 'guides/alarm-rules' },
            { label: 'Alarm figures', slug: 'guides/alarm-figures' },
            { label: 'Tag history', slug: 'guides/tag-history' },
            { label: 'Schedule', slug: 'guides/schedule' },
            { label: 'Replay a shift', slug: 'guides/shift-replay' },
            { label: 'Shift report as PDF', slug: 'guides/shift-report' },
            { label: 'Users and roles', slug: 'guides/users-and-roles' },
            { label: 'Wait for the equipment', slug: 'guides/command-feedback' },
            { label: 'Screens', slug: 'guides/screens' },
            { label: 'Media library', slug: 'guides/media-library' },
            { label: 'Synoptic editor', slug: 'guides/synoptic-editor' },
            { label: 'Import an SVG diagram', slug: 'guides/svg-import' },
            { label: 'Version history', slug: 'guides/version-history' },
            { label: 'Audit log', slug: 'guides/audit-log' },
            { label: 'Health endpoint', slug: 'guides/health' },
            { label: 'Panel doctor', slug: 'guides/panel-doctor' },
            { label: 'Tablet benchmark', slug: 'guides/benchmark' },
            { label: 'Write a widget package', slug: 'guides/widget-package' },
            { label: 'Share page templates', slug: 'guides/template-package' },
            { label: 'Build dashboards with an AI agent', slug: 'guides/ai-agent' },
          ],
        },
      ],
    }),
    svelte(),
  ],
  vite: {
    plugins: [tailwindcss()],
    // Live demos import the real widgets from ../ui
    server: { fs: { allow: ['..'] } },
  },
});

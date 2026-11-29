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
      description: 'Beautiful, fast dashboards for Node-RED.',
      logo: { src: './src/assets/logo.svg' },
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/fgjcarlos/tessera' }],
      customCss: ['./src/styles/docs.css'],
      editLink: { baseUrl: 'https://github.com/fgjcarlos/tessera/edit/main/docs/' },
      sidebar: [
        {
          label: 'Start here',
          items: [
            { label: 'Getting started', slug: 'getting-started' },
            { label: 'Visual builder', slug: 'builder' },
            { label: 'Messages', slug: 'concepts/messages' },
            { label: 'Layout', slug: 'concepts/layout' },
            { label: 'Theming', slug: 'concepts/theming' },
          ],
        },
        { label: 'Components', items: [{ autogenerate: { directory: 'components' } }] },
        { label: 'Guides', items: [{ label: 'Write a widget package', slug: 'guides/widget-package' }] },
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

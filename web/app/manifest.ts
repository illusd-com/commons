import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Commons',
    short_name: 'Commons',
    description: 'Friends, groups, and public communities.',
    start_url: '/chats',
    display: 'standalone',
    background_color: '#f3f0ea',
    theme_color: '#f3f0ea',
    lang: 'zh-Hant',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
  };
}

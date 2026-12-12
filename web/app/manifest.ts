import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Commons',
    short_name: 'Commons',
    description: 'Friends, groups, and public communities.',
    start_url: '/chats',
    display: 'standalone',
    background_color: '#F2F0EB',
    theme_color: '#F2F0EB',
    lang: 'zh-Hant',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
  };
}

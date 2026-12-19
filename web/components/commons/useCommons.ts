'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { catalog, localeFromHeader, normalizeLocale, t, type Locale } from '@/lib/i18n';

export type Me = {
  needsOnboarding: boolean;
  admin: boolean;
  realm: string;
  profile: {
    handle: string | null;
    displayName: string;
    bio: string;
    statusMessage: string;
    avatarMediaId: string | null;
    coverMediaId: string | null;
    locale: string;
    theme: string;
    ageGroup: string | null;
    whoCanAdd: string;
    allowDmFromStrangers: boolean;
    readReceipts: boolean;
    showLastSeen: boolean;
    notifPush: boolean;
    notifPreview: boolean;
    quietStart: string | null;
    quietEnd: string | null;
    findById: boolean;
    findByQr: boolean;
    findByLink: boolean;
    official?: boolean;
    genesis?: boolean;
    founder?: boolean;
    fingerprint?: string | null;
    badge?: string | null;
  } | null;
};

export function useLocale() {
  const [locale, setLocale] = useState<Locale>('zh-Hant');
  useEffect(() => {
    const saved = document.documentElement.dataset.locale || localStorage.getItem('commons-locale');
    setLocale(normalizeLocale(saved || localeFromHeader(navigator.language)));
  }, []);
  const change = useCallback((next: Locale) => {
    setLocale(next);
    localStorage.setItem('commons-locale', next);
    document.cookie = `commons_locale=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    document.documentElement.lang = next;
    document.documentElement.dataset.locale = next;
  }, []);
  return { locale, t: (key: string) => t(locale, key), dict: catalog(locale), change };
}

export function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  const [status, setStatus] = useState<'loading' | 'in' | 'out'>('loading');
  const reload = useCallback(async () => {
    try {
      const data = await api<Me>('/api/v1/me');
      setMe(data);
      setStatus('in');
      if (data.profile?.locale) {
        localStorage.setItem('commons-locale', data.profile.locale);
        document.cookie = `commons_locale=${data.profile.locale}; Path=/; Max-Age=31536000; SameSite=Lax`;
      }
      if (data.profile?.theme) {
        localStorage.setItem('commons-theme', data.profile.theme);
        const dark = data.profile.theme === 'dark' || (data.profile.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      }
      return data;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setStatus('out');
      else setStatus('out');
      setMe(null);
      return null;
    }
  }, []);
  useEffect(() => {
    if (typeof document !== 'undefined' && !document.cookie.split(';').some((part) => part.trim().startsWith('commons_csrf='))) {
      setStatus('out');
      return;
    }
    void reload();
  }, [reload]);
  return { me, status, reload };
}

export function useSignedMedia(id: string | null | undefined) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!id) return;
    let live = true;
    void api<{ url: string }>(`/api/v1/media/${id}`).then((data) => { if (live) setUrl(data.url); }).catch(() => undefined);
    return () => { live = false; };
  }, [id]);
  return url;
}

export async function uploadImage(file: File, kind = 'image'): Promise<string> {
  const blob = await compressImage(file);
  const created = await api<{ mediaId: string; uploadUrl: string }>('/api/v1/media/uploads', {
    method: 'POST',
    body: JSON.stringify({ kind, mime: 'image/jpeg', size: blob.size }),
  });
  const res = await fetch(created.uploadUrl, { method: 'PUT', body: blob, headers: { 'content-type': 'image/jpeg' } });
  if (!res.ok) throw new Error('upload');
  await api(`/api/v1/media/${created.mediaId}/complete`, { method: 'POST', body: '{}' });
  return created.mediaId;
}

async function compressImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  return blob || file;
}

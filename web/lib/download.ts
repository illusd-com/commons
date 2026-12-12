const LATEST = 'https://api.github.com/repos/illusd-com/commons/releases/latest';
const FALLBACK = 'https://github.com/illusd-com/commons/releases/latest';

export async function latestApkUrl(fetchImpl: typeof fetch = fetch): Promise<string> {
  try {
    const res = await fetchImpl(LATEST, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'commons-web' },
    });
    if (!res.ok) return FALLBACK;
    const data = (await res.json()) as { assets?: { name?: string; browser_download_url?: string }[] };
    const apk = (data.assets || []).find((asset) => (asset.name || '').endsWith('.apk') && asset.browser_download_url);
    return apk?.browser_download_url || FALLBACK;
  } catch {
    return FALLBACK;
  }
}

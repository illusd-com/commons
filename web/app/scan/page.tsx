'use client';
import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Icon, IconLink } from '@/components/commons/Icon';
import { useLocale, useMe } from '@/components/commons/useCommons';

export default function Scan() {
  const { t } = useLocale();
  const { status } = useMe();
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (status !== 'in') return;
    let stop = false;
    let stream: MediaStream | null = null;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    void navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then((s) => {
      stream = s;
      if (video.current) video.current.srcObject = s;
      const tick = () => {
        if (stop || !video.current || !ctx) return;
        const w = video.current.videoWidth;
        const h = video.current.videoHeight;
        if (w && h) {
          canvas.width = w;
          canvas.height = h;
          ctx.drawImage(video.current, 0, 0);
          const image = ctx.getImageData(0, 0, w, h);
          const code = jsQR(image.data, w, h);
          if (code?.data) {
            const url = new URL(code.data, location.origin);
            if (url.pathname.startsWith('/add/')) location.href = url.pathname;
          }
        }
        requestAnimationFrame(tick);
      };
      void video.current?.play();
      requestAnimationFrame(tick);
    }).catch(() => setError(t('error.generic')));
    return () => { stop = true; stream?.getTracks().forEach((tr) => tr.stop()); };
  }, [t, status]);
  if (status !== 'in') return null;
  return (
    <main className="app-scroll">
      <IconLink href="/friends" label={t('common.back')}><Icon name="back" /></IconLink>
      <h1>{t('friends.scan')}</h1>
      {error ? <p className="muted">{error}</p> : null}
      <video ref={video} playsInline muted style={{ width: '100%', borderRadius: 20, background: '#111' }} />
    </main>
  );
}

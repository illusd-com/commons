'use client';

import { useEffect, useRef, useState } from 'react';
import { clampCaption, cropShape, type CropShape } from '@/lib/stickers';
import { Icon, IconButton } from './Icon';
import { useLocale } from './useCommons';

type Saved = { id: string; src: string; caption: string; createdAt: number };
type Pack = { id: string; src: string };

function db<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('commons-stickers', 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains('items')) open.result.createObjectStore('items', { keyPath: 'id' });
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const base = open.result;
      const req = run(base.transaction('items', mode).objectStore('items'));
      req.onsuccess = () => { resolve(req.result); base.close(); };
      req.onerror = () => { reject(req.error); base.close(); };
    };
  });
}

function paint(canvas: HTMLCanvasElement, img: ImageBitmap, shape: CropShape, caption: string, outline: boolean) {
  const size = 256;
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) return;
  const margin = 12;
  const side = size - margin * 2;
  g.clearRect(0, 0, size, size);
  const path = () => {
    g.beginPath();
    if (shape === 'circle') g.arc(size / 2, size / 2, side / 2, 0, Math.PI * 2);
    else g.roundRect(margin, margin, side, side, 40);
  };
  g.save();
  path();
  g.clip();
  const scale = Math.max(side / img.width, side / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  g.drawImage(img, margin + (side - w) / 2, margin + (side - h) / 2, w, h);
  g.restore();
  if (outline) {
    g.lineWidth = 10;
    g.strokeStyle = '#fff';
    path();
    g.stroke();
  }
  const text = clampCaption(caption);
  if (!text) return;
  g.font = `600 20px ${getComputedStyle(document.body).fontFamily}`;
  g.textAlign = 'center';
  g.lineWidth = 4;
  g.strokeStyle = 'rgba(23, 23, 21, 0.45)';
  g.strokeText(text, size / 2, size - 28);
  g.fillStyle = '#fff';
  g.fillText(text, size / 2, size - 28);
}

async function fileFrom(src: string, name: string) {
  const blob = await (await fetch(src)).blob();
  return new File([blob], name, { type: blob.type || 'image/png' });
}

export function StickerStudio({
  packs,
  onPick,
  onSend,
}: {
  packs: Pack[];
  onPick: (stickerId: string) => void;
  onSend: (stickerId: string, file: File) => Promise<void>;
}) {
  const { t } = useLocale();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [tab, setTab] = useState<'packs' | 'mine' | 'studio'>('packs');
  const [mine, setMine] = useState<Saved[]>([]);
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [shape, setShape] = useState<CropShape>('circle');
  const [caption, setCaption] = useState('');
  const [outline, setOutline] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void db<Saved[]>('readonly', (store) => store.getAll()).then((rows) => {
      setMine([...rows].sort((a, b) => b.createdAt - a.createdAt));
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    const node = canvas.current;
    if (!node || !img) return;
    paint(node, img, shape, caption, outline);
  }, [img, shape, caption, outline]);

  async function save(send: boolean) {
    const node = canvas.current;
    if (!node || !img || busy) return;
    setBusy(true);
    try {
      const src = node.toDataURL('image/png');
      const item: Saved = { id: crypto.randomUUID(), src, caption: clampCaption(caption), createdAt: Date.now() };
      setMine((list) => [item, ...list].slice(0, 40));
      try {
        await db('readwrite', (store) => store.put(item));
      } catch {
        /* still shown in this session */
      }
      if (send) await onSend(item.id, await fileFrom(src, 'sticker.png'));
      else setTab('mine');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="studio glass" role="dialog" aria-label={t('studio.title')}>
      <div className="studio-tabs">
        {([['packs', 'studio.packs'], ['mine', 'studio.mine'], ['studio', 'studio.title']] as const).map(([item, key]) => (
          <button key={item} type="button" className={tab === item ? 'on' : ''} onClick={() => setTab(item)}>{t(key)}</button>
        ))}
      </div>
      {tab === 'packs' ? (
        <div className="studio-grid">
          {packs.map((s) => (
            <button key={s.id} type="button" className="sticker-pick" onClick={() => onPick(s.id)}>
              <img alt={s.id} src={s.src} width={56} height={56} />
            </button>
          ))}
        </div>
      ) : null}
      {tab === 'mine' ? (
        <div className="studio-grid">
          {mine.length === 0 ? <p className="faint">{t('studio.empty')}</p> : null}
          {mine.map((s) => (
            <button key={s.id} type="button" className="sticker-pick" disabled={busy} onClick={() => void fileFrom(s.src, 'sticker.png').then((file) => onSend(s.id, file))}>
              <img alt={s.caption || t('chats.sticker')} src={s.src} width={56} height={56} />
            </button>
          ))}
        </div>
      ) : null}
      {tab === 'studio' ? (
        <div className="studio-make">
          <canvas ref={canvas} width={256} height={256} aria-hidden />
          <label className="btn">
            {t('studio.pick')}
            <input hidden type="file" accept="image/*" onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              void createImageBitmap(file).then(setImg);
            }} />
          </label>
          <div className="row">
            <button type="button" className={`btn${shape === 'circle' ? ' primary' : ''}`} onClick={() => setShape(cropShape('circle'))}>{t('studio.circle')}</button>
            <button type="button" className={`btn${shape === 'rounded' ? ' primary' : ''}`} onClick={() => setShape(cropShape('rounded'))}>{t('studio.rounded')}</button>
          </div>
          <label><input type="checkbox" checked={outline} onChange={(e) => setOutline(e.target.checked)} /> {t('studio.outline')}</label>
          <input aria-label={t('studio.caption')} placeholder={t('studio.caption')} maxLength={24} value={caption} onChange={(e) => setCaption(e.target.value)} />
          <div className="row">
            <IconButton label={t('studio.save')} onClick={() => void save(false)}><Icon name="sticker" size={18} /></IconButton>
            <button type="button" className="btn primary" disabled={!img || busy} onClick={() => void save(true)}>{t('studio.send')}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

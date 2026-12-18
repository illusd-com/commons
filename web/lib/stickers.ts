/** Local sticker studio helpers. Pixels stay on the device until a sticker is sent. */

export type CropShape = 'circle' | 'rounded';

export function clampCaption(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 24);
}

export function cropShape(value: string): CropShape {
  return value === 'rounded' ? 'rounded' : 'circle';
}

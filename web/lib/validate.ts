import { z } from 'zod';
import { HttpError } from './types';

const str = (max: number) => z.string().max(max);
const SENTINEL_ID = /^(none|null|undefined)$/i;
export function isInvalidId(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  return !trimmed || SENTINEL_ID.test(trimmed);
}
const id = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((value) => !SENTINEL_ID.test(value), { message: 'invalid' });
const requiredToken = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !SENTINEL_ID.test(value), { message: 'invalid' });

const messageBody = z
  .object({
    kind: z.enum(['text', 'image', 'sticker', 'voice', 'announce', 'ec1', 'poll']).optional(),
    body: str(400000).optional(),
    mediaIds: z.array(id).max(10).optional(),
    stickerId: str(40).optional(),
    replyTo: id.optional(),
    clientMsgId: str(80).optional(),
    mentions: z.array(str(40)).max(20).optional(),
    seq: z.number().int().optional(),
    epoch: z.number().int().optional(),
    ttlSec: z.union([z.literal(0), z.literal(30), z.literal(300), z.literal(3600)]).optional(),
    silent: z.boolean().optional(),
    inThread: z.boolean().optional(),
    pollId: id.optional(),
  })
;

const mePatch = z
  .object({
    displayName: str(24).optional(),
    handle: str(20).optional(),
    bio: str(160).optional(),
    statusMessage: str(80).optional(),
    locale: str(16).optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
    avatarMediaId: id.nullable().optional(),
    coverMediaId: id.nullable().optional(),
    allowDmFromStrangers: z.boolean().optional(),
    readReceipts: z.boolean().optional(),
    showLastSeen: z.boolean().optional(),
    notifPush: z.boolean().optional(),
    notifPreview: z.boolean().optional(),
    quietStart: str(5).nullable().optional(),
    quietEnd: str(5).nullable().optional(),
    tzOffsetMin: z.number().optional(),
    whoCanAdd: z.enum(['everyone', 'friends_of_friends', 'nobody']).optional(),
    findById: z.boolean().optional(),
    findByQr: z.boolean().optional(),
    findByLink: z.boolean().optional(),
    county: str(32).optional(),
  })
;

function schemaFor(method: string, parts: string[]): z.ZodType | null {
  const [a, b, c, d] = parts;
  if (a === 'auth' && b === 'google' && method === 'POST') return z.object({ idToken: str(8000), nonce: str(128).min(8).optional() });
  if (a === 'auth' && b === 'refresh' && method === 'POST') return z.object({ refreshToken: requiredToken });
  if (a === 'auth' && (b === 'logout' || b === 'logout-all' || b === 'step-up') && method === 'POST') return z.object({});
  if (a === 'me' && method === 'PATCH' && !b) return mePatch;
  if (a === 'me' && b === 'onboarding' && method === 'POST') return z.object({ rules: z.literal(true), ageGroup: z.enum(['adult', 'minor']) });
  if (a === 'me' && method === 'DELETE') return z.object({ confirm: str(40), scope: str(20).optional() });
  if (a === 'friends' && b === 'requests' && method === 'POST' && !c) {
    return z.object({ toHandle: str(40).optional(), inviteToken: str(200).optional(), message: str(200).optional(), via: z.enum(['id', 'qr', 'link']).optional() });
  }
  if (a === 'friends' && b === 'requests' && d && method === 'POST') return z.object({});
  if (a === 'friends' && c === 'nickname' && method === 'PUT') return z.object({ nickname: str(40) });
  if (a === 'friends' && (c === 'favorite' || c === 'hide') && method === 'PUT') return z.object({ on: z.boolean().optional() });
  if (a === 'blocks' && method === 'POST') return z.object({ identityId: id, block: z.boolean().optional() });
  if (a === 'chats' && b === 'dm' && method === 'POST') return z.object({ identityId: id });
  if (a === 'groups' && method === 'POST' && !b) return z.object({ name: str(40), memberIds: z.array(id).max(50).optional() });
  if (a === 'groups' && b && method === 'PATCH' && !c) return z.object({ name: str(40).optional(), topic: str(200).optional() });
  if (a === 'groups' && c === 'members' && method === 'POST') return z.object({ identityId: id });
  if (a === 'rooms' && c === 'messages' && method === 'POST') return messageBody;
  if (a === 'rooms' && c === 'rtc' && method === 'POST') {
    return z.object({
      kind: z.enum(['presence', 'offer', 'answer', 'ice', 'bye']),
      to: id.optional(),
      payload: z.unknown().optional(),
    });
  }
  if (a === 'rooms' && c === 'read' && method === 'POST') return z.object({ seq: z.number() });
  if (a === 'rooms' && c === 'typing' && method === 'POST') return z.object({});
  if (a === 'rooms' && c === 'prefs' && method === 'POST') {
    return z.object({
      notify: z.boolean().optional(),
      pinned: z.boolean().optional(),
      archived: z.boolean().optional(),
      draft: str(12000).nullable().optional(),
      mutedUntil: z.number().nullable().optional(),
      readReceipts: z.boolean().nullable().optional(),
    });
  }
  if (a === 'messages' && method === 'POST' && !c) {
    return z.object({ action: str(20), reason: str(200).optional(), body: str(4000).optional(), roomId: id.optional() });
  }
  if (a === 'communities' && method === 'POST' && !b) {
    return z.object({ name: str(40), description: str(280).optional(), topic: str(280).optional(), rules: str(1000).optional(), category: str(32).optional(), joinPolicy: str(20).optional() });
  }
  if (a === 'communities' && c === 'join' && method === 'POST') return z.object({ nickname: str(40).optional(), acceptRules: z.boolean().optional() });
  if (a === 'communities' && (c === 'leave' || c === 'invites') && method === 'POST') return z.object({});
  if (a === 'communities' && c === 'rooms' && method === 'POST') return z.object({ name: str(40), topic: str(200).optional() });
  if (a === 'communities' && c === 'polls' && method === 'POST') {
    return z.object({ question: str(200), options: z.array(str(80)).min(2).max(8), multiple: z.boolean().optional(), anonymous: z.boolean().optional(), roomId: id.optional(), closesAt: z.number().optional() });
  }
  if (a === 'communities' && c === 'nickname' && method === 'PUT') return z.object({ nickname: str(40) });
  if (a === 'rooms' && c === 'polls' && method === 'POST') {
    return z.object({ question: str(200), options: z.array(str(80)).min(2).max(8), multiple: z.boolean().optional(), anonymous: z.boolean().optional() });
  }
  if (a === 'rooms' && c === 'notes' && method === 'POST' && !d) return z.object({ title: str(8000).optional(), body: str(16000).optional() });
  if (a === 'rooms' && c === 'notes' && d && method === 'PATCH') return z.object({ title: str(8000).optional(), body: str(16000).optional(), pinned: z.boolean().optional() });
  if (a === 'rooms' && c === 'slow' && method === 'POST') return z.object({ seconds: z.number().int().min(0).max(3600) });
  if (a === 'rooms' && c === 'ec1' && method === 'POST') {
    return z.object({
      deviceId: id,
      wraps: z.array(z.object({ identityId: id, deviceId: id, wrap: str(16000) })).min(1).max(500),
    });
  }
  if (a === 'ec1' && b === 'keys' && method === 'PUT') {
    return z.object({
      deviceId: id,
      publicJwk: z.object({ v: z.literal(2), deviceId: id, ed25519: str(100), x25519: str(100), mlkem: str(2000), sig: str(120) }),
    });
  }
  if (a === 'communities' && c === 'events' && method === 'POST') {
    return z.object({ title: str(80), body: str(500).optional(), place: str(120).optional(), startsAt: z.number(), endsAt: z.number().optional(), roomId: id.optional() });
  }
  if (a === 'polls' && c === 'votes' && method === 'POST') return z.object({ optionIndex: z.number().int().min(0).max(20) });
  if (a === 'events' && c === 'rsvp' && method === 'POST') return z.object({ status: z.enum(['going', 'maybe', 'no']) });
  if (a === 'community-requests' && method === 'POST') {
    return z.object({ name: str(40), topic: str(280).optional(), description: str(280).optional(), rules: str(1000).optional(), category: str(32).optional() });
  }
  if (a === 'moderation' && method === 'POST') {
    return z
      .object({
        action: str(20),
        identityId: id.optional(),
        communityId: id.optional(),
        scope: str(80).optional(),
        reason: str(200).optional(),
        role: z.enum(['admin', 'mod']).optional(),
        requestId: id.optional(),
        verificationId: id.optional(),
        accountId: id.optional(),
        ageGroup: z.enum(['adult', 'minor']).optional(),
        seconds: z.number().optional(),
        keywords: z.array(str(40)).max(40).optional(),
      })
;
  }
  if (a === 'notifications' && b === 'read' && method === 'POST') return z.object({});
  if (a === 'push' && b === 'subscriptions' && method === 'POST') {
    return z.object({ kind: z.enum(['web', 'fcm']), token: str(4000), p256dh: str(200).optional(), auth: str(200).optional(), locale: str(16).optional() });
  }
  if (a === 'push' && b === 'subscriptions' && method === 'DELETE') return z.object({ id: id.optional() });
  if (a === 'media' && b === 'uploads' && method === 'POST') return z.object({ kind: str(20), mime: str(80), size: z.number().int().nonnegative() });
  if (a === 'media' && c === 'complete' && method === 'POST') {
    return z.object({ waveform: z.array(z.number()).max(80).optional(), durationMs: z.number().optional() });
  }
  if (a === 'system' && method === 'POST') {
    return z.object({ county: str(32).optional(), communityId: id.optional(), title: str(80).optional(), body: str(500).optional(), googleSub: str(200).optional(), suspended: z.boolean().optional(), reason: str(200).optional() });
  }
  return null;
}

export function parseBody(method: string, parts: string[], body: Record<string, unknown>): Record<string, unknown> {
  if (method === 'GET' || method === 'HEAD') return body;
  const schema = schemaFor(method, parts);
  if (!schema) {
    if (JSON.stringify(body).length > 32000) throw new HttpError(400, 'invalid');
    return body;
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, 'invalid');
  return parsed.data as Record<string, unknown>;
}

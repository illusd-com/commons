import 'fake-indexeddb/auto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { engineAdoptIdentity, engineSnapshotIdentity } from '../lib/ec1-worker';
import { acceptWrap, createEpoch, decryptMessage, encryptMessage, loadOrCreateIdentity } from '../lib/ec1';

const webOut = process.env.EC1_WEB_FIXTURE || '/tmp/ec1-web.json';
const androidIn = process.env.EC1_ANDROID_FIXTURE || '/tmp/ec1-android.json';

async function writeWeb() {
  const alice = await loadOrCreateIdentity('interop-alice');
  const aliceSnap = engineSnapshotIdentity();
  const bob = await loadOrCreateIdentity('interop-bob');
  const bobSnap = engineSnapshotIdentity();
  await loadOrCreateIdentity('interop-alice');
  const roomId = 'interop-room';
  const created = await createEpoch(roomId, 1, [alice.bundle, bob.bundle]);
  const bobWrap = created.wraps.find((w) => w.deviceId === bob.deviceId);
  if (!bobWrap || !aliceSnap || !bobSnap) throw new Error('wrap');
  const sealed = await encryptMessage(roomId, 'interop-alice', 1, { t: 'text', body: 'from-web' });
  writeFileSync(webOut, JSON.stringify({
    roomId,
    epoch: 1,
    packet: sealed.packet,
    wrap: bobWrap.wrap,
    alice: { ...aliceSnap, bundle: alice.bundle },
    bob: { ...bobSnap, bundle: bob.bundle },
    members: [alice.deviceId, bob.deviceId].sort(),
  }));
}

async function readAndroid() {
  if (!existsSync(androidIn)) throw new Error('missing android fixture');
  const fix = JSON.parse(readFileSync(androidIn, 'utf8')) as {
    roomId: string;
    epoch: number;
    packet: string;
    wrap: string;
    alice: Record<string, string> & { bundle: { deviceId: string } };
    bob: Record<string, string> & { bundle: { deviceId: string; ed25519: string; x25519: string; mlkem: string; sig: string; v: 2 } };
    members: string[];
  };
  await engineAdoptIdentity(fix.bob);
  const bob = await loadOrCreateIdentity(fix.bob.userId);
  await acceptWrap(fix.roomId, fix.epoch, fix.wrap, fix.alice.bundle as never, [fix.alice.bundle, fix.bob.bundle] as never, fix.members);
  const opened = await decryptMessage(fix.roomId, fix.epoch, fix.packet);
  if (opened.payload.body !== 'from-android') throw new Error(`android packet: ${opened.payload.body}`);
  void bob;
}

const mode = process.argv[2] || 'write';
void (mode === 'write' ? writeWeb() : readAndroid()).catch((err) => {
  console.error(err);
  process.exit(1);
});

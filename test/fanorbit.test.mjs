import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { computeScores } from '../lib/scoring.js';

function load(rel, name) {
  const filename = path.join(process.cwd(), rel);
  const code = fs.readFileSync(filename, 'utf8');
  const value = new Function(`${code}\nreturn ${name};`)();
  globalThis[name] = value;
}

load('lib/avatar-url.js', 'FanOrbitAvatarUrl');
load('lib/import-public.js', 'FanOrbitImport');
load('lib/coverage.js', 'FanOrbitCoverage');
load('lib/mosaic.js', 'FanOrbitMosaic');
load('lib/slice.js', 'FanOrbitSlice');
load('lib/zipstore.js', 'FanOrbitZip');
load('lib/layout.js', 'FanOrbitLayout');

const Url = globalThis.FanOrbitAvatarUrl;
const Import = globalThis.FanOrbitImport;
const Coverage = globalThis.FanOrbitCoverage;
const Mosaic = globalThis.FanOrbitMosaic;
const Slice = globalThis.FanOrbitSlice;
const Zip = globalThis.FanOrbitZip;
const Layout = globalThis.FanOrbitLayout;

test('avatar host is exact and HD falls back to the original URL', () => {
  const ok = 'https://pbs.twimg.com/profile_images/1/face_normal.jpg';
  assert.equal(Url.isOfficialAvatarUrl(ok), true);
  assert.equal(Url.isOfficialAvatarUrl('https://evilpbs.twimg.com/profile_images/1/face_normal.jpg'), false);
  assert.equal(Url.isOfficialAvatarUrl('https://pbs.twimg.com.evil.test/a.jpg'), false);
  assert.equal(Url.hdVariant(ok), 'https://pbs.twimg.com/profile_images/1/face_400x400.jpg');
  assert.equal(Url.hdVariant('https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png'), null);
  assert.equal(Url.isOfficialAvatarUrl('https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png'), true);
  const plan = Url.fetchPlan(ok);
  assert.deepEqual(plan.try, [
    'https://pbs.twimg.com/profile_images/1/face_400x400.jpg',
    ok
  ]);
  assert.equal(Url.fetchPlan('https://evilpbs.twimg.com/a.jpg').ok, false);
  assert.equal(
    Url.imageKey(ok),
    Url.imageKey('https://pbs.twimg.com/profile_images/1/face_400x400.jpg')
  );
  const samePixels = new Uint8Array([10, 20, 30, 255, 0, 0, 0, 255]);
  const sameAgain = new Uint8Array([10, 20, 30, 255, 0, 0, 0, 255]);
  const sameAverage = new Uint8Array([0, 0, 0, 255, 10, 20, 30, 255]);
  assert.equal(Url.contentKey(samePixels), Url.contentKey(sameAgain));
  assert.notEqual(Url.contentKey(samePixels), Url.contentKey(sameAverage));
  assert.equal(Url.contentKey(samePixels).length, 19);
  assert.notEqual(Url.contentKey(samePixels, 2, 2), Url.contentKey(samePixels, 4, 1));
  assert.equal(Url.contentKey(new Uint8Array()), '');
  assert.deepEqual(Url.contentSampleSize(400, 400), { width: 400, height: 400 });
  assert.deepEqual(Url.contentSampleSize(48, 48), { width: 48, height: 48 });
  assert.equal(Url.contentSampleSize(0, 400), null);

  const wide = new Uint8Array(32 * 32 * 4);
  const otherWide = new Uint8Array(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const i = (y * 32 + x) * 4;
      const coarse = ((x >> 1) + (y >> 1)) % 2 === 0 ? 20 : 220;
      wide[i] = coarse;
      wide[i + 1] = coarse;
      wide[i + 2] = coarse;
      wide[i + 3] = 255;
      otherWide[i] = coarse;
      otherWide[i + 1] = coarse;
      otherWide[i + 2] = coarse;
      otherWide[i + 3] = 255;
    }
  }
  otherWide[4] = wide[4] === 20 ? 21 : 19;
  const thumb = new Uint8Array(16 * 16 * 4);
  const otherThumb = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const src = ((y * 2) * 32 + (x * 2)) * 4;
      const dst = (y * 16 + x) * 4;
      thumb.set(wide.subarray(src, src + 4), dst);
      otherThumb.set(otherWide.subarray(src, src + 4), dst);
    }
  }
  assert.equal(Url.contentKey(thumb), Url.contentKey(otherThumb));
  assert.notEqual(Url.contentKey(wide), Url.contentKey(otherWide));
});

test('reused content canvas does not stain the next translucent avatar', () => {
  const source = new Uint8Array([
    10, 20, 30, 128,
    40, 50, 60, 128,
    70, 80, 90, 128,
    100, 110, 120, 128
  ]);
  function canvas() {
    const pixels = new Uint8Array(source.length);
    return {
      pixels,
      clearRect() { pixels.fill(0); },
      drawImage(bitmap) {
        for (let i = 0; i < pixels.length; i += 4) {
          const srcA = bitmap[i + 3] / 255;
          const dstA = pixels[i + 3] / 255;
          const outA = srcA + dstA * (1 - srcA);
          const mix = (channel) => outA ? Math.round((bitmap[channel] * srcA + pixels[channel] * dstA * (1 - srcA)) / outA) : 0;
          pixels[i] = mix(i);
          pixels[i + 1] = mix(i + 1);
          pixels[i + 2] = mix(i + 2);
          pixels[i + 3] = Math.round(outA * 255);
        }
      }
    };
  }
  const stained = canvas();
  stained.drawImage(source);
  const firstBare = Url.contentKey(stained.pixels.slice());
  stained.drawImage(source);
  assert.notEqual(Url.contentKey(stained.pixels), firstBare);

  const fresh = canvas();
  Url.paintContentSample(fresh, source, 2, 2);
  const first = Url.contentKey(fresh.pixels.slice());
  Url.paintContentSample(fresh, source, 2, 2);
  assert.equal(Url.contentKey(fresh.pixels), first);
});

test('full-pixel fingerprints yield between time slices', async () => {
  const pauses = [];
  const slices = [];
  let clock = 0;
  const base = new Uint8Array(64 * 64 * 4);
  base.fill(40);
  const keys = await Url.mapInTimeSlices([0, 1, 2, 3, 4], (n) => {
    const pixels = new Uint8Array(base);
    pixels[0] = n;
    clock += 20;
    return Url.contentKey(pixels);
  }, {
    budgetMs: 16,
    now: () => clock,
    pause: () => {
      pauses.push(clock);
      return Promise.resolve();
    },
    onSlice: (done, total) => slices.push([done, total])
  });
  assert.equal(keys.length, 5);
  assert.equal(new Set(keys).size, 5);
  assert.ok(pauses.length >= 2);
  assert.deepEqual(slices[0], [1, 5]);
  const quick = await Url.mapInTimeSlices([1, 2, 3], (n) => n, {
    budgetMs: 1000,
    now: () => 0,
    pause: () => { throw new Error('should not yield'); }
  });
  assert.deepEqual(quick, [1, 2, 3]);
});

test('import rejects credentials, dedupes ids, and keeps failed rows visible', () => {
  const bad = Import.parse({ format: 'fanorbit-public-v1', bearer: 'nope', followers: [], coverage: { followersComplete: true } });
  assert.equal(bad.ok, false);

  const parsed = Import.parse({
    format: 'fanorbit-public-v1',
    coverage: { followersComplete: false, interactionsComplete: false, note: '分页在中途停止' },
    self: { id: '1', username: 'me', avatarUrl: 'https://pbs.twimg.com/profile_images/me/me_normal.jpg' },
    followers: [
      { id: '2', username: 'a', avatarUrl: 'https://pbs.twimg.com/profile_images/a/a_normal.jpg', index: 1 },
      { id: '2', username: 'a-again', avatarUrl: 'https://pbs.twimg.com/profile_images/a/a_normal.jpg' },
      { id: '3', username: 'b', avatarUrl: 'https://pbs.twimg.com/profile_images/a/a_normal.jpg', index: 2 },
      { id: '4', username: 'c', avatarUrl: 'https://evilpbs.twimg.com/a.jpg' },
      { id: '5', username: 'd', decoded: false, avatarUrl: 'https://pbs.twimg.com/profile_images/d/d.jpg', reason: '解码失败' }
    ],
    events: [{ author: 'a', target: 'me', type: 'reply', createdAt: 10, tweetId: '9' }]
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.followers.length, 2);
  assert.deepEqual(parsed.followers.map((row) => row.id), ['2', '3']);
  assert.equal(parsed.missing.length, 2);
  assert.equal(parsed.coverage.followersComplete, false);
  assert.equal(parsed.events.length, 1);
});

test('coverage counts same image on different ids and builds the must set', () => {
  const scores = computeScores([
    { author: 'a', target: 'me', type: 'reply', createdAt: Date.now() },
    { author: 'me', target: 'a', type: 'reply', createdAt: Date.now() },
    { author: 'b', target: 'me', type: 'mention', createdAt: Date.now() }
  ], 'me');
  const built = Coverage.build({
    followers: [
      { id: '2', username: 'a', avatarUrl: 'https://pbs.twimg.com/profile_images/a/a_normal.jpg', score: 3 },
      { id: '3', username: 'b', avatarUrl: 'https://pbs.twimg.com/profile_images/a/a_400x400.jpg', score: 1 },
      { id: '4', username: 'c', avatarUrl: 'https://abs.twimg.com/sticky/default_profile_images/default_profile.png', score: 0 },
      { id: '5', username: 'd', failed: true, reason: '下载失败' }
    ],
    extras: [
      { id: '9', username: 'guest', avatarUrl: 'https://pbs.twimg.com/profile_images/g/g_normal.jpg', named: true }
    ],
    named: ['guest'],
    scores
  });
  assert.equal(built.uniqueAccounts, 4);
  assert.equal(built.uniqueImages, 3);
  assert.ok(built.sameImageAccountRatio > 0);
  assert.ok(built.mustIds.includes('2'));
  assert.ok(built.mustIds.includes('9'));
  assert.equal(built.mustIds.includes('3'), false);
  assert.equal(built.missing.some((row) => row.id === '5'), true);
  const namedFan = Coverage.build({
    followers: [{ id: '2', username: 'a', avatarUrl: 'https://pbs.twimg.com/profile_images/a/a_normal.jpg' }],
    extras: [{ username: 'a', named: true }],
    named: ['a']
  });
  assert.equal(namedFan.accounts.length, 1);
  assert.equal(namedFan.accounts[0].must, true);
  assert.equal(namedFan.missing.length, 0);

  const wall = Coverage.orderForWall([
    { username: 'c', index: 1 },
    { username: 'a', index: 2 },
    { username: 'b', index: 3 }
  ], { a: { score: 1, interactionCount: 1 }, b: { score: 1, interactionCount: 4 }, c: { score: 0, interactionCount: 0 } });
  assert.equal(wall.label, '互动排序');
  assert.deepEqual(wall.ranked.map((row) => row.username), ['b', 'a']);
  assert.deepEqual(wall.unscored.map((row) => row.username), ['c']);
  const quiet = Coverage.orderForWall([{ username: 'c', index: 1 }], {});
  assert.equal(quiet.label, '无互动排序');

  const shown = Coverage.visibleFollowerCount(1234);
  assert.equal(shown.ok, true);
  assert.equal(shown.text, '1234');
  assert.equal(Coverage.visibleFollowerCount('1234').text, '1234');
  assert.equal(Coverage.visibleFollowerCount(10000.4).ok, false);
  assert.equal(Coverage.visibleFollowerCount('1万+').ok, false);
  assert.equal(Coverage.visibleFollowerCount('10000+').ok, false);
});

test('mosaic keeps every account once or twice and refuses an impossible grid', () => {
  const accounts = [
    { id: '1', score: 5, named: true, color: [255, 0, 0] },
    { id: '2', score: 1, mutual: true, color: [0, 255, 0] },
    { id: '3', score: 0, color: [0, 0, 255] },
    { id: '4', score: 0, color: [255, 255, 0] }
  ];
  const plan = Mosaic.plan({
    accounts,
    cap: 2,
    cols: 3,
    rows: 3,
    colorAt: (c, r) => (c + r) % 2 === 0 ? [255, 0, 0] : [0, 0, 255]
  });
  assert.equal(plan.ok, true);
  const counts = new Map();
  plan.cells.forEach((cell) => {
    if (!cell.id) return;
    counts.set(cell.id, (counts.get(cell.id) || 0) + 1);
  });
  accounts.forEach((row) => {
    const n = counts.get(row.id) || 0;
    assert.ok(n >= 1 && n <= 2, row.id + ' count ' + n);
  });
  assert.equal(plan.stats.unusedAccounts, 0);
  assert.ok(plan.stats.avatarCells >= accounts.length);
  assert.ok(plan.stats.avatarCells <= accounts.length * 2);
  assert.equal(plan.stats.namedMissing.length, 0);
  const locked = plan.cells.filter((cell) => cell.locked).map((cell) => cell.id);
  assert.ok(locked.includes('1'));
  assert.ok(locked.includes('2'));

  const spaced = Mosaic.plan({
    accounts: [{ id: 'a' }, { id: 'b' }],
    cap: 2,
    cols: 2,
    rows: 2
  });
  assert.equal(spaced.ok, true);
  assert.equal(spaced.stats.duplicateAdjacency, 0);
  assert.equal(spaced.stats.maxPerAccount, 2);

  const shared = [{ id: 'X', imageKey: 'face', color: [255, 0, 0], score: 5 }];
  for (let i = 0; i < 10; i++) shared.push({ id: 'd' + i, imageKey: 'default', color: [128, 128, 128] });
  const joined = Mosaic.plan({ accounts: shared, cap: 2, cols: 5, rows: 5, colorAt: () => [128, 128, 128] });
  assert.equal(joined.ok, true);
  assert.equal(joined.stats.duplicateAdjacency, 0);
  assert.equal(Mosaic.plan({ accounts: [{ id: 'a' }], cap: 2.5 }).ok, false);

  const tight = Mosaic.plan({ accounts: [1, 2, 3, 4, 5, 6].map((id) => ({ id: String(id) })), maxCells: 5 });
  assert.equal(tight.ok, false);
  assert.equal(tight.stats.avatarCells, 0);
  assert.equal(tight.stats.unusedAccounts, 6);
});

test('mosaic scatters identical images instead of clustering them on color', () => {
  const accounts = [];
  for (let i = 0; i < 4; i++) accounts.push({ id: 'd' + i, imageKey: 'default', color: [128, 128, 128] });
  for (let i = 0; i < 4; i++) accounts.push({ id: 'u' + i, imageKey: 'face-' + i, color: [220, 30, 30] });
  const plan = Mosaic.plan({
    accounts,
    cap: 1,
    cols: 4,
    rows: 2,
    colorAt: () => [128, 128, 128]
  });
  assert.equal(plan.ok, true);
  const defaults = plan.cells.filter((cell) => cell.id && cell.id.startsWith('d'));
  assert.equal(defaults.length, 4);
  const centerOnly = defaults.every((cell) => cell.c === 1 || cell.c === 2);
  assert.equal(centerOnly, false);
  assert.ok(plan.stats.sameImageAdjacency < 4, 'same-image contacts ' + plan.stats.sameImageAdjacency);
  assert.equal(plan.stats.unusedAccounts, 0);
  assert.equal(plan.stats.maxPerAccount, 1);
  const counts = new Map();
  plan.cells.forEach((cell) => {
    if (cell.id) counts.set(cell.id, (counts.get(cell.id) || 0) + 1);
  });
  accounts.forEach((row) => assert.equal(counts.get(row.id), 1));
});

test('protected seats keep score order unless that clumps the same image', () => {
  const named = [
    { id: 'A', score: 4, named: true, imageKey: 'a' },
    { id: 'B', score: 3, named: true, imageKey: 'shared' },
    { id: 'C', score: 2, named: true, imageKey: 'shared' },
    { id: 'D', score: 1, named: true, imageKey: 'd' }
  ];
  const plan = Mosaic.plan({ accounts: named, cap: 1, cols: 2, rows: 2 });
  assert.equal(plan.ok, true);
  const pos = {};
  plan.cells.forEach((cell) => { if (cell.id) pos[cell.id] = cell; });
  const apart = Math.abs(pos.B.c - pos.C.c) + Math.abs(pos.B.r - pos.C.r);
  assert.notEqual(apart, 1);
  assert.equal(plan.stats.sameImageAdjacency, 0);
  assert.equal(plan.cells.filter((cell) => cell.locked).length, 4);

  const clumped = Mosaic.plan({
    accounts: [
      { id: 'A', score: 4, named: true, imageKey: 'shared' },
      { id: 'B', score: 3, named: true, imageKey: 'shared' },
      { id: 'C', score: 2, named: true, imageKey: 'c' },
      { id: 'D', score: 1, named: true, imageKey: 'd' }
    ],
    cap: 1,
    cols: 2,
    rows: 2
  });
  const clumpPos = {};
  clumped.cells.forEach((cell) => { if (cell.id) clumpPos[cell.id] = cell; });
  const stillTouching = Math.abs(clumpPos.A.c - clumpPos.B.c) + Math.abs(clumpPos.A.r - clumpPos.B.r);
  assert.notEqual(stillTouching, 1);
  assert.equal(clumped.cells.filter((cell) => cell.locked && (cell.id === 'A' || cell.id === 'B' || cell.id === 'C' || cell.id === 'D')).length, 4);
});

test('identical pixels at different paths scatter together', () => {
  const blue = new Uint8Array(16);
  blue.fill(30);
  const redA = new Uint8Array(16);
  const redB = new Uint8Array(16);
  redA.fill(200);
  redB.set([200, 0, 0, 255, 180, 20, 20, 255]);
  const blueKey = Url.contentKey(blue);
  const accounts = [
    { id: 'A', imageKey: blueKey, color: [30, 30, 180] },
    { id: 'B', imageKey: blueKey, color: [30, 30, 180] },
    { id: 'C', imageKey: Url.contentKey(redA), color: [200, 30, 30] },
    { id: 'D', imageKey: Url.contentKey(redB), color: [180, 20, 20] }
  ];
  assert.notEqual(Url.imageKey('https://pbs.twimg.com/profile_images/a/blue.jpg'), Url.imageKey('https://pbs.twimg.com/profile_images/b/blue.jpg'));
  const plan = Mosaic.plan({
    accounts,
    cap: 1,
    cols: 2,
    rows: 2,
    colorAt: (c, r) => (r === 0 ? [30, 30, 180] : [200, 30, 30])
  });
  assert.equal(plan.ok, true);
  const pos = {};
  plan.cells.forEach((cell) => { if (cell.id) pos[cell.id] = cell; });
  const apart = Math.abs(pos.A.c - pos.B.c) + Math.abs(pos.A.r - pos.B.r);
  assert.notEqual(apart, 1);
  assert.equal(plan.stats.sameImageAdjacency, 0);
});

test('a repeat seat prefers distance from its first copy over color', () => {
  const accounts = [];
  for (let i = 0; i < 99; i++) {
    const red = i === 98;
    accounts.push({
      id: String(i).padStart(3, '0'),
      imageKey: 'k' + i,
      color: red ? [255, 0, 0] : [0, 0, 0]
    });
  }
  const plan = Mosaic.plan({
    accounts,
    cap: 2,
    cols: 10,
    rows: 10,
    colorAt: (c, r) => (c === 9 && r === 9 ? [255, 0, 0] : [0, 0, 0])
  });
  assert.equal(plan.ok, true);
  const repeat = plan.cells.find((cell) => cell.copy > 1);
  assert.ok(repeat);
  assert.equal(repeat.c, 9);
  assert.equal(repeat.r, 9);
  const firstOf = new Map();
  plan.cells.forEach((cell) => {
    if (cell.copy === 1) firstOf.set(cell.id, cell);
  });
  const chosen = firstOf.get(repeat.id);
  const chosenDist = Math.hypot(chosen.c - repeat.c, chosen.r - repeat.r);
  let maxDist = 0;
  firstOf.forEach((cell) => {
    const dist = Math.hypot(cell.c - repeat.c, cell.r - repeat.r);
    if (dist > maxDist) maxDist = dist;
  });
  assert.ok(Math.abs(chosenDist - maxDist) < 1e-9, 'chose ' + chosenDist + ' max ' + maxDist);
  assert.notEqual(repeat.id, '098');
});

test('generator sizing path stays responsive with shared default avatars', () => {
  const many = Array.from({ length: 5000 }, (_, i) => ({
    id: String(i + 1),
    imageKey: i < 1000 ? 'default' : ('img-' + i),
    score: i % 17,
    color: i < 1000 ? [128, 128, 128] : [i % 50, (i * 3) % 50, (i * 7) % 50]
  }));
  const started = Date.now();
  const size = Mosaic.gridFor({ accounts: many, cap: 2 });
  assert.equal(size.ok, true);
  const plan = Mosaic.plan({
    accounts: many,
    cap: 2,
    cols: size.cols,
    rows: size.rows,
    colorAt: (c, r) => [(c * 3) % 255, (r * 5) % 255, 80]
  });
  const elapsed = Date.now() - started;
  assert.equal(plan.ok, true);
  assert.equal(plan.cols, size.cols);
  assert.equal(plan.rows, size.rows);
  assert.equal(plan.stats.unusedAccounts, 0);
  assert.ok(plan.stats.maxPerAccount <= 2);
  assert.ok(plan.stats.avatarCells >= 5000 && plan.stats.avatarCells <= 10000);
  assert.ok(elapsed < 2000, 'elapsed ' + elapsed);
});

test('slices follow the picture instead of the old odd 19-strip cap', () => {
  assert.equal(Layout.normalizeSplitParts({ splitParts: 4 }), 3);
  assert.equal(Layout.normalizeSplitParts({ splitParts: 20 }), 19);
  const open = Slice.plan({
    width: 200,
    height: 40,
    requested: 4,
    obstacles: [
      { x: 10, w: 20 },
      { x: 70, w: 20 },
      { x: 130, w: 20 }
    ],
    center: { x: 70, w: 20 }
  });
  assert.equal(open.parts, 4);
  const audit = Slice.audit(200, open.strips, open.parts ? [
    { x: 10, w: 20 },
    { x: 70, w: 20 },
    { x: 130, w: 20 }
  ] : [], { x: 70, w: 20 });
  assert.equal(audit.ok, true, audit.problems.join(','));
  assert.equal(Slice.names(open.parts)[0], '1.jpg');

  const crowded = Slice.plan({
    width: 100,
    height: 10,
    requested: 8,
    minStrip: 8,
    obstacles: [{ x: 0, w: 40 }, { x: 60, w: 40 }],
    center: { x: 0, w: 40 }
  });
  assert.ok(crowded.parts < 8);
  assert.equal(Slice.audit(100, crowded.strips, [{ x: 0, w: 40 }, { x: 60, w: 40 }], { x: 0, w: 40 }).ok, true);

  const cells = Slice.plan({
    width: 30,
    height: 10,
    requested: 3,
    minStrip: 10,
    obstacles: [{ x: 0, w: 10 }, { x: 10, w: 10 }, { x: 20, w: 10 }]
  });
  assert.deepEqual(cells.cuts, [10, 20]);

  const corridor = Slice.planCorridor(2400, 1200, 40, 4, 32, 24);
  assert.equal(corridor.parts, 24);
  assert.equal(Layout.normalizeSplitParts({ splitParts: 24 }), 19);
  assert.equal(corridor.parts % 2, 0);
  const left = Math.round(1200 - 40 - 4 - 1);
  const right = Math.round(1200 + 40 + 4 + 1);
  const center = { x: left, w: right - left };
  const bounds = [0, ...corridor.cuts, 2400];
  const strips = bounds.slice(0, -1).map((x, i) => ({ index: i, x, y: 0, w: bounds[i + 1] - x, h: 10 }));
  assert.equal(Slice.audit(2400, strips, [], center).ok, true);

  assert.equal(Slice.chooseDividingCount(72, 10, 15).count, 12);
  assert.equal(Slice.chooseDividingCount(12, 2, 6).count, 4);
  assert.equal(Slice.chooseDividingCount(12, 2, 20).count, 12);
  assert.equal(Slice.planEvenGrid({ cells: 12, cellSize: 10, cross: 8, minCount: 2, maxCount: 20 }).parts, 12);
  assert.equal(Slice.chooseDividingCount(72, 10, 11).count, null);

  const even = Slice.planEvenGrid({
    cells: 72,
    cellSize: 10,
    cross: 80,
    minCount: 10,
    maxCount: 15
  });
  assert.equal(even.ok, true);
  assert.equal(even.kind, 'bot-postprocess');
  assert.equal(even.parts, 12);
  assert.equal(even.names[0], '01.jpg');
  assert.equal(even.names[11], '12.jpg');
  assert.deepEqual(even.cellCuts.slice(0, 2), [6, 12]);
  even.cuts.forEach((cut) => assert.equal(cut % 10, 0));
  const obstacles = Array.from({ length: 72 }, (_, i) => ({ x: i * 10, w: 10 }));
  assert.equal(Slice.audit(720, even.strips, obstacles, null).ok, true, 'even grid cut an avatar');
  assert.match(even.note, /不是 planCuts/);

  const blocked = Slice.planEvenGrid({ cells: 72, cellSize: 10, cross: 10, minCount: 10, maxCount: 11 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.parts, 1);
  assert.equal(blocked.cuts.length, 0);
  assert.match(blocked.note, /不是 planCuts/);

  const horizontal = Slice.planEvenGrid({
    cells: 72,
    cellSize: 10,
    cross: 40,
    minCount: 10,
    maxCount: 15,
    axis: 'y'
  });
  assert.equal(horizontal.ok, true);
  assert.equal(horizontal.axis, 'y');
  assert.equal(horizontal.strips[0].w, 40);
  assert.equal(horizontal.strips[0].h, 60);
  assert.equal(horizontal.strips[1].y, 60);
  assert.equal(horizontal.strips.reduce((sum, strip) => sum + strip.h, 0), 720);
  const bands = Array.from({ length: 72 }, (_, i) => ({ y: i * 10, h: 10 }));
  assert.equal(Slice.audit(40, horizontal.strips, bands, null, 720).ok, true);
  assert.equal(Slice.chooseDividingCount(72, -4, 0).count, null);

  const lines = Slice.deliveryLines({
    output: 'mosaic',
    ordered: Array.from({ length: 99 }),
    selfScale: 1,
    note: '角色马赛克，总格 100，唯一账号 99'
  }, { parts: 12, axis: 'x', note: '网格后切，不是 planCuts' }, { ok: true, problems: [] });
  const report = lines.join('\n');
  assert.match(report, /角色马赛克/);
  assert.match(report, /竖裁 12 条/);
  assert.match(report, /总格 100/);
  assert.match(report, /不是 planCuts/);
  assert.doesNotMatch(report, /圆形同心环/);
  assert.doesNotMatch(report, /中心 1 倍/);
});

test('zip round trip and mosaic planning stays responsive', () => {
  const bytes = Zip.encode([
    { name: '01.jpg', data: new Uint8Array([1, 2, 3, 4]) },
    { name: '02.jpg', data: new Uint8Array([5, 6]) }
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fanorbit-zip-'));
  const file = path.join(dir, 'slices.zip');
  fs.writeFileSync(file, bytes);
  const listing = execFileSync('python3', ['-c', 'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); print("\\n".join(z.namelist())); print(z.read("01.jpg").hex())', file], { encoding: 'utf8' });
  assert.match(listing, /01\.jpg/);
  assert.match(listing, /01020304/);

  const many = Array.from({ length: 1500 }, (_, i) => ({ id: String(i + 1), score: i % 17 }));
  const started = Date.now();
  const plan = Mosaic.plan({ accounts: many, cap: 2 });
  const elapsed = Date.now() - started;
  assert.equal(plan.ok, true);
  assert.equal(plan.stats.unusedAccounts, 0);
  assert.ok(plan.stats.maxPerAccount <= 2);
  assert.ok(elapsed < 5000, 'elapsed ' + elapsed);
});

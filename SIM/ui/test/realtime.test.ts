/**
 * Пуск, пауза и подпись цеха. Скорость в тест приходит числом, не из экрана.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { shopCaption } from '../src/lib/caption.ts';
import { nextMinute } from '../src/lib/clock.ts';
import { seekMinute, setPlaying, showsPlay, type PlayState } from '../src/lib/session.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

function read(name: string): string {
  return fs.readFileSync(path.join(SRC, name), 'utf8');
}

const play: PlayState = {
  sessionId: 's1',
  viewShift: 0,
  serverShift: 0,
  shiftCount: 12,
  endless: false,
  screen: 'shop',
  minute: 500,
  playing: false,
  minutesPerSecond: 60,
  playback: false,
};

test('пуск прибавляет минуту по переданной скорости, пауза не двигает', () => {
  assert.equal(nextMinute(500, 1000, play.minutesPerSecond, true), 560);
  assert.equal(nextMinute(500, 1000, play.minutesPerSecond, false), 500);
  assert.equal(nextMinute(0, 200, play.minutesPerSecond, true), 12);
  const paused = seekMinute(play, 40);
  assert.equal(paused.minute, 40);
  assert.equal(paused.playing, false);
  const running = setPlaying(paused, true);
  assert.equal(running.playing, true);
  assert.equal(running.minute, 40);
  const stopped = seekMinute(setPlaying(running, false), 80);
  assert.equal(stopped.playing, false);
  assert.equal(stopped.minute, 80);
});

test('пуск есть на цехе и движении и отсутствует на стенде', () => {
  assert.equal(showsPlay('shop'), true);
  assert.equal(showsPlay('game'), true);
  assert.equal(showsPlay('stand'), false);
  const shop = read('screens/ShopScreen.tsx');
  const game = read('screens/GameScreen.tsx');
  const app = read('App.tsx');
  assert.ok(shop.includes('data-screen="shop"'));
  assert.ok(shop.includes('data-screen="stand"'));
  assert.ok(shop.includes('viewMode(\'shop\')'));
  assert.ok(shop.includes('viewMode(\'stand\')'));
  assert.ok(shop.includes('>Цех<'));
  assert.ok(shop.includes('>Стенд<'));
  assert.ok(shop.includes('data-play="start"') || shop.includes('<PlayControls'));
  assert.ok(game.includes('<PlayControls'));
  assert.equal(shop.includes('setInterval'), false);
  assert.equal(game.includes('setInterval'), false);
  assert.ok(app.includes('nextMinute'));
  assert.ok(app.includes('minutesPerSecond'));
  assert.equal(app.includes('minutesPerSecond: 60'), false);
  assert.equal(app.includes('minutesPerSecond:60'), false);
});

test('подпись игрового цеха не несёт уровень, помеху и seed', () => {
  assert.equal(shopCaption('game', 'clean', 'incoming', 42), null);
  const stand = shopCaption('stand', 'clean', 'incoming', 42);
  assert.ok(stand?.includes('clean'));
  assert.ok(stand?.includes('incoming'));
  assert.ok(stand?.includes('42'));
  const shop = read('screens/ShopScreen.tsx');
  const gameHead = shop.slice(shop.indexOf('if (game)'), shop.indexOf('data-screen="stand"'));
  assert.equal(gameHead.includes('уровень'), false);
  assert.equal(gameHead.includes('clean'), false);
});

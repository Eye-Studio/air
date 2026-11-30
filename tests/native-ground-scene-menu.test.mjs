import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = rel => readFileSync(new URL(rel, root), 'utf8');

const WEB_SCENES = [...read('index.html').matchAll(/data-scene-id="([^"]+)"/g)].map(m => m[1]);
const nativeRs = read('native/src/ui/ground_scene_menu.rs');
const nativeIds = [...nativeRs.matchAll(/web_id: "([^"]+)"/g)].map(m => m[1]);
const playable = [...nativeRs.matchAll(/web_id: "([^"]+)"[\s\S]*?kind: Some\(GameSceneKind::/g)].map(m => m[1]);

test('native GROUND menu card inventory tracks web /ground/ sceneMenu (not landing)', () => {
  const webMenuScenes = WEB_SCENES.filter((id, idx, all) => all.indexOf(id) === idx);
  assert.deepEqual(nativeIds, webMenuScenes);
  assert.equal(playable.length, 6);
  assert.ok(!playable.includes('glass-liquid'));
  assert.ok(playable.includes('earth') && playable.includes('forest') && playable.includes('rocket'));
});

test('native menu reuses shipped GROUND visual tokens and local assets', () => {
  const css = read('styles.css');
  assert.match(css, /--ground-gold: #bc964c/);
  assert.match(nativeRs, /0xbc, 0x96, 0x4c/);
  assert.match(nativeRs, /assets\/ui\/ground\/ground-background\.jpg/);
  assert.match(nativeRs, /assets\/ui\/ground\/oswald\.ttf/);
  assert.match(nativeRs, /assets\/ui\/ground\/inter\.ttf/);
  for (const title of ['Земля', 'Лабораторный зал', 'Орбита']) {
    assert.match(nativeRs, new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(read('index.html'), new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('native menu theme lifecycle is per egui Context', () => {
  assert.doesNotMatch(nativeRs, /OnceLock/);
  assert.match(nativeRs, /THEME_STORAGE|ground_menu_theme/);
  assert.match(nativeRs, /insert_temp/);
  assert.match(nativeRs, /load_ground_theme/);
  assert.doesNotMatch(nativeRs, /get_or_init/);
});

test('native menu scrolls card column like web overflow-y auto', () => {
  const css = read('styles.css');
  assert.match(css, /#sceneMenu[\s\S]*overflow-y:\s*auto/);
  assert.match(nativeRs, /ScrollArea::vertical/);
  assert.match(nativeRs, /max_height\(scroll_max_h\)/);
  assert.match(nativeRs, /640\.0.*650\.0|screen\.height\(\)\s*<\s*650/);
});

test('disabled scenes stay hover-only; playable set maps GameSceneKind', () => {
  assert.match(nativeRs, /glass-liquid[\s\S]*kind:\s*None/);
  assert.match(nativeRs, /card\.kind\.is_some\(\)/);
  assert.match(nativeRs, /Sense::hover\(\)/);
  assert.match(nativeRs, /allocate_ui_at_rect/);
});

test('native menu documents explicit non-parity items', () => {
  assert.match(nativeRs, /glass-liquid/);
  assert.doesNotMatch(nativeRs, /kind: Some\(GameSceneKind::[A-Za-z]+\)[\s\S]*glass-liquid/);
  assert.doesNotMatch(nativeRs, /Настройки/);
  assert.match(nativeRs, /ВЫХОД|actions\.quit/);
});
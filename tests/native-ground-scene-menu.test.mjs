import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = rel => readFileSync(new URL(rel, root), 'utf8');

const WEB_SCENES = [...read('index.html').matchAll(/data-scene-id="([^"]+)"/g)].map(m => m[1]);
const nativeRs = read('native/src/ui/ground_scene_menu.rs');

const GROUND_CARD_BLOCK =
  /    GroundSceneCard \{[\s\S]*?\n    \},/g;

function parseGroundSceneCard(block) {
  const webId = block.match(/web_id: "([^"]+)"/)?.[1];
  assert.ok(webId, 'card block missing web_id');
  if (/kind: None/.test(block)) {
    return { webId, playable: false, disabled: true };
  }
  const kindMatch = block.match(/kind: Some\(GameSceneKind::([A-Za-z]+)\)/);
  assert.ok(kindMatch, `card ${webId} must declare kind: None or kind: Some(GameSceneKind::...)`);
  return { webId, playable: true, kind: kindMatch[1], disabled: false };
}

const groundCardBlocks = [...nativeRs.matchAll(GROUND_CARD_BLOCK)].map(m => m[0]);
assert.equal(groundCardBlocks.length, 7, 'GROUND_SCENE_CARDS should declare seven card records');
const groundCards = groundCardBlocks.map(parseGroundSceneCard);
const nativeIds = groundCards.map(c => c.webId);
const playable = groundCards.filter(c => c.playable).map(c => c.webId);
const glassLiquidBlock = groundCardBlocks.find(b => /web_id: "glass-liquid"/.test(b));
const glassNoneCards = groundCards.filter(c => c.webId === 'glass-liquid' && c.disabled);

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
  assert.match(nativeRs, /prepare_theme/);
  assert.match(nativeRs, /prepare_theme_with_root/);
  assert.doesNotMatch(nativeRs, /get_or_init/);
  const uiLayer = read('native/src/ui/mod.rs');
  assert.match(uiLayer, /fn prepass\(/);
  assert.match(uiLayer, /prepare_theme\(&ctx\)/);
  assert.match(uiLayer, /self\.prepass\(\)/);
  assert.match(nativeRs, /first_frame_with_source_fonts_binds_named_families/);
  assert.match(nativeRs, /first_frame_with_missing_fonts_falls_back_without_panic/);
  assert.match(nativeRs, /font_bytes_look_valid/);
});

test('native menu scrolls card column like web overflow-y auto', () => {
  const css = read('styles.css');
  assert.match(css, /#sceneMenu[\s\S]*overflow-y:\s*auto/);
  assert.match(nativeRs, /ScrollArea::vertical/);
  assert.match(nativeRs, /max_height\(scroll_max_h\)/);
  assert.match(nativeRs, /640\.0.*650\.0|screen\.height\(\)\s*<\s*650/);
});

test('disabled scenes stay hover-only; playable set maps GameSceneKind', () => {
  assert.equal(glassNoneCards.length, 1);
  assert.equal(groundCards.filter(c => c.disabled).length, 1);
  assert.match(glassLiquidBlock ?? '', /kind:\s*None/);
  assert.doesNotMatch(glassLiquidBlock ?? '', /kind: Some\(GameSceneKind::/);
  assert.match(nativeRs, /let enabled = card\.kind\.is_some\(\);/);
  assert.match(nativeRs, /let \(rect, response\) = ui\.allocate_exact_size\([\s\S]*?if enabled \{\s*Sense::click\(\)\s*\} else \{\s*Sense::hover\(\)\s*\}/);
  assert.match(nativeRs, /if enabled && response\.clicked\(\) \{\s*actions\.pick_scene = card\.kind;\s*\}/);
});

test('native menu documents explicit non-parity items', () => {
  assert.match(nativeRs, /glass-liquid/);
  assert.equal(glassNoneCards.length, 1);
  assert.ok(glassNoneCards[0].disabled);
  assert.ok(!groundCards.some(c => c.webId === 'glass-liquid' && c.playable));
  assert.doesNotMatch(nativeRs, /Настройки/);
  assert.match(nativeRs, /ВЫХОД|actions\.quit/);
});

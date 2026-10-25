import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const input = html.match(/<input\b[^>]*\bid="atmosphereThickness"[^>]*>/)?.[0];
const value = input?.match(/\bvalue="([^"]+)"/)?.[1];
if (value == null) throw new Error('Authored atmosphere thickness default missing');
const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../../engine/settings-registry.js', import.meta.url), 'utf8'), context);
const binding = context.window.EngineSettingsRegistry.SETTING_BINDINGS.find(entry => entry.id === 'atmosphereThickness');
if (!binding) throw new Error('Production atmosphere parser missing');
const scale = binding.parse({ value });
if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid authored atmosphere scale');
process.stdout.write(JSON.stringify(scale));

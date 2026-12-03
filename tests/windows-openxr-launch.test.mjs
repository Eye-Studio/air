import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const launcher = join(root, 'tools', 'launch-windows-openxr.ps1');
const powershell =
  process.env.SystemRoot && process.platform === 'win32'
    ? join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe';

const win32 = process.platform === 'win32';

function runLauncherScript(args, env = process.env) {
  return spawnSync(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', launcher, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env,
  });
}

function parsePowerShell(cmd) {
  const script = [
    '$e = $null',
    `$null = [void][System.Management.Automation.Language.Parser]::ParseFile(${JSON.stringify(launcher)}, [ref]$null, [ref]$e)`,
    'if ($e) { $e | ForEach-Object { $_.ToString() }; exit 1 }',
    'exit 0',
  ].join('; ');
  return spawnSync(powershell, ['-NoProfile', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
}

function buildChildStubExe(targetExe) {
  const script = [
    '$code = @\'',
    'using System;',
    'public class AirOpenXrLaunchStub {',
    '  public static int Main(string[] args) {',
    '    Console.WriteLine("XR_RUNTIME_JSON=" + Environment.GetEnvironmentVariable("XR_RUNTIME_JSON"));',
    '    var loader = Environment.GetEnvironmentVariable("AIR_NATIVE_OPENXR_LOADER_PATH");',
    '    Console.WriteLine("AIR_NATIVE_OPENXR_LOADER_PATH=" + (loader ?? ""));',
    '    Console.WriteLine("ARGS=" + string.Join("|", args));',
    '    return 42;',
    '  }',
    '}',
    '\'@',
    `Add-Type -TypeDefinition $code -OutputAssembly ${JSON.stringify(targetExe)} -OutputType ConsoleApplication`,
  ].join('\n');
  const run = spawnSync(powershell, ['-NoProfile', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
}

function makeFixture(rootDir) {
  const stubExe = join(rootDir, 'openxr-child-stub.exe');
  buildChildStubExe(stubExe);
  const manifest = join(rootDir, 'active_runtime.json');
  const loader = join(rootDir, 'openxr_loader.dll');
  const decoyLoader = join(rootDir, 'inherited-decoy.dll');
  writeFileSync(manifest, '{"file_format_version":"1.0.0"}', 'utf8');
  writeFileSync(loader, '', 'utf8');
  writeFileSync(decoyLoader, '', 'utf8');
  return { stubExe, manifest, loader, decoyLoader };
}

test('launch-windows-openxr.ps1 parses under PowerShell 5.1', { skip: !win32 }, () => {
  const run = parsePowerShell();
  assert.equal(run.status, 0, run.stderr || run.stdout);
});

test('launch script source rejects IsPathRooted-only admission', () => {
  const source = readFileSync(launcher, 'utf8');
  assert.doesNotMatch(source, /IsPathRooted/);
  assert.match(source, /Test-AirDriveAbsoluteLocalFile/);
  assert.match(source, /StableSceneIds/);
  assert.match(source, /Remove\('AIR_NATIVE_OPENXR_LOADER_PATH'\)/);
});

test('launch-windows-openxr.ps1 child env, args, loader scoping, and path rejection', { skip: !win32 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'air-openxr-launch-'));
  const parentInherited = join(dir, 'parent-only-loader.dll');
  try {
    const { stubExe, manifest, loader, decoyLoader } = makeFixture(dir);
    writeFileSync(parentInherited, '', 'utf8');

    const parentEnv = {
      ...process.env,
      AIR_NATIVE_OPENXR_LOADER_PATH: decoyLoader,
    };
    const parentBefore = parentEnv.AIR_NATIVE_OPENXR_LOADER_PATH;

    const ok = runLauncherScript(
      ['-GroundExe', stubExe, '-RuntimeManifest', manifest, '-Scene', 'orbit'],
      parentEnv,
    );
    assert.equal(ok.status, 42, ok.stderr);
    assert.match(ok.stdout, new RegExp(`XR_RUNTIME_JSON=${manifest.replace(/\\/g, '\\\\')}`));
    assert.match(ok.stdout, /AIR_NATIVE_OPENXR_LOADER_PATH=\s*$/m);
    assert.match(ok.stdout, /--vr\|--scene\|orbit/);

    const withLoader = runLauncherScript(
      [
        '-GroundExe',
        stubExe,
        '-RuntimeManifest',
        manifest,
        '-OpenXrLoader',
        loader,
        '-Scene',
        'lab-room',
      ],
      parentEnv,
    );
    assert.equal(withLoader.status, 42);
    assert.match(withLoader.stdout, new RegExp(`AIR_NATIVE_OPENXR_LOADER_PATH=${loader.replace(/\\/g, '\\\\')}`));
    assert.doesNotMatch(withLoader.stdout, /inherited-decoy/);

    assert.equal(process.env.AIR_NATIVE_OPENXR_LOADER_PATH ?? parentBefore, parentBefore);

    const uncManifest = join(dir, 'unc.json');
    writeFileSync(uncManifest, '{}', 'utf8');
    const unc = runLauncherScript([
      '-GroundExe',
      stubExe,
      '-RuntimeManifest',
      `\\\\127.0.0.1\\c$\\temp\\fake.json`,
    ]);
    assert.notEqual(unc.status, 42);
    assert.match(unc.stderr + unc.stdout, /drive-absolute/i);

    const relative = runLauncherScript([
      '-GroundExe',
      stubExe,
      '-RuntimeManifest',
      'relative\\manifest.json',
    ]);
    assert.notEqual(relative.status, 42);
    assert.match(relative.stderr + relative.stdout, /drive-absolute/i);

    const badScene = runLauncherScript([
      '-GroundExe',
      stubExe,
      '-RuntimeManifest',
      manifest,
      '-Scene',
      'orbit;evil',
    ]);
    assert.notEqual(badScene.status, 42);
    assert.match(badScene.stderr + badScene.stdout, /Scene:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
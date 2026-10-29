import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import { createSecureContext } from 'node:tls';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const read = name => readFileSync(new URL('../tools/' + name, import.meta.url), 'utf8');

test('local certificate generation is a bounded server leaf with explicit separate trust', () => {
  const source = read('create-lan-certificate.ps1');
  assert.match(source, /\$names\.AddIpAddress\(\$ip\)/);
  assert.match(source, /\$names\.AddDnsName\('localhost'\)/);
  assert.match(source, /X509BasicConstraintsExtension\]::new\(\$false, \$false, 0, \$true\)/);
  assert.doesNotMatch(source, /New-SelfSignedCertificate|Cert:\\CurrentUser\\My/);
  assert.match(source, /1\.3\.6\.1\.5\.5\.7\.3\.1/);
  assert.match(source, /ValidateRange\(1, 365\)/);
  assert.match(source, /Existing certificate is still valid/);
  assert.match(source, /Copy-Item -LiteralPath \$path -Destination/);
  assert.match(source, /TrustInstalled = \$false/);
  assert.doesNotMatch(source, /Import-Certificate|Cert:\\CurrentUser\\Root|Cert:\\LocalMachine|Remove-Item/);
});

test('server startup refuses expired certificates instead of disabling TLS validation', () => {
  const source = read('start-web-https.ps1');
  assert.match(source, /\$cert\.NotAfter -le \[DateTime\]::Now/);
  assert.match(source, /certificate is expired or not yet valid/);
  assert.doesNotMatch(source, /SkipCertificateCheck|NODE_TLS_REJECT_UNAUTHORIZED|http:\/\//);
});

test('actual PowerShell 7 generator produces usable exact-SAN leaf and preserves valid files', { skip: process.platform !== 'win32' }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'air-leaf-test-'));
  const script = fileURLToPath(new URL('../tools/create-lan-certificate.ps1', import.meta.url));
  const run = () => spawnSync('pwsh', ['-NoProfile', '-File', script, '-TlsDirectory', directory, '-ValidityDays', '1'],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  try {
    const first = run(); assert.equal(first.status, 0, first.stderr || first.stdout);
    const cert = new X509Certificate(readFileSync(join(directory, 'air-lan.cer')));
    assert.equal(cert.ca, false);
    assert.equal(cert.checkHost('localhost'), 'localhost');
    assert.equal(cert.checkIP('192.168.2.80'), '192.168.2.80');
    assert.equal(cert.checkHost('other.invalid'), undefined);
    assert.deepEqual(cert.keyUsage, ['1.3.6.1.5.5.7.3.1']);
    assert.ok(Date.parse(cert.validTo) > Date.now() && Date.parse(cert.validTo) <= Date.now() + 86401000);
    const pfx = readFileSync(join(directory, 'air-lan.pfx'));
    assert.ok(createSecureContext({ pfx, passphrase: '' }));
    const second = run(); assert.notEqual(second.status, 0);
    assert.match(second.stderr, /Existing certificate is still valid/);
    assert.equal(createHash('sha256').update(readFileSync(join(directory, 'air-lan.pfx'))).digest('hex'),
      createHash('sha256').update(pfx).digest('hex'));
    assert.deepEqual(readdirSync(directory).sort(), ['air-lan.cer', 'air-lan.pfx']);
  } finally {
    const absolute = resolve(directory);
    if (!absolute.startsWith(resolve(tmpdir()) + sep + 'air-leaf-test-')) throw Error('Unsafe temporary cleanup');
    rmSync(absolute, { recursive: true, force: true });
  }
});

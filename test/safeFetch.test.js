import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateAddress, safeFetchBytes } from '../gate/safeFetch.js';

test('non-public addresses are recognised (audit F-09)', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', 'ff02::1', 'not-an-ip']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['185.199.108.153', '8.8.8.8', '172.32.0.1', '2606:50c0:8000::153']) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test('card fetch refuses private targets, plain http and credentials before any request', async () => {
  for (const url of ['https://127.0.0.1/card.json', 'https://[::1]/card.json', 'https://169.254.169.254/latest/meta-data', 'http://example.com/card.json', 'https://user:pw@example.com/card.json', 'nonsense']) {
    await assert.rejects(safeFetchBytes(url), /non-public|https|credentials|bad card URL/, url);
  }
});

test('a hostname that resolves to loopback is refused at connect time', async () => {
  await assert.rejects(safeFetchBytes('https://localhost/card.json', { timeoutMs: 3000 }), /non-public/);
});

test('every spelling of a mapped or embedded private address is refused (audit 3 Dec F-06)', () => {
  const privateSpellings = [
    '::ffff:7f00:1', '::ffff:7F00:0001', '0:0:0:0:0:ffff:7f00:1', '::ffff:a9fe:a9fe', '::ffff:0a00:1', '::ffff:c0a8:101',
    '::ffff:0:7f00:1', '::7f00:1', '::127.0.0.1', '0000:0000:0000:0000:0000:0000:0000:0001', '::0:1',
    '64:ff9b::7f00:1', '64:ff9b:1::1', '2002:7f00:1::1', '2002:a9fe:a9fe::1', '2001:0:4136:e378::1', '2001:db8::1',
    'fe80::1%eth0', 'febf::1', 'fec0::1', 'fdff:ffff::1', 'ff00::', '100::1', '1:2:3:4:5:6:7:8:9', '::ffff:1.2.3.999', 'g::1',
  ];
  for (const ip of privateSpellings) assert.equal(isPrivateAddress(ip), true, ip);
  // Public addresses, including public IPv4 in its mapped forms and public 6to4, stay allowed.
  for (const ip of ['::ffff:808:808', '::ffff:8.8.8.8', '2002:808:808::1', '2606:4700:4700::1111', '2a00:1450:4001::200e']) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test('IP literal URLs in hex mapped form are refused before any request', async () => {
  for (const url of ['https://[::ffff:7f00:1]/card.json', 'https://[::ffff:a9fe:a9fe]/latest', 'https://[64:ff9b::a9fe:a9fe]/x']) {
    await assert.rejects(safeFetchBytes(url), /non-public/, url);
  }
});

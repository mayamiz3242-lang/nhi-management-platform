import { randomBytes } from 'node:crypto';
import type { AppConfig } from '../config/app-config.js';
import { CryptoService } from './crypto.service.js';

const crypto = new CryptoService({ encryptionKey: randomBytes(32) } as AppConfig);

describe('CryptoService', () => {
  it('round-trips a secret and never stores it in plain text', () => {
    const encrypted = crypto.encrypt('jira-api-token');
    expect(encrypted).toMatch(/^v1\./);
    expect(encrypted).not.toContain('jira-api-token');
    expect(crypto.decrypt(encrypted)).toBe('jira-api-token');
  });

  it('uses a fresh IV, so equal secrets encrypt differently', () => {
    expect(crypto.encrypt('same')).not.toBe(crypto.encrypt('same'));
  });

  it('rejects tampered ciphertext (GCM authentication)', () => {
    const [version, iv, tag, data] = crypto.encrypt('jira-api-token').split('.');
    const flipped = Buffer.from(data!, 'base64url');
    flipped[0] = flipped[0]! ^ 0xff;
    expect(() =>
      crypto.decrypt([version, iv, tag, flipped.toString('base64url')].join('.')),
    ).toThrow();
  });

  it('cannot decrypt with a different key', () => {
    const other = new CryptoService({ encryptionKey: randomBytes(32) } as AppConfig);
    expect(() => other.decrypt(crypto.encrypt('secret'))).toThrow();
  });

  it('compares tokens safely, including different lengths', () => {
    expect(crypto.safeEqual('abc', 'abc')).toBe(true);
    expect(crypto.safeEqual('abc', 'abd')).toBe(false);
    expect(crypto.safeEqual('abc', 'abcd')).toBe(false);
  });
});

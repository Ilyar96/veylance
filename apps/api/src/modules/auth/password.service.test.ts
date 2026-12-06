import { describe, expect, it } from 'vitest';
import { PasswordService } from './password.service.js';

describe('PasswordService', () => {
  it('hashes with argon2id and verifies the password', async () => {
    const service = new PasswordService();
    const hash = await service.hash('a secure password');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await service.verify(hash, 'a secure password')).toBe(true);
    expect(await service.verify(hash, 'another password')).toBe(false);
    expect(await service.hash('a secure password')).not.toBe(hash);
  });
});

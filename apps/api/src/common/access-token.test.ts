import 'reflect-metadata';
import { generateKeyPairSync } from 'node:crypto';
import { createLocalJWKSet, jwtVerify, SignJWT, importPKCS8 } from 'jose';
import { describe, expect, it } from 'vitest';
import { parseEnv } from '../config/env.js';
import { AccessTokens } from './access-token.js';

describe('access tokens', () => {
  it('signs with the published key and rejects expired or wrong-audience tokens', async () => {
    const { privateKey } = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const env = parseEnv({
      DATABASE_URL: 'postgresql://localhost/db',
      REDIS_URL: 'redis://localhost',
      JWT_PRIVATE_KEY: Buffer.from(privateKey).toString('base64'),
      JWT_KID: 'test-key',
    });
    const tokens = await AccessTokens.create(env);
    const token = await tokens.sign('user-id');
    const jwks = createLocalJWKSet(tokens.jwks);
    const verified = await jwtVerify(token, jwks, {
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
    expect(verified.payload.sub).toBe('user-id');
    expect(verified.payload.exp! - verified.payload.iat!).toBe(900);
    expect(await tokens.verify(token)).toBe('user-id');
    const key = await importPKCS8(privateKey, 'ES256');
    const expired = await new SignJWT()
      .setProtectedHeader({ alg: 'ES256', kid: env.JWT_KID })
      .setSubject('user-id')
      .setIssuer(env.JWT_ISSUER)
      .setAudience(env.JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('1 second ago')
      .sign(key);
    await expect(tokens.verify(expired)).rejects.toMatchObject({ status: 401 });
    const wrongAudience = await new SignJWT()
      .setProtectedHeader({ alg: 'ES256', kid: env.JWT_KID })
      .setSubject('user-id')
      .setIssuer(env.JWT_ISSUER)
      .setAudience('other')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(key);
    await expect(tokens.verify(wrongAudience)).rejects.toMatchObject({
      status: 401,
    });
  });
});

import { generateKeyPairSync, randomUUID } from 'node:crypto';

const { privateKey } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

console.log(`JWT_KID=${randomUUID()}`);
console.log(`JWT_PRIVATE_KEY=${Buffer.from(privateKey).toString('base64')}`);

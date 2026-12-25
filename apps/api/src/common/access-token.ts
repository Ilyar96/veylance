import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Global,
  Inject,
  Injectable,
  Module,
  UnauthorizedException,
  type DynamicModule,
} from '@nestjs/common';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import {
  errors,
  exportJWK,
  importPKCS8,
  importSPKI,
  jwtVerify,
  SignJWT,
  type JSONWebKeySet,
} from 'jose';
import type { Env } from '../config/env.js';

export type AuthenticatedRequest = IncomingMessage & { userId?: string };

export class AccessTokens {
  private constructor(
    private readonly env: Env,
    private readonly privateKey: CryptoKey,
    private readonly publicKey: CryptoKey,
    readonly jwks: JSONWebKeySet,
  ) {}

  static async create(env: Env): Promise<AccessTokens> {
    const pem = Buffer.from(env.JWT_PRIVATE_KEY, 'base64').toString('utf8');
    const privateObject = createPrivateKey(pem);
    if (
      privateObject.asymmetricKeyType !== 'ec' ||
      privateObject.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
    ) {
      throw new Error('JWT_PRIVATE_KEY must be an ES256 private key');
    }
    const publicPem = createPublicKey(privateObject).export({
      type: 'spki',
      format: 'pem',
    });
    const privateKey = await importPKCS8(pem, 'ES256');
    const publicKey = await importSPKI(publicPem.toString(), 'ES256', {
      extractable: true,
    });
    const jwk = await exportJWK(publicKey);
    return new AccessTokens(env, privateKey, publicKey, {
      keys: [{ ...jwk, kid: env.JWT_KID, alg: 'ES256', use: 'sig' }],
    });
  }

  sign(userId: string): Promise<string> {
    return new SignJWT()
      .setProtectedHeader({ alg: 'ES256', kid: this.env.JWT_KID, typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(this.env.JWT_ISSUER)
      .setAudience(this.env.JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(this.privateKey);
  }

  async verify(token: string): Promise<string> {
    return (await this.verifyWithExpiry(token)).userId;
  }

  async verifyWithExpiry(
    token: string,
  ): Promise<{ userId: string; expiresAt: number }> {
    try {
      const { payload, protectedHeader } = await jwtVerify(
        token,
        this.publicKey,
        {
          algorithms: ['ES256'],
          issuer: this.env.JWT_ISSUER,
          audience: this.env.JWT_AUDIENCE,
          requiredClaims: ['sub', 'exp', 'iat'],
        },
      );
      if (
        protectedHeader.kid !== this.env.JWT_KID ||
        !payload.sub ||
        typeof payload.exp !== 'number'
      ) {
        throw new UnauthorizedException();
      }
      return { userId: payload.sub, expiresAt: payload.exp * 1000 };
    } catch (error) {
      if (error instanceof errors.JOSEError) throw new UnauthorizedException();
      throw error;
    }
  }
}

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(@Inject(AccessTokens) private readonly tokens: AccessTokens) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const match = authorization?.match(/^Bearer ([^\s]+)$/i);
    if (!match) throw new UnauthorizedException();
    request.userId = await this.tokens.verify(match[1]!);
    return true;
  }
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const userId = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>().userId;
    if (!userId) throw new UnauthorizedException();
    return userId;
  },
);

@Global()
@Module({})
export class AccessTokenModule {
  static configure(env: Env): DynamicModule {
    return {
      module: AccessTokenModule,
      providers: [
        { provide: AccessTokens, useFactory: () => AccessTokens.create(env) },
        AccessTokenGuard,
      ],
      exports: [AccessTokens, AccessTokenGuard],
    };
  }
}

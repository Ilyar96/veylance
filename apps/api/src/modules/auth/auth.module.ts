import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Module,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  ErrorResponseSchema,
  RegisterRequestSchema,
  LoginRequestSchema,
  UserSchema,
  type LoginRequest,
  type RegisterRequest,
  type User,
} from '@veylance/contracts';
import {
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiResponse,
  ApiTags,
  type SchemaObject,
} from '@nestjs/swagger';
import { z } from 'zod';
import { createPrismaClient, Prisma, type PrismaClient } from '@veylance/db';
import { inspect } from 'node:util';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { createLogger } from '@veylance/observability';
import {
  AccessTokenGuard,
  AccessTokens,
  CurrentUser,
} from '../../common/access-token.js';
import { AuthRateLimit, LoginRateLimit } from '../../common/rate-limit.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import type { Env } from '../../config/env.js';
import { PasswordService } from './password.service.js';
import {
  DUMMY_HASH,
  SESSION_DB,
  SESSION_ENV,
  SESSION_LOGGER,
  SessionService,
} from './session.service.js';

const DATABASE = Symbol('DATABASE');

class RegisterDto implements RegisterRequest {
  static readonly schema = RegisterRequestSchema;
  declare email: string;
  declare password: string;
}

class LoginDto implements LoginRequest {
  static readonly schema = LoginRequestSchema;
  declare email: string;
  declare password: string;
}

export class AuthService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(PasswordService) private readonly passwords: PasswordService,
  ) {}

  async register(input: RegisterRequest): Promise<User> {
    const passwordHash = await this.passwords.hash(input.password);
    try {
      const user = await this.db.user.create({
        data: { email: input.email, passwordHash },
        select: { id: true, email: true, createdAt: true, updatedAt: true },
      });
      return {
        ...user,
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw error;
      }
      const redact = (value: string) =>
        value
          .replaceAll(passwordHash, '[Redacted]')
          .replaceAll(input.password, '[Redacted]');
      const sanitized = new Error(
        redact(error instanceof Error ? error.message : inspect(error)),
      );
      if (error instanceof Error) {
        sanitized.name = error.name;
        sanitized.stack = error.stack ? redact(error.stack) : undefined;
      }
      throw sanitized;
    }
  }
}

function openApiObject(schema: z.ZodType, io: 'input' | 'output' = 'output') {
  // Zod's generic JSON Schema type is wider than its OpenAPI 3.0 output.
  return z.toJSONSchema(schema, { target: 'openapi-3.0', io }) as SchemaObject;
}
const errorSchema = openApiObject(ErrorResponseSchema);
const userSchema = openApiObject(UserSchema);
const credentialsSchema = openApiObject(LoginRequestSchema, 'input');
const tokenSchema = {
  type: 'object' as const,
  required: ['accessToken'],
  properties: { accessToken: { type: 'string' as const } },
};

@ApiTags('auth')
@ApiResponse({
  status: 400,
  description: 'Invalid request',
  schema: errorSchema,
})
@ApiResponse({
  status: 429,
  description: 'Rate limit exceeded; see Retry-After',
  schema: errorSchema,
})
@Controller('auth')
class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SESSION_ENV) private readonly env: Env,
  ) {}

  @Post('register')
  @AuthRateLimit()
  @ApiBody({ schema: openApiObject(RegisterRequestSchema, 'input') })
  @ApiResponse({
    status: 201,
    description: 'Registered user',
    schema: userSchema,
  })
  @ApiResponse({
    status: 409,
    description: 'User already exists',
    schema: errorSchema,
  })
  register(
    @Body(new ZodValidationPipe(RegisterDto.schema)) input: RegisterDto,
  ): Promise<User> {
    return this.auth.register(input);
  }

  @Post('login')
  @AuthRateLimit()
  @LoginRateLimit()
  @ApiBody({ schema: credentialsSchema })
  @ApiHeader({
    name: 'X-Veylance-Request',
    required: true,
    schema: { type: 'string', default: '1' },
  })
  @ApiResponse({
    status: 200,
    description: 'Access token and refresh cookies',
    schema: tokenSchema,
  })
  @ApiResponse({
    status: 401,
    description: 'Invalid credentials',
    schema: errorSchema,
  })
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(LoginDto.schema)) input: LoginDto,
    @Req() req: IncomingMessage,
    @Res({ passthrough: true }) res: ServerResponse,
  ) {
    this.requireHeader(req);
    const result = await this.sessions.login(input.email, input.password);
    this.setCookies(res, result.token);
    return { accessToken: result.accessToken };
  }

  @Post('refresh')
  @AuthRateLimit()
  @ApiHeader({
    name: 'X-Veylance-Request',
    required: true,
    schema: { type: 'string', default: '1' },
  })
  @ApiResponse({
    status: 200,
    description: 'Rotated access token and cookies',
    schema: tokenSchema,
  })
  @ApiResponse({
    status: 401,
    description: 'Invalid refresh token',
    schema: errorSchema,
  })
  @HttpCode(200)
  async refresh(
    @Req() req: IncomingMessage,
    @Res({ passthrough: true }) res: ServerResponse,
  ) {
    this.requireHeader(req);
    const token = this.refreshCookie(req);
    if (!token) throw new UnauthorizedException();
    const result = await this.sessions.refresh(token);
    this.setCookies(res, result.token);
    return { accessToken: result.accessToken };
  }

  @Post('logout')
  @ApiHeader({
    name: 'X-Veylance-Request',
    required: true,
    schema: { type: 'string', default: '1' },
  })
  @ApiResponse({ status: 204, description: 'Session revoked' })
  @HttpCode(204)
  async logout(
    @Req() req: IncomingMessage,
    @Res({ passthrough: true }) res: ServerResponse,
  ) {
    this.requireHeader(req);
    const token = this.refreshCookie(req);
    if (token) await this.sessions.logout(token);
    this.setCookies(res);
  }

  @Post('logout-all')
  @ApiBearerAuth()
  @ApiHeader({
    name: 'X-Veylance-Request',
    required: true,
    schema: { type: 'string', default: '1' },
  })
  @ApiResponse({ status: 204, description: 'All sessions revoked' })
  @HttpCode(204)
  @UseGuards(AccessTokenGuard)
  async logoutAll(
    @CurrentUser() userId: string,
    @Req() req: IncomingMessage,
    @Res({ passthrough: true }) res: ServerResponse,
  ) {
    this.requireHeader(req);
    await this.sessions.logoutAll(userId);
    this.setCookies(res);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiResponse({ status: 200, description: 'Current user', schema: userSchema })
  @ApiResponse({
    status: 401,
    description: 'Invalid access token',
    schema: errorSchema,
  })
  @UseGuards(AccessTokenGuard)
  me(@CurrentUser() userId: string) {
    return this.sessions.me(userId);
  }

  private requireHeader(req: IncomingMessage): void {
    if (req.headers['x-veylance-request'] !== '1')
      throw new ForbiddenException();
  }

  private refreshCookie(req: IncomingMessage): string | undefined {
    const entries = (req.headers.cookie ?? '')
      .split(';')
      .map((part) => part.trim());
    const matches = entries.filter((entry) =>
      entry.startsWith('veylance_refresh='),
    );
    if (matches.length !== 1) return undefined;
    const value = matches[0]!.slice('veylance_refresh='.length);
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
  }

  private setCookies(res: ServerResponse, token?: string): void {
    const secure = this.env.NODE_ENV === 'production' ? '; Secure' : '';
    const age = token ? this.env.REFRESH_TTL_SECONDS : 0;
    res.setHeader('Set-Cookie', [
      `veylance_refresh=${token ?? ''}; Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`,
      `veylance_session=${token ? '1' : ''}; Path=/; SameSite=Strict; Max-Age=${age}${secure}`,
    ]);
  }
}

@Controller('.well-known')
class JwksController {
  constructor(@Inject(AccessTokens) private readonly tokens: AccessTokens) {}
  @Get('jwks.json')
  jwks() {
    return this.tokens.jwks;
  }
}

class DatabaseCleanup implements OnModuleDestroy {
  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}
  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}

@Module({})
export class AuthModule {
  static configure(
    env: Env,
    logger: ReturnType<typeof createLogger>,
  ): DynamicModule {
    return {
      module: AuthModule,
      controllers: [AuthController, JwksController],
      providers: [
        {
          provide: DATABASE,
          useValue: createPrismaClient({ connectionString: env.DATABASE_URL }),
        },
        PasswordService,
        AuthService,
        { provide: SESSION_DB, useExisting: DATABASE },
        { provide: SESSION_ENV, useValue: env },
        { provide: SESSION_LOGGER, useValue: logger },
        {
          provide: DUMMY_HASH,
          inject: [PasswordService],
          useFactory: (passwords: PasswordService) =>
            passwords.hash('dummy login password'),
        },
        SessionService,
        DatabaseCleanup,
      ],
    };
  }
}

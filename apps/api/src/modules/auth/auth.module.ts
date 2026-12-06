import {
  Body,
  Controller,
  Inject,
  Module,
  Post,
  type DynamicModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  RegisterRequestSchema,
  type RegisterRequest,
  type User,
} from '@veylance/contracts';
import { createPrismaClient, Prisma, type PrismaClient } from '@veylance/db';
import { inspect } from 'node:util';
import type { Env } from '../../config/env.js';
import { PasswordService } from './password.service.js';

const DATABASE = Symbol('DATABASE');

class RegisterDto implements RegisterRequest {
  static readonly schema = RegisterRequestSchema;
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

@Controller('auth')
class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('register')
  register(@Body() input: RegisterDto): Promise<User> {
    return this.auth.register(input);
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
  static configure(env: Env): DynamicModule {
    return {
      module: AuthModule,
      controllers: [AuthController],
      providers: [
        {
          provide: DATABASE,
          useValue: createPrismaClient({ connectionString: env.DATABASE_URL }),
        },
        PasswordService,
        AuthService,
        DatabaseCleanup,
      ],
    };
  }
}

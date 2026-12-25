import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';
import type { Env } from '../config/env.js';

export class SocketAdapter extends IoAdapter {
  constructor(
    app: ConstructorParameters<typeof IoAdapter>[0],
    private readonly env: Env,
  ) {
    super(app);
  }

  override createIOServer(
    port: number,
    options?: Partial<ServerOptions>,
  ): Server {
    const serverOptions: Partial<ServerOptions> = {
      ...options,
      transports: ['websocket'],
      cors: { origin: this.env.CORS_ORIGINS, credentials: false },
      allowRequest: (request, callback) => {
        const origin = request.headers.origin;
        callback(null, !origin || this.env.CORS_ORIGINS.includes(origin));
      },
    };
    return super.createIOServer(port, serverOptions) as Server;
  }
}

import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { createProcessErrorHandlers } from './processHandlers.js';
import { startupSummaryLines } from './services/startupReport.js';
import { APP_VERSION } from './version.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const app = await buildApp({ config });

  const processHandlers = createProcessErrorHandlers(app.log, (code) => process.exit(code));
  process.on('unhandledRejection', processHandlers.onUnhandledRejection);
  process.on('uncaughtException', processHandlers.onUncaughtException);

  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info({ signal }, 'Shutting down Home Lobby server');
    await app.close();
    process.exit(0);
  };

  const handleSignal = (signal: string): void => {
    void shutdown(signal).catch((err: unknown) => {
      console.error('Shutdown error:', err);
      process.exit(1);
    });
  };

  process.on('SIGINT', () => {
    handleSignal('SIGINT');
  });
  process.on('SIGTERM', () => {
    handleSignal('SIGTERM');
  });

  await app.listen({ port: config.port, host: config.host });

  const startup = { component: 'startup' };
  app.log.info(startup, `Home Lobby ${APP_VERSION} listening on ${config.host}:${config.port}`);
  app.log.info(startup, `Public address: ${config.appOrigin}`);
  for (const line of startupSummaryLines(app.startupReport)) {
    app.log[line.level](startup, line.message);
  }
}

main().catch((err: unknown) => {
  if (err instanceof ConfigError) {
    console.error(err.message);
  } else {
    console.error('Fatal startup error:', err);
  }
  process.exit(1);
});

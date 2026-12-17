import { buildApp } from './app.js';

async function main(): Promise<void> {
  const ctx = await buildApp({
    logger: true,
    startSweeper: true,
  });

  const shutdown = async (signal: string) => {
    ctx.app.log.info({ signal }, 'Shutting down Questar API');
    await ctx.close();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await ctx.app.listen({
    port: ctx.config.port,
    host: ctx.config.host,
  });
}

main().catch((err) => {
  console.error('Failed to start Questar API:', err);
  process.exit(1);
});

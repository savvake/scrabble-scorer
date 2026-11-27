import 'dotenv/config';
import path from 'path';
import {attachSpaFallback, createServerApp} from './src/server/app.ts';

async function main() {
  const port = Number(process.env.PORT ?? 3000);
  const isProd = process.env.NODE_ENV === 'production';

  const {app, httpServer} = createServerApp();

  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    attachSpaFallback(app, distDir);
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(
      JSON.stringify({event: 'server_started', port, mode: isProd ? 'production' : 'development'}),
    );
  });
}

main().catch((err) => {
  console.error(
    JSON.stringify({event: 'server_fatal', error: err instanceof Error ? err.message : 'unknown'}),
  );
  process.exit(1);
});

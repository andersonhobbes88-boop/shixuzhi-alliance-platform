import { createServer } from 'http';
import { parse } from 'url';
import next from 'next';
import { startKookGatewayWorker, stopKookGatewayWorker } from './lib/alliance/kook-worker';

const dev = process.env.COZE_PROJECT_ENV !== 'PROD';
const hostname = process.env.HOSTNAME || 'localhost';
const port = parseInt(process.env.PORT || '5000', 10);

// Create Next.js app
const app = next({ dev, hostname, port, webpack: true });
const handle = app.getRequestHandler();

app.prepare()
  .then(() => {
    const server = createServer(async (req, res) => {
      try {
        const parsedUrl = parse(req.url!, true);
        await handle(req, res, parsedUrl);
      } catch (err) {
        console.error('Error occurred handling', req.url, err);
        res.statusCode = 500;
        res.end('Internal server error');
      }
    });
    server.once('error', err => {
      console.error(err);
      process.exit(1);
    });
    const shutdown = async (signal: string) => {
      console.log(`> Received ${signal}, stopping KOOK worker`);
      await stopKookGatewayWorker();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5_000).unref();
    };
    process.once('SIGTERM', () => void shutdown('SIGTERM'));
    process.once('SIGINT', () => void shutdown('SIGINT'));
    server.listen(port, () => {
      console.log(
        `> Server listening at http://${hostname}:${port} as ${
          dev ? 'development' : process.env.COZE_PROJECT_ENV
        }`,
      );
      // KOOK is intentionally opt-in. A missing token leaves the web server
      // healthy and exposes a safe diagnostic through /api/kook/bot-status.
      if (/^(1|true|yes|on)$/i.test(String(process.env.KOOK_BOT_ENABLED || ''))) {
        const started = startKookGatewayWorker();
        console.log(`> KOOK gateway worker ${started ? 'started' : 'not started'}`);
      }
    });
  })
  .catch(err => {
    // 若生产运行时 .next 产物缺失或 prepare 失败，留下明确错误，避免被平台无信息 terminate
    console.error('Next.js app.prepare() failed:', err);
    process.exit(1);
  });


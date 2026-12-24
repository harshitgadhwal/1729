import { createApp } from './app.js';
import { load } from './db.js';
import { aiStatus } from './ai.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

load();
const app = createApp();

const server = app.listen(PORT, HOST, () => {
  const ai = aiStatus();
  console.log(`[infinishelf] listening on http://${HOST}:${PORT}`);
  console.log(`[infinishelf] AI engine: ${ai.engine}${ai.model ? ` (${ai.model})` : ''}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

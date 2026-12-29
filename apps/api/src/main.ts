import { createApp } from './app.js';
import { loadConfig } from './lib/config.js';

const config = loadConfig();
const app = await createApp(config);
await app.listen(config.port, '0.0.0.0');
console.log(JSON.stringify({ level: 'info', event: 'started', port: config.port }));

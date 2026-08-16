import { startServer } from './server.js';
import { startBot } from './bot.js';

console.log('Starting Nakiri-BiliBot...');
startServer();
startBot().catch(error => {
    console.error('Unable to start Bilibili monitor:', error);
    process.exitCode = 1;
});

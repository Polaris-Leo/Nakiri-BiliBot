import { startServer } from './server.js';
import { startBot } from './bot.js';
import { qqGateway } from './qq-gateway.js';
import { logSystemEvent } from './logger.js';

console.log('Starting Nakiri-BiliBot...');
logSystemEvent('system_restart', { message: 'Nakiri-BiliBot 服务已启动' });
startServer();
qqGateway.start().catch(error => {
    console.error('Unable to connect QQ Gateway:', error.message);
});
startBot().catch(error => {
    console.error('Unable to start Bilibili monitor:', error);
    process.exitCode = 1;
});

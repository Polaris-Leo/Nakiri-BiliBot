import express from 'express';
import bodyParser from 'body-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, publicConfig } from './config.js';
import * as biliApi from './bili-api.js';
import { getCookieHeader, publicCookieStatus } from './cookie-store.js';
import * as logger from './logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(bodyParser.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '../public')));

app.get('/api/config', async (req, res) => {
    res.json({ ...publicConfig(), bilibili: await publicCookieStatus() });
});

app.put('/api/config', (req, res) => {
    try {
        res.json({ success: true, config: config.update(req.body) });
    } catch (error) {
        res.status(400).json({ success: false, message: error.message });
    }
});

app.get('/api/logs', async (req, res) => {
    try {
        res.json(await logger.getLogs(200));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/auth/status', async (req, res) => {
    const status = await publicCookieStatus();
    if (!status.configured) return res.json({ ...status, valid: false, user: null });

    try {
        const info = await biliApi.getSelfInfo(await getCookieHeader());
        res.json({
            ...status,
            valid: info?.code === 0,
            user: info?.code === 0 ? { mid: info.data.mid, uname: info.data.uname, face: info.data.face } : null
        });
    } catch (error) {
        res.json({ ...status, valid: false, user: null, message: error.message });
    }
});

app.get('/api/resolve-user', async (req, res) => {
    const info = await biliApi.getLiveStatus(req.query.mid);
    if (info) return res.json({ roomId: info.room_id, uname: info.uname, face: info.face });
    res.json({ roomId: await biliApi.getRoomIdByMid(req.query.mid) });
});

app.post('/api/users-status', async (req, res) => {
    const mids = Array.isArray(req.body?.mids) ? req.body.mids : [];
    res.json(mids.length ? await biliApi.getBatchLiveStatus(mids) : {});
});

export function startServer() {
    const { host, port } = config.data.server;
    return app.listen(port, host, () => {
        console.log(`Nakiri-BiliBot local console: http://${host}:${port}`);
    });
}

export { app };

import express from 'express';
import bodyParser from 'body-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, publicConfig } from './config.js';
import * as biliApi from './bili-api.js';
import { fetchBuvid, generateQRCode, getStatusMessage, pollQRCode, QR_CODE_STATUS } from './bilibili-auth.js';
import { getCookieHeader, publicCookieStatus, saveCookies } from './cookie-store.js';
import { qqGateway } from './qq-gateway.js';
import { sendDynamicManually } from './bot.js';
import * as logger from './logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(bodyParser.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '../public')));

app.get('/api/config', async (req, res) => {
    res.json({ ...publicConfig(), bilibili: await publicCookieStatus(), qqGateway: qqGateway.publicStatus() });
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

app.post('/api/dynamics/:id/manual-send', async (req, res) => {
    try {
        const result = await sendDynamicManually({
            dynamicId: req.params.id,
            mid: req.body?.mid,
            userName: req.body?.userName
        });
        res.json({ success: true, results: result.results });
    } catch (error) {
        res.status(error.statusCode || 502).json({ success: false, message: error.message });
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

app.get('/api/auth/qrcode', async (req, res) => {
    try {
        res.json({ success: true, data: await generateQRCode() });
    } catch (error) {
        res.status(502).json({ success: false, message: error.message });
    }
});

app.get('/api/auth/qrcode/poll', async (req, res) => {
    const key = String(req.query.qrcode_key || '');
    if (!key) return res.status(400).json({ success: false, message: '缺少 qrcode_key 参数' });

    try {
        const result = await pollQRCode(key);
        if (result.status.code === QR_CODE_STATUS.SUCCESS && result.cookies) {
            const buvid = await fetchBuvid(result.cookies);
            saveCookies({ ...result.cookies, ...(buvid || {}) });
        }
        res.json({
            success: true,
            data: result.status,
            message: getStatusMessage(result.status.code),
            authenticated: result.status.code === QR_CODE_STATUS.SUCCESS
        });
    } catch (error) {
        res.status(502).json({ success: false, message: error.message });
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

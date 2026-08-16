import express from 'express';
import bodyParser from 'body-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, publicConfig } from './config.js';
import * as biliApi from './bili-api.js';
import { fetchBuvid, generateQRCode, getStatusMessage, pollQRCode, QR_CODE_STATUS } from './bilibili-auth.js';
import { clearCookies, getCookieHeader, publicCookieStatus, saveCookieHeader, saveCookies } from './cookie-store.js';
import * as logger from './logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(bodyParser.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '../public')));

app.get('/api/config', (req, res) => {
    res.json({ ...publicConfig(), bilibili: publicCookieStatus() });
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
    const cookie = getCookieHeader();
    if (!cookie) return res.json({ ...publicCookieStatus(), valid: false });
    const info = await biliApi.getSelfInfo(cookie);
    res.json({
        ...publicCookieStatus(),
        valid: info?.code === 0,
        user: info?.code === 0 ? { mid: info.data.mid, uname: info.data.uname, face: info.data.face } : null
    });
});

app.post('/api/auth/cookie', async (req, res) => {
    try {
        saveCookieHeader(req.body?.cookie || '');
        const info = await biliApi.getSelfInfo(getCookieHeader());
        if (info?.code !== 0) {
            clearCookies();
            return res.status(400).json({ success: false, message: 'BiliCookie 无效或已过期' });
        }
        res.json({ success: true, status: { ...publicCookieStatus(), valid: true, user: info.data?.uname } });
    } catch (error) {
        res.status(400).json({ success: false, message: error.message });
    }
});

app.delete('/api/auth/cookie', (req, res) => {
    clearCookies();
    res.json({ success: true });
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
            saveCookies({ ...result.cookies, ...(buvid || {}) }, 'qrcode');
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

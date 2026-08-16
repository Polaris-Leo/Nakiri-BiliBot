import axios from 'axios';
import QRCode from 'qrcode';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const API = {
    generate: 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate',
    poll: 'https://passport.bilibili.com/x/passport-login/web/qrcode/poll',
    finger: 'https://api.bilibili.com/x/frontend/finger/spi'
};

export const QR_CODE_STATUS = {
    SUCCESS: 0,
    KEY_ERROR: 86038,
    NOT_SCANNED: 86101,
    SCANNED: 86090
};

export async function generateQRCode() {
    const response = await axios.get(API.generate, {
        headers: { 'User-Agent': USER_AGENT, Referer: 'https://www.bilibili.com' },
        timeout: 10000
    });
    if (response.data.code !== 0) throw new Error(response.data.message || 'Bilibili QR generation failed');

    const { url, qrcode_key } = response.data.data;
    return {
        url,
        qrcode_key,
        qrcode_image: await QRCode.toDataURL(url, { width: 300, margin: 2 }),
        expires_in: 180
    };
}

function parseSetCookies(values = []) {
    return values.reduce((cookies, value) => {
        const [pair] = value.split(';');
        const separator = pair.indexOf('=');
        if (separator > 0) cookies[pair.slice(0, separator).trim()] = pair.slice(separator + 1).trim();
        return cookies;
    }, {});
}

export async function pollQRCode(qrcodeKey) {
    const response = await axios.get(API.poll, {
        params: { qrcode_key: qrcodeKey },
        headers: { 'User-Agent': USER_AGENT, Referer: 'https://www.bilibili.com' },
        timeout: 10000
    });
    const status = response.data?.data || {};
    return {
        status,
        cookies: status.code === QR_CODE_STATUS.SUCCESS ? parseSetCookies(response.headers['set-cookie']) : null
    };
}

export async function fetchBuvid(cookies) {
    const cookie = Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ');
    try {
        const response = await axios.get(API.finger, {
            headers: { 'User-Agent': USER_AGENT, Referer: 'https://www.bilibili.com/', Cookie: cookie },
            timeout: 5000
        });
        if (response.data.code !== 0 || !response.data.data) return null;
        return { buvid3: response.data.data.b_3, buvid4: response.data.data.b_4 };
    } catch (error) {
        console.warn('Unable to fetch Bilibili buvid values:', error.message);
        return null;
    }
}

export function getStatusMessage(code) {
    return {
        [QR_CODE_STATUS.SUCCESS]: '登录成功',
        [QR_CODE_STATUS.KEY_ERROR]: '二维码已失效，请重新生成',
        [QR_CODE_STATUS.NOT_SCANNED]: '请使用哔哩哔哩 App 扫码',
        [QR_CODE_STATUS.SCANNED]: '已扫码，请在手机上确认'
    }[code] || '未知登录状态';
}

import { config } from './config.js';

const MANAGER_TIMEOUT_MS = 5000;

function getManagerUrl() {
    return String(config.data.biliCookie?.managerUrl || '').replace(/\/+$/, '');
}

async function loadManagerRecord() {
    const managerUrl = getManagerUrl();
    if (!managerUrl) throw new Error('未配置 BiliCookie 服务地址');

    const response = await fetch(`${managerUrl}/api/accounts/cookie`, {
        signal: AbortSignal.timeout(MANAGER_TIMEOUT_MS)
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.success || !result?.data?.cookies) {
        throw new Error(result?.message || 'BiliCookie 未返回可用账号');
    }

    return {
        cookies: result.data.cookies,
        managerUrl,
        accountHint: result.data.username || result.data.uid || null
    };
}

function getCookieString(cookies) {
    return Object.entries(cookies || {}).map(([name, value]) => `${name}=${value}`).join('; ');
}

export async function getCookieHeader() {
    const record = await loadManagerRecord();
    return getCookieString(record.cookies);
}

export async function publicCookieStatus() {
    const managerUrl = getManagerUrl();
    try {
        const record = await loadManagerRecord();
        return {
            configured: Boolean(record.cookies.SESSDATA && record.cookies.bili_jct),
            source: 'bili-cookie-manager',
            managerUrl,
            managerAvailable: true,
            accountHint: record.accountHint
        };
    } catch (error) {
        return {
            configured: false,
            source: 'bili-cookie-manager',
            managerUrl,
            managerAvailable: false,
            message: error.message
        };
    }
}

import fs from 'node:fs';
import path from 'node:path';
import { config, DATA_DIR } from './config.js';

const COOKIE_PATH = path.join(DATA_DIR, 'bili-cookie-fallback.json');
const MANAGER_TIMEOUT_MS = 5000;

function ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function getManagerUrl() {
    return String(config.data.biliCookie?.managerUrl || '').replace(/\/+$/, '');
}

function getCookieString(cookies) {
    return Object.entries(cookies || {}).map(([name, value]) => `${name}=${value}`).join('; ');
}

function loadFallbackRecord() {
    try {
        if (!fs.existsSync(COOKIE_PATH)) return null;
        const record = JSON.parse(fs.readFileSync(COOKIE_PATH, 'utf8'));
        return record?.cookies && typeof record.cookies === 'object' ? record : null;
    } catch (error) {
        console.error('Failed to read QR fallback cookie store:', error.message);
        return null;
    }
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
        source: 'bili-cookie-manager',
        managerUrl,
        accountHint: result.data.username || result.data.uid || null,
        managerAvailable: true,
        fallbackAvailable: Boolean(loadFallbackRecord())
    };
}

async function loadActiveRecord() {
    try {
        return await loadManagerRecord();
    } catch (error) {
        const fallback = loadFallbackRecord();
        if (fallback?.cookies?.SESSDATA && fallback?.cookies?.bili_jct) {
            return {
                ...fallback,
                source: 'qrcode-fallback',
                managerUrl: getManagerUrl(),
                managerAvailable: false,
                fallbackAvailable: true,
                managerError: error.message
            };
        }
        throw error;
    }
}

export function saveCookies(cookies, source = 'qrcode-fallback') {
    if (!cookies || typeof cookies !== 'object' || !cookies.SESSDATA || !cookies.bili_jct) {
        throw new Error('扫码返回的 BiliCookie 不完整');
    }
    ensureDataDir();
    const record = {
        cookies,
        source,
        updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(COOKIE_PATH, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 });
    return record;
}

export async function getCookieHeader() {
    const record = await loadActiveRecord();
    return getCookieString(record.cookies);
}

export async function publicCookieStatus() {
    const managerUrl = getManagerUrl();
    try {
        const record = await loadActiveRecord();
        return {
            configured: Boolean(record.cookies.SESSDATA && record.cookies.bili_jct),
            source: record.source,
            managerUrl,
            managerAvailable: record.managerAvailable,
            fallbackAvailable: record.fallbackAvailable,
            accountHint: record.accountHint || null,
            updatedAt: record.updatedAt || null,
            managerError: record.managerError || null
        };
    } catch (error) {
        return {
            configured: false,
            source: null,
            managerUrl,
            managerAvailable: false,
            fallbackAvailable: false,
            message: error.message
        };
    }
}

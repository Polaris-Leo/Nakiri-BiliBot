import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.js';

const COOKIE_PATH = path.join(DATA_DIR, 'bili-cookie.json');

function ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function parseCookieHeader(header) {
    if (typeof header !== 'string' || !header.trim()) return {};
    return header.split(';').reduce((cookies, item) => {
        const index = item.indexOf('=');
        if (index <= 0) return cookies;
        const name = item.slice(0, index).trim();
        const value = item.slice(index + 1).trim();
        if (name && value) cookies[name] = value;
        return cookies;
    }, {});
}

export function getCookieString(cookies) {
    return Object.entries(cookies || {}).map(([name, value]) => `${name}=${value}`).join('; ');
}

export function loadCookieRecord() {
    try {
        if (!fs.existsSync(COOKIE_PATH)) return null;
        const record = JSON.parse(fs.readFileSync(COOKIE_PATH, 'utf8'));
        return record?.cookies && typeof record.cookies === 'object' ? record : null;
    } catch (error) {
        console.error('Failed to read Bilibili cookie store:', error.message);
        return null;
    }
}

export function getCookieHeader() {
    return getCookieString(loadCookieRecord()?.cookies);
}

export function saveCookies(cookies, source) {
    if (!cookies || typeof cookies !== 'object' || !Object.keys(cookies).length) {
        throw new Error('BiliCookie is empty or invalid');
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

export function saveCookieHeader(header) {
    const cookies = parseCookieHeader(header);
    return saveCookies(cookies, 'manual');
}

export function clearCookies() {
    if (fs.existsSync(COOKIE_PATH)) fs.unlinkSync(COOKIE_PATH);
}

export function publicCookieStatus() {
    const record = loadCookieRecord();
    const cookies = record?.cookies || {};
    return {
        configured: Boolean(cookies.SESSDATA && cookies.bili_jct),
        source: record?.source || null,
        updatedAt: record?.updatedAt || null,
        accountHint: cookies.DedeUserID ? `${cookies.DedeUserID.slice(0, 3)}…` : null
    };
}

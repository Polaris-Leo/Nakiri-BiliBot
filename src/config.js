import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, '../data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

const DEFAULT_CONFIG = {
    server: {
        host: process.env.HOST || '127.0.0.1',
        port: Number(process.env.PORT || 3002)
    },
    qqBot: {
        appId: process.env.QQ_APP_ID || '',
        appSecret: process.env.QQ_APP_SECRET || '',
        apiBaseUrl: process.env.QQ_API_BASE_URL || 'https://api.bot.qq.com',
        targets: [],
        discoveredTargets: [],
        gatewayIntents: 1 << 25,
        requestTimeoutMs: 15000,
        retryMaxAttempts: 3,
        queueDelayMs: 750
    },
    biliCookie: {
        managerUrl: process.env.BILI_COOKIE_MANAGER_URL || 'http://127.0.0.1:3100'
    },
    users: []
};

function ensureDataDir() {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function mergeConfig(saved = {}) {
    return {
        ...DEFAULT_CONFIG,
        ...saved,
        server: { ...DEFAULT_CONFIG.server, ...saved.server },
        qqBot: { ...DEFAULT_CONFIG.qqBot, ...saved.qqBot },
        biliCookie: { ...DEFAULT_CONFIG.biliCookie, ...saved.biliCookie }
    };
}

function loadConfig() {
    ensureDataDir();
    if (!fs.existsSync(CONFIG_PATH)) {
        const initial = mergeConfig();
        saveConfig(initial);
        return initial;
    }

    try {
        const data = mergeConfig(JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')));
        data.qqBot.targets = data.qqBot.targets.map(normalizeTarget).filter(Boolean);
        const targetIds = new Set(data.qqBot.targets.map(target => target.targetId));
        data.users = data.users.map(user => normalizeUser(user, targetIds));
        return data;
    } catch (error) {
        console.error('Error reading config:', error.message);
        return mergeConfig();
    }
}

function saveConfig(data) {
    ensureDataDir();
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2), 'utf8');
}

export function normalizeTarget(target) {
    if (!target || typeof target !== 'object') return null;
    const scope = target.scope === 'private' ? 'c2c' : target.scope;
    const openid = String(target.openid || target.id || '').trim();
    if (!['group', 'c2c'].includes(scope) || !openid) return null;

    return {
        targetId: String(target.targetId || '').trim() || randomUUID(),
        scope,
        openid,
        enabled: target.enabled !== false,
        monitorLive: target.monitorLive !== false,
        monitorLiveStart: target.monitorLiveStart !== false,
        monitorLiveEnd: target.monitorLiveEnd !== false,
        monitorDynamic: target.monitorDynamic !== false,
        monitorHistory: target.monitorHistory,
        liveStartMsg: target.liveStartMsg || '',
        liveResumeMsg: target.liveResumeMsg || '',
        liveEndMsg: target.liveEndMsg || '',
        dynamicMsg: target.dynamicMsg || '',
        dynamicMsg_forward: target.dynamicMsg_forward || '',
        dynamicMsg_video: target.dynamicMsg_video || '',
        dynamicMsg_article: target.dynamicMsg_article || ''
    };
}

export function normalizeRoute(route, targetIds) {
    if (!route || typeof route !== 'object') return null;
    const targetId = String(route.targetId || '').trim();
    if (!targetIds.has(targetId)) return null;

    return {
        targetId,
        enabled: route.enabled !== false,
        monitorLive: route.monitorLive !== false,
        monitorLiveStart: route.monitorLiveStart !== false,
        monitorLiveEnd: route.monitorLiveEnd !== false,
        monitorDynamic: route.monitorDynamic !== false,
        monitorHistory: route.monitorHistory === true,
        liveStartMsg: route.liveStartMsg || '',
        liveResumeMsg: route.liveResumeMsg || '',
        liveEndMsg: route.liveEndMsg || '',
        dynamicMsg: route.dynamicMsg || '',
        dynamicMsg_forward: route.dynamicMsg_forward || '',
        dynamicMsg_video: route.dynamicMsg_video || '',
        dynamicMsg_article: route.dynamicMsg_article || ''
    };
}

function normalizeUser(user, targetIds) {
    const normalized = { ...user };
    if (Array.isArray(user?.notificationRoutes)) {
        normalized.notificationRoutes = user.notificationRoutes.map(route => normalizeRoute(route, targetIds)).filter(Boolean);
        delete normalized.targets;
    } else if (Array.isArray(user?.targets)) {
        normalized.targets = user.targets.map(normalizeTarget).filter(Boolean);
    }
    return normalized;
}

export function publicConfig(data = config.data) {
    return {
        server: { ...data.server },
        qqBot: {
            appId: data.qqBot.appId,
            hasAppSecret: Boolean(data.qqBot.appSecret),
            apiBaseUrl: data.qqBot.apiBaseUrl,
            targets: data.qqBot.targets.map(target => ({ ...target })),
            discoveredTargets: (data.qqBot.discoveredTargets || []).map(target => ({ ...target })),
            gatewayIntents: data.qqBot.gatewayIntents,
            requestTimeoutMs: data.qqBot.requestTimeoutMs,
            retryMaxAttempts: data.qqBot.retryMaxAttempts,
            queueDelayMs: data.qqBot.queueDelayMs
        },
        biliCookie: {
            managerUrl: data.biliCookie.managerUrl
        },
        users: data.users
    };
}

export const config = {
    data: loadConfig(),
    save() {
        saveConfig(this.data);
    },
    update(input = {}) {
        const next = mergeConfig(this.data);
        if (input.qqBot && typeof input.qqBot === 'object') {
            const incoming = input.qqBot;
            next.qqBot.appId = String(incoming.appId ?? next.qqBot.appId).trim();
            if (typeof incoming.appSecret === 'string' && incoming.appSecret.trim()) {
                next.qqBot.appSecret = incoming.appSecret.trim();
            }
            next.qqBot.apiBaseUrl = String(incoming.apiBaseUrl ?? next.qqBot.apiBaseUrl).replace(/\/+$/, '');
            for (const key of ['requestTimeoutMs', 'retryMaxAttempts', 'queueDelayMs']) {
                if (incoming[key] !== undefined && Number.isFinite(Number(incoming[key])) && Number(incoming[key]) > 0) {
                    next.qqBot[key] = Number(incoming[key]);
                }
            }
            if (Array.isArray(incoming.targets)) {
                next.qqBot.targets = incoming.targets.map(normalizeTarget).filter(Boolean);
            }
        }
        if (input.biliCookie && typeof input.biliCookie === 'object') {
            const managerUrl = String(input.biliCookie.managerUrl ?? next.biliCookie.managerUrl).trim().replace(/\/+$/, '');
            if (!/^https?:\/\//i.test(managerUrl)) throw new Error('BiliCookie 服务地址必须以 http:// 或 https:// 开头');
            next.biliCookie.managerUrl = managerUrl;
        }
        if (Array.isArray(input.users)) {
            next.users = input.users.map(user => normalizeUser(user, new Set(next.qqBot.targets.map(target => target.targetId))));
        }
        const targetIds = new Set(next.qqBot.targets.map(target => target.targetId));
        next.users = next.users.map(user => normalizeUser(user, targetIds));
        this.data = next;
        this.save();
        return publicConfig(next);
    },
    rememberDiscoveredTarget({ scope, openid, eventType }) {
        if (!['group', 'c2c'].includes(scope) || !String(openid || '').trim()) return;
        this.data.qqBot.discoveredTargets ||= [];
        const normalizedOpenid = String(openid).trim();
        const index = this.data.qqBot.discoveredTargets.findIndex(target => target.scope === scope && target.openid === normalizedOpenid);
        const next = { scope, openid: normalizedOpenid, eventType, lastSeenAt: new Date().toISOString() };
        if (index >= 0) this.data.qqBot.discoveredTargets[index] = { ...this.data.qqBot.discoveredTargets[index], ...next };
        else this.data.qqBot.discoveredTargets.unshift(next);
        this.data.qqBot.discoveredTargets = this.data.qqBot.discoveredTargets.slice(0, 50);
        this.save();
    },
    reload() {
        this.data = loadConfig();
    }
};

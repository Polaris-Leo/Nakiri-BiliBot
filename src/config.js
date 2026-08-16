import fs from 'node:fs';
import path from 'node:path';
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
        requestTimeoutMs: 15000,
        retryMaxAttempts: 3,
        queueDelayMs: 750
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
        qqBot: { ...DEFAULT_CONFIG.qqBot, ...saved.qqBot }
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
        return mergeConfig(JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')));
    } catch (error) {
        console.error('Error reading config:', error.message);
        return mergeConfig();
    }
}

function saveConfig(data) {
    ensureDataDir();
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2), 'utf8');
}

function normalizeTarget(target) {
    if (!target || typeof target !== 'object') return null;
    const scope = target.scope === 'private' ? 'c2c' : target.scope;
    const openid = String(target.openid || target.id || '').trim();
    if (!['group', 'c2c'].includes(scope) || !openid) return null;

    return {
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

export function publicConfig(data = config.data) {
    return {
        server: { ...data.server },
        qqBot: {
            appId: data.qqBot.appId,
            hasAppSecret: Boolean(data.qqBot.appSecret),
            apiBaseUrl: data.qqBot.apiBaseUrl,
            targets: data.qqBot.targets.map(target => ({ ...target })),
            requestTimeoutMs: data.qqBot.requestTimeoutMs,
            retryMaxAttempts: data.qqBot.retryMaxAttempts,
            queueDelayMs: data.qqBot.queueDelayMs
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
        if (Array.isArray(input.users)) next.users = input.users;
        this.data = next;
        this.save();
        return publicConfig(next);
    },
    reload() {
        this.data = loadConfig();
    }
};

import axios from 'axios';
import { config } from './config.js';

const TOKEN_REFRESH_SAFETY_MS = 60_000;
const IMAGE_FILE_TYPE = 1;

export class QQBotError extends Error {
    constructor(message, { status, code, traceId, retryAfter, retryable = false } = {}) {
        super(message);
        this.name = 'QQBotError';
        this.status = status;
        this.code = code;
        this.traceId = traceId;
        this.retryAfter = retryAfter;
        this.retryable = retryable;
    }
}

export function normalizeTarget(target) {
    const scope = target?.scope === 'private' ? 'c2c' : target?.scope;
    const openid = String(target?.openid || target?.id || '').trim();
    if (!['group', 'c2c'].includes(scope) || !openid) {
        throw new QQBotError('Official QQ Bot target requires a group or user OpenID');
    }
    return { scope, openid };
}

export function stripLegacyCQ(value = '') {
    return String(value)
        .replace(/\[CQ:image,[^\]]*\]/gi, '')
        .replace(/\[CQ:at,[^\]]*\]/gi, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function endpointFor(target, resource = 'messages') {
    const { scope, openid } = normalizeTarget(target);
    return scope === 'group'
        ? `/v2/groups/${encodeURIComponent(openid)}/${resource}`
        : `/v2/users/${encodeURIComponent(openid)}/${resource}`;
}

function getError(responseOrError) {
    const response = responseOrError?.response || responseOrError;
    const body = response?.data || {};
    const status = response?.status;
    const code = body.code || body.err_code;
    const traceId = response?.headers?.['x-tps-trace-id'] || body.trace_id;
    const retryAfter = response?.headers?.['retry-after'];
    const retryable = status === 429 || status >= 500 || [40054006, 50055002].includes(Number(code));
    const message = body.message || body.err_msg || responseOrError?.message || 'Official QQ Bot request failed';
    return new QQBotError(message, { status, code, traceId, retryAfter, retryable });
}

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export class QQBotClient {
    constructor({ http = axios, getSettings = () => config.data.qqBot, now = () => Date.now() } = {}) {
        this.http = http;
        this.getSettings = getSettings;
        this.now = now;
        this.token = null;
        this.tokenExpiresAt = 0;
        this.refreshingToken = null;
        this.queue = Promise.resolve();
    }

    invalidateToken() {
        this.token = null;
        this.tokenExpiresAt = 0;
    }

    async getAccessToken() {
        if (this.token && this.now() < this.tokenExpiresAt - TOKEN_REFRESH_SAFETY_MS) return this.token;
        if (this.refreshingToken) return this.refreshingToken;

        this.refreshingToken = this.refreshAccessToken().finally(() => {
            this.refreshingToken = null;
        });
        return this.refreshingToken;
    }

    async refreshAccessToken() {
        const settings = this.getSettings();
        if (!settings.appId || !settings.appSecret) {
            throw new QQBotError('QQ App ID and App Secret must be configured before sending notifications');
        }

        try {
            const response = await this.http.post(`${settings.apiBaseUrl.replace(/\/+$/, '')}/app/getAppAccessToken`, {
                appId: settings.appId,
                clientSecret: settings.appSecret
            }, { timeout: settings.requestTimeoutMs });
            const { access_token: token, expires_in: expiresIn } = response.data || {};
            if (!token || !Number(expiresIn)) throw new QQBotError('Official QQ Bot token response is invalid');
            this.token = token;
            this.tokenExpiresAt = this.now() + Number(expiresIn) * 1000;
            return token;
        } catch (error) {
            if (error instanceof QQBotError) throw error;
            throw getError(error);
        }
    }

    async request(method, path, data, { retryAuth = true } = {}) {
        const settings = this.getSettings();
        const token = await this.getAccessToken();
        try {
            return await this.http.request({
                method,
                url: `${settings.apiBaseUrl.replace(/\/+$/, '')}${path}`,
                data,
                timeout: settings.requestTimeoutMs,
                headers: {
                    Authorization: `QQBot ${token}`,
                    'Content-Type': 'application/json; charset=utf-8'
                }
            });
        } catch (error) {
            const normalized = getError(error);
            if (retryAuth && normalized.status === 401) {
                this.invalidateToken();
                return this.request(method, path, data, { retryAuth: false });
            }
            throw normalized;
        }
    }

    enqueue(task) {
        const settings = this.getSettings();
        const execute = async () => {
            const result = await task();
            if (settings.queueDelayMs > 0) await wait(settings.queueDelayMs);
            return result;
        };
        const queued = this.queue.then(execute, execute);
        this.queue = queued.catch(() => undefined);
        return queued;
    }

    async sendText(target, text) {
        const content = stripLegacyCQ(text);
        if (!content) return null;
        const response = await this.request('POST', endpointFor(target), { content, msg_type: 0 });
        return response.data;
    }

    async uploadImage(target, image) {
        if (!image?.data && !image?.url) return null;
        const payload = {
            file_type: IMAGE_FILE_TYPE,
            srv_send_msg: false
        };
        if (image.url) payload.url = image.url;
        else if (Buffer.isBuffer(image.data)) payload.file_data = image.data.toString('base64');
        else if (ArrayBuffer.isView(image.data)) payload.file_data = Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength).toString('base64');
        else if (image.data instanceof ArrayBuffer) payload.file_data = Buffer.from(image.data).toString('base64');
        else payload.file_data = String(image.data);

        const response = await this.request('POST', endpointFor(target, 'files'), payload);
        const fileInfo = response.data?.file_info || response.data?.data?.file_info;
        if (!fileInfo) throw new QQBotError('Official QQ Bot media upload did not return file_info');
        return fileInfo;
    }

    async sendImage(target, image) {
        const fileInfo = await this.uploadImage(target, image);
        if (!fileInfo) return null;
        const response = await this.request('POST', endpointFor(target), {
            msg_type: 7,
            media: { file_info: fileInfo }
        });
        return response.data;
    }

    async sendMessage(target, { text = '', image } = {}) {
        const settings = this.getSettings();
        const maxAttempts = Math.max(1, Number(settings.retryMaxAttempts) || 1);
        return this.enqueue(async () => {
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                try {
                    const textResult = await this.sendText(target, text);
                    if (textResult && image && settings.queueDelayMs > 0) await wait(settings.queueDelayMs);
                    const imageResult = await this.sendImage(target, image);
                    return { textResult, imageResult };
                } catch (error) {
                    const normalized = error instanceof QQBotError ? error : getError(error);
                    if (!normalized.retryable || attempt === maxAttempts) throw normalized;
                    const retryAfterSeconds = Number(normalized.retryAfter || 0);
                    const delay = retryAfterSeconds > 0
                        ? retryAfterSeconds * 1000
                        : Math.min(10_000, 500 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250);
                    console.warn(`[QQBot] delivery attempt ${attempt} failed${normalized.traceId ? ` trace=${normalized.traceId}` : ''}; retrying in ${delay}ms`);
                    await wait(delay);
                }
            }
        });
    }
}

export const qqBot = new QQBotClient();

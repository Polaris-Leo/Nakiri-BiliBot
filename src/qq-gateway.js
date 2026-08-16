import WebSocket from 'ws';
import { config } from './config.js';
import { qqBot } from './qqbot.js';

const GROUP_AND_C2C_EVENT = 1 << 25;
const RECONNECT_DELAY_MS = 5000;

class QQGatewayClient {
    constructor() {
        this.socket = null;
        this.heartbeatTimer = null;
        this.reconnectTimer = null;
        this.sequence = null;
        this.started = false;
        this.status = { state: 'stopped', lastError: null, connectedAt: null };
    }

    async start() {
        if (this.started) return;
        this.started = true;
        await this.connect();
    }

    async connect() {
        const settings = config.data.qqBot;
        if (!settings.appId || !settings.appSecret) {
            this.setStatus('blocked', '请先配置 QQ Bot App ID 与 App Secret');
            return;
        }

        try {
            this.setStatus('connecting');
            const gatewayResponse = await qqBot.request('GET', '/gateway');
            const gatewayUrl = gatewayResponse.data?.url;
            if (!gatewayUrl) throw new Error('QQ 官方 API 未返回 Gateway 地址');

            const token = await qqBot.getAccessToken();
            this.socket = new WebSocket(gatewayUrl);
            this.socket.on('message', raw => this.handleMessage(raw, token));
            this.socket.on('error', error => this.setStatus('error', error.message));
            this.socket.on('close', (code, reason) => this.handleClose(code, reason));
        } catch (error) {
            this.setStatus('error', error.message);
            this.scheduleReconnect();
        }
    }

    handleMessage(raw, token) {
        let payload;
        try {
            payload = JSON.parse(raw.toString());
        } catch {
            return;
        }

        if (payload.s !== null && payload.s !== undefined) this.sequence = payload.s;
        if (payload.op === 10) {
            this.startHeartbeat(payload.d?.heartbeat_interval);
            this.identify(token);
            return;
        }
        if (payload.op === 0) this.handleDispatch(payload);
        if (payload.op === 9) {
            this.setStatus('error', 'QQ Gateway 鉴权失败，请检查机器人配置与事件订阅权限');
            this.socket?.close();
        }
    }

    identify(token) {
        const intents = Number(config.data.qqBot.gatewayIntents || GROUP_AND_C2C_EVENT);
        this.send({
            op: 2,
            d: {
                token: `QQBot ${token}`,
                intents,
                shard: [0, 1],
                properties: {}
            }
        });
        this.setStatus('identifying');
    }

    startHeartbeat(interval) {
        clearInterval(this.heartbeatTimer);
        const heartbeatInterval = Math.max(1000, Number(interval) || 40000);
        this.heartbeatTimer = setInterval(() => this.send({ op: 1, d: this.sequence }), heartbeatInterval);
        this.send({ op: 1, d: this.sequence });
    }

    handleDispatch({ t: eventType, d: event }) {
        if (eventType === 'READY') {
            this.setStatus('online');
            return;
        }
        if (eventType === 'GROUP_AT_MESSAGE_CREATE' && event?.group_openid) {
            config.rememberDiscoveredTarget({ scope: 'group', openid: event.group_openid, eventType });
        }
        if (eventType === 'C2C_MESSAGE_CREATE' && event?.author?.user_openid) {
            config.rememberDiscoveredTarget({ scope: 'c2c', openid: event.author.user_openid, eventType });
        }
    }

    send(payload) {
        if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(payload));
    }

    handleClose(code, reason) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
        this.socket = null;
        if (!this.started) return;
        this.setStatus('reconnecting', `Gateway 已断开（${code}${reason ? ` · ${reason.toString()}` : ''}）`);
        this.scheduleReconnect();
    }

    scheduleReconnect() {
        if (!this.started || this.reconnectTimer) return;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.connect();
        }, RECONNECT_DELAY_MS);
    }

    setStatus(state, lastError = null) {
        this.status = {
            state,
            lastError,
            connectedAt: state === 'online' ? new Date().toISOString() : this.status.connectedAt
        };
    }

    publicStatus() {
        return { ...this.status, intents: config.data.qqBot.gatewayIntents || GROUP_AND_C2C_EVENT };
    }
}

export const qqGateway = new QQGatewayClient();

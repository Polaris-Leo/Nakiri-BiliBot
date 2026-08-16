import test from 'node:test';
import assert from 'node:assert/strict';
import { QQBotClient, normalizeTarget, stripLegacyCQ } from '../src/qqbot.js';

test('normalizes official QQ Bot targets and removes legacy CQ fragments', () => {
    assert.deepEqual(normalizeTarget({ scope: 'private', id: 'user-openid' }), { scope: 'c2c', openid: 'user-openid' });
    assert.equal(stripLegacyCQ('hello\n[CQ:image,file=x]\n[CQ:at,qq=all]'), 'hello');
    assert.throws(() => normalizeTarget({ scope: 'group' }), /OpenID/);
});

test('caches the official access token and uses the C2C route', async () => {
    const calls = [];
    const http = {
        async post(url, data) {
            calls.push({ kind: 'token', url, data });
            return { data: { access_token: 'token-1', expires_in: 7200 } };
        },
        async request(options) {
            calls.push({ kind: 'request', options });
            return { data: { id: 'message-1' } };
        }
    };
    const client = new QQBotClient({
        http,
        getSettings: () => ({ appId: 'app', appSecret: 'secret', apiBaseUrl: 'https://api.bot.qq.com', requestTimeoutMs: 1000, queueDelayMs: 0, retryMaxAttempts: 1 })
    });

    await client.sendMessage({ scope: 'c2c', openid: 'abc' }, { text: 'first' });
    await client.sendMessage({ scope: 'c2c', openid: 'abc' }, { text: 'second' });

    assert.equal(calls.filter(call => call.kind === 'token').length, 1);
    const requests = calls.filter(call => call.kind === 'request');
    assert.equal(requests.length, 2);
    assert.equal(requests[0].options.url, 'https://api.bot.qq.com/v2/users/abc/messages');
    assert.equal(requests[0].options.headers.Authorization, 'QQBot token-1');
});

test('uploads image data then posts an official group media message', async () => {
    const requests = [];
    const http = {
        async post() { return { data: { access_token: 'token-1', expires_in: 7200 } }; },
        async request(options) {
            requests.push(options);
            if (options.url.endsWith('/files')) return { data: { file_info: 'file-info' } };
            return { data: { id: 'message-1' } };
        }
    };
    const client = new QQBotClient({
        http,
        getSettings: () => ({ appId: 'app', appSecret: 'secret', apiBaseUrl: 'https://api.bot.qq.com', requestTimeoutMs: 1000, queueDelayMs: 0, retryMaxAttempts: 1 })
    });

    await client.sendMessage({ scope: 'group', openid: 'group-openid' }, { text: '', image: { data: Buffer.from('image') } });
    assert.equal(requests[0].url, 'https://api.bot.qq.com/v2/groups/group-openid/files');
    assert.equal(requests[0].data.file_data, Buffer.from('image').toString('base64'));
    assert.deepEqual(requests[1].data, { msg_type: 7, media: { file_info: 'file-info' } });
});

test('base64-encodes Puppeteer Uint8Array screenshots before upload', async () => {
    const requests = [];
    const http = {
        async post() { return { data: { access_token: 'token-1', expires_in: 7200 } }; },
        async request(options) {
            requests.push(options);
            return { data: { file_info: 'file-info' } };
        }
    };
    const client = new QQBotClient({
        http,
        getSettings: () => ({ appId: 'app', appSecret: 'secret', apiBaseUrl: 'https://api.bot.qq.com', requestTimeoutMs: 1000, queueDelayMs: 0, retryMaxAttempts: 1 })
    });
    const screenshot = new Uint8Array([255, 216, 255, 224]);

    await client.uploadImage({ scope: 'c2c', openid: 'user-openid' }, { data: screenshot });
    assert.equal(requests[0].data.file_data, Buffer.from(screenshot).toString('base64'));
});

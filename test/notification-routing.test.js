import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRoute, normalizeTarget } from '../src/config.js';

test('keeps a stable notification target identity', () => {
    const target = normalizeTarget({ targetId: 'recipient-1', scope: 'group', openid: 'group-openid' });
    assert.equal(target.targetId, 'recipient-1');
    assert.equal(target.scope, 'group');
    assert.equal(target.openid, 'group-openid');
});

test('only accepts routes that point to configured notification targets', () => {
    const targetIds = new Set(['recipient-1']);
    const route = normalizeRoute({ targetId: 'recipient-1', monitorLiveStart: true, monitorDynamic: false, dynamicMsg: '动态：{link}' }, targetIds);

    assert.deepEqual(route, {
        targetId: 'recipient-1',
        enabled: true,
        monitorLive: true,
        monitorLiveStart: true,
        monitorLiveEnd: true,
        monitorDynamic: false,
        monitorHistory: false,
        liveStartMsg: '',
        liveResumeMsg: '',
        liveEndMsg: '',
        dynamicMsg: '动态：{link}',
        dynamicMsg_forward: '',
        dynamicMsg_video: '',
        dynamicMsg_article: ''
    });
    assert.equal(normalizeRoute({ targetId: 'removed-target' }, targetIds), null);
});

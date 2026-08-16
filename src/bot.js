import { config } from './config.js';
import * as biliApi from './bili-api.js';
import * as logger from './logger.js';
import { getCookieHeader } from './cookie-store.js';
import { generateDynamicCard } from './image-generator.js';
import { qqBot } from './qqbot.js';

const POLL_INTERVAL = 30 * 1000;
let isFirstRun = true;

function formatMessage(template, variables) {
    if (!template) return null;
    return template.replace(/\{(\w+)\}/g, (match, key) => variables[key] ?? match);
}

function targetFromLegacy(value, scope) {
    if (typeof value === 'object' && value) {
        return { ...value, scope: value.scope || scope, openid: value.openid || value.id };
    }
    return { scope, openid: String(value) };
}

function getTargets(user) {
    if (Array.isArray(user.notificationRoutes)) {
        const recipients = new Map(config.data.qqBot.targets.map(target => [target.targetId, target]));
        return user.notificationRoutes
            .map(route => {
                const recipient = recipients.get(route?.targetId);
                return recipient
                    ? { ...recipient, ...route, scope: recipient.scope, openid: recipient.openid, enabled: recipient.enabled !== false && route.enabled !== false }
                    : null;
            })
            .filter(target => target?.enabled !== false);
    }
    if (Array.isArray(user.targets)) return user.targets.filter(target => target?.enabled !== false);
    const groups = (user.targetGroups || []).map(target => targetFromLegacy(target, 'group'));
    const c2c = (user.targetPrivate || []).map(target => targetFromLegacy(target, 'c2c'));
    const legacyTargets = [...groups, ...c2c];
    return legacyTargets.length ? legacyTargets : config.data.qqBot.targets;
}

function targetKey(target) {
    return `${target.scope}:${target.openid || target.id}`;
}

function messageFor(target, field, defaultMessage, variables) {
    const template = target[field] || (field.startsWith('dynamic') ? target.dynamicMsg : '');
    return template ? formatMessage(template, variables) : defaultMessage;
}

async function deliver(user, kind, defaultMessage, variables, image, { history = false, deliveredTargets = null, prefix = '' } = {}) {
    const results = [];
    let eligible = 0;
    let failed = 0;

    for (const target of getTargets(user)) {
        if (!target?.openid && !target?.id) continue;
        if (target.enabled === false || target.monitorLive === false && kind.startsWith('live') || target.monitorDynamic === false && kind === 'dynamic') continue;
        if (kind === 'live_start' && target.monitorLiveStart === false) continue;
        if (kind === 'live_end' && target.monitorLiveEnd === false) continue;
        if (history && target.monitorHistory !== undefined ? !target.monitorHistory : history && !user.notifyMissed) continue;

        const key = targetKey(target);
        eligible++;
        if (deliveredTargets?.has(key)) {
            results.push(`${key}(AlreadySent)`);
            continue;
        }

        let field = '';
        if (kind === 'live_start') field = variables.msgType === 'resume' ? 'liveResumeMsg' : 'liveStartMsg';
        if (kind === 'live_end') field = 'liveEndMsg';
        if (kind === 'dynamic') field = variables.templateField || 'dynamicMsg';
        const text = `${prefix}${messageFor(target, field, defaultMessage, variables)}`;

        try {
            await qqBot.sendMessage(target, { text, image });
            deliveredTargets?.add(key);
            results.push(`${key}(OK)`);
        } catch (error) {
            failed++;
            const context = [
                error?.status && `status=${error.status}`,
                error?.code && `code=${error.code}`,
                error?.traceId && `trace=${error.traceId}`
            ].filter(Boolean).join(' ');
            console.error(`Failed to send ${kind} to ${key}: ${error.message}${context ? ` (${context})` : ''}`);
            results.push(`${key}(Fail)`);
        }
    }
    return { results, eligible, failed };
}

async function checkLiveStatus(user) {
    if (!user.monitorLive || !user.mid) return;
    const liveInfo = await biliApi.getLiveStatus(user.mid);
    if (!liveInfo) return;

    const now = Date.now();
    const isNowLive = liveInfo.live_status === 1;
    if (isFirstRun && user.isLive && !isNowLive) {
        user.isLive = false;
        user.offlineSince = 0;
        user.lastLiveEnd = now;
        config.save();
    }

    if (isNowLive) {
        if (user.isLive && liveInfo.live_time && !user.offlineSince) {
            const apiLiveStart = liveInfo.live_time * 1000;
            if (apiLiveStart > (user.lastLiveStart || 0) + 2 * 60 * 1000) {
                console.log(`Detected stale live session for ${liveInfo.uname}; resetting status.`);
                user.isLive = false;
                user.lastLiveEnd = apiLiveStart - 1000;
            }
        }

        if (user.isLive) {
            if (user.offlineSince) user.offlineSince = 0;
            return;
        }

        const gap = now - (user.lastLiveEnd || 0);
        const msgType = user.lastLiveEnd && gap <= 15 * 60 * 1000 ? 'resume' : 'start';
        user.isLive = true;
        user.lastLiveStart = liveInfo.live_time ? liveInfo.live_time * 1000 : now;
        user.offlineSince = 0;

        if (user.notifyLiveStart !== false) {
            const elapsed = Date.now() - user.lastLiveStart;
            if (msgType === 'resume' || elapsed <= 10 * 60 * 1000) {
                const variables = {
                    name: liveInfo.uname,
                    title: liveInfo.title,
                    room_id: liveInfo.room_id,
                    link: `https://live.bilibili.com/${liveInfo.room_id}`,
                    cover: '',
                    msgType
                };
                const defaultMessage = msgType === 'resume'
                    ? `${liveInfo.uname} 已重新开播！【${liveInfo.title}】\n${variables.link}`
                    : `${liveInfo.uname} 开播啦！\n『${liveInfo.title}』\n${variables.link}`;
                logger.logEvent('live_start', user, { title: liveInfo.title, roomId: liveInfo.room_id, msgType });
                const result = await deliver(user, 'live_start', defaultMessage, variables, liveInfo.cover_from_user ? { url: liveInfo.cover_from_user } : undefined);
                if (result.results.length) logger.logEvent('delivery_report', user, { msgType: 'live_start', results: result.results });
            }
        }
        config.save();
        return;
    }

    if (!user.isLive) {
        user.offlineSince = 0;
        return;
    }
    if (!user.offlineSince) {
        user.offlineSince = now;
        console.log(`${liveInfo.uname} detected offline; waiting three minutes for confirmation.`);
        return;
    }
    if (now - user.offlineSince < 3 * 60 * 1000) return;

    user.isLive = false;
    user.lastLiveEnd = user.offlineSince;
    user.offlineSince = 0;
    const duration = user.lastLiveStart ? user.lastLiveEnd - user.lastLiveStart : 0;
    const variables = { name: liveInfo.uname, duration: formatDuration(duration) };
    if (user.notifyLiveEnd !== false && Date.now() - user.lastLiveEnd <= 5 * 60 * 1000) {
        const defaultMessage = `${liveInfo.uname} 下播了。\n本次直播时长：${variables.duration}`;
        logger.logEvent('live_end', user, { duration: variables.duration });
        const result = await deliver(user, 'live_end', defaultMessage, variables);
        if (result.results.length) logger.logEvent('delivery_report', user, { msgType: 'live_end', results: result.results });
    }
    config.save();
}

async function checkDynamics(user) {
    if (!user.monitorDynamic) return;
    const dynamics = await biliApi.getSpaceDynamics(user.mid, await getCookieHeader());
    if (!dynamics || dynamics.code !== 0 || !Array.isArray(dynamics.data?.items)) return;

    const items = dynamics.data.items
        .filter(item => item.type !== 'DYNAMIC_TYPE_LIVE_RCMD')
        .sort((a, b) => BigInt(b.id_str) > BigInt(a.id_str) ? 1 : -1);
    if (!items.length) return;

    let isHistory = false;
    if (!user.lastDynamicId) {
        isHistory = true;
        user.lastDynamicId = items[1]?.id_str || '0';
    }

    user.dynamicDeliveryState ||= {};
    const pendingIds = new Set(Object.keys(user.dynamicDeliveryState));
    const lastKnownId = user.lastDynamicId;
    const candidates = items
        .filter(item => pendingIds.has(item.id_str) || BigInt(item.id_str) > BigInt(lastKnownId))
        .reverse();
    if (!candidates.length) return;

    let latestSeenId = lastKnownId;
    for (const item of candidates) {
        if (BigInt(item.id_str) > BigInt(latestSeenId)) latestSeenId = item.id_str;
        const state = user.dynamicDeliveryState[item.id_str] ||= { deliveredTargets: [], retryCount: 0, nextRetryAt: 0 };
        if (state.nextRetryAt > Date.now()) continue;

        const payload = await prepareDynamicPayload(item);
        const variables = payload.variables;
        const defaultMessage = buildDynamicMessage(item, user, payload);
        if (!defaultMessage) continue;
        const retryPrefix = state.retryCount ? '<补发>\n' : '';

        logger.logEvent('dynamic', user, { id: item.id_str, type: item.type, mid: user.mid, isRetry: state.retryCount > 0 });
        const deliveredTargets = new Set(state.deliveredTargets || []);
        const result = await deliver(user, 'dynamic', defaultMessage, variables, payload.image, {
            history: isHistory,
            deliveredTargets,
            prefix: retryPrefix
        });
        state.deliveredTargets = [...deliveredTargets];
        logger.logEvent('delivery_report', user, { relatedId: item.id_str, msgType: 'dynamic', results: result.results });

        if (!result.failed) {
            delete user.dynamicDeliveryState[item.id_str];
        } else if (state.retryCount >= 1) {
            delete user.dynamicDeliveryState[item.id_str];
            console.warn(`Dynamic ${item.id_str} failed after its single retry; automatic delivery stopped.`);
        } else {
            state.retryCount = 1;
            state.nextRetryAt = Date.now() + POLL_INTERVAL;
            console.warn(`Dynamic ${item.id_str} has ${result.failed} failed target(s); one retry scheduled.`);
        }
    }

    user.lastDynamicId = latestSeenId;
    config.save();
}

export async function sendDynamicManually({ dynamicId, mid, userName } = {}) {
    const id = String(dynamicId || '').trim();
    const user = config.data.users.find(candidate =>
        (mid && String(candidate.mid) === String(mid)) || (!mid && userName && candidate.uname === userName)
    );
    if (!id || !user) {
        const error = new Error('未找到对应的监控对象或动态');
        error.statusCode = 404;
        throw error;
    }

    user.manualDeliveryState ||= {};
    if (user.manualDeliveryState[id]) {
        const error = new Error('该动态已经手动发送过，不能重复发送');
        error.statusCode = 409;
        throw error;
    }

    user.manualDeliveryState[id] = { attemptedAt: Date.now(), status: 'sending' };
    config.save();
    logger.logEvent('manual_send', user, { id, mid: user.mid });

    try {
        const detail = await biliApi.getDynamicDetail(id, await getCookieHeader());
        const item = detail?.code === 0 ? detail.data?.item : null;
        if (!item) throw new Error('无法读取该动态详情');

        const payload = await prepareDynamicPayload(item);
        const defaultMessage = buildDynamicMessage(item, user, payload);
        if (!defaultMessage) throw new Error('该动态没有可发送的内容');

        const result = await deliver(user, 'dynamic', defaultMessage, payload.variables, payload.image, {
            prefix: '<手动发送>\n'
        });
        user.manualDeliveryState[id] = {
            attemptedAt: user.manualDeliveryState[id].attemptedAt,
            completedAt: Date.now(),
            status: result.failed ? 'failed' : 'sent',
            results: result.results
        };
        logger.logEvent('manual_delivery_report', user, { relatedId: id, msgType: 'dynamic', results: result.results });
        config.save();
        return result;
    } catch (error) {
        user.manualDeliveryState[id] = {
            attemptedAt: user.manualDeliveryState[id].attemptedAt,
            completedAt: Date.now(),
            status: 'failed',
            error: error.message
        };
        logger.logEvent('manual_delivery_report', user, { relatedId: id, msgType: 'dynamic', results: [], error: error.message });
        config.save();
        throw error;
    }
}

async function prepareDynamicPayload(item) {
    const author = item.modules.module_author.name;
    const dynamic = item.modules.module_dynamic;
    let imageUrl = '';
    let link = `https://t.bilibili.com/${item.id_str}`;
    let action = item.type === 'DYNAMIC_TYPE_FORWARD' ? '转发了动态' : '发新动态了';
    let templateField = 'dynamicMsg';

    if (dynamic.major?.opus?.pics) {
        imageUrl = dynamic.major.opus.pics[0]?.url || '';
        link = `https://www.bilibili.com/opus/${item.id_str}`;
    } else if (dynamic.major?.archive) {
        imageUrl = dynamic.major.archive.cover;
        link = `https://www.bilibili.com/video/${dynamic.major.archive.bvid}`;
        action = '投稿了新视频';
        templateField = 'dynamicMsg_video';
    } else if (dynamic.major?.draw?.items) {
        imageUrl = dynamic.major.draw.items[0]?.src || '';
    } else if (dynamic.major?.article) {
        imageUrl = dynamic.major.article.covers?.[0] || '';
        link = `https://www.bilibili.com/read/cv${dynamic.major.article.id}`;
        action = '发布了专栏';
        templateField = 'dynamicMsg_article';
    }
    if (item.type === 'DYNAMIC_TYPE_FORWARD') templateField = 'dynamicMsg_forward';

    let image;
    let usedImageFallback = false;
    try {
        image = { data: await generateDynamicCard(item), mimeType: 'image/jpeg' };
    } catch (error) {
        console.error(`Error generating dynamic card (author: ${author}):`, error.message);
        if (imageUrl) {
            image = { url: imageUrl, mimeType: 'image/jpeg' };
            usedImageFallback = true;
        }
    }

    return { variables: { name: author, link, image: '', action, templateField }, image, usedImageFallback };
}

function buildDynamicMessage(item, user, payload) {
    const field = payload.variables.templateField;
    const template = user[field] || user.dynamicMsg;
    return template
        ? formatMessage(template, payload.variables)
        : `${payload.variables.name} ${payload.variables.action}\n${payload.variables.link}`;
}

function formatDuration(ms) {
    const seconds = Math.floor(ms / 1000);
    return `${Math.floor(seconds / 3600)}小时${Math.floor(seconds % 3600 / 60)}分${seconds % 60}秒`;
}

export async function startBot() {
    console.log('Bilibili monitor started.');
    let isProcessing = false;
    const runChecks = async () => {
        if (isProcessing) return console.log('Skipping check cycle: previous cycle still running.');
        isProcessing = true;
        try {
            const status = [];
            for (const user of config.data.users) {
                try {
                    await checkLiveStatus(user);
                    await checkDynamics(user);
                    status.push(`${user.uname || user.mid}(${user.isLive ? 'Live' : 'Offline'})`);
                    await new Promise(resolve => setTimeout(resolve, 2000));
                } catch (error) {
                    console.error(`Error checking ${user.uname || user.mid}:`, error.message);
                    status.push(`${user.uname || user.mid}(Error)`);
                }
            }
            config.save();
            if (status.length) console.log(`Checked: ${status.join(', ')}`);
            isFirstRun = false;
        } finally {
            isProcessing = false;
        }
    };
    await runChecks();
    setInterval(runChecks, POLL_INTERVAL);
}

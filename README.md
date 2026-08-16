# Nakiri-BiliBot

监控指定 Bilibili 用户的动态与直播状态，并通过 **Official QQ Bot API** 向 QQ 群或 C2C 用户发送文字和图片通知。

> 本项目不使用 NapCat、OneBot 或 CQ 码。QQ 通知目标必须是 QQ Bot 平台提供的 **OpenID**，不能填写普通 QQ 号码。

## 功能

- Bilibili 直播开始、短暂断流后的恢复与下播通知
- Bilibili 动态、视频、专栏与转发动态监控
- Puppeteer 渲染动态卡片并作为 Official QQ Bot 图片发送；渲染失败时尝试使用原始封面链接
- 群 (`group`) 与 C2C (`c2c`) OpenID 目标
- 动态按目标记录已投递状态并以指数退避重试失败目标
- 两种 Bilibili 登录方式：本机网页扫码、手动 BiliCookie
- 默认仅绑定 `127.0.0.1` 的本地设置、登录和日志界面

## 前置条件

- Node.js 20 或更高版本
- 可用的 Bilibili 账号（用于需要登录态的动态接口）
- 已在 [QQ 开放平台](https://q.qq.com/) 创建、配置并获准使用消息能力的 QQ Bot 应用
- QQ Bot 的 App ID、App Secret，以及可接收通知的群/用户 OpenID

Official QQ Bot 权限、主动消息限制、用户关系与群设置都可能影响投递。请先使用测试群和测试用户完成验证。

## 安装与启动

```bash
npm install
npm start
```

打开 <http://127.0.0.1:3002>：

1. 在“设置”中填写 QQ App ID 和 App Secret。
2. 为通知目标填写 JSON，例如：

   ```json
   [
     { "scope": "group", "openid": "群 OpenID" },
     { "scope": "c2c", "openid": "用户 OpenID" }
   ]
   ```

3. 在首页生成 Bilibili 登录二维码并用 App 确认，或在设置页粘贴完整 BiliCookie。
4. 在“监控用户（高级 JSON）”中添加要监控的用户。例如：

   ```json
   [
     {
       "mid": "123456",
       "uname": "示例 UP 主",
       "monitorLive": true,
       "monitorDynamic": true,
       "notifyLiveStart": true,
       "notifyLiveEnd": true,
       "targets": [
         { "scope": "group", "openid": "群 OpenID" }
       ]
     }
   ]
   ```

未在用户对象内设置 `targets` 时，应用会使用 QQ Bot 的全局目标。旧配置中的 `targetGroups`/`targetPrivate` 可导入，但其中的 ID 必须先改成 OpenID。

## Bilibili 登录

### 本地扫码

首页会调用 Bilibili 二维码接口、显示二维码并轮询状态。登录成功后会保存 Bilibili 返回的 Cookie，并补充 `buvid3`/`buvid4`。Cookie 保存于被 Git 忽略的 `data/bili-cookie.json`。

### BiliCookie

在设置页粘贴形如 `SESSDATA=...; bili_jct=...; ...` 的完整 Cookie Header。服务会立即使用 Bilibili 导航接口验证它；验证失败不会保留该 Cookie。

请将 Cookie 与 QQ App Secret 视作密码：不要提交、截图或粘贴到公开问题中；泄露后立即在对应平台重置。

## Official QQ Bot 通知

应用会在内存中使用 App ID 与 App Secret 请求并刷新 App Access Token：

```text
POST https://api.bot.qq.com/app/getAppAccessToken
```

随后所有消息与文件 API 都使用：

```text
Authorization: QQBot <access-token>
```

文本通知分别发送到：

- C2C：`/v2/users/{user_openid}/messages`
- 群：`/v2/groups/{group_openid}/messages`

图片会先上传到相应目标的 `files` 端点，再引用返回的 `file_info` 发送媒体消息。发送失败时会记录官方错误信息和可用的 trace ID；认证错误会刷新 token 后重试一次，429/可重试服务端错误采用有界退避。

NapCat 模板中的 `[CQ:image,...]` 和 `[CQ:at,...]` 不会被发送到 Official QQ Bot。图片由结构化媒体上传取代；`@all` 需要平台明确支持后另行配置。

## 配置与数据

- `data/config.json`：本地 QQ Bot 配置、监控用户与投递状态
- `data/bili-cookie.json`：本地 BiliCookie
- `data/events.log`：最近 7 天的事件日志

以上文件均在 `.gitignore` 中。应用的 `GET /api/config` 不会返回 App Secret，`GET /api/auth/status` 不会返回 Cookie。

## 测试

```bash
npm test
```

测试使用假 HTTP 客户端，不会连接 QQ 或 Bilibili。真实投递前，请先配置测试 App、测试群 OpenID 和测试 C2C OpenID，分别验证文字与图片消息。

## 常见问题

- **`Official QQ Bot target requires ... OpenID`**：将 QQ 号码替换为开发者平台提供的群/用户 OpenID。
- **主动消息被拒绝**：确认机器人已获所需权限、目标关系允许主动消息，且未触及平台频率/每日限额。
- **机器人离线**：按 QQ 开放平台的当前应用能力要求配置在线/网关生命周期；部分消息能力要求机器人在线。
- **BiliCookie 无效**：在本机重新扫码或粘贴新的完整 Cookie。

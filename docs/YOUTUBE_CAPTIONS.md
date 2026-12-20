# YouTube 已显示字幕翻译

YouTube P0 支持用户已经打开并显示的 captions（字幕 cue）翻译。它不下载字幕文件、不读取未显示的未来 cue、不绕过登录权限，也不上传视频或音频。字幕翻译需要已配对的 TransStack Server，Local 个人版不能使用。

## 使用流程

1. 打开 YouTube 视频并手动开启字幕。
2. 打开扩展弹窗，点击「翻译已显示字幕」，确认预览的当前 cue 和字符数。
3. 扩展只在播放器可见时读取当前显示的字幕文本、视频时间、字幕开关状态和当前 showing 轨道语言。
4. 译文以叠加卡片显示在播放器字幕上方，可切换原文、双语或译文，并可复制、重译、停止、继续、重试或撤销叠加。
5. 点击「恢复原文」会移除扩展叠加和任务状态，保留 YouTube 自己的原字幕。

## 同步与队列

- 字幕文本来自 `.ytp-caption-window-container .ytp-caption-segment` 中当前可见的节点，时间来自 `video.currentTime`，开关状态来自 `.ytp-subtitles-button[aria-pressed]` 和可见 cue。
- 当前 showing 的 `video.textTracks` 提供轨道语言元数据；没有轨道元数据时，界面使用手动源语言或本地检测结果。
- cue 以文本、时间窗口、hash、目标语言和术语版本建立时间线；跳转回看同一 cue 时复用已有结果，内容变化时重新翻译。
- 监听 `seeking`、`seeked`、`play`、`pause`、`ratechange`、`timeupdate`、`loadedmetadata`、`fullscreenchange` 和窗口尺寸变化，更新字幕卡片位置和状态。
- 停止只暂停任务，未知结果不会自动重发；继续/重试需要用户显式点击。页面导航、关闭标签、撤销配对或后台重启会清理任务和叠加。

## 隐私边界

- 只有用户在弹窗点击翻译并确认后，扩展才读取当前显示的 cue。
- 不下载字幕文件，不读取未来 cue，不上传视频或音频，不读取私信、Cookie 或登录 token。
- 字幕文本只发送到已配对的 TransStack 服务器，再由服务器发送给管理员启用的模型供应商；扩展不保存字幕历史。
- 全屏时叠加宿主会移动到全屏播放器内，退出全屏后恢复；真实播放器的布局差异仍需实机抽查。

## 代码与验收

- 页面脚本：`extension/youtube-content.js`。
- 后台任务、任务类型和停止/恢复：`extension/background.js`。
- 字幕时间线、hash 和条目签名：`extension/v10.js`、`tests/v10-core.test.ts`。
- 三浏览器 fixture：`tests/extension/v10-youtube.html`、`tests/browser/extension_v10_acceptance.py`。

Chrome、Edge、Firefox 的 fixture 验收覆盖：仅发送当前显示 cue、轨道语言和字幕状态、暂停、变速、跳转复用、停止不自动恢复、全屏叠加、页面条目撤销/重开和恢复原字幕。当前报告标记 `fixtureOnly: true`、`liveSitesVerified: false`。三浏览器还对未登录 YouTube 公开视频页的标题/页面条目路径做了真实只读 smoke，通过适配器识别、预览、请求、叠加和恢复；真实已显示字幕轨道、语言元数据、不同字幕轨道、直播/聊天、登录态和浏览器扩展商店安装后的字幕行为尚未实机验收。无字幕 ASR/音频转写不在本次范围，后续若实现必须由用户主动触发并单独说明隐私和费用。

# ReplayReader 协作说明

只维护本仓库：https://github.com/yucaiasphp/ReplayReader.git  
不要改动其他项目。

## 推送约定

- 改完代码后：更新下面「工作记录」，本地提交。
- **只有用户明确说「推送」时**才 `git push` 到 GitHub。
- 令牌放在本地 `.github-token`（已 gitignore），**禁止**写进仓库文件、提交记录或远程地址。
- 推送只用这个仓库：`origin` = `https://github.com/yucaiasphp/ReplayReader.git`，分支 `main`。

推送方式（不把令牌写入 `git remote`）：

```bash
TOKEN=$(Get-Content .github-token -Raw).Trim()
git -c credential.helper= push "https://yucaiasphp:${TOKEN}@github.com/yucaiasphp/ReplayReader.git" main
```

## 不要提交

- `node_modules/`
- `data/cache/`、`data/name-index.json`、`data/settings.json`（含本机录像路径）
- `.github-token`

## 工作记录

### 2026-11-28

- 重写 README：按当前界面说明启动方式、目录浏览、全库搜索，以及一局里的结果、阵营、英雄、APM、聊天和离场。
- 英雄识别改为看玩家实际在操作哪一个单位，不再用选中次数和技能次数互相猜。澄海自定义英雄单位（血法 `H00F`、山丘 `H00D`、圣骑 `H00B`、剑圣 `O00K`、恐惧 `U00C`、地穴 `U00G`）按操作时的子群认出来。
- 单位和技能都是澄海自定义时，不看技能的引擎原码（自然之力2 的原码是水元素）。用地图里的英雄名字和技能栏：`E01U` 是丛林守护者，它的自定义技能记到丛林守护者。

### 2026-09-12

- 左侧录像目录只展示当前文件夹里的 `.nwg`，不再把子目录（如 09 月下的 03 日、04 日）里的录像一并列出。全库搜索仍会跨目录匹配。

### 2026-09-06

- 默认窗口缩小后再回升 10%，正文字号略放大。
- 去掉「导入录像」「打开所在目录」「已取消」状态、「最近打开」「收藏录像」。
- 左侧标题改为「澄海3C」；目录改为可上一级的资源管理器式浏览。
- 录像列表始终显示路径（至少到年份）；文件名较大、路径较小。
- 修复检索：全库搜玩家名，首次建立本地玩家名索引（不再只搜已点开的缓存）。
- 侧栏 / 窗口 / `澄海录像阅读器.exe` 图标换成狮首 LOGO。
- 初始化 git，首次提交并推送到 `yucaiasphp/ReplayReader` 的 `main`。
- 增加本文件与 `.github-token` 本地推送约定（令牌不入库）。

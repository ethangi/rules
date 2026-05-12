# surge-rules

个人 Surge 策略规则集，配合本地 Web 管理界面增删改查。

## 目录结构

```
surge-rules/
├── rules/                    # 规则文件，每个文件对应一个 Surge 策略组
│   ├── fixed-ip.list         # 需要固定 IP（银行 / 券商 / 支付）
│   ├── streaming.list        # 流媒体
│   ├── ai.list               # AI 服务
│   ├── proxy.list            # 默认走代理
│   ├── direct.list           # 直连
│   └── reject.list           # 拦截
└── manager/                  # 本地管理 GUI（Node 零依赖）
    ├── server.js
    └── public/
```

## 在 Surge 中订阅

每个 `.list` 文件都是标准的 Surge `RULE-SET` 格式。仓库 public 后，订阅 URL 形如：

```
https://raw.githubusercontent.com/<owner>/<repo>/main/rules/fixed-ip.list
```

Surge 配置文件示例：

```ini
[Proxy Group]
FIXED-IP = select, US-Fixed-1, US-Fixed-2
Streaming = select, US, HK, JP
AI = select, US, JP
Proxy = select, ...
Reject = reject

[Rule]
RULE-SET,https://raw.githubusercontent.com/<owner>/<repo>/main/rules/fixed-ip.list,FIXED-IP
RULE-SET,https://raw.githubusercontent.com/<owner>/<repo>/main/rules/streaming.list,Streaming
RULE-SET,https://raw.githubusercontent.com/<owner>/<repo>/main/rules/ai.list,AI
RULE-SET,https://raw.githubusercontent.com/<owner>/<repo>/main/rules/reject.list,Reject
RULE-SET,https://raw.githubusercontent.com/<owner>/<repo>/main/rules/direct.list,DIRECT
RULE-SET,https://raw.githubusercontent.com/<owner>/<repo>/main/rules/proxy.list,Proxy
FINAL,Proxy
```

> `fixed-ip.list` 通常绑定一个**只包含固定落地 IP**的代理组，避免 IP 漂移导致银行/券商触发二次验证。

## 启动管理 GUI

```bash
cd ~/surge-rules
node manager/server.js
# 打开 http://127.0.0.1:7777
```

GUI 支持：

- 左侧策略列表：新建 / 切换 / 删除
- 右侧规则表格：增删改查、上下移、原始编辑
- 自动保存：编辑后 350ms 自动写入本地文件
- 一键提交：调用 `git add rules/ && git commit && git push`
- 复制订阅 URL：点击页头 URL 即可

> 服务器只监听 `127.0.0.1`，不暴露到外网。

## 初始化到 GitHub

```bash
# 1) 配置 git（如未配置过）
git config --global user.name  "Your Name"
git config --global user.email "you@example.com"

# 2) 在 GitHub 上创建仓库 surge-rules（公开）

# 3) 关联并推送
cd ~/surge-rules
git init
git add .
git commit -m "init: surge rules repo"
git branch -M main
git remote add origin https://github.com/<owner>/surge-rules.git
git push -u origin main
```

之后用管理 GUI 编辑并点击「提交并推送」即可同步。

## 规则类型速查

| Type | 用途 |
| --- | --- |
| `DOMAIN` | 精确域名 |
| `DOMAIN-SUFFIX` | 域名后缀（最常用） |
| `DOMAIN-KEYWORD` | 域名包含关键字 |
| `IP-CIDR` / `IP-CIDR6` | IP 段（加 `,no-resolve` 避免 DNS 解析） |
| `GEOIP` | 按国家代码 |
| `USER-AGENT` | 按 UA 匹配 |
| `URL-REGEX` | URL 正则（仅 HTTP）|
| `PROCESS-NAME` | 按进程名（仅 macOS）|

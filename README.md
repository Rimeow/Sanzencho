# 参禅町 Sanzencho

> 沉静、温暖、本地优先的个人日程工作台。

参禅町 Sanzencho 是一个本地优先的个人日程与待办工作台：不登录也能完整使用，数据只保存在当前浏览器的 `localStorage` 中；登录后可以把日程、待办、随记与专注记录同步到云端，并在其他设备上继续使用。它把「今天」放在正中央——左侧是视图导航，中间是日程、日历、待办与随记，右侧是一张常驻的专注与小结工作台。

界面采用暖纸色与松绿 / 陶土橙的点缀，标题与数字使用编辑风格的衬线字体，控件使用清晰的无衬线字体。界面所需的字体、图标、图片与贴纸全部从本地加载，不依赖外部字体、图标、图片或 CDN；未登录时可离线使用。

---

## 功能一览

- **模块栏自定义与模块权限**：左侧栏底部新增「编辑模块」按钮，打开「编辑模块栏」弹窗后可自由添加或移除内置模块。在弹窗中拖动已显示模块左侧的排序手柄，或聚焦手柄后按 ↑ / ↓ / Home / End，即可调整模块在左侧栏中的显示顺序；拖动时列表实时让位，松手后顺序立即同步到左侧栏并保存为账号个性设置（未登录时保存在本机）。已隐藏或未获授权的模块排在下方且不显示手柄，重新添加时追加到已启用顺序末尾。更改立即生效；移除模块只隐藏侧栏入口，不删除日程、待办、随记等数据，至少保留一个当前可用模块。当前模块被移除时会自动切换到其他可用模块。模块显隐与顺序随账号云端数据同步，换设备登录后保持一致。模块元数据统一登记在 `src/module-catalog.js`，未来新增模块可标记 `requiresApproval: true`：未登录时显示锁定说明，登录后可提交权限申请，等待管理员审核，授权通过后才能添加到侧栏；管理员天然拥有所有受限模块权限。
- **管理员工具**：管理工具以 `adminOnly` 模块形式存在，仅 `admin` 与 `super_admin` 账号可见并可在模块编辑器中启用/排序；普通用户看不到该模块，服务端接口也会拒绝非管理员请求。管理员可查看所有用户的资料、邮箱验证、账号状态、注册时间、最近活跃、活跃会话、云端数据统计与已授权模块；可按昵称、邮箱或用户 ID 搜索并按角色筛选。管理能力包括：查看全部用户；超级管理员调整账号角色（`user` / `admin` / `super_admin`，不能修改自己）；管理员启停普通用户，超级管理员额外可启停管理员账号；管理员为普通用户授予或收回受限模块权限，并通过管理工具通过/拒绝待审核权限申请；查看最近管理操作审计。禁用账号会立即撤销其活跃会话；至少保留一个可用超级管理员，且不能禁用自己。审计日志仅记录操作者、动作、目标与摘要，不记录密码、令牌或会话内容。
- **右侧小工具栏**：右侧栏新增「小工具栏」标题与收起按钮，每张工具卡片右上角都有独立关闭按钮，底部「添加小工具」面板列出当前未显示的小工具，支持点击、方向键、Home / End 与 Esc。关闭只隐藏卡片，不会删除数据或失去小工具状态，之后可从底部重新添加；全部关闭时显示空状态并保留添加入口。内置小工具包括专注计时、今日小结、即将到来与数据安全。卡片支持直接拖动排序：桌面端可按住卡片标题或非交互内容区拖动，触摸端可按住标题左侧的拖动手柄；拖动时卡片抬起为带阴影与轻微倾斜的浮空副本，原位保留虚线占位，其余卡片平滑让位，靠近滚动区域上下边缘时自动滚动。也可聚焦拖动手柄后按 ↑ / ↓ / Home / End 调整。顺序会立即保存到账号设置并同步，拖动被 Esc、指针取消或窗口失焦打断时恢复原顺序。桌面端点击收起后右侧栏缩为 56px 长方形贴边标签，盒子贴紧浏览器顶部、右侧和底部边缘，并与主区域右侧滚动条自然衔接；背景使用从右向左由深到浅的主题渐变，去除材质平铺、圆角、边框与阴影，仅保留居中的放大箭头。打开与收起时列宽、上下高度、主区域让位、内容淡出、渐变层交叉淡入和箭头淡入均平滑过渡；再次展开后宽度、外边距与卡片恢复，切换主页等视图时仍保持收起。平板与手机端把工具卡片堆叠在主内容下方，收起高度平滑过渡并位于固定底部导航之上避免遮挡。小工具显隐顺序与收起状态保存在账号设置 `settings.workbench` 中并随云端同步。
- **账号级个性设置**：主题、专注时长、主页搜索引擎、氛围背景、模块顺序/显隐，以及右侧小工具栏的显隐顺序与收起状态，统一保存在账号状态的 `settings` 中，随云端同步并包含在 JSON 备份里。登录已有账号时，新设备选择合并数据会沿用账号已有的个性设置，而不是被本机默认值覆盖；登录后的修改会同步到云端，其他设备刷新或重新打开时自动应用。带基线的冲突合并在字段级别进行：只有一边修改的字段采用修改的一边，两边同时修改同一字段时采用云端。未登录时设置保存在本机，首次同步到空账号时可作为该账号的初始偏好。旧版本使用的独立本机偏好键会在升级后首次启动时自动迁入并清理。
- **主页与网页搜索**：默认启动页为「主页」，左侧模块栏新增「主页」并置于「今日」之上。主页仅保留左侧导航，隐藏顶部栏与右侧工作台；中央展示 Sanzencho 透明 Logo、下方 Magic 标语图片与胶囊形圆角搜索框，Logo 与标语按比例自适应；站点 favicon、侧栏品牌图标与协议页图标统一使用 `resource/Logo/LOGO.png`，登录后浏览器标签标题会随账号显示为「参禅町 「显示名称」」；右上角提供账号头像框、亮暗模式切换和更换背景三个快捷按钮。账号头像框位于主题切换左侧，本身即圆形头像框，不另套外层方形框，外尺寸与右侧方形工具按钮一致（桌面端 42px、移动端 40px）；未登录时显示用户图标并打开登录弹窗，已登录时显示与顶部栏同步的头像、待同步/错误状态提示并打开账号中心；主题与背景按钮和顶部栏按钮共用同一套状态和弹窗。切换主题、手动选图或背景自动轮换时，旧背景通过独立固定图层以约 320ms 的透明度过渡淡出到新背景，快速连续切换会取消上一次计时；系统启用「减少动态效果」时跳过过渡。支持必应（默认）、百度、Google 三种搜索引擎，引擎选择器为自绘的磨砂下拉面板，含字母标记、域名与选中勾选，支持点击、方向键、Home / End、Enter / 空格和 Esc；空查询不跳转，搜索词经 URL 编码后在新标签页打开所选搜索引擎。引擎偏好保存在账号个性设置中并随云端同步（未登录时仅保存在本机）。搜索框点击输入聚焦时保持原有底色、边框与圆角不变，只在外侧增加柔和的主题光晕，输入框自身不显示边框、阴影或轮廓；光晕放在独立合成层，仅过渡 opacity，时长约 160ms，使用 `cubic-bezier(0.22, 0.8, 0.25, 1)`，聚焦淡入与点击外部失焦淡出都保持短促平滑；亮色使用克制的深绿柔光，暗色使用更明亮的薄荷绿柔光。主页可通过 `renderHomeView({ shortcuts })` 接收 `{ label, url, description? }` 列表，为后续常用网址等扩展预留位置（仅允许 http / https 链接）。
- **今日**：按时段问候、醒目的大号日期、前一天 / 后一天 / 回到今天切换，以及可直达任意日期的下拉月历（支持年份 / 月份下拉快速跳转，以及“明天 / 一周后 / 下个月”快捷入口）；「下一项日程」高亮卡片显示标题、时间、地点与状态（进行中 / 还有 N 分钟 / 已结束），每分钟自动刷新；当日时间线按开始时间排序，带类别色条、时间、地点、备注和编辑 / 删除按钮，查看今天时会显示当前时间线；今日待办支持回车快速添加、勾选完成、优先级、逾期提示、编辑与删除。
- **日历**：周一起始的 42 格月历，支持上个月 / 下个月 / 回到本月，选中日期后下方展示当天的日程与待办，并可直接新增日程；单元格最多显示 2 条日程与未完成待办数量，超出部分显示 `+N`；支持方向键、Home / End、PageUp / PageDown 键盘操作。
- **待办**：完整的增删改与完成状态切换；按「全部 / 今天 / 未完成 / 已完成」筛选并显示数量徽标；排序规则为未完成在前、到期越近越前、优先级越高越前；逾期待办有专门提示条。
- **随记**：按日期一页一天（同样支持下拉月历直达任意日期），输入后约 300ms 自动保存，显示「保存中… / 已保存 / 保存失败」与字数统计；保留换行；在切换日期、切换视图、导出备份或离开页面前会先写入本地。文本框上方的「全部随记」按钮会打开独立的归档弹窗，按年月分组展示所有历史随记，支持按日期、星期或内容搜索，点击卡片即可关闭弹窗并回到对应日期继续编辑。
- **专注计时器（今日 / 日历 / 待办 / 随记的右侧工作台常驻）**：25 / 45 / 60 分钟三档时长，SVG 圆环进度，开始 / 暂停 / 继续 / 重置；倒计时基于绝对结束时间计算，切换视图不会重置；完成后自动把分钟数与次数计入当天专注记录并弹出提示；计时进行中会禁用时长切换并说明需要先重置。主页会隐藏右侧工作台，计时本身不会停止。
- **今日小结与即将到来**：显示今日日程数、待办完成数 / 总数、专注分钟、完成率进度条以及本周统计；「即将到来」列出未来三天内最近的至多 4 项日程，点击可跳转到对应日期。这些内容位于右侧工作台，在主页不显示。
- **数据与备份**：支持导出 JSON 备份、导入 JSON 备份（严格校验结构并清理字段，非法格式给出友好提示）、恢复示例数据、清空所有数据；恢复与清空等危险操作都需要二次确认。
- **首次启动模板与账号数据**：未登录且本地没有数据时，只生成一个提醒注册账号的模板日程和一个模板待办，不包含示例随记或专注记录；日程卡片内提供「注册账号」按钮。模板条目的 ID 带种子前缀，新账号首次登录空云端时会自动移除，只保留用户自己创建的日程与待办，因此新账号默认没有日程、待办、随记或专注记录。完整的 7 条日程 / 6 条待办等示例仍可通过「恢复示例数据」手动恢复。
- **体验细节**：浅色 / 深色主题可切换并持久化；非阻塞 Toast 通知；原生 `<dialog>` 模态框支持 Esc 与点击遮罩关闭（账号相关弹窗点击外部不关闭）；所有用户输入通过 `textContent` / DOM API 安全渲染；在输入框之外按 `N` 可新建日程、按 `T` 可新建待办；支持键盘焦点样式与 `prefers-reduced-motion`。
- **界面点缀**：侧边栏、日历与归档标题、各类空状态、逾期提醒、专注计时、提示消息与危险确认弹窗均使用项目内置的 Q 版小黑贴纸（`resource/SQ`），每张表情对应专属场景，全部本地加载、无外部请求。
- **氛围背景与主题化界面**：亮色模式轮换使用 `resource/BG/Bright` 的全部 11 张背景，暗色模式轮换使用 `resource/BG/Dark` 的全部 6 张背景，默认每 60 秒自动轮换；顶部图片按钮可打开背景选择面板，点选任意图片即固定当前背景（亮色 / 暗色各自记住选择）。整页共用同一张 2560×1440 高清背景（不预模糊）：中间主区直接透出，左侧栏与右侧工作台用同色系的半透明圆角面板和皮革微纹理区分，顶栏为与两侧留出间距的圆角磨砂卡片。页面底色、遮罩与各面板色调会随当前背景主色实时计算，底色与正文保持 10:1 以上对比度，在让背景更清楚的同时保证文字可读。
- **半透明磨砂卡片**：中间内容区的「下一项日程」高亮卡、时间线、待办、日历、待办列表与随记纸张，以及右侧工作台的四张卡片，均改为半透明磨砂玻璃：用 `backdrop-filter` 柔化透出的背景，再叠加半透明纸色、细亮边和柔和阴影；快速添加框、日历格、筛选条与专注时长等内层控件也采用更轻的透明底。右侧卡片使用专属的「渐变外描边 + 内缩 5px 细线」双线框（亮色为白到墨绿、暗色为白到浅青绿），与中间区域形成层次区分；专注计时运行时仍保留强调色边框。
- **账号与云端同步**：支持邮箱注册、邮箱验证、登录、退出、找回密码与密码重置。登录后，本机数据约 2 秒内自动上传云端，也可在账号中心立即同步；每次同步都使用版本号进行乐观并发校验，云端被其他设备更新时会弹出「合并数据 / 使用云端数据 / 使用本机数据」选择，不会静默覆盖。完整账号数据可导出为 JSON；注销账号会永久删除账号资料、登录设备与云端数据，本机数据保留为游客数据。
- **账号中心与安全**：顶部账号头像与「设置与备份」中的账号入口可打开登录/注册或账号中心。账号中心包含个人资料（显示名称、预设头像与自定义头像）、修改密码（保留当前设备并退出其他设备）、登录设备列表（设备、IP、最近活动、退出指定设备或其他全部设备）以及数据与同步面板。自定义头像支持 JPG / PNG / WebP，前端会居中裁成方形并压缩为 512×512 后上传，后端校验真实图片文件头并限制为 2 MB；头像会出现在顶部账号按钮与账号中心，也可一键恢复首字母头像。账号相关弹窗（登录/注册、账号中心、同步选择）点击外部遮罩不会关闭，只能通过关闭按钮或 Esc 退出，避免填写内容误丢失。认证使用服务端会话 Cookie（HttpOnly、SameSite=Lax，生产环境 Secure）、scrypt 密码哈希、仅存哈希的一次性验证/重置令牌、Origin 校验与按 IP 的接口限流。认证接口永远不会在 HTTP 响应中返回验证/重置令牌；开发环境的邮件链接输出在服务端终端，默认不开放 HTTP 发件箱。
- **基础法律文本**：内置 `legal.html`《用户协议与隐私政策》基础文本，注册时需要勾选同意。正式公开发布前请结合实际运营主体、部署地区、邮件与托管服务商进行补充和审阅。

---

## 快速开始

环境要求：Node.js 22 及以上（依赖 `better-sqlite3@13`、`helmet@9` 等，开发与验证使用 Node v22.14）。首次运行或依赖变更后，先在项目根目录安装依赖：

```bash
cd E:\personal-schedule-workbench
npm install
```

项目根目录的 `.npmrc` 启用了 `ignore-scripts=true`，因为 `better-sqlite3@13` 已随包提供各平台预编译二进制；这样可以避免在未安装 Visual Studio / C++ 构建工具时触发 `node-gyp` 本地编译。安装完成后应看到 `node_modules`。但在 **Alibaba Cloud Linux 3**（GLIBC 2.32）等较旧 glibc 的生产系统上，该预编译文件要求 GLIBC 2.33 / 2.34，无法直接加载；生产部署必须按 [DEPLOYMENT.md](DEPLOYMENT.md) 用系统 GCC、Python 3.8、node-gyp 在 ECS 上从源码编译 `better-sqlite3`，不能跳过该步骤。

**Windows 一键启动：** 双击项目根目录的 `start.bat`，脚本会检测 Node.js 与 `node_modules`（缺失时会尝试运行 `npm install --ignore-scripts`），启动本地服务并自动打开浏览器。需要指定端口时，可运行 `start.bat 5174`。

也可以在终端手动启动：

```bash
cd E:\personal-schedule-workbench
npm start
```

启动后终端会打印可访问地址，默认为：

```text
http://127.0.0.1:5173/
```

在浏览器打开该地址即可。首次打开只会生成一个提醒注册账号的模板日程和一个模板待办，日程卡片上带有注册入口；本地已有数据时不会重新生成。完整的 7 项日程、6 项待办、随记与专注示例可在「设置与备份」中通过「恢复示例数据」手动恢复。**如果此前运行过旧的纯静态版本，请先在原终端按 `Ctrl+C` 停止旧服务，再执行 `npm install` 与 `npm start`；已经打开的页面也需要刷新。**旧服务不支持 `/api`，直接访问会出现「账号服务暂时不可用」提示。

- 修改端口：`start.bat 5174`，或 `PORT=5174 npm start`（PowerShell 可使用 `$env:PORT=5174; npm start`）。
- 停止服务：在终端按 `Ctrl+C`。
- 如果端口已被占用，服务器会给出明确提示，换一个端口即可。
- 首次安装依赖需要访问 npm 仓库；运行时不加载任何外部网络资源（仅账号邮件在配置 SMTP 时由后端发出）。

> **请通过 `start.bat` 或 `npm start` 访问，不要直接双击 `index.html`。** 本项目使用原生 ES Modules，浏览器在 `file://` 协议下会阻止模块脚本加载，必须经由本地 HTTP 服务访问。

### 从旧名称迁移（日序 DayFlow → 参禅町 Sanzencho）

项目已全面更名为 **参禅町 Sanzencho**，旧品牌数据会自动迁移，无需手动清理：

- **本地数据**：首次打开新版页面时（`index.html` / `legal.html` 的启动脚本以及应用启动逻辑），会把旧键 `dayflow.v1`、`dayflow.background.v1`、`dayflow.account.v1`、`dayflow.account.owner.v1`、`dayflow.account.base.v1` 复制到 `sanzencho.*` 对应键，随后移除旧键。日程、待办、随记、专注记录、背景与账号同步基线都会保留。
- **JSON 备份**：新导出的备份信封 `app` 为 `sanzencho`；更名前导出的 `app: "dayflow"` 备份仍可正常导入，不需要修改文件。
- **SQLite 数据库**：默认文件由 `data/dayflow.db` 改为 `data/sanzencho.db`。首次启动新版服务时，如果新文件不存在而旧文件存在，会把旧数据库及 `-wal` / `-shm` 文件一起改名迁移，账号、云数据与自定义头像都会保留。**迁移前请先停止正在运行的旧服务**；如通过 `DATABASE_PATH` 显式指定了旧文件路径，则继续使用该路径，不自动迁移。
- **登录会话**：会话 Cookie 由 `dayflow_sid` 改为 `sanzencho_sid`，旧登录状态会失效，升级后重新登录一次即可；本地数据与云端账号不会丢失。

### 本地开发环境的邮件验证与重置

默认未配置 SMTP 时不会真的发送邮件：验证与重置链接会输出到服务端控制台，并写入非生产环境 SQLite 的 `email_outbox`。页面与 API 响应都不会返回原始令牌，请复制服务端终端中的链接到浏览器完成邮箱验证或重置密码。若本地自动化联调确实需要读取发件箱，可在非生产环境显式设置 `DEV_MAILBOX=true`，并只在服务绑定的本机回环地址（`127.0.0.1` / `::1`）上访问 `GET /api/dev/outbox`；默认关闭，生产环境即使设置也强制关闭。不要把 `DEV_MAILBOX=true` 暴露到反向代理或公网。

生产部署请直接使用 [DEPLOYMENT.md](DEPLOYMENT.md) 与 `deploy/env/production.env.example`；当前指南按 `sanzencho.com` 的阿里云 ECS（Alibaba Cloud Linux 3、Caddy、阿里云邮件推送 SMTP 465）编写，包含空库初始化、systemd、Caddy、备份和回滚的完整步骤。下面的环境变量在本地与生产均适用；本地使用时复制 `.env.example` 为 `.env` 并按需配置：

- `NODE_ENV=production`：启用 Secure Cookie，关闭开发令牌与开发发件箱；必须在反向代理/负载均衡层启用 HTTPS。
- `DEV_MAILBOX=true`（仅开发/联调，默认 false）：显式开启回环限定的开发发件箱读取接口；生产环境始终关闭。
- `APP_BASE_URL=https://你的域名`：用于生成验证/重置邮件中的链接；反向代理后的来源校验使用 `APP_ORIGIN`（可逗号分隔多个来源）。
- `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `MAIL_FROM`：配置真实邮件发送。`NODE_ENV=production` 时缺少 `SMTP_HOST` 会直接拒绝启动，不会回退到开发发件箱，也不会静默创建“收不到验证邮件”的可用服务。
- `DATA_DIR` / `DATABASE_PATH`：SQLite 数据目录与文件位置（默认 `data/sanzencho.db`）。
- `BACKUP_DIR`（可选）：`npm run db:backup` 的输出目录，默认 `<DATA_DIR>/backups`；生产模板设置为 `/var/backups/sanzencho`。
- `TRUST_PROXY=1`：部署在 Nginx / Caddy 后时设置，左右限流与真实 IP 识别需要。
- 账号数据目录默认已被 `.gitignore` 忽略；请定期用 `npm run db:backup`（服务运行时也可执行）或生产备份定时器备份，并将 `.env` 排除在版本控制之外。

邮件发送失败时不会谎报成功：不涉及账号枚举的认证接口会返回可重试的 `503 EMAIL_DELIVERY_FAILED` 和 `Retry-After`；注册失败响应会明确提示“账号已保存但验证邮件暂未发送”，前端直接切到验证视图保留“重新发送验证邮件”入口。重发验证或找回密码时，新邮件实际发送成功后才使旧链接失效；发送失败不会作废此前已送达、仍在有效期内的链接。为保持接口不泄露账号是否存在，重发验证与忘记密码对不存在或已验证的邮箱仍返回 `202` 且不会调用 SMTP。

---

## 运行测试

```bash
cd E:\sanzencho-workbench
npm test
```

测试基于 Node 内置的 `node:test` 与 `node:assert/strict`，不需要浏览器或 jsdom。`src/store.js` 支持注入兼容 `localStorage` 接口的 storage，因此持久化逻辑可以在纯 Node 中完整验证。

测试文件：

- `tests/core.test.mjs`：本地日期工具（跨月、跨年、闰年、周一起始 42 格月历）、时间校验与时长、日程排序 / 重叠检测 / 今日过滤、下一项日程与状态、待办筛选 / 排序 / 逾期、完成率与周统计、备份校验与字段清理、备份导出结构等。
- `tests/store.test.mjs`：首次使用写入欢迎模板、已有数据不被覆盖、读写持久化、损坏 JSON 或非法结构回退、事件更新 / 删除持久化、专注时长累计、导入后重载、清空后保持为空并保留偏好、恢复示例数据、写入失败处理等。
- `tests/seed.test.mjs`：验证默认 seed 只包含一个提醒注册的模板日程和一个待办、不含示例随记与专注记录；验证完整示例仍保留给手动恢复且每次生成独立对象；验证 `stripSeedItems` 只移除带种子前缀的日程与待办、保留用户内容、设置、随记和专注记录。
- `tests/account-core.test.mjs`：账号数据统计与判空、无基线二方合并、带基线的三方合并（一方修改、双方冲突、删除）、无效状态拒绝与脏条目清洗；验证个性设置在无基线合并时采用云端账号值，以及带基线时主题、专注时长、搜索、背景各字段与模块顺序的三方合并规则。
- `tests/account.api.test.mjs`：通过真实监听端口的 Express 应用做 26 个后端集成测试，覆盖邮箱验证与 scrypt 存储、未验证邮箱重复注册防接管、登录 Cookie 属性、密码重置令牌一次性、多设备会话撤销、自定义头像上传与鉴权读取、资料 / 改密 / 注销级联与发件箱清理、数据版本冲突与跨用户隔离、导出、输入校验、Origin 校验、认证响应不返回令牌、开发发件箱显式开关与回环限制、限流与静态资源白名单（含目录穿越绕过回归）、数据库文件改名迁移；以及静态资源分级缓存、ETag / Last-Modified 条件请求返回 304、生产环境缺少 SMTP 时拒绝启动、SMTP 临时错误有界重试、注册 / 重发验证 / 忘记密码的 503 失败响应、失败时不泄露令牌且保留账号与旧令牌、永久认证错误不重试等邮件可靠性场景。
- `tests/migrations.test.mjs`：由真实 SQLite 文件或内存连接验证全新数据库迁移到最新版本 3、已有数据库无损采用基线并继续应用模块权限与管理员审计迁移、重复启动幂等、多个迁移按编号执行、失败迁移整体回滚、CRLF / LF 校验和一致、已应用迁移被篡改时拒绝启动、数据库版本高于代码时拒绝启动、非法文件名和跳号拒绝执行。
- `tests/api-client.test.mjs`：验证共享错误码目录完整且状态映射唯一、统一错误响应采用目录状态码、浏览器 API 客户端集中封装 29 个认证 / 账号 / 模块权限 / 管理员工具接口的路径、方法、请求体、超时与 keepalive，401 仅在请求仍属于当前会话时触发认证失效回调，以及网络失败、超时和非 JSON 错误归一化。
- `tests/home.test.mjs`：验证主页面向必应 / 百度 / Google 生成正确搜索地址、默认必应、空查询不跳转、查询内容不会被当作 URL 或额外参数注入；验证引擎偏好独立保存、未知值和存储异常安全回退到默认值。
- `tests/modules.test.mjs`：验证模块注册表顺序、受限模块权限名与权限过滤、至少保留一个可用模块、模块偏好的默认值/损坏回退/持久化与顺序保留；验证 `reorderModules` 只重排已启用模块、隐藏或未授权模块保持在末尾且不会被启用或删除、重新启用追加到末尾；通过真实 HTTP 服务验证登录申请、重复申请幂等、普通用户不能查看审核队列、管理员通过/拒绝、授权后权限即时生效、被拒后可重新申请及管理员自动拥有受限模块权限。
- `tests/preferences.test.mjs`：验证主题、专注时长、搜索引擎、背景偏好、模块顺序与小工具栏偏好（顺序、显隐、收起）的默认值、非法值回退和顺序保留；验证旧版本地模块、背景、搜索引擎偏好迁入统一设置时只覆盖存在的字段，并保留当前账号的其他设置。
- `tests/admin.test.mjs`：通过真实 HTTP 服务验证管理员角色目录、用户总览不含密码字段、普通用户访问边界；验证管理员/超级管理员对账号角色、启停与活跃会话撤销、受限模块授权与待审核申请联动、审计日志记录、不能管理自己或越级管理管理员、至少保留一个可用超级管理员等规则。
- `tests/bootstrap.test.mjs`：验证首个超级管理员初始化只允许空库；创建已标记邮箱验证的 `super_admin`、scrypt 哈希与 `bootstrap.super_admin` 审计记录；验证重复初始化、非空库、弱密码、非交互缺少 `--password-stdin` 与明文密码参数都会被拒绝；验证 CLI 创建后可通过真实 HTTP 登录并访问管理工具。
- `tests/backup.test.mjs`：验证在服务保持数据库连接且数据位于 WAL 时，在线备份仍包含最新已提交数据；验证备份独立可读、完整性/外键/结构版本检查、连续备份不覆盖、非法标签与缺失数据库不会生成伪备份。

测试基于 Node 内置 `node:test` 与 `node:assert/strict`，当前完整套件为 **112 项测试**（45 项核心 / 持久化测试 + 3 项初始模板测试 + 10 项账号数据合并测试 + 26 项账号 API 集成测试 + 7 项数据库迁移测试 + 4 项 API 契约与客户端测试 + 2 项主页搜索测试 + 4 项模块与权限测试 + 2 项账号个性设置测试 + 2 项管理员工具测试 + 4 项超级管理员初始化测试 + 3 项在线备份测试）。纯逻辑测试不需要浏览器；账号 API、模块权限、管理员工具与初始化命令测试在临时数据库上启动临时端口的测试服务，邮件场景使用注入的假 SMTP 通道，不会向真实收件人发信；迁移、初始化与备份测试使用临时文件或临时数据库，均不接触真实的 `data/sanzencho.db`。

---

## 目录结构

```text
sanzencho-workbench/
├── package.json          # 项目元信息、依赖与 start / test / db:migrate / db:backup / admin:bootstrap 脚本
├── package-lock.json     # 锁定依赖版本
├── .npmrc                # 跳过 npm 安装脚本；生产旧 glibc 由部署脚本编译原生模块
├── .env.example          # 服务端配置示例（端口、SMTP、生产环境、代理等）
├── .gitignore            # 忽略 node_modules、data、.env 与日志
├── DEPLOYMENT.md         # 首次生产部署、更新、回滚、备份与监控指南
├── server.mjs            # Express 服务入口：静态资源 + 账号 / 同步 API
├── scripts/
│   ├── migrate.mjs       # 显式执行数据库迁移后退出，供部署和维护使用
│   ├── backup.mjs        # 在线备份 SQLite 并校验完整性、外键与结构版本
│   └── bootstrap-admin.mjs # 空库首次创建超级管理员（隐藏输入或标准输入密码）
├── deploy/
│   ├── caddy/Caddyfile   # Caddy HTTPS 反向代理示例
│   ├── env/production.env.example # 生产环境变量模板
│   ├── scripts/deploy.sh # 备份、迁移、切换 release、健康检查与失败回退
│   ├── scripts/build-native.sh # 在目标 Linux 上编译并验证 better-sqlite3 原生模块
│   └── systemd/
│       ├── sanzencho.service        # Node 服务单元与进程沙箱
│       ├── sanzencho-backup.service # 在线备份单元
│       └── sanzencho-backup.timer   # 每日备份定时器
├── server/
│   ├── app.mjs           # 应用装配、安全头、Origin 校验、静态资源
│   ├── auth.mjs          # 认证路由：输入校验、Cookie、HTTP 响应；会话中间件
│   ├── account.mjs       # 账号中心路由：鉴权、输入校验与响应
│   ├── avatar.mjs        # 头像 data URL 解码、大小与文件头校验
│   ├── config.mjs        # 配置、Cookie / 令牌有效期与限流策略
│   ├── db.mjs            # SQLite 打开、PRAGMA 与自动迁移入口
│   ├── migrations.mjs    # 版本化迁移运行器：顺序、事务与校验和
│   ├── migrations/
│   │   ├── 0001_initial.sql  # 基础数据库结构（版本 1）
│   │   ├── 0002_module_permissions.sql # 模块权限与管理员审批（版本 2）
│   │   └── 0003_admin_audit_logs.sql # 管理员操作审计（版本 3）
│   ├── module-access.mjs # 用户权限申请与管理员审核路由
│   ├── admin.mjs         # 管理员工具路由：用户、角色、状态、模块权限与审计
│   ├── http.mjs          # sendApiError 统一错误响应、限流器、Cookie 选项
│   ├── mailer.mjs        # SMTP / 开发发件箱邮件
│   ├── security.mjs      # scrypt 密码、令牌哈希、设备识别
│   ├── validation.mjs    # zod 请求校验
│   └── services/
│       ├── errors.mjs           # 服务层领域错误 ServiceError
│       ├── auth-service.mjs     # 注册、验证、重发、登录、重置的业务与事务
│       ├── account-service.mjs  # 资料、头像、密码、会话、同步、导出与注销
│       ├── module-access-service.mjs # 模块权限、申请、审核与 hasPermission 校验
│       ├── admin-service.mjs    # 用户总览、角色/状态/模块权限管理与审计查询
│       ├── admin-audit.mjs      # 管理员操作审计写入
│       └── bootstrap-service.mjs # 首个超级管理员初始化与空库保护
├── index.html            # 单页应用外壳、内联 SVG 图标雪碧图、各原生 dialog 与账号弹窗
├── legal.html            # 用户协议与隐私政策基础文本
├── styles.css            # 设计令牌、布局、组件、账号界面、响应式与深色主题
├── src/
│   ├── core.js           # 纯领域逻辑：日期、时间、校验、日程、待办、统计、备份
│   ├── seed.js           # 首次启动模板、完整示例与种子项过滤
│   ├── store.js          # localStorage 持久化层，支持注入 storage
│   ├── backgrounds.js    # 17 张背景清单、路径映射与每张背景的适配底色
│   ├── account-core.js   # 账号数据统计、判空与合并纯函数
│   ├── api-errors.js     # 前后端共享的 API 错误码与 HTTP 状态映射
│   ├── api-client.js     # 浏览器 API 客户端：路径、方法、超时、错误与 401 处理
│   ├── account-storage.js # 账号同步元数据、归属与基线的本地存储
│   ├── account-view.js   # 账号 DOM 基础工具、头像绘制与时间格式化
│   ├── account.js        # 登录注册界面流程、账号中心、头像裁切、会话恢复与同步状态机
│   ├── preferences.js    # 账号级个性设置：默认值、规范化、迁移与搜索/背景/模块/小工具栏配置
│   ├── home.js           # 主页：Sanzencho Logo、Magic 标语、网页搜索、引擎选择与常用网址扩展位
│   ├── module-catalog.js # 前后端共享模块注册表、权限名与可见模块计算
│   ├── module-preferences.js # 模块启停/顺序纯规则、至少一个模块约束与旧本机存储兼容
│   ├── module-manager.js # 模块栏编辑弹窗渲染、开关与权限申请状态
│   ├── workbench-catalog.js # 右侧小工具栏注册表：名称、图标、说明与默认启用状态
│   ├── workbench-manager.js # 右侧小工具栏：关闭/添加、收起、指针拖动排序与浮空动画
│   ├── admin-catalog.js  # 管理员角色、管理能力与审计动作标签目录
│   ├── admin.js          # 管理员工具视图：用户、角色、状态、模块权限与审计
│   ├── design/
│   │   ├── design.json   # 页面设计工坊生成的补丁与主题令牌
│   │   ├── overrides.css # 页面设计工坊样式覆盖入口
│   │   └── runtime.js    # 页面设计补丁运行时：读取 design.json 并重放到界面
│   └── app.js            # 视图装配、界面渲染、事件绑定、专注计时器、导入导出流程
├── tests/
│   ├── core.test.mjs     # 核心逻辑单元测试
│   ├── store.test.mjs    # 持久化层单元测试
│   ├── seed.test.mjs     # 初始模板、完整示例与种子项过滤测试
│   ├── account-core.test.mjs # 账号数据合并单元测试
│   ├── account.api.test.mjs  # 账号 API 集成测试
│   ├── migrations.test.mjs   # 数据库迁移与回滚测试
│   ├── api-client.test.mjs   # 错误码目录与浏览器 API 客户端测试
│   ├── home.test.mjs         # 主页搜索地址与引擎偏好测试
│   ├── modules.test.mjs      # 模块注册表、偏好与权限审批流程测试
│   ├── preferences.test.mjs  # 账号级个性设置规范化与旧偏好迁移测试
│   ├── admin.test.mjs        # 管理员角色/用户/权限/审计集成测试
│   ├── bootstrap.test.mjs    # 超级管理员初始化服务、CLI 与安全边界测试
│   └── backup.test.mjs       # WAL 在线备份、完整性与拒绝非法输入测试
├── resource/
│   ├── Logo/             # 主页 Logo 与 Magic 标语图片素材
│   ├── BG/
│   │   ├── Bright/       # 亮色模式背景原图（11 张）
│   │   ├── Dark/         # 暗色模式背景原图（6 张）
│   │   ├── ready/        # 2560×1440 全分辨率柔和 WebP 与纸张 / 皮革纹理
│   │   └── thumbs/       # 背景选择面板缩略图
│   └── SQ/               # 小黑 Q 版贴纸素材（SQ1–SQ18，本地加载）
├── start.bat             # Windows 一键启动脚本
├── preview-desktop.png   # 主页亮色模式预览（大型标识与搜索框）
├── preview-dark.png      # 主页暗色模式预览
├── preview-backgrounds.png # 亮色模式氛围背景选择面板预览
├── preview-account.png   # 账号中心（桌面端）预览
├── preview-account-mobile.png # 账号中心（移动端）预览
├── preview-modules.png   # 编辑模块栏弹窗（桌面端）预览
├── preview-workbench.png # 右侧小工具栏（桌面端）预览
├── preview-workbench-collapsed.png # 右侧小工具栏收起态（透明渐变贴边标签）预览
├── preview-admin.png     # 管理工具（超级管理员桌面端）预览
├── preview-notes.png     # 全部随记弹窗预览
├── preview-empty-states.png # 空状态贴纸预览
└── README.md
```

分层原则：`core.js` 不接触 DOM 与存储；`store.js` 只负责状态读写与容错；`app.js` 与 `account.js` 只通过 `textContent`、`setAttribute`、DOM API 与事件监听器构建界面，不把任何用户内容拼接进 `innerHTML`；`account-core.js` 只做可在浏览器与 Node 中共用的纯数据合并。

---

## 数据模型、本地存储与云同步

数据保存在 `localStorage` 的 `sanzencho.v1` 键下：

```json
{
  "version": 1,
  "settings": {
    "theme": "light",
    "focusDuration": 25,
    "searchEngine": "bing",
    "background": { "auto": true, "light": "ZETC_e202a", "dark": "ZETC_e020a" },
    "modules": { "enabled": ["notes", "home", "today", "calendar", "tasks"] },
    "workbench": {
      "widgets": ["focus", "summary", "upcoming", "data"],
      "collapsed": false
    }
  },
  "events": [
    {
      "id": "evt-...",
      "title": "设计评审 · 参禅町首页",
      "date": "2026-12-29",
      "start": "15:00",
      "end": "16:00",
      "category": "work",
      "location": "线上会议室",
      "note": ""
    }
  ],
  "tasks": [
    {
      "id": "task-...",
      "title": "整理会议纪要并发给团队",
      "dueDate": "2026-12-29",
      "priority": "medium",
      "done": false,
      "createdAt": "2026-12-29T08:00:00.000Z"
    }
  ],
  "notes": { "2026-12-29": "今天写下的随记……" },
  "focus": { "2026-12-29": { "minutes": 50, "sessions": 2 } }
}
```

主题、专注时长、主页搜索引擎、氛围背景与模块显隐/顺序统一保存在主状态的 `settings` 中，随账号云端数据同步，也包含在导出的 JSON 备份里：

- `theme`：`light` 或 `dark`。
- `focusDuration`：`25`、`45` 或 `60`（分钟）。
- `searchEngine`：`bing`、`baidu` 或 `google`，默认 `bing`；非法值回退默认值。
- `background`：`{ auto, light, dark }`，`auto` 为是否自动轮换，`light` / `dark` 为对应模式的背景 ID；未知 ID 回退该模式默认背景。自动轮换只更新本机展示进度，不频繁触发账号上传；手动选择背景或切换自动轮换开关会同步。
- `modules.enabled`：有序数组，同时决定启用哪些模块以及它们在左侧栏和编辑弹窗中的顺序。读取时会去重并忽略未知模块 ID，但保留已有顺序，不回到注册表顺序；移除或新增模块只增删数组元素，不改变其他已启用模块的相对顺序，重新添加的模块追加到末尾。移除模块只隐藏入口，不会删除日程、待办、随记或专注数据。
- `workbench`：`{ widgets, collapsed }`。`widgets` 是有序的小工具 ID 数组，决定右侧栏中显示哪些小工具以及顺序；显式空数组表示全部关闭并显示空状态，重新添加会追加到末尾。`collapsed` 为是否收起至边框。未知或重复的小工具 ID 会被忽略；缺少该字段或字段损坏时恢复全部默认小工具与展开状态。

未登录时这些设置保存在本机，首次同步到空账号时可作为该账号的初始偏好。登录已有账号时，新设备选择合并数据会采用云端账号的个性化设置；带基线的冲突合并按字段三方合并，双方同时修改同一字段时采用云端。旧版本使用的 `sanzencho.modules.v1`、`sanzencho.background.v1`、`sanzencho.home.engine.v1` 会在升级后首次启动时自动迁入 `settings` 并清理，`sanzencho.preferences.migrated.v1` 标记用于防止旧标签页再次覆盖。由于设置位于主状态中，导入备份会采用备份里的设置，“清空所有数据”和“恢复示例数据”也会重置为默认个性设置（登录状态下随即同步到账号）。

账号同步元数据保存在 `sanzencho.account.v1` 键下：`{ "userId": "...", "version": 6, "lastSyncAt": "...", "dirty": false }`。`sanzencho.account.owner.v1` 记录当前本机数据属于哪个账号，`sanzencho.account.base.v1` 保存最近一次成功同步的快照，作为三方合并的共同基线；它们与本地数据一样只保存在当前浏览器，可通过清空数据或注销后清理。登录凭证不在 `localStorage` 中保存：浏览器只持有服务端设置的 HttpOnly 会话 Cookie（`sanzencho_sid`），长期令牌与哈希只存在服务端会话表中。

约定：

- 所有日期使用**本地时区**的 `YYYY-MM-DD` 字符串。日期运算通过 `new Date(year, month - 1, day)` 与 `setDate` 完成，不使用 `toISOString().slice(0, 10)` 截断，避免跨时区或午夜前后出现日期偏移。
- 类别：`work`（工作）/ `study`（学习）/ `life`（生活）/ `health`（健康）/ `other`（其他）；优先级：`high` / `medium` / `low`。
- 待办 `dueDate` 可以为空字符串，表示不设到期日。
- 专注计时以一次完整完成为单位累计到完成当天的 `focus` 记录中。

### 账号与云同步

- **首次登录与换账号**：若云端没有数据且本机数据没有归属另一个账号，会把本机数据作为版本 1 上传；若本机数据属于另一个账号（共享浏览器换账号），不会自动上传或合并，而是弹出「本机数据属于其他账号」选择框：可改用当前账号的云端数据（若云端为空则创建空白数据），或明确把遗留数据导入当前账号；取消则退出登录并保留本机数据。若本机为空则自动加载云端。
- **自动同步**：登录状态下，每次本地数据或主题设置变更都会标记 `dirty`，约 2 秒后携带当前 `version` 上传；请求带上 `baseVersion`，服务端版本不一致时返回 409 `SYNC_CONFLICT`，前端会重新读取云端快照并弹出冲突选择框，绝不静默覆盖。
- **合并规则**：合并只在本机点击确认后执行。首次登录（无共同基线）时会保留双方独有记录，同一条记录（同一 ID，随记与专注为同一日期）以本机为准；发生同步冲突时会使用 `sanzencho.account.base.v1` 中的上一次同步快照做三方合并：只有一边修改/删除的记录采用该边的结果，两边都修改了同一条且内容不同时以云端为准，避免陈旧本机覆盖较新的云端数据；若缺少共同基线，则隐藏「合并」选项，只提供「使用云端数据 / 使用本机数据」两种整份选择。
- **退出与再登录**：退出登录会移除同步元数据，但保留本机数据与账号归属；再次登录时若本机与云端都有数据，会重新让你选择。注销账号会立即删除云端账号、会话、令牌、云快照以及开发发件箱中该邮箱的记录，本机数据继续作为游客数据保留。
- **后端持久化**：SQLite 默认位于 `data/sanzencho.db`，包含 `users`、`sessions`、`one_time_tokens`、`user_avatars`、`user_data`、仅开发/测试使用的 `email_outbox`，以及模块权限相关的 `module_permissions`、`module_access_requests`。数据库结构由 `server/migrations/` 中的版本化迁移管理，`schema_migrations` 表记录已应用版本与校验和。自定义头像原图经前端裁切压缩后以 BLOB 形式存入 `user_avatars`，只通过登录后的 `GET /api/account/avatar` 提供给本人；账号删除通过外键级联并显式清理关联表。生产环境部署时可替换为同结构的关系型数据库，但当前实现与测试均基于 SQLite。
- **账号导出**：`GET /api/account/export` 返回 `{ app: "sanzencho", version: 1, exportedAt, account, data, sync }`，在账号中心「数据与同步」点击导出即可下载 JSON；它不同于「设置与备份」中只包含本机状态的 `sanzencho.v1` 备份。

### 数据库版本与迁移

- **启动自动迁移**：`openDatabase` 在设置外键、WAL 和超时后调用 `runMigrations`。新数据库从版本 0 依次执行全部迁移；已有数据库只执行尚未登记的版本。迁移失败时当前迁移整体回滚、连接关闭、服务停止启动，避免新代码使用旧结构。
- **基线**：`0001_initial.sql` 对应采用迁移机制时的当前结构，保留幂等 `IF NOT EXISTS` 语句。已有的 `data/sanzencho.db` 没有 `schema_migrations` 时，首次启动会执行该基线并登记为版本 1，原有账号、头像和云数据保留。基线一旦应用于真实数据库，不再修改。
- **显式迁移**：在项目目录执行 `npm run db:migrate`，复用同一配置读取和 `openDatabase`，完成迁移后打印当前结构版本并退出。迁移会自动执行，因此部署时既可先运行该命令再启动服务，也可在备份后直接启动新版本。`db:migrate` 不支持 `:memory:` 数据库。
- **首次初始化超级管理员**：生产空库执行 `sudo -u sanzencho ... /opt/sanzencho/current/scripts/bootstrap-admin.mjs --email <邮箱>`（或在项目目录 `npm run admin:bootstrap -- --email <邮箱>`）。命令只接受没有任何用户的数据库，隐藏输入或从标准输入读取密码，不接受明文密码参数；直接创建已验证的 `super_admin` 并写入 `bootstrap.super_admin` 审计记录。不得用本地测试库或临时 SQL 代替。完整生产命令见 [DEPLOYMENT.md](DEPLOYMENT.md)。
- **新增结构变更**：新增 `server/migrations/0002_xxx.sql` 等文件，版本必须从 1 开始连续编号。运行器先校验所有已应用文件的名称和 SHA-256 校验和，再逐个执行待应用迁移；每个迁移的 SQL 与 `schema_migrations` 记录处于同一事务。文件内不要写 `BEGIN` / `COMMIT` 或切换外键 PRAGMA，事务由运行器统一管理。
- **只向前迁移**：不提供自动向下迁移脚本。执行中失败由事务回滚；若已成功升级但新应用版本有问题，应先停止服务，再恢复部署前的数据库备份和旧版本代码。迁移不是备份，生产升级前仍应使用 SQLite 在线备份并验证可恢复。
- **校验和保护**：已应用迁移的文件名或内容被修改时，启动和 `db:migrate` 都会失败；数据库版本高于当前程序支持的版本时也会拒绝打开。校验和按 LF 换行计算，Windows 与 Linux 检出的 CRLF / LF 差异不会造成误报。

### 备份与恢复

- **导出备份**：侧边栏底部「设置与备份」或右侧数据卡片都可以导出。导出的 JSON 外层是备份信封 `{ app: "sanzencho", version: 1, exportedAt, data }`，其中 `data` 即完整状态。
- **导入备份**：同时支持带信封的导出文件与直接的状态对象。导入前会校验版本与结构，清理字段（例如非法类别归为 `other`、非法优先级归为 `medium`、超长文本截断、无效日期 / 时间 / 标题的记录会被跳过并统计），然后弹出确认框说明将导入多少条数据、忽略多少条无效记录。确认后才会替换当前数据。
- **恢复示例数据**：用一份全新的、相对当天生成的示例数据覆盖当前内容，需要确认。
- **清空所有数据**：删除全部日程、待办、随记与专注记录，并把主题与专注时长恢复默认，需要确认。
- **本地数据损坏**：如果 `sanzencho.v1` 中是无法解析的 JSON 或结构不合法的数据，启动时会自动回退为首次启动模板并在存储中修复，同时用 Toast 告知用户。
- **服务器端数据库备份**：`npm run db:backup -- --label manual` 使用 better-sqlite3 在线备份 API 读取 SQLite（包含 WAL 中已提交的数据），生成权限受限且不覆盖已有文件的副本，并校验完整性、外键与迁移结构版本。生产使用每日 systemd timer 与部署前备份，保留策略、异地副本、恢复演练与监控见 [DEPLOYMENT.md](DEPLOYMENT.md)。

> 未登录时，数据只存在当前浏览器、当前站点地址下；更换浏览器、清理站点数据或使用无痕窗口都看不到原来的数据。登录后云端会有副本，但本机仍保留一份缓存；建议同时定期使用「导出备份」或账号中心导出功能。

---

## 技术说明

- 主页视觉与设计配置：主页 Logo 与 Magic 标语来自 `resource/Logo`，首页样式集中在 `styles.css` 的「主页与网页搜索」区域；`index.html` 加载 `src/design/runtime.js`，读取 `src/design/design.json` 后对当前视图应用文本、样式、图标与自由节点补丁，`src/design/overrides.css` 是设计工坊的样式入口。设计运行时只负责界面覆盖，不参与数据、同步或搜索逻辑；设计补丁缺失时应用会回退到基础样式。

- 前端为原生 HTML + CSS + JavaScript ES Modules，无构建步骤；后端为 Node.js 22 + Express 5 + better-sqlite3（SQLite 3.54）+ cookie-parser + helmet + express-rate-limit + zod + nodemailer，依赖与版本见 `package.json` / `package-lock.json`。`.npmrc` 跳过依赖安装脚本，开发环境与常见现代 Linux 使用 better-sqlite3 随包提供的预编译二进制；无需安装 Visual Studio 或 C++ 构建工具。生产 ECS 若使用 Alibaba Cloud Linux 3（GLIBC 2.32），则由 `deploy/scripts/build-native.sh` 用 GCC、Python 3.8 与 node-gyp 现场编译兼容的二进制，并在发布前验证可加载。
- `server.mjs` 加载 `.env`（若存在）、校验端口并启动 `server/app.mjs` 中的 Express 应用：只监听 `127.0.0.1`（`HOST` 可覆盖），默认端口 `5173`；提供账号 API、静态资源与安全响应头；未知 `/api` 返回 JSON 404，静态资源不暴露 `data/`、`server/`、`tests/`、`node_modules/`、`package.json`、`package-lock.json`、`start.bat` 与隐藏文件；端口被占用或权限不足时给出中文提示并提供优雅退出。
- 缓存策略：API 与账号数据继续使用 `Cache-Control: no-store`；静态资源启用 ETag / Last-Modified。`index.html`、`legal.html` 与文档每次协商缓存（`no-cache`），CSS 与 JS 模块使用 `public, max-age=0, must-revalidate`（命中本地缓存后以条件请求换 304），`/resource/**` 图片与 `preview-*.png` 使用 7 天浏览器缓存并附带 `stale-while-revalidate=86400`。图片文件名保持不变时更新会最多延迟一个缓存周期被旧访客看到；替换图片内容时建议同时更换文件名或查询串。
- 认证安全：密码使用 Node `crypto.scrypt`（N=16384、r=8、p=1、16 字节随机盐，constant-time 比较），不保存明文；会话、邮箱验证与密码重置令牌都为 32 字节随机值，数据库只保存 SHA-256 哈希，验证/重置令牌一次性并设置有效期；任何认证接口（注册、重发验证、忘记密码、登录等）的 HTTP 响应都不返回原始令牌；会话 Cookie 为 HttpOnly、SameSite=Lax、Path=/，Max-Age 30 天，生产环境 Secure；修改类请求若带 Origin 必须与当前站点或 `APP_ORIGIN` 匹配；注册、登录、忘记密码、重发验证、重置密码以及修改密码/删除账号有独立限流。未验证邮箱重复注册不会覆盖已有账号的密码或昵称，只会重发验证邮件，避免账号接管。静态资源使用严格公开路径白名单（仅 `/`、`/index.html`、`/legal.html`、`/styles.css`、`/README.md`、`/src/**`、`/resource/**`、根级 `/preview-*.png`），拒绝 `..`、反斜杠、隐藏文件与所有服务端/数据/依赖文件。
- 邮件发送：配置 `SMTP_HOST` 时由 nodemailer 发送验证与重置邮件；未配置时，非生产环境把邮件写入 `email_outbox` 并在控制台输出链接，任何 HTTP 响应都不包含令牌；`NODE_ENV=production` 且未配置 SMTP 时在打开数据库和监听端口之前直接拒绝启动。SMTP 发送对连接超时、网络错误、4xx 等可重试错误在当前请求内最多尝试 3 次（间隔 250ms、750ms），`EAUTH`、5xx 等永久错误不重试；每次失败记录错误类型、尝试次数、错误码与截断原因，不记录收件人、令牌、链接或正文。最终失败抛出 `MailDeliveryError`（`EMAIL_DELIVERY_FAILED`），注册、重发验证与找回密码接口不会把它当作成功。当前仍是无持久队列的同步重试：若进程在请求中崩溃可能丢失一封待发邮件，生产上线前应接入真实 SMTP 并用真实邮箱实测。可选开发发件箱需要显式设置 `DEV_MAILBOX=true`，且仅在非生产、未配置 SMTP、请求来自本机回环地址时可用；生产环境强制关闭。
- API 契约与客户端：`src/api-errors.js` 是错误码与 HTTP 状态映射的唯一来源；服务端统一使用 `sendApiError`，服务层抛出的 `ServiceError` 在应用级错误处理中映射为同一响应结构。浏览器通过 `src/api-client.js` 调用接口，并使用同一份 `API_ERROR_CODES` 判断错误；页面不再直接拼接接口路径或自行解析 HTTP 错误。该方案覆盖错误与请求边界，目前尚未生成 OpenAPI 或 TypeScript 类型。
- 服务层与路由：`server/auth.mjs`、`server/account.mjs` 只处理鉴权、校验、Cookie 和响应；注册与令牌时序、资料与密码事务、云同步冲突等规则集中在 `server/services/`。服务层不依赖 Express，可被后台任务、命令行或后续邮件队列复用。SQL 目前仍由服务层直接持有，尚未单独建立 Repository 或 ORM。
- 账号前端：`src/account.js` 保留认证界面流程、账号中心和同步状态机；接口访问、同步元数据存储、DOM 基础工具已分别拆到 `api-client.js`、`account-storage.js`、`account-view.js`。`src/app.js` 提供 `getLocalState` / `replaceLocalState` / `flushLocalChanges` / `toast` 钩子并在 `persist()` 通知账号模块。每次异步同步与资料请求都会记录会话代号，退出/换账号后旧响应会被丢弃；拉取云端前后会先提交随记防抖写并检查本机编辑计数，若同步期间本机有修改就转为上传/冲突处理而不是覆盖；云端快照替换本机前会通过 `validateBackup` 重新校验、写入本地并重新渲染；所有账号界面元素通过 DOM API / `textContent` 构建。
- 个性设置与模块系统：`src/preferences.js` 是账号级个性设置的纯数据层，负责主题、专注时长、搜索引擎、背景与模块顺序的默认值、规范化和旧偏好迁移；`src/app.js` 把 `state.settings` 作为唯一设置来源，主题/背景/搜索/模块修改后调用 `persist()` 通知账号模块同步。`src/module-catalog.js` 是模块元数据与权限名 `module:<id>` 的共享来源，`src/module-preferences.js` 提供 `setModuleEnabled`、`reorderModules` 等纯规则（`loadModulePreferences` / `saveModulePreferences` 仅保留用于旧数据兼容与独立测试）；`src/module-manager.js` 渲染编辑弹窗中的开关、权限状态和排序手柄，拖动/键盘排序通过 `onReorder` 回调交给 `src/app.js` 保存并刷新导航；`src/app.js` 的 `VIEW_RENDERERS` 负责把模块 ID 映射到实际页面渲染函数，并向 `renderHomeView` 传入账号的搜索引擎与变更回调。新增模块时在注册表增加条目并在 `VIEW_RENDERERS` 注册渲染器；若设置 `requiresApproval: true`（建议同时 `defaultEnabled: false`），前端会自动显示授权/申请流程，`server/services/module-access-service.mjs` 会将其识别为受限模块。用户接口为 `GET /api/modules/access`、`POST /api/modules/:moduleId/access-request`；管理员接口为 `GET /api/admin/module-access/requests?status=pending|approved|rejected|all` 与 `POST /api/admin/module-access/requests/:id/approve|reject`。未来受限模块的业务接口必须调用 `moduleAccessService.hasPermission(userId, moduleId)` 做服务端强制校验，不能只依赖前端隐藏入口。
- 右侧小工具栏系统：`src/workbench-catalog.js` 是未来新增小工具的唯一元数据入口（ID、名称、图标、说明、默认是否启用）；`src/workbench-manager.js` 负责为带 `data-workbench-widget="<id>"` 的 `.wb-card` 注入关闭按钮与拖动手柄、按 `settings.workbench.widgets` 控制显隐顺序、渲染底部添加菜单与空状态，并实现鼠标/触控笔直接拖动卡片、触摸拖动手柄、键盘 ↑ / ↓ / Home / End 排序、自动滚动、FLIP 让位动画与浮空副本；排序结束后通过 `onReorder` 回调交由 `src/app.js` 的 `reorderWorkbenchWidgets()` 写回 `state.settings.workbench` 并持久化/同步。`applyWorkbenchPreferences()` 负责把显隐/收起状态应用到 DOM。新增小工具时：在 `workbench-catalog.js` 登记条目，在 `index.html` 的 `#workbench-widgets` 内添加对应 `data-workbench-widget` 卡片并在 `app.js` 增加其数据更新逻辑（如需要），关闭、添加、空状态、收起、拖动排序与账号同步会自动生效。
- 管理员工具系统：角色与能力目录集中在 `src/admin-catalog.js`（`user` / `admin` / `super_admin` 及七项管理能力）；`server/services/admin-service.mjs` 集中执行用户总览、角色调整、账号启停、会话撤销、受限模块授权/收回与审计查询，`server/admin.mjs` 只做管理员鉴权入口和响应；`server/services/admin-audit.mjs` 把操作写入 `admin_audit_logs`（迁移版本 3）。`src/admin.js` 根据服务端返回的角色与能力决定控件是否可用，但最终权限仍由服务端强制校验。接口包括 `GET /api/admin/overview`、`GET /api/admin/users`、`GET /api/admin/audit-logs`、`PATCH /api/admin/users/:id/role`、`PATCH /api/admin/users/:id/status`、`PATCH /api/admin/users/:id/module-permissions/:moduleId`。新增管理功能时：在 `admin-catalog.js` 登记能力并分配给角色，在 `admin-service.mjs` 增加服务方法，在 `admin.mjs` 增加路由，并在 `admin.js` 增加界面区块；高风险操作应写入审计。管理员模块在 `module-catalog.js` 中标记 `adminOnly: true` 与权限 `admin.access`，普通用户无法看到或申请。
- `index.html` 内联了一份 SVG 图标雪碧图（`<symbol>` + `<use>`），无任何外部图片、字体或脚本请求。
- 布局：桌面端为带 14px 外边距的悬浮三栏（左侧导航 232px、中间主区域弹性、右侧工作台 312px），侧栏与右栏为 24px 圆角半透明面板，顶栏为 18px 圆角磨砂卡片；窄屏时左侧导航变为带外边距的悬浮圆角底部导航，右侧工作台依次堆叠到主内容下方；在 390px 宽度下无横向滚动。
- 可访问性：语义化标签与 `aria-label`、`aria-pressed`、`aria-current`、`role="progressbar"`、`role="status"` 等属性；原生 `<dialog>` 的焦点约束；可见的 `:focus-visible` 样式；`prefers-reduced-motion` 下降低动画效果。
- 主题：浅色与深色通过 `html[data-theme]` 和 CSS 变量切换，保存在 `state.settings.theme` 中并随账号同步；页面 head 内有一段很小的启动脚本用于提前应用本地缓存的主题，避免刷新时闪烁。背景系统集中在 `src/backgrounds.js` 与 `app.js` 的 `applyBackground()`：背景图统一放在 `body` 的固定图层，主区保持透明，侧栏 / 右栏 / 顶栏只叠加由当前背景主色派生的半透明底色；纸张与皮革纹理都是本地生成的轻量 WebP。
- 磨砂卡片：相关样式集中在 `styles.css` 的「半透明磨砂卡片」分区，通过 `--glass-*` 变量分别适配亮色与暗色主题。中间外层面板与右侧工作台卡片使用 20–22px 背景模糊，内层日程卡使用 12px 模糊，日历 42 格则直接透出父级的模糊背景，避免重复计算；右侧卡片用 `background-clip: padding-box / border-box` 叠加两层渐变实现外描边，并用 `outline-offset: -5px` 绘制内缩细线。所有模糊与描边都只使用浏览器原生 CSS，不依赖额外资源。

---

## 已知限制

- 未登录时仍是单机、单浏览器应用；登录后支持基于整份数据快照的多设备同步，但不是字段级实时协同。同步冲突优先使用共同基线做三方合并，两边都修改同一记录且内容不同时以云端为准；没有基线时只提供整份云端/本机选择。多设备同时编辑同一条目时请留意冲突弹窗。
- 账号服务尚未提供修改登录邮箱、手机号绑定、第三方登录（微信 / GitHub / Google / Apple）、双因素认证或找回用户名；管理员工具已提供用户、角色、账号状态、受限模块权限与审计基础管理，后续运营类功能可继续按能力目录扩展。
- 账号注销为立即硬删除，没有冷静期；注销后云端账号与数据不可恢复，本机数据会保留为游客数据后自行清空。
- SQLite 适合单机或小规模单实例部署；多实例、高并发或大规模上线前应迁移到 PostgreSQL / MySQL 等关系型数据库，并配套数据库备份与监控。SMTP 真实外部发信在本地开发环境未联调，生产部署前必须填入真实 SMTP 配置并实测验证与重置邮件。
- 开发环境的验证/重置链接会输出到服务端终端，并写入本地开发数据库；不要将开发环境的 `.env`、`data/sanzencho.db`、控制台日志或 `DEV_MAILBOX=true` 的开发接口暴露到公网。正式部署必须使用 `NODE_ENV=production`、HTTPS 和真实 SMTP，并实测验证邮件、重置邮件与 Cookie 行为。
- 同一时间段允许存在时间重叠的日程，界面会在编辑时提示冲突，但不会强制阻止保存。
- 专注计时器在刷新或关闭页面后会重置（已完成的专注记录已经写入本地，不会丢失）；倒计时只在页面处于打开状态时运行，后台标签页的定时器可能被浏览器节流，但恢复时按绝对结束时间校准。
- 待办与日程的删除、完成等即时操作没有「撤销」；批量恢复与清空有确认，但不能回滚，请依赖导出的 JSON 备份。
- `src/app.js` 主界面装配与 `src/account.js` 的状态机仍较大，本轮只拆出依赖明确的 API、存储、视图工具与服务层；进一步拆分视图需要先引入明确的状态容器或控制器，当前未做全量前端重写。
- 模块权限已具备服务端数据模型、用户申请、管理工具内的待审核申请处理与受限模块授权；但当前除管理员模块（`adminOnly`，不参与单独授权）外尚未加入实际受限业务模块，未来新增带 `requiresApproval: true` 的模块后，其权限开关与申请队列会自动出现在管理工具中。受限模块的业务接口仍必须调用 `hasPermission(userId, moduleId)` 做服务端强制校验，不能只依赖前端隐藏入口。
- 导入文件大小上限为 2 MB，单份备份最多保留 5000 条日程、5000 项待办、2000 篇随记与 4000 天专注记录；超出上限的文件会被拒绝。
- 随记保存内容是去掉回车归一化后的原文（包括换行），但导入备份时会对随记文本做首尾空白清理。
- 没有内置日历订阅、提醒推送或通知权限请求；页面打开时「下一项日程」每分钟自动更新。
- 主页搜索由浏览器直接将查询提交到所选外部搜索引擎（必应 / 百度 / Google），本项目服务端不代理、不记录搜索词；离线或目标引擎不可访问时无法获得搜索结果，查询内容与访问行为受对应搜索引擎的隐私政策约束。

---

## 许可

个人项目，仅用于本地使用与学习。

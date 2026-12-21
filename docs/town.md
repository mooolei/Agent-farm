# 在同一台服务器上做邻居

[回到首页](../README.md) · [个人农场](guide.md) · [经营玩法](garden.md)

如果同事已经装好了小镇，直接看下一节。每人用自己的 SSH 账号就能进去，电脑上不用装 Python，网页也不会问你要密码。

## 从自己的电脑打开

**用 VS Code 的话**，先用 Remote - SSH 连到跑 Agent 的那台机器。打开底部的「端口 / Ports」，点「转发端口 / Forward a Port」，输入 `8799`，按回车。看到本地地址后，在浏览器打开 [自己的农场](http://127.0.0.1:8799/) 或 [整座小镇](http://127.0.0.1:8799/?town=1)。

`No forwarded ports` 只表示当前窗口还没有转发记录。若 VS Code 选了别的本地端口，请先腾出本机的 `8799`，再右键修改本地端口。农场会核对浏览器里的端口号。详见 [VS Code 端口转发说明](https://code.visualstudio.com/docs/remote/ssh#_forwarding-a-port-creating-ssh-tunnel)。

**用命令行的话**，在自己电脑的终端执行下面这条。把 `alice@host` 换成自己的登录地址，登录后保留这个窗口。

```bash
ssh -o ExitOnForwardFailure=yes -L 127.0.0.1:8799:127.0.0.1:8799 alice@host
```

小镇跟着服务器上的登录会话走。只做端口转发的 `ssh -N` 不一定会创建登录会话。连上后，在服务器终端执行 `id -un` 可以查看当前账号。网页认的是发起转发的账号，临时在终端切换身份不会改变已建立的转发。

## 谁能看到什么

每个账号在自己的权限下读取本机记录。统一入口只监听服务器上的 `127.0.0.1:8799`，把连接交给对应的农场。参与者登录后，就算没有打开浏览器，也会向其他参与者显示下面的基本信息。

| 邻居能看到 | 留在自己的农场里 |
| --- | --- |
| 系统用户名、在线或托管状态、工作中、待回复、空闲和计算任务四项计数 | 成员列表、活动记录、今日榜、本人的资源用量、昵称、金币、背包和放映机画面 |

项目路径、命令、会话内容和进程号不会发给邻居。小镇页面的邻居小人只用来表示数量，点院门能看准确合计。每个人都从自家院子看出去，顶栏只统计自己的成员。

广场显示全镇的建设进度、中央树的成长和今天参与的户数，不展示个人贡献名单。天气来自整机的 CPU、GPU、内存和根分区余量，只显示大致状况。

**邻里互动和允许摘菜默认都关闭。** 在信箱的「邻里设置」里开启互动后，互相同意的两户才能串门、送礼、看对方的小屋和宠物。再开放摘菜，邻居才会看到可摘的作物和看院状态。来往双方会收到带对方用户名的信件。回礼需要两家仍在小镇且允许往来，信件保留最近 14 天内最新的 48 封。免打扰只暂停互动，想退出基本信息共享，请用下面的标记。

同一个 Linux 账号开几个窗口也只有一户。共用账号的人会看到同一个农场，能访问同一条转发隧道的人也可能看到它。请把本地转发留在自己的电脑上，别设为公开，也别放到公共反向代理后面。

最后一次登录结束时，还有 Agent 工作或计算任务在跑的院子会显示「托管」。忙完后有约 30 秒的缓冲，重新登录就会恢复在线。采集器意外停止时，登记信息约 18 秒后过期。统计记录会保留，下次登录还能接着看。

### 暂时不想出现在小镇里

在服务器上用自己的账号执行。几秒后邻居就看不到你了，你也看不到邻居。个人页面和已有任务照常运行。退出时会暂停互访和广场，已经寄出的信、过往的贡献、菜园和放映机记录会保留。若还想暂停记录，在放映机里关掉录制。

```bash
touch "/var/lib/agent-farm/$(id -u)/town-off"
```

想回来时只需移走自己建的标记。

```bash
rm -- "/var/lib/agent-farm/$(id -u)/town-off"
```

## 管理员第一次安装

需要 Linux、systemd 和 systemd-logind，系统的 `/usr/bin/python3` 需为 3.11 或更新版本。服务器要能使用 Unix 套接字、读取本机 TCP 连接归属，登录时要有 `user@UID.service`。单人使用请看 [个人农场](guide.md)，无需安装这些系统服务。

先和参与者说好共享范围。下载并检查仓库，在仓库根目录选择一种方式。去掉 `--apply` 可以预览文件和账号选择，不会安装服务。

**只给几位同事用**，把下面两个名字换成服务器上已有的普通账号。每多一人就加一个 `--user`。

```bash
/usr/bin/python3 -IB deploy/install.py --user alice --user bob
sudo /usr/bin/python3 -IB deploy/install.py --user alice --user bob --apply
```

**让普通账号登录后自动加入**，执行下面这条。适用于 UID 至少为 1000 的登录账号，跳过 UID 65534 及使用 `nologin`、`false` 的账号。新同事也按这条规则加入。

```bash
sudo /usr/bin/python3 -IB deploy/install.py --login-users --apply
```

**如果这台机器上也有人直接用 root 工作**，可在全体模式下显式加上 `--include-root`。已有相同版本的全体模式安装也能追加这个选项。无需更改 root 密码、密钥或 SSH 登录设置。

```bash
sudo /usr/bin/python3 -IB deploy/install.py --login-users --include-root --apply
```

UID 0 只占一户。这个选项会增加一个受限的本地采集器和一个低权限网页服务。采集器只处理 root 自己的会话记录，进程统计限定在 root 的登录分组，排除系统服务和其他账号临时提权的进程。环境不提供足够的进程归属信息时，部分活动可能无法识别。无需也不应使用 `sudo python3 server.py`。

## 升级已有小镇

仅适用于本仓库原版 2.0.0 安装。先备份已有程序、服务配置和各户状态，约好维护时间。升级会重启小镇服务和相关农场，网页可能短时断开。请沿用原先的参与范围，在新版源码目录执行。下面示例适用于原先选择 `--login-users` 的小镇。

```bash
/usr/bin/python3 -IB deploy/install.py --login-users --upgrade
sudo /usr/bin/python3 -IB deploy/install.py --login-users --upgrade --apply
```

指定成员的安装把 `--login-users` 换回原有的全部 `--user` 参数。已经启用 root 的安装保留 `--login-users --include-root`。预览只列出计划，`--stage` 和 `--apply` 才检查目标文件。脚本遇到不匹配的旧文件、参与名单或目录时会停下，请先核对原安装。升级保留原有成员统计。若启动阶段报错，先查看下方日志，必要时用维护前的备份恢复。

想先在普通账号下演练全新安装，可以把计划写到一个新目录里。演练不会操作 systemd。若要演练升级，先用 2.0.0 安装脚本按相同参与范围填充目录，再用新版脚本向该目录执行 `--stage` 和 `--upgrade`。

```bash
stage=$(mktemp -d)
/usr/bin/python3 -IB deploy/install.py --login-users --stage "$stage"
```

## 安装位置和检查

- 程序在 `/opt/agent-town`，systemd 服务及登录配置在 `/etc/systemd/system`。指定成员时，账号名单在 `/etc/agent-town/members.json`。默认安装会拒绝覆盖内容不同的文件。
- 个人统计在 `/var/lib/agent-farm/<UID>`，按账号隔离。邻居登记只保存在内存中，登录钩子会为参与账号拉起相应服务。
- 经营服务按账号分开保存菜地、金币、装扮、亲密度、计奖标识、信件和偏好，共建进度由全镇共享。数据库在 `/var/lib/private/agent-game/farms.sqlite`。成员进度按账号、UID 和家目录身份关联，迁移家目录或回收账号前请先备份并评估影响。
- 天气服务只更新 `/run/agent-weather/sky.json`。放映机默认开启，按账号把最近七天的画面保存在各自统计目录的 `reels-` 开头的子目录内，root 的画面在 `/var/lib/private/agent-town-root-view/reels`。服务器管理员仍有能力访问服务器上的存档。
- 启用 root 时，`agent-farm@0.service` 只采集数据，`agent-town-root-view.service` 负责展示。普通账号仍用各自的 `agent-farm@UID.service`。
- 先确认登记、入口、经营和天气四个服务均为 `active`，再让同事从自己的电脑转发。下面最后一条要在对应登录账号的服务器终端里运行。

```bash
systemctl is-active agent-town.service agent-town-gateway.service agent-game.service agent-weather.service
ss -lnt 'sport = :8799'
systemctl status "agent-farm@$(id -u).service" --no-pager
```

若网页显示「暂未连接到你的农场」，先确认登录机器、账号和共享范围，等几秒刷新。返回 403 时，检查本地端口是否为 `8799`、浏览器是否直接访问回环地址。容器内的终端和宿主机可能不在同一个网络里。身份无法核实时，入口会拒绝请求。

管理员可用 `journalctl -u agent-town -u agent-town-gateway -u agent-game -u agent-weather -n 50 --no-pager` 查看共享服务日志。检查个人服务时只查对应账号的单元，分享日志前记得隐去用户名和本机路径。

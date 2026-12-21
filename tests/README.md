# 验证 Agent 农场

[回到首页](../README.md) · [使用说明](../docs/guide.md)

在 Linux 上用普通账号，从仓库根目录运行。测试使用虚构成员、临时目录和本机临时端口。无需登录真实 Agent、安装系统服务或准备多个系统账号。

## 后端

需要 Python 3.11 或更新版本，只用标准库。

```bash
python3 -B -m unittest discover -s tests -v
```

## 浏览器

另需 Node.js、Playwright 和 Chromium。先把依赖和浏览器装到临时目录。已有环境时可以直接设置 `NODE_PATH`，用 `CHROME` 指向已有的 Chromium 可执行文件。截图需要中文字体。

```bash
tools_dir=$(mktemp -d)
export PLAYWRIGHT_BROWSERS_PATH="$tools_dir/browsers"
npm install --prefix "$tools_dir" playwright
export NODE_PATH="$tools_dir/node_modules"
"$tools_dir/node_modules/.bin/playwright" install chromium
```

默认检查离线故事、小镇、个人农场和四户冬日试玩。命令会打印截图和导出文件所在的目录。设置 `OUT` 可以指定已存在的结果父目录，每次都会新建一个子目录。

```bash
python3 -B tests/run_browser.py
```

完整常规检查还会遍历地图、工具、今日榜、密集任务、天气、来往、共建、回放和 GIF 导出。也可以单独指定要复查的场景。

```bash
python3 -B tests/run_browser.py --all
python3 -B tests/run_browser.py garden neighbors plaza replay
```

想交叉检查 GIF，可以在装有 Pillow 和 NumPy 的 Python 环境中运行 `python3 -B tests/verify_gif.py "$result/replay"`。将 `result` 设为上一步打印的结果目录。脚本解码整天的画面，检查逐帧时长并比对浏览器解码和源画面。

## 并发与稳定性

下列检查会同时创建较多浏览器上下文或工作线程，建议在资源空闲的机器上单独运行。浏览器的 `ring` 场景模拟 32 户。后端的两项检查通过临时数据库和 Unix 套接字模拟 512 户。它们不会创建系统账号。

```bash
export OUT=$(mktemp -d)
python3 -B tests/run_browser.py --stress
python3 -B tests/town_scale.py
FARM_TEST_CYCLES=1 python3 -B tests/wire_scale.py
```

多户模拟和服务单元检查无法替代目标机器上的管理员安装与真实多账号登录验收。部署前请核对[小镇说明](../docs/town.md)里的共享范围。

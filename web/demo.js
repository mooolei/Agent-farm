'use strict';
// This entire scene runs from disk, with no server or local session data.
const demoParams = new URLSearchParams(location.search);
const demo =
  location.protocol === 'file:' || demoParams.has('demo') || demoParams.get('town') === 'demo';
const demoStart = Math.floor(Date.now() / 1000);
let approvedAt = 0;

function demoSnapshot() {
  const ts = Math.floor(Date.now() / 1000);
  const elapsed = ts - demoStart;
  const phase = !approvedAt ? 'wait' : ts - approvedAt < 6 ? 'work' : 'idle';
  const task = { wait: '等待确认', work: '生成缩略图', idle: '本轮完成' }[phase];
  const cast = [
    ['Codex-01', '猫爪书屋', phase, '给 12 张猫片加水印', task, 620],
    ['Claude-01', '像素菜园', 'work', '修复番茄钟偷跑一秒', '编写代码', 1240],
    ['子Claude-01', '像素菜园', 'work', '查闹铃为何响两次', '检索代码', 312, 'Claude-01'],
    ['Codex-02', '汽水工坊', 'work', '给深色模式挑个绿', '绘制素材', 1635],
    ['Claude-02', '月牙水车', 'work', '给播放器补个暂停键', '执行命令', 964],
    ['子Codex-01', '汽水工坊', 'work', '检查按钮对比度', '读取文件', 120, 'Codex-02'],
    ['计算-01', '月牙水车', 'job', '导出片尾曲', '计算进程存活', 275],
    ['Claude-03', '猫爪书屋', 'idle', '整理猫片的拍摄日期', '本轮完成', 2460],
    ['Codex-03', '像素菜园', 'idle', '画一颗像素番茄', '本轮完成', 3310],
  ];
  const members = cast.map(([name, project, state, title, action, age, parent = ''], i) => {
    const kind = name.replace(/^子/, '').split('-')[0];
    const active = state === 'work';
    const last =
      i === 0 && approvedAt ? Math.min(ts, approvedAt + 6) : active ? ts - i : demoStart - 126;
    const events = [
      [last, action],
      [demoStart - 155, '读取文件'],
      [demoStart - 180, '收到消息'],
    ];
    if (i === 0) {
      events[1] = [demoStart - 143, '找到 12 张原图'];
      if (approvedAt) events.splice(1, 0, [approvedAt, '已选择另存副本']);
    }
    const today = {
      work: age + (active ? elapsed : 0),
      idle: state === 'idle' ? ts - last : i * 9,
      done: i + (i === 0 && phase === 'idle' ? 1 : 0),
      late: i % 3 === 1 ? i * 43 : 0,
      tokens: kind === 'Codex' ? (i + 1) * 1350 : null,
    };
    return {
      id: name,
      name,
      kind,
      project,
      state,
      title,
      action,
      parent,
      owner: parent,
      start: demoStart - age,
      last,
      events,
      today,
      source: '演示成员',
      sample: i === 0,
    };
  });
  const ranks = members
    .filter((m) => m.state !== 'job')
    .map((m) => ({ id: m.id, name: m.name, ...m.today }));
  const weather = Math.floor(elapsed / 45) % 4;
  return {
    ts,
    weather: {
      ts,
      cpu: weather === 1 ? 'wind' : 'calm',
      ram: weather === 2 ? 'rain' : 'calm',
      gpu: weather === 3 ? 'bright' : 'calm',
      disk: 'calm',
    },
    members,
    ranks,
    warnings: [],
    resources: { processes: 68, cores: 2.4, io: 1.8, rss: 3.6, gpu: 1 },
  };
}

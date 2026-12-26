# 聚水潭和小红书 CLI

两个项目各自运行，使用 Node.js 22 或更高版本。

```sh
git clone --single-branch --branch jst-xhs-cli https://github.com/jsonyang0411-lgtm/duet.git
cd duet
node jushuitan-engineering/bin/jst.mjs --help
node xiaohongshu-engineering/bin/xhs.mjs --help
```

| 项目 | 离线测试 |
| --- | --- |
| [聚水潭分销版](jushuitan-engineering/README.md) | `npm --prefix jushuitan-engineering test` |
| [小红书千帆](xiaohongshu-engineering/README.md) | `npm --prefix xiaohongshu-engineering test` |

登录信息请在本机单独配置。请勿提交会话文件、抓包、订单或收件信息。

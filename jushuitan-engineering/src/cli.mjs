// 入口：解析命令、取令牌、执行、输出 JSON。
// 成功：stdout 一个 JSON 对象，退出码 0；失败：stderr 一行 [标签] 说明，退出码见 errors.mjs。
import { writeFileSync } from 'node:fs';
import { parseArgs } from './args.mjs';
import { CliError, EXIT, wrongAccount } from './errors.mjs';
import { loadToken, decodeToken } from './session.mjs';
import { createClient } from './http.mjs';
import { quota, mine, find, categories, lookup, add } from './commands/daren.mjs';
import { samples, sample } from './commands/samples.mjs';
import { goods, goodsDetail } from './commands/goods.mjs';
import { doctor, sessionExport } from './commands/session.mjs';
import { logistics, shopGoods, sampleCreate } from './commands/sample-create.mjs';
import { invite } from './commands/invite.mjs';
import { inviteFollow } from './commands/invite-follow.mjs';
import { sampleAudit } from './commands/sample-audit.mjs';
import { sampleEdit } from './commands/sample-edit.mjs';
import { returns, returnCreate } from './commands/returns.mjs';

export const COMMANDS = [doctor, sessionExport, quota, mine, find, categories, lookup, add, goods, goodsDetail, samples, sample,
  logistics, shopGoods, sampleCreate, sampleEdit, sampleAudit, returns, returnCreate, invite, inviteFollow];
const COMMON = { 'session-file': 'string', out: 'string', help: 'boolean', 'expect-uid': 'string' };

function mainHelp() {
  const lines = COMMANDS.map((c) => `  ${c.name.padEnd(15)}${c.summary}`);
  return `jst — 聚水潭分销版（供应商）命令行

用法：node bin/jst.mjs <命令> [参数]

${lines.join('\n')}

通用参数：
  --session-file <文件>   用导出的会话文件，不连浏览器（也可设 JST_SESSION_FILE）
  --out <文件>            结果写进文件（权限 600），不打到屏幕
  --expect-uid <账号 ID>  只在登录的是这个子账号时才跑（doctor 显示 uid）；不是就退出码 79，什么都不发
  --help                  看这个命令的参数

登录：默认从调试版 Chrome（JST_CDP_ENDPOINT，默认 http://127.0.0.1:9333）读聚水潭的登录令牌，只在内存里用。
      invite 不用聚水潭的令牌，在同一个 Chrome 里开着的百应页面里发请求。
退出码：0 成功；1 失败或结果不确定；2 参数错误（什么都没发）；76 风控；77 登录失效；79 不是指定的子账号。`;
}

export async function main(argv, { fetchImpl, loadSession = loadToken, openBuyinPage, stdout = process.stdout, stderr = process.stderr } = {}) {
  const [name, ...rest] = argv;
  if (!name || name === '--help' || name === 'help') {
    stdout.write(mainHelp() + '\n');
    return EXIT.OK;
  }
  const cmd = COMMANDS.find((c) => c.name === name);
  try {
    if (!cmd) throw new CliError(`没有 ${name} 这个命令（--help 看清单）`, EXIT.USAGE, 'USAGE');
    const args = parseArgs(rest, { ...COMMON, ...cmd.flags });
    if (args.help) {
      stdout.write(`jst ${cmd.name} — ${cmd.summary}\n${cmd.help ?? '  （没有专门的参数）'}\n`);
      return EXIT.OK;
    }
    // 不用聚水潭令牌的命令（invite 走百应页面）不取令牌：聚水潭登录过期也能用
    const session = cmd.needsSession === false ? null : await loadSession({ sessionFile: args['session-file'] });
    if (args['expect-uid'] !== undefined && session) {
      // 几个人各用自己的子账号：写之前先确认浏览器里登录的是谁
      const uid = String(decodeToken(session.token)?.uid ?? '');
      const want = String(args['expect-uid']).trim();
      if (!want || uid !== want) throw wrongAccount(`登录的是账号 ${uid || '（令牌里看不出）'}，不是指定的 ${want}：到调试版 Chrome 里换成这个子账号再跑`);
    }
    const client = cmd.needsClient === false ? null : createClient({ token: session.token, fetchImpl });
    const result = await cmd.run({ client, args, session, ...(openBuyinPage ? { openBuyinPage } : {}) });
    const text = JSON.stringify({ command: cmd.name, ...result }, null, 2);
    if (args.out) {
      writeFileSync(args.out, text + '\n', { mode: 0o600 });
      stdout.write(`结果已写入 ${args.out}\n`);
    } else {
      stdout.write(text + '\n');
    }
    // 写命令没有完整成功也算失败
    if (result.outcome && !['VERIFIED_SUCCESS', 'PREVIEW', 'ALREADY_ADDED', 'ALL_ACCEPTED', 'ALREADY_DONE'].includes(result.outcome)) return EXIT.FAILED;
    return EXIT.OK;
  } catch (e) {
    if (e instanceof CliError) {
      stderr.write(`[${e.tag}] ${e.message}\n`);
      return e.exitCode;
    }
    stderr.write(`[FAILED] ${e.stack || e.message}\n`);
    return EXIT.FAILED;
  }
}

// 入口：解析命令、取令牌、执行、输出 JSON。
// 成功：stdout 一个 JSON 对象，退出码 0；失败：stderr 一行 [标签] 说明，退出码见 errors.mjs。
import { writeFileSync } from 'node:fs';
import { parseArgs } from './args.mjs';
import { CliError, EXIT } from './errors.mjs';
import { loadToken } from './session.mjs';
import { createClient } from './http.mjs';
import { quota, mine, find, categories, lookup, add } from './commands/daren.mjs';
import { samples, sample } from './commands/samples.mjs';
import { goods, goodsDetail } from './commands/goods.mjs';
import { doctor, sessionExport } from './commands/session.mjs';

export const COMMANDS = [doctor, sessionExport, quota, mine, find, categories, lookup, add, goods, goodsDetail, samples, sample];
const COMMON = { 'session-file': 'string', out: 'string', help: 'boolean' };

function mainHelp() {
  const lines = COMMANDS.map((c) => `  ${c.name.padEnd(15)}${c.summary}`);
  return `jst — 聚水潭分销版（供应商）命令行

用法：node bin/jst.mjs <命令> [参数]

${lines.join('\n')}

通用参数：
  --session-file <文件>   用导出的会话文件，不连浏览器（也可设 JST_SESSION_FILE）
  --out <文件>            结果写进文件（权限 600），不打到屏幕
  --help                  看这个命令的参数

登录：默认从调试版 Chrome（JST_CDP_ENDPOINT，默认 http://127.0.0.1:9333）读聚水潭的登录令牌，只在内存里用。
退出码：0 成功；1 失败或结果不确定；2 参数错误（什么都没发）；76 风控；77 登录失效。`;
}

export async function main(argv, { fetchImpl, loadSession = loadToken, stdout = process.stdout, stderr = process.stderr } = {}) {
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
    const session = await loadSession({ sessionFile: args['session-file'] });
    const client = cmd.needsClient === false ? null : createClient({ token: session.token, fetchImpl });
    const result = await cmd.run({ client, args, session });
    const text = JSON.stringify({ command: cmd.name, ...result }, null, 2);
    if (args.out) {
      writeFileSync(args.out, text + '\n', { mode: 0o600 });
      stdout.write(`结果已写入 ${args.out}\n`);
    } else {
      stdout.write(text + '\n');
    }
    // 写命令没有完整成功也算失败
    if (result.outcome && !['VERIFIED_SUCCESS', 'PREVIEW', 'ALREADY_ADDED'].includes(result.outcome)) return EXIT.FAILED;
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

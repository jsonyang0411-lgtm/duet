// doctor：检查能不能用；session-export：把令牌导成文件，给没有浏览器的机器用。
import { usage } from '../errors.mjs';
import { decodeToken, writeSessionFile } from '../session.mjs';
import { quota } from './daren.mjs';

export const doctor = {
  name: 'doctor',
  summary: '检查登录令牌和接口是否可用（只读，发 1 个请求）',
  flags: {},
  async run({ client, session }) {
    const payload = decodeToken(session.token) || {};
    const q = await quota.run({ client });
    return {
      ok: true,
      source: session.source,
      expiresAt: session.expiry ? new Date(session.expiry).toISOString() : null,
      daysLeft: session.expiry ? +((session.expiry - Date.now()) / 86400000).toFixed(1) : null,
      companyId: payload.coId ?? null,
      uid: payload.uid === undefined || payload.uid === null ? null : String(payload.uid), // 当前登录的子账号，--expect-uid 用它
      quota: q,
    };
  },
};

export const sessionExport = {
  name: 'session-export',
  summary: '把登录令牌导出成会话文件（权限 600），之后用 --session-file 不需要浏览器',
  flags: { file: 'string' },
  help: '  --file <文件>  必填。文件里是登录令牌，不要放进仓库、不要发给别人（不用 --out：--out 是写命令结果的）',
  needsClient: false,
  async run({ session, args }) {
    if (!args.file) throw usage('--file 必填');
    writeSessionFile(args.file, session.token);
    return { written: args.file, expiresAt: session.expiry ? new Date(session.expiry).toISOString() : null };
  },
};

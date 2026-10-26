// 退出码和错误类型，和同事的抖音、小红书 CLI 保持一致。

export const EXIT = {
  OK: 0,
  FAILED: 1, // 失败或结果不确定
  USAGE: 2, // 参数错误，或发送前在本地拒绝，什么都没发
  RISK: 76, // 验证码、限流：停下，不重试
  LOGIN: 77, // 登录失效：到调试版 Chrome 里重新登录
  WRONG_ACCOUNT: 79, // 登录的不是 --expect-uid 指定的子账号，什么都没发
  INTERRUPTED: 130,
};

export class CliError extends Error {
  constructor(message, exitCode = EXIT.FAILED, tag = 'FAILED') {
    super(message);
    this.exitCode = exitCode;
    this.tag = tag;
  }
}

export const usage = (message) => new CliError(message, EXIT.USAGE, 'USAGE');
export const loginError = (message) => new CliError(message, EXIT.LOGIN, 'NOT_LOGGED_IN');
export const riskError = (message) => new CliError(message, EXIT.RISK, 'RISK');
export const wrongAccount = (message) => new CliError(message, EXIT.WRONG_ACCOUNT, 'WRONG_ACCOUNT');

// The platform's "ask the seller first": what a write command shows when an answer is a refusal that carries a confirmation dialog. Pure — no browser, no network.
//
// None of the stock, warehouse or channel-import writes of the 库存管理 / 仓库 / 商品管理 pages has a "continue" request in its page code (read 2026-10-14: the calls resolve, or reject with a
// toast of the platform's message), so no continue flag exists for them and the registry refuses one. Should the platform ever answer one of them with a second confirmation — the
// `reject_dialog` of the after-sales calls, or a 402 / 403 with a title and a content — the row is FAILED with the platform's words and code (runWritePlan), and this adds what the dialog
// said and its buttons, so the operator sees what was asked. It is only shown; the request that would answer it is never built, and nothing is sent again.

import { dialogOf } from './aftersale-reject.mjs';

/** `failure` hook of runWriteCommand: (target, answer) → { platformDialog, detail } or null. `answer.env.json` is the whole answer body. */
export function promptFailure(answer) {
    const dialog = dialogOf(answer?.env?.json);
    if (dialog === null) return null;
    return {
        platformDialog: dialog,
        detail: `[the platform asked for a confirmation${dialog.title ? `: ${dialog.title}` : ''}${dialog.content ? ` — ${dialog.content}` : ''}; this tool never sends the continue request, and sent nothing again]`,
    };
}

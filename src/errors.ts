import axios from 'axios';

// 请求错误可能包含 Cookie、完整 URL 和响应正文，只输出诊断字段。
export function logRequestError(context: string, error: unknown) {
    const details = [context];
    if (axios.isAxiosError(error)) {
        details.push('AxiosError');
        if (typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)) {
            details.push(error.code);
        }
        const status = error.response?.status ?? error.status;
        if (typeof status === 'number') details.push(`HTTP ${status}`);
    } else {
        details.push(error instanceof Error ? error.name : 'UnknownError');
    }
    console.error(details.join(' '));
}

type ToolTextResult = {
    content: [{ type: 'text'; text: string }];
};

function formatMessage(
    prefix: '错误' | '提示',
    code: string,
    message: string,
    detail?: string
): string {
    return `[${prefix} ${code}] ${message}${detail ? `（上游信息：${detail}）` : ''}`;
}

export function toolError(
    code: string,
    message: string,
    detail?: string
): ToolTextResult & { isError: true } {
    return {
        isError: true,
        content: [{ type: 'text', text: formatMessage('错误', code, message, detail) }],
    };
}

export function toolNotice(
    code: string,
    message: string,
    detail?: string
): ToolTextResult {
    return {
        content: [{ type: 'text', text: formatMessage('提示', code, message, detail) }],
    };
}
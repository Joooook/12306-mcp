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
import type { QueryResult } from './types.js';

type ToolTextResult = {
    content: [{ type: 'text'; text: string }];
};

export class QueryError extends Error {
    constructor(readonly code: string, readonly detail: string) {
        super(formatMessage('错误', code, detail));
    }
}

function formatMessage(
    prefix: '错误' | '提示',
    code: string,
    message: string
): string {
    return `[${prefix} ${code}] ${message}`;
}

export function toolError(
    code: string,
    message: string
): ToolTextResult & { isError: true } {
    return {
        isError: true,
        content: [{ type: 'text', text: formatMessage('错误', code, message) }],
    };
}

export function queryMessage(
    status: 'success' | 'notice' | 'error',
    code: string,
    message: string
): QueryResult<never> {
    return { status, code, message, data: [] };
}

export function querySuccess<T>(data: T[]): QueryResult<T> {
    return { status: 'success', code: 'OK', message: '', data };
}

export function formatQueryResult<T>(
    result: QueryResult<T>,
    format: string | undefined,
    renderText: (data: T[]) => string,
    renderCsv?: (data: T[]) => string
) {
    const { status, code, message, data } = result;
    let text: string;
    if (format === 'json') {
        text = JSON.stringify(result);
    } else if (status === 'error') {
        return toolError(code, message);
    } else if (status === 'success' && format === 'csv' && renderCsv) {
        text = renderCsv(data);
    } else {
        text = data.length ? renderText(data) : '';
        if (message) text += formatMessage('提示', code, message);
    }
    return {
        ...(status === 'error' && { isError: true }),
        content: [{ type: 'text' as const, text }],
    };
}

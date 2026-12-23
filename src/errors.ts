export function toolError(code: string, message: string, detail?: string): string {
    return `[错误 ${code}] ${message}${detail ? `（上游信息：${detail}）` : ''}`;
}

export function toolNotice(code: string, message: string, detail?: string): string {
    return `[提示 ${code}] ${message}${detail ? `（上游信息：${detail}）` : ''}`;
}

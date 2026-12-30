import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const names = ['get-tickets', 'get-interline-tickets'];
const args = { date: '2027-01-19', fromStation: 'AAA', toStation: 'BBB' };
const requests = [
    { id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'offline', version: '1' } } },
    { method: 'notifications/initialized' },
    ...names.map((name, i) => ({ id: i + 1, method: 'tools/call', params: { name, arguments: args } })),
    ...names.map((name, i) => ({ id: i + 3, method: 'tools/call', params: { name, arguments: { ...args, format: 'json' } } })),
];
const run = spawnSync(process.execPath, ['--import', './test/fixtures/offline.mjs', 'build/index.js'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PRESALE_NOW: '2027-01-04T15:59:59Z' },
    input: requests.map(r => JSON.stringify({ jsonrpc: '2.0', ...r })).join('\n') + '\n',
    encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL',
});

for (const [i, name] of names.entries()) {
    test(`${name}：上海时间预售期外应提示预计开售日期`, () => {
        assert.ifError(run.error);
        assert.equal(run.status, 0, run.stderr);
        assert.ok(run.stderr.includes(`查询 ${name}`), run.stderr);
        const replies = run.stdout.split('\n').filter(s => s.startsWith('{')).map(s => JSON.parse(s));
        const reply = replies.find(r => r.id === i + 1);
        assert.ok(reply?.result, JSON.stringify(reply) ?? run.stdout);
        const text = reply.result.content[0].text;
        assert.ok(!reply.result.isError, text);
        assert.doesNotMatch(text, /TypeError|undefined|系统繁忙/);
        assert.match(text, /预售|开售|起售|发售/);
        assert.match(text, /可能|预计|通常|大约/);
        assert.match(text, /2027-01-05/);
        assert.match(text, /车站|站点|各站|不同站/);
        const json = replies.find(r => r.id === i + 3).result;
        assert.ok(!json.isError);
        assert.deepEqual(JSON.parse(json.content[0].text), {
            status: 'notice', code: 'PRESALE_HINT', message: text.replace(/^\[提示 PRESALE_HINT\] /, ''), data: [],
        });
    });
}

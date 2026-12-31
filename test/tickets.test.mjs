import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import axios from 'axios';
import { program } from 'commander';
import { TicketDataKeys } from '../build/types.js';

const date = '2099-12-31';
const stations = [
    ['北京', 'BJP', '北京'], ['北京南', 'VNP', '北京'], ['北京丰台', 'FTP', '北京'],
    ['南京南', 'NKH', '南京'], ['南京', 'NJH', '南京'],
    ['上海虹桥', 'AOH', '上海'], ['上海', 'SHH', '上海'],
];
const stationMap = Object.fromEntries(stations.map(([name, code]) => [code, name]));
const direct = (train, from, to = 'AOH', overrides = {}) => {
    const row = {
        station_train_code: train, from_station_telecode: from, to_station_telecode: to,
        start_time: '00:22', arrive_time: '02:05', lishi: '01:43', start_train_date: '20991230',
        ...overrides,
    };
    return TicketDataKeys.map(key => row[key] ?? '').join('|');
};
const pricedSeats = {
    gg_num: '2', zy_num: '无', ze_num: '有', wz_num: '3', rw_num: '无', srrb_num: '2', qt_num: '3',
    priceCodes: 'D020000001M015000001O012344000O0120030013040000000F030000001H050000001G060000001X070000001',
    seat_discount_info: 'M0085D0100O0085O1075W00903210031085',
    bed_level_info: '310420032041003304000',
};
const leg = (train, from, to, start, end, duration) => ({
    train_no: train, station_train_code: train, from_station_telecode: from,
    to_station_telecode: to, from_station_name: stationMap[from], to_station_name: stationMap[to],
    start_time: start, arrive_time: end, lishi: duration, start_train_date: '20991231',
    yp_info: '', seat_discount_info: '', dw_flag: '',
});
const trip = (from = 'VNP', to = 'AOH') => ({
    train_date: date, middle_date: date, arrive_date: date, start_time: '19:50',
    arrive_time: '23:30', all_lishi: '3小时40分钟', all_lishi_minutes: 220, wait_time_minutes: 40,
    wait_time: '40分钟', same_station: '1', same_train: 'N',
    fullList: [leg('G65', from, 'NKH', '19:50', '23:30', '03:40'), leg('G4791', 'NKH', to, '23:30', '23:30', '00:00')],
});
const allRows = [
    direct('G1', 'FTP'), direct('G2', 'VNP', 'AOH', { ...pricedSeats, yp_info_new: pricedSeats.priceCodes }),
    direct('G3', 'VNP', 'AOH', { start_time: '23:50', arrive_time: '00:10', lishi: '00:20' }),
    direct('G4', 'VNP', 'SHH'),
];
let interlineRows = [];
let interlinePages = null;
const cursors = [];
after(() => { interlinePages = null; });

mock.method(program, 'parse', () => program);
mock.method(globalThis, 'fetch', async () => new Response(null, { headers: { 'Set-Cookie': 'test=1' } }));
mock.method(axios, 'get', async value => {
    const url = new URL(value);
    switch (url.pathname) {
        case '/otn/lcQuery/init': return { data: " var lc_search_url = '/lcquery/queryG'" };
        case '/otn/leftTicket/init': return { data: " var CLeftTicketUrl = 'leftTicket/query'" };
        case '/index/': return { data: './script/core/common/station_name.test.js' };
        case '/index/script/core/common/station_name.test.js':
            return { data: `var station_names ='${stations.map(([name, code, city]) => ['@a', name, code, '', '', '', '', city, '', ''].join('|')).join('|')}';` };
        case '/otn/leftTicket/query':
            return { data: { data: { map: stationMap, result: allRows } } };
        case '/lcquery/queryG':
            const cursor = Number(url.searchParams.get('result_index'));
            cursors.push(cursor);
            if (interlinePages?.[cursor] === null) return { data: null };
            return { data: { data: interlinePages?.[cursor] ?? { flag: true, can_query: 'N', result_index: cursor, middleList: interlineRows } } };
        default: assert.fail(`Unexpected request: ${url.pathname}`);
    }
});

const { server } = await import('../build/index.js');
const pending = new Map();
const transport = {
    async start() {}, async close() {},
    async send(message) { pending.get(message.id)?.(message); },
};
await server.connect(transport);
after(() => server.close());
let id = 0;
async function rpc(method, params) {
    const requestId = ++id;
    const reply = await new Promise(resolve => {
        pending.set(requestId, resolve);
        transport.onmessage({ jsonrpc: '2.0', id: requestId, method, params });
    });
    pending.delete(requestId);
    assert.equal(reply.error, undefined, JSON.stringify(reply.error));
    return reply.result;
}
await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
transport.onmessage({ jsonrpc: '2.0', method: 'notifications/initialized' });

const args = { date, fromStation: 'VNP', toStation: 'AOH', format: 'json' };
async function query(name, overrides = {}) {
    const result = await rpc('tools/call', { name, arguments: { ...args, ...overrides } });
    const body = JSON.parse(result.content[0].text);
    assert.equal(!!result.isError, body.status === 'error');
    assert.ok(Array.isArray(body.data));
    return body;
}

async function call(name, overrides = {}) {
    const result = await rpc('tools/call', { name, arguments: { ...args, ...overrides } });
    assert.ok(!result.isError, JSON.stringify(result));
    return JSON.parse(result.content[0].text).data;
}

test('startup, discovery and current date work offline', async () => {
    const { tools } = await rpc('tools/list', {});
    const transfer = tools.find(tool => tool.name === 'get-interline-tickets');
    assert.match(transfer.description, /limitedNum/);
    assert.match(transfer.description, /maxPages/);
    assert.doesNotMatch(transfer.description, /只支持查询前十条/);
    await rpc('resources/list', {});
    const today = await rpc('tools/call', { name: 'get-current-date', arguments: {} });
    assert.match(today.content[0].text, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(axios.get.mock.callCount(), 0);
    assert.equal(fetch.mock.callCount(), 0);
});

test('reject invalid calendar dates and past ticket dates before network access', async () => {
    for (const name of ['get-tickets', 'get-interline-tickets']) {
        for (const date of ['2099-02-29', '2099-04-31', '2099/12/31']) {
            await assert.rejects(call(name, { date }), /date/);
        }
        await assert.rejects(call(name, { date: '2000-01-01' }), /DATE_INVALID/);
    }
    await assert.rejects(call('get-train-route-stations', {
        trainCode: 'G1', departDate: '2099-02-29',
    }), /departDate/);
    assert.equal(axios.get.mock.callCount(), 0);
    assert.equal(fetch.mock.callCount(), 0);
});

test('ticket tools reject invalid options before network access', async () => {
    for (const name of ['get-tickets', 'get-interline-tickets']) {
        for (const [key, value] of [
            ['sortFlag', 'price'], ['limitedNum', 1.5], ['limitedNum', -1],
            ['earliestStartTime', 8.5], ['latestStartTime', 12.5],
            ['earliestStartTime', -1], ['latestStartTime', 25],
            ['fromStation', '  '], ['toStation', '  '],
        ]) {
            await assert.rejects(call(name, { [key]: value }), new RegExp(key));
        }
        for (const end of [8, 20]) {
            await assert.rejects(call(name, { earliestStartTime: 20, latestStartTime: end }), /TIME_RANGE_INVALID/);
        }
    }
    await assert.rejects(call('get-interline-tickets', { limitedNum: 0 }), /limitedNum/);
    assert.equal(axios.get.mock.callCount(), 0);
    assert.equal(fetch.mock.callCount(), 0);
});

test('station tools and resource retry an empty download and share the index', async () => {
    const lookup = () => rpc('tools/call', {
        name: 'get-station-by-telecode', arguments: { stationTelecode: 'VNP' },
    });
    // The homepage is requested before the station script.
    axios.get.mock.mockImplementationOnce(async () => ({ data: "var station_names ='';" }), 1);
    const failed = await lookup();
    assert.equal(failed.isError, true);
    assert.match(failed.content[0].text, /STATION_DATA_INVALID/);
    const [station, resource] = await Promise.all([lookup(), rpc('resources/read', { uri: 'data://all-stations' })]);
    assert.equal(JSON.parse(station.content[0].text).station_name, '北京南');
    assert.equal(JSON.parse(resource.contents[0].text).VNP.station_name, '北京南');
    assert.equal(axios.get.mock.callCount(), 4);
});

test('ticket tools share only their own query path and reload it on failure', async () => {
    await rpc('resources/read', { uri: 'data://all-stations' });
    for (const [name, init, queryPath] of [
        ['get-tickets', '/otn/leftTicket/init', '/otn/leftTicket/query'],
        ['get-interline-tickets', '/otn/lcQuery/init', '/lcquery/queryG'],
    ]) {
        axios.get.mock.mockImplementationOnce(async () => ({ data: 'invalid page' }));
        const failed = await query(name);
        assert.equal(failed.status, 'error');
        assert.equal(failed.code, 'QUERY_PATH_FAILED');
        const start = axios.get.mock.callCount();
        const cookies = fetch.mock.callCount();
        await Promise.all([call(name), call(name)]);
        assert.equal(fetch.mock.callCount() - cookies, name === 'get-tickets' ? 1 : 0);
        axios.get.mock.mockImplementationOnce(async () => ({ data: null }));
        const error = await query(name);
        assert.equal(error.status, 'error');
        assert.match(error.code, /REQUEST_FAILED/);
        assert.equal(error.pagination, undefined);
        await call(name);
        const paths = axios.get.mock.calls.slice(start).map(req => new URL(req.arguments[0]).pathname);
        assert.deepEqual(paths, [init, queryPath, queryPath, queryPath, init, queryPath]);
    }
});

test('route: normalize the train code and use the exact match after a prefix match', async () => {
    const start = axios.get.mock.callCount();
    axios.get.mock.mockImplementationOnce(async () => ({ data: { data: [
        { station_train_code: 'G10', train_no: '001' },
        { station_train_code: 'G1', train_no: '002' },
    ] } }));
    axios.get.mock.mockImplementationOnce(async () => ({ data: { data: { data: [
        { station_name: '北京南', station_train_code: 'G1' },
    ] } } }), start + 1);
    const rows = await call('get-train-route-stations', { trainCode: ' g1 ', departDate: date });
    const [search, route] = axios.get.mock.calls.slice(start).map(req => new URL(req.arguments[0]));
    assert.equal(search.searchParams.get('keyword'), 'G1');
    assert.equal(route.searchParams.get('leftTicketDTO.train_no'), '002');
    assert.equal(rows[0].station_name, '北京南');
});

test('route: distinguish no exact match from search failure before fetching cookies', async () => {
    const cookies = fetch.mock.callCount();
    const name = 'get-train-route-stations';
    const options = { trainCode: 'G1', departDate: date };
    await assert.rejects(call(name, { ...options, trainCode: '  ' }), /trainCode/);
    for (const data of [[], [{ station_train_code: 'G10', train_no: '001' }]]) {
        axios.get.mock.mockImplementationOnce(async () => ({ data: { data } }));
        const result = await rpc('tools/call', { name, arguments: options });
        assert.ok(!result.isError);
        assert.match(result.content[0].text, /TRAIN_NOT_FOUND/);
        axios.get.mock.mockImplementationOnce(async () => ({ data: { data } }));
        assert.deepEqual(await query(name, options), {
            status: 'success', code: 'TRAIN_NOT_FOUND', message: '未查询到对应车次。', data: [],
        });
    }
    for (const data of [null, { status: false, data: [] }, { data: {} }, { data: [{ station_train_code: 'G1' }] }]) {
        axios.get.mock.mockImplementationOnce(async () => ({ data }));
        const result = await query(name, options);
        assert.equal(result.status, 'error');
        assert.equal(result.code, 'TRAIN_SEARCH_FAILED');
    }
    assert.equal(fetch.mock.callCount(), cookies);
});

test('request logs retain diagnostics without cookies, URLs or response data', async t => {
    await call('get-tickets');
    const log = t.mock.method(console, 'error', () => {});
    const expired = Date.now() + 10 * 60 * 1000 + 1;
    const nowMock = t.mock.method(Date, 'now', () => expired);
    fetch.mock.mockImplementationOnce(async () => {
        throw new TypeError('secret-url');
    });
    await assert.rejects(call('get-tickets'), /COOKIE_FAILED/);
    nowMock.mock.restore();
    axios.get.mock.mockImplementationOnce(async () => {
        throw new axios.AxiosError('secret-message', 'ERR_BAD_RESPONSE',
            { url: 'secret-url', headers: { Cookie: 'secret-cookie' } },
            { body: 'secret-request' }, { status: 503, data: 'secret-response' });
    });
    await assert.rejects(call('get-tickets'), /TICKETS_REQUEST_FAILED/);
    const logs = log.mock.calls.flatMap(entry => entry.arguments);
    assert.ok(logs.every(value => typeof value === 'string'));
    assert.match(logs.join(' '), /TypeError.*AxiosError.*ERR_BAD_RESPONSE.*503/);
    assert.doesNotMatch(logs.join(' '), /secret/);
});

test('cookies: deduplicate concurrent init calls, reuse within TTL, refresh after expiry and do not cache failures', async t => {
    await call('get-tickets');
    let now = Date.now() + 11 * 60 * 1000;
    const nowMock = t.mock.method(Date, 'now', () => now);
    const fetchStart = fetch.mock.callCount();
    const axiosStart = axios.get.mock.callCount();
    fetch.mock.mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
        return new Response(null, { headers: { 'Set-Cookie': 'session=parallel; Path=/' } });
    });

    const results = await Promise.all(Array.from({ length: 5 }, () => call('get-tickets')));
    assert.equal(fetch.mock.callCount() - fetchStart, 1);
    for (const rows of results) {
        assert.equal(rows[0].start_train_code, 'G2');
    }
    const parallelCookies = axios.get.mock.calls.slice(axiosStart).map(req => req.arguments[1]?.headers?.Cookie);
    assert.deepEqual(parallelCookies, Array(5).fill('session=parallel'));

    // Within 10-minute TTL, subsequent calls reuse the cached cookie.
    now += 5 * 60 * 1000;
    await call('get-tickets');
    await call('get-interline-tickets');
    assert.equal(fetch.mock.callCount() - fetchStart, 1);

    // After TTL expires, refresh once and use the new cookie.
    now += 5 * 60 * 1000;
    fetch.mock.mockImplementationOnce(async () => new Response(null, {
        headers: { 'Set-Cookie': 'session=refreshed; Path=/' },
    }));
    const refreshAxiosIdx = axios.get.mock.callCount();
    await call('get-tickets');
    assert.equal(fetch.mock.callCount() - fetchStart, 2);
    assert.equal(axios.get.mock.calls[refreshAxiosIdx].arguments[1]?.headers?.Cookie, 'session=refreshed');

    // Empty Set-Cookie fails and is not cached.
    now += 10 * 60 * 1000;
    fetch.mock.mockImplementationOnce(async () => new Response(null));
    await assert.rejects(call('get-tickets'), /COOKIE_FAILED/);
    assert.equal(fetch.mock.callCount() - fetchStart, 3);

    nowMock.mock.restore();
    await call('get-tickets');
    assert.equal(fetch.mock.callCount() - fetchStart, 4);
});

test('cookies: invalidate stale cookie and retry once on non-JSON response', async () => {
    await call('get-tickets');

    // Direct query: HTML response triggers one refresh and succeeds.
    const directFetchStart = fetch.mock.callCount();
    const directAxiosStart = axios.get.mock.callCount();
    axios.get.mock.mockImplementationOnce(async () => ({ data: '<html>session expired</html>' }));
    fetch.mock.mockImplementationOnce(async () => new Response(null, {
        headers: { 'Set-Cookie': 'session=retried; Path=/' },
    }));
    const directRows = await call('get-tickets');
    assert.equal(directRows[0].start_train_code, 'G2');
    assert.equal(fetch.mock.callCount() - directFetchStart, 1);
    assert.equal(axios.get.mock.callCount() - directAxiosStart, 2);
    assert.equal(axios.get.mock.calls[directAxiosStart + 1].arguments[1]?.headers?.Cookie, 'session=retried');

    // Persistent HTML response stops after a single retry (no loop).
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
    const loopFetchStart = fetch.mock.callCount();
    const loopAxiosStart = axios.get.mock.callCount();
    axios.get.mock.mockImplementationOnce(async () => ({ data: '<html>blocked</html>' }), loopAxiosStart);
    axios.get.mock.mockImplementationOnce(async () => ({ data: '<html>blocked</html>' }), loopAxiosStart + 1);
    const blocked = await query('get-tickets', { date: today });
    assert.equal(blocked.status, 'error');
    assert.equal(blocked.code, 'TICKETS_REQUEST_FAILED');
    assert.equal(fetch.mock.callCount() - loopFetchStart, 1);
    assert.equal(axios.get.mock.callCount() - loopAxiosStart, 2);

    // Concurrent expired-cookie retries share one refresh request.
    await call('get-tickets');
    const sharedFetchStart = fetch.mock.callCount();
    const sharedAxiosStart = axios.get.mock.callCount();
    axios.get.mock.mockImplementationOnce(async () => ({ data: '<html>expired</html>' }), sharedAxiosStart);
    axios.get.mock.mockImplementationOnce(async () => ({ data: '<html>expired</html>' }), sharedAxiosStart + 1);
    fetch.mock.mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
        return new Response(null, { headers: { 'Set-Cookie': 'session=shared; Path=/' } });
    });
    const [first, second] = await Promise.all([call('get-tickets'), call('get-tickets')]);
    assert.equal(first[0].start_train_code, 'G2');
    assert.equal(second[0].start_train_code, 'G2');
    assert.equal(fetch.mock.callCount() - sharedFetchStart, 1);

    // Interline query: HTML response triggers one refresh and succeeds.
    const interlineFetchStart = fetch.mock.callCount();
    axios.get.mock.mockImplementationOnce(async () => ({ data: '<html>expired</html>' }));
    fetch.mock.mockImplementationOnce(async () => new Response(null, {
        headers: { 'Set-Cookie': 'session=interline; Path=/' },
    }));
    const transfer = await query('get-interline-tickets');
    assert.equal(transfer.status, 'success');
    assert.equal(fetch.mock.callCount() - interlineFetchStart, 1);

    // Route query: HTML response triggers one refresh and succeeds.
    const routeFetchStart = fetch.mock.callCount();
    const routeAxiosStart = axios.get.mock.callCount();
    axios.get.mock.mockImplementationOnce(async () => ({ data: { data: [
        { station_train_code: 'G1', train_no: '002' },
    ] } }), routeAxiosStart);
    axios.get.mock.mockImplementationOnce(async () => ({ data: '<html>expired</html>' }), routeAxiosStart + 1);
    axios.get.mock.mockImplementationOnce(async () => ({ data: { data: { data: [
        { station_name: '北京南', station_train_code: 'G1' },
    ] } } }), routeAxiosStart + 2);
    fetch.mock.mockImplementationOnce(async () => new Response(null, {
        headers: { 'Set-Cookie': 'session=route; Path=/' },
    }));
    const routeRows = await call('get-train-route-stations', { trainCode: 'G1', departDate: date });
    assert.equal(routeRows[0].station_name, '北京南');
    assert.equal(fetch.mock.callCount() - routeFetchStart, 1);
    assert.equal(axios.get.mock.calls[routeAxiosStart + 2].arguments[1]?.headers?.Cookie, 'session=route');
});

test('ticket formats ignore case and CSV keeps the prices in one column', async () => {
    assert.equal((await call('get-tickets', { format: 'JSON', limitedNum: 1 }))[0].start_train_code, 'G2');
    assert.deepEqual(await call('get-interline-tickets', { format: 'JSON' }), []);
    const emptyTransfer = await rpc('tools/call', {
        name: 'get-interline-tickets',
        arguments: { ...args, format: 'text' },
    });
    assert.match(emptyTransfer.content[0].text, /^\[提示 INTERLINE_NOT_FOUND\]/);

    const header = '车次,出发站,到达站,出发时间,到达时间,历时,票价,特色标签';
    const csv = await rpc('tools/call', {
        name: 'get-tickets',
        arguments: { ...args, format: 'CSV', limitedNum: 1 },
    });
    assert.ok(!csv.isError, JSON.stringify(csv));
    const [firstLine, row, trailing] = csv.content[0].text.split('\n');
    assert.equal(firstLine, header);
    assert.match(row, /^(?:[^",]*,){6}"\[优选一等座: 剩余2张票200元,一等座: 无票150元,.*\]",\/$/);
    assert.equal(trailing, '');

    const empty = await rpc('tools/call', {
        name: 'get-tickets',
        arguments: { ...args, toStation: 'NKH', format: 'csv' },
    });
    assert.equal(empty.content[0].text, header + '\n');
});

test('JSON distinguishes success, empty results and MCP errors', async () => {
    const { data, ...fields } = await query('get-tickets', { limitedNum: 1 });
    assert.deepEqual(fields, { status: 'success', code: 'OK', message: '' });
    assert.equal(data.length, 1);
    assert.deepEqual(await query('get-tickets', { toStation: 'NKH' }), {
        status: 'success', code: 'TICKETS_NOT_FOUND', message: '未查询到符合条件的列车余票。', data: [],
    });
    assert.deepEqual(await query('get-tickets', { fromStation: '不存在的车站' }), {
        status: 'error', code: 'STATION_NOT_FOUND', message: '未找到出发站或到达站。', data: [],
    });
    assert.deepEqual(await query('get-interline-tickets'), {
        status: 'success', code: 'INTERLINE_NOT_FOUND', message: '未查询到符合条件的中转方案。', data: [],
        pagination: { pagesRead: 1, maxPages: 3, complete: true, reason: 'exhausted' },
    });
});
test('direct and transfer: preferred seat inventory, exact standing marker and discount details', async () => {
    const [directResult] = await call('get-tickets', { showDetailedPrice: true });
    const row = trip();
    Object.assign(row.fullList[0], pricedSeats, { yp_info: pricedSeats.priceCodes });
    interlineRows = [row];
    const [transferResult] = await call('get-interline-tickets', { middleStation: 'NKH', limitedNum: 1, showDetailedPrice: true });
    for (const prices of [directResult.prices, transferResult.ticketList[0].prices]) {
        assert.ok(prices.every(p => !('discount' in p) && !('discounts' in p) && !('berth_prices' in p)));
        assert.deepEqual(prices.map(p => [p.seat_type_code, p.num, p.price, p.details]), [
            ['D', '2', 200, undefined],
            ['M', '无', 150, [{ code: 'M0', name: '一等座', discount: 8.5 }]],
            ['O', '有', 123.4, [
                { code: 'O0', name: '二等座', discount: 8.5 },
                { code: 'O1', name: '二等座', discount: 7.5 },
            ]],
            ['W', '3', 120, [{ code: 'W0', name: '无座', discount: 9 }]],
            ['3', null, 400, [
                { code: '31', name: '下铺', price: 420, discount: 8.5 },
                { code: '32', name: '中铺', price: 410 },
                { code: '33', name: '上铺', price: 400 },
            ]],
            ['F', '2', 300, undefined],
            ['H', null, 500, undefined],
            ['G', null, 600, undefined],
            ['X', null, 700, undefined],
        ]);
        assert.deepEqual(prices.slice(-4).map(p => [p.seat_name, p.short]), [
            ['动卧', 'srrb'],
            ['一人软包', 'qt'],
            ['二人软包', 'qt'],
            ['未知席别（X）', 'qt'],
        ]);
    }

    for (const format of ['text', 'csv']) {
        const result = await rpc('tools/call', { name: 'get-tickets', arguments: { ...args, format } });
        assert.ok(!result.isError, JSON.stringify(result));
        assert.match(result.content[0].text, /一人软包: 余票未知/);
    }
});

test('stock status distinguishes sold out, unknown and explicit waitlist across formats', async () => {
    const row = direct('G5', 'VNP', 'AOH', {
        ...pricedSeats,
        houbu_train_flag: '1', houbu_seat_limit: '1',
        yp_info_new: 'O012340001M010000001D020000001P0100000016020000001',
        ze_num: '无', zy_num: '0', gg_num: '--', tz_num: '', gr_num: '候补',
    });
    allRows.splice(0, allRows.length, row);
    const [json] = await call('get-tickets');
    assert.deepEqual(json.prices.map(p => [p.seat_type_code, p.num, p.status]), [
        ['O', '无', 'sold_out'], ['M', '0', 'sold_out'], ['D', '--', 'unknown'],
        ['P', null, 'unknown'], ['6', '候补', 'houbu'],
    ]);
    for (const format of ['text', 'csv']) {
        const result = await rpc('tools/call', { name: 'get-tickets', arguments: { ...args, format } });
        assert.match(result.content[0].text, /二等座: 无票/);
        assert.match(result.content[0].text, /优选一等座: 余票未知/);
        assert.match(result.content[0].text, /特等座: 余票未知/);
        assert.match(result.content[0].text, /高级软卧: 候补/);
    }
    allRows.splice(0, allRows.length, ...[
        direct('G1', 'FTP'), direct('G2', 'VNP', 'AOH', { ...pricedSeats, yp_info_new: pricedSeats.priceCodes }),
        direct('G3', 'VNP', 'AOH', { start_time: '23:50', arrive_time: '00:10', lishi: '00:20' }),
        direct('G4', 'VNP', 'SHH'),
    ]);
});

test('detailed price defaults off and is shown in JSON, text and CSV when requested', async () => {
    const [defaultJson] = await call('get-tickets');
    assert.ok(defaultJson.prices.every(price => !('details' in price)));
    const [detailedJson] = await call('get-tickets', { showDetailedPrice: true });
    assert.ok(detailedJson.prices.some(price => price.details?.length));

    const [defaultTransfer] = await call('get-interline-tickets', { middleStation: 'NKH', limitedNum: 1 });
    assert.ok(defaultTransfer.ticketList.every(leg => leg.prices.every(price => !('details' in price))));
    const [detailedTransfer] = await call('get-interline-tickets', { middleStation: 'NKH', limitedNum: 1, showDetailedPrice: true });
    assert.ok(detailedTransfer.ticketList.some(leg => leg.prices.some(price => price.details?.length)));

    for (const [name, options] of [['get-tickets', {}], ['get-interline-tickets', { middleStation: 'NKH', limitedNum: 1 }]]) {
        const formats = name === 'get-tickets' ? ['text', 'csv'] : ['text'];
        for (const format of formats) {
            const base = await rpc('tools/call', { name, arguments: { ...args, ...options, format } });
            const detailed = await rpc('tools/call', { name, arguments: { ...args, ...options, format, showDetailedPrice: true } });
            assert.doesNotMatch(base.content[0].text, /下铺|中铺|上铺/);
            assert.match(detailed.content[0].text, /下铺|中铺|上铺/);
        }
    }
});

test('direct: boarding date comes from the query date, not start_train_date', async () => {
    const rows = await call('get-tickets', { fromStation: 'VNP', toStation: 'AOH' });
    assert.equal(rows[0].start_date, date);
    assert.equal(rows[0].arrive_date, date);
    // G3 departs 23:50 and arrives next day.
    assert.equal(rows[1].start_date, date);
    assert.equal(rows[1].arrive_date, '2100-01-01');
});

test('direct: a leap-day departure can arrive in March', async () => {
    const rows = await call('get-tickets', { date: '2096-02-29' });
    assert.deepEqual(rows.map(row => row.arrive_date), ['2096-02-29', '2096-03-01']);
});

test('transfer: midnight wait separates first arrival from second boarding', async () => {
    const next = '2100-01-01';
    const row = trip();
    row.fullList[0].start_train_date = '20991230';
    row.fullList[1] = leg('G4791', 'NKH', 'AOH', '00:10', '01:17', '01:07');
    interlineRows = [{ ...row, middle_date: next, arrive_date: next, arrive_time: '01:17',
        all_lishi: '5小时27分钟', all_lishi_minutes: 327 }];
    const [result] = await call('get-interline-tickets', { middleStation: 'NKH', limitedNum: 1 });
    assert.deepEqual(result.ticketList.map(t => [t.start_date, t.arrive_date]),
        [[date, date], [next, next]]);
});

test('text shows features only on tagged trains and tolerates missing flags', async t => {
    const original = allRows.splice(0, allRows.length,
        direct('G1', 'VNP', 'AOH', { dw_flag: '#1#Q#####' }), direct('G2', 'VNP'));
    t.after(() => allRows.splice(0, allRows.length, ...original));
    const request = name => rpc('tools/call', { name, arguments: { ...args, format: 'text' } });
    const directText = (await request('get-tickets')).content[0].text;
    assert.match(directText, /G1 .*\n- 特色: 复兴号、静音车厢\nG2 /);
    assert.equal(directText.match(/- 特色:/g).length, 1);

    const row = trip();
    delete row.fullList[0].dw_flag;
    row.fullList[1].dw_flag = '5#1';
    interlineRows = [row];
    const transferText = (await request('get-interline-tickets')).content[0].text;
    assert.match(transferText, /G4791 .*\n\t- 特色: 智能动车组、复兴号/);
    assert.equal(transferText.match(/- 特色:/g).length, 1);
    row.fullList[1].dw_flag = null;
    assert.deepEqual((await call('get-interline-tickets'))[0].ticketList.map(leg => leg.dw_flag), [[], []]);
});

test('direct: prefixes and features are independent filters', async t => {
    const trains = ['G1', 'T2', 'K3', 'C4', 'S5', 'Z6', 'N7', 'V8', 'D9', 'Y10', 'X11', '1234'];
    const features = {
        G1: '5#1#Q', T2: '#1', C4: '5', K3: '#####D',
        D9: '##R####1#z', V8: '######z#1',
    };
    const original = allRows.splice(0, allRows.length, ...trains.map(code =>
        direct(code, 'VNP', 'AOH', { dw_flag: features[code] })
    ));
    t.after(() => allRows.splice(0, allRows.length, ...original));
    const codes = async (trainFilterFlags, trainFeatures) =>
        (await call('get-tickets', { trainFilterFlags, trainFeatures, limitedNum: 0 }))
            .map(row => row.start_train_code);
    assert.deepEqual(await codes('G'), ['G1']);
    assert.deepEqual(await codes('gtk'), ['G1', 'T2', 'K3']);
    assert.deepEqual(await codes('S'), ['S5']);
    assert.deepEqual(await codes('ZNV'), ['Z6', 'N7', 'V8']);
    assert.deepEqual(await codes('O'), ['1234']);
    assert.deepEqual(await codes('XGTKDCSZNVYO'), trains);
    assert.deepEqual(await codes('', ['智能动车组']), ['G1', 'C4']);
    assert.deepEqual(await codes('GTK', ['复兴号']), ['G1', 'T2']);
    assert.deepEqual(await codes('GTK', ['复兴号', '静音车厢']), ['G1']);
    assert.deepEqual(await codes('GTK', ['智能动车组', '动感号']), []);
    assert.deepEqual(await codes('', ['动感号']), ['K3']);
    assert.deepEqual(await codes('', ['温馨动卧', '支持选铺']), ['D9']);
    assert.deepEqual(await codes('', ['老年优惠']), ['V8']);
    await assert.rejects(codes('F'), /trainFilterFlags/);
    await assert.rejects(codes('', ['高铁']), /trainFeatures/);
});

test('transfer: each leg must match both filters before limiting', async () => {
    const wrongPrefix = trip();
    const wrongFeature = trip();
    const match = trip();
    for (const row of [wrongPrefix, wrongFeature, match]) {
        row.fullList[0].dw_flag = '#1#Q';
        row.fullList[1].dw_flag = '#1#Q';
    }
    wrongPrefix.fullList[1].station_train_code = 'V1';
    wrongFeature.fullList[1].dw_flag = '#1';
    match.fullList[1].station_train_code = 'T2';
    interlineRows = [wrongPrefix, wrongFeature, match];
    const rows = await call('get-interline-tickets', {
        trainFilterFlags: 'GTK', trainFeatures: ['复兴号', '静音车厢'], limitedNum: 1,
    });
    assert.deepEqual(rows[0].ticketList.map(leg => leg.start_train_code), ['G65', 'T2']);
});

test('transfer: keeps reading pages until enough qualifying results', async () => {
    const nonG = (train) => {
        const row = trip();
        row.fullList[0].station_train_code = train;
        row.fullList[1].station_train_code = train;
        return row;
    };
    const another = trip();
    another.fullList[1].train_no = 'G4792';
    another.fullList[1].station_train_code = 'G4792';
    interlinePages = {
        0: { flag: true, can_query: 'Y', result_index: 10, middleList: [nonG('K1'), nonG('K2'), nonG('K3')] },
        10: { flag: true, can_query: 'Y', result_index: 20, middleList: [trip()] },
        20: { flag: true, can_query: 'N', result_index: 20, middleList: [another] },
    };
    cursors.length = 0;
    try {
        const result = await query('get-interline-tickets', { trainFilterFlags: 'G', limitedNum: 2, maxPages: 3 });
        assert.deepEqual(cursors, [0, 10, 20]);
        assert.equal(result.data.length, 2);
        assert.deepEqual(result.pagination, { pagesRead: 3, maxPages: 3, complete: true, reason: 'exhausted' });
        cursors.length = 0;
        const options = { trainFilterFlags: 'G', limitedNum: 2, maxPages: 1 };
        const first = await query('get-interline-tickets', options);
        assert.deepEqual(cursors, [0]);
        assert.equal(first.data.length, 0);
        assert.equal(first.status, 'partial');
        assert.equal(first.code, 'INTERLINE_PAGE_LIMIT');
        assert.deepEqual(first.pagination, { pagesRead: 1, maxPages: 1, complete: false, reason: 'max_pages' });
        const text = await rpc('tools/call', {
            name: 'get-interline-tickets', arguments: { ...args, ...options, format: 'text' },
        });
        assert.match(text.content[0].text, /^\[提示 INTERLINE_PAGE_LIMIT\]/);
        assert.doesNotMatch(text.content[0].text, /INTERLINE_NOT_FOUND|排序/);
        await assert.rejects(
            call('get-interline-tickets', { maxPages: 11 }),
            /maxPages/
        );
    } finally {
        interlinePages = null;
        cursors.length = 0;
    }
});

test('direct: trim station inputs and apply integer hour bounds before sorting', async () => {
    const options = { fromStation: ' 北京南 ', toStation: ' AOH ', sortFlag: 'duration', limitedNum: 0 };
    const rows = await call('get-tickets', options);
    assert.deepEqual(rows.map(row => row.start_train_code), ['G3', 'G2']);
    const early = await call('get-tickets', { ...options, earliestStartTime: 0, latestStartTime: 23 });
    assert.deepEqual(early.map(row => row.start_train_code), ['G2']);
});

test('direct: filters actual station codes before sorting and limiting', async () => {
    const [first] = await call('get-tickets', { limitedNum: 1 });
    assert.equal(first.start_train_code, 'G2');
    assert.equal(first.from_station_telecode, 'VNP');
    const rows = await call('get-tickets');
    assert.deepEqual(rows.map(row => row.start_train_code), ['G2', 'G3']);
});

test('direct: default scope treats city names as whole-city and specific stations as exact', async () => {
    const city = await call('get-tickets', { fromStation: '北京', limitedNum: 0 });
    assert.deepEqual(city.map(row => row.start_train_code), ['G1', 'G2', 'G3']);
    const exact = await call('get-tickets', { fromStation: '北京南', limitedNum: 0 });
    assert.deepEqual(exact.map(row => row.start_train_code), ['G2', 'G3']);
    const exactWithSuffix = await call('get-tickets', { toStation: '上海站', limitedNum: 0 });
    assert.deepEqual(exactWithSuffix.map(row => row.start_train_code), ['G4']);
    const none = await call('get-tickets', { fromStation: '北京', fromScope: 'exact', limitedNum: 0 });
    assert.deepEqual(none, []);
    const codeExact = await call('get-tickets', { fromStation: 'VNP', limitedNum: 0 });
    assert.deepEqual(codeExact.map(row => row.start_train_code), ['G2', 'G3']);
});

test('direct: explicit city scope expands a representative station code', async () => {
    const rows = await call('get-tickets', { fromStation: 'BJP', fromScope: 'city', limitedNum: 0 });
    assert.deepEqual(rows.map(row => row.start_train_code), ['G1', 'G2', 'G3']);
    const stationWithSuffix = await call('get-tickets', { toStation: '上海', toScope: 'city', limitedNum: 0 });
    assert.deepEqual(stationWithSuffix.map(row => row.start_train_code), ['G2', 'G3', 'G4']);
});

test('transfer: check all four stations before limiting', async () => {
    const wrongArrival = trip();
    wrongArrival.fullList[0].to_station_telecode = 'NJH';
    const wrongDeparture = trip();
    wrongDeparture.fullList[1].from_station_telecode = 'NJH';
    interlineRows = [
        { fullList: [] }, trip('FTP'), trip('VNP', 'SHH'), wrongArrival, wrongDeparture, trip(),
    ];
    const rows = await call('get-interline-tickets', { middleStation: ' 南京南 ', limitedNum: 1 });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].same_station, true);
    assert.deepEqual(rows[0].ticketList.map(t => [t.from_station_telecode, t.to_station_telecode]),
        [['VNP', 'NKH'], ['NKH', 'AOH']]);
});

test('transfer: preserve both stations when city scope permits a change', async () => {
    const cross = trip();
    cross.fullList[1].from_station_telecode = 'NJH';
    cross.fullList[1].from_station_name = '南京';
    cross.same_station = '0';
    interlineRows = [cross];
    const name = 'get-interline-tickets';
    assert.deepEqual(await call(name, { middleStation: '南京', middleScope: 'exact' }), []);
    for (const options of [{}, { middleStation: '南京' }, { middleStation: 'NKH', middleScope: 'city' }]) {
        const [row] = await call(name, options);
        assert.equal(row.same_station, false);
        assert.equal(row.ticketList[0].to_station, '南京南');
        assert.equal(row.ticketList[1].from_station, '南京');
    }
    const text = await rpc('tools/call', { name, arguments: { ...args, format: 'text', middleStation: '南京' } });
    assert.match(text.content[0].text, /北京南 -> 南京南 -> 南京 -> 上海虹桥 \| 换站换乘/);
    interlineRows = [trip('FTP', 'SHH')];
    const city = await call(name, { fromScope: 'city', toScope: 'city' });
    assert.equal(city.length, 1);
});

test('transfer: total duration pads minutes and hours', async () => {
    interlineRows = [trip()];
    assert.equal((await call('get-interline-tickets', { middleStation: '', limitedNum: 1 }))[0].lishi, '03:40');
    const short = trip();
    short.all_lishi = '历时未知';
    short.all_lishi_minutes = 305;
    short.arrive_time = '00:55';
    short.fullList[1].arrive_time = '00:55';
    short.fullList[1].lishi = '01:25';
    interlineRows = [short];
    assert.equal((await call('get-interline-tickets', { middleStation: '', limitedNum: 1 }))[0].lishi, '05:05');
    interlineRows = [{ ...short, all_lishi: '5分钟', all_lishi_minutes: undefined }];
    assert.equal((await call('get-interline-tickets', { middleStation: '', limitedNum: 1 }))[0].lishi, '00:05');
});

test('transfer: an unsorted limit is satisfied, but a capped sort is partial', async t => {
    t.after(() => { interlinePages = null; });
    const name = 'get-interline-tickets';
    const options = { limitedNum: 1, maxPages: 1 };
    interlinePages = { 0: { flag: true, can_query: 'Y', result_index: '10', middleList: [trip()] } };
    const first = await query(name, options);
    assert.equal(first.status, 'success');
    assert.equal(first.code, 'OK');
    assert.deepEqual(first.pagination, { pagesRead: 1, maxPages: 1, complete: false, reason: 'result_limit' });
    const sorted = await query(name, { ...options, sortFlag: 'duration' });
    assert.equal(sorted.status, 'partial');
    assert.equal(sorted.pagination.reason, 'max_pages');
    assert.match(sorted.message, /排序/);
    assert.deepEqual(sorted.data, first.data);
});

test('transfer: missing, stuck or invalid cursors do not claim the last page', async t => {
    t.after(() => { interlinePages = null; });
    const name = 'get-interline-tickets';
    for (const cursor of [0, undefined, -1, 0.5, 'bad']) {
        interlinePages = { 0: { flag: true, can_query: 'Y', result_index: cursor, middleList: [trip()] } };
        const result = await query(name);
        assert.equal(result.status, 'partial');
        assert.equal(result.code, 'INTERLINE_INVALID_CURSOR');
        assert.equal(result.data.length, 1);
        assert.deepEqual(result.pagination, { pagesRead: 1, maxPages: 3, complete: false, reason: 'invalid_cursor' });
    }
    interlinePages = { 0: { flag: true, middleList: [trip()] } };
    const text = await rpc('tools/call', { name, arguments: { ...args, format: 'text' } });
    assert.match(text.content[0].text, /G65[\s\S]*\[提示 INTERLINE_INVALID_CURSOR\]/);
});

test('transfer: rejects a failed page and keeps results from earlier pages', async t => {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
    const failedPage = {
        flag: false,
        message: '中转查询失败，请稍后重试',
        middleList: [trip()],
    };

    try {
        interlinePages = { 0: failedPage };
        const result = await rpc('tools/call', {
            name: 'get-interline-tickets',
            arguments: { ...args, date: today, format: 'text' },
        });
        assert.equal(result.content[0].text, '[提示 NO_INTERLINE_RESULTS] 未查询到符合条件的中转方案。（上游信息：中转查询失败，请稍后重试）');

        const notice = await query('get-interline-tickets', { date: today });
        assert.equal(notice.status, 'notice');
        assert.equal(notice.code, 'NO_INTERLINE_RESULTS');
        assert.deepEqual(notice.data, []);
        const malformed = { flag: true, can_query: 'N', middleList: [{ ...trip(), start_time: null }] };
        const log = t.mock.method(console, 'error', () => {});
        for (const laterPage of [failedPage, null, {}, malformed]) {
            interlinePages = {
                0: { flag: true, can_query: 'Y', result_index: 10, middleList: [trip()] },
                10: laterPage,
            };
            cursors.length = 0;
            const result = await query('get-interline-tickets', { limitedNum: 2 });
            assert.deepEqual(cursors, [0, 10]);
            assert.equal(result.data.length, 1);
            assert.equal(result.status, 'partial');
            assert.equal(result.code, 'INTERLINE_PARTIAL');
            assert.match(result.message, /第 2 页/);
            assert.deepEqual(result.pagination, { pagesRead: 1, maxPages: 3, complete: false, reason: 'request_failed' });
            const filtered = await query('get-interline-tickets', { trainFilterFlags: 'K' });
            assert.equal(filtered.status, 'partial');
            assert.equal(filtered.pagination.reason, 'request_failed');
            assert.deepEqual(filtered.data, []);
        }
        assert.match(log.mock.calls[0].arguments[0], /TICKET_PARSE_FAILED/);
    } finally {
        interlinePages = null;
        cursors.length = 0;
    }
});

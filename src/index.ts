#!/usr/bin/env node

// Data一般用于表示从服务器上请求到的数据，Info一般表示解析并筛选过的要传输给大模型的数据。变量使用驼峰命名，常量使用全大写下划线命名。
import { program } from 'commander';
import { createServer as createHttpServer, IncomingMessage, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { toNodeHandler } from '@modelcontextprotocol/node';
import {
    createMcpHandler,
    localhostAllowedHostnames,
    localhostAllowedOrigins,
    McpServer,
    validateHostHeader,
    validateOriginHeader,
} from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { SSEServerTransport } from '@modelcontextprotocol/server-legacy/sse';
import axios from 'axios';
import { z } from 'zod';
import { differenceInCalendarDays, format, parse, subDays } from 'date-fns';
import { toZonedTime } from 'date-fns-tz';
import {
    InterlineData,
    InterlineInfo,
    InterlineTicketData,
    Price,
    RouteStationData,
    RouteStationInfo,
    StationData,
    StationDataKeys,
    TicketData,
    TicketDataKeys,
    TicketInfo,
    TrainSearchData,
} from './types.js';

const VERSION = '0.3.11';
const API_BASE = 'https://kyfw.12306.cn';
const SEARCH_API_BASE = 'https://search.12306.cn';
const WEB_URL = 'https://www.12306.cn/index/';
const LCQUERY_INIT_URL = 'https://kyfw.12306.cn/otn/lcQuery/init';
const TICKETS_QUERY_INIT_URL = 'https://kyfw.12306.cn/otn/leftTicket/init';
const LCQUERY_PATH = await getLCQueryPath();
const TICKETS_QUERY_PATH = await getTicketQueryPath();
const MISSING_STATIONS: StationData[] = [
    {
        station_id: '@cdd',
        station_name: '成  都东',
        station_code: 'WEI',
        station_pinyin: 'chengdudong',
        station_short: 'cdd',
        station_index: '',
        code: '1707',
        city: '成都',
        r1: '',
        r2: '',
    },
];
const STATIONS: Record<string, StationData> = await getStations(); //以Code为键
const CITY_STATIONS: Record<
    string,
    { station_code: string; station_name: string }[]
> = (() => {
    const result: Record<
        string,
        { station_code: string; station_name: string }[]
    > = {};
    for (const station of Object.values(STATIONS)) {
        const city = station.city;
        if (!result[city]) {
            result[city] = [];
        }
        result[city].push({
            station_code: station.station_code,
            station_name: station.station_name,
        });
    }
    return result;
})(); //以城市名名为键，位于该城市的的所有Station列表的记录

const CITY_CODES: Record<
    string,
    { station_code: string; station_name: string }
> = (() => {
    const result: Record<
        string,
        { station_code: string; station_name: string }
    > = {};
    for (const [city, stations] of Object.entries(CITY_STATIONS)) {
        for (const station of stations) {
            if (station.station_name == city) {
                result[city] = station;
                break;
            }
        }
    }
    return result;
})(); //以城市名名为键的Station记录

const NAME_STATIONS: Record<
    string,
    { station_code: string; station_name: string }
> = (() => {
    const result: Record<
        string,
        { station_code: string; station_name: string }
    > = {};
    for (const station of Object.values(STATIONS)) {
        const station_name = station.station_name;
        result[station_name] = {
            station_code: station.station_code,
            station_name: station.station_name,
        };
    }
    return result;
})(); //以车站名为键的Station记录

const SEAT_SHORT_TYPES = {
    swz: '商务座',
    tz: '特等座',
    zy: '一等座',
    ze: '二等座',
    gr: '高软卧',
    srrb: '动卧',
    rw: '软卧',
    yw: '硬卧',
    rz: '软座',
    yz: '硬座',
    wz: '无座',
    qt: '其他',
    gg: '',
    yb: '',
};

const SEAT_TYPES = {
    '9': { name: '商务座', short: 'swz' },
    P: { name: '特等座', short: 'tz' },
    M: { name: '一等座', short: 'zy' },
    D: { name: '优选一等座', short: 'zy' },
    O: { name: '二等座', short: 'ze' },
    S: { name: '二等包座', short: 'ze' },
    '6': { name: '高级软卧', short: 'gr' },
    A: { name: '高级动卧', short: 'gr' },
    '4': { name: '软卧', short: 'rw' },
    I: { name: '一等卧', short: 'rw' },
    F: { name: '动卧', short: 'rw' },
    '3': { name: '硬卧', short: 'yw' },
    J: { name: '二等卧', short: 'yw' },
    '2': { name: '软座', short: 'rz' },
    '1': { name: '硬座', short: 'yz' },
    W: { name: '无座', short: 'wz' },
    WZ: { name: '无座', short: 'wz' },
    H: { name: '其他', short: 'qt' },
};

const DW_FLAGS = [
    '智能动车组',
    '复兴号',
    '静音车厢',
    '温馨动卧',
    '动感号',
    '支持选铺',
    '老年优惠',
];

const TRAIN_FILTERS = {
    //G(高铁/城际),D(动车),Z(直达特快),T(特快),K(快速),O(其他),F(复兴号),S(智能动车组)
    G: (ticketInfo: TicketInfo | InterlineInfo) => {
        return ticketInfo.start_train_code.startsWith('G') ||
            ticketInfo.start_train_code.startsWith('C')
            ? true
            : false;
    },
    D: (ticketInfo: TicketInfo | InterlineInfo) => {
        return ticketInfo.start_train_code.startsWith('D') ? true : false;
    },
    Z: (ticketInfo: TicketInfo | InterlineInfo) => {
        return ticketInfo.start_train_code.startsWith('Z') ? true : false;
    },
    T: (ticketInfo: TicketInfo | InterlineInfo) => {
        return ticketInfo.start_train_code.startsWith('T') ? true : false;
    },
    K: (ticketInfo: TicketInfo | InterlineInfo) => {
        return ticketInfo.start_train_code.startsWith('K') ? true : false;
    },
    O: (ticketInfo: TicketInfo | InterlineInfo) => {
        return TRAIN_FILTERS.G(ticketInfo) ||
            TRAIN_FILTERS.D(ticketInfo) ||
            TRAIN_FILTERS.Z(ticketInfo) ||
            TRAIN_FILTERS.T(ticketInfo) ||
            TRAIN_FILTERS.K(ticketInfo)
            ? false
            : true;
    },
    F: (ticketInfo: TicketInfo | InterlineInfo) => {
        if ('dw_flag' in ticketInfo) {
            return ticketInfo.dw_flag.includes('复兴号') ? true : false;
        }
        return ticketInfo.ticketList[0].dw_flag.includes('复兴号')
            ? true
            : false;
    },
    S: (ticketInfo: TicketInfo | InterlineInfo) => {
        if ('dw_flag' in ticketInfo) {
            return ticketInfo.dw_flag.includes('智能动车组') ? true : false;
        }
        return ticketInfo.ticketList[0].dw_flag.includes('智能动车组')
            ? true
            : false;
    },
};

const TIME_COMPARETOR = {
    startTime: (
        ticketInfoA: TicketInfo | InterlineInfo,
        ticketInfoB: TicketInfo | InterlineInfo
    ) => {
        const timeA = new Date(ticketInfoA.start_date);
        const timeB = new Date(ticketInfoB.start_date);
        if (timeA.getTime() != timeB.getTime()) {
            return timeA.getTime() - timeB.getTime();
        }
        const startTimeA = ticketInfoA.start_time.split(':');
        const startTimeB = ticketInfoB.start_time.split(':');
        const hourA = parseInt(startTimeA[0]);
        const hourB = parseInt(startTimeB[0]);
        if (hourA != hourB) {
            return hourA - hourB;
        }
        const minuteA = parseInt(startTimeA[1]);
        const minuteB = parseInt(startTimeB[1]);
        return minuteA - minuteB;
    },
    arriveTime: (
        ticketInfoA: TicketInfo | InterlineInfo,
        ticketInfoB: TicketInfo | InterlineInfo
    ) => {
        const timeA = new Date(ticketInfoA.arrive_date);
        const timeB = new Date(ticketInfoB.arrive_date);
        if (timeA.getTime() != timeB.getTime()) {
            return timeA.getTime() - timeB.getTime();
        }
        const arriveTimeA = ticketInfoA.arrive_time.split(':');
        const arriveTimeB = ticketInfoB.arrive_time.split(':');
        const hourA = parseInt(arriveTimeA[0]);
        const hourB = parseInt(arriveTimeB[0]);
        if (hourA != hourB) {
            return hourA - hourB;
        }
        const minuteA = parseInt(arriveTimeA[1]);
        const minuteB = parseInt(arriveTimeB[1]);
        return minuteA - minuteB;
    },
    duration: (
        ticketInfoA: TicketInfo | InterlineInfo,
        ticketInfoB: TicketInfo | InterlineInfo
    ) => {
        const lishiTimeA = ticketInfoA.lishi.split(':');
        const lishiTimeB = ticketInfoB.lishi.split(':');
        const hourA = parseInt(lishiTimeA[0]);
        const hourB = parseInt(lishiTimeB[0]);
        if (hourA != hourB) {
            return hourA - hourB;
        }
        const minuteA = parseInt(lishiTimeA[1]);
        const minuteB = parseInt(lishiTimeB[1]);
        return minuteA - minuteB;
    },
};

function parseCookies(cookies: Array<string>): Record<string, string> {
    const cookieRecord: Record<string, string> = {};
    cookies.forEach((cookie) => {
        // 提取键值对部分（去掉 Path、HttpOnly 等属性）
        const keyValuePart = cookie.split(';')[0];
        // 分割键和值
        const [key, value] = keyValuePart.split('=');
        // 存入对象
        if (key && value) {
            cookieRecord[key.trim()] = value.trim();
        }
    });
    return cookieRecord;
}

function formatCookies(cookies: Record<string, string>): string {
    return Object.entries(cookies)
        .map(([key, value]) => `${key}=${value}`)
        .join('; ');
}

async function getCookie() {
    const url = `${API_BASE}/otn/leftTicket/init`;
    try {
        const response = await fetch(url);
        const setCookieHeader = response.headers.getSetCookie();
        if (setCookieHeader) {
            return parseCookies(setCookieHeader);
        }
        return null;
    } catch (error) {
        console.error('Error making 12306 request:', error);
        return null;
    }
}

function parseStationCode(station: string): string | null {
    // 判断fromStation和toStation是中文名还是station_code，如果是中文名则转换为station_code，如果转换失败则fromStation或toStation置为null
    const regex = /^[A-Z]+$/;
    if (regex.test(station) && Object.hasOwn(STATIONS, station)) {
        return station;
    } else {
        station = station.endsWith('站')
            ? station.substring(0, station.length - 1)
            : station;
        if (Object.hasOwn(NAME_STATIONS, station)) {
            return NAME_STATIONS[station].station_code;
        }
    }
    return null;
}

type StationScope = 'auto' | 'exact' | 'city';
const stationScopeSchema = z.enum(['auto', 'exact', 'city']).default('auto');

function resolveStation(
    station: string,
    scope: StationScope
): { queryCode: string; matches: (actual: string) => boolean } | null {
    const code = parseStationCode(station);
    const name = station.endsWith('站')
        ? station.substring(0, station.length - 1)
        : station;
    const isCityName = Object.hasOwn(CITY_STATIONS, name);
    const city =
        scope === 'auto'
            ? isCityName
                ? name
                : undefined
            : scope === 'city'
              ? isCityName
                  ? name
                  : code === null
                    ? name
                    : STATIONS[code].city
              : undefined;
    if (city !== undefined && Object.hasOwn(CITY_STATIONS, city)) {
        const stations = CITY_STATIONS[city];
        const representative = Object.hasOwn(CITY_CODES, city)
            ? CITY_CODES[city].station_code
            : undefined;
        return {
            queryCode: representative ?? code ?? stations[0].station_code,
            matches: (actual) => stations.some((s) => s.station_code === actual),
        };
    }
    return code === null
        ? null
        : { queryCode: code, matches: (actual) => actual === code };
}

function parseRouteStationsData(rawData: Object[]): RouteStationData[] {
    const result: RouteStationData[] = [];
    for (const item of rawData) {
        result.push(item as RouteStationData);
    }
    return result;
}

function parseRouteStationsInfo(
    routeStationsData: RouteStationData[]
): RouteStationInfo[] {
    const result: RouteStationInfo[] = [];
    routeStationsData.forEach((routeStationData, index) => {
        if (index == 0) {
            result.push({
                train_class_name: routeStationData.train_class_name,
                service_type: routeStationData.service_type,
                end_station_name: routeStationData.end_station_name,
                station_name: routeStationData.station_name,
                station_train_code: routeStationData.station_train_code,
                arrive_time: routeStationData.arrive_time,
                start_time: routeStationData.start_time,
                lishi: routeStationData.running_time,
                arrive_day_str: routeStationData.arrive_day_str,
            });
        } else {
            result.push({
                station_name: routeStationData.station_name,
                station_train_code: routeStationData.station_train_code,
                arrive_time: routeStationData.arrive_time,
                start_time: routeStationData.start_time,
                lishi: routeStationData.running_time,
                arrive_day_str: routeStationData.arrive_day_str,
            });
        }
    });
    return result;
}

function parseTicketsData(rawData: string[]): TicketData[] {
    const result: TicketData[] = [];
    for (const item of rawData) {
        const values = item.split('|');
        const entry: Partial<TicketData> = {};
        TicketDataKeys.forEach((key, index) => {
            entry[key] = values[index];
        });
        result.push(entry as TicketData);
    }
    return result;
}

function parseTicketsInfo(
    ticketsData: TicketData[],
    map: Record<string, string>,
    date: string
): TicketInfo[] {
    const result: TicketInfo[] = [];
    for (const ticket of ticketsData) {
        const prices = extractPrices(
            ticket.yp_info_new,
            ticket.seat_discount_info,
            ticket
        );
        const dw_flag = extractDWFlags(ticket.dw_flag);
        const startHours = parseInt(ticket.start_time.split(':')[0]);
        const startMinutes = parseInt(ticket.start_time.split(':')[1]);
        const durationHours = parseInt(ticket.lishi.split(':')[0]);
        const durationMinutes = parseInt(ticket.lishi.split(':')[1]);
        const startDate = parse(date, 'yyyy-MM-dd', new Date());
        startDate.setHours(startHours, startMinutes);
        const arriveDate = new Date(startDate);
        arriveDate.setHours(
            startHours + durationHours,
            startMinutes + durationMinutes
        );
        result.push({
            train_no: ticket.train_no,
            start_date: format(startDate, 'yyyy-MM-dd'),
            arrive_date: format(arriveDate, 'yyyy-MM-dd'),
            start_train_code: ticket.station_train_code,
            start_time: ticket.start_time,
            arrive_time: ticket.arrive_time,
            lishi: ticket.lishi,
            from_station: map[ticket.from_station_telecode],
            to_station: map[ticket.to_station_telecode],
            from_station_telecode: ticket.from_station_telecode,
            to_station_telecode: ticket.to_station_telecode,
            prices: prices,
            dw_flag: dw_flag,
        });
    }
    return result;
}

/**
 * 格式化票量信息，提供语义化描述
 * @param num 票量数字或状态字符串
 * @returns 格式化后的票量描述
 */
function formatTicketStatus(num: string): string {
    // 检查是否为纯数字
    if (num.match(/^\d+$/)) {
        const count = parseInt(num);
        if (count === 0) {
            return '无票';
        } else {
            return `剩余${count}张票`;
        }
    }

    // 处理特殊状态字符串
    switch (num) {
        case '有':
        case '充足':
            return '有票';
        case '无':
        case '--':
        case '':
            return '无票';
        case '候补':
            return '无票需候补';
        default:
            return `${num}票`;
    }
}

function formatTicketsInfo(ticketsInfo: TicketInfo[]): string {
    if (ticketsInfo.length === 0) {
        return '没有查询到相关车次信息';
    }
    let result = '车次|出发站 -> 到达站|出发时间 -> 到达时间|历时\n';
    ticketsInfo.forEach((ticketInfo) => {
        let infoStr = '';
        infoStr += `${ticketInfo.start_train_code} ${ticketInfo.from_station}(telecode:${ticketInfo.from_station_telecode}) -> ${ticketInfo.to_station}(telecode:${ticketInfo.to_station_telecode}) ${ticketInfo.start_time} -> ${ticketInfo.arrive_time} 历时：${ticketInfo.lishi}`;
        ticketInfo.prices.forEach((price) => {
            const ticketStatus = formatTicketStatus(price.num);
            infoStr += `\n- ${price.seat_name}: ${ticketStatus} ${price.price}元`;
        });
        result += `${infoStr}\n`;
    });
    return result;
}

function formatTicketsInfoCSV(ticketsInfo: TicketInfo[]): string {
    if (ticketsInfo.length === 0) {
        return '没有查询到相关车次信息';
    }
    let result = '车次,出发站,到达站,出发时间,到达时间,历时,票价,特色标签\n';
    ticketsInfo.forEach((ticketInfo) => {
        let infoStr = '';
        infoStr += `${ticketInfo.start_train_code},${ticketInfo.from_station}(telecode:${ticketInfo.from_station_telecode}),${ticketInfo.to_station}(telecode:${ticketInfo.to_station_telecode}),${ticketInfo.start_time},${ticketInfo.arrive_time},${ticketInfo.lishi},[`;
        ticketInfo.prices.forEach((price) => {
            const ticketStatus = formatTicketStatus(price.num);
            infoStr += `${price.seat_name}: ${ticketStatus}${price.price}元,`;
        });
        infoStr += `],${
            ticketInfo.dw_flag.length == 0 ? '/' : ticketInfo.dw_flag.join('&')
        }`;
        result += `${infoStr}\n`;
    });
    return result;
}

function formatRouteStationsInfo(
    routeStationsInfo: RouteStationInfo[]
): string {
    let result = `${routeStationsInfo[0].station_train_code}次列车（${
        routeStationsInfo[0].train_class_name
    } ${
        routeStationsInfo[0].service_type == '0' ? '无空调' : '有空调'
    }）\n站序|车站|车次|到达时间|出发时间|历时(hh:mm)\n`;
    routeStationsInfo.forEach((routeStationInfo, index) => {
        result += `${index + 1}|${routeStationInfo.station_name}|${
            routeStationInfo.station_train_code
        }|${routeStationInfo.arrive_time}|${routeStationInfo.start_time}|${
            routeStationInfo.arrive_day_str
        } ${routeStationInfo.lishi}\n`;
    });
    return result;
}

function calculateStopDuration(departure: string, nextArrival: string): string | null {
    if (!/^\d{2}:\d{2}$/.test(departure) || !/^\d{2}:\d{2}$/.test(nextArrival)) {
        return null;
    }
    const minutes = (value: string) => {
        const [hours, mins] = value.split(':').map(Number);
        return hours * 60 + mins;
    };
    let duration = minutes(nextArrival) - minutes(departure);
    if (duration < 0) duration += 24 * 60;
    return `${String(Math.floor(duration / 60)).padStart(2, '0')}:${String(duration % 60).padStart(2, '0')}`;
}

function filterTicketsInfo<T extends TicketInfo | InterlineInfo>(
    ticketsInfo: T[],
    trainFilterFlags: string,
    earliestStartTime: number = 0,
    latestStartTime: number = 24,
    sortFlag: string = '',
    sortReverse: boolean = false,
    limitedNum: number = 0
): T[] {
    let result: T[];
    // FilterFlags过滤
    if (trainFilterFlags.length === 0) {
        result = ticketsInfo;
    } else {
        result = [];
        for (const ticketInfo of ticketsInfo) {
            for (const filter of trainFilterFlags) {
                if (
                    TRAIN_FILTERS[filter as keyof typeof TRAIN_FILTERS](
                        ticketInfo
                    )
                ) {
                    result.push(ticketInfo);
                    break;
                }
            }
        }
    }
    // startTime 过滤
    result = result.filter((ticketInfo) => {
        const startTimeHour = parseInt(ticketInfo.start_time.split(':')[0], 10);
        if (
            startTimeHour >= earliestStartTime &&
            startTimeHour < latestStartTime
        ) {
            return true;
        }
        return false;
    });

    // sort排序
    if (Object.keys(TIME_COMPARETOR).includes(sortFlag)) {
        result.sort(TIME_COMPARETOR[sortFlag as keyof typeof TIME_COMPARETOR]);
        if (sortReverse) {
            result.reverse();
        }
    }
    if (limitedNum == 0) {
        return result;
    }
    return result.slice(0, limitedNum);
}

function parseInterlinesTicketInfo(ticket: InterlineData) {
    const result: TicketInfo[] = [];
    const first = ticket.fullList[0];
    const [hours, minutes] = first.start_time.split(':').map(Number);
    const [durationHours, durationMinutes] = first.lishi.split(':').map(Number);
    const firstArrival = parse(ticket.train_date, 'yyyy-MM-dd', new Date());
    firstArrival.setHours(hours + durationHours, minutes + durationMinutes);

    for (const [index, interlineTicketData] of ticket.fullList.entries()) {
        const prices = extractPrices(
            interlineTicketData.yp_info,
            interlineTicketData.seat_discount_info,
            interlineTicketData
        );
        result.push({
            train_no: interlineTicketData.train_no,
            start_train_code: interlineTicketData.station_train_code,
            start_date: index === 0 ? ticket.train_date : ticket.middle_date,
            arrive_date: index === 0 ? format(firstArrival, 'yyyy-MM-dd') : ticket.arrive_date,
            start_time: interlineTicketData.start_time,
            arrive_time: interlineTicketData.arrive_time,
            lishi: interlineTicketData.lishi,
            from_station: interlineTicketData.from_station_name,
            to_station: interlineTicketData.to_station_name,
            from_station_telecode: interlineTicketData.from_station_telecode,
            to_station_telecode: interlineTicketData.to_station_telecode,
            prices: prices,
            dw_flag: extractDWFlags(interlineTicketData.dw_flag),
        });
    }
    return result;
}

function parseInterlinesInfo(interlineData: InterlineData[]): InterlineInfo[] {
    const result: InterlineInfo[] = [];
    for (const ticket of interlineData) {
        const interlineTickets = parseInterlinesTicketInfo(ticket);
        const [first, second] = interlineTickets;
        const lishi = extractLishi(ticket.all_lishi);
        result.push({
            lishi: lishi,
            start_time: ticket.start_time,
            start_date: ticket.train_date,
            middle_date: ticket.middle_date,
            arrive_date: ticket.arrive_date,
            arrive_time: ticket.arrive_time,
            from_station_code: first.from_station_telecode,
            from_station_name: first.from_station,
            middle_station_code: first.to_station_telecode,
            middle_station_name: first.to_station,
            end_station_code: second.to_station_telecode,
            end_station_name: second.to_station,
            start_train_code: first.start_train_code,
            first_train_no: ticket.first_train_no,
            second_train_no: ticket.second_train_no,
            train_count: ticket.train_count,
            ticketList: interlineTickets,
            same_station: first.to_station_telecode === second.from_station_telecode,
            same_train: ticket.same_train == 'Y' ? true : false,
            wait_time: ticket.wait_time,
        });
    }
    return result;
}

function formatInterlinesInfo(interlinesInfo: InterlineInfo[]): string {
    let result =
        '出发时间 -> 到达时间 | 出发车站 -> 中转车站 -> 到达车站 | 换乘标志 |换乘等待时间| 总历时\n\n';
    interlinesInfo.forEach((interlineInfo) => {
        result += `${interlineInfo.start_date} ${interlineInfo.start_time} -> ${interlineInfo.arrive_date} ${interlineInfo.arrive_time} | `;
        const middle = interlineInfo.same_station
            ? interlineInfo.middle_station_name
            : `${interlineInfo.middle_station_name} -> ${interlineInfo.ticketList[1].from_station}`;
        result += `${interlineInfo.from_station_name} -> ${middle} -> ${interlineInfo.end_station_name} | `;
        result += `${
            interlineInfo.same_train
                ? '同车换乘'
                : interlineInfo.same_station
                  ? '同站换乘'
                  : '换站换乘'
        } | ${interlineInfo.wait_time} | ${interlineInfo.lishi}\n\n`;
        result +=
            '\t' +
            formatTicketsInfo(interlineInfo.ticketList).replace(/\n/g, '\n\t');
        result += '\n';
    });
    return result;
}

function parseStationsData(rawData: string): Record<string, StationData> {
    const result: Record<string, StationData> = {};
    const dataArray = rawData.split('|');
    const dataList: string[][] = [];
    for (let i = 0; i < Math.floor(dataArray.length / 10); i++) {
        dataList.push(dataArray.slice(i * 10, i * 10 + 10));
    }
    for (const group of dataList) {
        let station: Partial<StationData> = {};
        StationDataKeys.forEach((key, index) => {
            station[key] = group[index];
        });
        if (!station.station_code) {
            continue;
        }
        result[station.station_code!] = station as StationData;
    }
    return result;
}
/**
 * 格式化历时数据为hh:mm，为比较历时做准备。
 * @param all_lishi interlineTicket中的历时数据， 形如：H小时M分钟或M分钟
 * @returns 和普通余票数据中的lishi字段一样的hh:mm格式的历时
 */
function extractLishi(all_lishi: string): string {
    const match = all_lishi.match(/(?:(\d+)小时)?(\d+?)分钟/);
    if (!match) {
        throw new Error('extractLishi失败，没有匹配到关键词');
    }
    return `${(match[1] ?? '0').padStart(2, '0')}:${match[2].padStart(2, '0')}`;
}

function extractPrices(
    yp_info: string,
    seat_discount_info: string,
    ticketData: TicketData | InterlineTicketData
): Price[] {
    const PRICE_STR_LENGTH = 10;
    const DISCOUNT_STR_LENGTH = 5;
    const prices: Price[] = [];
    const discounts: { [key: string]: number } = {};
    for (let i = 0; i < seat_discount_info.length / DISCOUNT_STR_LENGTH; i++) {
        const discount_str = seat_discount_info.slice(
            i * DISCOUNT_STR_LENGTH,
            (i + 1) * DISCOUNT_STR_LENGTH
        );
        discounts[discount_str[0]] = parseInt(discount_str.slice(1), 10);
    }

    for (let i = 0; i < yp_info.length / PRICE_STR_LENGTH; i++) {
        const price_str = yp_info.slice(
            i * PRICE_STR_LENGTH,
            (i + 1) * PRICE_STR_LENGTH
        );
        var seat_type_code;
        if (parseInt(price_str.slice(6, 10), 10) >= 3000) {
            // 根据12306的js逆向出来的，不懂。
            seat_type_code = 'W'; // 为无座
        } else if (!Object.keys(SEAT_TYPES).includes(price_str[0])) {
            seat_type_code = 'H'; // 其他坐席
        } else {
            seat_type_code = price_str[0];
        }
        const seat_type = SEAT_TYPES[seat_type_code as keyof typeof SEAT_TYPES];
        const price = parseInt(price_str.slice(1, 6), 10) / 10;
        const discount =
            seat_type_code in discounts ? discounts[seat_type_code] : null;
        prices.push({
            seat_name: seat_type.name,
            short: seat_type.short,
            seat_type_code,
            num: ticketData[
                `${seat_type.short}_num` as keyof (
                    | TicketData
                    | InterlineTicketData
                )
            ],
            price,
            discount,
        });
    }
    return prices;
}

function extractDWFlags(dw_flag_str: string): string[] {
    const dwFlagList = dw_flag_str.split('#');
    let result = [];
    if ('5' == dwFlagList[0]) {
        result.push(DW_FLAGS[0]);
    }
    if (dwFlagList.length > 1 && '1' == dwFlagList[1]) {
        result.push(DW_FLAGS[1]);
    }
    if (dwFlagList.length > 2) {
        if ('Q' == dwFlagList[2].substring(0, 1)) {
            result.push(DW_FLAGS[2]);
        } else if ('R' == dwFlagList[2].substring(0, 1)) {
            result.push(DW_FLAGS[3]);
        }
    }
    if (dwFlagList.length > 5 && 'D' == dwFlagList[5]) {
        result.push(DW_FLAGS[4]);
    }
    if (dwFlagList.length > 6 && 'z' != dwFlagList[6]) {
        result.push(DW_FLAGS[5]);
    }
    if (dwFlagList.length > 7 && 'z' != dwFlagList[7]) {
        result.push(DW_FLAGS[6]);
    }
    return result;
}

function checkDate(date: string): boolean {
    const timeZone = 'Asia/Shanghai';
    const nowInShanghai = toZonedTime(new Date(), timeZone);
    nowInShanghai.setHours(0, 0, 0, 0);
    const inputInShanghai = toZonedTime(new Date(date), timeZone);
    inputInShanghai.setHours(0, 0, 0, 0);
    return inputInShanghai >= nowInShanghai;
}

function getPresaleHint(date: string, now = new Date()): string | null {
    const today = toZonedTime(now, 'Asia/Shanghai');
    const travelDate = parse(date, 'yyyy-MM-dd', today);
    if (differenceInCalendarDays(travelDate, today) > 14) {
        const saleDate = format(subDays(travelDate, 14), 'yyyy-MM-dd');
        return `12306通常提前15天（含当天）预售车票，所选日期的车票可能尚未开售，预计于${saleDate}开售，具体起售时间因车站而异。`;
    }
    return null;
}

async function make12306Request<T>(
    url: string | URL,
    scheme: URLSearchParams = new URLSearchParams(),
    headers: Record<string, string> = {}
): Promise<T | null> {
    try {
        const response = await axios.get(url + '?' + scheme.toString(), {
            headers: headers,
        });
        return (await response.data) as T;
    } catch (error) {
        console.error('Error making 12306 request:', error);
        return null;
    }
}

async function make12306PostRequest<T>(
    url: string,
    form: URLSearchParams,
    headers: Record<string, string> = {}
): Promise<T | null> {
    try {
        const response = await axios.post(url, form.toString(), {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                ...headers,
            },
            timeout: 10_000,
        });
        return response.data as T;
    } catch (error) {
        console.error('Error making 12306 POST request:', error);
        return null;
    }
}

function createServer(): McpServer {
    return new McpServer(
        {
            name: '12306-mcp',
            version: VERSION,
        },
        {
            capabilities: {
                resources: {},
                tools: {},
            },
            instructions:
                '该服务主要用于帮助用户查询12306的车票信息、特定列车的经停站信息以及相关的车站信息。请仔细理解用户的意图，并按以下指引选择合适的接口：\n\n' +
                '**原则：**\n' +
                '*   **必要时追问**：如果用户信息不足以调用接口，请向用户追问缺失的信息。\n' +
                '*   **尽量精确需求**：尽量利用筛选功能筛选用户需要的车票信息，从而简短上下文长度。\n\n' +
                '**接口选择：**\n' +
                '*   用户明确提供车次并询问该车的“时刻表”“列车时刻”“班次时间”或完整停站时间时，优先使用 `get-train-schedule`。\n' +
                '*   用户只提供出发地、到达地和日期，询问某条线路有哪些高铁/车次时，使用 `get-tickets`；不要直接调用需要具体车次的 `get-train-schedule`。\n' +
                '*   只有当用户明确询问“经停站”“途径车站”或指定区间内的停站详情时，才使用 `get-train-route-stations`。\n\n' +
                '请根据上述指引选择接口。',
        }
    );
}

type ToolInputSchema = z.ZodRawShape;
type ToolCallback<InputSchema extends ToolInputSchema> = (
    args: z.infer<z.ZodObject<InputSchema>>
) => ReturnType<Parameters<McpServer['registerTool']>[2]>;

export const server = createServer();
const serverRegistrations: Array<(target: McpServer) => void> = [];

function registerServerFeature(registration: (target: McpServer) => void) {
    registration(server);
    serverRegistrations.push(registration);
}

function createRegisteredServer(): McpServer {
    const registeredServer = createServer();
    serverRegistrations.forEach((register) => register(registeredServer));
    return registeredServer;
}

function registerTool<InputSchema extends ToolInputSchema>(
    name: string,
    description: string,
    inputSchema: InputSchema,
    callback: ToolCallback<InputSchema>
) {
    registerServerFeature((target) => {
        target.registerTool(
            name,
            {
                description,
                inputSchema: z.object(inputSchema),
            },
            callback
        );
    });
}

interface QueryResponse {
    [key: string]: any;
    httpstatus?: string;
    data:
        | {
              [key: string]: any;
          }
        | string;
    status: boolean;
}

interface LeftTicketsQueryResponse extends QueryResponse {
    httpstatus: string;
    data: {
        [key: string]: any;
    };
    messages: string;
}

registerServerFeature((target) => {
    target.registerResource(
        'stations',
        'data://all-stations',
        {
            title: 'Stations',
            description: 'All 12306 station metadata.',
            mimeType: 'application/json',
        },
        async (uri) => ({
            contents: [{ uri: uri.href, text: JSON.stringify(STATIONS) }],
        })
    );
});

registerTool(
    'get-current-date',
    '获取当前日期，以上海时区（Asia/Shanghai, UTC+8）为准，返回格式为 "yyyy-MM-dd"。主要用于解析用户提到的相对日期（如“明天”、“下周三”），提供准确的日期输入。',
    {},
    async () => {
        try {
            const timeZone = 'Asia/Shanghai';
            const nowInShanghai = toZonedTime(new Date(), timeZone);
            const formattedDate = format(nowInShanghai, 'yyyy-MM-dd');
            return {
                content: [{ type: 'text', text: formattedDate }],
            };
        } catch (error) {
            console.error('Error getting current date:', error);
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Error: Failed to get current date.',
                    },
                ],
            };
        }
    }
);

registerTool(
    'get-stations-code-in-city',
    '通过中文城市名查询该城市 **所有** 火车站的名称及其对应的 `station_code`，结果是一个包含多个车站信息的列表。',
    {
        city: z.string().describe('中文城市名称，例如："北京", "上海"'),
    },
    async ({ city }) => {
        if (!Object.hasOwn(CITY_STATIONS, city)) {
            return {
                content: [{ type: 'text', text: 'Error: City not found. ' }],
            };
        }
        return {
            content: [
                { type: 'text', text: JSON.stringify(CITY_STATIONS[city]) },
            ],
        };
    }
);

registerTool(
    'get-station-code-of-citys',
    '通过中文城市名查询代表该城市的 `station_code`。',
    {
        citys: z
            .string()
            .describe(
                '要查询的城市，比如"北京"。若要查询多个城市，请用|分割，比如"北京|上海"。'
            ),
    },
    async ({ citys }) => {
        let result: Record<string, object> = {};
        for (const city of citys.split('|')) {
            if (!Object.hasOwn(CITY_CODES, city)) {
                result[city] = { error: '未检索到城市。' };
            } else {
                result[city] = CITY_CODES[city];
            }
        }
        return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
        };
    }
);

registerTool(
    'get-station-code-by-names',
    '通过具体的中文车站名查询其 `station_code` 和车站名。',
    {
        stationNames: z
            .string()
            .describe(
                '具体的中文车站名称，例如："北京南", "上海虹桥"。若要查询多个站点，请用|分割，比如"北京南|上海虹桥"。'
            ),
    },
    async ({ stationNames }) => {
        let result: Record<string, object> = {};
        for (let stationName of stationNames.split('|')) {
            stationName = stationName.endsWith('站')
                ? stationName.substring(0, stationName.length - 1)
                : stationName;
            if (!Object.hasOwn(NAME_STATIONS, stationName)) {
                result[stationName] = { error: '未检索到城市。' };
            } else {
                result[stationName] = NAME_STATIONS[stationName];
            }
        }
        return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
        };
    }
);

registerTool(
    'get-station-by-telecode',
    '通过车站的 `station_telecode` 查询车站的详细信息，包括名称、拼音、所属城市等。此接口主要用于在已知 `telecode` 的情况下获取更完整的车站数据，或用于特殊查询及调试目的。一般用户对话流程中较少直接触发。',
    {
        stationTelecode: z
            .string()
            .describe('车站的 `station_telecode` (3位字母编码)'),
    },
    async ({ stationTelecode }) => {
        if (!Object.hasOwn(STATIONS, stationTelecode)) {
            return {
                content: [{ type: 'text', text: 'Error: Station not found. ' }],
            };
        }
        return {
            content: [
                {
                    type: 'text',
                    text: JSON.stringify(STATIONS[stationTelecode]),
                },
            ],
        };
    }
);

registerTool(
    'get-tickets',
    '查询12306余票信息。',
    {
        date: z
            .string()
            .length(10)
            .describe(
                '查询日期，格式为 "yyyy-MM-dd"。如果用户提供的是相对日期（如“明天”），请务必先调用 `get-current-date` 接口获取当前日期，并计算出目标日期。'
            ),
        fromStation: z
            .string()
            .describe(
                '出发地的中文名或站点的 `station_code`（可通过 `get-station-code-by-names` 或 `get-station-code-of-citys` 接口查询得到）'
            ),
        toStation: z
            .string()
            .describe(
                '到达地的中文名或站点的 `station_code`（可通过 `get-station-code-by-names` 或 `get-station-code-of-citys` 接口查询得到）'
            ),
        fromScope: stationScopeSchema.describe(
            '出发地范围：auto 城市名查全城、具体站名/站码精确匹配；exact 仅指定车站；city 整座城市。'
        ),
        toScope: stationScopeSchema.describe(
            '到达地范围：auto 城市名查全城、具体站名/站码精确匹配；exact 仅指定车站；city 整座城市。'
        ),
        trainFilterFlags: z
            .string()
            .regex(/^[GDZTKOFS]*$/)
            .max(8)
            .optional()
            .default('')
            .describe(
                '车次筛选条件，默认为空，即不筛选。支持多个标志同时筛选。例如用户说“高铁票”，则应使用 "G"。可选标志：[G(高铁/城际),D(动车),Z(直达特快),T(特快),K(快速),O(其他),F(复兴号),S(智能动车组)]'
            ),
        earliestStartTime: z
            .number()
            .min(0)
            .max(24)
            .optional()
            .default(0)
            .describe('最早出发时间（0-24），默认为0。'),
        latestStartTime: z
            .number()
            .min(0)
            .max(24)
            .optional()
            .default(24)
            .describe('最迟出发时间（0-24），默认为24。'),
        sortFlag: z
            .string()
            .optional()
            .default('')
            .describe(
                '排序方式，默认为空，即不排序。仅支持单一标识。可选标志：[startTime(出发时间从早到晚), arriveTime(抵达时间从早到晚), duration(历时从短到长)]'
            ),
        sortReverse: z
            .boolean()
            .optional()
            .default(false)
            .describe(
                '是否逆向排序结果，默认为false。仅在设置了sortFlag时生效。'
            ),
        limitedNum: z
            .number()
            .min(0)
            .optional()
            .default(0)
            .describe('返回的余票数量限制，默认为0，即不限制。'),
        format: z
            .string()
            .regex(/^(text|csv|json)$/i)
            .default('text')
            .optional()
            .describe(
                '返回结果格式，默认为text，建议使用text与csv。可选标志：[text, csv, json]'
            ),
    },
    async ({
        date,
        fromStation,
        toStation,
        fromScope,
        toScope,
        trainFilterFlags,
        earliestStartTime,
        latestStartTime,
        sortFlag,
        sortReverse,
        limitedNum,
        format,
    }) => {
        // 检查日期是否早于当前日期
        if (!checkDate(date)) {
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Error: The date cannot be earlier than today.',
                    },
                ],
            };
        }
        const from = resolveStation(fromStation, fromScope);
        const to = resolveStation(toStation, toScope);
        if (from === null || to === null) {
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Error: Departure or arrival station not found.',
                    },
                ],
            };
        }
        const queryParams = new URLSearchParams({
            'leftTicketDTO.train_date': date,
            'leftTicketDTO.from_station': from.queryCode,
            'leftTicketDTO.to_station': to.queryCode,
            purpose_codes: 'ADULT',
        });
        const queryUrl = `${API_BASE}/otn/${TICKETS_QUERY_PATH}`;
        const cookies = await getCookie();
        if (cookies == null || Object.entries(cookies).length === 0) {
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Error: get cookie failed. Check your network.',
                    },
                ],
            };
        }
        const queryResponse = await make12306Request<LeftTicketsQueryResponse>(
            queryUrl,
            queryParams,
            { Cookie: formatCookies(cookies) }
        );
        if (queryResponse === null || queryResponse === undefined) {
            return {
                content: [
                    { type: 'text', text: 'Error: get tickets data failed. ' },
                ],
            };
        }
        if (
            !Array.isArray(queryResponse.data?.result) ||
            (queryResponse.data.result.length > 0 && !queryResponse.data.map)
        ) {
            return {
                content: [
                    {
                        type: 'text',
                        text: getPresaleHint(date) ?? 'Error: get tickets data failed. ',
                    },
                ],
            };
        }
        const ticketsData = parseTicketsData(queryResponse.data.result).filter(
            (ticket) =>
                from.matches(ticket.from_station_telecode) &&
                to.matches(ticket.to_station_telecode)
        );
        let ticketsInfo: TicketInfo[];
        try {
            ticketsInfo = parseTicketsInfo(
                ticketsData,
                queryResponse.data.map,
                date
            );
        } catch (error) {
            console.error('Error: parse tickets info failed. ', error);
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Error: parse tickets info failed. ',
                    },
                ],
            };
        }
        const filteredTicketsInfo = filterTicketsInfo<TicketInfo>(
            ticketsInfo,
            trainFilterFlags,
            earliestStartTime,
            latestStartTime,
            sortFlag,
            sortReverse,
            limitedNum
        );
        var formatedResult;
        switch (format) {
            case 'csv':
                formatedResult = formatTicketsInfoCSV(filteredTicketsInfo);
                break;
            case 'json':
                formatedResult = JSON.stringify(filteredTicketsInfo);
                break;
            default:
                formatedResult = formatTicketsInfo(filteredTicketsInfo);
                break;
        }
        return {
            content: [
                {
                    type: 'text',
                    text: formatedResult,
                },
            ],
        };
    }
);

interface InterlineQueryResponse extends QueryResponse {
    data:
        | {
              flag: boolean;
              result_index: number;
              middleStationList: string[];
              can_query: string;
              zd_yp_size: number;
              middleList: InterlineData[];
              zd_size: number;
              [key: string]: any;
          }
        | string;
    errorMsg: string;
}

// https://kyfw.12306.cn/lcquery/queryG?
// train_date=2025-05-10&
// from_station_telecode=CDW&
// to_station_telecode=ZGE&
// middle_station=&
// result_index=0&
// can_query=Y&
// isShowWZ=N&
// purpose_codes=00&
// channel=E  ?channel是什么用的

registerTool(
    'get-interline-tickets',
    '查询12306中转余票信息。尚且只支持查询前十条。',
    {
        date: z
            .string()
            .length(10)
            .describe(
                '查询日期，格式为 "yyyy-MM-dd"。如果用户提供的是相对日期（如“明天”），请务必先调用 `get-current-date` 接口获取当前日期，并计算出目标日期。'
            ),
        fromStation: z
            .string()
            .describe(
                '出发地的中文名或站点的 `station_code`（可通过 `get-station-code-by-names` 或 `get-station-code-of-citys` 接口查询得到）'
            ),
        toStation: z
            .string()
            .describe(
                '到达地的中文名或站点的 `station_code`（可通过 `get-station-code-by-names` 或 `get-station-code-of-citys` 接口查询得到）'
            ),
        fromScope: stationScopeSchema.describe('出发地范围：auto 城市名查全城、站名或站码精确匹配；exact 指定站；city 全城。'),
        toScope: stationScopeSchema.describe('到达地范围：auto 城市名查全城、站名或站码精确匹配；exact 指定站；city 全城。'),
        middleScope: stationScopeSchema.describe('中转范围：auto 按城市名或站点判断；exact 两段在指定站换乘；city 允许同城换站。'),
        middleStation: z
            .string()
            .optional()
            .default('')
            .describe(
                '中转地的中文或站点的 `station_code`（可通过 `get-station-code-by-names` 或 `get-station-code-of-citys` 接口查询得到）。该参数可选。'
            ),
        showWZ: z
            .boolean()
            .optional()
            .default(false)
            .describe('是否显示无座车，默认不显示无座车。'),
        trainFilterFlags: z
            .string()
            .regex(/^[GDZTKOFS]*$/)
            .max(8)
            .optional()
            .default('')
            .describe(
                '车次筛选条件，默认为空。从以下标志中选取多个条件组合[G(高铁/城际),D(动车),Z(直达特快),T(特快),K(快速),O(其他),F(复兴号),S(智能动车组)]'
            ),
        earliestStartTime: z
            .number()
            .min(0)
            .max(24)
            .optional()
            .default(0)
            .describe('最早出发时间（0-24），默认为0。'),
        latestStartTime: z
            .number()
            .min(0)
            .max(24)
            .optional()
            .default(24)
            .describe('最迟出发时间（0-24），默认为24。'),
        sortFlag: z
            .string()
            .optional()
            .default('')
            .describe(
                '排序方式，默认为空，即不排序。仅支持单一标识。可选标志：[startTime(出发时间从早到晚), arriveTime(抵达时间从早到晚), duration(历时从短到长)]'
            ),
        sortReverse: z
            .boolean()
            .optional()
            .default(false)
            .describe(
                '是否逆向排序结果，默认为false。仅在设置了sortFlag时生效。'
            ),
        limitedNum: z
            .number()
            .min(1)
            .optional()
            .default(10)
            .describe('返回的中转余票数量限制，默认为10。'),
        format: z
            .string()
            .regex(/^(text|json)$/i)
            .default('text')
            .optional()
            .describe(
                '返回结果格式，默认为text，建议使用text。可选标志：[text, json]'
            ),
    },
    async ({
        date,
        fromStation,
        toStation,
        middleStation,
        fromScope,
        toScope,
        middleScope,
        showWZ,
        trainFilterFlags,
        earliestStartTime,
        latestStartTime,
        sortFlag,
        sortReverse,
        limitedNum,
        format,
    }) => {
        // 检查日期是否早于当前日期
        if (!checkDate(date)) {
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Error: The date cannot be earlier than today.',
                    },
                ],
            };
        }
        const from = resolveStation(fromStation, fromScope);
        const to = resolveStation(toStation, toScope);
        const middle = middleStation ? resolveStation(middleStation, middleScope) : null;
        if (!from || !to || (middleStation && !middle)) {
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Error: Departure, arrival or transfer station not found.',
                    },
                ],
            };
        }
        const queryUrl = `${API_BASE}${LCQUERY_PATH}`;
        const cookies = await getCookie();
        if (cookies == null || Object.entries(cookies).length === 0) {
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Error: get cookie failed. Check your network.',
                    },
                ],
            };
        }

        const interlineTicketsInfo: InterlineInfo[] = [];
        const seenTrips = new Set<string>();
        const sortRequested = Object.hasOwn(TIME_COMPARETOR, sortFlag);
        const queryParams = new URLSearchParams({
            train_date: date,
            from_station_telecode: from.queryCode,
            to_station_telecode: to.queryCode,
            middle_station: middle?.queryCode ?? '',
            result_index: '0',
            can_query: 'Y',
            isShowWZ: showWZ ? 'Y' : 'N',
            purpose_codes: '00', // 00: 成人票 0X: 学生票
            channel: 'E', // 没搞清楚什么用
        });
        // shortcut: read at most three pages; with sortFlag the result only covers candidates read so far.
        for (let page = 0; page < 3; page++) {
            const queryResponse =
                await make12306Request<InterlineQueryResponse>(
                    queryUrl,
                    queryParams,
                    { Cookie: formatCookies(cookies) }
                );
            // 处理请求错误
            if (queryResponse === null || queryResponse === undefined) {
                return {
                    content: [
                        {
                            type: 'text',
                            text: 'Error: request interline tickets data failed. ',
                        },
                    ],
                };
            }
            // 请求成功，但查询有误
            if (
                typeof queryResponse.data === 'string' ||
                !Array.isArray(queryResponse.data?.middleList)
            ) {
                if (interlineTicketsInfo.length > 0) {
                    break;
                }
                return {
                    content: [
                        {
                            type: 'text',
                            text: getPresaleHint(date) ??
                                (queryResponse.errorMsg
                                    ? `很抱歉，未查到相关的列车余票。(${queryResponse.errorMsg})`
                                    : '很抱歉，未查到相关的列车余票。'),
                        },
                    ],
                };
            }
            const { middleList, can_query, result_index } = queryResponse.data;
            const matched: InterlineData[] = [];
            for (const ticket of middleList) {
                const legs = ticket?.fullList;
                if (!Array.isArray(legs) || legs.length !== 2) continue;
                const [first, second] = legs;
                if (!first?.to_station_telecode || !second?.from_station_telecode) continue;
                if (!from.matches(first.from_station_telecode) || !to.matches(second.to_station_telecode)) continue;
                if (middle && (!middle.matches(first.to_station_telecode) ||
                    !middle.matches(second.from_station_telecode))) continue;
                matched.push(ticket);
            }
            let pageTickets: InterlineInfo[];
            try {
                pageTickets = parseInterlinesInfo(matched);
            } catch (error) {
                return {
                    content: [
                        {
                            type: 'text',
                            text: `Error: parse tickets info failed. ${error}`,
                        },
                    ],
                };
            }
            const qualifying = filterTicketsInfo<InterlineInfo>(
                pageTickets,
                trainFilterFlags,
                earliestStartTime,
                latestStartTime
            );
            for (const trip of qualifying) {
                const key = JSON.stringify(
                    trip.ticketList.map((leg) => [
                        leg.train_no,
                        leg.start_date,
                        leg.start_time,
                        leg.from_station_telecode,
                        leg.to_station_telecode,
                    ])
                );
                if (seenTrips.has(key)) continue;
                seenTrips.add(key);
                interlineTicketsInfo.push(trip);
            }
            // 整页都被过滤时，只有游标前进才能继续查询。
            if (
                can_query !== 'Y' ||
                !(Number(result_index) > Number(queryParams.get('result_index')))
            ) {
                break;
            }
            if (!sortRequested && interlineTicketsInfo.length >= limitedNum) break;
            queryParams.set('result_index', String(result_index));
        }
        // 请求和查询都没问题
        const filteredInterlineTicketsInfo = filterTicketsInfo<InterlineInfo>(
            interlineTicketsInfo,
            '',
            0,
            24,
            sortFlag,
            sortReverse,
            limitedNum
        );
        var formatedResult;
        switch (format) {
            case 'json':
                formatedResult = JSON.stringify(filteredInterlineTicketsInfo);
                break;
            default:
                formatedResult = formatInterlinesInfo(
                    filteredInterlineTicketsInfo
                );
                break;
        }
        return {
            content: [
                {
                    type: 'text',
                    text: formatedResult,
                },
            ],
        };
    }
);

interface RouteQueryResponse extends QueryResponse {
    httpstatus: string;
    data: {
        data: RouteStationData[];
    };
    messages: [];
    validateMessages: object;
    validateMessagesShowId: string;
}

interface TrainSearchResponse extends QueryResponse {
    data: TrainSearchData[];
    errorMsg: string;
}

interface OnTimeQueryResponse {
    status: boolean;
    data?: {
        result?: string;
        flag?: boolean;
        message?: string;
    };
    message?: string;
}

function classifyOnTimeResult(result: string): 'on_time' | 'delayed' | 'unknown' {
    const text = result.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (/晚点|延误/.test(text)) return 'delayed';
    if (/正点|准点/.test(text)) return 'on_time';
    return 'unknown';
}

registerTool(
    'get-train-on-time-status',
    '查询未来约3小时内指定车站和车次的正晚点信息。结果仅供参考，准确信息以车站公告为准。',
    {
        stationName: z.string().trim().min(1).describe('查询车站，例如北京南。'),
        trainCode: z.string().trim().min(1).describe('车次，例如 G1。'),
        queryType: z
            .enum(['arrival', 'departure'])
            .default('departure')
            .optional()
            .describe('查询到达或出发正晚点，默认为 departure。'),
    },
    async ({ stationName, trainCode, queryType }) => {
        const cookies = await getCookie();
        const response = await make12306PostRequest<OnTimeQueryResponse>(
            `${API_BASE}/otn/zwdch/query`,
            new URLSearchParams({
                cxlx: queryType === 'arrival' ? '0' : '1',
                cz: stationName,
                cc: trainCode,
                czEn: encodeURIComponent(stationName).replace(/%/g, '-'),
                randCode: '',
            }),
            cookies ? { Cookie: formatCookies(cookies) } : undefined
        );
        const rawResult = response?.data?.result ?? response?.data?.message ?? response?.message ?? '';
        const result = {
            stationName,
            trainCode,
            queryType: queryType ?? 'departure',
            status: response?.status ? classifyOnTimeResult(rawResult) : 'unknown',
            providerResult: response?.data?.result ?? null,
            providerFlag: response?.data?.flag ?? null,
            rawMessage:
                response?.data?.message?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() ||
                rawResult.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() ||
                null,
            checkedAt: new Date().toISOString(),
            limitation: '官方查询仅提供未来约3小时信息，结果仅供参考。',
        };
        return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
        };
    }
);

async function queryTrainSchedule(
    trainCode: string,
    departDate: string
): Promise<RouteStationInfo[] | null> {
    const searchResponse = await make12306Request<TrainSearchResponse>(
        `${SEARCH_API_BASE}/search/v1/train/search`,
        new URLSearchParams({
            keyword: trainCode,
            date: departDate.replaceAll('-', ''),
        })
    );
    if (!searchResponse?.data?.length) return null;

    const searchData = searchResponse.data[0];
    const cookies = await getCookie();
    if (!cookies || Object.keys(cookies).length === 0) return null;
    const queryResponse = await make12306Request<RouteQueryResponse>(
        `${API_BASE}/otn/queryTrainInfo/query`,
        new URLSearchParams({
            'leftTicketDTO.train_no': searchData.train_no,
            'leftTicketDTO.train_date': departDate,
            rand_code: '',
        }),
        { Cookie: formatCookies(cookies) }
    );
    if (!queryResponse?.data?.data) return null;
    const stations = parseRouteStationsInfo(queryResponse.data.data);
    return stations.length > 0 ? stations : null;
}

registerTool(
    'get-train-schedule',
    '【指定车次时刻表接口】仅当用户已提供具体车次，并询问该车的“时刻表”“列车时刻”“班次时间”或完整停站时间时使用本工具。不要用本工具直接查询“北京到上海有哪些高铁”这类路线级车次列表；此类请求应先使用 `get-tickets`。查询指定车次在指定日期的完整计划时刻表，包括始发站、终到站、经停站、到达时间、出发时间和停留时长。',
    {
        trainCode: z.string().trim().min(1).describe('车次，例如 G1。'),
        departDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .describe('列车出发日期，格式为 yyyy-MM-dd。'),
        stationName: z.string().trim().optional().describe('可选，指定车站时标记该站是否经停。'),
    },
    async ({ trainCode, departDate, stationName }) => {
        const routeStationsInfo = await queryTrainSchedule(trainCode, departDate);
        if (!routeStationsInfo) {
            return { content: [{ type: 'text', text: '很抱歉，未查询到对应车次时刻表。' }] };
        }
        const target = stationName?.replace(/站$/, '');
        const stations = routeStationsInfo.map((station, index, all) => ({
            ...station,
            stationIndex: index + 1,
            isTargetStation: target
                ? station.station_name.replace(/站$/, '') === target
                : undefined,
            stopDuration:
                index < all.length - 1
                    ? calculateStopDuration(station.start_time, all[index + 1].arrive_time)
                    : null,
        }));
        const result = { trainCode, departDate, stationName: stationName ?? null, stations };
        return {
            content: [{ type: 'text', text: formatRouteStationsInfo(routeStationsInfo) }],
            structuredContent: result,
        };
    }
);

registerTool(
    'get-train-route-stations',
    '【经停站详情接口】仅当用户明确询问“经停站”“途径车站”或指定区间内的停站详情时使用。用户只说“时刻表”“列车时刻”或“班次时间”时不要使用本工具，应优先调用 `get-train-schedule`。',
    {
        trainCode: z
            .string()
            .describe('要查询的车次 `train_code`，例如"G1033"。'),
        departDate: z
            .string()
            .length(10)
            .describe(
                '列车出发的日期 (格式: yyyy-MM-dd)。如果用户提供的是相对日期，请务必先调用 `get-current-date` 解析。'
            ),
        format: z
            .string()
            .regex(/^(text|json)$/i)
            .default('text')
            .optional()
            .describe(
                '返回结果格式，默认为text，建议使用text。可选标志：[text, json]'
            ),
    },
    async ({ trainCode, departDate, format }) => {
        const searchParams = new URLSearchParams({
            keyword: trainCode,
            date: departDate.replaceAll('-', ''),
        });
        const searchUrl = `${SEARCH_API_BASE}/search/v1/train/search`;
        const searchResponse = await make12306Request<TrainSearchResponse>(
            searchUrl,
            searchParams
        );
        if (searchResponse?.data == null || searchResponse.data.length == 0) {
            return {
                content: [
                    {
                        type: 'text',
                        text: '很抱歉，未查询到对应车次。',
                    },
                ],
            };
        }

        const searchData = searchResponse.data[0];
        const queryParams = new URLSearchParams({
            'leftTicketDTO.train_no': searchData.train_no,
            'leftTicketDTO.train_date': departDate,
            rand_code: '',
        });
        const queryUrl = `${API_BASE}/otn/queryTrainInfo/query`;
        const cookies = await getCookie();
        if (cookies == null || Object.entries(cookies).length === 0) {
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Error: get cookie failed. Check your network.',
                    },
                ],
            };
        }
        const queryResponse = await make12306Request<RouteQueryResponse>(
            queryUrl,
            queryParams,
            { Cookie: formatCookies(cookies) }
        );
        if (queryResponse == null || queryResponse.data == undefined) {
            return {
                content: [
                    {
                        type: 'text',
                        text: 'Error: get train route stations failed. ',
                    },
                ],
            };
        }
        const routeStationsData = queryResponse.data.data;
        if (routeStationsData == null) {
            return {
                content: [
                    { type: 'text', text: '未查询到相关车次信息。' },
                ],
            };
        }
        const routeStationsInfo =
            parseRouteStationsInfo(routeStationsData);
        if (routeStationsInfo.length == 0) {
            return {
                content: [{ type: 'text', text: '未查询到相关车次信息。' }],
            };
        }
        var formatedResult;
        switch (format) {
            case 'json':
                formatedResult = JSON.stringify(routeStationsInfo);
                break;
            default:
                formatedResult = formatRouteStationsInfo(routeStationsInfo);
                break;
        }
        return {
            content: [{ type: 'text', text: formatedResult }],
        };
    }
);

async function getStations(): Promise<Record<string, StationData>> {
    const html = await make12306Request<string>(WEB_URL);
    if (html == null) {
        throw new Error('Error: get 12306 web page failed.');
    }
    const match = html.match('.(/script/core/common/station_name.+?.js)');
    if (match == null) {
        throw new Error('Error: get station name js file failed.');
    }
    const stationNameJSFilePath = match[0];
    const stationNameJS = await make12306Request<string>(
        new URL(stationNameJSFilePath, WEB_URL)
    );
    if (stationNameJS == null) {
        throw new Error('Error: get station name js file failed.');
    }
    const rawData = stationNameJS.replace('var station_names =\'', '').replace('\';', '');
    const stationsData = parseStationsData(rawData);
    // 加上缺失的车站信息
    for (const station of MISSING_STATIONS) {
        if (!stationsData[station.station_code]) {
            stationsData[station.station_code] = station;
        }
    }
    return stationsData;
}

async function getTicketQueryPath(): Promise<string> {
    const html = await make12306Request<string>(TICKETS_QUERY_INIT_URL, new URLSearchParams());
    if (html == null) {
        throw new Error('Error: get 12306 web page failed.');
    }
    const match = html.match(/ var CLeftTicketUrl = '(.+?)'/);
    if (match == null) {
        throw new Error('Error: get station name js file failed.');
    }
    return match[1];
}

async function getLCQueryPath(): Promise<string> {
    const html = await make12306Request<string>(LCQUERY_INIT_URL, new URLSearchParams(), 
        {
            "Accept-Language": "zh-CN,zh;q=0.9,zh-TW;q=0.8,zh-HK;q=0.7,en-US;q=0.6,en;q=0.5"
        }
    );
    if (html == null) {
        throw new Error('Error: get 12306 web page failed.');
    }
    const match = html.match(/ var lc_search_url = '(.+?)'/);
    if (match == null) {
        throw new Error('Error: get station name js file failed.');
    }
    return match[1];
}

interface HttpServerOptions {
    host?: string;
    port?: string | number;
    allowedHosts?: string[];
    allowedOrigins?: string[];
}

const DEFAULT_HTTP_PORT = 8080;
const MCP_HTTP_PATH = '/mcp';
const SSE_PATH = '/sse';
const SSE_MESSAGE_PATH = '/message';

function sendTextResponse(
    res: ServerResponse,
    statusCode: number,
    message: string
) {
    res.writeHead(statusCode, {
        'content-type': 'text/plain; charset=utf-8',
    });
    res.end(message);
}

function validateHttpRequest(
    req: IncomingMessage,
    res: ServerResponse,
    allowedHostnames: string[],
    allowedOriginHostnames: string[]
): boolean {
    const hostValidation = validateHostHeader(
        req.headers.host,
        allowedHostnames
    );
    const originValidation = validateOriginHeader(
        req.headers.origin,
        allowedOriginHostnames
    );
    const message = !hostValidation.ok
        ? hostValidation.message
        : !originValidation.ok
          ? originValidation.message
          : undefined;
    if (message === undefined) {
        return true;
    }
    res.writeHead(403, { 'content-type': 'application/json' });
    res.end(
        JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32000, message },
            id: null,
        })
    );
    return false;
}

async function startMcpHttpServer({
    host,
    port,
    allowedHosts,
    allowedOrigins,
}: HttpServerOptions): Promise<void> {
    const configuredPort = port ?? (process.env.PORT?.trim() || DEFAULT_HTTP_PORT);
    const listenPort = Number(configuredPort);
    if (!Number.isInteger(listenPort) || listenPort < 0 || listenPort > 65535) {
        throw new Error(`Invalid port: ${configuredPort}`);
    }

    const streamableHandler = createMcpHandler(
        async () => createRegisteredServer(),
        {
            onerror: (error) => console.error('MCP HTTP transport error:', error),
        }
    );
    const handleStreamableHttp = toNodeHandler(streamableHandler, {
        onerror: (error) => console.error('MCP HTTP adapter error:', error),
    });
    const sseTransports = new Map<string, SSEServerTransport>();
    const allowedHostnames = Array.from(
        new Set([...localhostAllowedHostnames(), ...(allowedHosts ?? [])])
    );
    const allowedOriginHostnames = Array.from(
        new Set([...localhostAllowedOrigins(), ...(allowedOrigins ?? [])])
    );

    const httpServer = createHttpServer((req, res) => {
        void (async () => {
            if (
                !validateHttpRequest(
                    req,
                    res,
                    allowedHostnames,
                    allowedOriginHostnames
                )
            ) {
                return;
            }
            const url = new URL(req.url ?? '/', 'http://localhost');
            const path = url.pathname.replace(/\/$/, '');
            if (path === MCP_HTTP_PATH) {
                await handleStreamableHttp(req, res);
                return;
            }
            if (path === SSE_PATH && req.method === 'GET') {
                const transport = new SSEServerTransport(SSE_MESSAGE_PATH, res);
                sseTransports.set(transport.sessionId, transport);
                transport.onclose = () => {
                    sseTransports.delete(transport.sessionId);
                };
                transport.onerror = (error) =>
                    console.error('MCP SSE transport error:', error);
                await createRegisteredServer().connect(transport);
                return;
            }
            if (path === SSE_MESSAGE_PATH && req.method === 'POST') {
                const sessionId = url.searchParams.get('sessionId');
                const transport =
                    sessionId === null ? undefined : sseTransports.get(sessionId);
                if (transport === undefined) {
                    sendTextResponse(res, 404, 'SSE session not found.');
                    return;
                }
                await transport.handlePostMessage(req, res);
                return;
            }
            sendTextResponse(res, 404, 'Not found.');
        })().catch((error) => {
            console.error('MCP HTTP server error:', error);
            if (!res.headersSent) {
                sendTextResponse(res, 500, 'Internal server error.');
            } else {
                res.end();
            }
        });
    });

    await new Promise<void>((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(listenPort, host ?? 'localhost', () => {
            httpServer.off('error', reject);
            resolve();
        });
    });

    const address = httpServer.address() as AddressInfo;
    const publicHost = host ?? 'localhost';
    const baseUrl = `http://${publicHost}:${address.port}`;
    console.error(`12306 MCP Server running on HTTP ${baseUrl}${MCP_HTTP_PATH}`);
    console.error(`12306 MCP Server running on SSE ${baseUrl}${SSE_PATH}`);
}

async function init() {}

program
    .name('mcp-server-12306')
    .description('MCP server for 12306')
    .version(VERSION)
    .option(
        '--host <host>',
        'host to bind server to. Default is localhost. Use 0.0.0.0 to bind to all interfaces.'
    )
    .option('--port <port>', 'HTTP and SSE port. Defaults to PORT or 8080.')
    .option(
        '--allowed-host <hostname...>',
        'additional allowed Host header hostname(s), without ports.'
    )
    .option(
        '--allowed-origin <hostname...>',
        'allowed Origin hostnames without schemes or ports. Configure CORS at the reverse proxy.'
    )
    .action(async (options) => {
        try {
            await init();
            if (options.port || options.host) {
                await startMcpHttpServer({
                    host: options.host,
                    port: options.port,
                    allowedHosts: options.allowedHost,
                    allowedOrigins: options.allowedOrigin,
                });
            } else {
                serveStdio(() => createRegisteredServer());
                console.error('12306 MCP Server running on stdio @Joooook');
            }
        } catch (error) {
            console.error('Fatal error in main():', error);
            process.exit(1);
        }
    });

program.parse();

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
import { format, parse } from 'date-fns';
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

const VERSION = '0.3.10';
const API_BASE = 'https://kyfw.12306.cn';
const SEARCH_API_BASE = 'https://search.12306.cn';
const WEB_URL = 'https://www.12306.cn/index/';
const LCQUERY_INIT_URL = 'https://kyfw.12306.cn/otn/lcQuery/init';
const TICKETS_QUERY_INIT_URL = 'https://kyfw.12306.cn/otn/leftTicket/init';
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
let STATIONS: Record<string, StationData> = {}; //以Code为键
let CITY_STATIONS: Record<
    string,
    { station_code: string; station_name: string }[]
> = {}; //以城市名名为键，位于该城市的的所有Station列表的记录

let CITY_CODES: Record<
    string,
    { station_code: string; station_name: string }
> = {}; //以城市名名为键的Station记录

let NAME_STATIONS: Record<
    string,
    { station_code: string; station_name: string }
> = {}; //以车站名为键的Station记录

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

let lcQueryPath: string | null = null;
let ticketsQueryPath: string | null = null;
let initializationPromise: Promise<void> | null = null;
let initializedAt = 0;
let lastInitializationError: string | null = null;
const INITIALIZATION_TTL_MS = 30 * 60 * 1000;

function rebuildStationIndexes(): void {
    const cityStations: Record<
        string,
        { station_code: string; station_name: string }[]
    > = {};
    const cityCodes: Record<
        string,
        { station_code: string; station_name: string }
    > = {};
    const nameStations: Record<
        string,
        { station_code: string; station_name: string }
    > = {};

    for (const station of Object.values(STATIONS)) {
        const city = station.city;
        cityStations[city] ??= [];
        cityStations[city].push({
            station_code: station.station_code,
            station_name: station.station_name,
        });
        nameStations[station.station_name] = {
            station_code: station.station_code,
            station_name: station.station_name,
        };
    }

    for (const [city, stations] of Object.entries(cityStations)) {
        const cityStation = stations.find(
            (station) => station.station_name === city
        );
        if (cityStation) cityCodes[city] = cityStation;
    }

    CITY_STATIONS = cityStations;
    CITY_CODES = cityCodes;
    NAME_STATIONS = nameStations;
}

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
        const response = await fetch(url, {
            signal: AbortSignal.timeout(10_000),
        });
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
    if (regex.test(station) && Object.keys(STATIONS).includes(station)) {
        return station;
    } else {
        station = station.endsWith('站')
            ? station.substring(0, station.length - 1)
            : station;
        if (Object.keys(NAME_STATIONS).includes(station)) {
            return NAME_STATIONS[station].station_code;
        }
    }
    return null;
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
    map: Record<string, string>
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
        const startDate = parse(
            ticket.start_train_date,
            'yyyyMMdd',
            new Date()
        );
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
    const toMinutes = (value: string) => {
        const [hours, minutes] = value.split(':').map(Number);
        return hours * 60 + minutes;
    };
    let duration = toMinutes(nextArrival) - toMinutes(departure);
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

function parseInterlinesTicketInfo(
    interlineTicketsData: InterlineTicketData[]
) {
    const result: TicketInfo[] = [];
    for (const interlineTicketData of interlineTicketsData) {
        const prices = extractPrices(
            interlineTicketData.yp_info,
            interlineTicketData.seat_discount_info,
            interlineTicketData
        );
        const startHours = parseInt(
            interlineTicketData.start_time.split(':')[0]
        );
        const startMinutes = parseInt(
            interlineTicketData.start_time.split(':')[1]
        );
        const durationHours = parseInt(interlineTicketData.lishi.split(':')[0]);
        const durationMinutes = parseInt(
            interlineTicketData.lishi.split(':')[1]
        );
        const startDate = parse(
            interlineTicketData.start_train_date,
            'yyyyMMdd',
            new Date()
        );
        startDate.setHours(startHours, startMinutes);
        const arriveDate = new Date(startDate);
        arriveDate.setHours(
            startHours + durationHours,
            startMinutes + durationMinutes
        );
        result.push({
            train_no: interlineTicketData.train_no,
            start_train_code: interlineTicketData.station_train_code,
            start_date: format(startDate, 'yyyy-MM-dd'),
            arrive_date: format(arriveDate, 'yyyy-MM-dd'),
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
        const interlineTickets = parseInterlinesTicketInfo(ticket.fullList);
        const lishi = extractLishi(ticket.all_lishi);
        result.push({
            lishi: lishi,
            start_time: ticket.start_time,
            start_date: ticket.train_date,
            middle_date: ticket.middle_date,
            arrive_date: ticket.arrive_date,
            arrive_time: ticket.arrive_time,
            from_station_code: ticket.from_station_code,
            from_station_name: ticket.from_station_name,
            middle_station_code: ticket.middle_station_code,
            middle_station_name: ticket.middle_station_name,
            end_station_code: ticket.end_station_code,
            end_station_name: ticket.end_station_name,
            start_train_code: interlineTickets[0].start_train_code,
            first_train_no: ticket.first_train_no,
            second_train_no: ticket.second_train_no,
            train_count: ticket.train_count,
            ticketList: interlineTickets,
            same_station: ticket.same_station == '0' ? true : false,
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
        result += `${interlineInfo.from_station_name} -> ${interlineInfo.middle_station_name} -> ${interlineInfo.end_station_name} | `;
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
    if (!match[1]) {
        return `00:${match[2]}`;
    }
    return `${match[1].padStart(2, '0')}:${match[2]}`;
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

function isRealDate(date: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const [year, month, day] = date.split('-').map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return (
        parsed.getUTCFullYear() === year &&
        parsed.getUTCMonth() === month - 1 &&
        parsed.getUTCDate() === day
    );
}

const dateSchema = z
    .string()
    .refine(isRealDate, '日期必须是有效的 yyyy-MM-dd 日期');
const sortSchema = z
    .enum(['', 'startTime', 'arriveTime', 'duration'])
    .default('')
    .optional();
const formatSchema = z.enum(['text', 'csv', 'json']).default('text').optional();

async function make12306Request<T>(
    url: string | URL,
    scheme: URLSearchParams = new URLSearchParams(),
    headers: Record<string, string> = {}
): Promise<T | null> {
    const requestUrl = `${url.toString()}?${scheme.toString()}`;
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const response = await axios.get(requestUrl, {
                headers,
                timeout: 10_000,
                validateStatus: (status) => status >= 200 && status < 300,
            });
            return response.data as T;
        } catch (error) {
            const retryable =
                axios.isAxiosError(error) &&
                (error.code === 'ECONNABORTED' ||
                    error.code === 'ETIMEDOUT' ||
                    !error.response ||
                    error.response.status >= 500);
            if (!retryable || attempt === maxAttempts) {
                const reason = axios.isAxiosError(error)
                    ? error.code ?? `HTTP_${error.response?.status ?? 'ERROR'}`
                    : 'UNKNOWN_ERROR';
                console.error(`12306 request failed (${reason})`, {
                    url: new URL(requestUrl).pathname,
                    attempt,
                });
                return null;
            }
            await new Promise((resolve) =>
                setTimeout(resolve, 250 * 2 ** (attempt - 1))
            );
        }
    }
    return null;
}

async function ensureInitialized(): Promise<void> {
    if (
        initializationPromise &&
        (initializedAt === 0 || Date.now() - initializedAt < INITIALIZATION_TTL_MS)
    ) {
        return initializationPromise;
    }

    initializationPromise = (async () => {
        const [stations, loadedLCQueryPath, loadedTicketsQueryPath] =
            await Promise.all([
                getStations(),
                getLCQueryPath(),
                getTicketQueryPath(),
            ]);
        STATIONS = stations;
        lcQueryPath = loadedLCQueryPath;
        ticketsQueryPath = loadedTicketsQueryPath;
        rebuildStationIndexes();
        initializedAt = Date.now();
        lastInitializationError = null;
    })();

    try {
        await initializationPromise;
    } catch (error) {
        initializationPromise = null;
        initializedAt = 0;
        lastInitializationError =
            error instanceof Error ? error.message : 'Unknown initialization error';
        throw error;
    }
}

function stationMatches(query: string, station: StationData): number {
    const normalized = query.trim().toLowerCase().replace(/站$/, '');
    const name = station.station_name.toLowerCase();
    const pinyin = station.station_pinyin.toLowerCase();
    const short = station.station_short.toLowerCase();
    if (name === normalized) return 100;
    if (short === normalized) return 90;
    if (pinyin === normalized) return 85;
    if (name.startsWith(normalized)) return 70;
    if (pinyin.startsWith(normalized)) return 60;
    if (short.startsWith(normalized)) return 50;
    if (name.includes(normalized)) return 40;
    if (pinyin.includes(normalized)) return 30;
    return 0;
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
    'get-service-status',
    '检查 12306 MCP 服务自身状态、初始化状态和车站数据缓存状态，不会触发上游查询。',
    {},
    async () => {
        const now = Date.now();
        const state =
            initializedAt > 0 && now - initializedAt < INITIALIZATION_TTL_MS
                ? 'ready'
                : initializationPromise
                  ? 'initializing'
                  : lastInitializationError
                    ? 'error'
                    : 'not_initialized';
        const result = {
            serverVersion: VERSION,
            initializationState: state,
            stationCount: Object.keys(STATIONS).length,
            cacheExpiresAt:
                initializedAt > 0
                    ? new Date(initializedAt + INITIALIZATION_TTL_MS).toISOString()
                    : null,
            lastInitializationError: lastInitializationError,
            checkedAt: new Date(now).toISOString(),
        };
        return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
        };
    }
);

registerTool(
    'search-stations',
    '按中文名称、拼音或简称模糊搜索车站，返回有限数量的候选车站。存在多个候选时请让用户确认。',
    {
        query: z.string().trim().min(1).describe('车站名称、拼音或简称，例如“北京南”或“bjn”。'),
        limit: z.number().int().min(1).max(20).default(10).optional(),
    },
    async ({ query, limit }) => {
        await ensureInitialized();
        const matches = Object.values(STATIONS)
            .map((station) => ({ station, score: stationMatches(query, station) }))
            .filter(({ score }) => score > 0)
            .sort(
                (a, b) =>
                    b.score - a.score ||
                    a.station.station_name.localeCompare(b.station.station_name)
            )
            .slice(0, limit)
            .map(({ station, score }) => ({
                stationName: station.station_name,
                city: station.city,
                stationCode: station.station_code,
                pinyin: station.station_pinyin,
                shortName: station.station_short,
                matchScore: score,
            }));
        const result = { query, matches, requiresConfirmation: matches.length > 1 };
        return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
        };
    }
);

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
        await ensureInitialized();
        if (!(city in CITY_STATIONS)) {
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
        await ensureInitialized();
        let result: Record<string, object> = {};
        for (const city of citys.split('|')) {
            if (!(city in CITY_CODES)) {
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
        await ensureInitialized();
        let result: Record<string, object> = {};
        for (let stationName of stationNames.split('|')) {
            stationName = stationName.endsWith('站')
                ? stationName.substring(0, stationName.length - 1)
                : stationName;
            if (!(stationName in NAME_STATIONS)) {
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
        await ensureInitialized();
        if (!STATIONS[stationTelecode]) {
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
        date: dateSchema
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
        sortFlag: sortSchema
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
        format: formatSchema
            .describe(
                '返回结果格式，默认为text，建议使用text与csv。可选标志：[text, csv, json]'
            ),
    },
    async ({
        date,
        fromStation,
        toStation,
        trainFilterFlags,
        earliestStartTime,
        latestStartTime,
        sortFlag,
        sortReverse,
        limitedNum,
        format,
    }) => {
        await ensureInitialized();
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
        const fromStationResult = parseStationCode(fromStation);
        const toStationResult = parseStationCode(toStation);
        if (fromStationResult === null || toStationResult === null) {
            return {
                content: [
                    {
                        type: 'text',
                        text: `Error: Station not found. FromStationResult: ${fromStationResult}, ToStationResult: ${toStationResult}.`,
                    },
                ],
            };
        }
        fromStation = fromStationResult;
        toStation = toStationResult;
        const queryParams = new URLSearchParams({
            'leftTicketDTO.train_date': date,
            'leftTicketDTO.from_station': fromStation,
            'leftTicketDTO.to_station': toStation,
            purpose_codes: 'ADULT',
        });
        const queryUrl = `${API_BASE}/otn/${ticketsQueryPath!}`;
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
        const ticketsData = parseTicketsData(queryResponse.data.result);
        let ticketsInfo: TicketInfo[];
        try {
            ticketsInfo = parseTicketsInfo(ticketsData, queryResponse.data.map);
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
        let formatedResult: string;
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
            structuredContent: {
                date,
                fromStation,
                toStation,
                trainFilterFlags,
                queriedAt: new Date().toISOString(),
                trains: filteredTicketsInfo,
            },
        };
    }
);

registerTool(
    'get-ticket-summary',
    '查询12306余票并返回适合对话展示的精简车次摘要，包含车次、时间、历时和主要座位余票。',
    {
        date: dateSchema.describe('查询日期，格式为 yyyy-MM-dd。'),
        fromStation: z.string().describe('出发城市或车站名称，也可使用 station_code。'),
        toStation: z.string().describe('到达城市或车站名称，也可使用 station_code。'),
        trainFilterFlags: z
            .string()
            .regex(/^[GDZTKOFS]*$/)
            .max(8)
            .default('')
            .optional()
            .describe('车次筛选标志，例如 G 表示高铁/城际。'),
        limit: z.number().int().min(1).max(50).default(10).optional(),
    },
    async ({ date, fromStation, toStation, trainFilterFlags, limit }) => {
        await ensureInitialized();
        if (!checkDate(date)) {
            return { content: [{ type: 'text', text: 'Error: The date cannot be earlier than today.' }] };
        }
        const fromCode = parseStationCode(fromStation);
        const toCode = parseStationCode(toStation);
        if (!fromCode || !toCode) {
            return { content: [{ type: 'text', text: 'Error: Station not found.' }] };
        }
        const queryParams = new URLSearchParams({
            'leftTicketDTO.train_date': date,
            'leftTicketDTO.from_station': fromCode,
            'leftTicketDTO.to_station': toCode,
            purpose_codes: 'ADULT',
        });
        const cookies = await getCookie();
        if (!cookies || Object.keys(cookies).length === 0) {
            return { content: [{ type: 'text', text: 'Error: get cookie failed. Check your network.' }] };
        }
        const queryResponse = await make12306Request<LeftTicketsQueryResponse>(
            `${API_BASE}/otn/${ticketsQueryPath!}`,
            queryParams,
            { Cookie: formatCookies(cookies) }
        );
        if (!queryResponse || typeof queryResponse.data === 'string') {
            return { content: [{ type: 'text', text: '很抱歉，未查到相关的列车余票。' }] };
        }
        let ticketsInfo: TicketInfo[];
        try {
            ticketsInfo = parseTicketsInfo(
                parseTicketsData(queryResponse.data.result),
                queryResponse.data.map
            );
        } catch {
            return { content: [{ type: 'text', text: 'Error: parse tickets info failed.' }] };
        }
        const filtered = filterTicketsInfo(
            ticketsInfo,
            trainFilterFlags ?? '',
            0,
            24,
            'startTime',
            false,
            limit
        );
        const summaries = filtered.map((ticket) => ({
            trainCode: ticket.start_train_code,
            fromStation: ticket.from_station,
            toStation: ticket.to_station,
            startDate: ticket.start_date,
            startTime: ticket.start_time,
            arriveDate: ticket.arrive_date,
            arriveTime: ticket.arrive_time,
            duration: ticket.lishi,
            seats: ticket.prices
                .filter((price) => price.num && !['无', '--'].includes(price.num))
                .map((price) => ({ name: price.seat_name, available: price.num, price: price.price })),
        }));
        const text = summaries.length
            ? summaries
                  .map((item) => `${item.trainCode} ${item.startTime} -> ${item.arriveTime}（${item.duration}）`)
                  .join('\n')
            : '未查询到符合条件的车次。';
        const result = { date, fromStation, toStation, trains: summaries };
        return { content: [{ type: 'text', text }], structuredContent: result };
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
        date: dateSchema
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
        sortFlag: sortSchema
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
        format: z.enum(['text', 'json']).default('text').optional()
            .describe(
                '返回结果格式，默认为text，建议使用text。可选标志：[text, json]'
            ),
    },
    async ({
        date,
        fromStation,
        toStation,
        middleStation,
        showWZ,
        trainFilterFlags,
        earliestStartTime,
        latestStartTime,
        sortFlag,
        sortReverse,
        limitedNum,
        format,
    }) => {
        await ensureInitialized();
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
        const fromStationResult = parseStationCode(fromStation);
        const toStationResult = parseStationCode(toStation);
        const middleStationResult = parseStationCode(middleStation);
        if (
            fromStationResult === null ||
            toStationResult === null ||
            (middleStation !== '' && middleStationResult === null)
        ) {
            return {
                content: [
                    {
                        type: 'text',
                        text: `Error: Station not found. FromStationResult: ${fromStationResult}, ToStationResult: ${toStationResult}, MiddleStationResult: ${middleStationResult}`,
                    },
                ],
            };
        }
        fromStation = fromStationResult;
        toStation = toStationResult;
        middleStation = middleStationResult ? middleStationResult : '';
        const queryUrl = `${API_BASE}${lcQueryPath!}`;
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

        var interlineData: InterlineData[] = [];
        const queryParams = new URLSearchParams({
            train_date: date,
            from_station_telecode: fromStation,
            to_station_telecode: toStation,
            middle_station: middleStation,
            result_index: '0',
            can_query: 'Y',
            isShowWZ: showWZ ? 'Y' : 'N',
            purpose_codes: '00', // 00: 成人票 0X: 学生票
            channel: 'E', // 没搞清楚什么用
        });
        while (interlineData.length < limitedNum) {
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
            if (typeof queryResponse.data == 'string') {
                return {
                    content: [
                        {
                            type: 'text',
                            text: `很抱歉，未查到相关的列车余票。(${queryResponse.errorMsg})`,
                        },
                    ],
                };
            }
            interlineData = interlineData.concat(queryResponse.data.middleList);
            if (queryResponse.data.can_query == 'N') {
                break;
            }
            queryParams.set(
                'result_index',
                queryResponse.data.result_index.toString()
            );
        }
        // 请求和查询都没问题
        let interlineTicketsInfo: InterlineInfo[];
        try {
            interlineTicketsInfo = parseInterlinesInfo(interlineData);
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
        const filteredInterlineTicketsInfo = filterTicketsInfo<InterlineInfo>(
            interlineTicketsInfo,
            trainFilterFlags,
            earliestStartTime,
            latestStartTime,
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

registerTool(
    'get-train-operating-days',
    '判断指定车次在指定日期是否有可查询的运行信息。',
    {
        trainCode: z.string().trim().min(1).describe('车次，例如 G1。'),
        date: dateSchema.describe('查询日期，格式为 yyyy-MM-dd。'),
    },
    async ({ trainCode, date }) => {
        const response = await make12306Request<TrainSearchResponse>(
            `${SEARCH_API_BASE}/search/v1/train/search`,
            new URLSearchParams({ keyword: trainCode, date: date.replaceAll('-', '') })
        );
        const matches = response?.data ?? [];
        const result = {
            trainCode,
            date,
            operating: matches.length > 0,
            matchedTrain: matches[0]?.station_train_code ?? null,
        };
        return {
            content: [{ type: 'text', text: result.operating ? `${trainCode} 在 ${date} 有运行信息。` : `${trainCode} 在 ${date} 未查询到运行信息。` }],
            structuredContent: result,
        };
    }
);

registerTool(
    'filter-tickets',
    '对已经获取的车次结果进行本地二次筛选和排序，不访问 12306 上游。',
    {
        tickets: z.array(z.object({
            trainCode: z.string(),
            startTime: z.string(),
            arriveTime: z.string(),
            duration: z.string(),
            fromStation: z.string().optional(),
            toStation: z.string().optional(),
            seats: z.array(z.object({ name: z.string(), available: z.string(), price: z.number().optional() })).default([]).optional(),
        })).max(200).describe('来自 get-ticket-summary 或 get-tickets 结果的车次列表。'),
        trainFilterFlags: z.string().regex(/^[GDZTKOFS]*$/).default('').optional(),
        earliestStartTime: z.number().min(0).max(24).default(0).optional(),
        latestStartTime: z.number().min(0).max(24).default(24).optional(),
        sortFlag: sortSchema,
        sortReverse: z.boolean().default(false).optional(),
        limit: z.number().int().min(1).max(200).default(50).optional(),
    },
    async ({ tickets, trainFilterFlags, earliestStartTime, latestStartTime, sortFlag, sortReverse, limit }) => {
        const filtered = tickets.filter((ticket) => {
            const hour = Number(ticket.startTime.split(':')[0]);
            const matchesTime =
                hour >= (earliestStartTime ?? 0) &&
                hour <= (latestStartTime ?? 24);
            const matchesType = !trainFilterFlags || trainFilterFlags.includes(ticket.trainCode[0]);
            return matchesTime && matchesType;
        });
        const sorted = [...filtered].sort((a, b) => {
            if (sortFlag === 'duration') return a.duration.localeCompare(b.duration);
            if (sortFlag === 'arriveTime') return a.arriveTime.localeCompare(b.arriveTime);
            return a.startTime.localeCompare(b.startTime);
        });
        if (sortReverse) sorted.reverse();
        const result = { tickets: sorted.slice(0, limit), total: sorted.length };
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    }
);

registerTool(
    'get-train-route-stations',
    '查询特定列车车次在指定区间内的途径车站、到站时间、出发时间及停留时间等详细经停信息。当用户询问某趟具体列车的经停站时使用此接口。',
    {
        trainCode: z
            .string()
            .describe('要查询的车次 `train_code`，例如"G1033"。'),
        departDate: dateSchema
            .describe(
                '列车出发的日期 (格式: yyyy-MM-dd)。如果用户提供的是相对日期，请务必先调用 `get-current-date` 解析。'
            ),
        format: z.enum(['text', 'json']).default('text').optional()
            .describe(
                '返回结果格式，默认为text，建议使用text。可选标志：[text, json]'
            ),
        stationName: z
            .string()
            .trim()
            .optional()
            .describe('可选。指定车站名称时，结构化结果会标记该车站是否停靠。'),
    },
    async ({ trainCode, departDate, format, stationName }) => {
        await ensureInitialized();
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
        let formatedResult: string;
        switch (format) {
            case 'json':
                formatedResult = JSON.stringify(routeStationsInfo);
                break;
            default:
                formatedResult = formatRouteStationsInfo(routeStationsInfo);
                break;
        }
        const targetName = stationName?.replace(/站$/, '');
        const structuredStations = routeStationsInfo.map((station, index, all) => ({
            ...station,
            stationIndex: index + 1,
            isTargetStation: targetName
                ? station.station_name.replace(/站$/, '') === targetName
                : undefined,
            stopDuration:
                index < all.length - 1
                    ? calculateStopDuration(
                          station.start_time,
                          all[index + 1].arrive_time
                      )
                    : null,
        }));
        return {
            content: [{ type: 'text', text: formatedResult }],
            structuredContent: {
                trainCode: routeStationsInfo[0].station_train_code,
                departDate,
                stationName: stationName ?? null,
                stations: structuredStations,
            },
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

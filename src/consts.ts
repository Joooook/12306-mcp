import type { TicketData, InterlineTicketData } from './types.js';

export const DW_FLAGS = [
    '智能动车组',
    '复兴号',
    '静音车厢',
    '温馨动卧',
    '动感号',
    '支持选铺',
    '老年优惠',
] as const;

export const TRAIN_PREFIXES = 'XGTKDCSZNVY';

export const SEAT_NAMES: Record<string, string> = {
    A: '高级动卧',
    B: '混编硬座',
    C: '混编硬卧',
    D: '优选一等座',
    E: '特等软座',
    F: '动卧',
    G: '二人软包',
    H: '一人软包',
    I: '一等卧',
    J: '二等卧',
    K: '混编软座',
    L: '混编软卧',
    M: '一等座',
    O: '二等座',
    P: '特等座',
    Q: '多功能座',
    S: '二等包座',
    '0': '棚车',
    '1': '硬座',
    '2': '软座',
    '3': '硬卧',
    '4': '软卧',
    '5': '包厢硬卧',
    '6': '高级软卧',
    '7': '一等软座',
    '8': '二等软座',
    '9': '商务座',
    W: '无座',
    A1: '下铺', A3: '上铺', F1: '下铺', F3: '上铺',
    H1: '下铺', H3: '上铺', I1: '下铺', I3: '上铺',
    J1: '下铺', J2: '中铺', J3: '上铺',
    '31': '下铺', '32': '中铺', '33': '上铺',
    '41': '下铺', '43': '上铺', '61': '下铺', '63': '上铺',
};

type SeatStockField = Extract<
    keyof (TicketData | InterlineTicketData),
    `${string}_num`
>;

export const SEAT_STOCK_FIELDS: Partial<Record<string, SeatStockField>> = {
    '9': 'swz_num',
    P: 'tz_num',
    M: 'zy_num',
    D: 'gg_num',
    O: 'ze_num',
    S: 'ze_num',
    '6': 'gr_num',
    A: 'gr_num',
    '4': 'rw_num',
    I: 'rw_num',
    F: 'srrb_num',
    '3': 'yw_num',
    J: 'yw_num',
    '2': 'rz_num',
    '1': 'yz_num',
    W: 'wz_num',
    WZ: 'wz_num',
};

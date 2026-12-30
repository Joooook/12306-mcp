import { z } from 'zod';
import { DW_FLAGS, TRAIN_PREFIXES } from './consts.js';

export const date = z.iso.date().describe(
    '查询日期，格式为 "yyyy-MM-dd"。如果用户提供的是相对日期（如“明天”），请务必先调用 `get-current-date` 接口获取当前日期，并计算出目标日期。'
);

const station = z.string().trim().min(1);
export const fromStation = station.describe(
    '出发地的中文名或站点的 `station_code`（可通过 `get-station-code-by-names` 或 `get-station-code-of-citys` 接口查询得到）'
);
export const toStation = station.describe(
    '到达地的中文名或站点的 `station_code`（可通过 `get-station-code-by-names` 或 `get-station-code-of-citys` 接口查询得到）'
);

export const stationScope = z.enum(['auto', 'exact', 'city']).default('auto');
export const fromScope = stationScope.describe(
    '出发地范围：auto 城市名查全城、具体站名/站码精确匹配；exact 仅指定车站；city 整座城市。'
);
export const toScope = stationScope.describe(
    '到达地范围：auto 城市名查全城、具体站名/站码精确匹配；exact 仅指定车站；city 整座城市。'
);

export const trainFilterFlags = z
    .string()
    .toUpperCase()
    .regex(new RegExp(`^[${TRAIN_PREFIXES}O]*$`))
    .max(TRAIN_PREFIXES.length + 1)
    .default('')
    .describe(
        '按实际车次字头筛选，留空不限，多选匹配任一字头，中转每段都须匹配。' +
        '2026-12-28 起查高铁用 GTK，此前用 G。G 仅匹配 G 字头，X 为预留高速字头。' +
        'D 动集、C 城际、S 市郊、ZNV 普速、Y 旅游、O 其他。'
    );
export const trainFeatures = z
    .array(z.enum(DW_FLAGS))
    .default([])
    .describe(
        '按列车特色及服务筛选，留空不限。每段车次须符合字头条件并具备全部所选特色。'
    );

const hour = z.number().int().min(0).max(24);
export const earliestStartTime = hour.default(0).describe(
    '出发时间下限，整数小时，包含该小时，默认为 0。'
);
export const latestStartTime = hour.default(24).describe(
    '出发时间上限，整数小时，不含该小时，须大于下限，默认为 24。'
);
export const sortFlag = z.enum(['', 'startTime', 'arriveTime', 'duration']).default('').describe(
    '排序方式，留空不排序。startTime 按出发时间、arriveTime 按抵达时间从早到晚排序，duration 按历时从短到长排序。'
);
export const sortReverse = z.boolean().default(false).describe(
    '是否逆向排序，默认为 false。仅在设置了 sortFlag 时生效。'
);
export const limitedNum = z.number().int().min(0);
export const showDetailedPrice = z.boolean().default(false).describe(
    '是否在价格输出中包含铺位和折扣明细，默认为 false。'
);
export const textOrJson = z.string().toLowerCase().regex(/^(text|json)$/).default('text')
    .describe('默认 text，可选 json。json 返回含 status、code、message 和 data 数组的对象。');

if (process.env.PRESALE_NOW) {
    const { default: axios } = await import('axios');
    const now = Date.parse(process.env.PRESALE_NOW);
    globalThis.Date = class extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    };
    globalThis.fetch = async () => ({ headers: { getSetCookie: () => ['dummy=offline; Path=/'] } });
    axios.get = async url => {
        const { pathname } = new URL(url);
        switch (pathname) {
            case '/otn/lcQuery/init': return { data: " var lc_search_url = '/transfer'" };
            case '/otn/leftTicket/init': return { data: " var CLeftTicketUrl = 'direct'" };
            case '/index/': return { data: './script/core/common/station_name.test.js' };
            case '/index/script/core/common/station_name.test.js':
                return { data: "var station_names ='@a|甲|AAA|jia|a|0|1|甲|||@b|乙|BBB|yi|b|1|2|乙|||';" };
            case '/otn/direct':
                console.error('查询 get-tickets');
                return { data: {} };
            case '/transfer':
                console.error('查询 get-interline-tickets');
                return { data: { data: '', errorMsg: '系统繁忙' } };
            default: throw new Error(`未模拟的请求 ${pathname}`);
        }
    };
}

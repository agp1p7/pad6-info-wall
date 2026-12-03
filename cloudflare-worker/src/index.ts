// Cloudflare Worker: Xiaomi Pad 6 專屬即時股市轉發（與 StockWidget.apk 同源：期交所 + Yahoo 奇摩股市 + Yahoo Finance）

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

const STOCK_LIST = [
  { key: 'TWII',   symbol: '^TWII',     name: '加權指數',   code: 'TAIEX',  decimals: 2 },
  { key: '0050',   symbol: '0050.TW',   name: '元大台灣50', code: '0050',   decimals: 2 },
  { key: '00631L', symbol: '00631L.TW', name: '台灣50正2',  code: '00631L', decimals: 2 },
  { key: '2454',   symbol: '2454.TW',   name: '聯發科',     code: '2454',   decimals: 0 },
  { key: '7769',   symbol: '7769.TW',   name: '鴻勁',       code: '7769',   decimals: 0 },
  { key: 'SOX',    symbol: '^SOX',      name: '費城半導體', code: 'SOX',    decimals: 2 }
];

const MACRO_LIST = [
  { key: 'USDTWD', symbol: 'TWD=X',     name: '美元/台幣',     code: 'USDTWD', decimals: 3 },
  { key: 'USDJPY', symbol: 'JPY=X',     name: '美元/日圓',     code: 'USDJPY', decimals: 2 },
  { key: 'DXY',    symbol: 'DX-Y.NYB',  name: '美元指數',      code: 'DXY',    decimals: 2 },
  { key: 'NASDAQ', symbol: '^IXIC',     name: '那斯達克',      code: 'NASDAQ', decimals: 2 },
  { key: 'US10Y',  symbol: '^TNX',      name: '10年美債殖利率', code: 'US10Y%', decimals: 3 },
  { key: 'BRENT',  symbol: 'BZ=F',      name: '布蘭特原油',    code: 'BRENT',  decimals: 2 },
  { key: 'GOLD',   symbol: 'GC=F',      name: '黃金期貨',      code: 'GOLD',   decimals: 1 }
];

function parseNum(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'object') return parseNum(v.raw ?? v.sort ?? v.fmt);
  const n = Number(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

// 與 StockWidget.apk 完全同源：Yahoo 奇摩股市即時批次 API（單次呼叫、昨收最準）
async function fetchYahooTwBatch(list) {
  const encoded = list.map(i => encodeURIComponent(i.symbol)).join('%2C');
  const url = `https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList;symbols=${encoded}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) return new Map();
  const rows = await res.json();
  const map = new Map();
  if (!Array.isArray(rows)) return map;
  for (const row of rows) {
    if (!row?.symbol) continue;
    const price = parseNum(row.price);
    const prev = parseNum(row.regularMarketPreviousClose);
    if (price == null) continue;
    const base = prev && prev > 0 ? prev : price;
    const diff = price - base;
    const pct = base ? (diff / base) * 100 : 0;
    map.set(String(row.symbol).toUpperCase(), { price, diff, pct });
  }
  return map;
}

async function fetchYahooChart(item) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.symbol)}?interval=1d&range=2d`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;
  const data = await res.json();
  const meta = data.chart?.result?.[0]?.meta;
  if (!meta || meta.regularMarketPrice == null) return null;
  const price = Number(meta.regularMarketPrice);
  const prev = Number(meta.previousClose ?? meta.chartPreviousClose ?? price);
  const diff = price - prev;
  const pct = prev ? (diff / prev) * 100 : 0;
  return { price, diff, pct };
}

async function fetchTaifex() {
  async function query(marketType) {
    const res = await fetch('https://mis.taifex.com.tw/futures/api/getQuoteList', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': UA,
        Referer: 'https://mis.taifex.com.tw/futures/RegularSession/EquityIndices/FuturesDomestic/'
      },
      body: JSON.stringify({
        MarketType: marketType,
        SymbolType: 'F',
        KindID: '1',
        CID: 'TXF',
        ExpireMonth: '',
        RowSize: '10',
        PageNo: '',
        SortColumn: '',
        AscDesc: 'A'
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const list = data?.RtData?.QuoteList || [];
    const suffix = marketType === '1' ? '-M' : '-F';
    const front = list.find(x => x.SymbolID && x.SymbolID.endsWith(suffix) && !x.SymbolID.includes('/') && x.CLastPrice);
    if (!front) return null;
    const price = parseNum(front.CLastPrice);
    if (price == null) return null;
    const ref = parseNum(front.CRefPrice) ?? price;
    const diff = parseNum(front.CDiff) ?? (price - ref);
    const pct = parseNum(front.CDiffRate) ?? (ref ? (diff / ref) * 100 : 0);
    return {
      key: 'TXF',
      name: marketType === '1' ? '台指期盤後' : '台指期日盤',
      code: front.DispCName || 'TXF',
      price,
      diff,
      pct,
      decimals: 0
    };
  }

  const direct = (await query('1').catch(() => null)) || (await query('0').catch(() => null));
  if (direct) return direct;

  try {
    const r = await fetch('https://ws.api.cnyes.com/ws/api/v1/quote/quotes/TWF:TXF:FUTURES', { headers: { 'User-Agent': UA } });
    if (r.ok) {
      const j = await r.json();
      const d = j.data?.[0];
      if (d && d['6'] != null) {
        return { key: 'TXF', name: '台指期', code: 'TXF', price: Number(d['6']), diff: Number(d['11'] ?? 0), pct: Number(d['56'] ?? 0), decimals: 0 };
      }
    }
  } catch {}
  return null;
}

async function resolveList(list) {
  const twMap = await fetchYahooTwBatch(list).catch(() => new Map());
  const out = await Promise.all(list.map(async item => {
    const hit = twMap.get(item.symbol.toUpperCase()) || (await fetchYahooChart(item).catch(() => null));
    if (!hit) return null;
    return { key: item.key, name: item.name, code: item.code, price: hit.price, diff: hit.diff, pct: hit.pct, decimals: item.decimals };
  }));
  return out.filter(Boolean);
}

export default {
  async fetch(request) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const mode = url.searchParams.get('mode') || 'stocks';

    try {
      if (mode === 'macro') {
        const macro = await resolveList(MACRO_LIST);
        return new Response(JSON.stringify({ ok: true, ts: Date.now(), macro }), { headers: cors });
      }

      const [stockItems, txf] = await Promise.all([
        resolveList(STOCK_LIST),
        fetchTaifex().catch(() => null)
      ]);
      const all = [...stockItems, ...(txf ? [txf] : [])];
      const order = ['TWII', 'TXF', '0050', '00631L', '2454', '7769', 'SOX'];
      const items = order.map(k => all.find(x => x.key === k)).filter(Boolean);

      return new Response(JSON.stringify({ ok: true, ts: Date.now(), items }), { headers: cors });
    } catch (err) {
      return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 500, headers: cors });
    }
  }
};

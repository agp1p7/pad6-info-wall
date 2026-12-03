// Cloudflare Worker: Xiaomi Pad 6 專屬即時股市轉發（與 StockWidget 同源：Yahoo 奇摩股市 + 期交所官方台指期）

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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

function num(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v && typeof v === 'object') return num(v.raw ?? v.sort);
  if (typeof v === 'string') {
    const n = Number(v.replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

// 1. Yahoo 奇摩股市批次即時報價（與 StockWidget.apk 完全同源）
async function fetchYahooTwBatch(list) {
  const map = new Map();
  try {
    const encoded = list.map(i => encodeURIComponent(i.symbol)).join('%2C');
    const url = `https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList;symbols=${encoded}`;
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!res.ok) return map;
    const rows = await res.json();
    if (!Array.isArray(rows)) return map;
    for (const row of rows) {
      if (!row?.symbol) continue;
      const sym = String(row.symbol).toUpperCase();
      const price = num(row.price);
      const prev = num(row.regularMarketPreviousClose);
      if (price == null) continue;
      const diff = prev ? (price - prev) : (num(row.change) ?? 0);
      const pct = prev ? (diff / prev) * 100 : (num(row.changePercent) ?? 0);
      map.set(sym, { price, diff, pct });
    }
  } catch {}
  return map;
}

// 2. Yahoo Chart 單檔備援（用 interval=1d&range=2d 確保 chartPreviousClose 正確）
async function fetchYahooChart(item) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.symbol)}?interval=1d&range=2d`;
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok) return null;
    const data = await res.json();
    const meta = data.chart?.result?.[0]?.meta;
    if (!meta || meta.regularMarketPrice == null) return null;
    const price = Number(meta.regularMarketPrice);
    const prev = Number(meta.chartPreviousClose ?? meta.previousClose ?? price);
    const diff = price - prev;
    const pct = prev ? (diff / prev) * 100 : 0;
    return { price, diff, pct };
  } catch {
    return null;
  }
}

async function fetchList(list) {
  const twMap = await fetchYahooTwBatch(list);
  const out = [];
  const missing = [];
  for (const item of list) {
    const hit = twMap.get(item.symbol.toUpperCase());
    if (hit) {
      out.push({ key: item.key, name: item.name, code: item.code, ...hit, decimals: item.decimals });
    } else {
      missing.push(item);
    }
  }
  if (missing.length) {
    const fb = await Promise.all(missing.map(async item => {
      const q = await fetchYahooChart(item);
      return q ? { key: item.key, name: item.name, code: item.code, ...q, decimals: item.decimals } : null;
    }));
    for (const x of fb) if (x) out.push(x);
  }
  return out;
}

// 3. 台灣期交所官方台指期（優先盤後夜盤，備援日盤與鉅亨網）
async function fetchTaifex() {
  async function query(marketType) {
    const res = await fetch('https://mis.taifex.com.tw/futures/api/getQuoteList', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': UA,
        Referer: 'https://mis.taifex.com.tw/futures/',
        Origin: 'https://mis.taifex.com.tw'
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
    const price = num(front.CLastPrice);
    const ref = num(front.CRefPrice) ?? price;
    if (price == null) return null;
    const diff = num(front.CDiff) ?? (price - ref);
    const pct = num(front.CDiffRate) ?? (ref ? (diff / ref) * 100 : 0);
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

  try {
    const q = (await query('1')) || (await query('0'));
    if (q) return q;
  } catch {}

  // 若期交所暫時阻擋節點 IP，自動回退鉅亨網台指期
  try {
    const r = await fetch('https://ws.api.cnyes.com/ws/api/v1/quote/quotes/TWF:TXF:FUTURES', { headers: { 'User-Agent': UA } });
    if (r.ok) {
      const j = await r.json();
      const d = j?.data?.[0];
      if (d && d['6'] != null) {
        return {
          key: 'TXF',
          name: '台指期',
          code: 'TXF',
          price: Number(d['6']),
          diff: Number(d['11'] ?? 0),
          pct: Number(d['56'] ?? 0),
          decimals: 0
        };
      }
    }
  } catch {}
  return null;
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
        const macro = await fetchList(MACRO_LIST);
        const order = MACRO_LIST.map(x => x.key);
        const sorted = order.map(k => macro.find(x => x.key === k)).filter(Boolean);
        return new Response(JSON.stringify({ ok: true, ts: Date.now(), macro: sorted }), { headers: cors });
      }

      const [stocks, txf] = await Promise.all([
        fetchList(STOCK_LIST),
        fetchTaifex()
      ]);
      if (txf) stocks.push(txf);

      const order = ['TWII', 'TXF', '0050', '00631L', '2454', '7769', 'SOX'];
      const items = order.map(k => stocks.find(x => x.key === k)).filter(Boolean);
      return new Response(JSON.stringify({ ok: true, ts: Date.now(), items }), { headers: cors });
    } catch (err) {
      return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 500, headers: cors });
    }
  }
};

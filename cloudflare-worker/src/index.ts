// Cloudflare Worker: Xiaomi Pad 6 專屬即時股市轉發（期交所官方台指期 + Yahoo Finance 即時）
// 部署方式：在 Cloudflare Dashboard → Workers & Pages → Create Worker → 貼上這整段程式碼 → Deploy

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

async function fetchYahoo(item) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.symbol)}?interval=1d&range=5d`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) return null;
  const data = await res.json();
  const result = data.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta || meta.regularMarketPrice == null) return null;

  const price = Number(meta.regularMarketPrice);
  const closes = (result.indicators?.quote?.[0]?.close || []).filter(v => v != null && Number.isFinite(v));
  const prevFromSeries = closes.length >= 2 ? Number(closes[closes.length - 2]) : null;
  const prev = Number(meta.previousClose ?? prevFromSeries ?? meta.chartPreviousClose ?? price);
  const diff = price - prev;
  const pct = prev ? (diff / prev) * 100 : 0;
  return { key: item.key, name: item.name, code: item.code, price, diff, pct, decimals: item.decimals };
}

async function fetchTaifex() {
  async function query(marketType) {
    const res = await fetch('https://mis.taifex.com.tw/futures/api/getQuoteList', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': UA,
        'Referer': 'https://mis.taifex.com.tw/futures/RegularSession/EquityIndices/FuturesDomestic/'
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
    const price = Number(front.CLastPrice);
    const ref = Number(front.CRefPrice || price);
    const diff = Number(front.CDiff ?? (price - ref));
    const pct = Number(front.CDiffRate ?? (ref ? (diff / ref) * 100 : 0));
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

  // 若期交所暫擋邊緣 IP，備援抓鉅亨網台指期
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
        const res = await Promise.allSettled(MACRO_LIST.map(fetchYahoo));
        const macro = res.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
        return new Response(JSON.stringify({ ok: true, ts: Date.now(), macro }), { headers: cors });
      }

      const [yahooRes, txfRes] = await Promise.all([
        Promise.allSettled(STOCK_LIST.map(fetchYahoo)),
        fetchTaifex().catch(() => null)
      ]);
      const all = yahooRes.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
      if (txfRes) all.push(txfRes);

      const order = ['TWII', 'TXF', '0050', '00631L', '2454', '7769', 'SOX'];
      const items = order.map(k => all.find(x => x.key === k)).filter(Boolean);

      return new Response(JSON.stringify({ ok: true, ts: Date.now(), items }), { headers: cors });
    } catch (err) {
      return new Response(JSON.stringify({ ok: false, error: err.message }), { status: 500, headers: cors });
    }
  }
};

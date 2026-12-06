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

const NOTION_DATABASE_ID = '41af66fd-5fd7-81fe-bb92-f1f0971b2bcc';
const NOTION_VERSION = '2022-06-28';

function richTextToPlain(richText = []) {
  return richText.map(t => t.plain_text || '').join('').trim();
}

async function fetchNotionBlockChildren(blockId, headers) {
  const results = [];
  let cursor;
  do {
    const url = `https://api.notion.com/v1/blocks/${blockId}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`;
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`Notion blocks error (${res.status})`);
    const data = await res.json();
    results.push(...(data.results || []));
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);
  return results;
}

async function fetchLatestNotionNews(env) {
  const token = env?.NOTION_TOKEN;
  if (!token) throw new Error('NOTION_TOKEN secret is not configured');

  const dbId = env?.NOTION_DATABASE_ID || NOTION_DATABASE_ID;
  const headers = {
    Authorization: `Bearer ${token}`,
    'Notion-Version': NOTION_VERSION,
    'Content-Type': 'application/json'
  };

  const queryRes = await fetch(`https://api.notion.com/v1/databases/${dbId}/query`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sorts: [{ property: '日期', direction: 'descending' }],
      page_size: 1
    })
  });
  if (!queryRes.ok) throw new Error(`Notion query error (${queryRes.status})`);

  const queryData = await queryRes.json();
  const page = queryData.results?.[0];
  if (!page) throw new Error('No briefing page found in Notion database');

  const title = richTextToPlain(page.properties?.['標題']?.title) || '國際政經新聞簡報';
  const date = page.properties?.['日期']?.date?.start || new Date().toISOString().slice(0, 10);
  const notionUrl = page.url || `https://www.notion.so/${page.id.replace(/-/g, '')}`;

  const blocks = await fetchNotionBlockChildren(page.id, headers);
  const highlights = [];
  const articles = [];
  let updatedAt = `${date} (Asia/Taipei)`;
  let currentArticle = null;

  for (const b of blocks) {
    if (b.type === 'callout') {
      const text = richTextToPlain(b.callout?.rich_text);
      if (text.includes('更新時間')) {
        const m = text.match(/更新時間[：:]\s*([^｜|]+)/);
        if (m) updatedAt = m[1].trim();
      }
      if (text.includes('今日 30 秒重點') && b.has_children) {
        const children = await fetchNotionBlockChildren(b.id, headers);
        for (const c of children) {
          if (c.type === 'bulleted_list_item') {
            const full = richTextToPlain(c.bulleted_list_item?.rich_text);
            const parts = full.split(/[：:]/);
            const lead = parts.shift()?.trim() || full;
            const detail = parts.join('：').trim();
            if (lead) highlights.push({ lead, detail });
          }
        }
      }
    } else if (b.type === 'heading_3') {
      const h3 = richTextToPlain(b.heading_3?.rich_text).replace(/^\d+\.\s*/, '');
      if (h3) {
        currentArticle = { tag: '', title: h3, summary: '' };
        articles.push(currentArticle);
      }
    } else if (b.type === 'paragraph' && currentArticle) {
      const p = richTextToPlain(b.paragraph?.rich_text);
      if (!p) continue;
      if (p.includes('🏷️') || p.includes('【')) {
        const tm = p.match(/【([^】]+)】/);
        if (tm && !currentArticle.tag) currentArticle.tag = tm[1].split(/[／/]/)[0].trim();
      } else if (!currentArticle.summary) {
        currentArticle.summary = p.length > 180 ? p.slice(0, 178) + '…' : p;
      }
    }
  }

  return {
    ok: true,
    title,
    date,
    updatedAt,
    notionUrl,
    highlights: highlights.slice(0, 5),
    articles: articles.slice(0, 10)
  };
}

const TAIPEI_BUS_STOPS = [
  { stopId: '14748', route: '基隆路幹線', stop: '基隆長興街口', dir: '往捷運六張犁站' },
  { stopId: '17604', route: '254',       stop: '基隆長興街口', dir: '往捷運六張犁站' },
  { stopId: '16880', route: '1',         stop: '基隆長興街口', dir: '往捷運六張犁站' }
];

async function fetchTaipeiBus() {
  const res = await fetch('https://tcgbusfs.blob.core.windows.net/blobbus/GetEstimateTime.gz', {
    headers: { 'User-Agent': UA }
  });
  if (!res.ok || !res.body) throw new Error('Taipei bus feed error');
  const text = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text();
  const data = JSON.parse(text);
  const info = data.BusInfo || [];
  const byStop = new Map();
  for (const row of info) {
    const sid = String(row.StopID);
    if (sid === '14748' || sid === '17604' || sid === '16880') {
      byStop.set(sid, Number(row.EstimateTime));
    }
  }
  const rows = TAIPEI_BUS_STOPS.map(s => {
    const sec = byStop.has(s.stopId) ? byStop.get(s.stopId) : -1;
    return { route: s.route, stop: s.stop, dir: s.dir, sec };
  });
  rows.sort((a, b) => {
    const ta = a.sec >= 0 ? a.sec : 999999;
    const tb = b.sec >= 0 ? b.sec : 999999;
    return ta - tb;
  });
  return rows;
}

async function fetchTaipeiYouBike(kw) {
  const res = await fetch('https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json', {
    headers: { 'User-Agent': UA }
  });
  if (!res.ok) throw new Error('YouBike feed error');
  const list = await res.json();
  const norm = s => String(s || '').replace(/臺/g, '台').toLowerCase();
  const needle = norm(kw || '臺大男');
  const matched = (Array.isArray(list) ? list : [])
    .filter(x => norm(x.sna).includes(needle))
    .slice(0, 4);
  return matched.map(x => ({
    name: String(x.sna || '').replace(/^YouBike2\.0_/, ''),
    rent: Number(x.available_rent_bikes ?? 0),
    ret: Number(x.available_return_bikes ?? 0)
  }));
}

export default {
  async fetch(request, env, ctx) {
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
    const mode = url.pathname === '/news' ? 'news' : (url.searchParams.get('mode') || 'stocks');

    try {
      if (mode === 'bus') {
        const rows = await fetchTaipeiBus();
        return new Response(JSON.stringify({ ok: true, ts: Date.now(), rows }), { headers: cors });
      }

      if (mode === 'bike') {
        const kw = url.searchParams.get('kw') || '臺大男';
        const rows = await fetchTaipeiYouBike(kw);
        return new Response(JSON.stringify({ ok: true, ts: Date.now(), rows }), { headers: cors });
      }

      if (mode === 'news') {
        const bypassCache = url.searchParams.get('refresh') === '1';
        const cache = caches.default;
        const cacheKey = new Request(`${url.origin}/news`, { method: 'GET' });

        if (!bypassCache) {
          const cached = await cache.match(cacheKey);
          if (cached) return cached;
        }

        const news = await fetchLatestNotionNews(env);
        const newsHeaders = {
          ...cors,
          'Cache-Control': 'public, max-age=300'
        };
        const resp = new Response(JSON.stringify(news), { headers: newsHeaders });
        ctx.waitUntil(cache.put(cacheKey, resp.clone()));
        return resp;
      }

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

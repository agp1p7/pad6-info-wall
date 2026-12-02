import fs from 'node:fs';
import path from 'node:path';

const YAHOO_SYMBOLS = [
  { key: 'TWII',   symbol: '^TWII',     name: '加權指數',   code: 'TAIEX',  decimals: 2 },
  { key: '0050',   symbol: '0050.TW',   name: '元大台灣50', code: '0050',   decimals: 2 },
  { key: '00631L', symbol: '00631L.TW', name: '台灣50正2',  code: '00631L', decimals: 2 },
  { key: '2454',   symbol: '2454.TW',   name: '聯發科',     code: '2454',   decimals: 0 },
  { key: '7769',   symbol: '7769.TW',   name: '鴻勁',       code: '7769',   decimals: 0 },
  { key: 'SOX',    symbol: '^SOX',      name: '費城半導體', code: 'SOX',    decimals: 2 }
];

const MACRO_SYMBOLS = [
  { key: 'US10Y', symbol: '^TNX', name: '10年美債殖利率', code: 'US10Y%', decimals: 3 },
  { key: 'BRENT', symbol: 'BZ=F', name: '布蘭特原油',     code: 'BRENT',  decimals: 2 },
  { key: 'GOLD',  symbol: 'GC=F', name: '黃金期貨',       code: 'GOLD',   decimals: 1 }
];

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

async function fetchYahoo(item) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(item.symbol)}?interval=1d&range=2d`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`Yahoo ${item.symbol} HTTP ${res.status}`);
  const data = await res.json();
  const meta = data.chart?.result?.[0]?.meta;
  if (!meta || meta.regularMarketPrice == null) throw new Error(`No data for ${item.symbol}`);

  const price = Number(meta.regularMarketPrice);
  const prev = Number(meta.chartPreviousClose ?? meta.previousClose ?? price);
  const diff = price - prev;
  const pct = prev ? (diff / prev) * 100 : 0;

  return {
    key: item.key,
    name: item.name,
    code: item.code,
    price,
    diff,
    pct,
    decimals: item.decimals
  };
}

async function fetchTaifex() {
  async function query(marketType) {
    const res = await fetch('https://mis.taifex.com.tw/futures/api/getQuoteList', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({
        MarketType: marketType,
        SymbolType: 'F',
        KindID: '1',
        CID: 'TXF',
        ExpireMonth: '',
        RowSize: '全部',
        PageNo: '',
        SortColumn: '',
        AscDesc: 'A'
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const list = data?.RtData?.QuoteList || [];
    // list[0] 是「臺指現貨」，list[1] 是近月台指期
    const front = list.find(x => x.SymbolID && !x.SymbolID.endsWith('-P') && !x.SymbolID.endsWith('-S') && x.CLastPrice);
    if (!front) return null;
    const price = Number(front.CLastPrice);
    const diff = Number(front.CDiff || 0);
    const pct = Number(front.CDiffRate || 0);
    return {
      key: 'TXF',
      name: marketType === '1' ? '台指期盤後' : '台指期近月',
      code: front.DispCName || 'TXF',
      price,
      diff,
      pct,
      decimals: 0
    };
  }

  // 優先抓盤後夜盤 (MarketType='1')，若盤後尚未成交則自動回退日盤 (MarketType='0')
  return (await query('1')) || (await query('0'));
}

async function main() {
  const results = await Promise.allSettled([
    ...YAHOO_SYMBOLS.map(fetchYahoo),
    fetchTaifex(),
    ...MACRO_SYMBOLS.map(fetchYahoo)
  ]);

  const items = [];
  const yahooItems = results.slice(0, YAHOO_SYMBOLS.length)
    .filter(r => r.status === 'fulfilled' && r.value)
    .map(r => r.value);
  const txfRes = results[YAHOO_SYMBOLS.length];
  const txf = txfRes.status === 'fulfilled' ? txfRes.value : null;
  const macro = results.slice(YAHOO_SYMBOLS.length + 1)
    .filter(r => r.status === 'fulfilled' && r.value)
    .map(r => r.value);

  // 排序：加權指數 → 台指期盤後 → 0050 → 00631L → 聯發科 → 鴻勁 → 費半
  const order = ['TWII', 'TXF', '0050', '00631L', '2454', '7769', 'SOX'];
  const all = [...yahooItems, ...(txf ? [txf] : [])];
  for (const k of order) {
    const found = all.find(x => x.key === k);
    if (found) items.push(found);
  }

  if (!items.length) {
    throw new Error('無法取得任何股市報價');
  }

  const nowTaipei = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 16);
  const payload = {
    updatedAt: nowTaipei,
    items,
    macro
  };

  fs.writeFileSync(path.resolve('market.json'), JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(`已更新 market.json（${items.length} 檔股市 + ${macro.length} 檔總經，更新時間 ${nowTaipei}）`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

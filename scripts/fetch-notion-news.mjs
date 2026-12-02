import fs from 'node:fs';
import path from 'node:path';

const NOTION_TOKEN = process.env.NOTION_TOKEN;
const DATABASE_ID = process.env.NOTION_DATABASE_ID || '41af66fd-5fd7-81fe-bb92-f1f0971b2bcc';
const NOTION_VERSION = '2022-06-28';

if (!NOTION_TOKEN) {
  console.log('未設定 NOTION_TOKEN Secret，略過本次自動同步（保留現有 news.json）。');
  process.exit(0);
}

const headers = {
  Authorization: `Bearer ${NOTION_TOKEN}`,
  'Notion-Version': NOTION_VERSION,
  'Content-Type': 'application/json'
};

function richTextToPlain(richText = []) {
  return richText.map(t => t.plain_text || '').join('').trim();
}

async function fetchBlockChildren(blockId) {
  const results = [];
  let cursor;
  do {
    const url = `https://api.notion.com/v1/blocks/${blockId}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`;
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`讀取區塊失敗 (${res.status}): ${await res.text()}`);
    const data = await res.json();
    results.push(...(data.results || []));
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor);
  return results;
}

async function main() {
  // 1. 取得最新一篇簡報
  const queryRes = await fetch(`https://api.notion.com/v1/databases/${DATABASE_ID}/query`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sorts: [{ property: '日期', direction: 'descending' }],
      page_size: 1
    })
  });
  if (!queryRes.ok) {
    throw new Error(`查詢 Notion 資料庫失敗 (${queryRes.status}): ${await queryRes.text()}`);
  }
  const queryData = await queryRes.json();
  const page = queryData.results?.[0];
  if (!page) throw new Error('資料庫內找不到任何簡報頁面');

  const title = richTextToPlain(page.properties?.['標題']?.title) || '國際政經新聞簡報';
  const date = page.properties?.['日期']?.date?.start || new Date().toISOString().slice(0, 10);
  const notionUrl = page.url || `https://www.notion.so/${page.id.replace(/-/g, '')}`;

  // 2. 讀取頁面內容區塊
  const blocks = await fetchBlockChildren(page.id);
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
        const children = await fetchBlockChildren(b.id);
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

  const out = {
    title,
    date,
    updatedAt,
    notionUrl,
    highlights: highlights.slice(0, 5),
    articles: articles.slice(0, 10)
  };

  const outPath = path.resolve('news.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`已成功更新 news.json：${title}（重點 ${out.highlights.length} 則，全文 ${out.articles.length} 則）`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

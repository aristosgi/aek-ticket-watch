import { chromium } from 'playwright-core';
import fs from 'node:fs';

const TOPIC = process.env.NTFY_TOPIC;
const URL_ = 'https://www.ticketmaster.gr/aek/showProductList.html';
const STATE = 'state.json';
const now = () => new Date().toLocaleString('el-GR', { timeZone: 'Europe/Athens' });

const notify = (title, body, priority = 'high') =>
  fetch(`https://ntfy.sh/${TOPIC}`, {
    method: 'POST',
    headers: { Title: title, Priority: priority, Tags: 'soccer', Click: URL_ },
    body,
  });

function parseMatches(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const matches = {};
  lines.forEach((l, i) => {
    if (l !== 'VS') return;
    const home = lines[i - 1], away = lines[i + 1];
    const j = lines.findIndex((x, k) => k > i && /\d{1,2}\/\d{1,2}\/\d{4}/.test(x));
    if (j < 0) return;
    const date = lines[j].match(/\d{1,2}\/\d{1,2}\/\d{4}(\s+\d{1,2}:\d{2})?/)[0];
    const soldOut = /ΕΞΑΝΤΛΗΘΗΚΑΝ/i.test(lines[j + 1] || '');
    matches[`${home} vs ${away} (${date})`] = { soldOut };
  });
  return matches;
}

const b = await chromium.launch({ channel: 'chrome', headless: true });
let p, resp;
try {
  p = await b.newPage({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' });
  resp = await p.goto(URL_, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await p.waitForFunction(() => /Διαθέσιμοι Αγώνες/.test(document.body?.innerText || ''), null, { timeout: 30000 });
  await p.waitForTimeout(5000);
  const current = parseMatches(await p.innerText('body'));
  const first = !fs.existsSync(STATE);
  const prev = first ? {} : JSON.parse(fs.readFileSync(STATE, 'utf8'));

  const next = {};
  if (first) {
    await notify('Watcher running on GitHub', `Παρακολουθώ:\n${Object.keys(current).join('\n') || '(κανένας αγώνας)'}`, 'default');
    for (const [k, v] of Object.entries(current)) next[k] = { soldOut: v.soldOut };
  } else {
    for (const [k, v] of Object.entries(current)) {
      const old = prev[k];
      if (!old) {
        await notify('Νέος αγώνας!', `${k}${v.soldOut ? ' (sold out)' : ''} - ${now()}`, 'urgent');
        next[k] = { soldOut: v.soldOut };
      } else if (v.soldOut === old.soldOut) {
        next[k] = { soldOut: old.soldOut };
      } else if (old.candidate === v.soldOut) {
        if (v.soldOut) await notify('SOLD OUT', `${k} - ${now()}`);
        else await notify('Ξαναβγήκαν εισιτήρια!', `${k} - ${now()}`, 'urgent');
        next[k] = { soldOut: v.soldOut };
      } else {
        next[k] = { soldOut: old.soldOut, candidate: v.soldOut };
      }
    }
  }
  fs.writeFileSync(STATE, JSON.stringify(next, null, 2) + '\n');
  console.log(now(), JSON.stringify(current));
} catch (e) {
  console.log(now(), 'error:', e.message.split('\n')[0]);
  console.log('status:', resp?.status(), 'title:', await p?.title().catch(() => ''));
  console.log('page shows:', JSON.stringify((await p?.innerText('body').catch(() => ''))?.slice(0, 300)));
} finally {
  await b.close();
}

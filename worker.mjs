import { launch } from "@cloudflare/playwright";

const revision = "telegram-playwright-sniffer-v9";
const username = "bmepulsetech";
const defaultReelCode = "DgVDf0so3jU";
const shortcode = /^[\w-]{5,32}$/;
const waiting = "⏳ در حال بررسی…";
const reelUrl = code => `https://www.instagram.com/reel/${code}/`;
const stamp = () => new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tehran"
}).format(new Date());

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

function parseCookies(cookieStr) {
  if (!cookieStr) return [];
  return cookieStr.split(";").map(pair => {
    const [name, ...val] = pair.trim().split("=");
    return {
      name: name.trim(),
      value: val.join("=").trim(),
      domain: ".instagram.com",
      path: "/"
    };
  }).filter(c => c.name && c.value);
}

// استخراج بازگشتی آیتم‌های ریلز (کد، ویو، لایک، کامنت، کاور) و تعداد کل پست‌ها از هر JSON شبکه
function extractFromJson(obj, itemsMap, meta) {
  if (!obj || typeof obj !== "object") return;

  if (Array.isArray(obj)) {
    for (const item of obj) extractFromJson(item, itemsMap, meta);
    return;
  }

  // پیدا کردن تعداد کل پست‌های پیج
  if (typeof obj.media_count === "number" && obj.username === username) {
    meta.totalPosts = obj.media_count;
  }
  if (obj.edge_owner_to_timeline_media?.count != null && obj.username === username) {
    meta.totalPosts = obj.edge_owner_to_timeline_media.count;
  }

  // پیدا کردن اطلاعات یک ریلز/پست
  const media = obj.media || obj;
  if (typeof media.code === "string" && shortcode.test(media.code)) {
    const views = media.play_count ?? media.view_count ?? media.video_view_count ?? null;
    const likes = media.like_count ?? media.edge_media_preview_like?.count ?? null;
    const comments = media.comment_count ?? media.edge_media_to_comment?.count ?? null;
    const cover = media.image_versions2?.candidates?.[0]?.url || media.display_url || null;

    if (views !== null || cover) {
      const prev = itemsMap.get(media.code) || { code: media.code };
      itemsMap.set(media.code, {
        code: media.code,
        views: views ?? prev.views ?? null,
        likes: likes ?? prev.likes ?? null,
        comments: comments ?? prev.comments ?? null,
        cover: cover || prev.cover || null
      });
    }
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === "object") extractFromJson(val, itemsMap, meta);
  }
}

// ۱. باز کردن تب ریلز با مرورگر واقعی و شنود JSONهای شبکه (دقیقاً مثل رفتار انسان)
async function fetchReelsTab(env, origin, force = false) {
  const key = new Request(new URL("/cache/reels_sniffer_v9", origin));
  const cached = await caches.default.match(key);
  const old = cached ? await cached.json() : null;
  if (!force && old && Date.now() - old.at < 60000) return old;

  const diagnostic = { status: null, error: null, capturedResponses: 0 };
  let browser;

  try {
    browser = await launch(env.BROWSER);
    const context = await browser.newContext({
      userAgent: BROWSER_UA,
      viewport: { width: 1280, height: 900 }
    });

    const cookies = parseCookies(env.INSTAGRAM_COOKIE?.trim());
    if (cookies.length) {
      await context.addCookies(cookies);
    }

    const page = await context.newPage();
    const itemsMap = new Map();
    const meta = { totalPosts: old?.totalPosts ?? null };

    // شنود تمام پاسخ‌های GraphQL و API در پس‌زمینه مرورگر
    page.on("response", async response => {
      try {
        const url = response.url();
        if (!url.includes("/graphql") && !url.includes("/api/v1/")) return;
        const ct = response.headers()["content-type"] || "";
        if (!ct.includes("json") && !ct.includes("javascript") && !ct.includes("text/plain")) return;

        const text = await response.text();
        const clean = text.replace(/^for\s*\(\s*;\s*;\s*\)\s*;/, "");
        if (!clean.trim().startsWith("{")) return;

        const json = JSON.parse(clean);
        diagnostic.capturedResponses++;
        extractFromJson(json, itemsMap, meta);
      } catch {}
    });

    // گام اول: باز کردن صفحه ریلز تکی برای گرم کردن نشست (چون همیشه HTTP 200 می‌دهد)
    const step1 = await page.goto(reelUrl(defaultReelCode), { waitUntil: "domcontentloaded", timeout: 20000 });
    diagnostic.status = step1?.status() ?? null;

    // بستن پاپ‌آپ کوکی یا لاگین احتمالی
    const declineBtn = page.getByRole("button", { name: /Decline optional cookies/i });
    if (await declineBtn.isVisible().catch(() => false)) {
      await declineBtn.click({ timeout: 1500 }).catch(() => {});
    }
    const closeBtn = page.locator('[aria-label="Close"], [aria-label="بستن"]').first();
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click({ timeout: 1500 }).catch(() => {});
    }

    // گام دوم: رفتن به تب ریلز پیج از داخل همان سشن
    const step2 = await page.goto(`https://www.instagram.com/${username}/reels/`, {
      waitUntil: "domcontentloaded",
      timeout: 20000
    });
    if (step2) diagnostic.status = step2.status();

    // صبر برای لود شدن گرید ریلزها در DOM
    await page.locator('main a[href*="/reel/"]').first()
      .waitFor({ state: "attached", timeout: 12000 }).catch(() => {});

    // کمی صبر برای تکمیل درخواست‌های GraphQL پس‌زمینه
    await page.waitForTimeout(2500);

    // گام سوم: خواندن اطلاعات از روی خود صفحه (DOM) به عنوان مکمل داده‌های شبکه
    const domData = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('main a[href*="/reel/"]'));
      const cards = links.map(a => {
        const href = a.getAttribute("href") || "";
        const code = href.match(/\/reel\/([\w-]+)/)?.[1] || null;
        const img = a.querySelector("img");
        const cover = img?.src?.startsWith("https://") ? img.src : null;
        const text = (a.innerText || "").trim();
        const viewMatch = text.match(/([\d,.]+(?:\s?[KMB])?)/i);
        return { code, cover, viewsText: viewMatch?.[1] || null };
      }).filter(c => c.code);

      // خواندن تعداد کل پست‌ها از بالای پروفایل
      const bodyText = document.body.innerText || "";
      const postsMatch = bodyText.match(/([\d,.]+[KMB]?)\s*(?:posts|پست)/i);
      return {
        cards,
        totalPostsText: postsMatch?.[1] || null
      };
    });

    if (meta.totalPosts == null && domData.totalPostsText) {
      meta.totalPosts = domData.totalPostsText;
    }

    // ادغام داده‌های DOM و داده‌های دقیق JSON شبکه به ترتیب نمایش در تب ریلز
    const orderedItems = [];
    const seen = new Set();

    for (const domCard of domData.cards) {
      if (seen.has(domCard.code)) continue;
      seen.add(domCard.code);
      const net = itemsMap.get(domCard.code) || {};
      orderedItems.push({
        code: domCard.code,
        index: orderedItems.length + 1,
        views: net.views ?? domCard.viewsText ?? null,
        likes: net.likes ?? null,
        comments: net.comments ?? null,
        cover: net.cover || domCard.cover || null
      });
    }

    // اگر آیتمی در شبکه بود که در DOM اول نبود
    for (const [code, net] of itemsMap.entries()) {
      if (seen.has(code)) continue;
      seen.add(code);
      orderedItems.push({
        code,
        index: orderedItems.length + 1,
        views: net.views ?? null,
        likes: net.likes ?? null,
        comments: net.comments ?? null,
        cover: net.cover || null
      });
    }

    if (!orderedItems.length) {
      throw new Error(`No reels loaded (HTTP ${diagnostic.status}, captured: ${diagnostic.capturedResponses})`);
    }

    const value = {
      items: orderedItems,
      totalPosts: meta.totalPosts,
      at: Date.now(),
      label: stamp(),
      diagnostic
    };

    await caches.default.put(key, Response.json(value, {
      headers: { "Cache-Control": "max-age=86400" }
    }));
    return value;
  } catch (error) {
    diagnostic.error = error.message.slice(0, 95);
    return { ...(old || { items: [], totalPosts: null }), stale: true, diagnostic };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

// ۲. دریافت سریع لایک، کامنت و کاور از صفحه تکی ریلز (بدون نیاز به مرورگر)
async function detail(code, origin, cookie) {
  const key = new Request(new URL(`/cache/reel_v9/${code}`, origin));
  const diagnostic = { status: null, description: false, image: false, counts: false, error: null };

  try {
    const response = await fetch(reelUrl(code), {
      headers: {
        "User-Agent": BROWSER_UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        ...(cookie ? { "Cookie": cookie } : {})
      },
      signal: AbortSignal.timeout(8000)
    });

    diagnostic.status = response.status;
    if (!response.ok) {
      diagnostic.error = `http_${response.status}`;
      throw new Error("Reel unavailable");
    }

    const html = await response.text();

    let description = "";
    let cover = null;
    await new HTMLRewriter()
      .on('meta[property="og:description"]', {
        element(el) { description = el.getAttribute("content") || ""; }
      })
      .on('meta[property="og:image"]', {
        element(el) {
          const val = el.getAttribute("content");
          if (val?.startsWith("https://")) cover = val;
        }
      })
      .transform(new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }))
      .arrayBuffer();

    const match = description.match(/([\d,.]+[KMB]?) likes?, ([\d,.]+[KMB]?) comments?/i);
    diagnostic.description = Boolean(description);
    diagnostic.image = Boolean(cover);
    diagnostic.counts = Boolean(match);

    const data = {
      likes: match?.[1] ?? null,
      comments: match?.[2] ?? null,
      cover,
      label: stamp()
    };

    if (match || cover) {
      await caches.default.put(key, Response.json(data, { headers: { "Cache-Control": "max-age=86400" } }));
    }
    return { ...data, diagnostic };
  } catch (error) {
    diagnostic.error ??= error.message.slice(0, 60);
    const old = await caches.default.match(key).catch(() => null);
    return { ...(old ? { ...await old.json(), stale: true } : {}), diagnostic };
  }
}

async function tg(env, method, params) {
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(8000)
  });
  const data = await response.json();
  if (!data.ok && !data.description?.includes("message is not modified")) {
    throw new Error(`${method}: ${data.error_code}`);
  }
}

const cb = (text, callback_data) => ({ text, callback_data });
function buttons(code, previous, next) {
  const nav = [];
  if (previous) nav.push(cb("قبلی", `p:${previous}`));
  if (next) nav.push(cb("بعدی", `p:${next}`));
  return {
    inline_keyboard: [
      [cb("استعلام / به‌روزرسانی", `s:${code}`)],
      ...(nav.length ? [nav] : []),
      [{ text: "باز کردن ریلز", url: reelUrl(code) }]
    ]
  };
}

function formatNumber(num) {
  if (num == null) return "در دسترس نیست";
  if (typeof num === "number") return num.toLocaleString("en-US");
  return num;
}

async function card(env, origin, chat, message, code) {
  const data = await fetchReelsTab(env, origin);
  const items = data.items;
  if (!items.length) {
    return tg(env, "sendMessage", { chat_id: chat, text: "فهرست ریلز موقتاً در دسترس نیست. دوباره تلاش کنید." });
  }
  const index = Math.max(0, items.findIndex(item => item.code === code));
  const item = items[index];
  const caption = `ریلز ${index + 1} از ${items.length}${data.totalPosts ? ` (کل پست‌های پیج: ${data.totalPosts})` : ""}${data.stale ? "\n(اطلاعات از حافظه موقت)" : ""}`;
  const target = { chat_id: chat, reply_markup: buttons(item.code, items[index - 1]?.code, items[index + 1]?.code) };
  if (message) {
    return tg(env, "editMessageMedia", {
      ...target,
      message_id: message,
      media: { type: "photo", media: item.cover, caption }
    });
  }
  return tg(env, "sendPhoto", { ...target, photo: item.cover, caption });
}

async function report(env, origin, code, target, markup, showWaiting) {
  const params = { ...target, reply_markup: markup || buttons(code) };
  if (showWaiting) await tg(env, "editMessageCaption", { ...params, caption: waiting }).catch(() => {});

  const cookie = env.INSTAGRAM_COOKIE?.trim();
  const [reelsData, postData] = await Promise.all([
    fetchReelsTab(env, origin),
    detail(code, origin, cookie)
  ]);

  const item = reelsData.items.find(entry => entry.code === code);
  const views = item?.views ?? null;
  const likes = item?.likes ?? postData.likes ?? null;
  const comments = item?.comments ?? postData.comments ?? null;

  const posText = item?.index
    ? `🎬 ریلز ${item.index} از ${reelsData.items.length}`
    : `🎬 تعداد ریلزها: ${reelsData.items.length}`;
  const totalPostsText = reelsData.totalPosts ? ` · کل پست‌ها: ${reelsData.totalPosts}` : "";

  const caption = [
    `${posText}${totalPostsText}`,
    `👁 بازدید: ${formatNumber(views)}`,
    `❤️ لایک: ${formatNumber(likes)}`,
    `💬 کامنت: ${formatNumber(comments)}`,
    `🕒 ${stamp()} · تهران`
  ].join("\n");

  return tg(env, "editMessageCaption", { ...params, caption });
}

async function testReel(env, origin, chat) {
  const code = defaultReelCode;
  const cookie = env.INSTAGRAM_COOKIE?.trim();

  const [postRes, reelsRes] = await Promise.allSettled([
    detail(code, origin, cookie),
    fetchReelsTab(env, origin, true)
  ]);

  const post = postRes.status === "fulfilled" ? postRes.value : {};
  const reels = reelsRes.status === "fulfilled" ? reelsRes.value : { items: [] };
  const item = reels.items.find(entry => entry.code === code);

  const views = item?.views ?? null;
  const likes = item?.likes ?? post.likes ?? null;
  const comments = item?.comments ?? post.comments ?? null;

  const posLine = item?.index
    ? `🎬 جایگاه در تب ریلز: ریلز ${item.index} از ${reels.items.length}`
    : `🎬 تب ریلز: ${reels.items.length} ریلز دریافت شد`;
  const postsLine = `📊 کل پست‌های پیج: ${reels.totalPosts ?? "نامشخص"}`;

  const debug = post.diagnostic || {};
  const rDebug = reels.diagnostic || {};

  const caption = [
    "تست ریلز آموزش IMED",
    posLine,
    postsLine,
    `👁 بازدید: ${formatNumber(views)}`,
    `❤️ لایک: ${formatNumber(likes)}`,
    `💬 کامنت: ${formatNumber(comments)}`,
    `🕒 زمان بررسی: ${stamp()} · تهران`,
    reelUrl(code),
    `🔎 پست: HTTP ${debug.status ?? "-"} · مرورگر تب ریلز: HTTP ${rDebug.status ?? "-"} (JSON: ${rDebug.capturedResponses ?? 0})`,
    rDebug.error ? `⚠️ خطای تب ریلز: ${rDebug.error}` : null,
    debug.error ? `⚠️ خطای پست: ${debug.error}` : null
  ].filter(Boolean).join("\n");

  const cover = post.cover || item?.cover;
  if (cover) {
    try {
      await tg(env, "sendPhoto", { chat_id: chat, photo: cover, caption });
      return;
    } catch {
      console.warn("Telegram could not send the reel cover");
    }
  }
  return tg(env, "sendMessage", { chat_id: chat, text: caption });
}

async function dispatch(env, origin, update) {
  const query = update.inline_query;
  if (query) {
    const { items } = await fetchReelsTab(env, origin);
    const results = items.slice(0, 50).map(({ code, cover }) => ({
      type: "photo",
      id: code,
      photo_url: cover,
      thumbnail_url: cover,
      caption: waiting,
      reply_markup: buttons(code)
    }));
    return tg(env, "answerInlineQuery", {
      inline_query_id: query.id,
      results,
      cache_time: 0,
      is_personal: true,
      ...(!results.length ? { button: { text: "فهرست ریلز موقتاً در دسترس نیست", start_parameter: "reels" } } : {})
    });
  }

  const chosen = update.chosen_inline_result;
  if (chosen?.inline_message_id && shortcode.test(chosen.result_id)) {
    return report(env, origin, chosen.result_id, { inline_message_id: chosen.inline_message_id });
  }

  const callback = update.callback_query;
  if (callback) {
    await tg(env, "answerCallbackQuery", { callback_query_id: callback.id }).catch(() => {});
    const [action, code] = (callback.data || "").split(":");
    if (!shortcode.test(code || "")) return;
    const message = callback.message;
    if (action === "p" && message?.chat) return card(env, origin, message.chat.id, message.message_id, code);
    if (action === "s") {
      const target = callback.inline_message_id
        ? { inline_message_id: callback.inline_message_id }
        : message?.chat ? { chat_id: message.chat.id, message_id: message.message_id } : null;
      if (target) return report(env, origin, code, target, message?.reply_markup, true);
    }
  }

  const message = update.message;
  if (/^\/reel(?:@tsgerambot)?(?:\s|$)/i.test(message?.text || "")) {
    return testReel(env, origin, message.chat.id);
  }
  if (/^\/start(?:@tsgerambot)?(?:\s|$)/i.test(message?.text || "")) {
    return tg(env, "sendMessage", { chat_id: message.chat.id, text: "سلام 👋 ربات وصل است." });
  }
}

export { dispatch };
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return Response.json({ ok: true, bot: "tsgerambot", revision });
    }
    if (request.method !== "POST" || !["/probe", "/webhook"].includes(url.pathname)) {
      return new Response(null, { status: 404 });
    }
    if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
      return new Response(null, { status: 403 });
    }
    if (url.pathname === "/probe") {
      const data = await fetchReelsTab(env, url.origin, true);
      const sample = data.items.find(item => item.views);
      return Response.json({
        ok: !!sample && !data.stale,
        revision,
        totalPosts: data.totalPosts,
        reels: data.items.length,
        diagnostic: data.diagnostic,
        sample: sample && { code: sample.code, index: sample.index, views: sample.views }
      });
    }
    if (!env.TELEGRAM_BOT_TOKEN) return new Response(null, { status: 503 });
    let update;
    try { update = await request.json(); }
    catch { return new Response(null, { status: 400 }); }
    ctx.waitUntil(dispatch(env, url.origin, update).catch(error => console.warn("Telegram update", error.name)));
    return Response.json({ ok: true });
  }
};

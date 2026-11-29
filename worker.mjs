import { launch } from "@cloudflare/playwright";

const revision = "telegram-reels-prod-v10";
const username = "bmepulsetech";
const defaultReelCode = "DgVDf0so3jU";
const shortcode = /^[\w-]{5,32}$/;
const waiting = "⏳ در حال دریافت آمار…";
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

function cleanTitle(text, fallbackIndex) {
  if (!text) return `ریلز شماره ${fallbackIndex}`;
  const firstLine = text.split(/\r?\n/)[0].replace(/#\S+/g, "").trim();
  if (!firstLine) return `ریلز شماره ${fallbackIndex}`;
  return firstLine.length > 38 ? firstLine.slice(0, 36) + "…" : firstLine;
}

// استخراج بازگشتی آیتم‌های ریلز (کد، ویو، لایک، کامنت، کاور، کپشن) و تعداد کل پست‌ها
function extractFromJson(obj, itemsMap, meta) {
  if (!obj || typeof obj !== "object") return;

  if (Array.isArray(obj)) {
    for (const item of obj) extractFromJson(item, itemsMap, meta);
    return;
  }

  if (typeof obj.media_count === "number" && obj.username === username) {
    meta.totalPosts = obj.media_count;
  }
  if (obj.edge_owner_to_timeline_media?.count != null && obj.username === username) {
    meta.totalPosts = obj.edge_owner_to_timeline_media.count;
  }

  const media = obj.media || obj;
  if (typeof media.code === "string" && shortcode.test(media.code)) {
    const views = media.play_count ?? media.view_count ?? media.video_view_count ?? null;
    const likes = media.like_count ?? media.edge_media_preview_like?.count ?? null;
    const comments = media.comment_count ?? media.edge_media_to_comment?.count ?? null;
    const cover = media.image_versions2?.candidates?.[0]?.url || media.display_url || null;
    const captionText = media.caption?.text ?? media.edge_media_to_caption?.edges?.[0]?.node?.text ?? null;

    if (views !== null || cover) {
      const prev = itemsMap.get(media.code) || { code: media.code };
      itemsMap.set(media.code, {
        code: media.code,
        views: views ?? prev.views ?? null,
        likes: likes ?? prev.likes ?? null,
        comments: comments ?? prev.comments ?? null,
        cover: cover || prev.cover || null,
        captionText: captionText || prev.captionText || null
      });
    }
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === "object") extractFromJson(val, itemsMap, meta);
  }
}

// دریافت کامل لیست تب ریلزها با مرورگر و شنود شبکه
async function fetchReelsTab(env, origin, force = false) {
  const key = new Request(new URL("/cache/reels_sniffer_v10", origin));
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

    // گرم کردن نشست با صفحه ریلز
    const step1 = await page.goto(reelUrl(defaultReelCode), { waitUntil: "domcontentloaded", timeout: 20000 });
    diagnostic.status = step1?.status() ?? null;

    const declineBtn = page.getByRole("button", { name: /Decline optional cookies/i });
    if (await declineBtn.isVisible().catch(() => false)) {
      await declineBtn.click({ timeout: 1500 }).catch(() => {});
    }
    const closeBtn = page.locator('[aria-label="Close"], [aria-label="بستن"]').first();
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click({ timeout: 1500 }).catch(() => {});
    }

    // باز کردن تب ریلز پیج
    const step2 = await page.goto(`https://www.instagram.com/${username}/reels/`, {
      waitUntil: "domcontentloaded",
      timeout: 20000
    });
    if (step2) diagnostic.status = step2.status();

    await page.locator('main a[href*="/reel/"]').first()
      .waitFor({ state: "attached", timeout: 12000 }).catch(() => {});

    await page.waitForTimeout(2500);

    const domData = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('main a[href*="/reel/"]'));
      const cards = links.map(a => {
        const href = a.getAttribute("href") || "";
        const code = href.match(/\/reel\/([\w-]+)/)?.[1] || null;
        const img = a.querySelector("img");
        const cover = img?.src?.startsWith("https://") ? img.src : null;
        const alt = img?.getAttribute("alt") || null;
        const text = (a.innerText || "").trim();
        const viewMatch = text.match(/([\d,.]+(?:\s?[KMB])?)/i);
        return { code, cover, alt, viewsText: viewMatch?.[1] || null };
      }).filter(c => c.code);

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

    const orderedItems = [];
    const seen = new Set();

    for (const domCard of domData.cards) {
      if (seen.has(domCard.code)) continue;
      seen.add(domCard.code);
      const net = itemsMap.get(domCard.code) || {};
      const idx = orderedItems.length + 1;
      orderedItems.push({
        code: domCard.code,
        index: idx,
        title: cleanTitle(net.captionText || domCard.alt, idx),
        views: net.views ?? domCard.viewsText ?? null,
        likes: net.likes ?? null,
        comments: net.comments ?? null,
        cover: net.cover || domCard.cover || null
      });
    }

    for (const [code, net] of itemsMap.entries()) {
      if (seen.has(code)) continue;
      seen.add(code);
      const idx = orderedItems.length + 1;
      orderedItems.push({
        code,
        index: idx,
        title: cleanTitle(net.captionText, idx),
        views: net.views ?? null,
        likes: net.likes ?? null,
        comments: net.comments ?? null,
        cover: net.cover || null
      });
    }

    if (!orderedItems.length) {
      throw new Error(`No reels loaded (HTTP ${diagnostic.status})`);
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

// دریافت سریع آمار تکمیلی از صفحه تکی ریلز (در صورت نبودن لایک/کامنت در JSON)
async function detail(code, origin, cookie) {
  const key = new Request(new URL(`/cache/reel_v10/${code}`, origin));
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

    if (!response.ok) throw new Error("Reel unavailable");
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
    const data = {
      likes: match?.[1] ?? null,
      comments: match?.[2] ?? null,
      cover,
      label: stamp()
    };

    if (match || cover) {
      await caches.default.put(key, Response.json(data, { headers: { "Cache-Control": "max-age=86400" } }));
    }
    return data;
  } catch {
    const old = await caches.default.match(key).catch(() => null);
    return old ? { ...await old.json(), stale: true } : {};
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
  return data;
}

function formatNumber(num) {
  if (num == null) return "در دسترس نیست";
  if (typeof num === "number") return num.toLocaleString("en-US");
  return num;
}

const cb = (text, callback_data) => ({ text, callback_data });

// ساخت دکمه‌های زیر کارت هر ریلز
function reelButtons(code, previous, next, includeBackToList = false) {
  const rows = [
    [cb("🔄 به‌روزرسانی آمار", `s:${code}`)]
  ];
  const nav = [];
  if (previous) nav.push(cb("⬅️ قبلی", `p:${previous}`));
  if (next) nav.push(cb("بعدی ➡️", `p:${next}`));
  if (nav.length) rows.push(nav);
  if (includeBackToList) {
    rows.push([cb("📋 بازگشت به لیست ریلزها", "list:0")]);
  }
  rows.push([{ text: "🔗 مشاهده در اینستاگرام", url: reelUrl(code) }]);
  return { inline_keyboard: rows };
}

// ساخت متن آمار کامل یک ریلز
function buildStatsCaption(item, totalReels, totalPosts, fallbackPost = {}) {
  const views = item?.views ?? null;
  const likes = item?.likes ?? fallbackPost.likes ?? null;
  const comments = item?.comments ?? fallbackPost.comments ?? null;

  const titleLine = item?.title ? `🎬 **${item.title}**` : null;
  const posLine = item?.index
    ? `📍 جایگاه در تب ریلز: ریلز ${item.index} از ${totalReels}`
    : `📍 تعداد ریلزهای تب: ${totalReels}`;
  const postsLine = totalPosts != null ? `📊 کل پست‌های پیج: ${totalPosts}` : null;

  return [
    titleLine,
    posLine,
    postsLine,
    `👁 بازدید: ${formatNumber(views)}`,
    `❤️ لایک: ${formatNumber(likes)}`,
    `💬 کامنت: ${formatNumber(comments)}`,
    `🕒 زمان بررسی: ${stamp()} · تهران`
  ].filter(Boolean).join("\n");
}

// ارسال یا ویرایش لیست شیشه‌ای ریلزها در چت خصوصی
async function sendReelsList(env, origin, chatId, messageId = null, forceRefresh = false) {
  if (messageId) {
    await tg(env, "editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: "⏳ در حال دریافت لیست ریلزهای پیج BME PulseTech..."
    }).catch(() => {});
  }

  const data = await fetchReelsTab(env, origin, forceRefresh);
  const items = data.items;

  if (!items.length) {
    const text = "❌ دریافت لیست ریلزها موقتاً با خطا مواجه شد. لطفاً چند لحظه بعد دوباره امتحان کنید.";
    if (messageId) return tg(env, "editMessageText", { chat_id: chatId, message_id: messageId, text });
    return tg(env, "sendMessage", { chat_id: chatId, text });
  }

  const keyboard = items.map(item => [
    cb(`${item.index}. ${item.title} (👁 ${formatNumber(item.views)})`, `p:${item.code}`)
  ]);
  keyboard.push([cb("🔄 بروزرسانی کل لیست", "list:1")]);

  const text = [
    `🎬 **لیست ریلزهای پیج @${username}**`,
    `📊 کل پست‌های پیج: ${data.totalPosts ?? "-"} · تعداد ریلزها: ${items.length}`,
    "",
    "👇 برای مشاهده کاور و آمار دقیق، یکی از ریلزها را انتخاب کنید:"
  ].join("\n");

  const payload = {
    chat_id: chatId,
    text,
    parse_mode: "Markdown",
    reply_markup: { inline_keyboard: keyboard }
  };

  if (messageId) {
    return tg(env, "editMessageText", { ...payload, message_id: messageId }).catch(() =>
      tg(env, "sendMessage", payload)
    );
  }
  return tg(env, "sendMessage", payload);
}

// نمایش کارت کاور + مشخصات ریلز انتخاب‌شده از لیست شیشه‌ای
async function showReelCard(env, origin, chatId, messageId, code) {
  const data = await fetchReelsTab(env, origin);
  const items = data.items;
  if (!items.length) {
    return tg(env, "sendMessage", { chat_id: chatId, text: "فهرست ریلز موقتاً در دسترس نیست. دستور /reels را بزنید." });
  }

  const index = Math.max(0, items.findIndex(item => item.code === code));
  const item = items[index];
  const cookie = env.INSTAGRAM_COOKIE?.trim();
  const fallbackPost = (item.likes == null || item.comments == null)
    ? await detail(item.code, origin, cookie)
    : {};

  const caption = buildStatsCaption(item, items.length, data.totalPosts, fallbackPost);
  const markup = reelButtons(item.code, items[index - 1]?.code, items[index + 1]?.code, true);

  if (messageId) {
    // اگر پیام قبلی متن (لیست) بوده، حذفش می‌کنیم و عکس کاور را می‌فرستیم؛ اگر عکس بوده ویرایشش می‌کنیم
    try {
      return await tg(env, "editMessageMedia", {
        chat_id: chatId,
        message_id: messageId,
        media: { type: "photo", media: item.cover, caption, parse_mode: "Markdown" },
        reply_markup: markup
      });
    } catch {
      await tg(env, "deleteMessage", { chat_id: chatId, message_id: messageId }).catch(() => {});
    }
  }

  return tg(env, "sendPhoto", {
    chat_id: chatId,
    photo: item.cover,
    caption,
    parse_mode: "Markdown",
    reply_markup: markup
  });
}

// بروزرسانی آمار یک ریلز (هم در حالت اینلاین و هم در چت خصوصی)
async function refreshReelStats(env, origin, code, target, isPrivateChat = false) {
  await tg(env, "editMessageCaption", { ...target, caption: waiting }).catch(() => {});

  const cookie = env.INSTAGRAM_COOKIE?.trim();
  const [reelsData, postData] = await Promise.all([
    fetchReelsTab(env, origin, true),
    detail(code, origin, cookie)
  ]);

  const items = reelsData.items;
  const index = items.findIndex(entry => entry.code === code);
  const item = index >= 0 ? items[index] : { code };

  const caption = buildStatsCaption(item, items.length, reelsData.totalPosts, postData);
  const markup = isPrivateChat && index >= 0
    ? reelButtons(code, items[index - 1]?.code, items[index + 1]?.code, true)
    : reelButtons(code);

  return tg(env, "editMessageCaption", {
    ...target,
    caption,
    parse_mode: "Markdown",
    reply_markup: markup
  });
}

async function dispatch(env, origin, update) {
  // ۱. حالت اینلاین (تایپ @tsgerambot در هر چت)
  const query = update.inline_query;
  if (query) {
    const { items, totalPosts } = await fetchReelsTab(env, origin);
    const q = (query.query || "").trim().toLowerCase();
    const filtered = q
      ? items.filter(i => i.title.toLowerCase().includes(q) || i.code.toLowerCase().includes(q))
      : items;

    const results = filtered.slice(0, 50).map(item => ({
      type: "photo",
      id: item.code,
      photo_url: item.cover,
      thumbnail_url: item.cover,
      title: `${item.index}. ${item.title}`,
      description: `👁 ${formatNumber(item.views)} · ❤️ ${formatNumber(item.likes)} · 💬 ${formatNumber(item.comments)}`,
      caption: buildStatsCaption(item, items.length, totalPosts),
      parse_mode: "Markdown",
      reply_markup: reelButtons(item.code)
    }));

    return tg(env, "answerInlineQuery", {
      inline_query_id: query.id,
      results,
      cache_time: 10,
      is_personal: true,
      ...(!results.length ? { button: { text: "دریافت لیست ریلزها در ربات", start_parameter: "reels" } } : {})
    });
  }

  // وقتی کاربر یک ریلز اینلاین را انتخاب کرد، اگر لایک/کامنتش ناقص بود بلافاصله تکمیل شود
  const chosen = update.chosen_inline_result;
  if (chosen?.inline_message_id && shortcode.test(chosen.result_id)) {
    const data = await fetchReelsTab(env, origin);
    const item = data.items.find(i => i.code === chosen.result_id);
    if (!item || item.likes == null || item.comments == null) {
      return refreshReelStats(env, origin, chosen.result_id, { inline_message_id: chosen.inline_message_id }, false);
    }
    return;
  }

  // ۲. کلیک روی دکمه‌های شیشه‌ای
  const callback = update.callback_query;
  if (callback) {
    await tg(env, "answerCallbackQuery", { callback_query_id: callback.id }).catch(() => {});
    const [action, param] = (callback.data || "").split(":");
    const message = callback.message;

    if (action === "list" && message?.chat) {
      // اگر پیام فعلی عکس کاور بود، حذفش می‌کنیم و لیست شیشه‌ای جدید می‌فرستیم
      if (message.photo) {
        await tg(env, "deleteMessage", { chat_id: message.chat.id, message_id: message.message_id }).catch(() => {});
        return sendReelsList(env, origin, message.chat.id, null, param === "1");
      }
      return sendReelsList(env, origin, message.chat.id, message.message_id, param === "1");
    }

    if (!shortcode.test(param || "")) return;

    if (action === "p" && message?.chat) {
      return showReelCard(env, origin, message.chat.id, message.message_id, param);
    }

    if (action === "s") {
      if (callback.inline_message_id) {
        return refreshReelStats(env, origin, param, { inline_message_id: callback.inline_message_id }, false);
      }
      if (message?.chat) {
        return refreshReelStats(env, origin, param, { chat_id: message.chat.id, message_id: message.message_id }, true);
      }
    }
  }

  // ۳. پیام‌های متنی داخل چت ربات
  const message = update.message;
  const text = (message?.text || "").trim();
  if (!message?.chat || !text) return;

  // دستور /reels یا نوشتن کلمه reels / ریلز
  if (/^(?:\/reels(?:@tsgerambot)?|reels|ریلز)$/i.test(text)) {
    return sendReelsList(env, origin, message.chat.id);
  }

  // دستور /start (شامل حالت استارت از طریق دکمه اینلاین /start reels)
  if (/^\/start(?:@tsgerambot)?(?:\s+reels)?$/i.test(text)) {
    if (text.toLowerCase().includes("reels")) {
      return sendReelsList(env, origin, message.chat.id);
    }
    return tg(env, "sendMessage", {
      chat_id: message.chat.id,
      text: [
        "سلام 👋 به ربات آمار ریلزهای **BME PulseTech** خوش آمدید.",
        "",
        "🔹 **حالت اول (در هر چت و گروه):**",
        "نام ربات `@tsgerambot` را تایپ کنید تا لیست ریلزها با کاور باز شود و با انتخاب هرکدام، کاور و آمارش در چت ارسال شود.",
        "",
        "🔹 **حالت دوم (در همین چت):**",
        "کلمه `reels` یا `/reels` را بفرستید تا لیست دکمه‌ای ریلزها برایتان ارسال شود."
      ].join("\n"),
      parse_mode: "Markdown",
      reply_markup: {
        inline_keyboard: [
          [cb("📋 نمایش لیست ریلزها", "list:0")],
          [{ text: "🔍 تست حالت اینلاین در چت", switch_inline_query_current_chat: "" }]
        ]
      }
    });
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
        sample: sample && { code: sample.code, index: sample.index, title: sample.title, views: sample.views }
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

const revision = "telegram-api-v3";
const username = "bmepulsetech";
const shortcode = /^[\w-]{5,32}$/;
const waiting = "⏳ در حال بررسی…";
const reelUrl = code => `https://www.instagram.com/reel/${code}/`;
const stamp = () => new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tehran"
}).format(new Date());

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
// شناسه ثابت اپلیکیشن وب اینستاگرام برای درخواست‌های JSON
const IG_APP_ID = "936619743392459";

function igHeaders(cookie) {
  const headers = {
    "User-Agent": BROWSER_UA,
    "Accept": "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "X-IG-App-ID": IG_APP_ID,
    "X-Requested-With": "XMLHttpRequest",
    "Referer": `https://www.instagram.com/${username}/`
  };
  if (cookie) {
    headers["Cookie"] = cookie;
    const csrf = cookie.match(/csrftoken=([^;]+)/)?.[1];
    if (csrf) headers["X-CSRFToken"] = csrf;
  }
  return headers;
}

// ۱. دریافت اطلاعات پروفایل، تعداد کل پست‌ها و لیست ریلزها با ویو از API سبک اینستاگرام
async function fetchProfileData(env, origin, force = false) {
  const key = new Request(new URL("/cache/profile_v3", origin));
  const cached = await caches.default.match(key);
  const old = cached ? await cached.json() : null;
  if (!force && old && Date.now() - old.at < 60000) return old;

  const cookie = env.INSTAGRAM_COOKIE?.trim();
  const diagnostic = { status: null, error: null };

  try {
    const apiUrl = `https://www.instagram.com/api/v1/users/web_profile_info/?username=${username}`;
    const res = await fetch(apiUrl, {
      headers: igHeaders(cookie),
      signal: AbortSignal.timeout(8000)
    });
    diagnostic.status = res.status;

    if (!res.ok) {
      throw new Error(`Profile API HTTP ${res.status}`);
    }

    const json = await res.json();
    const user = json?.data?.user;
    if (!user) throw new Error("User data missing in API response");

    const totalPosts = user.edge_owner_to_timeline_media?.count ?? 0;
    const edges = user.edge_owner_to_timeline_media?.edges ?? [];

    // استخراج پست‌ها و ریلزها به ترتیب از جدیدترین (شماره ۱) به قدیمی‌تر
    const items = edges.map((edge, idx) => {
      const node = edge.node;
      return {
        code: node.shortcode,
        index: idx + 1, // شماره پست از جدیدترین
        isVideo: node.is_video,
        views: node.video_view_count ?? node.play_count ?? null,
        likes: node.edge_liked_by?.count ?? node.edge_media_preview_like?.count ?? null,
        comments: node.edge_media_to_comment?.count ?? null,
        cover: node.display_url || node.thumbnail_src
      };
    });

    const value = {
      items,
      totalPosts,
      at: Date.now(),
      label: stamp(),
      diagnostic
    };

    await caches.default.put(key, Response.json(value, {
      headers: { "Cache-Control": "max-age=86400" }
    }));
    return value;
  } catch (error) {
    diagnostic.error = error.message.slice(0, 80);
    return { ...(old || { items: [], totalPosts: null }), stale: true, diagnostic };
  }
}

// ۲. دریافت آمار دقیق یک پست/ریلز خاص (لایک، کامنت، ویو) حتی اگر جزو ۱۲ پست اول پروفایل نباشد
async function fetchPostMetrics(code, origin, cookie) {
  const key = new Request(new URL(`/cache/post_v3/${code}`, origin));
  const diagnostic = { status: null, description: false, image: false, counts: false, error: null };

  try {
    // تلاش اول: گرفتن JSON اختصاصی پست برای دسترسی به تعداد ویو (video_view_count / play_count)
    const infoUrl = `https://www.instagram.com/reel/${code}/?__a=1&__d=dis`;
    const res = await fetch(infoUrl, {
      headers: igHeaders(cookie),
      signal: AbortSignal.timeout(8000)
    });
    diagnostic.status = res.status;

    if (res.ok) {
      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const json = await res.json();
        const media = json?.items?.[0] || json?.graphql?.shortcode_media;
        if (media) {
          const likes = media.like_count ?? media.edge_media_preview_like?.count ?? null;
          const comments = media.comment_count ?? media.edge_media_to_comment?.count ?? null;
          const views = media.play_count ?? media.view_count ?? media.video_view_count ?? null;
          const cover = media.image_versions2?.candidates?.[0]?.url || media.display_url || null;

          diagnostic.counts = likes !== null || views !== null;
          diagnostic.image = Boolean(cover);

          const data = { likes, comments, views, cover, label: stamp(), diagnostic };
          await caches.default.put(key, Response.json(data, { headers: { "Cache-Control": "max-age=86400" } }));
          return data;
        }
      }
    }

    // تلاش دوم (پشتیبان): خواندن متادیتای HTML صفحه پست (همان روشی که الان لایک و کامنت را داد)
    const htmlRes = await fetch(reelUrl(code), {
      headers: {
        "User-Agent": BROWSER_UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        ...(cookie ? { "Cookie": cookie } : {})
      },
      signal: AbortSignal.timeout(8000)
    });
    diagnostic.status = htmlRes.status;

    if (!htmlRes.ok) {
      diagnostic.error = `http_${htmlRes.status}`;
      throw new Error("Reel page HTTP error");
    }

    const html = await htmlRes.text();
    const descMatch = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
    const imgMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
    const description = descMatch?.[1] || "";
    const cover = imgMatch?.[1]?.replace(/&amp;/g, "&") || null;

    // جستجوی تعداد ویو داخل اسکریپت‌های JSON درون صفحه HTML
    const viewMatch = html.match(/"(?:play_count|video_view_count|view_count)"\s*:\s*(\d+)/);
    const views = viewMatch ? Number(viewMatch[1]) : null;

    const countsMatch = description.match(/([\d,.]+[KMB]?) likes?, ([\d,.]+[KMB]?) comments?/i);
    diagnostic.description = Boolean(description);
    diagnostic.image = Boolean(cover);
    diagnostic.counts = Boolean(countsMatch);

    const data = {
      likes: countsMatch?.[1] ?? null,
      comments: countsMatch?.[2] ?? null,
      views,
      cover,
      label: stamp(),
      diagnostic
    };

    await caches.default.put(key, Response.json(data, { headers: { "Cache-Control": "max-age=86400" } }));
    return data;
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
  const data = await fetchProfileData(env, origin);
  const items = data.items;
  if (!items.length) {
    return tg(env, "sendMessage", { chat_id: chat, text: "فهرست پست‌ها موقتاً در دسترس نیست. دوباره تلاش کنید." });
  }
  const index = Math.max(0, items.findIndex(item => item.code === code));
  const item = items[index];
  const total = data.totalPosts || items.length;
  const caption = `پست ${index + 1} از ${total}${data.stale ? "\n(اطلاعات از حافظه موقت)" : ""}`;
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
  const [profileData, postMetrics] = await Promise.all([
    fetchProfileData(env, origin),
    fetchPostMetrics(code, origin, cookie)
  ]);

  const item = profileData.items.find(entry => entry.code === code);
  const views = postMetrics.views ?? item?.views ?? null;
  const likes = postMetrics.likes ?? item?.likes ?? null;
  const comments = postMetrics.comments ?? item?.comments ?? null;

  const postPos = item?.index && profileData.totalPosts
    ? `📌 پست ${item.index} از ${profileData.totalPosts}`
    : profileData.totalPosts
      ? `📊 کل پست‌های پیج: ${profileData.totalPosts}`
      : null;

  const caption = [
    postPos,
    `👁 بازدید: ${formatNumber(views)}`,
    `❤️ لایک: ${formatNumber(likes)}`,
    `💬 کامنت: ${formatNumber(comments)}`,
    `🕒 ${stamp()} · تهران`
  ].filter(Boolean).join("\n");

  return tg(env, "editMessageCaption", { ...params, caption });
}

async function testReel(env, origin, chat) {
  const code = "DgVDf0so3jU";
  const cookie = env.INSTAGRAM_COOKIE?.trim();
  if (!cookie) return tg(env, "sendMessage", { chat_id: chat, text: "کوکی نشست اینستاگرام تنظیم نشده." });

  const [metricsRes, profileRes] = await Promise.allSettled([
    fetchPostMetrics(code, origin, cookie),
    fetchProfileData(env, origin, true)
  ]);

  const post = metricsRes.status === "fulfilled" ? metricsRes.value : {};
  const prof = profileRes.status === "fulfilled" ? profileRes.value : { items: [] };
  const item = prof.items.find(entry => entry.code === code);

  const views = post.views ?? item?.views ?? null;
  const likes = post.likes ?? item?.likes ?? null;
  const comments = post.comments ?? item?.comments ?? null;

  const postOrderLine = item?.index && prof.totalPosts
    ? `📌 جایگاه پست: شماره ${item.index} از ${prof.totalPosts} پست`
    : prof.totalPosts
      ? `📌 کل پست‌های پیج: ${prof.totalPosts} (این پست در ۱۲ پست آخر نیست)`
      : `📌 کل پست‌های پیج: نامشخص`;

  const debug = post.diagnostic || {};
  const profDebug = prof.diagnostic || {};

  const caption = [
    "تست ریلز آموزش IMED",
    postOrderLine,
    `👁 بازدید: ${formatNumber(views)}`,
    `❤️ لایک: ${formatNumber(likes)}`,
    `💬 کامنت: ${formatNumber(comments)}`,
    `🕒 زمان بررسی: ${stamp()} · تهران`,
    reelUrl(code),
    `🔎 وضعیت پست: HTTP ${debug.status ?? "-"} · وضعیت پروفایل: HTTP ${profDebug.status ?? "-"}`,
    profDebug.error ? `⚠️ خطای پروفایل: ${profDebug.error}` : null,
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
    const { items } = await fetchProfileData(env, origin);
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
      ...(!results.length ? { button: { text: "فهرست پست‌ها موقتاً در دسترس نیست", start_parameter: "reels" } } : {})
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
      const data = await fetchProfileData(env, url.origin, true);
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

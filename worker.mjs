const revision = "telegram-graphql-public-v8";
const username = "bmepulsetech";
const defaultReelCode = "DgVDf0so3jU";
const shortcode = /^[\w-]{5,32}$/;
const waiting = "⏳ در حال بررسی…";
const reelUrl = code => `https://www.instagram.com/reel/${code}/`;
const stamp = () => new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tehran"
}).format(new Date());

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const IG_APP_ID = "936619743392459";

// ۱. دریافت اطلاعات از صفحه تکی ریلز (که همیشه HTTP 200 می‌دهد) + استخراج ویو، لایک، کامنت و user_id
async function detail(code, origin, cookie) {
  const key = new Request(new URL(`/cache/reel_v8/${code}`, origin));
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

    // استخراج تعداد ویو از تمام ساختارهای JSON داخل HTML ریلز
    const viewMatch =
      html.match(/"play_count"\s*:\s*(\d+)/) ||
      html.match(/"video_view_count"\s*:\s*(\d+)/) ||
      html.match(/"view_count"\s*:\s*(\d+)/) ||
      html.match(/\\"play_count\\"\s*:\s*(\d+)/) ||
      html.match(/\\"video_view_count\\"\s*:\s*(\d+)/);
    const views = viewMatch ? Number(viewMatch[1]) : null;

    // استخراج آیدی عددی صاحب پیج
    const ownerMatch =
      html.match(/"owner"\s*:\s*\{"id"\s*:\s*"(\d+)"/) ||
      html.match(/"user"\s*:\s*\{"pk"\s*:\s*"?(\d+)"?/) ||
      html.match(/\\"owner\\"\s*:\s*\{\\"id\\"\s*:\s*\\"(\d+)\\"/) ||
      html.match(/"actorID"\s*:\s*"(\d+)"/);
    const ownerId = ownerMatch?.[1] || null;

    // استخراج توکن مهمان (lsd / csrf) از داخل HTML برای زدن کوئری GraphQL بدون نیاز به کوکی!
    const lsd = html.match(/\["LSD",\[\],\{"token":"([^"]+)"\}/)?.[1] || null;
    const csrf = html.match(/"csrf_token":"([^"]+)"/)?.[1] || null;

    const data = {
      likes: match?.[1] ?? null,
      comments: match?.[2] ?? null,
      views,
      cover,
      ownerId,
      lsd,
      csrf,
      label: stamp()
    };

    if (match || cover || views !== null) {
      await caches.default.put(key, Response.json(data, { headers: { "Cache-Control": "max-age=86400" } }));
    }
    return { ...data, diagnostic };
  } catch (error) {
    diagnostic.error ??= error.message.slice(0, 60);
    const old = await caches.default.match(key).catch(() => null);
    return { ...(old ? { ...await old.json(), stale: true } : {}), diagnostic };
  }
}

// ۲. دریافت لیست ریلزها، تعداد بازدید و تعداد کل پست‌ها از طریق GraphQL عمومی وب (بدون نیاز به کوکی لاگین!)
async function fetchReelsTab(env, origin, force = false, seedPost = null) {
  const key = new Request(new URL("/cache/reels_graphql_v8", origin));
  const cached = await caches.default.match(key);
  const old = cached ? await cached.json() : null;
  if (!force && old && Date.now() - old.at < 45000) return old;

  const diagnostic = {
    status: null,
    error: null,
    userId: seedPost?.ownerId || old?.userId || null
  };

  try {
    // دریافت اطلاعات پایه و توکن مهمان (lsd / csrf) از یک ریلز عمومی (بدون فرستادن کوکی منقضی‌شده!)
    const basePost = seedPost?.ownerId ? seedPost : await detail(defaultReelCode, origin, null);
    const userId = basePost.ownerId || diagnostic.userId;
    diagnostic.userId = userId;
    if (!userId) throw new Error("Owner ID not found");

    const headers = {
      "User-Agent": BROWSER_UA,
      "Accept": "*/*",
      "Accept-Language": "en-US,en;q=0.9",
      "Content-Type": "application/x-www-form-urlencoded",
      "X-IG-App-ID": IG_APP_ID,
      "X-ASBD-ID": "129477",
      "X-FB-Friendly-Name": "PolarisProfileReelsTabContentQuery",
      "Origin": "https://www.instagram.com",
      "Referer": `https://www.instagram.com/${username}/reels/`
    };
    if (basePost.lsd) headers["X-FB-LSD"] = basePost.lsd;
    if (basePost.csrf) {
      headers["X-CSRFToken"] = basePost.csrf;
      headers["Cookie"] = `csrftoken=${basePost.csrf}`;
    }

    // کوئری GraphQL عمومی تب ریلزها (PolarisProfileReelsTabContentQuery)
    const variables = JSON.stringify({
      data: {
        include_feed_video: true,
        page_size: 24,
        target_user_id: userId
      }
    });

    const body = new URLSearchParams({
      variables,
      doc_id: "7845608568889402" // شناسه کوئری عمومی تب ریلز در وب اینستاگرام
    });
    if (basePost.lsd) body.set("lsd", basePost.lsd);

    const res = await fetch("https://www.instagram.com/graphql/query", {
      method: "POST",
      headers,
      body: body.toString(),
      signal: AbortSignal.timeout(8000)
    });

    diagnostic.status = res.status;
    const text = await res.text();
    if (text.trim().startsWith("<")) {
      throw new Error(`GraphQL returned HTML (HTTP ${res.status})`);
    }

    const json = JSON.parse(text);
    const connection = json?.data?.xdt_api__v1__clips__user__connection_v2;
    const edges = connection?.edges || [];

    let totalPosts = old?.totalPosts ?? null;
    const items = edges.map((edge, idx) => {
      const media = edge?.node?.media || edge?.node || {};
      if (totalPosts == null && media.user?.media_count != null) {
        totalPosts = media.user.media_count;
      }
      return {
        code: media.code,
        index: idx + 1,
        views: media.play_count ?? media.view_count ?? null,
        likes: media.like_count ?? null,
        comments: media.comment_count ?? null,
        cover: media.image_versions2?.candidates?.[0]?.url || null
      };
    }).filter(i => i.code);

    // تلاش پشتیبان برای گرفتن تعداد کل پست‌ها از کوئری عمومی پروفایل در صورت نامشخص بودن
    if (totalPosts == null) {
      try {
        const profBody = new URLSearchParams({
          variables: JSON.stringify({ id: userId, render_surface: "PROFILE" }),
          doc_id: "7663723823674585"
        });
        if (basePost.lsd) profBody.set("lsd", basePost.lsd);
        const profRes = await fetch("https://www.instagram.com/graphql/query", {
          method: "POST",
          headers,
          body: profBody.toString(),
          signal: AbortSignal.timeout(6000)
        });
        const profText = await profRes.text();
        if (!profText.trim().startsWith("<")) {
          const profJson = JSON.parse(profText);
          totalPosts = profJson?.data?.user?.media_count ?? null;
        }
      } catch {}
    }

    const value = {
      items,
      userId,
      totalPosts,
      at: Date.now(),
      label: stamp(),
      diagnostic
    };

    if (items.length > 0) {
      await caches.default.put(key, Response.json(value, {
        headers: { "Cache-Control": "max-age=86400" }
      }));
    }
    return value;
  } catch (error) {
    diagnostic.error = error.message.slice(0, 95);
    return { ...(old || { items: [], totalPosts: null }), stale: true, diagnostic };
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

  // بدون فرستادن کوکی منقضی‌شده، اطلاعات عمومی را می‌گیریم
  const postData = await detail(code, origin, null);
  const reelsData = await fetchReelsTab(env, origin, false, postData);

  const item = reelsData.items.find(entry => entry.code === code);
  const views = item?.views ?? postData.views ?? null;
  const likes = item?.likes ?? postData.likes ?? null;
  const comments = item?.comments ?? postData.comments ?? null;

  const posText = item?.index
    ? `🎬 ریلز ${item.index} از ${reelsData.items.length}`
    : `🎬 ریلزهای بررسی‌شده: ${reelsData.items.length}`;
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

  // درخواست بدون کوکی (مهمان) تا کوکی منقضی‌شده باعث ریدایرکت لاگین نشود
  const post = await detail(code, origin, null);
  const reels = await fetchReelsTab(env, origin, true, post);

  const item = reels.items.find(entry => entry.code === code);

  const views = item?.views ?? post.views ?? null;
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
    `🔎 پست: HTTP ${debug.status ?? "-"} · تب ریلز: HTTP ${rDebug.status ?? "-"}`,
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

// import { launch } from "@cloudflare/playwright";

// const revision = "telegram-chromium-session-v1";
// const profile = "https://www.instagram.com/bmepulsetech/reels/";
// const shortcode = /^[\w-]{5,32}$/;
// const waiting = "⏳ در حال بررسی…";
// const reelUrl = code => `https://www.instagram.com/reel/${code}/`;
// const stamp = () => new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
//   dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tehran"
// }).format(new Date());

// async function readGrid(html) {
//   const cards = new Map();
//   let current;
//   const selector = 'main a[href*="/reel/"]';
//   await new HTMLRewriter()
//     .on(selector, {
//       element(el) {
//         const code = el.getAttribute("href")?.match(/\/reel\/([\w-]+)\/?$/)?.[1];
//         if (!code) return;
//         const card = {code, text: "", cover: null, viewIcon: false};
//         current = card;
//         cards.set(code, card);
//         el.onEndTag(() => { current = undefined; });
//       },
//       text(chunk) {
//         if (current) current.text += chunk.text;
//       }
//     })
//     .on(`${selector} img`, {element(el) {
//       const src = el.getAttribute("src");
//       if (current && src?.startsWith("https://")) current.cover = src;
//     }})
//     .on(`${selector} [aria-label="View Count Icon"]`, {element() {
//       if (current) current.viewIcon = true;
//     }})
//     .transform(new Response(html, {headers: {"content-type": "text/html; charset=utf-8"}})).text();
//   return [...cards.values()].filter(card => card.cover).map(({text, viewIcon, ...card}) => {
//     const found = text.trim().match(/(?:^|\s)([\d,.]+(?:\s?[KMB])?)$/i);
//     const views = found && (viewIcon || found[0].trim() === text.trim()) ? found[1] : null;
//     return {...card, views};
//   });
// }

// function instagramSession(env) {
//   return env.INSTAGRAM_COOKIE?.match(/(?:^|;\s*)sessionid=([^;\s]+)/)?.[1];
// }

// function instagramGate(url) {
//   const {hostname, pathname} = new URL(url);
//   if (hostname !== "www.instagram.com") return "unexpected_destination";
//   if (/^\/(?:challenge|checkpoint)(?:\/|$)/i.test(pathname)) return "verification_required";
//   if (/^\/accounts\/(?:login|onetap)(?:\/|$)/i.test(pathname)) return "login_required";
//   return null;
// }

// async function publicReelsHtml(env) {
//   const session = instagramSession(env);
//   if (!session) throw new Error("session_missing");
//   const browser = await launch(env.BROWSER);
//   try {
//     const context = await browser.newContext();
//     try {
//       await context.addCookies([{
//         name: "sessionid",
//         value: session,
//         url: "https://www.instagram.com/"
//       }]);
//     } catch {
//       throw new Error("session_setup_failed");
//     }
//     const page = await context.newPage();
//     const response = await page.goto(profile, {waitUntil: "domcontentloaded", timeout: 12000});
//     const initialGate = instagramGate(page.url());
//     if (initialGate) throw new Error(initialGate);
//     if (response && response.status() >= 400) {
//       throw new Error(`Instagram HTTP ${response.status()}`);
//     }
//     const optional = page.getByRole("button", {name: "Decline optional cookies"});
//     if (await optional.isVisible()) await optional.click({timeout: 1500});
//     await page.locator('main a[href*="/reel/"] [aria-label="View Count Icon"]')
//       .first().waitFor({state: "attached", timeout: 7500}).catch(error => {
//         if (error.name !== "TimeoutError") throw error;
//       });
//     const finalGate = instagramGate(page.url());
//     if (finalGate) throw new Error(finalGate);
//     return await page.content();
//   } finally {
//     await browser.close();
//   }
// }

// async function grid(env, origin, force = false) {
//   const key = new Request(new URL("/cache/reels-session-v1", origin));
//   const cached = await caches.default.match(key);
//   const old = cached ? await cached.json() : null;
//   if (!force && old && Date.now() - old.at < 25000) return old;
//   try {
//     const page = await publicReelsHtml(env);
//     const items = await readGrid(page);
//     const cardsWithViews = items.filter(item => item.views !== null).length;
//     if (!cardsWithViews) {
//       const diagnostic = {
//         title: page.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.slice(0, 120) ?? null,
//         reelLinks: (page.match(/href=["'][^"']*\/reel\/[\w-]+/gi) ?? []).length,
//         cardsWithCover: items.length,
//         cardsWithViews
//       };
//       console.warn("reel_grid_diagnostic", JSON.stringify(diagnostic));
//       return {...(old || {items: []}), stale: true, diagnostic};
//     }
//     const value = {items, at: Date.now(), label: stamp()};
//     await caches.default.put(key, Response.json(value, {headers: {"Cache-Control":"max-age=86400"}}));
//     return value;
//   } catch (error) {
//     const known = ["session_missing", "session_setup_failed", "unexpected_destination", "login_required", "verification_required"];
//     const failure = known.includes(error.message) ? error.message :
//       /^Instagram HTTP \d{3}$/.test(error.message) ? error.message :
//       error.name === "TimeoutError" ? "browser_timeout" : "browser_run_failed";
//     console.warn("Public grid unavailable", failure);
//     return {...(old || {items: []}), stale: true, diagnostic: {error: failure}};
//   }
// }

// async function detail(code, origin, cookie) {
//   const key = new Request(new URL(`/cache/reel/${code}`, origin));
//   const diagnostic = {status:null, description:false, image:false, counts:false, error:null};
//   try {
//     const start = new URL(reelUrl(code));
//     const options = cookie ? {headers: {Cookie: cookie}, redirect: "manual"} : {};
//     const request = url => fetch(url, {...options, signal: AbortSignal.timeout(6500)});
//     let response = await request(start);
//     const redirects = [301, 302, 303, 307, 308];
//     const describeRedirect = (result, base) => {
//       const location = redirects.includes(result.status) ? result.headers.get("Location") : null;
//       const target = location ? new URL(location, base) :
//         result.redirected ? new URL(result.url) : null;
//       if (target) {
//         diagnostic.redirectTarget = (target.hostname + target.pathname).slice(0, 140);
//         diagnostic.loginRedirect = /^\/(?:accounts\/(?:login|onetap)|challenge|checkpoint)(?:\/|$)/i.test(target.pathname);
//       }
//       return target;
//     };
//     diagnostic.status = response.status;
//     const target = describeRedirect(response, start);
//     const sameReel = target?.pathname.match(/^\/(?:[\w.]+\/)?reels?\/([\w-]+)\/?$/)?.[1] === code;
//     if (cookie && redirects.includes(response.status) && sameReel &&
//         target.origin === start.origin && !target.username && !target.password &&
//         target.pathname !== start.pathname) {
//       diagnostic.initialStatus = response.status;
//       response = await request(new URL(target.pathname, start));
//       diagnostic.status = response.status;
//       describeRedirect(response, target);
//     }
//     if (!response.ok) {
//       diagnostic.error = "http_error";
//       throw new Error("Reel unavailable");
//     }
//     let description = "";
//     let cover = null;
//     await new HTMLRewriter()
//       .on('meta[property="og:description"]', {element(el) {
//         description = el.getAttribute("content") || "";
//       }})
//       .on('meta[property="og:image"]', {element(el) {
//         const value = el.getAttribute("content");
//         if (value?.startsWith("https://")) cover = value;
//       }})
//       .transform(response).arrayBuffer();
//     const match = description.match(/([\d,.]+) likes?, ([\d,.]+) comments?/i);
//     diagnostic.description = Boolean(description);
//     diagnostic.image = Boolean(cover);
//     diagnostic.counts = Boolean(match);
//     if (!match && !cover) {
//       diagnostic.error = "missing_metadata";
//       throw new Error("Missing post metadata");
//     }
//     const data = {likes: match?.[1], comments: match?.[2], cover, label: stamp()};
//     if (!cookie) await caches.default.put(key, Response.json(data, {headers: {"Cache-Control":"max-age=86400"}}));
//     return {...data, diagnostic};
//   } catch (error) {
//     diagnostic.error ??= error.name;
//     if (cookie) return {diagnostic};
//     const old = await caches.default.match(key).catch(() => null);
//     return {...(old ? {...await old.json(), stale:true} : {}), diagnostic};
//   }
// }

// async function tg(env, method, params) {
//   const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
//     method: "POST", headers: {"content-type":"application/json"}, body: JSON.stringify(params),
//     signal: AbortSignal.timeout(8000)
//   });
//   const data = await response.json();
//   if (!data.ok && !data.description?.includes("message is not modified")) {
//     throw new Error(`${method}: ${data.error_code}`);
//   }
// }

// const cb = (text, callback_data) => ({text, callback_data});
// function buttons(code, previous, next) {
//   const nav = [];
//   if (previous) nav.push(cb("قبلی", `p:${previous}`));
//   if (next) nav.push(cb("بعدی", `p:${next}`));
//   return {inline_keyboard: [
//     [cb("استعلام / به‌روزرسانی", `s:${code}`)],
//     ...(nav.length ? [nav] : []),
//     [{text:"باز کردن ریلز", url: reelUrl(code)}]
//   ]};
// }

// async function card(env, origin, chat, message, code) {
//   const data = await grid(env, origin);
//   const items = data.items;
//   if (!items.length) return tg(env, "sendMessage", {chat_id: chat, text:"فهرست ریلز موقتاً در دسترس نیست. /start را دوباره بزن."});
//   const index = Math.max(0, items.findIndex(item => item.code === code));
//   const item = items[index];
//   const caption = `ریلز ${index + 1} از ${items.length}${data.stale ? "\nفهرست آخرین بارگذاری" : ""}`;
//   const target = {chat_id:chat, reply_markup:buttons(item.code, items[index-1]?.code, items[index+1]?.code)};
//   if (message) return tg(env, "editMessageMedia", {...target, message_id:message,
//     media:{type:"photo", media:item.cover, caption}});
//   return tg(env, "sendPhoto", {...target, photo:item.cover, caption});
// }

// async function report(env, origin, code, target, markup, showWaiting) {
//   const params = {...target, reply_markup:markup || buttons(code)};
//   if (showWaiting) await tg(env, "editMessageCaption", {...params, caption:waiting}).catch(() => {});
//   const [data, metrics] = await Promise.all([grid(env, origin), detail(code, origin)]);
//   const item = data.items.find(entry => entry.code === code);
//   const line = (label, count, stale, date) => `${label} ${count ?? "در دسترس نیست"}${count && stale ? ` · آخرین ثبت ${date}` : ""}`;
//   const caption = [
//     line("👁 بازدید", item?.views, data.stale, data.label),
//     line("❤️ لایک", metrics.likes, metrics.stale, metrics.label),
//     line("💬 کامنت", metrics.comments, metrics.stale, metrics.label),
//     `🕒 ${stamp()} · تهران`
//   ].join("\n");
//   return tg(env, "editMessageCaption", {...params, caption});
// }

// async function testReel(env, origin, chat) {
//   const code = "DgVDf0so3jU";
//   const cookie = env.INSTAGRAM_COOKIE?.trim();
//   if (!cookie) return tg(env, "sendMessage", {chat_id: chat, text: "کوکی نشست اینستاگرام تنظیم نشده."});
//   const [metrics, data] = await Promise.allSettled([detail(code, origin, cookie), grid(env, origin)]);
//   const post = metrics.status === "fulfilled" ? metrics.value : {};
//   const list = data.status === "fulfilled" ? data.value : {items: []};
//   const item = list.items.find(entry => entry.code === code);
//   const count = (value, source) => value == null ? "در دسترس نیست" :
//     source.stale ? `${value} · آخرین ثبت ${source.label}` : value;
//   const debug = post.diagnostic || {};
//   const yesNo = value => value ? "دارد" : "ندارد";
//   const gridLinks = list.diagnostic?.reelLinks ?? (list.items.length || "نامشخص");
//   const statusText = {
//     session_missing: "کوکی نشست اینستاگرام تنظیم نشده.",
//     login_required: "اینستاگرام از Chromium ورود دوباره می‌خواهد.",
//     verification_required: "اینستاگرام تأیید امنیتی می‌خواهد."
//   }[list.diagnostic?.error];
//   const caption = [
//     "تست ریلز آموزش IMED",
//     `👁 بازدید ${count(item?.views, list)}`,
//     `❤️ لایک ${count(post.likes, post)}`,
//     `💬 کامنت ${count(post.comments, post)}`,
//     `🕒 زمان بررسی ${stamp()} · تهران`,
//     reelUrl(code),
//     `🔎 صفحهٔ پست · HTTP ${debug.status ?? "بدون پاسخ"} · og:description ${yesNo(debug.description)} · og:image ${yesNo(debug.image)}`,
//     debug.redirectTarget ? `↪ مقصد انتقال ${debug.redirectTarget}${debug.initialStatus ? ` · پاسخ اولیه ${debug.initialStatus}` : ""}` : null,
//     debug.loginRedirect ? "نشست اینستاگرام نیاز به ورود یا تأیید مجدد دارد." : null,
//     `آمار در متادیتا ${yesNo(debug.counts)} · انتقال به ورود ${debug.loginRedirect ? "بله" : "خیر"}`,
//     `لینک‌های تب ریلز ${gridLinks}${list.diagnostic?.error ? ` · خطای Chromium: ${list.diagnostic.error}` : ""}`,
//     statusText
//   ].filter(Boolean).join("\n");
//   const cover = post.cover || item?.cover;
//   if (cover) {
//     try {
//       await tg(env, "sendPhoto", {chat_id: chat, photo: cover, caption});
//       return;
//     } catch {
//       console.warn("Telegram could not send the reel cover");
//     }
//   }
//   return tg(env, "sendMessage", {chat_id: chat, text: caption});
// }

// async function dispatch(env, origin, update) {
//   const query = update.inline_query;
//   if (query) {
//     const {items} = await grid(env, origin);
//     const results = items.slice(0, 50).map(({code, cover}) => ({
//       type:"photo", id:code, photo_url:cover, thumbnail_url:cover, caption:waiting, reply_markup:buttons(code)
//     }));
//     return tg(env, "answerInlineQuery", {inline_query_id:query.id, results, cache_time:0, is_personal:true,
//       ...(!results.length ? {button:{text:"فهرست ریلز موقتاً در دسترس نیست", start_parameter:"reels"}} : {})});
//   }
//   const chosen = update.chosen_inline_result;
//   if (chosen?.inline_message_id && shortcode.test(chosen.result_id)) {
//     return report(env, origin, chosen.result_id, {inline_message_id:chosen.inline_message_id});
//   }
//   const callback = update.callback_query;
//   if (callback) {
//     await tg(env, "answerCallbackQuery", {callback_query_id:callback.id}).catch(() => {});
//     const [action, code] = (callback.data || "").split(":");
//     if (!shortcode.test(code || "")) return;
//     const message = callback.message;
//     if (action === "p" && message?.chat) return card(env, origin, message.chat.id, message.message_id, code);
//     if (action === "s") {
//       const target = callback.inline_message_id ? {inline_message_id:callback.inline_message_id} :
//         message?.chat ? {chat_id:message.chat.id, message_id:message.message_id} : null;
//       if (target) return report(env, origin, code, target, message?.reply_markup, true);
//     }
//   }
//   const message = update.message;
//   if (/^\/reel(?:@tsgerambot)?(?:\s|$)/i.test(message?.text || "")) {
//     return testReel(env, origin, message.chat.id);
//   }
//   if (/^\/start(?:@tsgerambot)?(?:\s|$)/i.test(message?.text || "")) return tg(env, "sendMessage", {chat_id: message.chat.id, text: "سلام 👋 ربات وصل است."});
// }

// export {readGrid, dispatch};
// export default {
//   async fetch(request, env, ctx) {
//     const url = new URL(request.url);
//     if (request.method === "GET" && url.pathname === "/") return Response.json({ok:true, bot:"tsgerambot", revision});
//     if (request.method !== "POST" || !["/probe", "/webhook"].includes(url.pathname)) return new Response(null, {status:404});
//     if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
//       console.warn("probe_auth",
//   !env.TELEGRAM_WEBHOOK_SECRET ? "secret_missing" :
//   !request.headers.has("X-Telegram-Bot-Api-Secret-Token") ? "header_missing" :
//   "secret_mismatch");
//       return new Response(null, {status:403});
//     }
//     if (url.pathname === "/probe") {
//       const data = await grid(env, url.origin, true);
//       const sample = data.items.find(item => item.views);
//       return Response.json({ok:!!sample && !data.stale, revision, reels:data.items.length, diagnostic:data.diagnostic,
//         sample:sample && {code:sample.code, views:sample.views}});
//     }
//     if (!env.TELEGRAM_BOT_TOKEN) return new Response(null, {status:503});
//     let update;
//     try { update = await request.json(); }
//     catch { return new Response(null, {status:400}); }
//     ctx.waitUntil(dispatch(env, url.origin, update).catch(error => console.warn("Telegram update", error.name, /^\w+: \d+$/.test(error.message) ? error.message : "")));
//     return Response.json({ok:true});
//   }
// };
import { launch } from "@cloudflare/playwright";

const revision = "telegram-chromium-v2";
const profile = "https://www.instagram.com/bmepulsetech/reels/";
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

async function readGrid(html) {
  const cards = new Map();
  let current;
  const selector = 'main a[href*="/reel/"]';
  await new HTMLRewriter()
    .on(selector, {
      element(el) {
        const code = el.getAttribute("href")?.match(/\/reel\/([\w-]+)\/?$/)?.[1];
        if (!code) return;
        const card = {code, text: "", cover: null, viewIcon: false};
        current = card;
        cards.set(code, card);
        el.onEndTag(() => { current = undefined; });
      },
      text(chunk) {
        if (current) current.text += chunk.text;
      }
    })
    .on(`${selector} img`, {element(el) {
      const src = el.getAttribute("src");
      if (current && src?.startsWith("https://")) current.cover = src;
    }})
    .on(`${selector} [aria-label="View Count Icon"]`, {element() {
      if (current) current.viewIcon = true;
    }})
    .transform(new Response(html, {headers: {"content-type": "text/html; charset=utf-8"}})).text();
  return [...cards.values()].filter(card => card.cover).map(({text, viewIcon, ...card}) => {
    const found = text.trim().match(/(?:^|\s)([\d,.]+(?:\s?[KMB])?)$/i);
    const views = found && (viewIcon || found[0].trim() === text.trim()) ? found[1] : null;
    return {...card, views};
  });
}

async function publicReelsHtml(env) {
  const browser = await launch(env.BROWSER);
  try {
    const context = await browser.newContext({
      userAgent: BROWSER_UA,
      viewport: { width: 1280, height: 800 }
    });

    const cookies = parseCookies(env.INSTAGRAM_COOKIE?.trim());
    if (cookies.length) {
      await context.addCookies(cookies);
    }

    const page = await context.newPage();
    const response = await page.goto(profile, {waitUntil: "domcontentloaded", timeout: 25000});
    if (response && response.status() >= 400) {
      throw new Error(`Instagram HTTP ${response.status()}`);
    }
    if (new URL(page.url()).pathname.startsWith("/accounts/login")) {
      throw new Error("Instagram requires login");
    }

    const optional = page.getByRole("button", {name: "Decline optional cookies"});
    if (await optional.isVisible().catch(() => false)) {
      await optional.click({timeout: 1500}).catch(() => {});
    }

    await page.locator('main a[href*="/reel/"]')
      .first().waitFor({state: "attached", timeout: 15000}).catch(error => {
        if (error.name !== "TimeoutError") throw error;
      });

    await page.waitForTimeout(2000);
    return await page.content();
  } finally {
    await browser.close();
  }
}

async function grid(env, origin, force = false) {
  const key = new Request(new URL("/cache/reels", origin));
  const cached = await caches.default.match(key);
  const old = cached ? await cached.json() : null;
  if (!force && old && Date.now() - old.at < 25000) return old;
  try {
    const page = await publicReelsHtml(env);
    const items = await readGrid(page);
    const cardsWithViews = items.filter(item => item.views !== null).length;
    if (!cardsWithViews) {
      const diagnostic = {
        title: page.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.slice(0, 120) ?? null,
        reelLinks: (page.match(/href=["'][^"']*\/reel\/[\w-]+/gi) ?? []).length,
        cardsWithCover: items.length,
        cardsWithViews
      };
      console.warn("reel_grid_diagnostic", JSON.stringify(diagnostic));
      return {...(old || {items: []}), stale: true, diagnostic};
    }
    const value = {items, at: Date.now(), label: stamp()};
    await caches.default.put(key, Response.json(value, {headers: {"Cache-Control":"max-age=86400"}}));
    return value;
  } catch (error) {
    console.warn("Public grid unavailable", error.message);
    return {...(old || {items: []}), stale: true, diagnostic: {error: error.message.slice(0, 80)}};
  }
}

async function detail(code, origin, cookie) {
  const key = new Request(new URL(`/cache/reel/${code}`, origin));
  const diagnostic = {status:null, description:false, image:false, counts:false, error:null};
  try {
    const start = new URL(reelUrl(code));
    const headers = {
      "User-Agent": BROWSER_UA,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none"
    };
    if (cookie) headers["Cookie"] = cookie;

    const options = {headers, redirect: "manual"};
    const request = url => fetch(url, {...options, signal: AbortSignal.timeout(8000)});
    let response = await request(start);
    const redirects = [301, 302, 303, 307, 308];
    const describeRedirect = (result, base) => {
      const location = redirects.includes(result.status) ? result.headers.get("Location") : null;
      const target = location ? new URL(location, base) :
        result.redirected ? new URL(result.url) : null;
      if (target) {
        diagnostic.redirectTarget = (target.hostname + target.pathname).slice(0, 140);
        diagnostic.loginRedirect = /^\/(?:accounts\/(?:login|onetap)|challenge|checkpoint)(?:\/|$)/i.test(target.pathname);
      }
      return target;
    };
    diagnostic.status = response.status;
    const target = describeRedirect(response, start);
    const sameReel = target?.pathname.match(/^\/(?:[\w.]+\/)?reels?\/([\w-]+)\/?$/)?.[1] === code;
    if (redirects.includes(response.status) && sameReel &&
        target.origin === start.origin && !target.username && !target.password &&
        target.pathname !== start.pathname) {
      diagnostic.initialStatus = response.status;
      response = await request(new URL(target.pathname, start));
      diagnostic.status = response.status;
      describeRedirect(response, target);
    }
    if (!response.ok) {
      diagnostic.error = "http_error";
      throw new Error("Reel unavailable");
    }
    let description = "";
    let cover = null;
    await new HTMLRewriter()
      .on('meta[property="og:description"]', {element(el) {
        description = el.getAttribute("content") || "";
      }})
      .on('meta[property="og:image"]', {element(el) {
        const value = el.getAttribute("content");
        if (value?.startsWith("https://")) cover = value;
      }})
      .transform(response).arrayBuffer();
    const match = description.match(/([\d,.]+[KMB]?) likes?, ([\d,.]+[KMB]?) comments?/i);
    diagnostic.description = Boolean(description);
    diagnostic.image = Boolean(cover);
    diagnostic.counts = Boolean(match);
    if (!match && !cover) {
      diagnostic.error = "missing_metadata";
      throw new Error("Missing post metadata");
    }
    const data = {likes: match?.[1], comments: match?.[2], cover, label: stamp()};
    if (!cookie) await caches.default.put(key, Response.json(data, {headers: {"Cache-Control":"max-age=86400"}}));
    return {...data, diagnostic};
  } catch (error) {
    diagnostic.error ??= error.name;
    if (cookie) return {diagnostic};
    const old = await caches.default.match(key).catch(() => null);
    return {...(old ? {...await old.json(), stale:true} : {}), diagnostic};
  }
}

async function tg(env, method, params) {
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: {"content-type":"application/json"}, body: JSON.stringify(params),
    signal: AbortSignal.timeout(8000)
  });
  const data = await response.json();
  if (!data.ok && !data.description?.includes("message is not modified")) {
    throw new Error(`${method}: ${data.error_code}`);
  }
}

const cb = (text, callback_data) => ({text, callback_data});
function buttons(code, previous, next) {
  const nav = [];
  if (previous) nav.push(cb("قبلی", `p:${previous}`));
  if (next) nav.push(cb("بعدی", `p:${next}`));
  return {inline_keyboard: [
    [cb("استعلام / به‌روزرسانی", `s:${code}`)],
    ...(nav.length ? [nav] : []),
    [{text:"باز کردن ریلز", url: reelUrl(code)}]
  ]};
}

async function card(env, origin, chat, message, code) {
  const data = await grid(env, origin);
  const items = data.items;
  if (!items.length) return tg(env, "sendMessage", {chat_id: chat, text:"فهرست ریلز موقتاً در دسترس نیست. /start را دوباره بزن."});
  const index = Math.max(0, items.findIndex(item => item.code === code));
  const item = items[index];
  const caption = `ریلز ${index + 1} از ${items.length}${data.stale ? "\nفهرست آخرین بارگذاری" : ""}`;
  const target = {chat_id:chat, reply_markup:buttons(item.code, items[index-1]?.code, items[index+1]?.code)};
  if (message) return tg(env, "editMessageMedia", {...target, message_id:message,
    media:{type:"photo", media:item.cover, caption}});
  return tg(env, "sendPhoto", {...target, photo:item.cover, caption});
}

async function report(env, origin, code, target, markup, showWaiting) {
  const params = {...target, reply_markup:markup || buttons(code)};
  if (showWaiting) await tg(env, "editMessageCaption", {...params, caption:waiting}).catch(() => {});
  const cookie = env.INSTAGRAM_COOKIE?.trim();
  const [data, metrics] = await Promise.all([grid(env, origin), detail(code, origin, cookie)]);
  const item = data.items.find(entry => entry.code === code);
  const line = (label, count, stale, date) => `${label} ${count ?? "در دسترس نیست"}${count && stale ? ` · آخرین ثبت ${date}` : ""}`;
  const caption = [
    line("👁 بازدید", item?.views, data.stale, data.label),
    line("❤️ لایک", metrics.likes, metrics.stale, metrics.label),
    line("💬 کامنت", metrics.comments, metrics.stale, metrics.label),
    `🕒 ${stamp()} · تهران`
  ].join("\n");
  return tg(env, "editMessageCaption", {...params, caption});
}

async function testReel(env, origin, chat) {
  const code = "DgVDf0so3jU";
  const cookie = env.INSTAGRAM_COOKIE?.trim();
  if (!cookie) return tg(env, "sendMessage", {chat_id: chat, text: "کوکی نشست اینستاگرام تنظیم نشده."});
  const [metrics, data] = await Promise.allSettled([detail(code, origin, cookie), grid(env, origin)]);
  const post = metrics.status === "fulfilled" ? metrics.value : {};
  const list = data.status === "fulfilled" ? data.value : {items: []};
  const item = list.items.find(entry => entry.code === code);
  const count = (value, source) => value == null ? "در دسترس نیست" :
    source.stale ? `${value} · آخرین ثبت ${source.label}` : value;
  const debug = post.diagnostic || {};
  const gridDebug = list.diagnostic || {};
  const yesNo = value => value ? "دارد" : "ندارد";
  const gridLinks = gridDebug.reelLinks ?? (list.items.length || "نامشخص");
  const gridErr = gridDebug.error ? ` · خطای گرید: ${gridDebug.error}` : "";
  const caption = [
    "تست ریلز آموزش IMED",
    `👁 بازدید ${count(item?.views, list)}`,
    `❤️ لایک ${count(post.likes, post)}`,
    `💬 کامنت ${count(post.comments, post)}`,
    `🕒 زمان بررسی ${stamp()} · تهران`,
    reelUrl(code),
    `🔎 صفحهٔ پست · HTTP ${debug.status ?? "بدون پاسخ"} · og:description ${yesNo(debug.description)} · og:image ${yesNo(debug.image)}`,
    debug.redirectTarget ? `↪ مقصد انتقال ${debug.redirectTarget}${debug.initialStatus ? ` · پاسخ اولیه ${debug.initialStatus}` : ""}` : null,
    debug.loginRedirect ? "نشست اینستاگرام نیاز به ورود یا تأیید مجدد دارد." : null,
    `آمار در متادیتا ${yesNo(debug.counts)} · انتقال به ورود ${debug.loginRedirect ? "بله" : "خیر"}`,
    `لینک‌های تب ریلز ${gridLinks}${debug.error ? ` · خطای پست: ${debug.error}` : ""}${gridErr}`
  ].filter(Boolean).join("\n");
  const cover = post.cover || item?.cover;
  if (cover) {
    try {
      await tg(env, "sendPhoto", {chat_id: chat, photo: cover, caption});
      return;
    } catch {
      console.warn("Telegram could not send the reel cover");
    }
  }
  return tg(env, "sendMessage", {chat_id: chat, text: caption});
}

async function dispatch(env, origin, update) {
  const query = update.inline_query;
  if (query) {
    const {items} = await grid(env, origin);
    const results = items.slice(0, 50).map(({code, cover}) => ({
      type:"photo", id:code, photo_url:cover, thumbnail_url:cover, caption:waiting, reply_markup:buttons(code)
    }));
    return tg(env, "answerInlineQuery", {inline_query_id:query.id, results, cache_time:0, is_personal:true,
      ...(!results.length ? {button:{text:"فهرست ریلز موقتاً در دسترس نیست", start_parameter:"reels"}} : {})});
  }
  const chosen = update.chosen_inline_result;
  if (chosen?.inline_message_id && shortcode.test(chosen.result_id)) {
    return report(env, origin, chosen.result_id, {inline_message_id:chosen.inline_message_id});
  }
  const callback = update.callback_query;
  if (callback) {
    await tg(env, "answerCallbackQuery", {callback_query_id:callback.id}).catch(() => {});
    const [action, code] = (callback.data || "").split(":");
    if (!shortcode.test(code || "")) return;
    const message = callback.message;
    if (action === "p" && message?.chat) return card(env, origin, message.chat.id, message.message_id, code);
    if (action === "s") {
      const target = callback.inline_message_id ? {inline_message_id:callback.inline_message_id} :
        message?.chat ? {chat_id:message.chat.id, message_id:message.message_id} : null;
      if (target) return report(env, origin, code, target, message?.reply_markup, true);
    }
  }
  const message = update.message;
  if (/^\/reel(?:@tsgerambot)?(?:\s|$)/i.test(message?.text || "")) {
    return testReel(env, origin, message.chat.id);
  }
  if (/^\/start(?:@tsgerambot)?(?:\s|$)/i.test(message?.text || "")) return tg(env, "sendMessage", {chat_id: message.chat.id, text: "سلام 👋 ربات وصل است."});
}

export {readGrid, dispatch};
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") return Response.json({ok:true, bot:"tsgerambot", revision});
    if (request.method !== "POST" || !["/probe", "/webhook"].includes(url.pathname)) return new Response(null, {status:404});
    if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
      console.warn("probe_auth",
  !env.TELEGRAM_WEBHOOK_SECRET ? "secret_missing" :
  !request.headers.has("X-Telegram-Bot-Api-Secret-Token") ? "header_missing" :
  "secret_mismatch");
      return new Response(null, {status:403});
    }
    if (url.pathname === "/probe") {
      const data = await grid(env, url.origin, true);
      const sample = data.items.find(item => item.views);
      return Response.json({ok:!!sample && !data.stale, revision, reels:data.items.length, diagnostic:data.diagnostic,
        sample:sample && {code:sample.code, views:sample.views}});
    }
    if (!env.TELEGRAM_BOT_TOKEN) return new Response(null, {status:503});
    let update;
    try { update = await request.json(); }
    catch { return new Response(null, {status:400}); }
    ctx.waitUntil(dispatch(env, url.origin, update).catch(error => console.warn("Telegram update", error.name, /^\w+: \d+$/.test(error.message) ? error.message : "")));
    return Response.json({ok:true});
  }
};

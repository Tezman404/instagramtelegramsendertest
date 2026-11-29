"""Read the public Reels grid and the public permalink metadata."""
import json
import os
import re
import sys
from html.parser import HTMLParser
from urllib.request import urlopen

from playwright.sync_api import Error, sync_playwright

PROFILE = "https://www.instagram.com/bmepulsetech/reels/"
CODE = re.compile(r"[A-Za-z0-9_-]{5,32}")


class Metadata(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = {}

    def handle_starttag(self, tag, attrs):
        if tag == "meta":
            attrs = dict(attrs)
            self.tags[attrs.get("property")] = attrs.get("content", "")


def detail(code):
    if not CODE.fullmatch(code):
        raise ValueError("Invalid reel shortcode")
    parser = Metadata()
    with urlopen(f"https://www.instagram.com/reel/{code}/", timeout=7) as response:
        parser.feed(response.read(3_000_000).decode(errors="replace"))
    match = re.search(r"([0-9,.]+) likes?, ([0-9,.]+) comments?", parser.tags.get("og:description", ""))
    return {
        "likes": match[1] if match else None,
        "comments": match[2] if match else None,
        "cover": parser.tags.get("og:image"),
    }


def reels():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            page = browser.new_page(locale="en-US")
            for attempt in range(2):
                response = page.goto(PROFILE, wait_until="domcontentloaded", timeout=8000)
                if response and response.status in (401, 403, 429):
                    raise RuntimeError(f"Instagram HTTP {response.status}")
                try:
                    optional = page.get_by_role("button", name="Decline optional cookies")
                    if optional.is_visible():
                        optional.click(timeout=1000)
                    page.locator('main a[href*="/reel/"]').first.wait_for(state="attached", timeout=4000)
                    break
                except Error:
                    if attempt or "/accounts/login" in page.url:
                        raise
            return page.locator('main a[href*="/reel/"]').evaluate_all(r"""links => {
                const results = new Map();
                for (const link of links) {
                    const match = link.pathname.match(/\/reel\/([\w-]+)\/?$/);
                    if (!match) continue;
                    const img = link.querySelector('img');
                    const views = link.innerText.trim().match(/^[\d,.]+(?:\s?[KMB])?$/i);
                    const cover = img?.currentSrc || img?.src;
                    results.set(match[1], {code: match[1], views: views?.[0] ?? null,
                        cover: cover?.startsWith('https://') ? cover : null,
                        title: img?.alt?.match(/on (.+?)\. May be/)?.[1] || match[1]});
                }
                return [...results.values()];
            }""")
        finally:
            browser.close()


if __name__ == "__main__":
    entries = reels()
    print(json.dumps([{**entry, "cover": bool(entry["cover"])} for entry in entries], ensure_ascii=False))
    if entries:
        print({key: value for key, value in detail(entries[0]["code"]).items() if key != "cover"})
    sys.exit(0 if entries and any(entry["views"] for entry in entries) else 1)

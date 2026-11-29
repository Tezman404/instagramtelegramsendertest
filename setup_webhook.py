"""Run locally to register the deployed webhook."""
import getpass
import json
import re
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def telegram(token, method, payload):
    request = Request(
        f"https://api.telegram.org/bot{token}/{method}",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urlopen(request, timeout=15) as response:
            return json.load(response)
    except HTTPError as error:
        sys.exit(f"Telegram rejected {method} (HTTP {error.code}).")
    except (URLError, TimeoutError):
        sys.exit(f"Could not connect to Telegram for {method}.")


def main():
    url = input("Public service URL ending in /webhook: ").strip()
    address = urlsplit(url)
    if address.scheme != "https" or not address.hostname or address.path != "/webhook":
        sys.exit("Enter the public HTTPS endpoint ending in /webhook.")
    secret = Path(__file__).with_name("secret.txt").read_text(encoding="utf-8-sig").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,256}", secret):
        sys.exit("Invalid webhook secret format.")
    if "--telegram-only" not in sys.argv or "--probe-only" in sys.argv:
        probe = Request(
            f"{address.scheme}://{address.netloc}/probe",
            data=b"",
            headers={"X-Telegram-Bot-Api-Secret-Token": secret},
        )
        try:
            with urlopen(probe, timeout=90) as response:
                observation = json.load(response)
        except HTTPError as error:
            if error.code == 403:
                sys.exit("Cloudflare /probe HTTP 403: check that TELEGRAM_WEBHOOK_SECRET is deployed on this Worker and matches the value entered.")
            sys.exit(f"Cloudflare /probe HTTP {error.code}. Check the Worker deployment and Cloudflare Logs.")
        except URLError as error:
            sys.exit(f"Could not reach Cloudflare /probe: {error.reason}")
        except TimeoutError:
            sys.exit("Cloudflare /probe timed out. Check Cloudflare Logs.")
        except ValueError:
            sys.exit("Cloudflare /probe returned an invalid JSON response.")
        print("Host Instagram probe:", observation)
        if not observation.get("ok"):
            sys.exit("Webhook registration stopped: this host did not return any reel with both views and a cover.")
        if "--probe-only" in sys.argv:
            return
    token = getpass.getpass("BotFather token: ").strip()
    if not re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+", token):
        sys.exit("Invalid Telegram token format.")
    identity = telegram(token, "getMe", {}).get("result", {})
    if identity.get("id") != 9240941585 or identity.get("username", "").lower() != "tsgerambot":
        sys.exit("This token does not belong to @tsgerambot.")
    result = telegram(token, "setWebhook", {
        "url": url,
        "secret_token": secret,
        "allowed_updates": ["inline_query", "message", "chosen_inline_result", "callback_query"],
    })
    if not result.get("ok"):
        sys.exit("Webhook registration failed.")
    info = telegram(token, "getWebhookInfo", {}).get("result", {})
    print("Webhook:", info.get("url"))
    print("Pending updates:", info.get("pending_update_count"))
    if info.get("last_error_message"):
        print("Latest delivery error:", info["last_error_message"])


if __name__ == "__main__":
    main()

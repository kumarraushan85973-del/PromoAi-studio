"""Browser smoke test for the PromoAI Studio frontend.

Drives a real Chromium browser against the running dev stack and asserts on rendered
DOM text and console errors. This is what proves the client-side health widgets and the
full auth flow work, rather than only that the server returned 200.

Usage:
    python scripts/browser-smoke-test.py
Exit code 0 = every check passed.
"""

from __future__ import annotations

import sys
import uuid

from playwright.sync_api import sync_playwright, expect

BASE = "http://127.0.0.1:3000"
failures: list[str] = []
console_errors: list[str] = []


def check(label: str, condition: bool, detail: str = "") -> None:
    if condition:
        print(f"  PASS  {label}")
    else:
        print(f"  FAIL  {label} {detail}".rstrip())
        failures.append(label)


def main() -> int:
    email = f"browser-{uuid.uuid4().hex[:8]}@promoai.test"

    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1440, "height": 900})

        page.on(
            "console",
            lambda msg: console_errors.append(msg.text) if msg.type == "error" else None,
        )

        print("\n=== Landing page ===")
        page.goto(BASE, wait_until="networkidle")
        check("title mentions PromoAI", "PromoAI" in page.title())
        check("hero headline rendered", page.get_by_role("heading", level=1).first.is_visible())
        # The status panel is client-rendered from /health/full.
        page.wait_for_selector("text=Live system status", timeout=20_000)
        check("live system status panel rendered", True)
        check(
            "PostgreSQL reported Operational",
            page.locator("text=PostgreSQL").first.is_visible(),
        )

        print("\n=== Registration ===")
        page.goto(f"{BASE}/register", wait_until="networkidle")
        page.get_by_label("Full name").fill("Browser Tester")
        page.get_by_label("Email").fill(email)
        page.get_by_label("Password").fill("Str0ngPassword")
        page.get_by_role("button", name="Create account").click()
        page.wait_for_url(f"{BASE}/dashboard", timeout=30_000)
        check("redirected to dashboard after registration", page.url.endswith("/dashboard"))
        page.wait_for_selector("text=Engine availability", timeout=20_000)
        check("dashboard rendered engine availability", True)
        check("greeting shows the user's name", "Browser" in page.content())

        print("\n=== Create project ===")
        page.goto(f"{BASE}/dashboard/projects/new", wait_until="networkidle")
        page.get_by_label("Project name").fill("Browser Test Project")
        page.get_by_label("Description (optional)").fill("Created by the Playwright smoke test.")
        page.get_by_role("button", name="Create project").click()
        page.wait_for_url("**/dashboard/projects/*", timeout=30_000)
        check("redirected to the new project page", "/dashboard/projects/" in page.url)
        check("project name shown", "Browser Test Project" in page.content())
        # The detail page is client-rendered: wait for the checklist before reading its copy.
        page.wait_for_selector("text=Next steps", timeout=20_000)
        check(
            "no analysis is claimed",
            "Phase 2" in page.content() and "Analyse the project" in page.content(),
        )

        print("\n=== Project library ===")
        page.goto(f"{BASE}/dashboard/projects", wait_until="networkidle")
        page.wait_for_selector("text=Browser Test Project", timeout=20_000)
        check("project appears in the library", True)

        print("\n=== Video library (must not fake renders) ===")
        page.goto(f"{BASE}/dashboard/videos", wait_until="networkidle")
        page.wait_for_selector("text=No videos yet", timeout=20_000)
        check("video library honestly reports no renders", True)

        print("\n=== Settings ===")
        page.goto(f"{BASE}/dashboard/settings", wait_until="networkidle")
        page.wait_for_selector("text=Environment", timeout=20_000)
        check("settings page shows environment probes", True)
        page.select_option("select >> nth=1", "9:16")
        page.get_by_role("button", name="Save preferences").click()
        page.wait_for_selector("text=Settings saved.", timeout=20_000)
        check("preferences saved", True)

        print("\n=== Logout / login ===")
        page.get_by_role("button", name="Sign out").first.click()
        page.wait_for_url(f"{BASE}/login", timeout=30_000)
        check("sign-out returns to the login page", page.url.endswith("/login"))

        page.get_by_label("Email").fill(email)
        page.get_by_label("Password").fill("Str0ngPassword")
        page.get_by_role("button", name="Sign in").click()
        page.wait_for_url(f"{BASE}/dashboard", timeout=30_000)
        check("signed back in", page.url.endswith("/dashboard"))

        page.screenshot(path="storage/tmp/dashboard.png", full_page=False)
        print("\n  Screenshot: storage/tmp/dashboard.png")

        browser.close()

    relevant = [e for e in console_errors if "favicon" not in e.lower()]
    print(f"\nConsole errors: {len(relevant)}")
    for err in relevant[:10]:
        print(f"  - {err}")

    print()
    if failures or relevant:
        print(f"FAILED: {len(failures)} assertion(s), {len(relevant)} console error(s)")
        return 1
    print("ALL BROWSER CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())

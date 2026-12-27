import json
import sys
import time
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3098"
MODE = sys.argv[2] if len(sys.argv) > 2 else "before"


def login_context(browser, slug: str, viewport: dict):
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    res = ctx.request.get(f"{BASE}/api/auth/houses")
    houses = res.json()["houses"]
    house = next((h for h in houses if h["houseName"] == "Cozy Homestead"), houses[0])
    login_res = ctx.request.post(
        f"{BASE}/api/auth/login",
        data=json.dumps({"houseId": house["id"], "slug": slug, "passcode": "1234"}),
        headers={"Content-Type": "application/json"},
    )
    assert login_res.status == 200, f"Login failed for {slug}: {login_res.status} {login_res.text()}"
    return ctx, page, house["id"]


def run():
    results = {"mode": MODE, "base": BASE}
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome")
        except Exception:
            browser = p.chromium.launch()

        # 1. Initial load on fresh authenticated desktop context (Alex)
        ctx_a, page_a, house_id = login_context(browser, "you", {"width": 1180, "height": 920})
        js_bytes = 0
        img_bytes = 0
        api_room_initial = 0
        loaded_img_urls = []
        loaded_js_urls = []

        def on_response(resp):
            nonlocal js_bytes, img_bytes, api_room_initial
            url = resp.url
            ct = resp.headers.get("content-type", "")
            cl = resp.headers.get("content-length")
            size = int(cl) if cl and cl.isdigit() else 0
            if size == 0 and resp.status == 200 and not ct.startswith("text/event-stream"):
                try:
                    size = len(resp.body())
                except Exception:
                    size = 0
            if "/api/room" in url and "/stream" not in url and "/presence" not in url:
                api_room_initial += 1
            if "javascript" in ct or url.endswith(".js"):
                js_bytes += size
                loaded_js_urls.append((url.split("/")[-1], size))
            elif ct.startswith("image/"):
                img_bytes += size
                loaded_img_urls.append((url.split(BASE)[-1], size))

        page_a.on("response", on_response)

        t0 = time.perf_counter()
        page_a.goto(f"{BASE}/", wait_until="domcontentloaded")
        page_a.locator('[data-cottage-stage="true"]').wait_for(state="visible", timeout=15000)
        tt_stage_ms = (time.perf_counter() - t0) * 1000
        page_a.wait_for_timeout(1200)
        page_a.remove_listener("response", on_response)

        # Check SSR HTML directly
        t_ssr0 = time.perf_counter()
        raw_html = ctx_a.request.get(f"{BASE}/").text()
        ssr_ms = (time.perf_counter() - t_ssr0) * 1000
        ssr_has_stage = 'data-cottage-stage="true"' in raw_html

        results["initialLoad"] = {
            "timeToStageVisibleMs": round(tt_stage_ms, 1),
            "ssrHtmlMs": round(ssr_ms, 1),
            "ssrHasStage": ssr_has_stage,
            "initialJsBytes": js_bytes,
            "initialJsCount": len(loaded_js_urls),
            "initialImgBytes": img_bytes,
            "apiRoomCallsDuringLoad": api_room_initial,
            "topImages": sorted(loaded_img_urls, key=lambda x: -x[1])[:6],
        }

        # 2. HTTP GET /api/room latency (40 sequential requests)
        api_latencies = []
        for _ in range(40):
            ts0 = time.perf_counter()
            r = ctx_a.request.get(f"{BASE}/api/room")
            assert r.status == 200
            api_latencies.append((time.perf_counter() - ts0) * 1000)
        api_latencies.sort()
        results["apiRoomHttpMs"] = {
            "min": round(api_latencies[0], 2),
            "median": round(api_latencies[len(api_latencies) // 2], 2),
            "p95": round(api_latencies[int(len(api_latencies) * 0.95)], 2),
            "mean": round(sum(api_latencies) / len(api_latencies), 2),
        }

        # 3. Measure per-frame DOM style write count on [data-pet-root], plate, bubble over 2.5s
        # Monkey-patch CSSStyleDeclaration.setProperty + direct .left/.top/.zIndex setters via Proxy/descriptor
        # Actually intercepting CSSStyleDeclaration.prototype.left / top / width / zIndex / opacity counts EVERY JS write!
        dom_metrics = page_a.evaluate("""async () => {
            const props = ['left', 'top', 'width', 'opacity', 'zIndex'];
            const origDescs = {};
            let styleWrites = 0;
            const proto = CSSStyleDeclaration.prototype;
            for (const prop of props) {
                const desc = Object.getOwnPropertyDescriptor(proto, prop);
                if (desc && desc.set) {
                    origDescs[prop] = desc;
                    Object.defineProperty(proto, prop, {
                        configurable: true,
                        enumerable: desc.enumerable,
                        get: desc.get,
                        set(v) {
                            styleWrites++;
                            return desc.set.call(this, v);
                        },
                    });
                }
            }
            let frames = 0;
            const start = performance.now();
            await new Promise((resolve) => {
                function countFrame() {
                    frames++;
                    if (performance.now() - start >= 2500) return resolve();
                    requestAnimationFrame(countFrame);
                }
                requestAnimationFrame(countFrame);
            });
            for (const [prop, desc] of Object.entries(origDescs)) {
                Object.defineProperty(proto, prop, desc);
            }
            const elapsedSec = (performance.now() - start) / 1000;
            return {
                frames,
                fps: Number((frames / elapsedSec).toFixed(1)),
                styleWrites,
                styleWritesPerSec: Number((styleWrites / elapsedSec).toFixed(1)),
                styleWritesPerFrame: Number((styleWrites / Math.max(1, frames)).toFixed(1)),
            };
        }""")
        results["domWriteLoop"] = dom_metrics

        # 4. Two-player live multiplayer sync benchmark
        ctx_b, page_b, _ = login_context(browser, "partner", {"width": 1180, "height": 920})
        page_b.goto(f"{BASE}/", wait_until="domcontentloaded")
        page_b.locator('[data-cottage-stage="true"]').wait_for(state="visible", timeout=15000)
        page_b.wait_for_timeout(1200)

        # Count idle /api/room HTTP polls across both players over 14 seconds
        poll_count = 0

        def track_poll(req):
            nonlocal poll_count
            if "/api/room" in req.url and "/stream" not in req.url and "/presence" not in req.url:
                poll_count += 1

        page_a.on("request", track_poll)
        page_b.on("request", track_poll)
        page_a.wait_for_timeout(14000)
        page_a.remove_listener("request", track_poll)
        page_b.remove_listener("request", track_poll)
        results["idlePollsIn14sBothPlayers"] = poll_count

        # Pick starter duck and a free destination room
        room_data = ctx_a.request.get(f"{BASE}/api/room").json()
        starter = next(pt for pt in room_data["pets"] if pt["isStarter"])
        starter_id = starter["id"]
        room_counts = {}
        for pt in room_data["pets"]:
            room_counts[pt["room"]] = room_counts.get(pt["room"], 0) + 1
        free_rooms = [
            r
            for r in ["living", "loft", "garden", "courtyard", "kitchen", "observatory"]
            if r != starter["room"] and room_counts.get(r, 0) < 2
        ]
        assert len(free_rooms) >= 1, f"No free room found: {room_counts}"
        target_a = free_rooms[0]
        target_b = starter["room"]

        # Measure 3 real partner-to-partner move sync trials
        sync_latencies_ms = []
        for dest in [target_a, target_b, target_a]:
            # Wait until no "moved" toast is currently on screen
            try:
                page_b.locator('[role="status"]').filter(has_text="moved").wait_for(state="hidden", timeout=5000)
            except Exception:
                pass
            t_move = time.perf_counter()
            move_resp = ctx_a.request.post(
                f"{BASE}/api/pet/move",
                data=json.dumps({"petId": starter_id, "room": dest}),
                headers={"Content-Type": "application/json"},
            )
            assert move_resp.status == 200, f"Move failed: {move_resp.status} {move_resp.text()}"
            try:
                page_b.locator('[role="status"]').filter(has_text="moved").wait_for(state="visible", timeout=15000)
                sync_ms = (time.perf_counter() - t_move) * 1000
            except Exception:
                sync_ms = 15000.0
            sync_latencies_ms.append(round(sync_ms, 1))
            # Let toast clear naturally (~3.2s)
            page_b.wait_for_timeout(3400)

        results["multiplayerSyncMs"] = {
            "trials": sync_latencies_ms,
            "median": round(sorted(sync_latencies_ms)[len(sync_latencies_ms) // 2], 1),
            "mean": round(sum(sync_latencies_ms) / len(sync_latencies_ms), 1),
        }

        browser.close()
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    run()

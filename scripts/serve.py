"""Serve Finger Motion and run bounded local gesture inference."""
import asyncio
import logging
import struct
import sys
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
from aiohttp import web, WSMsgType

cv2.setNumThreads(1)
DIST = Path(__file__).resolve().parents[1] / "dist"
HOST = "127.0.0.1"
PORT = 4174
ORIGIN = f"http://{HOST}:{PORT}"
WORKERS = 4
HEADER = struct.Struct("<IHH")
VISION = mp.tasks.vision
active = asyncio.Lock()


def create_models(stack):
    options = VISION.GestureRecognizerOptions(
        base_options=mp.tasks.BaseOptions(
            model_asset_path=str(DIST / "models" / "gesture_recognizer.task")
        ),
        running_mode=VISION.RunningMode.VIDEO,
        num_hands=2,
        min_hand_detection_confidence=0.55,
        min_hand_presence_confidence=0.55,
    )
    return [stack.enter_context(VISION.GestureRecognizer.create_from_options(options))
            for _ in range(WORKERS)]


def infer(model, data, timestamp, width, height):
    pixels = np.frombuffer(data, np.uint8, offset=HEADER.size)
    bgr = cv2.imdecode(pixels, cv2.IMREAD_COLOR)
    if bgr is None or bgr.shape[:2] != (height, width):
        raise ValueError("Invalid camera frame")
    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
    result = model.recognize_for_video(image, timestamp)

    def points(hands):
        return [[dict(x=p.x, y=p.y, z=p.z) for p in hand] for hand in hands]

    return dict(time=timestamp, landmarks=points(result.hand_landmarks),
                worldLandmarks=points(result.hand_world_landmarks),
                gestures=[[dict(categoryName=c.category_name, score=c.score)
                           for c in categories[:1]] for categories in result.gestures])


async def stream(ws, models, executor):
    idle = list(models)
    pending = set()
    last = -1

    async def process(model, data, stamp, width, height):
        try:
            result = await asyncio.get_running_loop().run_in_executor(
                executor, infer, model, data, stamp, width, height
            )
            if not ws.closed:
                await ws.send_json(result)
        except ConnectionError:
            pass
        except Exception:
            logging.exception("Gesture inference failed")
            await ws.close(code=1011)
        finally:
            idle.append(model)

    await ws.send_json({"ready": WORKERS})
    try:
        async for message in ws:
            data = message.data
            if message.type != WSMsgType.BINARY or len(data) < HEADER.size:
                await ws.close(code=1003)
                break
            stamp, width, height = HEADER.unpack_from(data)
            if (stamp <= last or not 1 <= width <= 480 or not 1 <= height <= 480
                    or len(data) <= HEADER.size):
                await ws.close(code=1008)
                break
            last = stamp
            if not idle:
                await ws.send_json({"time": stamp, "skipped": True})
                continue
            # No queue. Each model sees an increasing sequence of video timestamps.
            task = asyncio.create_task(process(idle.pop(0), data, stamp, width, height))
            pending.add(task)
            task.add_done_callback(pending.discard)
    finally:
        await asyncio.gather(*pending, return_exceptions=True)


async def track(request):
    if request.headers.get("Origin") != ORIGIN or request.host != f"{HOST}:{PORT}":
        raise web.HTTPForbidden()
    if active.locked():
        raise web.HTTPConflict(text="Tracker already in use")
    async with active:
        ws = web.WebSocketResponse(compress=False, max_msg_size=HEADER.size + 480*480*4)
        await ws.prepare(request)
        with ExitStack() as stack, ThreadPoolExecutor(WORKERS) as executor:
            models = await asyncio.get_running_loop().run_in_executor(executor, create_models, stack)
            await stream(ws, models, executor)
        return ws


async def index(request):
    html = (DIST / "index.html").read_text(encoding="utf-8")
    return web.Response(text=html.replace('<html lang="en">', '<html lang="en" data-native>'),
                        content_type="text/html", headers={"Cache-Control": "no-store",
                                                           "X-Frame-Options": "DENY"})


if __name__ == "__main__":
    app = web.Application()
    app.router.add_get("/", index)
    app.router.add_get("/track", track)
    for folder in ("assets", "models", "wasm"):
        app.router.add_static("/" + folder, DIST / folder)
    def announce(message):
        print(message, flush=True)
        if "--open" in sys.argv:
            webbrowser.open(ORIGIN)

    web.run_app(app, host=HOST, port=PORT, access_log=None, print=announce)

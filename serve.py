#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""JLPT Daily - 미리보기 서버 (Python 표준 라이브러리만 사용)

로컬:            python serve.py            → http://localhost:8000
Databricks App: app.yaml 이 이 파일을 실행 (DATABRICKS_APP_PORT 사용)

경로
  /                 앱 본체 (index.html)
  /__preview        모바일·PC 동시 미리보기 + zip 다운로드 + 데이터 재빌드
  /__download.zip   현재 폴더 전체(data 포함)를 zip 으로 내려받기
  /__rebuild        (POST) tools/build.py 재실행
"""
import http.server
import importlib.util
import json
import os
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


PREVIEW_HTML = """<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>JLPT 데일리 - 미리보기</title>
<style>
body{margin:0;font-family:Pretendard,"Noto Sans KR","Malgun Gothic",sans-serif;background:#E9EDF3;color:#14181F}
header{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:14px 20px;background:#fff;border-bottom:1px solid #DDE2EA;position:sticky;top:0}
header h1{font-size:18px;margin:0 12px 0 0}
button,a.btn{font:inherit;font-weight:600;min-height:40px;padding:0 14px;border-radius:10px;border:1px solid #DDE2EA;background:#fff;cursor:pointer;text-decoration:none;color:#14181F;display:inline-flex;align-items:center}
a.primary{background:#2F6BFF;color:#fff;border-color:#2F6BFF}
#msg{color:#5B6573;font-size:14px}
.wrap{display:flex;gap:24px;padding:20px;align-items:flex-start;overflow:auto}
.dev{display:flex;flex-direction:column;gap:6px;align-items:center}
.dev small{color:#5B6573}
iframe{border:1px solid #C9D1DC;border-radius:18px;background:#fff;box-shadow:0 8px 30px rgba(0,0,0,.08)}
</style></head><body>
<header><h1>JLPT 데일리 미리보기</h1>
<a class="btn primary" href="./__download.zip">zip 다운로드 (data 포함)</a>
<button id="reload">새로고침</button><button id="rebuild">데이터 재빌드</button>
<a class="btn" href="./" target="_blank">새 탭에서 열기</a><span id="msg"></span></header>
<div class="wrap">
<div class="dev"><small>모바일 390×780</small><iframe id="m" src="./#/home" width="390" height="780" title="모바일 미리보기"></iframe></div>
<div class="dev"><small>PC 1280×800</small><iframe id="p" src="./#/home" width="1280" height="800" title="PC 미리보기"></iframe></div>
</div>
<script>
document.getElementById('reload').onclick=function(){['m','p'].forEach(function(id){document.getElementById(id).contentWindow.location.reload();});};
document.getElementById('rebuild').onclick=function(){var m=document.getElementById('msg');m.textContent='재빌드 중…';
fetch('./__rebuild',{method:'POST'}).then(function(r){return r.json();}).then(function(j){m.textContent=j.ok?('완료: 버전 '+j.version):('실패: '+j.error);document.getElementById('reload').click();}).catch(function(e){m.textContent='실패: '+e;});};
</script></body></html>"""


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def end_headers(self):
        # 미리보기에서는 수정사항이 바로 보이도록 캐시 비활성화
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def guess_type(self, path):
        if str(path).endswith(".webmanifest"):
            return "application/manifest+json"
        if str(path).endswith(".js"):
            return "text/javascript; charset=utf-8"
        return super().guess_type(path)

    def do_GET(self):
        p = self.path.split("?")[0]
        if p in ("/__preview", "/__preview/"):
            return self._send(200, PREVIEW_HTML.encode("utf-8"), "text/html; charset=utf-8")
        if p == "/__download.zip":
            pz = _load("package_zip", ROOT / "tools" / "package_zip.py")
            data = pz.build_zip_bytes(include_raw=True)
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", 'attachment; filename="jlpt-daily.zip"')
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if p.startswith("/dist/") or p.startswith("/data/enriched") and p.endswith("/"):
            return self._send(404, b"not found", "text/plain")
        return super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] == "/__rebuild":
            try:
                b = _load("build", ROOT / "tools" / "build.py")
                idx = b.main()
                body = {"ok": True, "version": idx["version"]}
            except Exception as e:  # noqa: BLE001
                body = {"ok": False, "error": str(e)}
            return self._send(200, json.dumps(body).encode("utf-8"), "application/json")
        return self._send(404, b"not found", "text/plain")

    def _send(self, code, data, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        sys.stderr.write("[serve] " + fmt % args + "\n")


def main():
    port = int(os.environ.get("DATABRICKS_APP_PORT") or (sys.argv[1] if len(sys.argv) > 1 else 8000))
    host = "0.0.0.0" if os.environ.get("DATABRICKS_APP_PORT") else "127.0.0.1"
    if not (ROOT / "data" / "index.js").exists():
        print("[serve] data/index.js 가 없어 tools/build.py 를 먼저 실행합니다.")
        _load("build", ROOT / "tools" / "build.py").main()
    srv = http.server.ThreadingHTTPServer((host, port), Handler)
    print(f"[serve] http://{'localhost' if host == '127.0.0.1' else host}:{port}/  (미리보기: /__preview)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Records the resources of the running application every few seconds while a load test runs.

    python scripts/load/sample-metrics.py SECONDS OUT.csv [INTERVAL]

Reads the application's own metrics (/actuator/metrics, with the administrator's token): heap memory in use, process and
system CPU, threads, and the database connections in use and waiting. The administrator's sign-in values are read from
.env and never printed. Standard library only.
"""
import json, os, sys, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BASE = os.environ.get("BASE_URL", "http://localhost:8080")


def env(name):
    for line in open(os.path.join(ROOT, ".env"), encoding="utf-8"):
        if line.startswith(name + "="):
            return line.split("=", 1)[1].strip()


def call(path, token=None, body=None):
    req = urllib.request.Request(BASE + path, json.dumps(body).encode() if body else None,
                                 {"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read())


def metric(token, name, tag=None):
    path = f"/actuator/metrics/{name}" + (f"?tag={tag}" if tag else "")
    try:
        return call(path, token)["measurements"][0]["value"]
    except Exception:
        return ""


def main():
    seconds, out = int(sys.argv[1]), sys.argv[2]
    interval = int(sys.argv[3]) if len(sys.argv) > 3 else 5
    token = call("/api/auth/login", body={"username": env("WTM_ADMIN_USERNAME"), "password": env("WTM_ADMIN_PASSWORD")})["token"]
    with open(out, "w", encoding="utf-8") as f:
        f.write("second,heap_mb,process_cpu,system_cpu,threads_live,db_active,db_pending\n")
        start = time.time()
        while time.time() - start < seconds:
            heap = metric(token, "jvm.memory.used", "area:heap")
            row = [round(time.time() - start), round(heap / 1e6, 1) if heap != "" else "",
                   metric(token, "process.cpu.usage"), metric(token, "system.cpu.usage"),
                   metric(token, "jvm.threads.live"), metric(token, "hikaricp.connections.active"),
                   metric(token, "hikaricp.connections.pending")]
            f.write(",".join(str(x) for x in row) + "\n"); f.flush()
            time.sleep(interval)


if __name__ == "__main__":
    main()

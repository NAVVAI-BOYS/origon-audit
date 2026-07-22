"""
Origon x Navvai — The Rented Intelligence Audit
AUDIT-LITE architecture: Flask backend, email gate, consultant mode,
leads API, deterministic client side report with AI narrative enhancement.

Env vars (set on Render):
  ANTHROPIC_API_KEY  - enables AI narrative sections (app degrades gracefully without it)
  ADMIN_KEY          - protects /api/leads, /api/leads.csv, /api/events
  RESEND_API_KEY     - enables real report emails via Resend (falls back to mailto client side)
  FROM_EMAIL         - sender, default info@navvai.com
  CONTACT_EMAIL      - where internal notifications land, default info@navvai.com
  CALENDLY_URL       - booking link used in emails and CTAs
"""

import csv
import io
import json
import os
import time
from datetime import datetime, timezone

import requests
from flask import Flask, jsonify, render_template, request, Response

app = Flask(__name__)

DATA_DIR = os.path.join(os.path.dirname(__file__), "data")
LEADS_FILE = os.path.join(DATA_DIR, "leads.json")
EVENTS_FILE = os.path.join(DATA_DIR, "events.json")
os.makedirs(DATA_DIR, exist_ok=True)

ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY", "")
ADMIN_KEY = os.environ.get("ADMIN_KEY", "")
RESEND_API_KEY = os.environ.get("RESEND_API_KEY", "")
FROM_EMAIL = os.environ.get("FROM_EMAIL", "info@navvai.com")
CONTACT_EMAIL = os.environ.get("CONTACT_EMAIL", "info@navvai.com")
CALENDLY_URL = os.environ.get("CALENDLY_URL", "https://calendly.com/navvai")

MODEL = "claude-sonnet-4-6"


def _append_json(path, record):
    try:
        items = []
        if os.path.exists(path):
            with open(path, "r") as f:
                items = json.load(f)
        items.append(record)
        with open(path, "w") as f:
            json.dump(items, f, indent=2)
    except Exception as e:
        app.logger.error("write failed %s: %s", path, e)


def _read_json(path):
    if not os.path.exists(path):
        return []
    try:
        with open(path, "r") as f:
            return json.load(f)
    except Exception:
        return []


def _auth_ok():
    return ADMIN_KEY and request.args.get("key") == ADMIN_KEY


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/health")
def health():
    return jsonify({"ok": True, "ai": bool(ANTHROPIC_API_KEY), "email": bool(RESEND_API_KEY)})


@app.route("/api/analyze", methods=["POST"])
def analyze():
    """AI narrative sections. Client always has a deterministic fallback,
    so failure here must never blank the report."""
    if not ANTHROPIC_API_KEY:
        return jsonify({"ok": False, "reason": "no_key"}), 200
    payload = request.get_json(force=True, silent=True) or {}
    answers = payload.get("answers", {})
    lane = payload.get("lane", "enterprise")
    computed = payload.get("computed", {})

    system = (
        "You write short narrative sections for an AI infrastructure audit report for Origon.ai, "
        "produced by Navvai. Origon builds and operates secure AI agents on private infrastructure "
        "(Origon Cloud, customer VPC, or on premises) with four layers: Engineering, AgenticOS, "
        "AI Runtime, and Origon Private Cloud. Plain English only, UK spelling, no hyphens in "
        "compound modifiers, no em dashes. Never invent money figures; only reference the numbers "
        "provided. Every claim carries its reason. When you reference a finding, name the pillar "
        "from Part 1 that flagged it so the report reads as one connected argument. "
        "Respond ONLY with JSON, no markdown fences, with keys: "
        "blind_spot (one paragraph naming the single thing this reader is not seeing), "
        "use_case (one paragraph: the highest value first workflow for them and why), "
        "why_first (one paragraph: why the top ranked initiative beats the others), "
        "bridge_cost, bridge_exposure, bridge_map, bridge_plan (one italicisable sentence each, "
        "linking the previous part to the next)."
    )
    user = json.dumps({"lane": lane, "answers": answers, "computed": computed})

    try:
        t0 = time.time()
        r = requests.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": ANTHROPIC_API_KEY,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": MODEL,
                "max_tokens": 2000,
                "system": system,
                "messages": [{"role": "user", "content": user}],
            },
            timeout=60,
        )
        data = r.json()
        text = "".join(b.get("text", "") for b in data.get("content", []))
        text = text.replace("```json", "").replace("```", "").strip()
        parsed = json.loads(text)
        app.logger.info(
            "analyze ok in %.1fs stop=%s len=%d",
            time.time() - t0, data.get("stop_reason"), len(text),
        )
        return jsonify({"ok": True, "sections": parsed})
    except Exception as e:
        app.logger.error("analyze failed: %s", e)
        return jsonify({"ok": False, "reason": "error"}), 200


@app.route("/api/reroute", methods=["POST"])
def reroute():
    """Not sure? Ask me a different way. Returns 3 to 5 tappable options
    phrased as answers in the person's voice. Client has canned fallbacks."""
    if not ANTHROPIC_API_KEY:
        return jsonify({"ok": False}), 200
    payload = request.get_json(force=True, silent=True) or {}
    try:
        r = requests.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": ANTHROPIC_API_KEY,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": MODEL,
                "max_tokens": 500,
                "system": (
                    "Rewrite the given audit question as a simpler multiple choice question. "
                    "Respond ONLY with JSON: {\"question\": str, \"options\": [3 to 5 short answers "
                    "phrased in the reader's own voice]}. Ground options in their industry, role and "
                    "prior answers. UK spelling, plain language."
                ),
                "messages": [{"role": "user", "content": json.dumps(payload)}],
            },
            timeout=30,
        )
        data = r.json()
        text = "".join(b.get("text", "") for b in data.get("content", []))
        text = text.replace("```json", "").replace("```", "").strip()
        return jsonify({"ok": True, "reroute": json.loads(text)})
    except Exception as e:
        app.logger.error("reroute failed: %s", e)
        return jsonify({"ok": False}), 200


@app.route("/api/lead", methods=["POST"])
def lead():
    payload = request.get_json(force=True, silent=True) or {}
    record = {
        "date": datetime.now(timezone.utc).isoformat(),
        "email": payload.get("email", ""),
        "first_name": payload.get("first_name", ""),
        "last_name": payload.get("last_name", ""),
        "company": payload.get("company", ""),
        "role": payload.get("role", ""),
        "industry": payload.get("industry", ""),
        "lane": payload.get("lane", ""),
        "headline": payload.get("headline", ""),
        "verdict": payload.get("verdict", ""),
    }
    _append_json(LEADS_FILE, record)
    app.logger.info("LEAD %s", json.dumps(record))

    emailed = False
    report_html = payload.get("report_html", "")
    if RESEND_API_KEY and record["email"] and report_html:
        emailed = _send_report(record, report_html)
    return jsonify({"ok": True, "emailed": emailed})


def _send_report(record, report_html):
    try:
        wrapper = (
            "<div style='font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;"
            "background:#0B0D10;color:#E9ECEF;padding:32px;border-radius:12px'>"
            f"<h2 style='color:#E8B04B;margin-top:0'>Your Rented Intelligence Audit</h2>"
            f"<p>Hi {record['first_name'] or 'there'},</p>"
            "<p>Here is your full report. It reads top to bottom as one argument: verdict, cost, "
            "exposure, the fix, the plan, then the receipts behind every number.</p>"
            f"{report_html}"
            f"<p style='margin-top:28px'><a href='{CALENDLY_URL}' style='background:#E8B04B;"
            "color:#0B0D10;padding:12px 22px;border-radius:8px;text-decoration:none;"
            "font-weight:bold'>Book your free working session</a></p>"
            "<p style='color:#8B93A1;font-size:12px'>Prepared by Navvai for Origon. Estimates are "
            "built only from the figures you provided and are not guarantees.</p></div>"
        )
        r = requests.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {RESEND_API_KEY}"},
            json={
                "from": FROM_EMAIL,
                "to": [record["email"]],
                "subject": f"Your Rented Intelligence Audit — {record['verdict'] or 'results'}",
                "html": wrapper,
            },
            timeout=30,
        )
        # internal notification copy
        requests.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {RESEND_API_KEY}"},
            json={
                "from": FROM_EMAIL,
                "to": [CONTACT_EMAIL],
                "subject": (
                    f"[Origon audit lead] {record['first_name']} {record['last_name']} "
                    f"({record['company']}) — {record['verdict']}"
                ),
                "html": f"<pre>{json.dumps(record, indent=2)}</pre>{wrapper}",
            },
            timeout=30,
        )
        return r.status_code < 300
    except Exception as e:
        app.logger.error("resend failed: %s", e)
        return False


@app.route("/api/event", methods=["POST"])
def event():
    payload = request.get_json(force=True, silent=True) or {}
    record = {
        "date": datetime.now(timezone.utc).isoformat(),
        "name": payload.get("name", ""),
        "meta": payload.get("meta", {}),
    }
    _append_json(EVENTS_FILE, record)
    app.logger.info("EVENT %s", json.dumps(record))
    return jsonify({"ok": True})


@app.route("/api/events")
def events():
    if not _auth_ok():
        return jsonify({"error": "unauthorised"}), 401
    return jsonify(_read_json(EVENTS_FILE))


@app.route("/api/leads")
def leads():
    if not _auth_ok():
        return jsonify({"error": "unauthorised"}), 401
    return jsonify(_read_json(LEADS_FILE))


@app.route("/api/leads.csv")
def leads_csv():
    if not _auth_ok():
        return jsonify({"error": "unauthorised"}), 401
    rows = _read_json(LEADS_FILE)
    out = io.StringIO()
    fields = ["date", "email", "first_name", "last_name", "company", "role",
              "industry", "lane", "headline", "verdict"]
    writer = csv.DictWriter(out, fieldnames=fields, extrasaction="ignore")
    writer.writeheader()
    for r in rows:
        writer.writerow(r)
    return Response(out.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": "attachment; filename=leads.csv"})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=False)

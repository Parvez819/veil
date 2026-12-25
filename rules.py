#!/usr/bin/env python3
"""Publishes firestore.rules and storage.rules. Usage: TOKEN=... python3 rules.py PROJECT"""
import json, os, sys, urllib.error, urllib.request

API = os.environ.get("RULES_API", "https://firebaserules.googleapis.com/v1")


def call(method, path, body):
    req = urllib.request.Request(f"{API}/{path}", data=json.dumps(body).encode(), method=method, headers={
        "Authorization": "Bearer " + os.environ["TOKEN"], "Content-Type": "application/json", "x-goog-user-project": sys.argv[1]})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f"Google refused the rules ({e.code}): {e.read().decode(errors='replace')[:1500]}")


def main():
    project = sys.argv[1]
    folder = os.path.dirname(os.path.abspath(__file__))
    for name, target in (("firestore.rules", "cloud.firestore"), ("storage.rules", f"firebase.storage/{project}.firebasestorage.app")):
        with open(os.path.join(folder, name), encoding="utf-8") as f:
            text = f.read()
        # Google checks the rules here: a mistake stops everything before the live rules are touched.
        made = call("POST", f"projects/{project}/rulesets", {"source": {"files": [{"name": name, "content": text}]}})
        full = f"projects/{project}/releases/{target}"
        call("PATCH", full, {"release": {"name": full, "rulesetName": made["name"]}, "updateMask": "rulesetName"})
        print(f"    {name} is live")


main()

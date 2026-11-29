"""Compara la app vieja (Scan Rimonim) con la nueva y desactiva el link público de la nueva."""
import os, re, time, sys
import jwt, requests
raw = os.environ["ASC_KEY_P8"].replace("\r", "")
body = re.sub(r"[^A-Za-z0-9+/=]", "", re.sub(r"-----(BEGIN|END)[A-Z ]*-----", "", raw))
key = "-----BEGIN PRIVATE KEY-----\n" + "\n".join(body[i:i+64] for i in range(0, len(body), 64)) + "\n-----END PRIVATE KEY-----\n"
tok = jwt.encode({"iss": os.environ["ASC_ISSUER_ID"], "iat": int(time.time()), "exp": int(time.time())+600, "aud": "appstoreconnect-v1"}, key, algorithm="ES256", headers={"kid": os.environ["ASC_KEY_ID"]})
H = {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}
API = "https://api.appstoreconnect.apple.com/v1"
def get(p, **q):
    r = requests.get(API+p, headers=H, params=q, timeout=30); r.raise_for_status(); return r.json()

for app_id, nombre in [("6820333119", "Scan Rimonim (vieja)"), ("6839228341", "Scan Rimonim LiDAR (nueva)")]:
    print(f"== {nombre} ==")
    for g in get(f"/apps/{app_id}/betaGroups")["data"]:
        a = g["attributes"]
        ts = get(f"/betaGroups/{g['id']}/betaTesters", limit=50)["data"]
        print(f"grupo {a['name']} | interno={a['isInternalGroup']} | linkPublico={a.get('publicLinkEnabled')} | testers={len(ts)}")
        for t in ts:
            ta = t["attributes"]; print(f"   - {ta.get('email')} | {ta.get('state')} | {ta.get('inviteType')}")
    bs = get("/builds", **{"filter[app]": app_id, "sort": "-uploadedDate", "limit": 3})["data"]
    for b in bs:
        subs = get("/betaAppReviewSubmissions", **{"filter[build]": b["id"]})["data"]
        print(f"build {b['attributes']['version']} subido {b['attributes']['uploadedDate']} revision={[ (s['attributes'].get('betaReviewState'), s['attributes'].get('submittedDate')) for s in subs]}")

# Desactivar link público del grupo externo de la app nueva
for g in get("/apps/6839228341/betaGroups")["data"]:
    if g["attributes"]["name"] == "Equipo de campo" and g["attributes"].get("publicLinkEnabled"):
        r = requests.patch(f"{API}/betaGroups/{g['id']}", headers=H, json={"data": {"type": "betaGroups", "id": g["id"], "attributes": {"publicLinkEnabled": False}}}, timeout=30)
        print("Desactivar link público:", r.status_code, r.text[:200] if r.status_code >= 300 else "OK")
        g2 = get(f"/betaGroups/{g['id']}")["data"]["attributes"]
        print("Estado link ahora:", g2.get("publicLinkEnabled"))

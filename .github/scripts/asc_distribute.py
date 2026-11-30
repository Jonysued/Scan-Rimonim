"""Distribuye la última build de Scan Rimonim (app original) al grupo externo y la manda a revisión beta."""
import os, re, time, sys
import jwt, requests

APP_ID = "6820333119"
GROUP_NAME = "Scan Rimonim - Joaquín"
BUILD = os.environ.get("BUILD", "101")
TESTERS = [("Inés", "Rimonim", "ines@rimonim.com.ar"), ("Joaquín", "Rimonim", "joaquin@rimonim.com.ar"), ("Wainer", "Rimonim", "wainer@rimonim.com.ar")]
WHATS_NEW = ("Calibre medido con LiDAR + silueta (sin tarjeta). Captura a 25–40 cm con autofoco: "
             "la app dispara sola con la foto más nítida cuando el teléfono está quieto. Color medido sobre la cáscara. "
             "Probar: comparar 5–10 granadas con calibre manual.")

raw = os.environ["ASC_KEY_P8"].replace("\r", "")
body = re.sub(r"[^A-Za-z0-9+/=]", "", re.sub(r"-----(BEGIN|END)[A-Z ]*-----", "", raw))
key = "-----BEGIN PRIVATE KEY-----\n" + "\n".join(body[i:i+64] for i in range(0, len(body), 64)) + "\n-----END PRIVATE KEY-----\n"
def headers():
    t = jwt.encode({"iss": os.environ["ASC_ISSUER_ID"], "iat": int(time.time()), "exp": int(time.time()) + 900, "aud": "appstoreconnect-v1"},
                   key, algorithm="ES256", headers={"kid": os.environ["ASC_KEY_ID"]})
    return {"Authorization": f"Bearer {t}", "Content-Type": "application/json"}
API = "https://api.appstoreconnect.apple.com/v1"
get = lambda p, **kw: requests.get(f"{API}{p}", headers=headers(), timeout=30, **kw)
post = lambda p, j: requests.post(f"{API}{p}", headers=headers(), json=j, timeout=30)

# 1) Esperar que Apple termine de procesar la build
for i in range(40):
    builds = get("/builds", params={"filter[app]": APP_ID, "filter[version]": BUILD}).json().get("data", [])
    state = builds[0]["attributes"]["processingState"] if builds else "NO_APARECE"
    print(f"Build {BUILD}: {state}"); sys.stdout.flush()
    if state == "VALID": break
    if state in ("FAILED", "INVALID"): sys.exit(f"Build {BUILD} inválida")
    time.sleep(30)
else:
    sys.exit("La build todavía no terminó de procesarse")
bid = builds[0]["id"]

# 2) Cumplimiento de cifrado (por si no quedó del Info.plist)
if builds[0]["attributes"].get("usesNonExemptEncryption") is None:
    r = requests.patch(f"{API}/builds/{bid}", headers=headers(), timeout=30,
                       json={"data": {"type": "builds", "id": bid, "attributes": {"usesNonExemptEncryption": False}}})
    print("Cifrado:", r.status_code)

# 3) Novedades
locs = get(f"/builds/{bid}/betaBuildLocalizations").json().get("data", [])
if locs:
    r = requests.patch(f"{API}/betaBuildLocalizations/{locs[0]['id']}", headers=headers(), timeout=30,
                       json={"data": {"type": "betaBuildLocalizations", "id": locs[0]["id"], "attributes": {"whatsNew": WHATS_NEW}}})
else:
    r = post("/betaBuildLocalizations", {"data": {"type": "betaBuildLocalizations", "attributes": {"locale": "es-MX", "whatsNew": WHATS_NEW},
             "relationships": {"build": {"data": {"type": "builds", "id": bid}}}}})
print("Novedades:", r.status_code, r.text[:200] if r.status_code >= 300 else "")

# 4) Grupo + testers
gid = next(g["id"] for g in get(f"/apps/{APP_ID}/betaGroups").json()["data"] if g["attributes"]["name"] == GROUP_NAME)
r = post(f"/betaGroups/{gid}/relationships/builds", {"data": [{"type": "builds", "id": bid}]})
print("Build al grupo:", r.status_code, r.text[:200] if r.status_code >= 300 else "")
for first, last, email in TESTERS:
    r = post("/betaTesters", {"data": {"type": "betaTesters", "attributes": {"firstName": first, "lastName": last, "email": email},
             "relationships": {"betaGroups": {"data": [{"type": "betaGroups", "id": gid}]}}}})
    if r.status_code == 409:
        found = get("/betaTesters", params={"filter[email]": email}).json()["data"]
        if found:
            r = post(f"/betaGroups/{gid}/relationships/betaTesters", {"data": [{"type": "betaTesters", "id": found[0]["id"]}]})
    print(f"Tester {email}:", r.status_code)

# 5) Revisión beta
r = post("/betaAppReviewSubmissions", {"data": {"type": "betaAppReviewSubmissions", "relationships": {"build": {"data": {"type": "builds", "id": bid}}}}})
print("Revisión beta:", r.status_code, r.text[:300] if r.status_code >= 300 else "")
d = get(f"/builds/{bid}/buildBetaDetail").json().get("data", {}).get("attributes", {})
print("Estado externo:", d.get("externalBuildState"), "| interno:", d.get("internalBuildState"))
print("== Testers del grupo ==")
for t in get(f"/betaGroups/{gid}/betaTesters").json()["data"]:
    print(" -", t["attributes"].get("email"), t["attributes"].get("state"))

"""Revisa todo lo que Apple usa para la revisión beta (solo lectura)."""
import os, re, time, json
import jwt, requests
raw = os.environ["ASC_KEY_P8"].replace("\r", "")
body = re.sub(r"[^A-Za-z0-9+/=]", "", re.sub(r"-----(BEGIN|END)[A-Z ]*-----", "", raw))
key = "-----BEGIN PRIVATE KEY-----\n" + "\n".join(body[i:i+64] for i in range(0, len(body), 64)) + "\n-----END PRIVATE KEY-----\n"
tok = jwt.encode({"iss": os.environ["ASC_ISSUER_ID"], "iat": int(time.time()), "exp": int(time.time())+600, "aud": "appstoreconnect-v1"}, key, algorithm="ES256", headers={"kid": os.environ["ASC_KEY_ID"]})
H = {"Authorization": f"Bearer {tok}"}
API = "https://api.appstoreconnect.apple.com/v1"
APP = "6839228341"
def get(p, **q):
    r = requests.get(API+p, headers=H, params=q, timeout=30)
    if r.status_code >= 300: return {"_error": r.status_code, "_body": r.text[:300]}
    return r.json()
def show(t, d): print(f"\n== {t} ==\n" + json.dumps(d, ensure_ascii=False, indent=1)[:2500])

app = get(f"/apps/{APP}")
show("App", app.get("data", {}).get("attributes", app))
b = get("/builds", **{"filter[app]": APP, "filter[version]": "10", "include": "buildBetaDetail,betaBuildLocalizations,appEncryptionDeclaration"})
bd = b["data"][0]
show("Build 10", bd["attributes"])
for inc in b.get("included", []):
    a = dict(inc["attributes"]); print(f"\n-- {inc['type']} --"); print(json.dumps(a, ensure_ascii=False)[:800])
show("Beta app localizations", [x["attributes"] for x in get(f"/apps/{APP}/betaAppLocalizations").get("data", [])])
rd = get(f"/apps/{APP}/betaAppReviewDetail").get("data", {}).get("attributes", {})
rd["demoAccountPassword"] = "***" if rd.get("demoAccountPassword") else None
show("Beta review detail", rd)
show("Beta license agreement", get(f"/apps/{APP}/betaLicenseAgreement").get("data", {}).get("attributes"))
show("Review submissions", [x["attributes"] for x in get("/betaAppReviewSubmissions", **{"filter[build]": bd["id"]}).get("data", [])])
show("App infos", [x["attributes"] for x in get(f"/apps/{APP}/appInfos").get("data", [])])
show("App store versions", [x["attributes"] for x in get(f"/apps/{APP}/appStoreVersions").get("data", [])])
show("Encryption declarations", [x["attributes"] for x in get("/appEncryptionDeclarations", **{"filter[app]": APP}).get("data", [])])
show("Beta groups", [x["attributes"] for x in get(f"/apps/{APP}/betaGroups").get("data", [])])
# comparar con app vieja
old = get("/betaAppReviewDetails", **{"filter[app]": "6820333119"})
d = (old.get("data") or [{}])[0].get("attributes", {})
d["demoAccountPassword"] = "***" if d.get("demoAccountPassword") else None
show("App vieja: review detail", d)
show("App vieja: localizations", [x["attributes"] for x in get("/apps/6820333119/betaAppLocalizations").get("data", [])])

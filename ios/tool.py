"""Property-list work for build.sh, sign.sh and the workflow. Settings come from environment variables."""
import datetime
import hashlib
import json
import os
import plistlib
import re
import shutil
import sys

env = os.environ


def stop(message):
    print("::error::" + message)
    sys.exit(1)


def read(path):
    with open(path, "rb") as f:
        return plistlib.load(f)


def write(path, data):
    with open(path, "wb") as f:
        plistlib.dump(data, f)


def save(path, data):
    with open(path, "w") as f:
        json.dump(data, f, indent=2)


def check_bundle(bundle):
    if not re.fullmatch(r"[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+", bundle):
        stop(f"'{bundle}' is not a valid bundle ID. Example: com.yourname.igo")
    return bundle


def info(template, out):
    """Info.plist for this build."""
    name = env["APP_NAME"].strip()
    if not 1 <= len(name) <= 30 or not name.isprintable():
        stop("The app name must be 1 to 30 characters.")
    data = read(template)
    data.update({
        "CFBundleName": name,
        "CFBundleDisplayName": name,
        "CFBundleIdentifier": check_bundle(env.get("BUNDLE_ID") or "com.igo.app"),
        "CFBundleShortVersionString": env["VERSION"],
        "CFBundleVersion": env["BUILD_NUMBER"],
        "IGOStartURL": env["SITE_URL"],
    })
    write(out, data)


def profile(profile_path, cert_sha1, app_info, entitlements_out, details_out):
    """Paid account: check the profile fits, set the bundle ID it allows, and write the entitlements."""
    p = read(profile_path)
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    if p["ExpirationDate"] < now:
        stop(f"The provisioning profile expired on {p['ExpirationDate']:%Y-%m-%d}. Make a new one and update IGO_PROFILE.")
    certs = {hashlib.sha1(c).hexdigest().upper() for c in p.get("DeveloperCertificates", [])}
    if cert_sha1.upper() not in certs:
        stop("The provisioning profile was made for a different certificate. Edit the profile, tick your certificate, and update IGO_PROFILE.")
    devices = p.get("ProvisionedDevices")
    if not devices and not p.get("ProvisionsAllDevices"):
        stop("This is an App Store profile, which can't install from a link. Make an Ad Hoc profile that includes your iPhone.")

    granted = p["Entitlements"]
    prefix, allowed = granted["application-identifier"].split(".", 1)
    wanted = env.get("BUNDLE_ID", "").strip()
    if allowed.endswith("*"):
        bundle = wanted or ("com.igo.app" if allowed == "*" else allowed[:-1] + "igo")
        if not bundle.startswith(allowed[:-1]):
            stop(f"The profile only allows bundle IDs like {allowed}, not {bundle}.")
    else:
        bundle = wanted or allowed
        if bundle != allowed:
            stop(f"The profile is for {allowed}, not {bundle}. Leave the bundle ID empty, or make a profile for {bundle}.")
    check_bundle(bundle)

    data = read(app_info)
    data["CFBundleIdentifier"] = bundle
    write(app_info, data)
    write(entitlements_out, {
        "application-identifier": f"{prefix}.{bundle}",
        "com.apple.developer.team-identifier": granted.get("com.apple.developer.team-identifier", prefix),
        "get-task-allow": bool(granted.get("get-task-allow", False)),
        "keychain-access-groups": [f"{prefix}.{bundle}"],
    })
    save(details_out, {"expires": f"{p['ExpirationDate']:%Y-%m-%d}", "devices": len(devices or [])})
    print(f"Signing {bundle} for {len(devices or []) or 'all'} device(s), valid until {p['ExpirationDate']:%Y-%m-%d}")


def publish(app_info, details, folder, ipa):
    """Fill install/: the app, app.json for the install page, and what the iPhone reads to install.

    Not signed (details = ""): source.json, so SideStore can install and update it with a free Apple ID.
    Signed with a paid certificate (details = file from profile()): manifest.plist for the Install button.
    """
    data = read(app_info)
    site, build = env["SITE_URL"], data["CFBundleVersion"]
    name, bundle, version = data["CFBundleDisplayName"], data["CFBundleIdentifier"], data["CFBundleShortVersionString"]
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    # A new file name per build, so no cached copy gets installed. The previous build stays until the next one.
    file = f"iGo-{build}.ipa"
    found = (re.fullmatch(r"iGo-(\d+)\.ipa", f) for f in os.listdir(folder))
    older = sorted((int(m[1]), m[0]) for m in found if m and m[0] != file)
    for _, name_ in older[:-1]:
        os.remove(os.path.join(folder, name_))
    shutil.copyfile(ipa, os.path.join(folder, file))
    url, size = f"{site}install/{file}", os.path.getsize(ipa)

    manifest, source = os.path.join(folder, "manifest.plist"), os.path.join(folder, "source.json")
    for path in (manifest, source):
        if os.path.exists(path):
            os.remove(path)

    app = {"signed": bool(details), "name": name, "bundle": bundle, "version": version,
           "build": build, "built": now, "size": size, "file": file}
    if details:
        with open(details) as f:
            app.update(json.load(f))
        write(manifest, {"items": [{
            "assets": [
                {"kind": "software-package", "url": url},
                {"kind": "display-image", "url": f"{site}assets/icons/apple-touch-icon.png"},
                {"kind": "full-size-image", "url": f"{site}assets/icons/icon-512.png"},
            ],
            "metadata": {"bundle-identifier": bundle, "bundle-version": version, "kind": "software", "title": name},
        }]})
    else:
        # No marketplaceID or build number: with those, SideStore takes it for a notarized source and refuses it.
        # The privacy texts must match Info.plist exactly.
        save(source, {
            "name": name,
            "identifier": f"{bundle}.source",
            "iconURL": f"{site}assets/icons/icon-512.png",
            "website": site,
            "apps": [{
                "name": name,
                "bundleIdentifier": bundle,
                "developerName": name,
                "localizedDescription": "Your iGo apps, accounts and sticker albums.",
                "iconURL": f"{site}assets/icons/icon-512.png",
                "tintColor": "#E60000",
                "versions": [{
                    "version": version,
                    "date": now,
                    "localizedDescription": f"Build {build}",
                    "downloadURL": url,
                    "size": size,
                    "minOSVersion": data["MinimumOSVersion"],
                }],
                "appPermissions": {
                    "entitlements": [],
                    "privacy": {k: v for k, v in data.items() if k.endswith("UsageDescription")},
                },
            }],
            "news": [],
        })
    save(os.path.join(folder, "app.json"), app)


if __name__ == "__main__":
    {"info": info, "profile": profile, "publish": publish}[sys.argv[1]](*sys.argv[2:])

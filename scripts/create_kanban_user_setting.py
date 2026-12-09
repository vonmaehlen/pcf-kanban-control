"""Tabelle „Kanban-Nutzereinstellung“ für persönliche Board-Einstellungen (PKC-5, Entscheidung Hagen 09.12.2026).

Das Kanban-Control (ab 1.7.49) speichert dort je Nutzer die eigene Reihenfolge der Schnellfilter, damit sie auf
allen Geräten gilt. Ohne Tabelle oder ohne Rechte fällt das Control still auf den Browser-Speicher zurück.

    python3 scripts/create_kanban_user_setting.py --target development            # Trockenlauf (liest nur)
    python3 scripts/create_kanban_user_setting.py --target development --apply    # Sicherung, anlegen, Rechte, veröffentlichen
    python3 scripts/create_kanban_user_setting.py --target prod                   # Trockenlauf gegen Prod

Legt an, falls nicht vorhanden (Lösung Crf5995, Herausgeber cre56):
  cre56_kanban_user_setting   Tabelle, Besitzer = Benutzer, ohne Notizen/Aktivitäten/Audit, nicht in Navigation
    cre56_name                Schlüssel (Primärname, Text 200), z. B. quickFilterOrder:opportunity:<ansichts-id>
    cre56_value               Wert (Mehrzeiliger Text, JSON), z. B. {"v":1,"order":["cre56_work_state", ...]}

Rechte: Die Rollen der Board-Nutzer (Liste ROLES; Vertrieb, Operations, Retail, Co-Branding, System Customizer)
bekommen auf der neuen Tabelle Lesen, Erstellen und Schreiben mit Tiefe „Benutzer“ (nur eigene Datensätze). Löschen
ist nicht nötig: „Auf Standard zurücksetzen“ schreibt den Wert {"order": null}. System Administrator hat alles.
Eine Rolle, die es im Ziel nicht gibt, wird gemeldet und übersprungen.
Vorhandene Rechte werden nie gesenkt (AddPrivilegesRole erhöht nur).

Ziel ist Pflicht (dv.py zielt ohne DYNAMICS_DOMAIN still auf Prod). Idempotent: ein zweiter Lauf meldet „schon da“.
Vor dem Schreiben Sicherung der betroffenen Rollen und ihrer Rechte nach claude-crm/prod/backups/.
"""
import datetime
import json
import os
import sys
import time

import requests

DOMAINS = {"prod": "vonmaehlen.crm4.dynamics.com", "development": "orgd8fe2afb.crm4.dynamics.com"}
ENTITY = "cre56_kanban_user_setting"
SOLUTION = "Crf5995"
BACKUP_DIR = "/Users/hagen/PycharmProjects/claude-crm/prod/backups"
PRIVS = ["Read", "Create", "Write"]
# Rollen der Menschen, die die Kanban-Boards nutzen (wie bei cre56_task_template). App-/Dienstrollen bleiben außen vor.
ROLES = ["Salesperson", "Sales Manager", "Sales Team Member", "Sales Supervisor", "Vice President of Sales",
         "CEO-Business Manager", "Operations Mitarbeiter", "Vonmählen Retail CRM", "Vonmählen Co-Branding CRM",
         "System Customizer"]
LCID_DE, LCID_EN = 1031, 1033


def select_target(argv):
    if "--target" not in argv:
        raise SystemExit("--target prod|development fehlt (ausdrückliche Zielangabe ist Pflicht).")
    i = argv.index("--target")
    target = argv[i + 1] if i + 1 < len(argv) else ""
    if target not in DOMAINS:
        raise SystemExit(f"Unbekanntes Ziel {target!r}; erlaubt: {', '.join(DOMAINS)}.")
    os.environ["DYNAMICS_DOMAIN"] = DOMAINS[target]
    return target


def label(de, en):
    return {"@odata.type": "Microsoft.Dynamics.CRM.Label", "LocalizedLabels": [
        {"@odata.type": "Microsoft.Dynamics.CRM.LocalizedLabel", "Label": de, "LanguageCode": LCID_DE},
        {"@odata.type": "Microsoft.Dynamics.CRM.LocalizedLabel", "Label": en, "LanguageCode": LCID_EN}]}


def required(level="None"):
    return {"Value": level, "CanBeChanged": True, "ManagedPropertyLogicalName": "canmodifyrequirementlevelsettings"}


def entity_body():
    return {
        "@odata.type": "Microsoft.Dynamics.CRM.EntityMetadata",
        "SchemaName": ENTITY,
        "DisplayName": label("Kanban-Nutzereinstellung", "Kanban User Setting"),
        "DisplayCollectionName": label("Kanban-Nutzereinstellungen", "Kanban User Settings"),
        "Description": label("Persönliche Einstellungen des Kanban-Boards je Nutzer, z. B. die eigene Reihenfolge der "
                             "Schnellfilter (Kanban-Control ab 1.7.49).",
                             "Personal Kanban board settings per user, e.g. the user's own quick filter order."),
        "OwnershipType": "UserOwned",
        "IsActivity": False,
        "HasNotes": False,
        "HasActivities": False,
        "IsAuditEnabled": {"Value": False, "CanBeChanged": True, "ManagedPropertyLogicalName": "canmodifyauditsettings"},
        "Attributes": [{
            "@odata.type": "Microsoft.Dynamics.CRM.StringAttributeMetadata",
            "SchemaName": "cre56_name",
            "IsPrimaryName": True,
            "MaxLength": 200,
            "FormatName": {"Value": "Text"},
            "RequiredLevel": required("ApplicationRequired"),
            "DisplayName": label("Schlüssel", "Key"),
            "Description": label("Welche Einstellung, z. B. quickFilterOrder:opportunity:<Ansichts-ID>.",
                                 "Which setting, e.g. quickFilterOrder:opportunity:<view id>."),
        }],
    }


def value_attribute_body():
    return {
        "@odata.type": "Microsoft.Dynamics.CRM.MemoAttributeMetadata",
        "SchemaName": "cre56_value",
        "MaxLength": 100000,
        "Format": "TextArea",
        "RequiredLevel": required(),
        "DisplayName": label("Wert", "Value"),
        "Description": label("Wert der Einstellung als JSON.", "Setting value as JSON."),
    }


def main():
    target = select_target(sys.argv)
    apply = "--apply" in sys.argv
    sys.path.insert(0, "/Users/hagen/PycharmProjects/claude-crm/prod")
    from dv import API, H, get  # noqa: E402  (liest DYNAMICS_DOMAIN beim Import)

    json_h = {**H, "Content-Type": "application/json"}
    sol_h = {**json_h, "MSCRM.SolutionUniqueName": SOLUTION}
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    print(f"ZIEL: {target} ({DOMAINS[target]})  MODUS: {'SCHREIBEN' if apply else 'TROCKENLAUF'}")

    def check(r):
        if r.status_code >= 400:
            raise RuntimeError(f"{r.status_code} {r.request.method} {r.url}: {r.text[:800]}")
        return r

    solutions = get(f"/solutions?$select=uniquename&$filter=uniquename eq '{SOLUTION}'")["value"]
    if not solutions:
        raise SystemExit(f"Lösung {SOLUTION} fehlt in {target}.")

    # --- Tabelle und Spalten ------------------------------------------------------------------------------------
    def entity_meta():
        r = requests.get(f"{API}/EntityDefinitions(LogicalName='{ENTITY}')?$select=LogicalName,EntitySetName,"
                         "OwnershipType&$expand=Attributes($select=LogicalName)", headers=H)
        if r.status_code == 404:
            return None
        return check(r).json()

    meta = entity_meta()
    if meta:
        attrs = {a["LogicalName"] for a in meta["Attributes"]}
        print(f"Tabelle {ENTITY}: schon da (Set {meta['EntitySetName']}, {meta['OwnershipType']}); "
              f"cre56_value {'da' if 'cre56_value' in attrs else 'FEHLT'}")
    else:
        attrs = set()
        print(f"Tabelle {ENTITY}: wird angelegt (Benutzer-eigen, Primärname cre56_name, Wert cre56_value)")

    # --- Rollen ---------------------------------------------------------------------------------------------------
    roles = {}
    for name in ROLES:
        found = [r for r in get("/roles?$select=roleid,name,_parentrootroleid_value,_businessunitid_value,ismanaged"
                                f"&$filter=name eq '{name}'")["value"] if r["_parentrootroleid_value"] == r["roleid"]]
        if not found:
            print(f"  {name}: gibt es in {target} nicht, übersprungen")
        for ro in found:
            roles[ro["roleid"]] = {"name": ro["name"], "bu": ro["_businessunitid_value"], "managed": ro["ismanaged"]}
    print(f"Rollen, die Lesen/Erstellen/Schreiben (Benutzer) bekommen: {len(roles)}")
    for rid, r in sorted(roles.items(), key=lambda x: x[1]["name"]):
        print(f"  {r['name']}{' (verwaltet)' if r['managed'] else ''}")

    if not apply:
        print("\nTROCKENLAUF: nichts geschrieben. Mit --apply anlegen, Rechte vergeben, veröffentlichen.")
        return

    os.makedirs(BACKUP_DIR, exist_ok=True)
    backup = os.path.join(BACKUP_DIR, f"kanban_user_setting_{target}_{stamp}.json")
    with open(backup, "w") as f:
        json.dump({"target": target, "entity_existed": bool(meta), "attributes": sorted(attrs), "roles": roles},
                  f, ensure_ascii=False, indent=2)
    print(f"Sicherung: {backup}")

    if not meta:
        check(requests.post(f"{API}/EntityDefinitions", headers=sol_h, json=entity_body(), timeout=600))
        print("Tabelle angelegt.")
        meta = entity_meta() or {"Attributes": []}
        attrs = {a["LogicalName"] for a in meta["Attributes"]}
    if "cre56_value" not in attrs:
        check(requests.post(f"{API}/EntityDefinitions(LogicalName='{ENTITY}')/Attributes", headers=sol_h,
                            json=value_attribute_body(), timeout=600))
        print("Spalte cre56_value angelegt.")

    # Privilegien der neuen Tabelle (entstehen mit der Tabelle)
    privs = {}
    for _ in range(10):
        rows = get(f"/privileges?$select=privilegeid,name&$filter=endswith(name,'{ENTITY}')")["value"]
        privs = {x["name"][3:-len(ENTITY)]: x["privilegeid"] for x in rows}
        if set(PRIVS) <= set(privs):
            break
        time.sleep(3)
    assert set(PRIVS) <= set(privs), privs
    for rid, r in sorted(roles.items(), key=lambda x: x[1]["name"]):
        body = {"Privileges": [{"PrivilegeId": privs[p], "Depth": "Basic", "BusinessUnitId": r["bu"]} for p in PRIVS]}
        rr = requests.post(f"{API}/roles({rid})/Microsoft.Dynamics.CRM.AddPrivilegesRole", headers=json_h, json=body)
        if rr.status_code >= 400:
            print(f"  {r['name']}: FEHLER {rr.status_code} {rr.text[:200]}")
        else:
            print(f"  {r['name']}: Lesen/Erstellen/Schreiben (Benutzer)")

    check(requests.post(f"{API}/PublishXml", headers=json_h, json={
        "ParameterXml": f"<importexportxml><entities><entity>{ENTITY}</entity></entities></importexportxml>"}))
    print("Veröffentlicht.")


if __name__ == "__main__":
    main()

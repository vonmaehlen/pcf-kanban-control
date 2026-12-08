"""Bearbeitungsstand auf den Retail-Boards (PKC-4, Auftrag CB-82).

Ergänzt die Ansichten „Retail - Kanban“ und „Retail - Kanban - Abwicklung“ (opportunity) um
  - sieben Spalten direkt hinter dem Ops-ToDo-Block (sonst hinter cre56_next_due):
      cre56_work_state, cre56_last_contact, cre56_days_without_contact (Ansicht und Karte, Zeile 1)
      cre56_last_activity_done, cre56_last_email_in, cre56_last_email_out, cre56_last_stage_change (Karte, Zeile 2)
  - die Kartenfelder in der Kanban-Config (kurze Beschriftungen, hideWhenEmpty: leer = nicht auf der Karte),
  - die Kartenfarbe nach Bearbeitungsstand (nur „Retail - Kanban“): liegt rum = Warnfarbe, ruhig = dezent,
  - Schnellfilter: „Bearbeitungsstand“ (nur „Retail - Kanban“; ab Phase 5 ist er immer leer) und
    „Letzter Kontakt“ als Datumsfilter (im Filter-Popup), Sortierung nach „Letzter Kontakt“.
Die Felder legt vm-dynamics-plugin an (scripts/create-work-state-fields.py, VDP-9); gefüllt werden sie vom
Plugin (CB-84) und vom Pulse-Kommando. Bis dahin sind sie leer und erscheinen dank hideWhenEmpty nicht.

    python3 scripts/retail_kanban_work_state.py --target development            # Trockenlauf
    python3 scripts/retail_kanban_work_state.py --target development --apply    # sichern, schreiben, veröffentlichen
    python3 scripts/retail_kanban_work_state.py --target prod                   # Trockenlauf gegen Prod

Ziel ist Pflicht (dv.py zielt ohne DYNAMICS_DOMAIN still auf Prod). Idempotent: eine Ansicht, die schon alles
hat, bleibt unverändert. Development hat eigene Ansichts-IDs und keine Abwicklungs-Ansicht (Stand 08.12.2026);
`--dev-baseline` kopiert vorher die Prod-Fassung von „Retail - Kanban“ in die Development-Ansicht (Felder, die
es dort nicht gibt, fallen weg), damit die Änderung auf dem Prod-Stand getestet wird; mit `--baseline-only` nur
diese Kopie ohne Bearbeitungsstand (Vorher-Bild).
Voraussetzung: Kanban-Control ab 1.7.47 (config-Property, hideWhenEmpty, background-Regeln).
Development hatte bis 08.12.2026 Control 1.7.1 (ohne config); 1.7.48 per `pac pcf push --environment
https://orgd8fe2afb.crm4.dynamics.com --publisher-prefix cre56` nachgezogen. Läuft beim Veröffentlichen gerade eine
andere Anpassung (z. B. ein pac-Import), greift PublishXml u. U. nicht, obwohl es 204 liefert: Zeigt das Board die
neuen Felder nach Neuladen nicht, Veröffentlichen wiederholen.
"""
import datetime
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

import requests

DOMAINS = {"prod": "vonmaehlen.crm4.dynamics.com", "development": "orgd8fe2afb.crm4.dynamics.com"}


def select_target(argv):
    if "--target" not in argv:
        raise SystemExit("--target prod|development fehlt (ausdrückliche Zielangabe ist Pflicht).")
    i = argv.index("--target")
    target = argv[i + 1] if i + 1 < len(argv) else ""
    if target not in DOMAINS:
        raise SystemExit(f"Unbekanntes Ziel {target!r}; erlaubt: {', '.join(DOMAINS)}.")
    os.environ["DYNAMICS_DOMAIN"] = DOMAINS[target]
    return target


MAIN, ABW = "Retail - Kanban", "Retail - Kanban - Abwicklung"
VIEWS = {
    "prod": {"0e6fed8d-d42d-f111-88b4-7c1e52875821": MAIN, "696e599d-5fd1-f111-a05a-7c1e5235ed23": ABW},
    "development": {"74f78160-7312-f111-8407-7ced8d460670": MAIN},
}
PROD_MAIN = "0e6fed8d-d42d-f111-88b4-7c1e52875821"
BACKUP_DIR = "/Users/hagen/PycharmProjects/claude-crm/prod/backups"

STATE, CONTACT, DAYS = "cre56_work_state", "cre56_last_contact", "cre56_days_without_contact"
ACT, MAIL_IN, MAIL_OUT, STAGE = ("cre56_last_activity_done", "cre56_last_email_in", "cre56_last_email_out",
                                 "cre56_last_stage_change")
CELLS = [(STATE, 130), (CONTACT, 140), (DAYS, 110), (ACT, 150), (MAIL_IN, 140), (MAIL_OUT, 140), (STAGE, 140)]
ANCHORS = ("a_next_ops_due.scheduledend", "a_next_ops_due.ownerid", "cre56_next_ops_due", "cre56_next_due")

IDLE, QUIET = 566270002, 566270001
BACKGROUND = [{"color": "#FDE7E9", "optionValue": IDLE},   # liegt rum: Warnfarbe (helles Rot)
              {"color": "#FFF8E1", "optionValue": QUIET}]  # ruhig: dezent (helles Gelb)


def name(de, en):
    return {"de": de, "en": en}


def card_fields(view):
    state = {"displayName": name("Stand", "Work state"), "width": 30, "hideWhenEmpty": True}
    if view == MAIN:
        state["background"] = BACKGROUND
    return {
        STATE: state,
        CONTACT: {"displayName": name("Letzter Kontakt", "Last contact"), "width": 45, "hideWhenEmpty": True},
        DAYS: {"displayName": name("Tage", "Days"), "width": 25, "hideWhenEmpty": True},
        ACT: {"displayName": name("Aktivität", "Activity"), "width": 25, "hideWhenEmpty": True},
        MAIL_IN: {"displayName": name("Mail ein", "Mail in"), "width": 25, "hideWhenEmpty": True},
        MAIL_OUT: {"displayName": name("Mail aus", "Mail out"), "width": 25, "hideWhenEmpty": True},
        STAGE: {"displayName": name("Phase seit", "Stage since"), "width": 25, "hideWhenEmpty": True},
    }


def quick_filters(view):
    out = []
    if view == MAIN:
        out.append({"field": STATE, "after": "ownerid"})
    out.append({"field": {"field": CONTACT, "inPopup": True}, "after": None})
    return out


def new_fetchxml(xml: str) -> str:
    missing = [n for n, _ in CELLS if f'<attribute name="{n}"' not in xml]
    if missing:
        attrs = "".join(f'<attribute name="{n}" />' for n in missing)
        xml, k = re.subn(r'(<entity name="opportunity">)', r"\1" + attrs, xml, count=1)
        assert k == 1, "<entity name=\"opportunity\"> nicht gefunden"
    return xml


def new_cells(layout: str) -> str:
    names = re.findall(r'<cell name="([^"]+)"', layout)
    wanted = [n for n, _ in CELLS]
    if all(n in names for n in wanted):
        i = names.index(wanted[0])
        if names[i:i + len(wanted)] == wanted:
            return layout
    layout = re.sub(rf'<cell name="(?:{"|".join(re.escape(n) for n in wanted)})"[^>]*/>', "", layout)
    names = re.findall(r'<cell name="([^"]+)"', layout)
    anchor = next((a for a in ANCHORS if a in names), None)
    assert anchor, "keine Ankerspalte (Ops ToDo / cre56_next_due) in der Ansicht"
    m = re.search(rf'<cell name="{re.escape(anchor)}"[^>]*/>', layout)
    assert m is not None
    insert = "".join(f'<cell name="{n}" width="{w}" />' for n, w in CELLS)
    return layout[:m.end()] + insert + layout[m.end():]


def new_config(cfg: dict, view: str) -> dict:
    wanted = card_fields(view)
    fields = cfg.setdefault("card", {}).setdefault("fields", {})
    ordered, placed = {}, False
    for k, v in fields.items():
        if k in wanted:
            continue
        ordered[k] = v
        if k in ANCHORS and not placed and k == next((a for a in ANCHORS if a in fields), None):
            ordered.update(wanted)
            placed = True
    if not placed:
        ordered.update(wanted)
    cfg["card"]["fields"] = ordered

    filters = cfg.setdefault("filters", {})
    qf = filters.setdefault("quickFilters", [])
    field_of = lambda e: e if isinstance(e, str) else e.get("field")  # noqa: E731
    for item in quick_filters(view):
        entry = item["field"]
        fname = field_of(entry)
        qf[:] = [e for e in qf if field_of(e) != fname]
        if item["after"] and item["after"] in [field_of(e) for e in qf]:
            qf.insert([field_of(e) for e in qf].index(item["after"]) + 1, entry)
        else:
            qf.append(entry)
    sort_fields = filters.setdefault("sort", {}).setdefault("fields", [])
    if CONTACT not in sort_fields:
        sort_fields.append(CONTACT)
    return cfg


def new_layoutxml(layout: str, view: str) -> str:
    layout = new_cells(layout)

    def repl(m):
        cfg = json.loads(m.group(2))
        return m.group(1) + json.dumps(new_config(cfg, view), ensure_ascii=False, indent=1) + m.group(3)

    out, n = re.subn(r"(<config[^>]*>)(.*?)(</config>)", repl, layout, flags=re.S)
    assert n >= 1, "keine Kanban-Config in der Ansicht (Control vor 1.7.x oder alte Einzel-Parameter?)"
    return out


def strip_unknown(fetchxml: str, layoutxml: str, known: set):
    """Development-Baseline: Spalten/Attribute/Verknüpfungen auf Felder, die es dort nicht gibt, entfernen."""
    root = ET.fromstring(fetchxml)
    entity = root.find("entity")
    gone = []
    for child in list(entity):
        if child.tag == "attribute" and child.get("name") not in known:
            entity.remove(child)
            gone.append(child.get("name"))
        elif child.tag == "link-entity" and child.get("to") not in known:
            entity.remove(child)
            gone.append(f"{child.get('alias')} (über {child.get('to')})")
    aliases = {le.get("alias") for le in entity.findall("link-entity")}
    for cell in re.findall(r'<cell name="([^"]+)"', layoutxml):
        alias, _, attr = cell.rpartition(".")
        if (alias and alias not in aliases) or (not alias and attr not in known):
            layoutxml = re.sub(rf'<cell name="{re.escape(cell)}"[^>]*/>', "", layoutxml)
            gone.append(cell)
    return ET.tostring(root, encoding="unicode"), layoutxml, sorted(set(gone))


def main():
    target = select_target(sys.argv)
    sys.path.insert(0, "/Users/hagen/PycharmProjects/claude-crm/prod")
    from dv import API, H, get  # noqa: E402  (liest DYNAMICS_DOMAIN beim Import)

    apply = "--apply" in sys.argv
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    print(f"ZIEL: {target} ({DOMAINS[target]})  MODUS: {'SCHREIBEN' if apply else 'TROCKENLAUF'}")
    baseline = {}
    if "--dev-baseline" in sys.argv:
        assert target == "development", "--dev-baseline nur mit --target development"
        import importlib
        import dv as dv_mod
        os.environ["DYNAMICS_DOMAIN"] = DOMAINS["prod"]  # Prod nur lesen
        prod_dv = importlib.reload(dv_mod)
        src = prod_dv.get(f"/savedqueries({PROD_MAIN})?$select=name,fetchxml,layoutxml")
        os.environ["DYNAMICS_DOMAIN"] = DOMAINS["development"]
        dev_dv = importlib.reload(dv_mod)
        API, H, get = dev_dv.API, dev_dv.H, dev_dv.get
        known = {a["LogicalName"] for a in
                 get("/EntityDefinitions(LogicalName='opportunity')/Attributes?$select=LogicalName")["value"]}
        dev_id = next(iter(VIEWS["development"]))
        fx = src["fetchxml"].replace(PROD_MAIN, dev_id)
        fx, lx, gone = strip_unknown(fx, src["layoutxml"], known)
        print(f"Baseline aus Prod „{src['name']}“; in Development entfernt: {gone}")
        baseline[dev_id] = (fx, lx)

    changes = {}
    for vid, name_ in VIEWS[target].items():
        v = get(f"/savedqueries({vid})?$select=name,fetchxml,layoutxml,returnedtypecode")
        assert v["name"] == name_ and v["returnedtypecode"] == "opportunity", (vid, v["name"])
        base_fx, base_lx = baseline.get(vid, (v["fetchxml"], v["layoutxml"]))
        if "--baseline-only" in sys.argv:  # nur Development-Baseline (Vorher-Bild), ohne Bearbeitungsstand
            fx, lx = base_fx, base_lx
        else:
            fx, lx = new_fetchxml(base_fx), new_layoutxml(base_lx, name_)
        if fx == v["fetchxml"] and lx == v["layoutxml"]:
            print(f"{name_}: schon aktuell, nichts zu tun")
            continue
        r = requests.get(f"{API}/opportunities", params={"fetchXml": fx}, headers=H)  # Probe: Abfrage muss laufen
        r.raise_for_status()
        rows = r.json()["value"]
        states = {}
        for x in rows:
            s = x.get(f"{STATE}@OData.Community.Display.V1.FormattedValue") or "(leer)"
            states[s] = states.get(s, 0) + 1
        print(f"{name_}: Treffer {len(rows)}, Bearbeitungsstand {states}, "
              f"mit letztem Kontakt {sum(1 for x in rows if x.get(CONTACT))}")
        print("    Spalten:", re.findall(r'<cell name="([^"]+)"', lx))
        cfg_match = re.search(r"<config[^>]*>(.*?)</config>", lx, re.S)
        assert cfg_match is not None
        print("    Schnellfilter:", json.dumps(json.loads(cfg_match.group(1))["filters"]["quickFilters"],
                                                ensure_ascii=False))
        changes[vid] = (v, fx, lx)
    if not changes:
        return
    if not apply:
        print("Trockenlauf. Mit --apply sichern und schreiben.")
        return
    backup = f"{BACKUP_DIR}/retail_kanban_work_state_{target}_{stamp}.json"
    with open(backup, "w") as f:
        json.dump({vid: {k: v[k] for k in ("name", "fetchxml", "layoutxml")} for vid, (v, _, _) in changes.items()},
                  f, ensure_ascii=False, indent=1)
    print("Sicherung:", backup)
    for vid, (v, fx, lx) in changes.items():
        r = requests.patch(f"{API}/savedqueries({vid})", headers={**H, "Content-Type": "application/json"},
                           json={"fetchxml": fx, "layoutxml": lx})
        r.raise_for_status()
        print("geschrieben:", v["name"])
    requests.post(f"{API}/PublishXml", headers={**H, "Content-Type": "application/json"},
                  json={"ParameterXml": "<importexportxml><entities><entity>opportunity</entity></entities>"
                                        "</importexportxml>"}).raise_for_status()
    print("veröffentlicht")


if __name__ == "__main__":
    main()

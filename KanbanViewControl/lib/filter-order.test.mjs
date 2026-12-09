// Pruefungen fuer die eigene Reihenfolge der Schnellfilter je Nutzer (PKC-5). Ohne Testframework, direkt mit
// node (>= 23, Type Stripping fuer die .ts-Datei):
//
//   node KanbanViewControl/lib/filter-order.test.mjs
import {
  applyFilterOrder, moveFilterKey, effectiveOrder, isDefaultOrder, parseStoredOrder, serializeOrder,
  FilterOrderStore, filterOrderSettingKey,
} from "./filter-order.ts";

let failed = 0;

function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) { failed++; console.log(`FAIL ${name}\n  ist:  ${a}\n  soll: ${e}`); }
  else console.log(`ok   ${name}`);
}

const cfg = ["date", "state", "owner", "stage"].map((key) => ({ key }));
const keys = (list) => list.map((c) => c.key);

// --- Sortieren -----------------------------------------------------------------------------------------------
check("ohne gespeicherte Reihenfolge: Konfiguration", keys(applyFilterOrder(cfg, null)), ["date", "state", "owner", "stage"]);
check("gespeicherte Reihenfolge gilt", keys(applyFilterOrder(cfg, ["stage", "owner", "state", "date"])),
  ["stage", "owner", "state", "date"]);
check("neuer Filter (nicht gespeichert) erscheint am Ende", keys(applyFilterOrder(cfg, ["owner", "date", "state"])),
  ["owner", "date", "state", "stage"]);
check("mehrere neue Filter: am Ende in Konfigurationsreihenfolge", keys(applyFilterOrder(cfg, ["stage"])),
  ["stage", "date", "state", "owner"]);
check("entfernter Filter faellt still heraus", keys(applyFilterOrder(cfg, ["gone", "state", "date", "owner", "stage"])),
  ["state", "date", "owner", "stage"]);
check("doppelte Schluessel nur einmal", keys(applyFilterOrder(cfg, ["state", "state", "date"])),
  ["state", "date", "owner", "stage"]);
check("Objekte bleiben dieselben", applyFilterOrder(cfg, ["owner"])[0] === cfg[2], true);
check("effectiveOrder", effectiveOrder(["date", "state", "owner"], ["owner", "x"]), ["owner", "date", "state"]);

// --- Verschieben (Tastatur: hoch/runter) ---------------------------------------------------------------------
check("nach oben", moveFilterKey(["a", "b", "c"], "c", -1), ["a", "c", "b"]);
check("nach unten", moveFilterKey(["a", "b", "c"], "a", 1), ["b", "a", "c"]);
check("oben bleibt oben", moveFilterKey(["a", "b", "c"], "a", -1), ["a", "b", "c"]);
check("unten bleibt unten", moveFilterKey(["a", "b", "c"], "c", 1), ["a", "b", "c"]);
check("unbekannter Schluessel aendert nichts", moveFilterKey(["a", "b"], "x", 1), ["a", "b"]);
check("Ziehen an Position (Drag & Drop)", moveFilterKey(["a", "b", "c", "d"], "a", 2), ["b", "c", "a", "d"]);
check("Original bleibt unveraendert", (() => { const o = ["a", "b"]; moveFilterKey(o, "a", 1); return o; })(), ["a", "b"]);

// --- Standard erkennen -----------------------------------------------------------------------------------------
check("isDefaultOrder: null", isDefaultOrder(null, ["a", "b"]), true);
check("isDefaultOrder: gleiche Reihenfolge", isDefaultOrder(["a", "b"], ["a", "b"]), true);
check("isDefaultOrder: nur entfernte/neue Filter", isDefaultOrder(["a", "gone"], ["a", "b"]), true);
check("isDefaultOrder: geaendert", isDefaultOrder(["b", "a"], ["a", "b"]), false);

// --- Gespeicherter Wert ----------------------------------------------------------------------------------------
check("serialize/parse", parseStoredOrder(serializeOrder(["b", "a"])), ["b", "a"]);
check("serialize null (Standard)", parseStoredOrder(serializeOrder(null)), null);
check("parse: Unsinn", [parseStoredOrder("{"), parseStoredOrder(""), parseStoredOrder(null), parseStoredOrder('{"order":"x"}'),
  parseStoredOrder('{"order":[1,"a"]}')], [null, null, null, null, ["a"]]);
check("Schluessel je Entitaet und Ansicht", filterOrderSettingKey("opportunity", "{ABC}"), "quickFilterOrder:opportunity:abc");

// --- Speichern: CRM je Nutzer, Browser als Zwischenstand und Rueckfall ---------------------------------------
function fakeStorage(initial = {}) {
  const data = { ...initial };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
}

function fakeApi({ rows = [], fail = false } = {}) {
  const calls = [];
  let nextId = 1;
  return {
    calls, rows,
    retrieveMultipleRecords: async (entity, options) => {
      calls.push(["get", entity, options]);
      if (fail) throw new Error("Tabelle fehlt");
      const m = /_ownerid_value eq ([^ ]+) and cre56_name eq '([^']+)'/.exec(options);
      return { entities: rows.filter((r) => r.owner === m[1] && r.cre56_name === m[2]) };
    },
    createRecord: async (entity, data) => {
      calls.push(["create", entity, data]);
      if (fail) throw new Error("Tabelle fehlt");
      const id = `id-${nextId++}`;
      rows.push({ cre56_kanban_user_settingid: id, owner: "u1", ...data });
      return { id, entityType: entity };
    },
    updateRecord: async (entity, id, data) => {
      calls.push(["update", entity, id, data]);
      if (fail) throw new Error("Tabelle fehlt");
      Object.assign(rows.find((r) => r.cre56_kanban_user_settingid === id), data);
      return { id, entityType: entity };
    },
  };
}

const KEY = filterOrderSettingKey("opportunity", "view1");
const tick = () => new Promise((r) => setTimeout(r, 0));

async function run() {
  // Laden: CRM gewinnt gegen den Browser-Zwischenstand und aktualisiert ihn.
  {
    const storage = fakeStorage({ [`kanbanViewControl.${KEY}`]: serializeOrder(["a", "b"]) });
    const api = fakeApi({ rows: [{ cre56_kanban_user_settingid: "r1", owner: "u1", cre56_name: KEY, cre56_value: serializeOrder(["c", "a"]) }] });
    const store = new FilterOrderStore({ api, storage, userId: "{U1}", key: KEY });
    check("sofort: Browser-Zwischenstand", store.initial(), ["a", "b"]);
    check("danach: Stand aus dem CRM", await store.load(), ["c", "a"]);
    check("Browser-Zwischenstand aktualisiert", parseStoredOrder(storage.getItem(`kanbanViewControl.${KEY}`)), ["c", "a"]);
    check("Abfrage nur eigene Einstellung (Besitzer + Schluessel)", api.calls[0][2].includes("_ownerid_value eq u1 and cre56_name eq 'quickFilterOrder:opportunity:view1'"), true);
  }

  // Erstes Speichern legt an, weitere aendern denselben Datensatz.
  {
    const storage = fakeStorage();
    const api = fakeApi();
    const store = new FilterOrderStore({ api, storage, userId: "u1", key: KEY });
    check("leer: Standard", await store.load(), null);
    await store.save(["b", "a"]);
    await store.save(["a", "b", "c"]);
    check("ein Datensatz, zuletzt gespeicherte Reihenfolge", api.rows.map((r) => [r.cre56_name, parseStoredOrder(r.cre56_value)]),
      [[KEY, ["a", "b", "c"]]]);
    check("anlegen, dann aendern", api.calls.filter((c) => c[0] !== "get").map((c) => c[0]), ["create", "update"]);
    check("Browser haelt denselben Stand", parseStoredOrder(storage.getItem(`kanbanViewControl.${KEY}`)), ["a", "b", "c"]);
  }

  // Schnelles mehrfaches Speichern vor der Antwort des CRM: kein doppelter Datensatz, letzter Stand gewinnt.
  {
    const api = fakeApi();
    const store = new FilterOrderStore({ api, storage: fakeStorage(), userId: "u1", key: KEY });
    await store.load();
    const p1 = store.save(["x"]); const p2 = store.save(["y"]); const p3 = store.save(["z"]);
    await Promise.all([p1, p2, p3]);
    check("nur ein Datensatz trotz schneller Klicks", api.rows.length, 1);
    check("letzter Stand gespeichert", parseStoredOrder(api.rows[0].cre56_value), ["z"]);
  }

  // Zuruecksetzen speichert "Standard" (kein Loeschrecht noetig) und gilt danach auch nach Neuladen.
  {
    const storage = fakeStorage();
    const api = fakeApi();
    const store = new FilterOrderStore({ api, storage, userId: "u1", key: KEY });
    await store.load();
    await store.save(["b", "a"]);
    await store.save(null);
    check("zurueckgesetzt im CRM", parseStoredOrder(api.rows[0].cre56_value), null);
    const reloaded = new FilterOrderStore({ api, storage: fakeStorage(), userId: "u1", key: KEY });
    check("anderes Geraet nach Zuruecksetzen: Standard", await reloaded.load(), null);
  }

  // Zweiter Nutzer: eigene Reihenfolge, sieht die des anderen nicht.
  {
    const api = fakeApi({ rows: [{ cre56_kanban_user_settingid: "r1", owner: "u1", cre56_name: KEY, cre56_value: serializeOrder(["c"]) }] });
    const other = new FilterOrderStore({ api, storage: fakeStorage(), userId: "u2", key: KEY });
    check("anderer Nutzer: Standard", await other.load(), null);
  }

  // CRM nicht verfuegbar (Tabelle fehlt, keine Rechte): Browser als Rueckfall, kein Fehler fuer den Nutzer.
  {
    const storage = fakeStorage({ [`kanbanViewControl.${KEY}`]: serializeOrder(["b"]) });
    const api = fakeApi({ fail: true });
    const store = new FilterOrderStore({ api, storage, userId: "u1", key: KEY });
    check("Laden faellt auf Browser zurueck", await store.load(), ["b"]);
    await store.save(["c", "b"]);
    check("Speichern im Browser trotzdem", parseStoredOrder(storage.getItem(`kanbanViewControl.${KEY}`)), ["c", "b"]);
    check("nach Fehler kein weiterer CRM-Versuch beim Speichern", api.calls.filter((c) => c[0] !== "get").length, 0);
  }

  // Ohne WebAPI/Nutzer (z. B. Test-Harness): nur Browser.
  {
    const storage = fakeStorage();
    const store = new FilterOrderStore({ api: null, storage, userId: null, key: KEY });
    check("ohne CRM: Standard", await store.load(), null);
    await store.save(["q"]);
    check("ohne CRM: Browser", parseStoredOrder(storage.getItem(`kanbanViewControl.${KEY}`)), ["q"]);
  }
  await tick();

  console.log(failed ? `\n${failed} Pruefung(en) fehlgeschlagen` : "\nalle Pruefungen ok");
  process.exit(failed ? 1 : 0);
}

run();

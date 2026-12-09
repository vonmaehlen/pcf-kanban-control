/**
 * Eigene Reihenfolge der Schnellfilter je Nutzer (PKC-5).
 *
 * - Die Reihenfolge ist eine Liste von Filter-Schluesseln (logische Feldnamen). Angewendet wird sie auf die
 *   konfigurierten Filter: gespeicherte zuerst, neue (noch nicht gespeicherte) am Ende in Konfigurations-
 *   reihenfolge, entfernte fallen still heraus. `inPopup` bleibt Sache der Konfiguration; die Reihenfolge gilt
 *   innerhalb der Leiste und innerhalb des Popups.
 * - Gespeichert wird im CRM in der Tabelle `cre56_kanban_user_setting` (Besitzer = Nutzer, Schluessel
 *   `cre56_name`, JSON in `cre56_value`), damit sie auf allen Geraeten gilt. Der Browser (localStorage) haelt
 *   denselben Stand als sofort verfuegbaren Zwischenstand und ist der Rueckfall, wenn die Tabelle fehlt oder
 *   der Nutzer keine Rechte hat. "Auf Standard zuruecksetzen" speichert `order: null` (kein Loeschrecht noetig).
 */

export const USER_SETTING_ENTITY = "cre56_kanban_user_setting";
const LOCAL_PREFIX = "kanbanViewControl.";

/** CRM-Schluessel je Entitaet und Ansicht, z. B. "quickFilterOrder:opportunity:<viewid>". */
export function filterOrderSettingKey(entity: string, viewId: string): string {
  return `quickFilterOrder:${entity}:${normalizeId(viewId)}`;
}

function normalizeId(id: string): string {
  return id.replace(/[{}]/g, "").toLowerCase();
}

/** Gespeicherte Reihenfolge, bereinigt um entfernte Filter, plus neue Filter am Ende. */
export function effectiveOrder(configKeys: string[], saved: string[] | null): string[] {
  if (!saved) return [...configKeys];
  const known = new Set(configKeys);
  const result: string[] = [];
  for (const k of saved) if (known.has(k) && !result.includes(k)) result.push(k);
  for (const k of configKeys) if (!result.includes(k)) result.push(k);
  return result;
}

/** Sortiert die konfigurierten Filter nach der gespeicherten Reihenfolge (Objekte bleiben dieselben). */
export function applyFilterOrder<T extends { key: string }>(items: T[], saved: string[] | null): T[] {
  if (!saved) return items;
  const byKey = new Map(items.map((i) => [i.key, i] as [string, T]));
  return effectiveOrder(items.map((i) => i.key), saved).map((k) => byKey.get(k) as T);
}

/** Verschiebt einen Schluessel um `delta` Plaetze (an den Raendern begrenzt); liefert eine neue Liste. */
export function moveFilterKey(order: string[], key: string, delta: number): string[] {
  const from = order.indexOf(key);
  if (from < 0) return [...order];
  const to = Math.max(0, Math.min(order.length - 1, from + delta));
  const result = [...order];
  result.splice(from, 1);
  result.splice(to, 0, key);
  return result;
}

/** true, wenn die gespeicherte Reihenfolge fuer die aktuellen Filter der Konfiguration entspricht. */
export function isDefaultOrder(saved: string[] | null, configKeys: string[]): boolean {
  const eff = effectiveOrder(configKeys, saved);
  return eff.every((k, i) => k === configKeys[i]);
}

export function serializeOrder(order: string[] | null): string {
  return JSON.stringify({ v: 1, order });
}

export function parseStoredOrder(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { order?: unknown } | null;
    const order = parsed && typeof parsed === "object" ? parsed.order : null;
    if (!Array.isArray(order)) return null;
    return order.filter((k): k is string => typeof k === "string");
  } catch {
    return null;
  }
}

/** Ausschnitt aus ComponentFramework.WebApi, den die Speicherung braucht. */
export interface UserSettingWebApi {
  retrieveMultipleRecords(entity: string, options?: string): Promise<{ entities: Record<string, unknown>[] }>;
  createRecord(entity: string, data: Record<string, unknown>): Promise<{ id: string }>;
  updateRecord(entity: string, id: string, data: Record<string, unknown>): Promise<unknown>;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface StoreOptions {
  api: UserSettingWebApi | null | undefined;
  storage: KeyValueStorage | null | undefined;
  userId: string | null | undefined;
  key: string;
}

/**
 * Laedt und speichert die Reihenfolge eines Nutzers fuer ein Board. Speichervorgaenge laufen nacheinander,
 * damit schnelle Klicks vor der ersten Antwort des CRM keinen zweiten Datensatz anlegen; der letzte gewinnt.
 */
export class FilterOrderStore {
  private readonly api: UserSettingWebApi | null;
  private readonly storage: KeyValueStorage | null;
  private readonly userId: string | null;
  private readonly key: string;
  private recordId: string | null = null;
  private crmAvailable: boolean;
  private chain: Promise<unknown> = Promise.resolve();

  constructor({ api, storage, userId, key }: StoreOptions) {
    this.api = api ?? null;
    this.storage = storage ?? null;
    this.userId = userId ? normalizeId(userId) : null;
    this.key = key;
    this.crmAvailable = !!(this.api && this.userId);
  }

  private get localKey(): string {
    return LOCAL_PREFIX + this.key;
  }

  /** Browser-Zwischenstand, sofort (vor der CRM-Antwort). */
  initial(): string[] | null {
    try {
      return parseStoredOrder(this.storage?.getItem(this.localKey));
    } catch {
      return null;
    }
  }

  private writeLocal(order: string[] | null): void {
    try {
      this.storage?.setItem(this.localKey, serializeOrder(order));
    } catch {
      // Speicher voll oder gesperrt: CRM bleibt massgeblich.
    }
  }

  /** Stand aus dem CRM (aktualisiert den Browser); ohne CRM der Browser-Stand. */
  load(): Promise<string[] | null> {
    const run = async (): Promise<string[] | null> => {
      if (!this.crmAvailable || !this.api) return this.initial();
      try {
        const filter = `_ownerid_value eq ${this.userId} and cre56_name eq '${this.key.replace(/'/g, "''")}'`;
        const res = await this.api.retrieveMultipleRecords(
          USER_SETTING_ENTITY,
          `?$select=cre56_kanban_user_settingid,cre56_value&$filter=${filter}&$orderby=modifiedon desc&$top=1`
        );
        const row = res.entities[0];
        if (!row) {
          this.recordId = null;
          return this.initial() === null ? null : this.migrateLocal();
        }
        this.recordId = String(row.cre56_kanban_user_settingid);
        const order = parseStoredOrder(row.cre56_value as string | null);
        this.writeLocal(order);
        return order;
      } catch {
        this.crmAvailable = false;
        return this.initial();
      }
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  /** Nur Browser-Stand, aber noch kein CRM-Datensatz: Browser-Stand ins CRM uebernehmen. */
  private migrateLocal(): string[] | null {
    const local = this.initial();
    if (local) void this.save(local);
    return local;
  }

  /** Speichert sofort im Browser und danach im CRM. `null` = Standard. */
  save(order: string[] | null): Promise<void> {
    this.writeLocal(order);
    const run = async (): Promise<void> => {
      if (!this.crmAvailable || !this.api) return;
      const data = { cre56_value: serializeOrder(order) };
      try {
        if (this.recordId) {
          await this.api.updateRecord(USER_SETTING_ENTITY, this.recordId, data);
        } else {
          const created = await this.api.createRecord(USER_SETTING_ENTITY, { cre56_name: this.key, ...data });
          this.recordId = normalizeId(String(created.id));
        }
      } catch {
        this.crmAvailable = false;
      }
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }
}

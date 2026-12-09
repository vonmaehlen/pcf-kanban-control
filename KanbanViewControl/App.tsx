import * as React from "react";
import { IInputs } from "./generated/ManifestTypes";
import { Board } from "./components";
import { useMemo, useState, useRef, useCallback, useEffect } from "react";
import { BoardContext, ConfigError, QuickFilterFieldConfig, SortFieldConfig, SortDirection, FilterPresetConfig } from "./context/board-context";
import { ColumnItem, ViewItem, ViewEntity } from "./interfaces";
import Loading from "./components/container/loading";
import toast, { Toaster } from "react-hot-toast";
import { useDataverse } from "./hooks/useDataverse";
import { useCardConfig } from "./hooks/useCardConfig";
import { CardConfigContext } from "./context/card-config-context";
import { CardActionsContext } from "./context/card-actions-context";
import { SelectionContext } from "./context/selection-context";
import { useSelection } from "./hooks/useSelection";
import { useNavigation } from "./hooks/useNavigation";
import { getColumnValue, isBooleanColumnDataType, isDateColumnDataType, isNumberColumnDataType, isOptionSetColumnDataType, toComparableDate, toComparableNumber, toOptionSetNumericIds, isDateInFilterRange, isNumberInFilterRange, isNumberFilterExpression, isOptionSetIdInNumberFilterRange, parseFieldDisplayNames } from "./lib/utils";
import { unappliedPresetFields, unappliedPresetFieldsMessage } from "./lib/preset-fields";
import { unlocatedColumn, OPTION_ID_SUFFIX, DATASET_LOAD_PAGE_SIZE, MAX_LOADED_RECORDS, toastOptions } from "./lib/constants";
import { resolveGlobalFunction } from "./lib/global-function";
import { CardWarningArgs, DEFAULT_CARD_WARNING_COLOR, toCardWarning, toWarningRawValue } from "./lib/card-warning";
import { resolveFormId } from "./lib/form-id";
import { openActivityDialog } from "./lib/activityDialog";
import { isDialogTable, shouldEditInDialog } from "./lib/activity-dialog-route";
import { cardValuesEqual } from "./lib/card-equality";
import { CardWarning } from "./context/card-actions-context";
import {
  parseBoardConfig,
  buildConfigFromLegacyParameters,
  CONFIG_PROPERTY_NAME,
  rawParam,
  getBoardConfig,
} from "./lib/board-config";
import { getLocaleFromLanguageId, getStrings } from "./lib/strings";
import { getClientUrl, loadWebResourceScript } from "./lib/load-validation-script";
import { applyFilterOrder, FilterOrderStore, filterOrderSettingKey } from "./lib/filter-order";
import { Spinner, SpinnerSize } from "@fluentui/react";
import { IDropdownOption } from "@fluentui/react/lib/Dropdown";
import { CardInfo, CardItem } from "./interfaces";

const QUICK_FILTER_ALL_KEY = "__all__";
const QUICK_FILTER_EMPTY_KEY = "__empty__";
const QUICK_FILTERS_STORAGE_PREFIX = "pcf-kanban-quickfilters";

/**
 * Filter presets: JSON configuration via component property "Filter presets" (filterPresets).
 * Format: Array of { id: string, label: string, filters: Record<fieldLogicalName, filterValue> }.
 * filterValue must match the values in the quick filter dropdowns.
 *
 * Placeholder for current user (e.g. for ownerid in "My Opportunities"):
 * Use "{{currentUser}}" in filters – replaced at runtime by the display name
 * of the signed-in user (Dataverse systemuser.fullname).
 *
 * Example for the property in the form editor:
 * [{"id":"open","label":"Open","filters":{"statuscode":"1"}},{"id":"my-opportunities","label":"My Opportunities","filters":{"ownerid":"{{currentUser}}"}}]
 */

/** Placeholder in filter presets: replaced by the current user's display name (e.g. for ownerid). */
const FILTER_PRESET_PLACEHOLDER_CURRENT_USER = "{{currentUser}}";

interface StoredQuickFilters {
  quickFilterValues: Record<string, string | string[] | null>;
  searchKeyword: string;
  sortByField: string | null;
  sortDirection: SortDirection;
  selectedFilterPresetId: string | null;
}

function loadStoredQuickFilters(storageKey: string): StoredQuickFilters | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const qfv = parsed.quickFilterValues;
    const presetId =
      parsed.selectedFilterPresetId !== undefined && parsed.selectedFilterPresetId !== null
        ? String(parsed.selectedFilterPresetId)
        : null;
    return {
      quickFilterValues:
        qfv && typeof qfv === "object" && qfv !== null && !Array.isArray(qfv)
          ? (qfv as Record<string, string | string[] | null>)
          : {},
      searchKeyword: typeof parsed.searchKeyword === "string" ? parsed.searchKeyword : "",
      sortByField:
        parsed.sortByField !== undefined && parsed.sortByField !== null
          ? String(parsed.sortByField)
          : null,
      sortDirection:
        parsed.sortDirection === "asc" || parsed.sortDirection === "desc"
          ? (parsed.sortDirection as SortDirection)
          : "asc",
      selectedFilterPresetId: presetId,
    };
  } catch {
    return null;
  }
}

function getQuickFilterComparableValue(fieldValue: unknown): string {
  if (fieldValue == null || fieldValue === "") return "";
  if (typeof fieldValue === "object" && fieldValue !== null && "value" in fieldValue) {
    const v = (fieldValue as CardInfo).value;
    if (v == null) return "";
    if (typeof v === "object" && v !== null && "name" in v) return String((v as { name?: string }).name ?? "");
    return String(v);
  }
  return String(fieldValue);
}

/** Sortier-Schlüssel pro Karte: leer = immer ans Ende (unabhängig von asc/desc). */
function getCardSortKey(card: Record<string, unknown>, sortByField: string): { comparable: number | string; empty: boolean } {
  // Rohwert nutzen, falls vorhanden (in filterRecords als `${field}Raw` für Zahl-/
  // Währungs- und Datumsfelder gesetzt) -> korrekte numerische bzw. chronologische
  // Sortierung statt eines formatierten Strings wie "1.234,56 €" oder "14.07.2026".
  const raw = card[`${sortByField}Raw`];
  if (typeof raw === "number" && !Number.isNaN(raw)) {
    return { comparable: raw, empty: false };
  }
  if (raw instanceof Date) {
    return { comparable: raw.getTime(), empty: false };
  }
  // Fallback: formatierter Textwert (String-Vergleich, numeric-aware in handleViewChange).
  const va = getQuickFilterComparableValue(card[sortByField]);
  const empty = va == null || String(va).trim() === "";
  return { comparable: va ?? "", empty };
}

interface DefaultSortConfig {
  field: string | null;
  direction: SortDirection;
}

function parseDefaultSort(raw: string | undefined): DefaultSortConfig {
  if (!raw?.trim()) return { field: null, direction: "asc" };
  try {
    const o = JSON.parse(raw.trim()) as { field?: string; direction?: string };
    const field =
      o?.field != null && typeof o.field === "string" && o.field.trim()
        ? o.field.trim()
        : null;
    const direction =
      o?.direction === "desc" || o?.direction === "asc" ? o.direction : "asc";
    return { field, direction };
  } catch {
    return { field: null, direction: "asc" };
  }
}

function parseQuickFilterFieldsRaw(
  raw: string | undefined,
  reportError: (property: string, message: string) => void,
  clearError: (property: string) => void,
  propertyName: string
): string[] {
  if (!raw?.trim()) return [];
  const trimmed = raw.trim();
  try {
    if (trimmed.startsWith("[")) {
      const arr = JSON.parse(trimmed) as unknown;
      clearError(propertyName);
      return Array.isArray(arr) ? arr.map((s) => String(s).trim()).filter(Boolean) : [];
    }
    return trimmed.split(",").map((s) => s.trim()).filter(Boolean);
  } catch (e) {
    if (trimmed.startsWith("[")) {
      reportError(propertyName, e instanceof Error ? e.message : String(e));
    }
    return trimmed.split(",").map((s) => s.trim()).filter(Boolean);
  }
}

/**
 * Liefert eine referenzstabile Funktion, die immer die zuletzt gerenderte Implementierung
 * aufruft. Damit haengen Karten-Callbacks nicht an der Identitaet des PCF-Context-Objekts
 * (die Plattform kann bei jedem updateView ein neues Objekt uebergeben, z. B. bei
 * Container-Resize). Ohne das rendert jede Karte bei jedem updateView neu.
 */
function useStableCallback<T extends (...args: never[]) => unknown>(fn: T): T {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback(((...args: Parameters<T>) => ref.current(...args)) as T, []);
}

interface IProps {
  context: ComponentFramework.Context<IInputs>;
  notificationPosition:
    | "top-center"
    | "top-left"
    | "top-right"
    | "bottom-center"
    | "bottom-left"
    | "bottom-right";
}

const App = ({ context, notificationPosition }: IProps) => {
  // Local-Storage-Scope: gespeicherte Quick-Filter je Entitaet UND View trennen, damit
  // verschiedene Board-Instanzen unterschiedlicher Entitaeten ihre Filter nicht teilen.
  const viewId = (context.parameters?.dataset as { getViewId?: () => string })?.getViewId?.() ?? "";
  const storageEntityType = (context.parameters?.dataset as { getTargetEntityType?: () => string })?.getTargetEntityType?.() ?? "";
  const quickFiltersStorageKey =
    viewId ? `${QUICK_FILTERS_STORAGE_PREFIX}-${storageEntityType}-${viewId}` : null;

  // Fuer Werte, die schon vor der Definition des Fehler-Reporters gebraucht werden
  // (Initialisierung von Sortierung/Filtern). Parsen ist modulweit gecacht.
  const configBoardEarly = getBoardConfig(context);

  // Deep-Link-Filter: generischer Filter aus der URL serverseitig auf das Board anwenden.
  // Format:  ?filter=<attr>=<value>[;<attr>=<value>...]   (mehrere Bedingungen werden UND-verknuepft)
  // Beispiele:  &filter=campaignid=<guid>  |  &filter=ownerid=<guid>  |  &filter=campaignid=<g>;ownerid=<u>
  // Legacy:  &campaign=<guid> wird weiterhin als campaignid interpretiert.
  // Kein Entity-Zwang: funktioniert fuer jede Ziel-Entitaet (Opportunity, Lead, ...).
  const deepLinkFilterAppliedRef = useRef(false);
  useEffect(() => {
    if (deepLinkFilterAppliedRef.current) return;
    try {
      const href = typeof window !== "undefined" ? (window.location.href || "") : "";
      const conditions: { attributeName: string; conditionOperator: number; value: string }[] = [];
      const fm = href.match(/[?&#]filter=([^&#]+)/);
      if (fm) {
        const raw = decodeURIComponent(fm[1]);
        for (const part of raw.split(";")) {
          const eq = part.indexOf("=");
          if (eq <= 0) continue;
          const attr = part.slice(0, eq).trim().toLowerCase();
          const value = part.slice(eq + 1).trim().replace(/[{}]/g, "");
          if (attr && value) conditions.push({ attributeName: attr, conditionOperator: 0, value });
        }
      }
      const cm = href.match(/[?&#]campaign=(\{?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\}?)/);
      if (cm && !conditions.some((c) => c.attributeName === "campaignid")) {
        conditions.push({ attributeName: "campaignid", conditionOperator: 0, value: cm[1].replace(/[{}]/g, "") });
      }
      if (!conditions.length) return;
      const ds = context.parameters.dataset as typeof context.parameters.dataset & {
        filtering?: { setFilter?: (f: unknown) => void };
      };
      if (!ds.filtering?.setFilter) return;
      deepLinkFilterAppliedRef.current = true;
      ds.filtering.setFilter({ conditions, filterOperator: 0 });
      context.parameters.dataset.refresh();
    } catch {
      /* Deep-Link-Filter optional */
    }
  }, []);

  const [isLoading, setIsLoading] = useState(true);
  const [activeView, setActiveView] = useState<ViewItem | undefined>();
  const [columns, setColumns] = useState<ColumnItem[]>([]);
  const [views, setViews] = useState<ViewItem[]>([]);
  const [selectedEntity, setSelectedEntity] = useState<string | undefined>();
  const [activeViewEntity, setActiveViewEntity] = useState<ViewEntity | undefined>();
  const [isOpeningEntity, setIsOpeningEntity] = useState(false);
  const [configErrors, setConfigErrors] = useState<ConfigError[]>([]);
  const [configErrorsDismissed, setConfigErrorsDismissed] = useState(false);
  const [quickFilterValues, setQuickFilterValuesState] = useState<Record<string, string | string[] | null>>(
    () =>
      quickFiltersStorageKey
        ? (loadStoredQuickFilters(quickFiltersStorageKey)?.quickFilterValues ?? {})
        : {}
  );
  const [searchKeyword, setSearchKeyword] = useState(() =>
    quickFiltersStorageKey
      ? (loadStoredQuickFilters(quickFiltersStorageKey)?.searchKeyword ?? "")
      : ""
  );
  const configDefaultSort = configBoardEarly?.filters?.sort?.default;
  const defaultSortConfig = useMemo(
    () =>
      configDefaultSort?.field
        ? {
            field: configDefaultSort.field,
            direction: (configDefaultSort.direction === "desc" ? "desc" : "asc") as SortDirection,
          }
        : parseDefaultSort(
            (context.parameters as { defaultSort?: { raw?: string } }).defaultSort?.raw
          ),
    [configDefaultSort, (context.parameters as { defaultSort?: { raw?: string } }).defaultSort?.raw]
  );

  const sortFieldsParamForInit = (context.parameters as { sortFields?: { raw?: string } })
    .sortFields?.raw;
  const configSortFields = configBoardEarly?.filters?.sort?.fields;
  const defaultSortFieldValid = useMemo(() => {
    if (!defaultSortConfig.field) return null;
    if (configSortFields) {
      return configSortFields.includes(defaultSortConfig.field) ? defaultSortConfig.field : null;
    }
    const list = parseQuickFilterFieldsRaw(
      sortFieldsParamForInit,
      () => {},
      () => {},
      "sortFields"
    );
    return list.includes(defaultSortConfig.field!) ? defaultSortConfig.field : null;
  }, [defaultSortConfig.field, configSortFields, sortFieldsParamForInit]);

  const [sortByField, setSortByField] = useState<string | null>(() => {
    const stored = quickFiltersStorageKey
      ? loadStoredQuickFilters(quickFiltersStorageKey)
      : null;
    if (stored?.sortByField != null) return stored.sortByField;
    return defaultSortFieldValid;
  });
  const [sortDirection, setSortDirection] = useState<SortDirection>(() => {
    const stored = quickFiltersStorageKey
      ? loadStoredQuickFilters(quickFiltersStorageKey)
      : null;
    if (stored?.sortByField != null) return stored.sortDirection;
    return defaultSortFieldValid ? defaultSortConfig.direction : "asc";
  });
  const [selectedFilterPresetId, setSelectedFilterPresetId] = useState<string | null>(() =>
    quickFiltersStorageKey
      ? (loadStoredQuickFilters(quickFiltersStorageKey)?.selectedFilterPresetId ?? null)
      : null
  );
  const [currentUserDisplayName, setCurrentUserDisplayName] = useState<string | null>(null);
  const reportedConfigErrorsRef = useRef<Set<string>>(new Set());
  const prevViewIdRef = useRef<string | null>(null);
  const draggingRef = useRef(false);
  const openingRef = useRef(false);
  // Ob beim ersten Laden bereits ein gespeicherter Filterzustand existierte. Nur wenn NICHT,
  // wird ein als default markiertes Filter-Preset automatisch angewendet (Standardfilter).
  const hadStoredFilterStateRef = useRef<boolean>(
    quickFiltersStorageKey ? loadStoredQuickFilters(quickFiltersStorageKey) !== null : false
  );
  const appliedDefaultPresetRef = useRef(false);

  const cardMoveValidationFunctionName = useMemo(() => {
    const raw =
      configBoardEarly?.board?.cardMoveValidation?.function ??
      (context.parameters as { cardMoveValidationFunction?: { raw?: string } }).cardMoveValidationFunction?.raw;
    if (typeof raw !== "string") return undefined;
    const trimmed = raw.trim();
    return trimmed || undefined;
  }, [(context.parameters as { cardMoveValidationFunction?: { raw?: string } }).cardMoveValidationFunction?.raw]);

  const cardMoveValidationScriptName = useMemo(() => {
    const raw =
      configBoardEarly?.board?.cardMoveValidation?.script ??
      (context.parameters as { cardMoveValidationScript?: { raw?: string } }).cardMoveValidationScript?.raw;
    if (typeof raw !== "string") return undefined;
    const trimmed = raw.trim();
    return trimmed || undefined;
  }, [(context.parameters as { cardMoveValidationScript?: { raw?: string } }).cardMoveValidationScript?.raw]);

  const [validationScriptLoaded, setValidationScriptLoaded] = useState(false);

  useEffect(() => {
    if (!cardMoveValidationScriptName) return;
    const clientUrl = getClientUrl(context);
    if (!clientUrl) return;
    loadWebResourceScript(clientUrl, cardMoveValidationScriptName)
      .then(() => setValidationScriptLoaded(true))
      .catch(() => {
        // Script load failure: validation will show "function not available" when user tries to move
      });
  }, [context, cardMoveValidationScriptName]);

  // Kartenwarnung (card.warning.function): Die Funktion stammt meist aus derselben Web
  // Resource wie die Move-Validierung. Der Resolver wechselt, sobald das Skript geladen
  // ist, damit die Karten ihre Warnung neu berechnen.
  const cardWarningFunctionName = configBoardEarly?.card?.warning?.function;
  const cardWarningDefaultColor = configBoardEarly?.card?.warning?.color ?? DEFAULT_CARD_WARNING_COLOR;
  const cardWarningEntityName = context.parameters.dataset.getTargetEntityType();
  const getCardWarning = useMemo(() => {
    if (!cardWarningFunctionName) return undefined;
    const entityName = cardWarningEntityName;
    return (item: CardItem, columnTitle: string | null): CardWarning | undefined => {
      const resolved = resolveGlobalFunction<CardWarningArgs, unknown>(cardWarningFunctionName);
      if (!resolved) return undefined;
      try {
        const args: CardWarningArgs = {
          recordId: String(item.id),
          entityName,
          columnId: item.column ?? null,
          columnTitle,
          values: (item.__values as unknown as Record<string, unknown>) ?? {},
        };
        const result = resolved.owner != null ? resolved.fn.call(resolved.owner, args) : resolved.fn(args);
        return toCardWarning(result, cardWarningDefaultColor);
      } catch (e) {
        console.error("card.warning.function failed", e);
        return undefined;
      }
    };
  }, [cardWarningFunctionName, cardWarningDefaultColor, validationScriptLoaded, cardWarningEntityName]);

  const reportConfigError = useCallback((property: string, message: string) => {
    const key = `${property}\n${message}`;
    if (reportedConfigErrorsRef.current.has(key)) return;
    reportedConfigErrorsRef.current.add(key);
    setConfigErrors((prev) => [...prev.filter((e) => e.property !== property), { property, message }]);
  }, []);

  const clearConfigError = useCallback((property: string) => {
    setConfigErrors((prev) => prev.filter((e) => e.property !== property));
    for (const key of reportedConfigErrorsRef.current) {
      if (key.startsWith(`${property}\n`)) reportedConfigErrorsRef.current.delete(key);
    }
  }, []);

  const locale = getLocaleFromLanguageId(
    (context as { userSettings?: { languageId?: number } }).userSettings?.languageId
  );
  const strings = getStrings(locale);
  const { getOptionSets, getBusinessProcessFlows } = useDataverse(context, reportConfigError, clearConfigError);
  // Konsolidierte Konfiguration (Property "config"). Wird pro Einstellung den alten
  // Properties vorgezogen; Parse-Fehler landen im Konfigurationsfehler-Banner.
  const configParamRaw = rawParam(context, CONFIG_PROPERTY_NAME);
  const boardConfig = useMemo(
    () => parseBoardConfig(configParamRaw, reportConfigError, clearConfigError),
    [configParamRaw, reportConfigError, clearConfigError]
  );

  // Migrationshilfe: aequivalentes Config-JSON aus den aktuell gesetzten alten Properties.
  // In der Browser-Konsole per copy(window.kanbanViewControlConfigExport) abholbar.
  useEffect(() => {
    try {
      (window as unknown as Record<string, unknown>).kanbanViewControlConfigExport =
        buildConfigFromLegacyParameters(context);
    } catch {
      // Migrationshilfe darf das Board nie stoeren
    }
  }, [context]);

  const cardConfig = useCardConfig(context, locale, reportConfigError, clearConfigError, boardConfig);
  const { openForm, openEntityInNewTab: openEntityInNewTabRaw, openCreateActivityForm, openSharePointFolderInNewTab } = useNavigation(context);
  const { dataset } = context.parameters;
  const showOpenInNewTabButton =
    boardConfig?.card?.showOpenInNewTab ??
    (context.parameters as { showOpenInNewTabButton?: { raw?: boolean } }).showOpenInNewTabButton?.raw === true;
  const showCreateActivityButton =
    boardConfig?.card?.showCreateActivity ??
    (context.parameters as { showCreateActivityButton?: { raw?: boolean } }).showCreateActivityButton?.raw === true;
  const createActivityEntityTypeRaw =
    boardConfig?.card?.createActivityEntityType ??
    (context.parameters as { createActivityEntityType?: { raw?: string } }).createActivityEntityType?.raw?.trim();
  const createActivityEntityType = createActivityEntityTypeRaw !== undefined && createActivityEntityTypeRaw !== "" ? createActivityEntityTypeRaw : "task";
  const showSharePointFolderButton =
    boardConfig?.card?.showSharePointFolder ??
    (context.parameters as { showSharePointFolderButton?: { raw?: boolean } }).showSharePointFolderButton?.raw === true;

  // Key for refresh: derived from current records on each render so that
  // after dataset.refresh() the display updates (even when PCF returns the same reference).
  const datasetRecordsKey =
    `${Object.keys(dataset.records).length}-${Object.keys(dataset.records).sort().slice(0, 100).join(",")}`;

  const quickFilterFieldsParam = (context.parameters as { quickFilterFields?: { raw?: string } }).quickFilterFields?.raw;
  const configQuickFilters = boardConfig?.filters?.quickFilters;
  const quickFilterFieldsParsed = useMemo(
    () =>
      configQuickFilters
        ? configQuickFilters.map((q) => q.field)
        : parseQuickFilterFieldsRaw(quickFilterFieldsParam, reportConfigError, clearConfigError, "quickFilterFields"),
    [configQuickFilters, quickFilterFieldsParam, reportConfigError, clearConfigError]
  );

  const quickFilterFieldsInPopupParam = (context.parameters as { quickFilterFieldsInPopup?: { raw?: string } }).quickFilterFieldsInPopup?.raw;
  const quickFilterFieldsInPopupSet = useMemo((): Set<string> => {
    if (configQuickFilters) {
      return new Set(configQuickFilters.filter((q) => q.inPopup).map((q) => q.field));
    }
    const list = parseQuickFilterFieldsRaw(
      quickFilterFieldsInPopupParam,
      reportConfigError,
      clearConfigError,
      "quickFilterFieldsInPopup"
    );
    return new Set(list);
  }, [configQuickFilters, quickFilterFieldsInPopupParam, reportConfigError, clearConfigError]);

  const sortFieldsParam = (context.parameters as { sortFields?: { raw?: string } }).sortFields?.raw;
  const sortFieldsParsed = useMemo(
    () =>
      boardConfig?.filters?.sort?.fields ??
      parseQuickFilterFieldsRaw(sortFieldsParam, reportConfigError, clearConfigError, "sortFields"),
    [boardConfig, sortFieldsParam, reportConfigError, clearConfigError]
  );

  // Filter presets JSON config: from component property "Filter presets" (filterPresets).
  // Must be set to a static value (JSON array) in the view/form configuration of the component.
  const params = context.parameters as unknown as Record<string, { raw?: string } | undefined>;
  const filterPresetsParamRaw =
    params.filterPresets?.raw ?? params["filterPresets"]?.raw;
  const configPresets = boardConfig?.filters?.presets;
  const filterPresetsParam = configPresets
    ? JSON.stringify(configPresets)
    : typeof filterPresetsParamRaw === "string"
      ? filterPresetsParamRaw.trim()
      : "";
  const filterPresetsConfig = useMemo((): FilterPresetConfig[] => {
    if (!filterPresetsParam) return [];
    try {
      const arr = JSON.parse(filterPresetsParam) as unknown;
      if (!Array.isArray(arr)) return [];
      clearConfigError("filterPresets");
      return arr
        .filter((e): e is FilterPresetConfig => {
          if (!e || typeof e !== "object") return false;
          const id = (e as Record<string, unknown>).id;
          const label = (e as Record<string, unknown>).label;
          const filters = (e as Record<string, unknown>).filters;
          if (typeof id !== "string" || !String(id).trim()) return false;
          if (typeof label !== "string") return false;
          if (filters == null || typeof filters !== "object" || Array.isArray(filters)) return false;
          return true;
        })
        .map((e) => ({
          id: String(e.id).trim(),
          label: String(e.label),
          ...((e as { default?: unknown }).default === true ? { default: true as const } : {}),
          filters: typeof e.filters === "object" && e.filters !== null && !Array.isArray(e.filters)
            ? Object.fromEntries(
                Object.entries(e.filters).map(([k, v]) => {
                  if (Array.isArray(v)) {
                    return [k, (v as unknown[]).map((x) => (x != null ? String(x) : ""))];
                  }
                  if (v != null && typeof v === "object" && "start" in v && "end" in v) {
                    const start = String((v as { start: unknown }).start).trim();
                    const end = String((v as { end: unknown }).end).trim();
                    return [k, start && end ? `custom:${start}|${end}` : ""];
                  }
                  if (v != null) return [k, String(v)];
                  return [k, ""];
                })
              )
            : {},
        }));
    } catch (e) {
      reportConfigError("filterPresets", e instanceof Error ? e.message : String(e));
      return [];
    }
  }, [filterPresetsParam, reportConfigError, clearConfigError]);

  const fieldDisplayNamesOnCardMap = useMemo(
    () => parseFieldDisplayNames(
      (context.parameters as { fieldDisplayNamesOnCard?: { raw?: string } }).fieldDisplayNamesOnCard?.raw,
      locale,
      reportConfigError,
      clearConfigError,
    ),
    [(context.parameters as { fieldDisplayNamesOnCard?: { raw?: string } }).fieldDisplayNamesOnCard?.raw, locale, reportConfigError, clearConfigError]
  );

  const quickFilterFieldsConfig = useMemo((): QuickFilterFieldConfig[] => {
    if (!dataset?.columns) return [];
    const colWithType = dataset.columns as { name: string; displayName?: string; dataType?: string | number }[];
    const records = dataset.records;
    const firstRecord = records && Object.keys(records).length > 0
      ? records[Object.keys(records)[0]]
      : undefined;
    const result = quickFilterFieldsParsed
      .map((name): QuickFilterFieldConfig | null => {
        const col = colWithType.find((c) => c.name === name);
        if (!col) return null;
        // "Label ausblenden" wirkt ausschliesslich auf der Karte: ein leerer Anzeigename
        // (bzw. hideLabelForFieldsOnCard) darf die Beschriftung des Quick-Filters nicht
        // loeschen, sonst steht ein unbenanntes Dropdown in der Filterleiste. Nicht-leere
        // Umbenennungen aus fieldDisplayNamesOnCard gelten weiterhin auch hier.
        const displayNameOverride = fieldDisplayNamesOnCardMap.get(col.name);
        const displayName =
          displayNameOverride != null && displayNameOverride.trim() !== ""
            ? displayNameOverride
            : (col.displayName ?? col.name);
        let isDateField = isDateColumnDataType(col.dataType);
        if (!isDateField && firstRecord) {
          try {
            const raw = firstRecord.getValue(col.name);
            isDateField = raw instanceof Date || (typeof raw === "number" && raw > 1000000000000);
          } catch {
            // ignore
          }
        }
        // OptionSet/Choice: erkennen wir ueber den dataType, damit die Wertelisten-UI
        // erhalten bleibt (Rohwert von getValue ist eine Zahl und wuerde die
        // Zahlenfeld-Heuristik unten sonst faelschlich ausloesen).
        const isOptionSetField = isOptionSetColumnDataType(col.dataType);
        let isNumberField = isNumberColumnDataType(col.dataType);
        if (!isNumberField && !isOptionSetField && firstRecord) {
          try {
            const raw = firstRecord.getValue(col.name);
            isNumberField = typeof raw === "number" && !Number.isNaN(raw) && raw < 1000000000000;
          } catch {
            // ignore
          }
        }
        const dataTypeStr = typeof col.dataType === "string" ? col.dataType : undefined;
        const isMultiselect = !isBooleanColumnDataType(dataTypeStr);
        const inPopup = quickFilterFieldsInPopupSet.has(col.name);
        return {
          key: col.name,
          text: displayName,
          isMultiselect,
          ...(inPopup ? { inPopup: true as const } : {}),
          ...(isDateField ? { isDateField: true as const } : {}),
          ...(isNumberField ? { isNumberField: true as const } : {}),
          ...(isOptionSetField ? { isOptionSetField: true as const } : {}),
        };
      })
      .filter((c): c is QuickFilterFieldConfig => c !== null);
    return result;
  }, [dataset?.columns, dataset?.records, quickFilterFieldsParsed, fieldDisplayNamesOnCardMap, quickFilterFieldsInPopupSet]);

  const sortFieldsConfig = useMemo((): SortFieldConfig[] => {
    if (!dataset?.columns) return [];
    return sortFieldsParsed
      .map((name) => {
        const col = dataset.columns.find((c) => c.name === name);
        if (!col) return null;
        // Wie beim Quick-Filter: leerer Anzeigename gilt nur fuer die Karte, damit im
        // Sortier-Dropdown kein namenloser Eintrag entsteht.
        const displayNameOverride = fieldDisplayNamesOnCardMap.get(col.name);
        const displayName =
          displayNameOverride != null && displayNameOverride.trim() !== ""
            ? displayNameOverride
            : (col.displayName ?? col.name);
        return { key: col.name, text: displayName };
      })
      .filter((c): c is SortFieldConfig => c !== null);
  }, [dataset?.columns, sortFieldsParsed, fieldDisplayNamesOnCardMap]);

  const setQuickFilterValue = useCallback((field: string, value: string | string[] | null) => {
    setSelectedFilterPresetId(null);
    const normalized =
      value === QUICK_FILTER_ALL_KEY
        ? null
        : Array.isArray(value) && value.length === 0
          ? null
          : value;
    setQuickFilterValuesState((prev) => ({ ...prev, [field]: normalized }));
  }, []);

  const applyFilterPreset = useCallback(
    (presetId: string | null) => {
      setSelectedFilterPresetId(presetId);
      if (!presetId) {
        // When no preset: clear all quick filters
        setQuickFilterValuesState(() => {
          const next: Record<string, string | string[] | null> = {};
          for (const cfg of quickFilterFieldsConfig) {
            next[cfg.key] = null;
          }
          return next;
        });
        return;
      }
      const preset = filterPresetsConfig.find((p) => p.id === presetId);
      if (preset) {
        setQuickFilterValuesState(() => {
          const next: Record<string, string | string[] | null> = {};
          for (const cfg of quickFilterFieldsConfig) {
            const logicalName = cfg.key.includes(".") ? cfg.key.slice(cfg.key.lastIndexOf(".") + 1) : cfg.key;
            const raw = preset.filters[cfg.key] ?? preset.filters[logicalName];
            if (raw === undefined) {
              next[cfg.key] = null;
            } else if (cfg.isDateField) {
              const val = Array.isArray(raw) ? raw[0] : raw;
              next[cfg.key] = val != null && String(val).trim() !== "" ? String(val).trim() : null;
            } else if (cfg.isNumberField) {
              const val = Array.isArray(raw) ? raw[0] : raw;
              next[cfg.key] = val != null && String(val).trim() !== "" ? String(val).trim() : null;
            } else {
              const arr = Array.isArray(raw) ? raw : [raw];
              const withPlaceholder = arr.map((v) =>
                v === FILTER_PRESET_PLACEHOLDER_CURRENT_USER ? (currentUserDisplayName ?? "") : String(v)
              );
              if (cfg.isMultiselect) {
                next[cfg.key] = withPlaceholder.filter(Boolean).length ? withPlaceholder.filter(Boolean) : null;
              } else {
                next[cfg.key] = withPlaceholder[0] ?? null;
              }
            }
          }
          return next;
        });
      }
    },
    [filterPresetsConfig, quickFilterFieldsConfig, currentUserDisplayName]
  );

  // Preset-Felder ohne Quick Filter wuerden stillschweigend ignoriert: im Banner melden.
  // Erst pruefen, wenn das Dataset Spalten hat, sonst ist die Quick-Filter-Liste noch leer.
  useEffect(() => {
    if (!dataset?.columns?.length) return;
    const message = unappliedPresetFieldsMessage(
      unappliedPresetFields(filterPresetsConfig, quickFilterFieldsConfig.map((c) => c.key))
    );
    if (message) reportConfigError("filters.presets", message);
    else clearConfigError("filters.presets");
  }, [dataset?.columns, filterPresetsConfig, quickFilterFieldsConfig, reportConfigError, clearConfigError]);

  // Standardfilter: Ein mit "default": true markiertes Preset wird beim ersten Laden
  // automatisch angewendet, sofern noch kein gespeicherter Filterzustand existierte.
  // Danach hat der gespeicherte Zustand des Nutzers Vorrang. Der {{currentUser}}-Platzhalter
  // wird ggf. vom bestehenden Re-Apply-Effekt ergänzt, sobald der Nutzername geladen ist.
  useEffect(() => {
    if (hadStoredFilterStateRef.current || appliedDefaultPresetRef.current) return;
    const defaultPreset = filterPresetsConfig.find((p) => p.default);
    if (!defaultPreset) return;
    appliedDefaultPresetRef.current = true;
    applyFilterPreset(defaultPreset.id);
  }, [filterPresetsConfig, applyFilterPreset]);

  useEffect(() => {
    reportedConfigErrorsRef.current.clear();
  }, [
    context.parameters.filteredBusinessProcessFlows?.raw,
    context.parameters.businessProcessFlowStepOrder?.raw,
    (context.parameters as { hiddenFieldsOnCard?: { raw?: string } }).hiddenFieldsOnCard?.raw,
    (context.parameters as { htmlFieldsOnCard?: { raw?: string } }).htmlFieldsOnCard?.raw,
    (context.parameters as { allowedHtmlTagsOnCard?: { raw?: string } }).allowedHtmlTagsOnCard?.raw,
    (context.parameters as { allowedHtmlAttributesOnCard?: { raw?: string } }).allowedHtmlAttributesOnCard?.raw,
    (context.parameters as { booleanFieldHighlights?: { raw?: string } }).booleanFieldHighlights?.raw,
    (context.parameters as { fieldWidthsOnCard?: { raw?: string } }).fieldWidthsOnCard?.raw,
    (context.parameters as { showEmailAndPhoneAsLinks?: { raw?: boolean } }).showEmailAndPhoneAsLinks?.raw,
    (context.parameters as { ellipsisFieldsOnCard?: { raw?: string } }).ellipsisFieldsOnCard?.raw,
    (context.parameters as { lineBreakFieldsOnCard?: { raw?: string } }).lineBreakFieldsOnCard?.raw,
    (context.parameters as { fieldMaxHeightOnCard?: { raw?: string } }).fieldMaxHeightOnCard?.raw,
    (context.parameters as { fieldDisplayNamesOnCard?: { raw?: string } }).fieldDisplayNamesOnCard?.raw,
    (context.parameters as { quickFilterFields?: { raw?: string } }).quickFilterFields?.raw,
    (context.parameters as { sortFields?: { raw?: string } }).sortFields?.raw,
    filterPresetsParam,
  ]);

  // Load current user display name (for {{currentUser}} placeholder in filter presets)
  // Abhaengig von der User-ID (String), nicht vom Context-Objekt: sonst ginge bei jedem
  // updateView mit neuer Context-Identitaet ein systemuser-Request raus.
  const currentUserId = (context as { userSettings?: { userId?: string } }).userSettings?.userId;
  const hasWebApi = !!context.webAPI;
  useEffect(() => {
    const userId = currentUserId;
    if (!userId || !context.webAPI) return;
    context.webAPI
      .retrieveRecord("systemuser", userId, "?$select=fullname")
      .then((user: { fullname?: string }) => {
        const name = user?.fullname;
        setCurrentUserDisplayName(typeof name === "string" ? name : null);
      })
      .catch(() => setCurrentUserDisplayName(null));
  }, [currentUserId, hasWebApi]);

  // Eigene Reihenfolge der Schnellfilter je Nutzer (PKC-5): sofort aus dem Browser, danach aus dem CRM
  // (Tabelle cre56_kanban_user_setting). Aendert der Nutzer die Reihenfolge, bevor das CRM geantwortet hat,
  // gewinnt seine Aenderung (das Speichern laeuft im Store nach dem Laden).
  const filterOrderKey = viewId && storageEntityType ? filterOrderSettingKey(storageEntityType, viewId) : null;
  const filterOrderStore = useMemo(
    () =>
      filterOrderKey
        ? new FilterOrderStore({
            api: context.webAPI as unknown as ConstructorParameters<typeof FilterOrderStore>[0]["api"],
            storage: typeof window !== "undefined" ? window.localStorage : null,
            userId: currentUserId,
            key: filterOrderKey,
          })
        : null,
    [filterOrderKey, currentUserId, hasWebApi]
  );
  const [quickFilterOrder, setQuickFilterOrderState] = useState<string[] | null>(() => filterOrderStore?.initial() ?? null);
  const filterOrderChangedRef = useRef(false);
  useEffect(() => {
    if (!filterOrderStore) return;
    let alive = true;
    filterOrderChangedRef.current = false;
    setQuickFilterOrderState(filterOrderStore.initial());
    filterOrderStore.load().then((order) => {
      if (alive && !filterOrderChangedRef.current) setQuickFilterOrderState(order);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [filterOrderStore]);
  const setQuickFilterOrder = useCallback((order: string[] | null) => {
    filterOrderChangedRef.current = true;
    setQuickFilterOrderState(order);
    void filterOrderStore?.save(order);
  }, [filterOrderStore]);
  const orderedQuickFilterFieldsConfig = useMemo(
    () => applyFilterOrder(quickFilterFieldsConfig, quickFilterOrder),
    [quickFilterFieldsConfig, quickFilterOrder]
  );

  // Re-apply preset with {{currentUser}} once the user name is loaded
  useEffect(() => {
    if (!currentUserDisplayName || !selectedFilterPresetId) return;
    const preset = filterPresetsConfig.find((p) => p.id === selectedFilterPresetId);
    if (!preset) return;
    const hasPlaceholder = (v: string | string[]) =>
      v === FILTER_PRESET_PLACEHOLDER_CURRENT_USER ||
      (Array.isArray(v) && v.includes(FILTER_PRESET_PLACEHOLDER_CURRENT_USER));
    if (!Object.values(preset.filters).some(hasPlaceholder)) return;
    setQuickFilterValuesState((prev) => {
      const next = { ...prev };
      for (const cfg of quickFilterFieldsConfig) {
        const logicalName = cfg.key.includes(".") ? cfg.key.slice(cfg.key.lastIndexOf(".") + 1) : cfg.key;
        const val = preset.filters[cfg.key] ?? preset.filters[logicalName];
        if (val === FILTER_PRESET_PLACEHOLDER_CURRENT_USER) {
          next[cfg.key] = cfg.isMultiselect ? [currentUserDisplayName] : currentUserDisplayName;
        } else if (Array.isArray(val) && val.includes(FILTER_PRESET_PLACEHOLDER_CURRENT_USER)) {
          next[cfg.key] = val.map((v) => (v === FILTER_PRESET_PLACEHOLDER_CURRENT_USER ? currentUserDisplayName : v));
          if (!cfg.isMultiselect && next[cfg.key] && Array.isArray(next[cfg.key])) {
            next[cfg.key] = (next[cfg.key] as string[])[0] ?? null;
          }
        }
      }
      return next;
    });
  }, [currentUserDisplayName, selectedFilterPresetId, filterPresetsConfig, quickFilterFieldsConfig]);

  // On view change (different Dataverse view): load stored quick filters for this view
  useEffect(() => {
    if (!quickFiltersStorageKey) return;
    if (prevViewIdRef.current !== null && prevViewIdRef.current !== viewId) {
      const stored = loadStoredQuickFilters(quickFiltersStorageKey);
      if (stored) {
        setQuickFilterValuesState(stored.quickFilterValues);
        setSearchKeyword(stored.searchKeyword);
        setSortByField(stored.sortByField);
        setSortDirection(stored.sortDirection);
        setSelectedFilterPresetId(stored.selectedFilterPresetId);
      }
    }
    prevViewIdRef.current = viewId;
  }, [viewId, quickFiltersStorageKey]);

  // Persist quick filters to local storage on change (only for current view)
  useEffect(() => {
    if (!quickFiltersStorageKey) return;
    try {
      localStorage.setItem(
        quickFiltersStorageKey,
        JSON.stringify({
          quickFilterValues,
          searchKeyword,
          sortByField,
          sortDirection,
          selectedFilterPresetId,
        })
      );
    } catch {
      // Local storage full or not available
    }
  }, [quickFiltersStorageKey, quickFilterValues, searchKeyword, sortByField, sortDirection, selectedFilterPresetId]);

  // card.openForm.formIdByField: Formular nach Feldwert des Datensatzes. Gilt nur fuer
  // Datensaetze der View-Entitaet. Lookups auf dieselbe Entitaet nutzen den Wert des
  // referenzierten Datensatzes nur, wenn dieser auf dem Board liegt, sonst gilt `default`.
  // Lookups auf andere Entitaeten oeffnen unveraendert.
  const formIdByField = boardConfig?.card?.openForm?.formIdByField;
  const formIdForRecord = useCallback((entityName: string, id?: string): string | undefined => {
    if (!formIdByField || !id || entityName !== dataset.getTargetEntityType()) return undefined;
    let value: unknown = undefined;
    try {
      value = dataset.records[id]?.getValue(formIdByField.field);
    } catch {
      // Feld nicht in der View geladen -> nur "default" kann greifen
    }
    return resolveFormId(formIdByField, value);
  }, [formIdByField, dataset]);

  // Referenzstabil (useStableCallback): ruft immer die aktuelle Implementierung auf, aendert
  // aber nie die Identitaet -> CardActionsContext bleibt bei updateView stabil.
  const openEntityInNewTab = useStableCallback((entityName: string, id: string) => {
    openEntityInNewTabRaw(entityName, id, formIdForRecord(entityName, id));
  });

  const openFormWithLoading = useStableCallback(async (entityName: string, id?: string) => {
    if (openingRef.current) return;
    openingRef.current = true;
    setIsOpeningEntity(true);
    try {
      let handled = false;
      if (shouldEditInDialog(entityName, id) && isDialogTable(entityName)) {
        try {
          await openActivityDialog({ mode: "edit", entity: entityName, id });
          handled = true;
        } catch (e) {
          console.warn("[Kanban] Aktivitätsdialog nicht verfügbar, öffne CRM-Formular", e);
        }
      }
      if (handled) context.parameters.dataset.refresh();
      else await openForm(entityName, id, formIdForRecord(entityName, id));
    } finally {
      openingRef.current = false;
      setIsOpeningEntity(false);
    }
  });

  const filterRecords = useCallback(
    (activeView: ViewItem, quickFilterFieldsList: string[]) => {
      const columns = dataset.columns;
      // Vorab-Lookups (einmal pro Aufruf) statt find() pro Record -> vermeidet O(n^2):
      // - Stage pro Record-Id (nur bei BPF-Views)
      // - Spalte pro Feldname (für die Quick-Filter-Felder)
      const bpfStageById =
        activeView.type === "BPF" && activeView.records
          ? new Map(activeView.records.map((r) => [r.id, r.stageName]))
          : null;
      const columnByName = new Map(columns.map((c) => [c.name, c]));

      return Object.entries(dataset.records).map(([id, record]) => {
        // Mutierendes Zielobjekt statt {...acc}-Spread pro Spalte (vermeidet O(columns^2)).
        const cardData: Record<string, unknown> = { id };
        // Rohwerte aller Spalten fuer card.warning.function (Choice -> Option-ID(s),
        // Lookup -> GUID, leer -> null). Liegt unter "__values" und wird nie angezeigt.
        const rawValues: Record<string, unknown> = {};

        columns.forEach((col, index) => {
          if (col.name === activeView.key) {
            // Zuordnung über die numerische OptionSet-ID (sprachunabhängig), nicht über
            // das angezeigte Label. Damit ist die Spaltenzuordnung unabhängig davon, in
            // welcher Sprache die stringmap-Werte gepflegt/übersetzt sind.
            const rawValue = record.getValue(col.name);
            const targetColumn =
              activeView.columns !== undefined
                ? activeView.columns.find(
                    (column) => rawValue != null && String(column.id) === String(rawValue)
                  )
                : { id: null };
            cardData.column = targetColumn ? targetColumn.id : "unallocated";
          }

          if (activeView.type === "BPF") {
            cardData.column = bpfStageById?.get(id) ?? "";
          }

          // Numerische Option-ID(s) fuer Choice-/Boolean-Spalten immer mitfuehren: Basis fuer
          // sprachunabhaengige Vergleiche (numerische Quick-Filter, Kartenhintergrund). Auch
          // fuer Spalten ohne Anzeigenamen, die unten frueh aussteigen.
          const dataTypeOfCol = (col as { dataType?: string | number }).dataType;
          if (isOptionSetColumnDataType(dataTypeOfCol) || isBooleanColumnDataType(String(dataTypeOfCol ?? ""))) {
            const optionIds = toOptionSetNumericIds(record.getValue(col.name));
            if (optionIds.length === 1) {
              cardData[`${col.name}${OPTION_ID_SUFFIX}`] = optionIds[0];
            } else if (optionIds.length > 1) {
              cardData[`${col.name}${OPTION_ID_SUFFIX}`] = optionIds;
            }
            rawValues[col.name] =
              optionIds.length === 0 ? null : String(dataTypeOfCol).startsWith("MultiSelect") ? optionIds : optionIds[0];
          } else {
            rawValues[col.name] = toWarningRawValue(record.getValue(col.name));
          }

          const name = index === 0 ? "title" : col.name;
          const hasDisplayName = col.displayName != null && String(col.displayName).trim() !== "";

          if (!hasDisplayName) {
            return;
          }

          cardData[name] = getColumnValue(record, col);

          const rawColVal = record.getValue(col.name);
          const isDateValue =
            rawColVal instanceof Date ||
            (typeof rawColVal === "number" && rawColVal > 1000000000000);
          const isNumericValue =
            typeof rawColVal === "number" && !Number.isNaN(rawColVal) && rawColVal < 1000000000000;
          if (
            isDateValue ||
            isDateColumnDataType((col as { dataType?: string | number }).dataType)
          ) {
            if (rawColVal !== null && rawColVal !== undefined) {
              cardData[`${col.name}Raw`] = rawColVal;
            }
          }
          if (
            isNumericValue ||
            isNumberColumnDataType((col as { dataType?: string | number }).dataType)
          ) {
            if (rawColVal !== null && rawColVal !== undefined) {
              cardData[`${col.name}Raw`] = rawColVal;
            }
          }
        });

        for (const fieldName of quickFilterFieldsList) {
          const col = columnByName.get(fieldName);
          if (!col) continue;
          if (!(col.name in cardData)) {
            cardData[col.name] = getColumnValue(record, col);
          }
        }

        // Vorberechneter, bereits lowercased Suchtext: nur formatierte Werte, KEINE
        // Raw-Duplikate (Date/Zahl) und kein id/column. Vermeidet, dass die Suche pro
        // Eingabe den Text jeder Karte neu zusammenbaut, und verhindert Fehltreffer auf
        // Roh-Datumsstrings (z. B. "GMT", englische Monatsnamen).
        const searchParts: string[] = [];
        for (const key of Object.keys(cardData)) {
          if (key === "id" || key === "column" || key.endsWith("Raw")) continue;
          searchParts.push(getQuickFilterComparableValue(cardData[key]));
        }
        cardData.__search = searchParts.join(" ").toLowerCase();
        cardData.__values = rawValues;

        return cardData;
      });
    },
    [dataset.records, dataset.columns]
  );

  // Rohtransformation Record -> Karte, memoisiert: läuft NUR neu, wenn sich Daten
  // (filterRecords hängt an dataset.records/columns), View oder Quick-Filter-Felder
  // ändern. NICHT bei Filter-/Sortier-/Sucheingaben -> Karten-Objekte bleiben
  // referenzstabil (Voraussetzung für React.memo an den Karten).
  //
  // Nach einem dataset.refresh() (z. B. nach jedem Karten-Move) entstehen fuer ALLE Records
  // neue Karten-Objekte, obwohl sich meist nur einer geaendert hat. Karten mit identischem
  // Inhalt (Strukturvergleich) behalten daher ihr bisheriges Objekt -> React.memo an Card
  // greift und nur tatsaechlich geaenderte Karten rendern neu.
  const previousCardsRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  const transformedCards = useMemo<Record<string, unknown>[]>(() => {
    if (activeView === undefined || activeView.columns === undefined) return [];
    const fresh = filterRecords(activeView, quickFilterFieldsParsed);
    const previous = previousCardsRef.current;
    const next = new Map<string, Record<string, unknown>>();
    const result = fresh.map((card) => {
      const id = String(card.id);
      const prev = previous.get(id);
      const reused = prev !== undefined && cardValuesEqual(prev, card) ? prev : card;
      next.set(id, reused);
      return reused;
    });
    previousCardsRef.current = next;
    return result;
  }, [filterRecords, activeView, quickFilterFieldsParsed, datasetRecordsKey]);

  // Dropdown-Wertelisten der Quick-Filter: haengen NUR von den transformierten Karten und
  // der Filter-Konfiguration ab, nicht von Auswahl/Suche/Sortierung. Daher memoisiert (kein
  // setState in handleViewChange) -> keine unnoetige Neuberechnung + kein zusaetzlicher
  // Board-Re-Render/Reflow bei jeder Filter-/Sort-/Sucheingabe.
  const quickFilterOptions = useMemo<Record<string, IDropdownOption[]>>(() => {
    const optionsByField: Record<string, IDropdownOption[]> = {};
    for (const cfg of quickFilterFieldsConfig) {
      if (cfg.isDateField || cfg.isNumberField) continue;
      const values = new Set<string>();
      let hasEmpty = false;
      for (const card of transformedCards) {
        const v = getQuickFilterComparableValue(card[cfg.key]);
        if (v === "") hasEmpty = true;
        else values.add(v);
      }
      const valueOptions = Array.from(values)
        .sort((a, b) => a.localeCompare(b))
        .map((val) => ({ key: val, text: val }));
      optionsByField[cfg.key] = [
        { key: QUICK_FILTER_ALL_KEY, text: strings.quickFilterAll },
        ...(hasEmpty ? [{ key: QUICK_FILTER_EMPTY_KEY, text: strings.quickFilterEmpty }] : []),
        ...valueOptions,
      ];
    }
    return optionsByField;
  }, [transformedCards, quickFilterFieldsConfig, strings]);

  // Label je numerischer OptionSet-ID, aus den geladenen Karten abgeleitet (z. B.
  // { statecode: { "0": "Open", "1": "Closed" } }). Damit kann die Werteliste einen
  // numerischen Filterwert wie "eq:0" als betroffenen Eintrag ("Open") markieren statt
  // ihn als "= 0" anzuzeigen. Haengt wie quickFilterOptions nur an Karten + Konfiguration.
  const quickFilterOptionLabelsById = useMemo<Record<string, Record<string, string>>>(() => {
    const result: Record<string, Record<string, string>> = {};
    for (const cfg of quickFilterFieldsConfig) {
      if (!cfg.isOptionSetField) continue;
      const byId: Record<string, string> = {};
      for (const card of transformedCards) {
        const id = card[`${cfg.key}${OPTION_ID_SUFFIX}`];
        // Nur Einzelauswahl: bei Multiselect ist der Kartenwert ein kombiniertes Label
        // und liesse sich keiner einzelnen ID zuordnen.
        if (typeof id !== "number") continue;
        const idKey = String(id);
        if (byId[idKey] !== undefined) continue;
        const label = getQuickFilterComparableValue(card[cfg.key]);
        if (label === "") continue;
        byId[idKey] = label;
      }
      result[cfg.key] = byId;
    }
    return result;
  }, [transformedCards, quickFilterFieldsConfig]);

  // Prüft, ob eine Karte die Quick-Filter erfüllt. `exceptKey` blendet EIN Feld aus –
  // für die facettierten Counts dieses Feldes, damit dessen eigene Auswahl nicht mitzählt.
  const cardPassesQuickFilters = useCallback(
    (card: any, exceptKey?: string) => {
      for (const cfg of quickFilterFieldsConfig) {
        if (cfg.key === exceptKey) continue;
        const selected = quickFilterValues[cfg.key];
        if (cfg.isDateField) {
          const dateFilterVal = selected == null || Array.isArray(selected) ? null : selected;
          if (dateFilterVal === null || dateFilterVal === "") continue;
          const recordDate = toComparableDate(card[`${cfg.key}Raw`] ?? card[cfg.key]);
          if (!isDateInFilterRange(recordDate, dateFilterVal)) return false;
          continue;
        }
        if (cfg.isNumberField) {
          const numFilterVal = selected == null || Array.isArray(selected) ? null : selected;
          if (numFilterVal === null || numFilterVal === "") continue;
          const recordNum = toComparableNumber(card[`${cfg.key}Raw`] ?? card[cfg.key]);
          if (!isNumberInFilterRange(recordNum, numFilterVal)) return false;
          continue;
        }
        const cardVal = getQuickFilterComparableValue(card[cfg.key]);
        // OptionSet/Choice mit numerischem Filterausdruck (z. B. "lte:2" aus einem
        // Filter-Preset): sprachunabhaengig gegen die numerische Option-ID vergleichen,
        // nie gegen das Label. Mischformen (["lte:2","Sonstiges"]) verknuepfen wie die
        // Werteliste per ODER: ID-Treffer ODER Label-Treffer.
        if (cfg.isOptionSetField) {
          const selectedArr =
            selected == null || selected === ""
              ? []
              : Array.isArray(selected)
                ? selected
                : [selected];
          const numberExprs = selectedArr.filter(isNumberFilterExpression);
          if (numberExprs.length > 0) {
            const optionIdValue = card[`${cfg.key}${OPTION_ID_SUFFIX}`];
            if (numberExprs.some((expr) => isOptionSetIdInNumberFilterRange(optionIdValue, expr))) {
              continue;
            }
            const labelVals = selectedArr.filter((v) => !isNumberFilterExpression(v));
            const labelMatch = labelVals.some((v) =>
              v === QUICK_FILTER_EMPTY_KEY ? cardVal === "" : v === cardVal
            );
            if (!labelMatch) return false;
            continue;
          }
        }
        if (cfg.isMultiselect) {
          const arr = Array.isArray(selected) ? selected : null;
          if (!arr || arr.length === 0) continue;
          // Auswahl ist ODER-verknuepft: "(Leer)" ist ein Eintrag wie jeder andere und
          // schliesst die uebrigen gewaehlten Werte nicht aus.
          const matches =
            cardVal === "" ? arr.includes(QUICK_FILTER_EMPTY_KEY) : arr.includes(cardVal);
          if (!matches) return false;
        } else {
          if (selected == null || selected === "") continue;
          if (selected === QUICK_FILTER_EMPTY_KEY) {
            if (cardVal !== "") return false;
          } else if (cardVal !== selected) {
            return false;
          }
        }
      }
      return true;
    },
    [quickFilterFieldsConfig, quickFilterValues]
  );

  const searchTrimmedLower = searchKeyword.trim().toLowerCase();
  const cardMatchesSearch = useCallback(
    (card: any) => !searchTrimmedLower || String(card.__search ?? "").includes(searchTrimmedLower),
    [searchTrimmedLower]
  );

  // Facettierte Counts: pro Quick-Filter-Wert die Anzahl der Karten, die übrig blieben,
  // wenn dieser Wert zusätzlich zu den anderen aktiven Filtern + Suche gewählt würde.
  // (Nur Nicht-Datum/Nicht-Zahl-Felder haben Wertelisten.)
  const quickFilterCounts = useMemo<Record<string, Record<string, number>>>(() => {
    const result: Record<string, Record<string, number>> = {};
    for (const cfg of quickFilterFieldsConfig) {
      if (cfg.isDateField || cfg.isNumberField) continue;
      const counts: Record<string, number> = {};
      for (const card of transformedCards) {
        if (!cardPassesQuickFilters(card, cfg.key)) continue;
        if (!cardMatchesSearch(card)) continue;
        const v = getQuickFilterComparableValue(card[cfg.key]);
        const key = v === "" ? QUICK_FILTER_EMPTY_KEY : v;
        counts[key] = (counts[key] ?? 0) + 1;
      }
      result[cfg.key] = counts;
    }
    return result;
  }, [transformedCards, quickFilterFieldsConfig, cardPassesQuickFilters, cardMatchesSearch]);

  const handleViewChange = useCallback(() => {
    if (activeView === undefined || activeView.columns === undefined) return;

    const allCards: any[] = transformedCards;

    const filteredCards = allCards.filter(
      (card: any) => cardPassesQuickFilters(card) && cardMatchesSearch(card)
    );

    let activeColumns = activeView?.columns ?? [];
    if (
      activeView.type != "BPF" &&
      filteredCards.some(
        (card: any) =>
          // Karte konnte keiner Spalte zugeordnet werden (z. B. Options-Wert ohne
          // passendes Spalten-Label) -> muss in der Unallocated-Spalte sichtbar sein,
          // statt ganz zu verschwinden.
          card?.column === unlocatedColumn.id ||
          !(activeView.key in card) ||
          card[activeView.key]?.value === ""
      )
    ) {
      activeColumns = [unlocatedColumn, ...activeColumns];
    }

    let columns = activeColumns.map((col) => {
      return {
        ...col,
        cards: filteredCards.filter((card: any) => card?.column == col.id),
      };
    });

    if (sortByField) {
      columns = columns.map((col) => {
        const sortedCards = [...(col.cards ?? [])].sort((a: any, b: any) => {
          const ka = getCardSortKey(a, sortByField);
          const kb = getCardSortKey(b, sortByField);
          if (ka.empty && kb.empty) return 0;
          if (ka.empty) return 1;
          if (kb.empty) return -1;
          const cmp =
            typeof ka.comparable === "number" && typeof kb.comparable === "number"
              ? ka.comparable - kb.comparable
              : String(ka.comparable).localeCompare(String(kb.comparable), undefined, { numeric: true });
          return sortDirection === "asc" ? cmp : -cmp;
        });
        return { ...col, cards: sortedCards };
      });
    }

    setColumns(columns);
  }, [
    transformedCards,
    activeView,
    cardPassesQuickFilters,
    cardMatchesSearch,
    sortByField,
    sortDirection,
  ]);

  useEffect(() => {
    handleViewChange();
  }, [handleViewChange]);

  const incompleteLoadWarnedRef = useRef(false);
  const handleColumnsChange = async () => {
    const recordIds = Object.keys(dataset.records);
    if (recordIds.length <= 0) {
      setIsLoading(false);
      return;
    }

    if (
      context.parameters.dataset.paging != null &&
      context.parameters.dataset.paging.hasNextPage == true &&
      recordIds.length < MAX_LOADED_RECORDS
    ) {
      // Page-Size fuer das Nachladen hochsetzen: Das Board braucht ALLE Records
      // client-seitig (Gruppierung/Filter/Sortierung/Suche). Die Standard-Page-Size ist
      // durch die Dynamics-Einstellung "Datensaetze pro Seite" auf max. 250 gedeckelt und
      // erzeugt sonst viele sequenzielle Roundtrips. So kommt der Rest in moeglichst
      // wenigen Anfragen. setPageSize wird defensiv aufgerufen (nicht in jeder SDK-Version typisiert).
      // Frueher war hier bei 2500 Records Schluss -> Karten darueber fehlten auf dem Board
      // und wurden von der Schnellsuche nicht gefunden.
      const paging = context.parameters.dataset.paging as
        typeof context.parameters.dataset.paging & { setPageSize?: (pageSize: number) => void };
      paging.setPageSize?.(DATASET_LOAD_PAGE_SIZE);
      paging.loadNextPage();
      return;
    }

    // Unvollstaendig geladen (Obergrenze erreicht): sichtbar machen, statt still Karten
    // (und Suchtreffer) zu verschlucken. totalResultCount ist -1, wenn unbekannt.
    const totalResultCount = context.parameters.dataset.paging?.totalResultCount ?? -1;
    console.info(
      `[KanbanViewControl] Records geladen: ${recordIds.length}` +
        (totalResultCount >= 0 ? ` von ${totalResultCount}` : "")
    );
    if (context.parameters.dataset.paging?.hasNextPage === true && !incompleteLoadWarnedRef.current) {
      incompleteLoadWarnedRef.current = true;
      console.warn(
        `[KanbanViewControl] Nicht alle Records geladen (Obergrenze ${MAX_LOADED_RECORDS}). ` +
          "Board und Schnellsuche umfassen nur die geladenen Records."
      );
      toast.error(getStrings(locale).recordsIncompletelyLoaded(recordIds.length), toastOptions);
    }

    // Metadaten erst laden, wenn alle Seiten geladen sind (sonst würde getOptionSets bei
    // jeder Paging-Iteration ausgeführt und verworfen). OptionSets und BPF sind voneinander
    // unabhängig -> parallel laden, damit die Latenz das Maximum statt die Summe beider ist.
    const disableBpf =
      configBoardEarly?.view?.bpf?.disable ??
      (context.parameters as { disableBusinessProcessFlows?: { raw?: boolean } })
        .disableBusinessProcessFlows?.raw === true;
    const [options, process] = await Promise.all([
      getOptionSets(undefined),
      disableBpf
        ? Promise.resolve([])
        : getBusinessProcessFlows(dataset.getTargetEntityType(), recordIds),
    ]);
    const allViews = [...(options ?? []), ...(process ?? [])];

    if (allViews === undefined) {
      setIsLoading(false);
      return;
    }

    setViews(allViews);

    const defaultView = configBoardEarly?.view?.default ?? context.parameters.defaultView?.raw;

    if (defaultView && !activeView) {
      const view = allViews.find((view) => view.text == defaultView);
      setActiveView(view ?? allViews[0]);
    } else {
      if (activeView != undefined) {
        setActiveView(allViews.find((view) => view.key === activeView.key));
        handleViewChange();
      } else {
        setActiveView(allViews[0] ?? []);
      }
    }

    setIsLoading(false);
  };

  useEffect(() => {
    setSelectedEntity(dataset.getTargetEntityType());
    handleColumnsChange();
  }, [context.parameters.dataset.columns]);

  // Bei neuen/geänderten Konfigurationsfehlern das Ausblenden zurücksetzen, damit
  // ein zuvor weggeklickter Banner bei einem neuen Fehler wieder erscheint.
  const configErrorsSignature = configErrors.map((e) => `${e.property}:${e.message}`).join("|");
  useEffect(() => {
    setConfigErrorsDismissed(false);
  }, [configErrorsSignature]);

  // Stabiler Wert für die Karten (siehe card-actions-context.ts): ändert sich nur bei
  // context/activeView/Callback-/Flag-Änderungen, NICHT bei Filter/Sort/Suche.
  //
  // `context` ist ein Getter auf das jeweils aktuelle PCF-Context-Objekt: Karten lesen beim
  // Rendern immer den neuesten Context, der Value wechselt aber NICHT, nur weil die Plattform
  // bei updateView (Resize, Refresh) ein neues Context-Objekt uebergibt. configParamRaw in den
  // Dependencies sorgt dafuer, dass eine geaenderte Konfiguration die Karten neu rendert.
  const latestContextRef = useRef(context);
  latestContextRef.current = context;
  const stableOpenCreateActivityForm = useStableCallback(openCreateActivityForm);
  const stableOpenSharePointFolderInNewTab = useStableCallback(openSharePointFolderInNewTab);
  const cardActions = useMemo(
    () => ({
      locale,
      get context() {
        return latestContextRef.current;
      },
      activeView,
      openFormWithLoading,
      openEntityInNewTab,
      showOpenInNewTabButton,
      showCreateActivityButton,
      createActivityEntityType,
      openCreateActivityForm: stableOpenCreateActivityForm,
      showSharePointFolderButton,
      openSharePointFolderInNewTab: stableOpenSharePointFolderInNewTab,
      getCardWarning,
    }),
    [
      locale,
      configParamRaw,
      activeView,
      openFormWithLoading,
      openEntityInNewTab,
      showOpenInNewTabButton,
      showCreateActivityButton,
      createActivityEntityType,
      stableOpenCreateActivityForm,
      showSharePointFolderButton,
      stableOpenSharePointFolderInNewTab,
      getCardWarning,
    ]
  );

  // Kartenauswahl (card.selection.enabled, nur Config – die Legacy-Properties sind deprecated).
  // Neues Laden des Datasets, Filter, Suche oder Preset heben die Auswahl auf.
  const selectionEnabled = boardConfig?.card?.selection?.enabled === true;
  const selectionResetKey = `${datasetRecordsKey}|${searchKeyword}|${JSON.stringify(quickFilterValues)}|${selectedFilterPresetId ?? ""}`;
  const selection = useSelection(context, selectionEnabled, selectionResetKey);

  if (isLoading) {
    return <Loading label={getStrings(locale).loadingLabel} />;
  }

  return (
    <BoardContext.Provider
      value={{
        locale,
        context,
        views,
        activeView,
        setActiveView,
        columns,
        setColumns,
        activeViewEntity,
        setActiveViewEntity,
        selectedEntity,
        draggingRef,
        isOpeningEntity,
        openFormWithLoading,
        openEntityInNewTab,
        showOpenInNewTabButton,
        showCreateActivityButton,
        createActivityEntityType,
        openCreateActivityForm,
        showSharePointFolderButton,
        openSharePointFolderInNewTab,
        configErrors,
        reportConfigError,
        clearConfigError,
        quickFilterFieldsConfig: orderedQuickFilterFieldsConfig,
        quickFilterDefaultOrder: quickFilterFieldsConfig.map((c) => c.key),
        quickFilterOrder,
        setQuickFilterOrder,
        quickFilterValues,
        setQuickFilterValue,
        quickFilterOptions,
        quickFilterCounts,
        quickFilterOptionLabelsById,
        searchKeyword,
        setSearchKeyword,
        sortFieldsConfig,
        sortByField,
        setSortByField,
        sortDirection,
        setSortDirection,
        filterPresetsConfig,
        selectedFilterPresetId,
        applyFilterPreset,
        cardMoveValidationFunctionName,
      }}
    >
      <CardConfigContext.Provider value={cardConfig}>
      <CardActionsContext.Provider value={cardActions}>
      <SelectionContext.Provider value={selection}>
      <div className="app-content-wrapper">
        {configErrors.length > 0 && !configErrorsDismissed && (
          <div className="config-errors-banner" role="alert">
            <button
              type="button"
              className="config-errors-dismiss"
              aria-label={strings.configErrorsDismiss}
              title={strings.configErrorsDismiss}
              onClick={() => setConfigErrorsDismissed(true)}
            >
              ×
            </button>
            <strong>{strings.configErrorsTitle}</strong>
            <p className="config-errors-hint">{strings.configErrorsHint}</p>
            <ul>
              {configErrors.map((err, i) => (
                <li key={i}>
                  <strong>{err.property}</strong>: {err.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        <Board />
        {isOpeningEntity && (
          <div className="opening-entity-overlay" aria-busy="true" aria-live="polite">
            <Spinner label={getStrings(locale).openingRecordLabel} size={SpinnerSize.large} />
          </div>
        )}
      </div>
      <Toaster
        position={notificationPosition}
        reverseOrder={false}
        toastOptions={{
          style: { borderRadius: 4, padding: 16 },
          duration: 5000,
        }}
      />
      </SelectionContext.Provider>
      </CardActionsContext.Provider>
      </CardConfigContext.Provider>
    </BoardContext.Provider>
  );
};

export default App;

/**
 * Localized UI strings for the Kanban control.
 * The control uses the app language (context.userSettings.languageId) to pick the locale.
 */

export interface Strings {
  // Date filter
  dateFilterAll: string;
  dateFilterToday: string;
  dateFilterLast7: string;
  dateFilterLast30: string;
  dateFilterCurrentMonth: string;
  dateFilterCurrentYear: string;
  dateFilterCurrentWeek: string;
  dateFilterNextWeek: string;
  dateFilterNextMonth: string;
  dateFilterCustomRange: string;
  dateFilterFrom: string;
  dateFilterTo: string;
  dateFilterStartAria: string;
  dateFilterEndAria: string;

  // Number filter
  numberFilterAll: string;
  numberFilterEquals: string;
  numberFilterGreaterThan: string;
  numberFilterLessThan: string;
  numberFilterGreaterOrEqual: string;
  numberFilterLessOrEqual: string;
  numberFilterBetween: string;
  numberFilterValuePlaceholder: string;
  numberFilterValueAriaLabel: string;
  numberFilterMinPlaceholder: string;
  numberFilterMinAriaLabel: string;
  numberFilterMaxPlaceholder: string;
  numberFilterMaxAriaLabel: string;

  // Quick filters & sort
  quickFilterAll: string;
  quickFilterEmpty: string;
  quickFiltersMoreFilters: string;
  quickFiltersMoreFiltersOpen: string;
  filterOrderButton: string;
  filterOrderTitle: string;
  filterOrderHint: string;
  filterOrderBar: string;
  filterOrderPopup: string;
  filterOrderMoveUp: string;
  filterOrderMoveDown: string;
  filterOrderReset: string;
  filterOrderMoved: string;
  quickFiltersSearchPlaceholder: string;
  recordsIncompletelyLoaded: (loaded: number) => string;
  quickFiltersSearchAriaLabel: string;
  quickFiltersAriaLabel: string;
  sortByLabel: string;
  sortNone: string;
  sortAscending: string;
  sortDescending: string;

  // Column sum (value / expected value)
  sumValueTitle: string;
  sumExpectedTitle: string;
  sumExpectedShort: string;
  sumNoProbability: string;
  cardExpectedBasis: (value: string, probability: number) => string;
  cardExpectedNoProbability: (value: string) => string;
  filterPresetLabel: string;
  filterPresetNone: string;

  // Drag & drop toasts
  toastSaving: string;
  toastSuccessMoved: (columnName: string) => string;
  toastUnallocated: string;
  toastValidationFunctionNotFound: string;

  // Loading
  loadingLabel: string;
  openingRecordLabel: string;

  // Empty states
  noRecordsFound: string;
  noRecordsForFilters: string;
  noResultsInColumn: string;

  // Filter reset
  resetFilters: string;

  // Configuration errors banner
  configErrorsTitle: string;
  configErrorsHint: string;
  configErrorsDismiss: string;

  // Card action buttons (aria-label / title)
  cardActionCreateActivity: string;
  cardActionOpenSharePoint: string;
  /** Message when the SharePoint folder can't be found or created (reason from lib/sharepoint-location). */
  sharePointFolderFailed: (reason: string) => string;
  cardActionOpenInNewTab: string;
  cardSelect: string;
  selectionCount: (count: number) => string;
  selectionClear: string;

  // Card field links (aria-label)
  cardAriaEmail: (value: string) => string;
  cardAriaPhone: (value: string) => string;
}

const en: Strings = {
  dateFilterAll: "(All)",
  dateFilterToday: "Today",
  dateFilterLast7: "Last 7 days",
  dateFilterLast30: "Last 30 days",
  dateFilterCurrentMonth: "Current month",
  dateFilterCurrentYear: "Current year",
  dateFilterCurrentWeek: "Current calendar week",
  dateFilterNextWeek: "Next calendar week",
  dateFilterNextMonth: "Next month",
  dateFilterCustomRange: "Custom range",
  dateFilterFrom: "From",
  dateFilterTo: "To",
  dateFilterStartAria: "Select start date",
  dateFilterEndAria: "Select end date",

  numberFilterAll: "(All)",
  numberFilterEquals: "Equals",
  numberFilterGreaterThan: "Greater than",
  numberFilterLessThan: "Less than",
  numberFilterGreaterOrEqual: "Greater or equal",
  numberFilterLessOrEqual: "Less or equal",
  numberFilterBetween: "Between",
  numberFilterValuePlaceholder: "Value",
  numberFilterValueAriaLabel: "Numeric value",
  numberFilterMinPlaceholder: "Min",
  numberFilterMinAriaLabel: "Minimum value",
  numberFilterMaxPlaceholder: "Max",
  numberFilterMaxAriaLabel: "Maximum value",

  quickFilterAll: "(All)",
  quickFilterEmpty: "(Empty)",
  quickFiltersMoreFilters: "More filters",
  quickFiltersMoreFiltersOpen: "Open more filters",
  filterOrderButton: "Arrange filters",
  filterOrderTitle: "Arrange filters",
  filterOrderHint: "Drag a filter or use the arrow buttons. Applies only to you, on every device.",
  filterOrderBar: "Filter bar",
  filterOrderPopup: "More filters",
  filterOrderMoveUp: "Move {0} up",
  filterOrderMoveDown: "Move {0} down",
  filterOrderReset: "Reset to default",
  filterOrderMoved: "{0}: position {1} of {2}",
  quickFiltersSearchPlaceholder: "Search in all fields…",
  recordsIncompletelyLoaded: (loaded) => `Only the first ${loaded} records were loaded. The board and the search do not include all records - please narrow the view.`,
  quickFiltersSearchAriaLabel: "Search in all card fields",
  quickFiltersAriaLabel: "Quick filters and search",
  sortByLabel: "Sort by",
  sortNone: "(None)",
  sortAscending: "Ascending",
  sortDescending: "Descending",
  sumValueTitle: "Sum of values – click for the expected value (value × probability)",
  sumExpectedTitle: "Expected value (value × probability) – click for the plain value",
  sumExpectedShort: "exp.",
  sumNoProbability: "Sum of values. For the expected value the view needs the column Probability.",
  cardExpectedBasis: (value, probability) => `Value ${value} · ${probability} %`,
  cardExpectedNoProbability: (value) => `Value ${value} · no probability`,
  filterPresetLabel: "Filter preset",
  filterPresetNone: "(No preset)",

  toastSaving: "Saving...",
  toastSuccessMoved: (columnName) => `Successfully moved to ${columnName} 🎉`,
  toastUnallocated: "Unallocated",
  toastValidationFunctionNotFound: "Card move validation function is not available. Check that the web resource is loaded and the function path is correct.",

  loadingLabel: "Loading...",
  openingRecordLabel: "Opening record...",

  noRecordsFound: "No records found",
  noRecordsForFilters: "No matches for the current filters",
  noResultsInColumn: "No results found",

  resetFilters: "Reset filters",

  configErrorsTitle: "Configuration errors:",
  configErrorsHint: "The control configuration is invalid. Please ask an administrator to review the affected properties.",
  configErrorsDismiss: "Dismiss",

  cardActionCreateActivity: "Create activity",
  cardActionOpenSharePoint: "Open SharePoint folder",
  sharePointFolderFailed: (reason) => ({
    "no-default-site": "SharePoint folder not created: no unique default SharePoint site is configured in Dynamics.",
    "no-entity-library": "SharePoint folder not created: the document library for this table is missing on the default SharePoint site.",
    "account-not-found": "SharePoint folder not created: the account of this opportunity could not be read.",
  } as Record<string, string>)[reason] ?? "The SharePoint folder could not be opened or created. Details are in the browser console.",
  cardActionOpenInNewTab: "Open in new tab",
  cardSelect: "Select (Ctrl/Cmd+click)",
  selectionCount: (count) => `${count} selected`,
  selectionClear: "Clear selection",

  cardAriaEmail: (value) => `Email: ${value}`,
  cardAriaPhone: (value) => `Call: ${value}`,
};

const de: Strings = {
  dateFilterAll: "(Alle)",
  dateFilterToday: "Heute",
  dateFilterLast7: "Letzte 7 Tage",
  dateFilterLast30: "Letzte 30 Tage",
  dateFilterCurrentMonth: "Aktueller Monat",
  dateFilterCurrentYear: "Aktuelles Jahr",
  dateFilterCurrentWeek: "Aktuelle Kalenderwoche",
  dateFilterNextWeek: "Nächste Kalenderwoche",
  dateFilterNextMonth: "Nächster Monat",
  dateFilterCustomRange: "Benutzerdefinierter Bereich",
  dateFilterFrom: "Von",
  dateFilterTo: "Bis",
  dateFilterStartAria: "Startdatum auswählen",
  dateFilterEndAria: "Enddatum auswählen",

  numberFilterAll: "(Alle)",
  numberFilterEquals: "Gleich",
  numberFilterGreaterThan: "Größer als",
  numberFilterLessThan: "Kleiner als",
  numberFilterGreaterOrEqual: "Größer oder gleich",
  numberFilterLessOrEqual: "Kleiner oder gleich",
  numberFilterBetween: "Zwischen",
  numberFilterValuePlaceholder: "Wert",
  numberFilterValueAriaLabel: "Zahlenwert",
  numberFilterMinPlaceholder: "Min",
  numberFilterMinAriaLabel: "Mindestwert",
  numberFilterMaxPlaceholder: "Max",
  numberFilterMaxAriaLabel: "Höchstwert",

  quickFilterAll: "(Alle)",
  quickFilterEmpty: "(Leer)",
  quickFiltersMoreFilters: "Weitere Filter",
  quickFiltersMoreFiltersOpen: "Weitere Filter öffnen",
  filterOrderButton: "Filter anordnen",
  filterOrderTitle: "Filter anordnen",
  filterOrderHint: "Filter ziehen oder mit den Pfeilen verschieben. Gilt nur für dich, auf allen Geräten.",
  filterOrderBar: "Filterleiste",
  filterOrderPopup: "Weitere Filter",
  filterOrderMoveUp: "{0} nach oben",
  filterOrderMoveDown: "{0} nach unten",
  filterOrderReset: "Auf Standard zurücksetzen",
  filterOrderMoved: "{0}: Position {1} von {2}",
  quickFiltersSearchPlaceholder: "In allen Feldern suchen…",
  recordsIncompletelyLoaded: (loaded) => `Es wurden nur die ersten ${loaded} Datensätze geladen. Board und Suche umfassen nicht alle Datensätze – bitte die Ansicht einschränken.`,
  quickFiltersSearchAriaLabel: "Suche in allen Kartenfeldern",
  quickFiltersAriaLabel: "Schnellfilter und Suche",
  sortByLabel: "Sortieren nach",
  sortNone: "(Keine)",
  sortAscending: "Aufsteigend",
  sortDescending: "Absteigend",
  sumValueTitle: "Summe der Werte – klicken für den Erwartungswert (Wert × Wahrscheinlichkeit)",
  sumExpectedTitle: "Erwartungswert (Wert × Wahrscheinlichkeit) – klicken für den Wert",
  sumExpectedShort: "erw.",
  sumNoProbability: "Summe der Werte. Für den Erwartungswert braucht die Ansicht die Spalte Wahrscheinlichkeit.",
  cardExpectedBasis: (value, probability) => `Wert ${value} · ${probability} %`,
  cardExpectedNoProbability: (value) => `Wert ${value} · ohne Wahrscheinlichkeit`,
  filterPresetLabel: "Filter-Preset",
  filterPresetNone: "(Kein Preset)",

  toastSaving: "Speichern...",
  toastSuccessMoved: (columnName) => `Erfolgreich verschoben nach ${columnName} 🎉`,
  toastUnallocated: "Nicht zugeordnet",
  toastValidationFunctionNotFound: "Die Validierungsfunktion für Kartenverschiebungen ist nicht verfügbar. Prüfen Sie, ob die Webressource geladen ist und der Funktionspfad stimmt.",

  loadingLabel: "Laden...",
  openingRecordLabel: "Datensatz wird geöffnet...",

  noRecordsFound: "Keine Datensätze gefunden",
  noRecordsForFilters: "Keine Treffer für die aktuellen Filter",
  noResultsInColumn: "Keine Treffer",

  resetFilters: "Filter zurücksetzen",

  configErrorsTitle: "Konfigurationsfehler:",
  configErrorsHint: "Die Konfiguration des Steuerelements ist ungültig. Bitte lassen Sie die betroffenen Eigenschaften von einem Administrator prüfen.",
  configErrorsDismiss: "Ausblenden",

  cardActionCreateActivity: "Aktivität anlegen",
  cardActionOpenSharePoint: "SharePoint-Ordner öffnen",
  sharePointFolderFailed: (reason) => ({
    "no-default-site": "SharePoint-Ordner nicht angelegt: In Dynamics ist keine eindeutige Standard-SharePoint-Site eingerichtet.",
    "no-entity-library": "SharePoint-Ordner nicht angelegt: Auf der Standard-SharePoint-Site fehlt die Dokumentbibliothek für diese Tabelle.",
    "account-not-found": "SharePoint-Ordner nicht angelegt: Der Account dieser Chance konnte nicht gelesen werden.",
  } as Record<string, string>)[reason] ?? "Der SharePoint-Ordner konnte nicht geöffnet oder angelegt werden. Details stehen in der Browser-Konsole.",
  cardActionOpenInNewTab: "In neuem Tab öffnen",
  cardSelect: "Auswählen (Strg/Cmd+Klick)",
  selectionCount: (count) => `${count} ausgewählt`,
  selectionClear: "Auswahl aufheben",

  cardAriaEmail: (value) => `E-Mail: ${value}`,
  cardAriaPhone: (value) => `Anrufen: ${value}`,
};

const stringsByLocale: Record<string, Strings> = {
  en,
  "en-US": en,
  "en-GB": en,
  de,
  "de-DE": de,
};

/**
 * Maps Power Apps / Dataverse languageId (LCID) to a locale string for getStrings.
 * Common LCIDs: 1033 = en-US, 1031 = de-DE, 1034 = es-ES, 1036 = fr-FR, 1040 = it-IT.
 */
const LCID_TO_LOCALE: Record<number, string> = {
  1025: "ar",
  1026: "bg",
  1027: "ca",
  1028: "zh-TW",
  1029: "cs",
  1030: "da",
  1031: "de",
  1032: "el",
  1033: "en",
  1034: "es",
  1035: "fi",
  1036: "fr",
  1037: "he",
  1038: "hu",
  1039: "is",
  1040: "it",
  1041: "ja",
  1042: "ko",
  1043: "nl",
  1044: "nb",
  1045: "pl",
  1046: "pt",
  1048: "ro",
  1049: "ru",
  1050: "hr",
  1051: "sk",
  1052: "sq",
  1053: "sv",
  1054: "th",
  1055: "tr",
  2052: "zh-CN",
};

/**
 * Returns the locale string (e.g. "en", "de") for a given languageId (LCID).
 * Unknown IDs fall back to "en".
 */
export function getLocaleFromLanguageId(languageId: number | undefined): string {
  if (languageId == null) return "en";
  const locale = LCID_TO_LOCALE[languageId];
  if (locale) return locale;
  // Fallback: try first two digits (e.g. 1033 -> 10 -> not in map; use "en")
  return "en";
}

/**
 * Returns localized strings for the given locale.
 * Unknown locales fall back to English.
 */
export function getStrings(locale: string): Strings {
  const normalized = locale?.split("-")[0]?.toLowerCase() ?? "en";
  return stringsByLocale[locale] ?? stringsByLocale[normalized] ?? en;
}

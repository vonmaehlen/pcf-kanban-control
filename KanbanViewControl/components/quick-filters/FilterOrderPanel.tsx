import * as React from "react";
import { useRef, useState, useCallback, useEffect } from "react";
import { Callout } from "@fluentui/react/lib/Callout";
import { IconButton, DefaultButton } from "@fluentui/react/lib/Button";
import type { QuickFilterFieldConfig } from "../../context/board-context";
import type { Strings } from "../../lib/strings";
import { isDefaultOrder, moveFilterKey } from "../../lib/filter-order";

interface IProps {
  /** Filter in der aktuell angewendeten Reihenfolge */
  filters: QuickFilterFieldConfig[];
  /** Schluessel in Konfigurationsreihenfolge (Standard) */
  defaultOrder: string[];
  /** Gespeicherte eigene Reihenfolge oder null */
  savedOrder: string[] | null;
  onChange: (order: string[] | null) => void;
  strings: Strings;
}

function fmt(template: string, ...args: (string | number)[]): string {
  return args.reduce<string>((s, a, i) => s.replace(`{${i}}`, String(a)), template);
}

/**
 * "Filter anordnen": eigene Reihenfolge der Schnellfilter (PKC-5). Ziehen mit der Maus oder Pfeil-Buttons
 * (Tastatur). Filter der Leiste und des Popups "Weitere Filter" werden je fuer sich angeordnet; welcher Filter
 * wohin gehoert, bestimmt weiter die Konfiguration. Das Panel ist ein eigenes Callout, das normale Filtern
 * bleibt davon unberuehrt.
 */
const FilterOrderPanel = ({ filters, defaultOrder, savedOrder, onChange, strings }: IProps) => {
  const [open, setOpen] = useState(false);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const buttonRef = useRef<HTMLDivElement>(null);
  const focusAfterMove = useRef<{ key: string; dir: "up" | "down" } | null>(null);
  const moveButtons = useRef<Record<string, HTMLButtonElement | null>>({});

  const bar = filters.filter((f) => !f.inPopup);
  const popup = filters.filter((f) => f.inPopup);
  const isDefault = isDefaultOrder(savedOrder, defaultOrder);

  const move = useCallback(
    (group: QuickFilterFieldConfig[], key: string, delta: number, focusDir?: "up" | "down") => {
      const groupKeys = group.map((f) => f.key);
      const moved = moveFilterKey(groupKeys, key, delta);
      if (moved.join("\u0000") === groupKeys.join("\u0000")) return;
      const otherBar = bar.map((f) => f.key);
      const otherPopup = popup.map((f) => f.key);
      const isBar = group === bar;
      const full = isBar ? [...moved, ...otherPopup] : [...otherBar, ...moved];
      const label = group.find((f) => f.key === key)?.text ?? key;
      setAnnouncement(fmt(strings.filterOrderMoved, label, moved.indexOf(key) + 1, moved.length));
      if (focusDir) focusAfterMove.current = { key, dir: focusDir };
      onChange(full);
    },
    [bar, popup, onChange, strings]
  );

  // Fokus nach dem Verschieben auf dem Pfeil-Button desselben Filters halten (Tastaturbedienung).
  useEffect(() => {
    const f = focusAfterMove.current;
    if (!f) return;
    focusAfterMove.current = null;
    const btn = moveButtons.current[`${f.key}:${f.dir}`];
    if (btn && !btn.disabled) btn.focus();
    else moveButtons.current[`${f.key}:${f.dir === "up" ? "down" : "up"}`]?.focus();
  });

  const renderGroup = (group: QuickFilterFieldConfig[], title: string | null) => (
    <div className="kanban-filter-order-group" role="group" aria-label={title ?? strings.filterOrderTitle}>
      {title && <div className="kanban-filter-order-group-title">{title}</div>}
      <ul className="kanban-filter-order-list">
        {group.map((f, i) => {
          const label = f.text || f.key;
          return (
            <li
              key={f.key}
              className={`kanban-filter-order-row${dragKey === f.key ? " kanban-filter-order-row--dragging" : ""}${dropKey === f.key && dragKey !== f.key ? " kanban-filter-order-row--drop" : ""}`}
              draggable
              onDragStart={(e) => {
                setDragKey(f.key);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", f.key);
              }}
              onDragOver={(e) => {
                if (!dragKey || !group.some((g) => g.key === dragKey)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (dropKey !== f.key) setDropKey(f.key);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragKey && dragKey !== f.key) {
                  const from = group.findIndex((g) => g.key === dragKey);
                  if (from >= 0) move(group, dragKey, i - from);
                }
                setDragKey(null);
                setDropKey(null);
              }}
              onDragEnd={() => { setDragKey(null); setDropKey(null); }}
            >
              <span className="kanban-filter-order-grip" aria-hidden="true">⋮⋮</span>
              <span className="kanban-filter-order-label">{label}</span>
              <IconButton
                iconProps={{ iconName: "ChevronUp" }}
                title={fmt(strings.filterOrderMoveUp, label)}
                ariaLabel={fmt(strings.filterOrderMoveUp, label)}
                disabled={i === 0}
                elementRef={(el: HTMLElement | null) => { moveButtons.current[`${f.key}:up`] = el as HTMLButtonElement | null; }}
                onClick={() => move(group, f.key, -1, "up")}
                className="kanban-filter-order-move"
              />
              <IconButton
                iconProps={{ iconName: "ChevronDown" }}
                title={fmt(strings.filterOrderMoveDown, label)}
                ariaLabel={fmt(strings.filterOrderMoveDown, label)}
                disabled={i === group.length - 1}
                elementRef={(el: HTMLElement | null) => { moveButtons.current[`${f.key}:down`] = el as HTMLButtonElement | null; }}
                onClick={() => move(group, f.key, 1, "down")}
                className="kanban-filter-order-move"
              />
            </li>
          );
        })}
      </ul>
    </div>
  );

  const showTitles = bar.length > 0 && popup.length > 0;

  return (
    <div className="kanban-quick-filters-order-trigger" ref={buttonRef}>
      <IconButton
        iconProps={{ iconName: "SortLines" }}
        title={strings.filterOrderButton}
        ariaLabel={strings.filterOrderButton}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        className="kanban-quick-filters-order-btn"
      />
      {open && buttonRef.current && (
        <Callout
          target={buttonRef.current}
          onDismiss={() => setOpen(false)}
          directionalHint={4}
          gapSpace={4}
          className="kanban-quick-filters-callout"
          role="dialog"
          ariaLabel={strings.filterOrderTitle}
          setInitialFocus
        >
          <div className="kanban-filter-order">
            <div className="kanban-quick-filters-popup-title">{strings.filterOrderTitle}</div>
            <div className="kanban-filter-order-hint">{strings.filterOrderHint}</div>
            {bar.length > 0 && renderGroup(bar, showTitles ? strings.filterOrderBar : null)}
            {popup.length > 0 && renderGroup(popup, showTitles ? strings.filterOrderPopup : null)}
            <div className="kanban-filter-order-footer">
              <DefaultButton
                text={strings.filterOrderReset}
                disabled={isDefault}
                onClick={() => {
                  setAnnouncement(strings.filterOrderReset);
                  onChange(null);
                }}
              />
            </div>
            <div className="kanban-filter-order-live" aria-live="polite" role="status">{announcement}</div>
          </div>
        </Callout>
      )}
    </div>
  );
};

export default FilterOrderPanel;

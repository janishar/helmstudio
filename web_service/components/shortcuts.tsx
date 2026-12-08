"use client";
// The shortcuts sheet (plan 62, RedesignDialogs 4.7): opens with ?; the keys in groups as the shared menu order
// (Menus 1.2), each key a cap; Mac or Windows forms (Menus 1.6), the viewer's own first. Magic's groups are here; the
// Timeline's (TD11) are timeline/tools.tsx's, shown on this same sheet.
import { useState } from "react";
import { Modal } from "@/components/kit";

/** A key as written in a group: "Mod" (⌘ / Ctrl), "Shift", "Option", "Delete", "Enter", "Escape", or the key itself. */
type Keys = string[];
export type ShortcutGroup = [title: string, rows: [label: string, keys: Keys][]];

const FORMS: Record<string, [mac: string, win: string]> = {
  Mod: ["⌘", "Ctrl"],
  Shift: ["⇧", "Shift"],
  Option: ["⌥", "Alt"],
  Delete: ["⌫", "Delete"],
  Enter: ["↵", "Enter"],
  Escape: ["⎋", "Esc"],
  Control: ["⌃", "Ctrl"],
};
/** A key's cap on a Mac or elsewhere. */
export const cap = (k: string, mac: boolean) => FORMS[k]?.[mac ? 0 : 1] ?? k;

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Magic's keys (4.7): what the board binds (its toolbar and key items, a block's Enter, the player's F, a frame's
 * panels' R, [ and ]). */
export const MAGIC_SHORTCUTS: ShortcutGroup[] = [
  [
    "Open",
    [
      ["Open", ["Enter"]],
      ["Play", ["Space"]],
      ["Full screen", ["F"]],
    ],
  ],
  ["Run", [["Draw panels · Redraw", ["R"]]]],
  [
    "Edit in time",
    [
      ["Split", ["S"]],
      ["Duplicate", ["Mod", "D"]],
      ["Fit", ["Shift", "Z"]],
      ["Earlier · Later", ["[", "]"]],
    ],
  ],
  [
    "Organise",
    [
      ["Copy", ["Mod", "C"]],
      ["Paste", ["Mod", "V"]],
      ["Select all", ["Mod", "A"]],
    ],
  ],
  [
    "Off · Delete",
    [
      ["Turn off", ["Shift", "E"]],
      ["Delete", ["Delete"]],
    ],
  ],
  [
    "Board",
    [
      ["Undo", ["Mod", "Z"]],
      ["Redo", ["Shift", "Mod", "Z"]],
      ["Zoom", ["Mod", "=", "−"]],
      ["Snapping", ["N"]],
      ["Deselect", ["Escape"]],
      ["Shortcuts", ["?"]],
    ],
  ],
];

/** The sheet: a modal dialog, Mac | Windows, the groups in three columns. */
export function ShortcutsSheet({
  open,
  onClose,
  groups,
}: {
  open: boolean;
  onClose: () => void;
  groups: ShortcutGroup[];
}) {
  const [mac, setMac] = useState(isMac);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Shortcuts"
      aside={
        <span className="seg" role="group" aria-label="Keys for">
          {(
            [
              [true, "Mac"],
              [false, "Windows"],
            ] as const
          ).map(([m, label]) => (
            <button key={label} type="button" aria-pressed={mac === m} onClick={() => setMac(m)}>
              {label}
            </button>
          ))}
        </span>
      }
      width="w-[min(94vw,760px)]"
    >
      <div className="sks">
        {groups.map(([h, rows]) => (
          <div key={h}>
            <h3 className="heading">{h}</h3>
            <dl>
              {rows.map(([label, keys]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd aria-label={keys.map((k) => cap(k, mac)).join(" ")}>
                    {keys.map((k, i) => (
                      <kbd key={i}>{cap(k, mac)}</kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </Modal>
  );
}

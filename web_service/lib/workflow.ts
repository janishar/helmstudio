// The run form, derived from a workflow's node schemas (contracts/openapi.yaml `Workflow`).
import type { S } from "@/lib/api";
import { frameError } from "@/lib/media";
import { languageName, narrowed, voiceField } from "@/lib/voices";
import { allowedInts, clipOf, positionErrors, positionOf } from "@/lib/video";

type Param = S<"ParamSchema">;
type Value = S<"ParamValue">;

/** One form field: `key` is `<node id>.<param>` as RunRequest.inputs takes it; `initial` is the workflow's value,
 * else the schema default. */
export type Field = {
  key: string;
  node: string;
  nodeTitle: string;
  nodeHelp?: string;
  param: Param;
  initial: Value;
  /** the node outputs a Canvas (its params set the output size) */
  canvas: boolean;
  /** the node outputs a Model handle (its params pick the weights) */
  model: boolean;
  /** the node's kind */
  kind?: string;
  /** the node kind's family (a LoRA must fit it), null for a core kind */
  family?: string | null;
  /** the node's params as the workflow has them (defaults filled): what `values_by` and a frame rate read */
  siblings?: Record<string, Value>;
  /** an `optional` image node's param (API 1.22): may stay empty (null), studio then drops the node */
  optional?: boolean;
  /** API 1.47: the node's limits on its references' sound together (MiniMax H3: 15 s, 3 inputs) */
  sounds?: NonNullable<S<"NodeSchema">["sounds"]>;
  /** a variant field narrowed to the variants present on a live host (`precisionPins`), not by the workflow */
  present?: boolean;
};

/** What a form control holds: a switch's boolean, the text typed ("" in a seed field is random), an image param's
 * take id ("" for none), a rows param's items, or a media, span or voice param's value ("" for none). */
export type Raw =
  string | boolean | S<"RowItem">[] | S<"MediaRef"> | S<"SpanValue"> | S<"VoiceRef">;
/** Create's form as it was left (its session, the workflow picked, the values, the looks, a code shot's form):
 * Create opened again on that session starts from it, so going to Models and back keeps what was set. In memory: a
 * reload starts afresh. */
export const leftForm: {
  current: {
    session: string;
    chosen: string;
    held: Record<string, Raw>;
    looks: unknown;
    code: unknown;
  } | null;
} = { current: null };
/** A new value for a control, or how to make it from what it holds (undefined: the field's initial value). Uploads
 * and picks finish late, so they add to the list as it is then. */
export type Update = Raw | ((old: Raw | undefined) => Raw);

/** Every param of every node in the workflow, nodes in graph order, params in schema order; a param fed by a wire
 * is not settable (contracts/README.md, User workflows) and left out. */
export function fields(w: Pick<S<"Workflow">, "nodes" | "node_schemas">): Field[] {
  const kinds = Object.values(w.nodes).map((n) => n.kind);
  return graphOrder(w).flatMap((node) => {
    const n = w.nodes[node];
    const schema = w.node_schemas[n.kind];
    if (!schema) return [];
    // two nodes of one kind: each field names its node ("Steps (sample_2)"), or the form shows two "Steps"
    const twin = kinds.filter((k) => k === n.kind).length > 1;
    const siblings = Object.fromEntries(
      schema.params.map((p) => [p.name, n.params?.[p.name] ?? p.default]),
    );
    return (
      schema.params
        .filter((param) => !(param.name in (n.in ?? {})))
        // `only`: the values this workflow allows of an enum param (API 1.19), the voice sources of a voice param
        // (1.30); the form offers just those
        .map((p) =>
          p.type === "voice"
            ? narrowed(p, n.only)
            : n.only?.[p.name]
              ? { ...p, enum: n.only[p.name] }
              : p,
        )
        .map((param) => ({
          key: `${node}.${param.name}`,
          node,
          nodeTitle: schema.title,
          nodeHelp: schema.help,
          param: twin ? { ...param, label: `${param.label ?? param.name} (${node})` } : param,
          initial: n.params?.[param.name] ?? param.default,
          kind: n.kind,
          // a node that passes a Canvas through (an Enhance prompt node) is not a canvas source
          canvas:
            schema.outputs.some((o) => o.type === "Canvas") &&
            !schema.inputs.some((i) => i.type === "Canvas"),
          model: schema.outputs.some((o) => o.type === "Model"),
          family: schema.family,
          siblings,
          ...(n.optional && { optional: true }),
          ...(schema.sounds && { sounds: schema.sounds }),
        }))
    );
  });
}

/** An enum value as shown: plain lowercase words title-cased, underscores and hyphens as spaces ("base" → "Base",
 * "custom_voice" → "Custom voice", "base-fp8" → "Base fp8"); ids like "int8" stay as they are. */
export const pretty = (v: string) =>
  /^[a-z]+([_-][a-z0-9]+)*$/.test(v) ? v[0].toUpperCase() + v.slice(1).replace(/[_-]/g, " ") : v;

/** Model values as shown together ("Base · fp8"): a value ending in a later one's id ("base-fp8" before "fp8")
 * drops that ending, so the precision shows once. */
export const prettyModel = (vs: string[]) =>
  vs.map((v, i) =>
    pretty(
      vs.slice(i + 1).reduce((a, w) => (a.endsWith("-" + w) ? a.slice(0, -w.length - 1) : a), v),
    ),
  );

/** A param's enum value as shown: a `language` param's tag as its language ("en" → "English"; "auto" stays a
 * word; named as the node kind's family names it), else `pretty`. */
export const optionText = (p: Pick<Param, "name">, v: string, kind?: string) =>
  p.name === "language" && v !== "auto" ? languageName(v, kind?.split("/")[0]) : pretty(v);

/** A tile's label and value as shown. The model node's variant is "Model"; a label ending in its node's title
 * ("Tiled decode" on Decode) becomes that title, its first words leading the value ("Tiled · auto"); other enum
 * values are prettified. */
export function display(f: Field, raw: Raw): { label: string; value: string } {
  const label = f.param.label ?? f.param.name;
  const v = String(raw);
  if (f.model && f.param.name === "variant") return { label: "Model", value: pretty(v) };
  if (f.param.type !== "enum" && isAuto(f.param, raw)) return { label, value: "Auto" };
  const t = f.nodeTitle.toLowerCase();
  const l = label.toLowerCase();
  if (l.endsWith(" " + t) && f.param.type === "enum")
    return { label: f.nodeTitle, value: `${pretty(label.slice(0, -t.length - 1))} · ${v}` };
  // RedesignCreateDeep CD1, CD2: a number's unit moves from its label to its value ("Delay (ms) 300" → "Delay 300 ms")
  const unit = /^(.*\S)\s*\(([a-zA-Zµ%]{1,4})\)$/.exec(label);
  if (unit && (f.param.type === "int" || f.param.type === "float"))
    return { label: unit[1], value: `${v} ${unit[2]}` };
  // a whole float keeps one decimal, so it reads as a float ("CFG 3.0", docs/mock/VideoSource.dc.html)
  if (f.param.type === "float" && /^-?\d+$/.test(v)) return { label, value: `${v}.0` };
  return { label, value: f.param.type === "enum" ? optionText(f.param, v, f.kind) : v };
}

/** API 1.79: an `auto: true` number at 0 (the model picks it), or an enum at its `auto` value. */
export const isAuto = (p: Param, raw: Raw) =>
  ((p.type === "int" || p.type === "float") &&
    p.auto === true &&
    String(raw) !== "" &&
    Number(raw) === 0) ||
  (p.type === "enum" && raw === "auto");

/** A music or sound chip's text (docs/mock/CreateMusicSound.dc.html): Auto, a length as a clock ("2:10"), a tempo
 * "90 BPM", an enum's option. */
export function chipText(f: Field, raw: Raw): string {
  const p = f.param;
  if (isAuto(p, raw)) return "Auto";
  if (p.type === "float" && p.name === "seconds") {
    const n = Math.round(Number(raw));
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
  }
  if (p.name === "bpm") return `${raw} BPM`;
  return display(f, raw).value;
}

/** API 1.39 (contracts/README.md, Video: Distilled actions): why enum option `o` of field `f` cannot be picked now,
 * else null. Either `f`'s own `values_by` refuses `o` under the value of the field it names ("Before needs Dev": the
 * first value of that field's enum that allows it), or another field's cross-node `values_by` names `f` and refuses
 * that field's value under `o` ("Extend before needs Dev"). */
export function optionBlocked(
  f: Field,
  o: string,
  fields: Field[],
  raws: Record<string, Raw>,
): string | null {
  const refOf = (x: Field) => {
    const p = x.param.values_by?.param ?? "";
    return p.includes(".") ? p : `${x.node}.${p}`;
  };
  const now = (x: Field) => String(raws[x.key] ?? toRaw(x.initial, x.param));
  const pool = (x: Field): unknown[] => x.param.values ?? x.param.enum ?? [];
  const vb = f.param.values_by;
  const by = vb && f.param.type === "enum" ? fields.find((x) => x.key === refOf(f)) : undefined;
  if (vb && by) {
    const under = (v: string): unknown[] => vb.values[v] ?? pool(f);
    if (!under(now(by)).includes(o)) {
      const first = by.param.enum?.find((v) => under(v).includes(o));
      return first ? `${pretty(o)} needs ${pretty(first)}` : `${pretty(o)} is not offered`;
    }
  }
  for (const g of fields) {
    const gb = g.param.values_by;
    if (!gb || g === f || refOf(g) !== f.key || g.param.type !== "enum") continue;
    const v = now(g);
    const under = (x: string): unknown[] => gb.values[x] ?? pool(g);
    if (!under(o).includes(v)) {
      const first = f.param.enum?.find((x) => under(x).includes(v));
      return `${g.nodeTitle} ${v} needs ${first ? pretty(first) : "another model"}`;
    }
  }
  return null;
}

/** API 1.40: the lines under `f`'s choice while one of its options is refused ("Extend before needs Dev"); a
 * refusal by another field's cross-node `values_by` that carries a `note` reads that note instead ("Dev: the only
 * model that extends before. About 10× slower.", board LtxFeatures frame 8). Empty when none is refused. */
export function blockNotes(f: Field, fields: Field[], raws: Record<string, Raw>): string[] {
  const out = new Set<string>();
  for (const o of f.param.enum ?? []) {
    const why = optionBlocked(f, o, fields, raws);
    if (!why) continue;
    // a field with a note whose cross-node values_by refuses its value under `o`
    const by = fields.find((g) => {
      const vb = g.param.values_by;
      const v = String(raws[g.key] ?? toRaw(g.initial, g.param));
      return g !== f && vb?.note && vb.param === f.key && !(vb.values[o] ?? [v]).includes(v);
    });
    out.add(by?.param.values_by?.note ?? why);
  }
  return [...out];
}

type ExprValue = unknown;

/** Evaluates an expression (API 1.47, contracts/README.md "Param rules": one language for `when`, rules, preset help
 * and peak_gb; check.py expr_eval): numbers, 'strings' / "strings", true / false / null, names (`get` reads one:
 * `a` or `a.b`), ! and unary -, * / **, + -, == != < <= > >=, && (and), || (or), `a if c else b`, len, min, max,
 * gcd and parentheses. Throws on a syntax or type error. */
export function evaluate(expr: string, get: (ref: string) => ExprValue): ExprValue {
  const tokens: string[] = [];
  const re =
    /\s*(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|'[^']*'|"[^"]*"|==|!=|<=|>=|&&|\|\||\*\*|[-+*/<>!(),]|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)/y;
  while (re.lastIndex < expr.length) {
    const at = re.lastIndex;
    const m = re.exec(expr);
    if (!m || m[1] === undefined) {
      if (expr.slice(at).trim() === "") break;
      throw new Error(`unexpected "${expr.slice(at).trim()}"`);
    }
    tokens.push(m[1]);
  }
  let i = 0;
  const take = (...ts: string[]) => (ts.includes(tokens[i]) ? tokens[i++] : undefined);
  const num = (v: ExprValue): number => {
    if (typeof v !== "number") throw new Error(`${String(v)} is not a number`);
    return v;
  };
  const words: Record<string, ExprValue> = {
    true: true,
    false: false,
    null: null,
    True: true,
    False: false,
    None: null,
  };
  const call = (name: string, args: ExprValue[]): ExprValue => {
    if (name === "len") return args[0] == null ? 0 : (args[0] as unknown[]).length;
    if (name === "min") return Math.min(...args.map(num));
    if (name === "max") return Math.max(...args.map(num));
    if (name === "gcd") {
      let [a, b] = args.map(num).map(Math.abs);
      if (!Number.isInteger(a) || !Number.isInteger(b)) throw new Error("gcd takes whole numbers");
      while (b) [a, b] = [b, a % b];
      return a;
    }
    throw new Error(`unknown function ${name}`);
  };
  const atom = (): ExprValue => {
    const t = tokens[i++];
    if (t === undefined) throw new Error("unexpected end");
    if (t === "(") {
      const v = ternary();
      if (!take(")")) throw new Error('missing ")"');
      return v;
    }
    if (/^['"]/.test(t)) return t.slice(1, -1);
    if (/^\d/.test(t)) return Number(t);
    if (t in words) return words[t];
    if (!/^[A-Za-z_]\w*(\.[A-Za-z_]\w*)?$/.test(t)) throw new Error(`unexpected "${t}"`);
    if (take("(")) {
      const args: ExprValue[] = [];
      while (!take(")")) {
        if (tokens[i] === undefined) throw new Error('missing ")"');
        args.push(ternary());
        take(",");
      }
      return call(t, args);
    }
    return get(t);
  };
  const unary = (): ExprValue => {
    if (take("!", "not")) return !unary();
    if (take("-")) return -num(unary());
    const v = atom();
    return take("**") ? num(v) ** num(unary()) : v;
  };
  const term = (): ExprValue => {
    let v = unary();
    for (let op = take("*", "/"); op; op = take("*", "/")) {
      const r = num(unary());
      if (op === "/" && r === 0) throw new Error("division by zero");
      v = op === "*" ? num(v) * r : num(v) / r;
    }
    return v;
  };
  const sum = (): ExprValue => {
    let v = term();
    for (let op = take("+", "-"); op; op = take("+", "-")) {
      const r = num(term());
      v = op === "+" ? num(v) + r : num(v) - r;
    }
    return v;
  };
  const same = (a: ExprValue, b: ExprValue) =>
    a === b || (typeof a === "object" && JSON.stringify(a) === JSON.stringify(b));
  const cmp = (): ExprValue => {
    let v = sum();
    for (
      let op = take("==", "!=", "<", "<=", ">", ">=");
      op;
      op = take("==", "!=", "<", "<=", ">", ">=")
    ) {
      const r = sum();
      if (op === "==" || op === "!=") v = same(v, r) === (op === "==");
      else {
        const [a, b] = [num(v), num(r)];
        v = op === "<" ? a < b : op === "<=" ? a <= b : op === ">" ? a > b : a >= b;
      }
    }
    return v;
  };
  const truthy = (v: ExprValue) => (Array.isArray(v) ? v.length > 0 : !!v);
  const and = (): ExprValue => {
    let v = cmp();
    while (take("&&", "and")) {
      const r = cmp();
      v = truthy(v) ? r : v;
    }
    return v;
  };
  const or = (): ExprValue => {
    let v = and();
    while (take("||", "or")) {
      const r = and();
      v = truthy(v) ? v : r;
    }
    return v;
  };
  const ternary = (): ExprValue => {
    const v = or();
    if (!take("if")) return v;
    const c = or();
    if (!take("else")) throw new Error("missing else");
    const other = ternary();
    return truthy(c) ? v : other;
  };
  const v = ternary();
  if (tokens[i] !== undefined) throw new Error(`unexpected "${tokens[i]}"`);
  return v;
}

/** A value in a rule's text: a whole number without its point. */
const exprText = (v: ExprValue) => (v == null ? "null" : String(v));

/** What a field sends: its control's value, the initial one when its control holds none; throws when it does not read. */
function sentValue(f: Field, raws: Record<string, Raw>): ExprValue {
  const r = readValue(f.param, raws[f.key] ?? toRaw(f.initial, f.param));
  if (!("value" in r)) throw new Error(r.error);
  return r.value === "" && f.param.type === "image" ? null : (r.value as ExprValue);
}

/** API 1.47 (contracts/README.md, Param rules; check.py rule_errors): every rule the form's values break, each with
 * the field it shows under (an item field's: its rows field) and studio's 422 text; node id order, param order, then
 * items. `all` is every field of `w` (an expression may read an unplaced one); `sent` the fields Generate sends
 * (absent = all): any other reads its initial value, as studio fills it. */
export function ruleErrors(
  w: S<"Workflow"> | undefined,
  all: Field[],
  raws: Record<string, Raw>,
  sent?: Field[],
): { key: string; text: string }[] {
  if (!w) return [];
  const out: { key: string; text: string }[] = [];
  const byKey = new Map(all.map((f) => [f.key, f]));
  const sentKeys = sent && new Set(sent.map((f) => f.key));
  const read = (key: string) => {
    const f = byKey.get(key);
    if (f) return sentValue(f, !sentKeys || sentKeys.has(key) ? raws : {});
    const [node, name] = key.split(".");
    const v = (w.nodes[node]?.params as Record<string, unknown> | undefined)?.[name];
    if (v !== undefined) return v;
    const kind = w.nodes[node]?.kind;
    const p = kind ? w.node_schemas[kind]?.params.find((x) => x.name === name) : undefined;
    if (!p) throw new Error(`no ${key}`);
    return p.default;
  };
  const getter =
    (node: string) =>
    (ref: string): ExprValue => {
      const [a, b] = ref.split(".");
      if (b === undefined) return read(`${node}.${a}`);
      const src = w.nodes[node]?.in?.[a]?.split(".")[0] ?? a;
      return read(`${src}.${b}`);
    };
  for (const node of Object.keys(w.nodes).sort()) {
    const n = w.nodes[node];
    if ((raws[`${node}.bypass`] ?? n.bypass) === true) continue;
    for (const p of w.node_schemas[n.kind]?.params ?? []) {
      const key = `${node}.${p.name}`;
      for (const r of p.rules ?? []) {
        const t = ruleText(r, getter(node));
        if (t !== null) out.push({ key, text: `${node}: ${t}` });
      }
      if (p.type !== "rows" || !itemFields(p).some(([, f]) => f.rules?.length)) continue;
      let items: unknown;
      try {
        items = read(key);
      } catch {
        continue;
      }
      for (const text of itemRuleErrors(node, p, items, getter(node))) out.push({ key, text });
    }
  }
  return out;
}

/** An enum's values its own rules refuse (plan 77 W11, IdeogramAdvanced A7: Decode Full "Too big" at 4K): field →
 * value → why, the rule's text without its node and the value's own name ("Full · too big" → "Too big"), so the
 * menu greys them before Generate refuses. */
export function optionRuleBlocks(
  w: S<"Workflow"> | undefined,
  all: Field[],
  raws: Record<string, Raw>,
  sent?: Field[],
): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const f of all) {
    if (f.param.type !== "enum" || !f.param.rules?.length) continue;
    for (const o of f.param.enum ?? []) {
      const r = ruleErrors(w, all, { ...raws, [f.key]: o }, sent).find((x) => x.key === f.key);
      if (!r) continue;
      const why = r.text.slice(r.text.indexOf(": ") + 2).replace(`${pretty(o)} · `, "");
      (out[f.key] ??= {})[o] = why[0].toUpperCase() + why.slice(1);
    }
  }
  return out;
}

/** A rule's text when its expression holds (its `{…}` filled in), else null (also when it fails). */
function ruleText(rule: { when: string; error: string }, get: (ref: string) => ExprValue) {
  try {
    const v = evaluate(rule.when, get);
    if (!(Array.isArray(v) ? v.length : v)) return null;
    return rule.error.replace(/\{([^{}]+)\}/g, (_, e: string) => exprText(evaluate(e, get)));
  } catch {
    return null;
  }
}

/** A rows param's item params, by field. */
const itemFields = (p: Param) =>
  Object.entries(p.item ?? {}).flatMap(([k, f]) =>
    typeof f === "object" ? [[k, f as unknown as Param] as const] : [],
  );

/** The rules of a rows param's item fields that its items break, studio's texts (`generate.videos[1].soundtrack:
 * Replace needs a soundtrack`); a bare name is a field of the item (its default when left out), another name goes
 * to `graph` (none: the rule does not hold). */
export function itemRuleErrors(
  node: string,
  p: Param,
  items: unknown,
  graph: (ref: string) => ExprValue = (ref) => {
    throw new Error(`no ${ref}`);
  },
): string[] {
  const fields = itemFields(p);
  const out: string[] = [];
  for (const [i, it] of ((items as Record<string, unknown>[] | null) ?? []).entries()) {
    const item: Record<string, unknown> = {
      ...Object.fromEntries(fields.map(([k, f]) => [k, f.default ?? null])),
      ...Object.fromEntries(
        Object.entries(it).map(([k, v]) => [k, v === "" || v === undefined ? null : v]),
      ),
    };
    const get = (ref: string) => {
      if (ref.includes(".")) return graph(ref);
      if (!(ref in item)) throw new Error(`no ${ref}`);
      return item[ref];
    };
    for (const [k, f] of fields)
      for (const r of f.rules ?? []) {
        const t = ruleText(r, get);
        if (t !== null) out.push(`${node}.${p.name}[${i + 1}].${k}: ${t}`);
      }
  }
  return out;
}

/** API 1.47: the Preset heading's (i), the first `studio.preset_help` item whose `when` holds (or has none). */
export function presetHelp(
  studio: S<"StudioLayout"> | undefined,
  all: Field[],
  raws: Record<string, Raw>,
): string | undefined {
  const get = (ref: string) => {
    const f = all.find((x) => x.key === ref);
    return f ? (raws[f.key] ?? toRaw(f.initial, f.param)) : undefined;
  };
  return studio?.preset_help?.find((h) => {
    try {
      return !h.when || !!evaluate(h.when, get);
    } catch {
      return false;
    }
  })?.text;
}

/** The fields whose `when` holds for the values in the controls now (an expression that does not parse shows its
 * field); `scope` holds the fields an expression may name (every field of the workflow: a placed field's `when` may
 * read an unplaced one, Qwen3-TTS style reads model.variant). Hidden fields are neither shown nor sent. */
export function visible(fs: Field[], raws: Record<string, Raw>, scope: Field[] = fs): Field[] {
  // a bare name is a param of the same node (as in rules: the lyrics' `instrumental == false`)
  const getIn = (node: string) => (ref: string) => get(ref.includes(".") ? ref : `${node}.${ref}`);
  const get = (ref: string) => {
    const f = scope.find((x) => x.key === ref);
    if (!f) return undefined;
    const r = readValue(f.param, raws[f.key] ?? toRaw(f.initial, f.param));
    return "value" in r ? (r.value as ExprValue) : String(raws[f.key]);
  };
  return fs.filter((f) => {
    if (!f.param.when) return true;
    try {
      return !!evaluate(f.param.when, getIn(f.node));
    } catch {
      return true;
    }
  });
}

/** A value as a form control of param p holds it; a random seed (null or -1) is "", an image its take id. */
export function toRaw(v: Value, p: Param): Raw {
  if (p.type === "rows") return Array.isArray(v) ? v : [];
  if (p.type === "image")
    return v && typeof v === "object" && "take_id" in v && typeof v.take_id === "string"
      ? v.take_id
      : "";
  if (p.type === "media") return isRef(v) ? v : "";
  if (p.type === "span") return isSpan(v) ? v : "";
  if (p.type === "voice") return isVoice(v) ? v : "";
  if (typeof v === "boolean") return v;
  return v == null || typeof v === "object" || (p.type === "seed" && v === -1) ? "" : String(v);
}

/** The form's controls filled from a run's inputs (a reused take's settings): only the workflow's params, each as
 * its control holds it. */
export function rawsFrom(fs: Field[], inputs: Record<string, Value>): Record<string, Raw> {
  return Object.fromEntries(
    fs.filter((f) => f.key in inputs).map((f) => [f.key, toRaw(inputs[f.key], f.param)]),
  );
}

/** The form control's content as a value, or why it is not one (worded like studio_service's 422). */
export function readValue(p: Param, raw: Raw): { value: Value } | { error: string } {
  if (p.type === "bool") return { value: raw === true };
  if (p.type === "rows") {
    const items = Array.isArray(raw) ? raw : [];
    if (p.max != null && items.length > p.max) return { error: `at most ${p.max} items` };
    // a dialogue's lines (API 1.32) are written by its script at create time: none here is fine
    if (p.min != null && items.length < p.min && !(!items.length && voiceField(p)))
      return { error: `at least ${p.min} items` };
    const need = Object.keys(p.item ?? {}).filter((k) => p.item?.[k] === "Image");
    const bad = items.findIndex((it) => need.some((k) => !isRef(it[k])));
    if (bad >= 0) return { error: `item ${bad + 1}: an image is required` };
    // the other fields, a field left out at its default (studio checks the merged item)
    for (const [i, it] of items.entries())
      for (const [k, v] of Object.entries(p.item ?? {})) {
        if (typeof v !== "object") continue;
        const spec = { name: k, ...(v as object) } as Param;
        if (spec.type === "media" && spec.optional && it[k] == null) continue; // API 1.37: may stay empty
        const r = readValue(spec, toRaw((it[k] ?? spec.default) as Value, spec));
        if ("error" in r) return { error: `item ${i + 1}, ${spec.label ?? k}: ${r.error}` };
      }
    const lora = Object.keys(p.item ?? {}).find((k) => p.item?.[k] === "Lora");
    const noLora = lora ? items.findIndex((it) => !isLoraRef(it[lora])) : -1;
    return noLora < 0 ? { value: items } : { error: `item ${noLora + 1}: a LoRA is required` };
  }
  if (p.type === "image")
    return typeof raw === "string" && raw
      ? { value: { take_id: raw } }
      : { error: "an image is required" };
  if (p.type === "media") return isRef(raw) ? { value: raw } : { error: "a take is required" };
  if (p.type === "voice") return isVoice(raw) ? { value: raw } : { error: "a voice is required" };
  if (p.type === "span")
    return !isSpan(raw)
      ? { error: "a range is required" }
      : raw.start < raw.end
        ? { value: raw }
        : { error: "start must be before end" };
  const text = String(raw);
  if (p.type === "seed") {
    const t = text.trim();
    if (t === "" || t === "-1") return { value: -1 }; // random: the runner picks one and reports it
    const n = Number(t);
    if (!Number.isSafeInteger(n) || n < 0 || (p.max != null && n > p.max))
      return { error: `must be a whole number from 0 to ${p.max ?? Number.MAX_SAFE_INTEGER}` };
    return { value: n };
  }
  if (p.type === "frames") {
    const t = text.trim();
    if (t === "auto") return p.auto ? { value: "auto" } : { error: "auto length is not offered" };
    const n = Number(t);
    if (t === "" || !Number.isInteger(n)) return { error: "must be a whole number" };
    const err = frameError(p, n);
    return err ? { error: err.replace(`${n} is not`, "must be") } : { value: n };
  }
  if (p.type === "int" || p.type === "float") {
    const t = text.trim();
    const n = Number(t);
    if (t === "" || !Number.isFinite(n)) return { error: "must be a number" };
    if (p.type === "int" && !Number.isInteger(n)) return { error: "must be a whole number" };
    if (p.type === "int" && p.values && !p.values.includes(n))
      return { error: `must be one of ${p.values.join(", ")}` };
    if (p.auto === true && n === 0) return { value: 0 }; // API 1.79: 0 is Auto, below min too
    if ((p.min != null && n < p.min) || (p.max != null && n > p.max))
      return { error: bounds(p.min, p.max, "") };
    return { value: n };
  }
  if (p.type === "enum")
    return p.enum?.includes(text) ? { value: text } : { error: "pick one of the options" };
  if ((p.min != null && text.length < p.min) || (p.max != null && text.length > p.max))
    return { error: bounds(p.min, p.max, " characters") };
  return { value: text };
}

/** Whether a value is a Lora (`{lora_id}`). */
const isLoraRef = (v: unknown) =>
  !!v && typeof v === "object" && typeof (v as { lora_id?: unknown }).lora_id === "string";

/** Whether a value is an Image or Media (`{take_id}`, a crop or an in / out). */
export const isRef = (v: unknown): v is S<"ImageRef"> & Partial<S<"MediaRef">> =>
  !!v && typeof v === "object" && typeof (v as { take_id?: unknown }).take_id === "string";

/** Whether a value is a voice (`{voice_id}`, API 1.30). */
export const isVoice = (v: unknown): v is S<"VoiceRef"> =>
  !!v && typeof v === "object" && typeof (v as { voice_id?: unknown }).voice_id === "string";

/** Whether a value is a span (`{start, end}`). */
export const isSpan = (v: unknown): v is S<"SpanValue"> =>
  !!v &&
  typeof v === "object" &&
  typeof (v as { start?: unknown }).start === "number" &&
  typeof (v as { end?: unknown }).end === "number";

/** "must be between 1 and 200", "must be at least 1", "must be at most 4000 characters". */
function bounds(min: number | undefined, max: number | undefined, unit: string): string {
  if (min != null && max != null) return `must be between ${min} and ${max}${unit}`;
  return min != null ? `must be at least ${min}${unit}` : `must be at most ${max}${unit}`;
}

/** The run's inputs (only the values that differ from the workflow's) and the errors by field key. */
export function buildInputs(fs: Field[], raws: Record<string, Raw>) {
  const inputs: Record<string, Value> = {};
  const errors: Record<string, string> = {};
  for (const f of fs) {
    const raw = raws[f.key] ?? toRaw(f.initial, f.param);
    // an optional image left empty is null (sent only when the workflow holds one)
    const r = f.optional && raw === "" ? { value: null } : readValue(f.param, raw);
    const allowed = allowedInts(f, raws);
    if ("error" in r) errors[f.key] = r.error;
    else if (allowed && !allowed.includes(r.value as number))
      errors[f.key] = `must be one of ${allowed.join(", ")}`;
    else {
      // keyframe times against the clip the form makes (studio's run rule, said per row)
      const all = positionOf(f.param)
        ? positionErrors(f.param, r.value as S<"RowItem">[], clipOf(fs, raws))
        : [];
      const i = all.findIndex(Boolean);
      if (i >= 0) errors[f.key] = `row ${i + 1}: ${all[i]}`;
      else if (!same(r.value, f.initial) && !(r.value === -1 && f.initial === null))
        inputs[f.key] = r.value;
    }
  }
  return { inputs, errors };
}

/** Equal values; a list or an image compares by content. */
export const same = (a: Value, b: Value) =>
  a === b || (typeof a === "object" && JSON.stringify(a) === JSON.stringify(b));

/** A node id's title from its schema ("sample" → "Sample"), else the id. */
export function nodeTitle(w: S<"Workflow"> | undefined, node: string) {
  const kind = w?.nodes[node]?.kind;
  return (kind && w?.node_schemas[kind]?.title) || node;
}

/** Node ids in graph order: every node after the nodes its inputs come from, else in declaration order. */
export function graphOrder(w: Pick<S<"Workflow">, "nodes">): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id) || !w.nodes[id]) return;
    seen.add(id);
    for (const src of Object.values(w.nodes[id].in ?? {})) visit(src.split(".")[0]);
    out.push(id);
  };
  Object.keys(w.nodes).forEach(visit);
  return out;
}

const rank = (f: Field) => (f.model ? 0 : f.param.type === "seed" ? 2 : 1);

/** Whether a field is a LoRA stack's rows (its item has a `Lora` field). */
export const isLoraRows = (f: Field) =>
  f.param.type === "rows" && Object.values(f.param.item ?? {}).includes("Lora");

/** The inspector's sections: image inputs (References), other rows (each its own section: prompt beats), LoRA
 * stacks, the canvas node's params, frame counts with their frame rates (Duration), label-over-value tiles,
 * switches, and the rest. */
export function sections(fs: Field[]) {
  const rest = fs.filter((f) => f.param.type !== "text");
  const frames = rest.filter((f) => f.param.type === "frames");
  const rates = frames.flatMap((f) => fs.filter((x) => x.key === fpsKey(f)));
  const duration = rest.filter((f) => frames.includes(f) || rates.includes(f));
  const other = rest.filter((f) => !f.canvas && !duration.includes(f));
  return {
    duration,
    refs: other.filter((f) => f.param.type === "image" || !!imageField(f.param)),
    rows: other.filter((f) => f.param.type === "rows" && !isLoraRows(f) && !imageField(f.param)),
    loras: other.filter(isLoraRows),
    canvas: rest.filter((f) => f.canvas),
    // a video or audio take and the range on it (API 1.19): each its own section, in graph order
    media: other.filter((f) => f.param.type === "media" || f.param.type === "span"),
    // the model node's first, then graph order, the seed last (its home is the composer's chip), as in the mock
    tiles: other
      .filter((f) => ["enum", "int", "float", "seed"].includes(f.param.type))
      .sort((a, b) => rank(a) - rank(b)),
    switches: other.filter((f) => f.param.type === "bool"),
    more: other.filter((f) => f.param.type === "string"),
  };
}

/** A rows param's Image item field, if it has one. */
const imageField = (p: Param) => Object.keys(p.item ?? {}).find((k) => p.item?.[k] === "Image");

/** The key of a frames field's frame-rate field (`<node>.<fps>`), if it names one. */
export const fpsKey = (f: Field) => (f.param.fps ? `${f.node}.${f.param.fps}` : undefined);

/** The canvas aspect choices, as width / height. */
export const ASPECTS: [string, number][] = [
  ["1:1", 1],
  ["3:2", 3 / 2],
  ["16:9", 16 / 9],
  ["9:16", 9 / 16],
];
/** Canvas kinds measured above 4 MP (MiniMax H3 Image): their Size chip goes to 16 MP.
 * ponytail: by kind; a schema hint on the canvas would make this generic. */
export const HIGH_MP_CANVAS = new Set(["minimax-h3-image/canvas"]);
/** The canvas size choices, in megapixels (10^6 pixels), before a canvas's bounds narrow them (megapixelChoices). */
export const MEGAPIXELS = [0.25, 0.5, 1, 2, 4, 8, 16];

/** The size choices a canvas with sides in [min, max] can reach at every aspect (at least one), at most `top` MP:
 * above 4 MP only for a family measured there (HIGH_MP_CANVAS; Qwen's sample at 8 MP is over the 52 GB budget in
 * bf16; Ideogram is measured at 1 MP only). */
export function megapixelChoices(min = 0, max = Infinity, top = 4) {
  const r = Math.max(...ASPECTS.map(([, x]) => Math.max(x, 1 / x)));
  const ok = MEGAPIXELS.filter(
    (m) => m <= top && m * 1e6 >= min * min * r && m * 1e6 * r <= max * max,
  );
  return ok.length
    ? ok
    : [
        MEGAPIXELS.reduce((a, b) =>
          Math.abs(b * 1e6 - max * max) < Math.abs(a * 1e6 - max * max) ? b : a,
        ),
      ];
}

/** Width and height for an aspect and a size in megapixels, each on the grid and within [min, max] (scaled down
 * to fit, keeping the aspect). The short side is snapped first and the long one derived from it, so the grid
 * bends the aspect least. */
export function sizeFor(ratio: number, mp: number, grid = 1, min = 0, max = Infinity) {
  const snap = (v: number) => Math.min(max, Math.max(min, Math.round(v / grid) * grid));
  let h = Math.sqrt((mp * 1e6) / ratio);
  h *= Math.min(1, max / h, max / (h * ratio));
  const r = ratio >= 1 ? ratio : 1 / ratio;
  const short = Math.min(h, h * ratio);
  // the short side's grid step below or above, whichever keeps the aspect closer
  const pairs = [Math.floor(short / grid), Math.ceil(short / grid)].map((k) => {
    const s = Math.min(max, Math.max(min, k * grid));
    return [s, snap(s * r)];
  });
  const [s, l] = pairs.reduce((a, b) =>
    Math.abs(b[1] / b[0] - r) < Math.abs(a[1] / a[0] - r) ? b : a,
  );
  return ratio >= 1 ? { width: l, height: s } : { width: s, height: l };
}

/** The aspect choice a size is (within 2 %, or the width within half a grid step of it), else null. */
export const aspectOf = (w: number, h: number, grid = 1, list = ASPECTS) =>
  list.find(([, r]) => Math.abs(w / h / r - 1) < 0.02 || Math.abs(w - r * h) <= grid / 2)?.[0] ??
  null;

/** Canvas kinds with the large Size popup (plan 77 W13, docs/mock/IdeogramAdvanced.dc.html A6): wide aspects to 6:1
 * and tiers by the long side (1K-8K) instead of megapixels. ponytail: by kind, as HIGH_MP_CANVAS. */
export const LARGE_CANVAS = new Set(["ideogram-4-6/canvas"]);
export const WIDE_ASPECTS: [string, number][] = [
  ["1:1", 1],
  ["3:2", 3 / 2],
  ["2:3", 2 / 3],
  ["16:9", 16 / 9],
  ["9:16", 9 / 16],
  ["21:9", 21 / 9],
  ["4:1", 4],
  ["6:1", 6],
];
/** The tiers: K = the long side in 1024 px. */
export const TIERS = [1, 2, 4, 8];
/** The most pixels a large canvas takes (Ideogram: 4096 × 4096). */
export const LARGE_AREA = 4096 * 4096;

/** A tier's size at an aspect: the long side k × 1024, the short one from the aspect on the grid. */
export function tierSize(ratio: number, k: number, grid = 1, min = 0) {
  const long = k * 1024;
  const r = ratio >= 1 ? ratio : 1 / ratio;
  const short = Math.max(min, Math.round(long / r / grid) * grid);
  return ratio >= 1 ? { width: long, height: short } : { width: short, height: long };
}

/** Why a tier is off at an aspect (A6: 8K only from 4:1), else null. */
export function tierWhy(ratio: number, k: number, grid = 1, min = 0, max = 8192) {
  const s = tierSize(ratio, k, grid);
  if (Math.min(s.width, s.height) < min) return `Under ${min} px`;
  if (Math.max(s.width, s.height) > max) return `Over ${max} px`;
  return s.width * s.height > LARGE_AREA ? "Over 4096 × 4096" : null;
}

/** The tier an aspect click keeps: the current one or the next allowed above it, else the largest allowed below. */
export function aspectTier(ratio: number, tier: number, grid = 1, min = 0, max = 8192) {
  const ok = TIERS.filter((k) => !tierWhy(ratio, k, grid, min, max));
  return ok.find((k) => k >= tier) ?? ok.at(-1) ?? 1;
}

/** Why a typed large size is refused (A6, the runner's rules), else null. */
export function sizeWhy(w: number, h: number, grid = 1, min = 0, max = 8192) {
  if (!(w >= min && h >= min && w <= max && h <= max)) return `${min}–${max}`;
  if (w % grid || h % grid) return `Step ${grid}`;
  if (w * h > LARGE_AREA) return "Over 4096 × 4096";
  return Math.max(w, h) > 6 * Math.min(w, h) ? "Past 6:1" : null;
}

/** The tier a size is (its long side exactly k × 1024), else null. */
export const tierOf = (w: number, h: number) =>
  TIERS.find((k) => Math.max(w, h) === k * 1024) ?? null;

/** The size choice nearest to a size. */
export const megapixelsOf = (w: number, h: number, choices = MEGAPIXELS) =>
  choices.reduce((a, b) => (Math.abs(b - (w * h) / 1e6) < Math.abs(a - (w * h) / 1e6) ? b : a));

/** The session rule (plan 01-concepts.md, Session) on a switch of workflow from the fields `from` to `fs`: what the
 * controls hold carries over where the paths match and the value suits the new field (a canvas's width and height
 * together; a LoRA stack only within its family, its LoRAs fit no other); a value that does not suit goes, so the
 * field starts from `back` (what the new workflow held when it was last left), else from the workflow's own. Paths
 * the new workflow lacks are kept for a switch back. */
export function carry(
  raws: Record<string, Raw>,
  fs: Field[],
  from: Field[] = [],
  back: Record<string, Raw> = {},
): Record<string, Raw> {
  const was = new Map(from.map((f) => [f.key, f]));
  const otherFamily = (f: Field) =>
    isLoraRows(f) && was.has(f.key) && was.get(f.key)?.family !== f.family;
  const bad = (f: Field) =>
    f.key in raws && (otherFamily(f) || "error" in readValue(f.param, raws[f.key]));
  const canvasBad = fs.some((f) => f.canvas && bad(f));
  const drop = new Set(fs.filter((f) => bad(f) || (f.canvas && canvasBad)).map((f) => f.key));
  const out = Object.fromEntries(Object.entries(raws).filter(([k]) => !drop.has(k)));
  for (const f of fs) if (!(f.key in out) && f.key in back) out[f.key] = back[f.key];
  return out;
}

/** `carry` across kinds (alpha.2 item 14): a text param (a prompt, a script) never crosses between a picture
 * (image, video) and a sound (audio) workflow. The side left keeps its texts in `kept` (changed in place); the side
 * entered gets back its own last ones, so an Audio workflow starts from the last script, never the picture prompt. */
export function carryKind(
  raws: Record<string, Raw>,
  fs: Field[],
  from: Field[],
  back: Record<string, Raw> | undefined,
  sides: { from: string; to: string },
  kept: Record<string, Record<string, Raw>>,
): Record<string, Raw> {
  if (sides.from === sides.to) return carry(raws, fs, from, back);
  const texts = (x: Field[]) => new Set(x.filter((f) => f.param.type === "text").map((f) => f.key));
  const mine = texts(from);
  kept[sides.from] = Object.fromEntries(Object.entries(raws).filter(([k]) => mine.has(k)));
  const rest = Object.fromEntries(Object.entries(raws).filter(([k]) => !mine.has(k)));
  const out = carry(rest, fs, from, back);
  const theirs = texts(fs);
  for (const [k, v] of Object.entries(kept[sides.to] ?? {})) if (theirs.has(k)) out[k] = v;
  return out;
}

/** One run's inputs per queued seed: n consecutive seeds from the one set, or n random ones (-1). Without a seed
 * param, n copies. `errors` (by field key) when the last seed would pass the seed's max: then nothing is queued. */
export function queueInputs(
  fs: Field[],
  inputs: Record<string, Value>,
  n: number,
): { runs: Record<string, Value>[]; errors: Record<string, string> } {
  const seed = fs.find((f) => f.param.type === "seed");
  if (!seed || n === 1) return { runs: Array.from({ length: n }, () => inputs), errors: {} };
  const v = inputs[seed.key] ?? seed.initial;
  const first = typeof v === "number" && v >= 0 ? v : -1;
  const max = seed.param.max;
  if (first >= 0 && max != null && first + n - 1 > max)
    return {
      runs: [],
      errors: { [seed.key]: `must be at most ${max - n + 1} to queue ${n} consecutive seeds` },
    };
  return {
    runs: Array.from({ length: n }, (_, i) => ({
      ...inputs,
      [seed.key]: first < 0 ? -1 : first + i,
    })),
    errors: {},
  };
}

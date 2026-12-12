// Settings › You › Storage (plan 78): decimal GB, the disk lines and bars, the kind bar's parts, when to measure, and
// that Storage is a You tab.
import { describe, expect, it } from "vitest";
import fixture from "../../contracts/fixtures/http/Storage.valid.2.json";
import { ADMIN_TABS, GROUPS } from "@/lib/settings-tabs";
import {
  appRows,
  count,
  diskBar,
  diskLine,
  diskSize,
  gb,
  hostKinds,
  needsMeasure,
  stamp,
  type HostStorage,
  type Storage,
} from "@/lib/storage";

const s = fixture as Storage;
const mac = s.hosts![0];
const NOW = Date.parse("2026-12-13T10:30:00Z");

describe("sizes", () => {
  it("writes decimal GB with one decimal, whole from 100 GB when asked", () => {
    expect(gb(400_000_000)).toBe("0.4 GB");
    expect(gb(140_600_000_000)).toBe("140.6 GB");
    expect(gb(642_000_000_000, true)).toBe("642 GB");
    expect(gb(9_600_000_000, true)).toBe("9.6 GB");
    expect(gb(0)).toBe("0 GB");
    expect(gb(20_000_000)).toBe("<0.1 GB");
  });
  it("rounds disks as the board does", () => {
    expect(diskSize(994_662_584_320)).toBe("994 GB");
    expect(diskSize(1_000_000_000_000)).toBe("1 TB");
    expect(diskSize(1_800_000_000_000)).toBe("1.8 TB");
    expect(diskLine(mac.disks[1])).toBe("409 GB free of 1 TB");
    expect(diskLine({ ...mac.disks[1], connected: false })).toBe("Not connected");
  });
  it("splits a disk into helmstudio, other and free", () => {
    const [app, other] = diskBar(mac.disks[1]);
    expect(app).toBeCloseTo(37);
    expect(other).toBeCloseTo(22.1);
    expect(diskBar({ ...mac.disks[1], app_bytes: undefined })[0]).toBe(0);
  });
  it("counts with thousands separators", () => expect(count(4812)).toBe("4,812"));
});

describe("kind bar", () => {
  it("sums every kind on the first host", () => {
    const k = hostKinds(mac, s, true);
    expect(Object.keys(k.parts)).toEqual(["models", "takes", "database", "caches", "app"]);
    expect(k.total).toBe(642e9 + 9.6e9 + 0.4e9 + 0.4e9 + 9.7e9);
    expect(k.unplugged).toBe(false);
  });
  it("leaves takes and the database to the first host", () => {
    expect(Object.keys(hostKinds(mac, s, false).parts)).toEqual(["models", "caches", "app"]);
  });
  it("counts this Mac only when a drive is unplugged (ST6)", () => {
    const m = mac.models!;
    const off: HostStorage = {
      ...mac,
      models: { ...m, disks: [m.disks[0], { ...m.disks[1], connected: false }] },
    };
    const k = hostKinds(off, s, true);
    expect(k.parts.models).toBe(272e9);
    expect(k.unplugged).toBe(true);
  });
  it("waits while measuring parts are missing (ST4)", () => {
    const h: HostStorage = { host: "mac", measuring: true, disks: mac.disks };
    const k = hostKinds(h, s, true);
    expect(k.parts.models).toBeNull();
    expect(k.parts.takes).toBe(9.6e9);
    expect(k.total).toBeNull();
    expect(hostKinds({ ...h, measuring: false }, s, true).total).toBe(10e9);
  });
  it("splits App without counting twice", () => {
    const rows = appRows(mac.app!);
    expect(rows.map(([n]) => n)).toEqual(["Runner envs", "Home", "VM", "Bundle"]);
    expect(rows.reduce((a, [, b]) => a + b, 0)).toBe(mac.app!.bytes);
  });
});

describe("measure on open", () => {
  it("measures when the last is over an hour old or missing, never while measuring", () => {
    expect(needsMeasure(s.hosts, NOW)).toBe(false);
    expect(needsMeasure(s.hosts, NOW + 3_600_000)).toBe(true);
    expect(needsMeasure([{ ...mac, measured_at: undefined }], NOW)).toBe(true);
    expect(needsMeasure([{ ...mac, measured_at: undefined, measuring: true }], NOW)).toBe(false);
    expect(needsMeasure(undefined, NOW)).toBe(false);
    expect(needsMeasure([], NOW)).toBe(false);
  });
  it("stamps the hosts' measures", () => expect(stamp(s.hosts)).toBe("2026-12-13T10:00:00Z"));
});

describe("settings tabs", () => {
  it("keeps Storage under You for everyone", () => {
    expect(GROUPS[0][1].map(([id]) => id)).toEqual(["account", "appearance", "memory", "storage"]);
    expect(ADMIN_TABS.has("storage")).toBe(false);
    expect(ADMIN_TABS.has("assistant")).toBe(true);
    expect(ADMIN_TABS.has("keys")).toBe(true);
  });
});
